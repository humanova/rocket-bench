import * as THREE from "three";
import { ARENA_DIMS } from "../sim/arenaMesh";
import { BALL_PHYSICS, BallPath, createBallPath, predictBall } from "../sim/ballPredictor";
import type { PhysicsProfile, ReplayFrame } from "../types";

const S = 0.01; // Unreal Units -> scene metres
const HORIZON_SECS = 1.6;
const MIN_SPEED = 550; // uu/s; slower grounded balls barely diverge
const AIRBORNE_Z = 170; // uu
const MIN_FORK = 1.4; // metres between the two endpoints before the overlay is worth showing

const ACCENT: Record<PhysicsProfile, number> = {
  standard: 0xffffff,
  lunar_drift: 0x5b5bf0,
  crosswind_gale: 0x0891a5,
};

/** Constant-pixel-width ribbon following a predicted path. One draw call, fixed GPU buffers. */
class PathRibbon {
  public readonly mesh: THREE.Mesh;
  public readonly uniforms: {
    uCore: { value: THREE.Color };
    uEdge: { value: THREE.Color };
    uOpacity: { value: number };
    uDash: { value: number };
    uHalfPx: { value: number };
    uPxScale: { value: number };
    uLength: { value: number };
  };
  private readonly centers: THREE.BufferAttribute;
  private readonly dirs: THREE.BufferAttribute;
  private readonly dists: THREE.BufferAttribute;

  constructor(maxPoints: number, core: number, edge: number, dash: number, halfPx: number) {
    const geo = new THREE.BufferGeometry();
    this.centers = new THREE.BufferAttribute(new Float32Array(maxPoints * 6), 3);
    this.dirs = new THREE.BufferAttribute(new Float32Array(maxPoints * 6), 3);
    this.dists = new THREE.BufferAttribute(new Float32Array(maxPoints * 2), 1);
    for (const a of [this.centers, this.dirs, this.dists]) a.setUsage(THREE.DynamicDrawUsage);
    const sides = new Float32Array(maxPoints * 2);
    const idx: number[] = [];
    for (let i = 0; i < maxPoints; i++) {
      sides[i * 2] = -1;
      sides[i * 2 + 1] = 1;
      if (i < maxPoints - 1) {
        const q = i * 2;
        idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
      }
    }
    geo.setAttribute("position", this.centers);
    geo.setAttribute("aDir", this.dirs);
    geo.setAttribute("aDist", this.dists);
    geo.setAttribute("aSide", new THREE.BufferAttribute(sides, 1));
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);

    this.uniforms = {
      uCore: { value: new THREE.Color(core) },
      uEdge: { value: new THREE.Color(edge) },
      uOpacity: { value: 0 },
      uDash: { value: dash },
      uHalfPx: { value: halfPx },
      uPxScale: { value: 0.001 },
      uLength: { value: 1 },
    };
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `
          uniform float uHalfPx;
          uniform float uPxScale;
          attribute vec3 aDir;
          attribute float aDist;
          attribute float aSide;
          varying float vSide;
          varying float vDist;
          void main() {
            vec3 vp = (modelViewMatrix * vec4(position, 1.0)).xyz;
            vec3 n = cross(vp, mat3(modelViewMatrix) * aDir);
            n /= max(length(n), 1e-5);
            vp += n * aSide * uHalfPx * uPxScale * max(-vp.z, 0.5);
            vSide = aSide;
            vDist = aDist;
            gl_Position = projectionMatrix * vec4(vp, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uCore;
          uniform vec3 uEdge;
          uniform float uOpacity;
          uniform float uDash;
          uniform float uLength;
          varying float vSide;
          varying float vDist;
          void main() {
            float s = abs(vSide);
            float a = uOpacity;
            if (uDash > 0.0) {
              float d = abs(fract(vDist / uDash) - 0.5) * 2.0; // 0 mid-dash, 1 mid-gap
              float aa = fwidth(vDist / uDash) * 2.0;
              a *= 1.0 - smoothstep(0.58 - aa, 0.58 + aa, d);
            }
            a *= smoothstep(1.0, 2.0, vDist); // clear of the ball itself
            a *= mix(1.0, 0.6, smoothstep(0.4, 1.0, vDist / uLength));
            float core = 1.0 - smoothstep(0.42, 0.62, s);
            a *= mix(0.42 * (1.0 - smoothstep(0.75, 1.0, s)), 1.0, core);
            if (a < 0.01) discard;
            gl_FragColor = vec4(mix(uEdge, uCore, core), a);
            #include <colorspace_fragment>
          }
        `,
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /** Upload a path; `start` replaces the first sample so the ribbon leaves the rendered ball. */
  public setPath(path: BallPath, start: THREE.Vector3): void {
    const c = this.centers.array as Float32Array;
    const d = this.dirs.array as Float32Array;
    const l = this.dists.array as Float32Array;
    const n = path.count;
    const src = path.points;
    for (let i = 0; i < n; i++) {
      const o = i * 6;
      const s = i * 3;
      // RocketSim (x, y, z-up) -> Three (x, z, -y), identical to simToThree()
      const x = i === 0 ? start.x : src[s] * S;
      const y = i === 0 ? start.y : src[s + 2] * S;
      const z = i === 0 ? start.z : -src[s + 1] * S;
      c[o] = c[o + 3] = x;
      c[o + 1] = c[o + 4] = y;
      c[o + 2] = c[o + 5] = z;
      l[i * 2] = l[i * 2 + 1] =
        i === 0 ? 0 : l[i * 2 - 1] + Math.hypot(x - c[o - 6], y - c[o - 5], z - c[o - 4]);
    }
    for (let i = 0; i < n; i++) {
      const o = i * 6;
      const a = Math.max(0, i - 1) * 6;
      const b = Math.min(n - 1, i + 1) * 6;
      d[o] = d[o + 3] = c[b] - c[a];
      d[o + 1] = d[o + 4] = c[b + 1] - c[a + 1];
      d[o + 2] = d[o + 5] = c[b + 2] - c[a + 2];
    }
    this.uniforms.uLength.value = Math.max(1, l[(n - 1) * 2]);
    this.mesh.geometry.setDrawRange(0, Math.max(0, n - 1) * 6);
    this.centers.needsUpdate = true;
    this.dirs.needsUpdate = true;
    this.dists.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/**
 * Live physics comparison for the mutator worlds. From the ball's current state it draws where
 * standard physics would take it (dashed white) beside where this world will (solid accent).
 * The two ghost balls mark the same instant, so the gap between them is the mutator's effect.
 */
export class PhysicsForkOverlay {
  public readonly group = new THREE.Group();
  /** Scene-space end of the mutator path, for camera framing. */
  public readonly actualEnd = new THREE.Vector3();

  private profile: PhysicsProfile = "standard";
  private readonly standardPath = createBallPath(HORIZON_SECS);
  private readonly actualPath = createBallPath(HORIZON_SECS);
  private readonly standardRibbon: PathRibbon;
  private readonly actualRibbon: PathRibbon;
  private readonly ghostBall: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly actualBall: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly landingRing: THREE.Mesh;
  private opacity = 0;
  private wanted = false;
  private lastFrame: ReplayFrame | null = null;

  constructor(ballRadius: number) {
    const maxPoints = this.standardPath.points.length / 3;
    this.standardRibbon = new PathRibbon(maxPoints, 0xffffff, 0x334155, 1.5, 3.1);
    this.actualRibbon = new PathRibbon(maxPoints, ACCENT.lunar_drift, 0xffffff, 0, 3.6);

    const ghostGeo = new THREE.SphereGeometry(ballRadius, 28, 20);
    const makeGhost = (tint: number, rim: number) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uOpacity: { value: 0 },
          uTint: { value: new THREE.Color(tint) },
          uRim: { value: new THREE.Color(rim) },
        },
        transparent: true,
        depthWrite: false,
        vertexShader: `
          varying vec3 vN;
          varying vec3 vV;
          varying vec3 vP;
          void main() {
            vec4 vp = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal);
            vV = normalize(-vp.xyz);
            vP = normalize(position);
            gl_Position = projectionMatrix * vp;
          }
        `,
        fragmentShader: `
          uniform float uOpacity;
          uniform vec3 uTint;
          uniform vec3 uRim;
          varying vec3 vN;
          varying vec3 vV;
          varying vec3 vP;
          float grid(float v) {
            float d = abs(fract(v) - 0.5);
            float w = fwidth(v) * 1.1;
            return smoothstep(0.5 - w * 1.6, 0.5 - w * 0.4, d);
          }
          void main() {
            float rim = pow(1.0 - max(dot(vN, vV), 0.0), 2.2);
            float wire = max(grid(atan(vP.z, vP.x) * 1.27324), grid(asin(vP.y) * 1.90986));
            vec3 c = mix(uTint, uRim, smoothstep(0.72, 1.0, rim));
            float a = clamp(0.2 + rim * 0.75 + wire * 0.38, 0.0, 0.92) * uOpacity;
            gl_FragColor = vec4(c, a);
            #include <colorspace_fragment>
          }
        `,
      });
      const mesh = new THREE.Mesh(ghostGeo, mat);
      mesh.renderOrder = 5;
      return mesh;
    };
    this.ghostBall = makeGhost(0xffffff, 0x334155);
    this.actualBall = makeGhost(ACCENT.lunar_drift, 0xffffff);

    const ringGeo = new THREE.RingGeometry(ballRadius * 0.98, ballRadius * 1.2, 40);
    ringGeo.rotateX(-Math.PI / 2);
    this.landingRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    this.landingRing.renderOrder = 3;

    this.group.add(
      this.landingRing,
      this.standardRibbon.mesh,
      this.actualRibbon.mesh,
      this.ghostBall,
      this.actualBall
    );
    this.group.visible = false;
  }

  public setProfile(profile: PhysicsProfile): void {
    this.profile = profile;
    this.actualRibbon.uniforms.uCore.value.setHex(ACCENT[profile]);
    this.actualBall.material.uniforms.uTint.value.setHex(ACCENT[profile]);
    this.lastFrame = null;
    this.wanted = false;
    if (profile === "standard") {
      this.opacity = 0;
      this.group.visible = false;
    }
  }

  public get enabled(): boolean {
    return this.profile !== "standard";
  }

  /** On-screen fade of the overlay, 0..1. */
  public get visibility(): number {
    return this.opacity;
  }

  /**
   * @param suppressed hide the overlay (goal explosion / celebration)
   * @param pxScale scene units per CSS pixel at unit depth
   */
  public update(
    frame: ReplayFrame,
    ballPos: THREE.Vector3,
    dt: number,
    suppressed: boolean,
    pxScale: number
  ): void {
    if (this.profile === "standard") return;

    if (this.lastFrame !== frame) {
      this.lastFrame = frame;
      this.predict(frame);
    }
    const target = this.wanted && !suppressed ? 1 : 0;
    const rate = suppressed ? 14 : 7;
    this.opacity += (target - this.opacity) * Math.min(1, dt * rate);
    this.group.visible = this.opacity > 0.02;
    if (!this.group.visible) return;

    this.standardRibbon.setPath(this.standardPath, ballPos);
    this.actualRibbon.setPath(this.actualPath, ballPos);
    this.standardRibbon.uniforms.uPxScale.value = pxScale;
    this.actualRibbon.uniforms.uPxScale.value = pxScale;
    this.standardRibbon.uniforms.uOpacity.value = this.opacity * 0.95;
    this.actualRibbon.uniforms.uOpacity.value = this.opacity;
    this.ghostBall.material.uniforms.uOpacity.value = this.opacity;
    this.actualBall.material.uniforms.uOpacity.value = this.opacity * 0.6;
    this.actualBall.position.copy(this.actualEnd);

    const sp = this.standardPath;
    const e = (sp.count - 1) * 3;
    this.ghostBall.position.set(sp.points[e] * S, sp.points[e + 2] * S, -sp.points[e + 1] * S);

    // Ring on the turf where standard physics lands first (fades out for near-instant landings)
    const ringMat = this.landingRing.material as THREE.MeshBasicMaterial;
    const landing = sp.landing >= 0 && sp.landing < sp.count ? sp.landing : -1;
    ringMat.opacity =
      landing < 0 ? 0 : 0.7 * this.opacity * THREE.MathUtils.smoothstep(landing, 5, 14);
    this.landingRing.visible = ringMat.opacity > 0.02;
    if (landing >= 0) {
      const o = landing * 3;
      this.landingRing.position.set(sp.points[o] * S, 0.07, -sp.points[o + 1] * S);
    }
  }

  private predict(frame: ReplayFrame): void {
    const [vx, vy, vz] = frame.ball_vel;
    const inGoal = Math.abs(frame.ball_pos[1]) > ARENA_DIMS.HALF_LENGTH;
    const moving = Math.hypot(vx, vy, vz) > MIN_SPEED || frame.ball_pos[2] > AIRBORNE_Z;
    if (inGoal || !moving) {
      this.wanted = false;
      return;
    }

    predictBall(
      BALL_PHYSICS.standard,
      frame.ball_pos,
      frame.ball_vel,
      frame.ball_ang_vel,
      this.standardPath
    );
    predictBall(
      BALL_PHYSICS[this.profile],
      frame.ball_pos,
      frame.ball_vel,
      frame.ball_ang_vel,
      this.actualPath
    );
    const a = (this.actualPath.count - 1) * 3;
    const b = (this.standardPath.count - 1) * 3;
    const ap = this.actualPath.points;
    const bp = this.standardPath.points;
    const fork = Math.hypot(ap[a] - bp[b], ap[a + 1] - bp[b + 1], ap[a + 2] - bp[b + 2]) * S;
    // Hysteresis so the overlay never flickers around the threshold
    this.wanted = fork > (this.wanted ? MIN_FORK * 0.6 : MIN_FORK);
    this.actualEnd.set(ap[a] * S, ap[a + 2] * S, -ap[a + 1] * S);
  }

  public dispose(): void {
    this.standardRibbon.dispose();
    this.actualRibbon.dispose();
    for (const m of [this.ghostBall, this.actualBall, this.landingRing]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
