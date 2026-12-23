import * as THREE from "three";
import type { MarkerKind, ReplayFrame, Vec3 } from "../types";

const S = 0.01; // Unreal Units -> scene metres

const LOOK: Record<MarkerKind, { color: number; fill: number; rim: number }> = {
  target: { color: 0x10b981, fill: 0.1, rim: 0.95 },
  place: { color: 0xffffff, fill: 0.06, rim: 0.75 },
  ghost: { color: 0xec4899, fill: 0.25, rim: 0.9 },
  accent: { color: 0xf59e0b, fill: 0.2, rim: 1.0 },
};

const place = (v: Vec3, out: THREE.Vector3) => out.set(v[0] * S, v[2] * S, -v[1] * S);

/** Bubbles that a replay asks for: beacons, flowers, predicted balls, hidden bodies. */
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
    if (markers.length >= 4) {
      this.middle.set(0, 0, 0);
      for (const m of markers) this.middle.addScaledVector(place(m.pos, this.to), 1 / markers.length);
      this.stage = this.middle;
    }
    markers.forEach((m, i) => {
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
    for (let i = markers.length; i < this.pool.length; i++) this.pool[i].visible = false;
  }

  public dispose(): void {
    this.sphere.dispose();
    for (const m of this.materials.values()) m.dispose();
  }
}
