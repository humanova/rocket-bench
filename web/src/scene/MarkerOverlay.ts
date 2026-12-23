import * as THREE from "three";
import type { MarkerKind, ReplayFrame, Vec3 } from "../types";

const S = 0.01; // Unreal Units -> scene metres

const LOOK: Record<MarkerKind, { color: number; fill: number; rim: number }> = {
  target: { color: 0x10b981, fill: 0.1, rim: 0.95 },
  place: { color: 0xffffff, fill: 0.06, rim: 0.75 },
  accent: { color: 0xf59e0b, fill: 0.2, rim: 1.0 },
};

const place = (v: Vec3, out: THREE.Vector3) => out.set(v[0] * S, v[2] * S, -v[1] * S);

/** Bubbles that a replay asks for, for example the beacons of a course. */
export class MarkerOverlay {
  public readonly group = new THREE.Group();
  /** Middle of the scene when a whole ring of markers is the game and the ball is not; else null. */
  public stage: THREE.Vector3 | null = null;
  private readonly middle = new THREE.Vector3();
  private readonly sphere = new THREE.SphereGeometry(1, 40, 28);
  private readonly materials = new Map<MarkerKind, THREE.ShaderMaterial>();
  private readonly pool: THREE.Mesh[] = [];
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private volleyNet: THREE.Group | null = null;

  private ensureVolleyNet(): THREE.Group {
    if (this.volleyNet) return this.volleyNet;
    const g = new THREE.Group();
    // Procedural crisp athletic volleyball net mesh spanning x = ±22 m, y = 0..7 m at z = 0
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, 512, 128);
    ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
    ctx.lineWidth = 2;
    for (let x = 0; x <= 512; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 128);
      ctx.stroke();
    }
    for (let y = 0; y <= 128; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(3, 1);

    const netMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 7),
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    netMesh.position.set(0, 3.5, 0);
    netMesh.renderOrder = 3;
    g.add(netMesh);

    // Crisp amber top tape bar at z = 700 uu (7.0 m)
    const tape = new THREE.Mesh(
      new THREE.BoxGeometry(44.2, 0.32, 0.24),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.35, metalness: 0.1 })
    );
    tape.position.set(0, 7.0, 0);
    g.add(tape);

    // Side net posts at x = ±22 m
    const postGeo = new THREE.CylinderGeometry(0.18, 0.22, 7.3, 12);
    const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, metalness: 0.2 });
    for (const sx of [-22.1, 22.1]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(sx, 3.65, 0);
      g.add(post);
    }
    g.visible = false;
    this.group.add(g);
    this.volleyNet = g;
    return g;
  }

  private material(kind: MarkerKind): THREE.ShaderMaterial {
    // Replays from newer builds may use kinds this viewer has never heard of.
    const look = LOOK[kind] ?? LOOK.accent;
    let mat = this.materials.get(kind);
    if (!mat) {
      mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uColor: { value: new THREE.Color(look.color) },
          uFill: { value: look.fill },
          uRim: { value: look.rim },
        },
        vertexShader: `
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vNormal = normalize(normalMatrix * normal);
            vView = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uFill;
          uniform float uRim;
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.5);
            gl_FragColor = vec4(uColor, uFill + uRim * rim);
            #include <colorspace_fragment>
          }`,
      });
      this.materials.set(kind, mat);
    }
    return mat;
  }

  public update(prev: ReplayFrame, curr: ReplayFrame, alpha: number): void {
    const markers = curr.markers ?? [];
    this.stage = null;
    const isVolleyNet =
      markers.length >= 9 &&
      markers.every((m) => m.kind === "accent" && Math.abs(m.pos[1]) < 1 && Math.abs(m.pos[2] - 700) < 5);
    if (isVolleyNet) {
      this.ensureVolleyNet().visible = true;
    } else if (this.volleyNet) {
      this.volleyNet.visible = false;
    }
    if (markers.length >= 4 && !isVolleyNet) {
      this.middle.set(0, 0, 0);
      for (const m of markers) this.middle.addScaledVector(place(m.pos, this.to), 1 / markers.length);
      this.stage = this.middle;
    }
    const showBeads = isVolleyNet ? [] : markers;
    showBeads.forEach((m, i) => {
      let mesh = this.pool[i];
      if (!mesh) {
        mesh = new THREE.Mesh(this.sphere);
        mesh.renderOrder = 4;
        this.pool.push(mesh);
        this.group.add(mesh);
      }
      mesh.visible = true;
      mesh.material = this.material(m.kind);
      mesh.scale.setScalar(m.radius * S);
      place(m.pos, this.to);
      const before = prev.markers?.[i];
      // Things that move glide; a beacon that jumps to its next place does not.
      if (before?.kind === m.kind && place(before.pos, this.from).distanceTo(this.to) < 3) {
        mesh.position.lerpVectors(this.from, this.to, alpha);
      } else {
        mesh.position.copy(this.to);
      }
    });
    for (let i = showBeads.length; i < this.pool.length; i++) this.pool[i].visible = false;
  }

  public dispose(): void {
    this.sphere.dispose();
    for (const m of this.materials.values()) m.dispose();
  }
}
