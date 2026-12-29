import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildStylizedCar } from "./CarModel";
import { CampusEnvironment } from "./CampusEnvironment";
import { MarkerOverlay } from "./MarkerOverlay";
import { PhysicsForkOverlay } from "./PhysicsForkOverlay";
import {
  ArenaMeshData,
  BotIntent,
  CameraMode,
  CarFrame,
  PadStatic,
  PhysicsProfile,
  ReplayFrame,
  Team,
  Vec3,
} from "../types";

// 100 Unreal Units = 1 Three.js meter (arena is 81.92 x 102.4 x 20.48 m)
const S = 0.01;
const HW = 4096 * S;
const HL = 5120 * S;
const H = 2048 * S;
const CUT = 1152 * S;
const GW = 892.755 * S;
const GH = 642.775 * S;
const GD = 880 * S;
const BALL_R = 92.75 * S;

// Punchy Sunlit Summer Research Campus + Joyful Arcade Palette
const COLOR_BG = 0xdcebf2;
const COLOR_WALL_CERAMIC = 0xf7f5ef;
const COLOR_BLUE = 0x0066ff;
const COLOR_BLUE_LIGHT = 0x38bdf8;
const COLOR_ORANGE = 0xff5a00;
const COLOR_ORANGE_LIGHT = 0xffa64d;
const COLOR_BOOST = 0xffd60a;
const COLOR_BOOST_PAD = 0xf0bd4f; // Soft amber-gold: readable on turf, never brighter than the ball

function createGlassAlphaTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  // Vertical alpha gradient: .20 at base (y=h), .03 clear middle, .10 near top rim (y=0)
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, "rgb(30,30,30)");
  grad.addColorStop(0.14, "rgb(10,10,10)");
  grad.addColorStop(0.55, "rgb(8,8,8)");
  grad.addColorStop(0.84, "rgb(22,22,22)");
  grad.addColorStop(1.0, "rgb(56,56,56)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  // Subtle vertical architectural mullion hairline & top framing hairline
  ctx.fillStyle = "rgb(52,52,52)";
  ctx.fillRect(0, 0, 2, h);
  ctx.fillRect(w - 2, 0, 2, h);
  ctx.fillRect(0, 0, w, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createSoccerBallTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const data = img.data;

  const phi = (1 + Math.sqrt(5)) / 2;
  const invPhi = 1 / phi;
  const norm = (x: number, y: number, z: number): [number, number, number] => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  };

  // 12 pentagon face normals (icosahedron vertices) & 20 hexagon face normals (dodecahedron vertices)
  const faces: Array<{ n: [number, number, number]; invH: number; isPent: boolean }> = [];
  const invHp = 1 / 2.32744;
  const invHh = 1 / 2.26728;
  for (const s1 of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      faces.push({ n: norm(0, s1, s2 * phi), invH: invHp, isPent: true });
      faces.push({ n: norm(s1, s2 * phi, 0), invH: invHp, isPent: true });
      faces.push({ n: norm(s2 * phi, 0, s1), invH: invHp, isPent: true });
      faces.push({ n: norm(0, s1 * invPhi, s2 * phi), invH: invHh, isPent: false });
      faces.push({ n: norm(s1 * invPhi, s2 * phi, 0), invH: invHh, isPent: false });
      faces.push({ n: norm(s2 * phi, 0, s1 * invPhi), invH: invHh, isPent: false });
      for (const s3 of [-1, 1]) {
        faces.push({ n: norm(s1, s2, s3), invH: invHh, isPent: false });
      }
    }
  }

  for (let py = 0; py < h; py++) {
    const theta = ((py + 0.5) / h) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let px = 0; px < w; px++) {
      const az = ((px + 0.5) / w) * Math.PI * 2;
      const dx = sinT * Math.cos(az);
      const dy = cosT;
      const dz = sinT * Math.sin(az);

      let best1 = -1e9;
      let best2 = -1e9;
      let bestPent = false;
      for (let i = 0; i < faces.length; i++) {
        const f = faces[i];
        const sc = (dx * f.n[0] + dy * f.n[1] + dz * f.n[2]) * f.invH;
        if (sc > best1) {
          best2 = best1;
          best1 = sc;
          bestPent = f.isPent;
        } else if (sc > best2) {
          best2 = sc;
        }
      }

      const o = (py * w + px) * 4;
      if (best1 - best2 < 0.007) {
        data[o] = 185;
        data[o + 1] = 192;
        data[o + 2] = 202;
      } else if (bestPent) {
        data[o] = 47;
        data[o + 1] = 59;
        data[o + 2] = 80;
      } else {
        data[o] = 251;
        data[o + 1] = 250;
        data[o + 2] = 245;
      }
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const NET_CELL = 0.62; // metres per woven net cell

/** One tile = 4x4 taut square cells of fine white cord (fully transparent between cords). */
function createNetTexture(): THREE.CanvasTexture {
  const px = 256;
  const cells = 4;
  const step = px / cells;
  const c = document.createElement("canvas");
  c.width = px;
  c.height = px;
  const g = c.getContext("2d")!;
  const cords = (width: number, style: string) => {
    g.strokeStyle = style;
    g.lineWidth = width;
    g.beginPath();
    for (let i = 0; i < cells; i++) {
      const p = (i + 0.5) * step;
      g.moveTo(p, 0);
      g.lineTo(p, px);
      g.moveTo(0, p);
      g.lineTo(px, p);
    }
    g.stroke();
  };
  cords(11, "rgba(71, 85, 105, 0.34)"); // cool cord shadow keeps the mesh crisp on pale ground
  cords(6.5, "#ffffff");
  g.fillStyle = "#ffffff";
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      g.beginPath();
      g.arc((i + 0.5) * step, (j + 0.5) * step, 6.4, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Net panel whose UVs are in cord cells, so every panel weaves at the same physical scale. */
function netPanel(w: number, h: number): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(w, h);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const u = Math.round(w / NET_CELL) / 4;
  const v = Math.round(h / NET_CELL) / 4;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
  return geo;
}

export type PlanVisibilityMode = "auto" | "always" | "off";
export type CinemaCamPreset = "none" | "hero_sweep" | "low_orbit" | "aerial_pov" | "volley_fixed" | "courier_close" | "goal_fixed";

export interface SceneOverlaySettings {
  planMode: PlanVisibilityMode;
  showPhysicsMesh: boolean;
}

export interface ProjectedCarOverlay {
  carId: number;
  team: Team;
  /** Set only if the cars of this team have different controllers. */
  driver: string;
  carX: number;
  carY: number;
  tagX: number;
  tagY: number;
  visible: boolean;
  opacity: number;
  role: string;
  label: string;
  compact: boolean;
  boost: number;
  isDemoed: boolean;
}

// Module-level scratch objects (zero per-frame heap allocations in 60Hz render loop)
const _basisX = new THREE.Vector3();
const _basisY = new THREE.Vector3();
const _basisZ = new THREE.Vector3();
const _basisMat = new THREE.Matrix4();
const _spring = new THREE.Vector3();
const _springTmp = new THREE.Vector3();

export function simToThree(v: Vec3, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(v[0] * S, v[2] * S, -v[1] * S);
}

function carBasisToQuat(car: CarFrame, out = new THREE.Quaternion()): THREE.Quaternion {
  simToThree(car.forward, _basisX).normalize();
  simToThree(car.up, _basisY).normalize();
  _basisZ.crossVectors(_basisX, _basisY).normalize();
  _basisY.crossVectors(_basisZ, _basisX).normalize();
  _basisMat.makeBasis(_basisX, _basisY, _basisZ);
  return out.setFromRotationMatrix(_basisMat);
}

/** Critically damped spring toward `target` (no overshoot, continuous velocity, frame-rate independent). */
function smoothDamp(
  current: THREE.Vector3,
  target: THREE.Vector3,
  velocity: THREE.Vector3,
  smoothTime: number,
  dt: number
): void {
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  _spring.subVectors(current, target);
  _springTmp.copy(velocity).addScaledVector(_spring, omega).multiplyScalar(dt);
  velocity.addScaledVector(_springTmp, -omega).multiplyScalar(decay);
  current.copy(target).addScaledVector(_spring.add(_springTmp), decay);
}

/** How far `v` lies beyond ±`limit` (signed, 0 inside). */
function softExcess(v: number, limit: number): number {
  return Math.sign(v) * Math.max(0, Math.abs(v) - limit);
}

interface AutoShot {
  /** Camera bearing around the action, from +X toward +Z (radians). */
  azimuth: number;
  /** Camera height angle above the action (radians). */
  elevation: number;
  /** Steeper height angle used while play is tucked behind the camera-side wall (radians). */
  wallElevation: number;
  /** Vertical framing offset as a fraction of half the view height; positive leaves more sky. */
  headroom: number;
}

const deg = THREE.MathUtils.degToRad;
/**
 * Auto camera per physics world. Lunar shoots low to keep the day moon and tall arcs in frame.
 * Crosswind swings to a diagonal because the wind accelerates along +X: from the usual +X sideline it
 * would blow straight into the lens, from here it (and the trajectory fork) reads left to right.
 */
const AUTO_SHOTS: Record<PhysicsProfile, AutoShot> = {
  standard: { azimuth: deg(17), elevation: deg(27), wallElevation: deg(39), headroom: 0.04 },
  lunar_drift: { azimuth: deg(13), elevation: deg(16), wallElevation: deg(30), headroom: 0.2 },
  crosswind_gale: { azimuth: deg(42), elevation: deg(24), wallElevation: deg(39), headroom: 0.12 },
};
const AUTO_TRACKED_CARS = 4;
const OVERLAY_EDGE_FADE_PX = 26;

const MAX_PATH_PTS = 16;
const MAX_BALL_PRED_PTS = 25;

/** Metres between two trail points that no car can drive in between. */
const TRAIL_JUMP = 5;

interface CarVisual {
  team: Team;
  group: THREE.Group;
  groundMarker: THREE.Mesh;
  flameGroup: THREE.Group;
  frontWheelPivots: THREE.Group[];
  wheelMeshes: THREE.Object3D[];
  trailMesh: THREE.Mesh;
  trailPts: Float32Array;
  trailVertices: Float32Array;
  trailCount: number;
  // Clean lab-diagram intent overlays (pre-allocated fixed GPU buffers — 0 per-frame allocations)
  intentGroup: THREE.Group;
  pathLine: THREE.Line;
  pathPositions: Float32Array;
  ballPredLine: THREE.Line;
  ballPredPositions: Float32Array;
  aimLine: THREE.Line;
  aimPositions: Float32Array;
  targetDisc: THREE.Mesh;
  targetPin: THREE.Line;
  pinPositions: Float32Array;
  lastIntent?: BotIntent;
  intentDirty: boolean;
  directorOpacity: number;
}

interface PadVisual {
  mesh: THREE.Mesh;
  isBig: boolean;
  wasActive: boolean;
  respawnAnim: number;
}

interface ConfettiParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  age: number;
  maxAge: number;
  scale: number;
}

interface DustPuff {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
}

export class ArenaScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private orbit: OrbitControls;
  private rafId = 0;
  private lastRenderTime = performance.now();

  private ballGroup: THREE.Group;
  private ballMesh: THREE.Group;
  private ballGroundRing: THREE.Mesh;
  private ballDropLine: THREE.Line;
  private ballDropPositions: Float32Array;

  private cars = new Map<number, CarVisual>();
  private pads: PadVisual[] = [];
  private stanchions: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>[] = [];
  private padsGroup = new THREE.Group();
  private padsInitializedCount = -1;
  private physicsMeshWire: THREE.LineSegments | null = null;
  private hemiLight!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;
  private pitchMat!: THREE.MeshStandardMaterial;
  private campus!: CampusEnvironment;
  private fork: PhysicsForkOverlay;
  private readonly markers = new MarkerOverlay();
  private profile: PhysicsProfile = "standard";
  private goalFxAge = 99;
  private ballTexture!: THREE.CanvasTexture;
  private particleGravityY = -9.5;
  private particleWindX = 0;
  private skyUniforms: {
    uTime: { value: number };
    uWind: { value: number };
    uCloud: { value: number };
    uHorizon: { value: THREE.Color };
    uZenith: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunCol: { value: THREE.Color };
  } | null = null;

  // Goal & Demo VFX (turf-flat GLSL shockwave + 220 instanced confetti + 14 dust puffs + FOV punch)
  private shockwaveMesh: THREE.Mesh;
  private shockwaveUniforms: {
    uT: { value: number };
    uMaxR: { value: number };
    uColor: { value: THREE.Color };
  };
  private shockwaveAge = 99;
  private shockwaveMaxAge = 0.65;
  private confettiMesh: THREE.InstancedMesh;
  private confettiPool: ConfettiParticle[] = [];
  private confettiActiveCount = 0;
  private dustMesh: THREE.InstancedMesh;
  private dustPool: DustPuff[] = [];
  private dustActiveCount = 0;
  private vfxDummy = new THREE.Object3D();
  private fovPunchAge = 99;
  private lastSimTime = -1;

  // Shared reusable geometries (created once, shared across all cars)
  private sharedGroundMarkerGeo: THREE.RingGeometry;
  private sharedTargetDiscGeo: THREE.RingGeometry;

  private drivers = new Map<number, string>();

  // Camera state
  private cameraMode: CameraMode = "auto";
  private cinemaCam: CinemaCamPreset = "none";
  private cinemaTime = 0;
  private cinemaFixedSize: { w: number; h: number } | null = null;
  private onAfterRender?: (canvas: HTMLCanvasElement, visibleOverlays: ProjectedCarOverlay[]) => void;
  private onCameraModeChange?: (mode: CameraMode) => void;
  private onProjections?: (items: ProjectedCarOverlay[]) => void;
  private camPos = new THREE.Vector3(46, 28, 42);
  private camLook = new THREE.Vector3(0, 1.5, 0);
  private camPosVel = new THREE.Vector3();
  private camLookVel = new THREE.Vector3();
  private autoDist = 46;
  private autoLift = 0;
  private autoGlide = 0;
  private autoLastBall = new THREE.Vector3();
  private autoNearest = new Float64Array(AUTO_TRACKED_CARS + 1);
  private keysDown = new Set<string>();

  // Interpolation state (supports both live browser WASM stream & replay scrubber in 1 single rAF!)
  private prevFrame: ReplayFrame | null = null;
  private currFrame: ReplayFrame | null = null;
  private interpAlpha = 1;
  private liveStreamMode = false;
  private liveArrivalMs = performance.now();
  private liveExpectedStepMs = 1000 / (30 * 2);
  private livePlaying = true;
  private settings: SceneOverlaySettings = {
    planMode: "auto",
    showPhysicsMesh: false,
  };

  private resizeObserver: ResizeObserver;
  private pausedRendering = false;
  private tabHidden = typeof document !== "undefined" ? document.hidden : false;
  private viewportW = 1;
  private viewportH = 1;

  // Reusable per-frame scratch state (0 allocations inside animate/updateEntities/updateCamera)
  private tmpVec = new THREE.Vector3();
  private tmpVec2 = new THREE.Vector3();
  private tmpVec3 = new THREE.Vector3();
  private tmpVec4 = new THREE.Vector3();
  private tmpBallPos = new THREE.Vector3();
  private tmpQuat0 = new THREE.Quaternion();
  private tmpQuat1 = new THREE.Quaternion();
  private tmpSeenIds = new Set<number>();
  private tmpSpotlightIds = new Set<number>();
  private spotlightBlue = -1;
  private spotlightOrange = -1;
  private tmpPrevCars = new Map<number, CarFrame>();
  private projectedPool: ProjectedCarOverlay[] = [];
  private tmpProjected: ProjectedCarOverlay[] = [];
  private tmpVisibleProjected: ProjectedCarOverlay[] = [];
  private tmpUpVec = new THREE.Vector3(0, 1, 0);

  constructor(
    container: HTMLElement,
    onCameraModeChange?: (mode: CameraMode) => void,
    onProjections?: (items: ProjectedCarOverlay[]) => void
  ) {
    this.container = container;
    this.onCameraModeChange = onCameraModeChange;
    this.onProjections = onProjections;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(COLOR_BG);
    this.scene.fog = new THREE.Fog(COLOR_BG, 95, 720);

    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    this.viewportW = w;
    this.viewportH = h;
    this.camera = new THREE.PerspectiveCamera(48, w / h, 0.3, 1200);
    this.camera.position.copy(this.camPos);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    // Shared reusable car/effect geometries (built once)
    this.sharedGroundMarkerGeo = new THREE.RingGeometry(1.42, 1.72, 32);
    this.sharedGroundMarkerGeo.rotateX(-Math.PI / 2);
    this.sharedTargetDiscGeo = new THREE.RingGeometry(0.65, 1.0, 24);
    this.sharedTargetDiscGeo.rotateX(-Math.PI / 2);

    // Pre-allocated Goal & Demo VFX (zero z-fighting, zero per-goal mesh allocations!)
    this.shockwaveUniforms = {
      uT: { value: 1 },
      uMaxR: { value: 28 },
      uColor: { value: new THREE.Color(COLOR_BLUE) },
    };
    const shockGeo = new THREE.PlaneGeometry(64, 64);
    shockGeo.rotateX(-Math.PI / 2);
    this.shockwaveMesh = new THREE.Mesh(
      shockGeo,
      new THREE.ShaderMaterial({
        uniforms: this.shockwaveUniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: `
          varying vec2 vP;
          void main() {
            vP = position.xz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uT;
          uniform float uMaxR;
          uniform vec3 uColor;
          varying vec2 vP;
          void main() {
            float R = uMaxR * (1.0 - pow(1.0 - uT, 3.0));
            float d = R - length(vP);
            float band = (1.0 - smoothstep(0.0, mix(4.2, 0.7, uT), d)) * step(0.0, d);
            vec3 c = mix(vec3(1.0), uColor, smoothstep(0.0, 0.55, d));
            float alpha = band * (1.0 - uT) * 0.92;
            if (alpha < 0.01) discard;
            gl_FragColor = vec4(c, alpha);
            #include <colorspace_fragment>
          }
        `,
      })
    );
    this.shockwaveMesh.position.y = 0.09;
    this.shockwaveMesh.visible = false;
    this.scene.add(this.shockwaveMesh);

    const confettiGeo = new THREE.PlaneGeometry(0.46, 0.24);
    const confettiMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    this.confettiMesh = new THREE.InstancedMesh(confettiGeo, confettiMat, 220);
    this.confettiMesh.frustumCulled = false;
    this.confettiMesh.count = 0;
    this.confettiMesh.visible = false;
    for (let i = 0; i < 220; i++) {
      this.confettiPool.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        age: 99,
        maxAge: 2.0,
        scale: 1,
      });
    }
    this.scene.add(this.confettiMesh);

    const dustGeo = new THREE.SphereGeometry(1.0, 10, 8);
    const dustMat = new THREE.MeshBasicMaterial({
      color: 0xf3e9d2,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, 14);
    this.dustMesh.frustumCulled = false;
    this.dustMesh.count = 0;
    this.dustMesh.visible = false;
    for (let i = 0; i < 14; i++) {
      this.dustPool.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 99,
        maxAge: 0.85,
        baseScale: 1.4,
      });
    }
    this.scene.add(this.dustMesh);

    // Intuitive OrbitControls for effortless Free Roam (Left-drag orbit, Right-drag pan, Scroll zoom)
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.04;
    this.orbit.minDistance = 8;
    this.orbit.maxDistance = 105;
    this.orbit.target.copy(this.camLook);
    this.orbit.enabled = false;

    this.setupLighting();
    this.buildSkyAndHills();
    this.buildCampusGround();
    this.buildLabArena();

    const ball = this.buildSoccerBall();
    this.ballGroup = ball.group;
    this.ballMesh = ball.ballVisual;
    this.ballGroundRing = ball.groundRing;
    this.ballDropLine = ball.dropLine;
    this.ballDropPositions = ball.dropPositions;
    this.scene.add(this.ballGroup, this.ballGroundRing, this.ballDropLine, this.padsGroup);

    // Sunlit research campus landmarks (sensor gantries, wind-tunnel fan, lab hall, trees, dome, tower)
    this.campus = new CampusEnvironment(this.ballTexture);
    this.scene.add(this.campus.group);

    this.fork = new PhysicsForkOverlay(BALL_R);
    this.scene.add(this.fork.group);
    this.scene.add(this.markers.group);

    this.bindInputs();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    container.addEventListener("contentvisibilityautostatechange", this.onContentVisibilityChange);
    document.addEventListener("visibilitychange", this.onDocumentVisibilityChange);

    this.animate();
  }

  private setupLighting(): void {
    // Crisp summer daylight rig calibrated for Three.js r176 physical diffuse (1/PI) + Neutral tone mapping
    const hemi = new THREE.HemisphereLight(0xe4f1ff, 0xd8d2bf, 1.5);
    this.hemiLight = hemi;
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff0d6, 2.6);
    sun.position.set(62, 74, 46); // ~44° elevation: graphic, readable stadium shadows
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 20;
    sun.shadow.camera.far = 230;
    const d = 68;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.08;
    this.sunLight = sun;
    this.scene.add(sun);
  }

  /**
   * @param profile look of the world (sky, wind, camera)
   * @param simulated physics the ball really runs under; differs only when cinema mode restyles a replay
   */
  public setPhysicsProfile(
    profile: PhysicsProfile = "standard",
    simulated: PhysicsProfile = profile
  ): void {
    this.profile = profile;
    this.campus?.setProfile(profile);
    this.fork.setProfile(simulated);

    if (profile === "lunar_drift") {
      this.skyUniforms?.uZenith.value.setHex(0x8c9fe0);
      this.skyUniforms?.uHorizon.value.setHex(0xf1e6ec);
      if (this.skyUniforms) {
        this.skyUniforms.uCloud.value = 0.72;
        this.skyUniforms.uWind.value = 0.0;
      }
      (this.scene.background as THREE.Color).setHex(0xf1e6ec);
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.setHex(0xf1e6ec);
      this.hemiLight.intensity = 1.6;
      this.sunLight.intensity = 2.5;
      this.sunLight.position.set(78, 42, 50); // lower afternoon sun = dramatic long shadows
      this.skyUniforms?.uSunDir.value.set(78, 42, 50).normalize();
      if (this.pitchMat) {
        this.pitchMat.emissive.setHex(0xbfd8e6);
        this.pitchMat.emissiveIntensity = 0.14;
      }
      this.particleGravityY = -2.4;
      this.particleWindX = 0;
    } else if (profile === "crosswind_gale") {
      this.skyUniforms?.uZenith.value.setHex(0x86a9bc);
      this.skyUniforms?.uHorizon.value.setHex(0xe6ebe6);
      if (this.skyUniforms) {
        this.skyUniforms.uCloud.value = 0.44;
        this.skyUniforms.uWind.value = 14.0;
      }
      (this.scene.background as THREE.Color).setHex(0xe6ebe6);
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.setHex(0xe6ebe6);
      this.hemiLight.intensity = 1.85;
      this.sunLight.intensity = 2.0;
      this.sunLight.position.set(62, 74, 46);
      this.skyUniforms?.uSunDir.value.set(62, 74, 46).normalize();
      if (this.pitchMat) {
        this.pitchMat.emissive.setHex(0x000000);
        this.pitchMat.emissiveIntensity = 0.0;
      }
      this.particleGravityY = -7.8;
      this.particleWindX = 2.9;
    } else {
      this.skyUniforms?.uZenith.value.setHex(0x5faee3);
      this.skyUniforms?.uHorizon.value.setHex(0xdcebf2);
      if (this.skyUniforms) {
        this.skyUniforms.uCloud.value = 0.56;
        this.skyUniforms.uWind.value = 1.2;
      }
      (this.scene.background as THREE.Color).setHex(0xdcebf2);
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.setHex(0xdcebf2);
      this.hemiLight.intensity = 1.5;
      this.sunLight.intensity = 2.6;
      this.sunLight.position.set(62, 74, 46);
      this.skyUniforms?.uSunDir.value.set(62, 74, 46).normalize();
      if (this.pitchMat) {
        this.pitchMat.emissive.setHex(0x000000);
        this.pitchMat.emissiveIntensity = 0.0;
      }
      this.particleGravityY = -9.5;
      this.particleWindX = 0;
    }
  }

  private buildSkyAndHills(): void {
    // 1. Cut-paper sunlit sky dome with crisp clouds (clean in both WebGL and 256-color GIFs!)
    const sunDir = new THREE.Vector3(62, 74, 46).normalize();
    this.skyUniforms = {
      uTime: { value: 0 },
      uWind: { value: 1.2 },
      uCloud: { value: 0.56 },
      uHorizon: { value: new THREE.Color(0xdcebf2) },
      uZenith: { value: new THREE.Color(0x5faee3) },
      uSunDir: { value: sunDir },
      uSunCol: { value: new THREE.Color(0xfff5dc) },
    };

    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
          gl_Position = vec4(p.xy, p.w * 0.9999, p.w);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uWind;
        uniform float uCloud;
        uniform vec3 uHorizon;
        uniform vec3 uZenith;
        uniform vec3 uSunDir;
        uniform vec3 uSunCol;
        varying vec3 vDir;

        float h21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float vn(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = h21(i);
          float b = h21(i + vec2(1.0, 0.0));
          float c = h21(i + vec2(0.0, 1.0));
          float d = h21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        void main() {
          vec3 d = normalize(vDir);
          vec3 c = mix(uHorizon, uZenith, 1.0 - exp(-max(d.y, 0.0) * 4.2));
          vec2 q = d.xz / (max(d.y, 0.0) + 0.18) * 1.6 - vec2(uTime * uWind * 0.01, 0.0);
          float n = vn(q) * 0.6 + vn(q * 2.1) * 0.28 + vn(q * 4.3) * 0.12;
          float body = smoothstep(uCloud, uCloud + 0.03, n) * smoothstep(0.04, 0.16, d.y);
          vec3 cloudCol = mix(vec3(0.86, 0.91, 0.95), vec3(1.0), smoothstep(uCloud + 0.03, uCloud + 0.16, n));
          c = mix(c, cloudCol, body * 0.9);
          float s = dot(d, uSunDir);
          c = mix(c, uSunCol, smoothstep(0.9984, 0.9989, s)) + uSunCol * 0.22 * pow(max(s, 0.0), 64.0);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
          gl_FragColor.rgb += (h21(gl_FragCoord.xy) - 0.5) / 255.0;
        }
      `,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), skyMat);
    sky.frustumCulled = false;
    sky.renderOrder = -1000;
    this.scene.add(sky);

    // 2. Three atmospheric summer mountain/hill ridges (44–72 m tall so they frame the broadcast horizon!)
    const ridgeSpecs = [
      { radius: 300, baseH: 22, amp1: 11, amp2: 6, phase: 0.4, color: 0x8db07a },
      { radius: 365, baseH: 36, amp1: 15, amp2: 8, phase: 2.1, color: 0xa3bfa0 },
      { radius: 435, baseH: 52, amp1: 18, amp2: 9, phase: 4.3, color: 0xbfd2d6 },
    ];
    const segs = 72;
    for (const r of ridgeSpecs) {
      const positions: number[] = [];
      const indices: number[] = [];
      for (let i = 0; i <= segs; i++) {
        const ang = (i / segs) * Math.PI * 2;
        const x = Math.cos(ang) * r.radius;
        const z = Math.sin(ang) * r.radius;
        const h =
          r.baseH +
          Math.sin(ang * 3 + r.phase) * r.amp1 +
          Math.cos(ang * 7 - r.phase * 1.4) * r.amp2 +
          Math.sin(ang * 11 + r.phase * 0.7) * (r.amp2 * 0.45);
        positions.push(x, -4, z);
        positions.push(x, Math.max(8, h), z);
        if (i < segs) {
          const b = i * 2;
          indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshLambertMaterial({
          color: r.color,
          side: THREE.DoubleSide,
          flatShading: true,
        })
      );
      this.scene.add(mesh);
    }
  }

  private buildCampusGround(): void {
    // Single-draw-call summer research campus: meadow, trial crop plots, outer test track & limestone apron
    const SPAN = 440;
    const PX = 2048;
    const PLANE = 1300;
    const c = document.createElement("canvas");
    c.width = PX;
    c.height = PX;
    const g = c.getContext("2d")!;

    g.fillStyle = "#9dbb68";
    g.fillRect(0, 0, PX, PX);

    g.save();
    g.translate(PX / 2, PX / 2);
    g.scale(PX / SPAN, PX / SPAN); // world metres, +y = +Z

    const oct = (o: number) => {
      const a = HW + o;
      const b = HL + o;
      const k = CUT + o * 0.586;
      g.beginPath();
      g.moveTo(-a + k, -b);
      g.lineTo(a - k, -b);
      g.lineTo(a, -b + k);
      g.lineTo(a, b - k);
      g.lineTo(a - k, b);
      g.lineTo(-a + k, b);
      g.lineTo(-a, b - k);
      g.lineTo(-a, -b + k);
      g.closePath();
    };

    // Agricultural research trial plots (reads as summer countryside + hyperparameter grid)
    const crops = ["#b7cb72", "#86a957", "#d9cf7c", "#a9c46b", "#c7d58b", "#7fa05a"];
    const plotOrigins: [number, number][] = [
      [-205, -195],
      [-205, 85],
      [92, -205],
      [92, 95],
    ];
    for (const [ox, oz] of plotOrigins) {
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 6; j++) {
          g.fillStyle = crops[(i * 5 + j * 3 + ((i * j) % 4)) % crops.length];
          g.fillRect(ox + i * 11, oz + j * 15, 10, 14);
        }
      }
    }

    // Outer 8 m perimeter vehicle test track with crisp architectural curbs
    g.lineJoin = "round";
    oct(30);
    g.strokeStyle = "#f4f1e8";
    g.lineWidth = 9.4;
    g.stroke();
    g.strokeStyle = "#9aa3a8";
    g.lineWidth = 8.0;
    g.stroke();

    // Subtle dashed centerline along test track
    g.save();
    g.setLineDash([4, 4]);
    g.strokeStyle = "rgba(244, 241, 232, 0.55)";
    g.lineWidth = 0.35;
    g.stroke();
    g.restore();

    // Warm sunlit limestone apron extending cleanly under BOTH goal boxes (no floating goals!)
    g.shadowColor = "rgba(40, 60, 50, 0.38)";
    g.shadowBlur = 14;
    g.fillStyle = "#e9dfcb";
    oct(8);
    g.fill();
    g.fillRect(-15, -HL - 14, 30, 2 * HL + 28);
    g.shadowBlur = 0;

    // 5 m lab calibration survey ticks along the west & east aprons
    g.fillStyle = "#8a8f88";
    for (let z = -40; z <= 40; z += 5) {
      const len = z % 10 === 0 ? 2.2 : 1.0;
      g.fillRect(-(HW + 2 + len), z - 0.12, len, 0.24);
      g.fillRect(HW + 2, z - 0.12, len, 0.24);
    }

    g.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const rep = PLANE / SPAN;
    tex.repeat.set(rep, rep);
    tex.offset.set((1 - rep) / 2, (1 - rep) / 2);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(PLANE, PLANE),
      new THREE.MeshLambertMaterial({ map: tex })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.06;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  private buildTurfTexture(): THREE.CanvasTexture {
    // Single 2048x2560 turf canvas (~25 px/m) so painted chalk lines cleanly receive car & ball shadows!
    const W = 2048;
    const H_PX = 2560;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H_PX;
    const g = c.getContext("2d")!;

    const pxPerM_X = W / (2 * HW);
    const pxPerM_Z = H_PX / (2 * HL);
    const wx = (x: number) => (x + HW) * pxPerM_X;
    const wz = (z: number) => (z + HL) * pxPerM_Z;

    // Alternating mowed grass stripes (#5DA75A / #68B563)
    const stripeCount = 10;
    const stripeH = H_PX / stripeCount;
    for (let i = 0; i < stripeCount; i++) {
      g.fillStyle = i % 2 === 0 ? "#5da75a" : "#68b563";
      g.fillRect(0, i * stripeH, W, stripeH + 1);
    }

    // Subtle organic grass micro-grain (±3.5% deterministic dither, zero muddy blotches)
    const img = g.getImageData(0, 0, W, H_PX);
    const d = img.data;
    let seed = 1337;
    for (let i = 0; i < d.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const n = ((seed >>> 24) / 255 - 0.5) * 14;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n * 1.1));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.7));
    }
    g.putImageData(img, 0, 0);

    // Subtle sunlit turf wear in both goal mouths
    for (const side of [-1, 1] as const) {
      const gx = wx(0);
      const gz = wz(side * (HL - 2.5));
      const rad = g.createRadialGradient(gx, gz, 10, gx, gz, 260);
      rad.addColorStop(0, "rgba(214, 198, 146, 0.24)");
      rad.addColorStop(1, "rgba(214, 198, 146, 0.0)");
      g.fillStyle = rad;
      g.fillRect(gx - 280, gz - 280, 560, 560);
    }

    // Crisp painted warm-white chalk lines (#F7F5EC) — now receive real dynamic car shadows!
    g.strokeStyle = "#f7f5ec";
    g.fillStyle = "#f7f5ec";
    g.lineWidth = Math.round(0.38 * pxPerM_X);

    // Center line
    g.beginPath();
    g.moveTo(wx(-HW + 1.2), wz(0));
    g.lineTo(wx(HW - 1.2), wz(0));
    g.stroke();

    // Center circle & spot
    g.beginPath();
    g.ellipse(wx(0), wz(0), 10.8 * pxPerM_X, 10.8 * pxPerM_Z, 0, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.ellipse(wx(0), wz(0), 0.72 * pxPerM_X, 0.72 * pxPerM_Z, 0, 0, Math.PI * 2);
    g.fill();

    // Penalty boxes & colored goal-line strips
    for (const side of [-1, 1] as const) {
      const zGoal = side * HL;
      const zBox = side * (HL - 16.5);
      g.strokeStyle = "#f7f5ec";
      g.lineWidth = Math.round(0.36 * pxPerM_X);
      g.beginPath();
      g.moveTo(wx(-18), wz(zGoal));
      g.lineTo(wx(-18), wz(zBox));
      g.lineTo(wx(18), wz(zBox));
      g.lineTo(wx(18), wz(zGoal));
      g.stroke();

      // Team-colored painted goal line
      g.fillStyle = side === 1 ? "#0066ff" : "#ff5a00";
      const lineH = 0.65 * pxPerM_Z;
      g.fillRect(
        wx(-GW),
        side === 1 ? wz(zGoal) - lineH : wz(zGoal),
        GW * 2 * pxPerM_X,
        lineH
      );
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    return tex;
  }

  private buildLabArena(): void {
    const cx = HW - CUT;
    const cz = HL - CUT;

    // 1. Single-draw-call octagonal textured turf pitch (lines receive real car & ball shadows!)
    const pitchShape = new THREE.Shape();
    pitchShape.moveTo(-cx, -HL);
    pitchShape.lineTo(cx, -HL);
    pitchShape.lineTo(HW, -cz);
    pitchShape.lineTo(HW, cz);
    pitchShape.lineTo(cx, HL);
    pitchShape.lineTo(-cx, HL);
    pitchShape.lineTo(-HW, cz);
    pitchShape.lineTo(-HW, -cz);
    pitchShape.closePath();

    const pitchGeo = new THREE.ShapeGeometry(pitchShape);
    pitchGeo.rotateX(-Math.PI / 2);
    const pPos = pitchGeo.attributes.position;
    const pUv = new Float32Array(pPos.count * 2);
    for (let i = 0; i < pPos.count; i++) {
      const x = pPos.getX(i);
      const z = pPos.getZ(i);
      pUv[i * 2] = (x + HW) / (2 * HW);
      pUv[i * 2 + 1] = 1 - (z + HL) / (2 * HL);
    }
    pitchGeo.setAttribute("uv", new THREE.BufferAttribute(pUv, 2));

    const pitchMat = new THREE.MeshStandardMaterial({
      map: this.buildTurfTexture(),
      roughness: 0.9,
      metalness: 0.0,
    });
    this.pitchMat = pitchMat;
    const pitch = new THREE.Mesh(pitchGeo, pitchMat);
    pitch.position.y = 0;
    pitch.receiveShadow = true;
    this.scene.add(pitch);

    // 2. Physics-matched 2.56 m curved perimeter transition ramp (matches arenaMesh.ts!)
    const rampR = 2.56;
    const rampSeg = 8;
    const T = Math.SQRT2 - 1;
    const gx = GW + 0.27; // flush against the goalpost's outer face
    const P: [number, number][] = [
      [gx, -HL],
      [cx, -HL],
      [HW, -cz],
      [HW, cz],
      [cx, HL],
      [gx, HL],
    ];
    const D: [number, number][] = [
      [0, 1],
      [-T, 1],
      [-1, T],
      [-1, -T],
      [-T, -1],
      [0, -1],
    ];
    const rPos: number[] = [];
    const rIdx: number[] = [];
    for (const s of [1, -1]) {
      const base = rPos.length / 3;
      P.forEach(([x, z], i) => {
        for (let k = 0; k <= rampSeg; k++) {
          const a = (k / rampSeg) * (Math.PI / 2);
          const inset = rampR * (1 - Math.cos(a));
          rPos.push(
            s * (x + D[i][0] * inset),
            rampR * (1 - Math.sin(a)) + 0.01,
            z + D[i][1] * inset
          );
          if (i < 5 && k < rampSeg) {
            const q = base + i * (rampSeg + 1) + k;
            const w = q + rampSeg + 1;
            if (s === 1) {
              rIdx.push(q, w, q + 1, w, w + 1, q + 1);
            } else {
              rIdx.push(q, q + 1, w, w, q + 1, w + 1);
            }
          }
        }
      });

      // Solid cheek plates closing both goal-side ends of the ramp (fan from the wall/floor corner)
      for (const [x, z, dir] of [
        [gx, -HL, 1],
        [gx, HL, -1],
      ]) {
        const corner = rPos.length / 3;
        rPos.push(s * x, 0.01, z);
        for (let k = 0; k <= rampSeg; k++) {
          const a = (k / rampSeg) * (Math.PI / 2);
          rPos.push(s * x, rampR * (1 - Math.sin(a)) + 0.01, z + dir * rampR * (1 - Math.cos(a)));
          if (k < rampSeg) {
            if (s * dir > 0) rIdx.push(corner, corner + k + 1, corner + k + 2);
            else rIdx.push(corner, corner + k + 2, corner + k + 1);
          }
        }
      }
    }
    const rampGeo = new THREE.BufferGeometry();
    rampGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
    rampGeo.setIndex(rIdx);
    rampGeo.computeVertexNormals();
    const rampMesh = new THREE.Mesh(
      rampGeo,
      new THREE.MeshStandardMaterial({
        color: COLOR_WALL_CERAMIC,
        roughness: 0.6,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    );
    rampMesh.receiveShadow = true;
    this.scene.add(rampMesh);

    // 3. Exterior matte-white backing curb + team trim rail + inward-facing clear lab glass
    const wallPts: [number, number][] = [
      [-cx, -HL],
      [cx, -HL],
      [HW, -cz],
      [HW, cz],
      [cx, HL],
      [-cx, HL],
      [-HW, cz],
      [-HW, -cz],
    ];

    const skirtMat = new THREE.MeshStandardMaterial({
      color: COLOR_WALL_CERAMIC,
      roughness: 0.58,
      metalness: 0.0,
    });
    const trimBlueMat = new THREE.MeshStandardMaterial({
      color: COLOR_BLUE,
      emissive: 0x002b80,
      emissiveIntensity: 0.12,
      roughness: 0.34,
      metalness: 0.0,
    });
    const trimOrangeMat = new THREE.MeshStandardMaterial({
      color: COLOR_ORANGE,
      emissive: 0x7a2200,
      emissiveIntensity: 0.12,
      roughness: 0.34,
      metalness: 0.0,
    });
    const glassAlpha = createGlassAlphaTexture();
    const glassMatCache = new Map<number, THREE.MeshBasicMaterial>();
    const makeGlassMat = (segLen: number) => {
      const rep = Math.max(1, Math.round(segLen / 8));
      let cached = glassMatCache.get(rep);
      if (!cached) {
        const alpha = rep === 1 ? glassAlpha : glassAlpha.clone();
        alpha.needsUpdate = true;
        alpha.repeat.set(rep, 1);
        cached = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          alphaMap: alpha,
          transparent: true,
          side: THREE.FrontSide,
          depthWrite: false,
        });
        glassMatCache.set(rep, cached);
      }
      return cached;
    };

    const addWallSegment = (
      x1: number,
      z1: number,
      x2: number,
      z2: number,
      skirtH: number,
      glassH: number,
      teamTint?: Team
    ) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const segLen = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mx = (x1 + x2) / 2;
      const mz = (z1 + z2) / 2;

      // Inward normal check so outer curb sits flush outside the ramp & glass faces strictly inward
      let glassRotY = angle + Math.PI / 2;
      if (Math.sin(glassRotY) * mx + Math.cos(glassRotY) * mz > 0) {
        glassRotY += Math.PI;
      }
      const inX = Math.sin(glassRotY);
      const inZ = Math.cos(glassRotY);

      // Solid matte architectural outer curb backing the curved ramp
      const curbDepth = 0.72;
      const curbGeo = new THREE.BoxGeometry(curbDepth, skirtH, segLen + 0.35);
      const curb = new THREE.Mesh(curbGeo, skirtMat);
      curb.position.set(mx - inX * (curbDepth * 0.5), skirtH / 2, mz - inZ * (curbDepth * 0.5));
      curb.rotation.y = angle;
      curb.castShadow = true;
      curb.receiveShadow = true;
      this.scene.add(curb);

      // Crisp team accent rail along top of the ramp
      if (teamTint) {
        const accent = new THREE.Mesh(
          new THREE.BoxGeometry(0.86, 0.24, segLen + 0.22),
          teamTint === "blue" ? trimBlueMat : trimOrangeMat
        );
        accent.position.set(mx - inX * 0.34, skirtH + 0.08, mz - inZ * 0.34);
        accent.rotation.y = angle;
        this.scene.add(accent);
      }

      // Inward-facing FrontSide glass panel (near wall automatically culled — zero milky veil!)
      if (glassH > 0) {
        const glass = new THREE.Mesh(new THREE.PlaneGeometry(segLen, glassH), makeGlassMat(segLen));
        glass.position.set(mx, skirtH + glassH / 2, mz);
        glass.rotation.y = glassRotY;
        this.scene.add(glass);
      }
    };

    const skirtH = 2.6;
    const glassH = H - skirtH;

    // Side walls (split at midfield for crisp Blue/Orange trim)
    addWallSegment(-HW, -cz, -HW, 0, skirtH, glassH, "orange");
    addWallSegment(-HW, 0, -HW, cz, skirtH, glassH, "blue");
    addWallSegment(HW, -cz, HW, 0, skirtH, glassH, "orange");
    addWallSegment(HW, 0, HW, cz, skirtH, glassH, "blue");

    // 45° Corner walls
    addWallSegment(-cx, -HL, -HW, -cz, skirtH, glassH, "orange");
    addWallSegment(cx, -HL, HW, -cz, skirtH, glassH, "orange");
    addWallSegment(-cx, HL, -HW, cz, skirtH, glassH, "blue");
    addWallSegment(cx, HL, HW, cz, skirtH, glassH, "blue");

    // Backboards (left and right of goal openings)
    addWallSegment(-cx, -HL, -GW, -HL, skirtH, glassH, "orange");
    addWallSegment(GW, -HL, cx, -HL, skirtH, glassH, "orange");
    addWallSegment(-cx, HL, -GW, HL, skirtH, glassH, "blue");
    addWallSegment(GW, HL, cx, HL, skirtH, glassH, "blue");

    // Missing upper glass panels directly above BOTH goals (matches arenaMesh.ts physics!)
    const aboveGoalH = H - GH;
    for (const side of [-1, 1] as const) {
      const panel = new THREE.Mesh(
        new THREE.PlaneGeometry(GW * 2, aboveGoalH),
        makeGlassMat(GW * 2)
      );
      panel.position.set(0, GH + aboveGoalH / 2, side * HL);
      panel.rotation.y = side === 1 ? Math.PI : 0;
      this.scene.add(panel);
    }

    // Matte architectural off-white corner stanchions + subtle translucent top stadium rim (never blocks broadcast cam!)
    for (let i = 0; i < wallPts.length; i++) {
      const [x, z] = wallPts[i];
      const stanchion = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.22, H, 10),
        new THREE.MeshStandardMaterial({
          color: COLOR_WALL_CERAMIC,
          roughness: 0.55,
          metalness: 0.0,
          transparent: true,
        })
      );
      stanchion.position.set(x, H / 2, z); // no castShadow: 20 m posts would streak across the turf
      this.stanchions.push(stanchion);
      this.scene.add(stanchion);
    }
    const rimPts = wallPts.map(([x, z]) => new THREE.Vector3(x, H, z));
    rimPts.push(new THREE.Vector3(wallPts[0][0], H, wallPts[0][1]));
    this.scene.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(rimPts),
        new THREE.LineBasicMaterial({ color: 0xf7f5ef, transparent: true, opacity: 0.55 })
      )
    );

    // 4. Tactile Arcade Goals (Blue +Z, Orange -Z)
    const netMat = new THREE.MeshBasicMaterial({
      map: createNetTexture(),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    for (const side of [-1, 1] as const) {
      const isBlue = side === 1;
      const col = isBlue ? COLOR_BLUE : COLOR_ORANGE;
      const zGoal = side * HL;
      const frameMat = new THREE.MeshStandardMaterial({
        color: col,
        emissive: isBlue ? 0x002677 : 0x7a2200,
        emissiveIntensity: 0.14,
        roughness: 0.28,
        metalness: 0.18,
      });

      // Sturdy square goalposts + crossbar. The sun sits behind the Blue (+Z) goal, so only that frame
      // would throw a hard diagonal across the turf.
      for (const xSign of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.55, GH + 0.3, 0.55), frameMat);
        post.position.set(xSign * GW, GH / 2, zGoal);
        post.castShadow = !isBlue;
        this.scene.add(post);
      }
      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(GW * 2 + 0.55, 0.55, 0.55), frameMat);
      crossbar.position.set(0, GH, zGoal);
      crossbar.castShadow = !isBlue;
      this.scene.add(crossbar);

      // Goal box shell & crisp white net lattice
      const goalFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(GW * 2, GD),
        new THREE.MeshStandardMaterial({
          color: isBlue ? 0xcfdcf0 : 0xf0dcd0,
          roughness: 0.85,
        })
      );
      goalFloor.rotation.x = -Math.PI / 2;
      goalFloor.position.set(0, 0.01, zGoal + side * (GD / 2));
      goalFloor.receiveShadow = true;
      this.scene.add(goalFloor);

      // Taut white athletic net: back, roof and both sides merged into one draw call
      const back = netPanel(GW * 2, GH).translate(0, GH / 2, zGoal + side * GD);
      const roof = netPanel(GW * 2, GD).rotateX(Math.PI / 2).translate(0, GH, zGoal + side * (GD / 2));
      const left = netPanel(GD, GH).rotateY(Math.PI / 2).translate(-GW, GH / 2, zGoal + side * (GD / 2));
      const right = netPanel(GD, GH).rotateY(Math.PI / 2).translate(GW, GH / 2, zGoal + side * (GD / 2));
      const panels = [back, roof, left, right];
      this.scene.add(new THREE.Mesh(mergeGeometries(panels), netMat));
      for (const p of panels) p.dispose();

      // Crisp net grid wireframe
      const wire = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(GW * 2, GH, GD)),
        new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.7 })
      );
      wire.position.set(0, GH / 2, zGoal + side * (GD / 2));
      this.scene.add(wire);
    }
  }

  private buildSoccerBall() {
    const group = new THREE.Group();
    const ballVisual = new THREE.Group();

    // Smooth single-sphere procedural truncated-icosahedron soccer ball (no bumpy protruding patches!)
    this.ballTexture = createSoccerBallTexture();
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R, 36, 28),
      new THREE.MeshStandardMaterial({
        map: this.ballTexture,
        roughness: 0.38,
        metalness: 0.04,
      })
    );
    core.castShadow = true;
    ballVisual.add(core);

    // Subtle 1.045x BackSide outline shell so the ball separates crisply against pale skies & stands
    const outline = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R * 1.045, 24, 18),
      new THREE.MeshBasicMaterial({
        color: 0x26324a,
        side: THREE.BackSide,
      })
    );
    ballVisual.add(outline);

    group.add(ballVisual);

    // Clean crisp ground-projection ring when ball is airborne
    const ringGeo = new THREE.RingGeometry(BALL_R * 0.85, BALL_R * 1.12, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const groundRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      })
    );
    groundRing.position.y = 0.06;

    const dropPositions = new Float32Array(6);
    const dropGeo = new THREE.BufferGeometry();
    dropGeo.setAttribute("position", new THREE.BufferAttribute(dropPositions, 3));
    const dropLine = new THREE.Line(
      dropGeo,
      new THREE.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.25 })
    );

    return { group, ballVisual, groundRing, dropLine, dropPositions };
  }

  /** Car numbers are reused from match to match, and the same number can belong to the other team. */
  private carVisual(car: CarFrame): CarVisual {
    let vis = this.cars.get(car.id);
    if (vis && vis.team !== car.team) {
      this.disposeCarVisual(vis);
      this.cars.delete(car.id);
      vis = undefined;
    }
    if (!vis) {
      vis = this.createCarVisual(car);
      this.cars.set(car.id, vis);
    }
    return vis;
  }

  private createCarVisual(car: CarFrame): CarVisual {
    const isBlue = car.team === "blue";
    const bodyColor = isBlue ? COLOR_BLUE : COLOR_ORANGE;
    const accentColor = isBlue ? COLOR_BLUE_LIGHT : COLOR_ORANGE_LIGHT;

    // Assign subtle livery stripe variant (0, 1, 2) per teammate on the squad
    let teamCount = 0;
    for (const [id] of this.cars.entries()) {
      const existing = this.currFrame?.cars.find((c) => c.id === id);
      if (existing && existing.team === car.team) teamCount++;
    }
    const built = buildStylizedCar(car.team, teamCount);
    const group = built.root;
    const flameGroup = built.flameGroup;
    this.scene.add(group);

    // Clean high-contrast team locator ring on the grass directly below the car (shared geometry)
    const groundMarker = new THREE.Mesh(
      this.sharedGroundMarkerGeo,
      new THREE.MeshBasicMaterial({
        color: bodyColor,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
      })
    );
    groundMarker.position.y = 0.05;
    this.scene.add(groundMarker);

    // Crisp tapered boost ribbon trail (replaces invisible 1px WebGL line; 0.46 m tapering to 0)
    const maxTrail = 24;
    const trailPts = new Float32Array(maxTrail * 3);
    const trailVertices = new Float32Array(maxTrail * 2 * 3);
    const trailColors = new Float32Array(maxTrail * 2 * 3);
    const trailIdx: number[] = [];
    const ribbonCol = new THREE.Color(isBlue ? 0x38bdf8 : 0xff8a2b);
    for (let i = 0; i < maxTrail; i++) {
      const fade = i / (maxTrail - 1);
      for (let side = 0; side < 2; side++) {
        const o = (i * 2 + side) * 3;
        trailColors[o] = ribbonCol.r * (0.65 + 0.35 * fade);
        trailColors[o + 1] = ribbonCol.g * (0.65 + 0.35 * fade);
        trailColors[o + 2] = ribbonCol.b * (0.65 + 0.35 * fade);
      }
      if (i < maxTrail - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        trailIdx.push(a, b, c, b, d, c);
      }
    }
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute("position", new THREE.BufferAttribute(trailVertices, 3));
    trailGeo.setAttribute("color", new THREE.BufferAttribute(trailColors, 3));
    trailGeo.setIndex(trailIdx);
    trailGeo.setDrawRange(0, 0);
    const trailMesh = new THREE.Mesh(
      trailGeo,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.46,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    trailMesh.frustumCulled = false;
    this.scene.add(trailMesh);

    // Clean Lab-Diagram Plan Overlay with pre-allocated fixed GPU buffers (0 per-frame reallocs)
    const intentGroup = new THREE.Group();

    const pathPositions = new Float32Array(MAX_PATH_PTS * 3);
    const pathGeo = new THREE.BufferGeometry();
    pathGeo.setAttribute("position", new THREE.BufferAttribute(pathPositions, 3));
    pathGeo.setAttribute("lineDistance", new THREE.BufferAttribute(new Float32Array(MAX_PATH_PTS), 1));
    pathGeo.setDrawRange(0, 0);
    const pathLine = new THREE.Line(
      pathGeo,
      new THREE.LineDashedMaterial({
        color: bodyColor,
        dashSize: 0.9,
        gapSize: 0.55,
        transparent: true,
        opacity: 0.85,
      })
    );

    const ballPredPositions = new Float32Array(MAX_BALL_PRED_PTS * 3);
    const ballPredGeo = new THREE.BufferGeometry();
    ballPredGeo.setAttribute("position", new THREE.BufferAttribute(ballPredPositions, 3));
    ballPredGeo.setAttribute(
      "lineDistance",
      new THREE.BufferAttribute(new Float32Array(MAX_BALL_PRED_PTS), 1)
    );
    ballPredGeo.setDrawRange(0, 0);
    const ballPredLine = new THREE.Line(
      ballPredGeo,
      new THREE.LineDashedMaterial({
        color: accentColor,
        dashSize: 0.6,
        gapSize: 0.45,
        transparent: true,
        opacity: 0.6,
      })
    );

    const aimPositions = new Float32Array(6);
    const aimGeo = new THREE.BufferGeometry();
    aimGeo.setAttribute("position", new THREE.BufferAttribute(aimPositions, 3));
    aimGeo.setAttribute("lineDistance", new THREE.BufferAttribute(new Float32Array(2), 1));
    aimGeo.setDrawRange(0, 0);
    const aimLine = new THREE.Line(
      aimGeo,
      new THREE.LineDashedMaterial({
        color: 0x0f172a,
        dashSize: 0.6,
        gapSize: 0.5,
        transparent: true,
        opacity: 0.32,
      })
    );

    const targetDisc = new THREE.Mesh(
      this.sharedTargetDiscGeo,
      new THREE.MeshBasicMaterial({
        color: bodyColor,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
      })
    );

    const pinPositions = new Float32Array(6);
    const pinGeo = new THREE.BufferGeometry();
    pinGeo.setAttribute("position", new THREE.BufferAttribute(pinPositions, 3));
    const targetPin = new THREE.Line(
      pinGeo,
      new THREE.LineBasicMaterial({ color: bodyColor, transparent: true, opacity: 0.55 })
    );

    intentGroup.add(pathLine, ballPredLine, aimLine, targetDisc, targetPin);
    this.scene.add(intentGroup);

    return {
      team: car.team,
      group,
      groundMarker,
      flameGroup,
      frontWheelPivots: built.frontWheelPivots,
      wheelMeshes: built.wheelMeshes,
      trailMesh,
      trailPts,
      trailVertices,
      trailCount: 0,
      intentGroup,
      pathLine,
      pathPositions,
      ballPredLine,
      ballPredPositions,
      aimLine,
      aimPositions,
      targetDisc,
      targetPin,
      pinPositions,
      intentDirty: true,
      directorOpacity: 1,
    };
  }

  public setDrivers(names: Map<number, string>): void {
    this.drivers = names;
  }

  public setCinemaConfig(
    preset: CinemaCamPreset,
    fixedSize: { w: number; h: number } | null,
    onAfterRender?: (canvas: HTMLCanvasElement, visibleOverlays: ProjectedCarOverlay[]) => void
  ): void {
    this.cinemaCam = preset;
    this.cinemaTime = 0;
    this.cinemaFixedSize = fixedSize;
    this.onAfterRender = onAfterRender;
    if (fixedSize) {
      this.viewportW = fixedSize.w;
      this.viewportH = fixedSize.h;
      this.camera.aspect = fixedSize.w / fixedSize.h;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(2);
      this.renderer.setSize(fixedSize.w, fixedSize.h, false);
      this.renderer.domElement.style.width = "100%";
      this.renderer.domElement.style.height = "auto";
      this.renderer.domElement.style.aspectRatio = `${fixedSize.w} / ${fixedSize.h}`;
      this.renderer.domElement.style.display = "block";
    }
  }

  /** Hard cut to the current frame: ball, cars and overlays in place first, then the camera on them. */
  public snapCameraToTarget(): void {
    this.updateEntities(0.5, performance.now()); // long enough for labels and the trajectory fork to fade in
    this.camPosVel.setScalar(0);
    this.camLookVel.setScalar(0);
    this.updateCamera(2.5);
  }

  public setPads(staticPads: PadStatic[]): void {
    // The 34 boost pads never move — skip rebuild across rematches & Gauntlet drills!
    if (this.padsInitializedCount === staticPads.length && this.pads.length === staticPads.length) {
      return;
    }

    // Dispose any prior pad meshes cleanly
    for (const child of [...this.padsGroup.children]) {
      this.padsGroup.remove(child);
      if (child instanceof THREE.InstancedMesh || child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
    this.pads = [];
    this.padsInitializedCount = staticPads.length;

    // Flush pale-slate pad bases (no black-hole shadows!) + soft amber orbs that defer to the white ball
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0xc3cfd6,
      roughness: 0.72,
      metalness: 0.0,
    });
    const orbMat = new THREE.MeshStandardMaterial({
      color: COLOR_BOOST_PAD,
      emissive: 0xc98f2a,
      emissiveIntensity: 0.12,
      roughness: 0.55,
      metalness: 0.0,
    });

    const bigBaseGeo = new THREE.CylinderGeometry(0.95, 1.0, 0.05, 20);
    const smallBaseGeo = new THREE.CylinderGeometry(0.46, 0.5, 0.05, 16);
    const bigOrbGeo = new THREE.SphereGeometry(0.44, 16, 12);
    const smallOrbGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.13, 14);

    const bigCount = staticPads.filter((p) => p.is_big).length;
    const smallCount = staticPads.length - bigCount;

    // Render all 34 static pad bases using just 2 InstancedMeshes (cuts 34 draw calls -> 2!)
    const bigBases = bigCount > 0 ? new THREE.InstancedMesh(bigBaseGeo, baseMat, bigCount) : null;
    const smallBases =
      smallCount > 0 ? new THREE.InstancedMesh(smallBaseGeo, baseMat, smallCount) : null;
    if (bigBases) {
      bigBases.receiveShadow = true;
      this.padsGroup.add(bigBases);
    }
    if (smallBases) {
      smallBases.receiveShadow = true;
      this.padsGroup.add(smallBases);
    }

    const dummyMat = new THREE.Matrix4();
    let bi = 0;
    let si = 0;
    for (const p of staticPads) {
      const pos = simToThree(p.pos, this.tmpVec);
      dummyMat.makeTranslation(pos.x, 0.04, pos.z);
      if (p.is_big) {
        bigBases?.setMatrixAt(bi++, dummyMat);
      } else {
        smallBases?.setMatrixAt(si++, dummyMat);
      }

      const mesh = new THREE.Mesh(p.is_big ? bigOrbGeo : smallOrbGeo, orbMat);
      mesh.position.set(pos.x, p.is_big ? 0.78 : 0.13, pos.z);
      mesh.castShadow = p.is_big;
      this.padsGroup.add(mesh);

      this.pads.push({ mesh, isBig: p.is_big, wasActive: true, respawnAnim: 1 });
    }
    if (bigBases) bigBases.instanceMatrix.needsUpdate = true;
    if (smallBases) smallBases.instanceMatrix.needsUpdate = true;
  }

  public setPhysicsMesh(meshData: ArenaMeshData): void {
    if (this.physicsMeshWire) {
      this.scene.remove(this.physicsMeshWire);
      this.physicsMeshWire.geometry.dispose();
    }
    const positions: number[] = [];
    for (const [a, b, c] of meshData.tris) {
      const va = simToThree(meshData.verts[a]);
      const vb = simToThree(meshData.verts[b]);
      const vc = simToThree(meshData.verts[c]);
      positions.push(
        va.x, va.y, va.z, vb.x, vb.y, vb.z,
        vb.x, vb.y, vb.z, vc.x, vc.y, vc.z,
        vc.x, vc.y, vc.z, va.x, va.y, va.z
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    this.physicsMeshWire = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.28 })
    );
    this.physicsMeshWire.visible = this.settings.showPhysicsMesh;
    this.scene.add(this.physicsMeshWire);
  }

  public setCameraMode(mode: CameraMode): void {
    const prev = this.cameraMode;
    this.cameraMode = mode;
    if (prev !== mode) {
      this.camPosVel.setScalar(0);
      this.camLookVel.setScalar(0);
    }
    if (mode === "free") {
      if (prev !== "free") {
        // Seamless handoff to OrbitControls right where the camera is already looking
        this.orbit.target.copy(this.camLook);
        this.camera.position.copy(this.camPos);
      }
      this.orbit.enabled = true;
      this.orbit.update();
    } else {
      this.orbit.enabled = false;
    }
  }

  public setSettings(s: SceneOverlaySettings): void {
    this.settings = s;
    if (this.physicsMeshWire) {
      this.physicsMeshWire.visible = s.showPhysicsMesh;
    }
  }

  public clearTrails(): void {
    for (const vis of this.cars.values()) {
      vis.trailCount = 0;
      vis.trailMesh.geometry.setDrawRange(0, 0);
    }
  }

  public triggerBurst(simPos: Vec3, team?: Team, isDemo = false): void {
    const color =
      team === "blue" ? COLOR_BLUE : team === "orange" ? COLOR_ORANGE : COLOR_BOOST;
    const basePos = simToThree(simPos, this.tmpVec).clone();

    // 1. Turf-flat GLSL shockwave ring (zero z-fighting, zero chunky vertical donut!)
    this.shockwaveUniforms.uColor.value.setHex(color);
    this.shockwaveUniforms.uMaxR.value = isDemo ? 9.5 : 28.0;
    this.shockwaveUniforms.uT.value = 0;
    this.shockwaveMesh.position.set(basePos.x, 0.09, basePos.z);
    this.shockwaveMesh.visible = true;
    this.shockwaveAge = 0;
    this.shockwaveMaxAge = isDemo ? 0.42 : 0.65;

    // 2. Instanced gravity-obeying confetti burst (220 pieces on goals, 45 on demos)
    const count = isDemo ? 45 : 220;
    this.confettiActiveCount = count;
    const teamCol = new THREE.Color(color);
    const whiteCol = new THREE.Color(0xffffff);
    const goldCol = new THREE.Color(0xffd60a);
    const towardMidZ = isDemo ? 0 : basePos.z > 0 ? -1 : 1;

    for (let i = 0; i < count; i++) {
      const p = this.confettiPool[i];
      p.pos.set(
        basePos.x + (Math.random() - 0.5) * (isDemo ? 1.2 : 5.5),
        Math.max(0.6, basePos.y + (Math.random() - 0.3) * (isDemo ? 1.2 : 3.2)),
        basePos.z + (Math.random() - 0.5) * 2.0
      );
      const spreadAng = Math.random() * Math.PI * 2;
      const radialSpd = (isDemo ? 4 : 7) + Math.random() * (isDemo ? 8 : 14);
      p.vel.set(
        Math.cos(spreadAng) * radialSpd,
        (isDemo ? 5 : 9) + Math.random() * (isDemo ? 7 : 13),
        Math.sin(spreadAng) * radialSpd + towardMidZ * (10 + Math.random() * 14)
      );
      p.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      p.angVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
      p.age = 0;
      p.maxAge = (isDemo ? 0.9 : 1.7) + Math.random() * 0.45;
      p.scale = (isDemo ? 0.85 : 1.0) + Math.random() * 0.65;

      const r = Math.random();
      this.confettiMesh.setColorAt(i, r < 0.6 ? teamCol : r < 0.9 ? whiteCol : goldCol);
    }
    if (this.confettiMesh.instanceColor) this.confettiMesh.instanceColor.needsUpdate = true;
    this.confettiMesh.count = count;
    this.confettiMesh.visible = true;

    // 3. Rising warm cream dust puffs
    const dCount = isDemo ? 6 : 14;
    this.dustActiveCount = dCount;
    for (let i = 0; i < dCount; i++) {
      const d = this.dustPool[i];
      const ang = (i / dCount) * Math.PI * 2 + Math.random() * 0.3;
      const rad = (isDemo ? 0.6 : 1.5) + Math.random() * (isDemo ? 1.0 : 3.2);
      d.pos.set(
        basePos.x + Math.cos(ang) * rad,
        Math.max(0.7, basePos.y * 0.5 + Math.random() * 1.4),
        basePos.z + Math.sin(ang) * rad + towardMidZ * 1.6
      );
      d.vel.set(
        Math.cos(ang) * (isDemo ? 2.5 : 4.5),
        2.2 + Math.random() * 3.0,
        Math.sin(ang) * (isDemo ? 2.5 : 4.5) + towardMidZ * 4.5
      );
      d.age = 0;
      d.maxAge = isDemo ? 0.55 : 0.85;
      d.baseScale = isDemo ? 0.8 : 1.3 + Math.random() * 0.9;
    }
    this.dustMesh.count = dCount;
    this.dustMesh.visible = true;

    // 4. Crisp subtle FOV impact punch on goals (48° -> 45.2° -> 48°)
    if (!isDemo) {
      this.fovPunchAge = 0;
      this.goalFxAge = 0;
    }
  }

  /**
   * Push a live browser WASM worker frame; ArenaScene interpolates alpha automatically
   * inside its single synchronized requestAnimationFrame loop (no duplicate rAF!).
   */
  public pushLiveFrame(
    prev: ReplayFrame | null,
    curr: ReplayFrame,
    arrivalMs: number,
    speed: number,
    playing: boolean
  ): void {
    this.liveStreamMode = true;
    this.liveArrivalMs = arrivalMs;
    this.liveExpectedStepMs = 1000 / (30 * Math.max(0.25, speed));
    this.livePlaying = playing;
    this.setFrame(prev, curr, 0, true);
  }

  public setLivePlayback(speed: number, playing: boolean): void {
    this.liveExpectedStepMs = 1000 / (30 * Math.max(0.25, speed));
    this.livePlaying = playing;
  }

  public setFrame(
    prev: ReplayFrame | null,
    curr: ReplayFrame,
    alpha: number,
    fromLive = false
  ): void {
    if (!fromLive) this.liveStreamMode = false;
    const isNewFrame = this.currFrame?.tick !== curr.tick;
    this.prevFrame = prev;
    this.currFrame = curr;
    this.interpAlpha = THREE.MathUtils.clamp(alpha, 0, 1);

    if (isNewFrame) {
      const jumped = prev ? Math.abs(curr.tick - prev.tick) > 4 : true;
      if (jumped) this.clearTrails();

      for (const car of curr.cars) {
        const vis = this.carVisual(car);
        if (car.intent) {
          vis.lastIntent = car.intent;
          vis.intentDirty = true;
        }
        if (!car.is_demoed) {
          const boosting = car.controls.boost && car.boost > 0.5;
          const maxTrail = vis.trailPts.length / 3;
          if (boosting) {
            const p = simToThree(car.pos, this.tmpVec);
            const yVal = Math.max(0.22, p.y + 0.16);
            // No streaks across the pitch when a car is put back for a kickoff or serve.
            const last = (vis.trailCount - 1) * 3;
            if (last >= 0 && Math.hypot(p.x - vis.trailPts[last], p.z - vis.trailPts[last + 2]) > TRAIL_JUMP) {
              vis.trailCount = 0;
            }
            if (vis.trailCount < maxTrail) {
              const o = vis.trailCount * 3;
              vis.trailPts[o] = p.x;
              vis.trailPts[o + 1] = yVal;
              vis.trailPts[o + 2] = p.z;
              vis.trailCount++;
            } else {
              vis.trailPts.copyWithin(0, 3);
              const o = (maxTrail - 1) * 3;
              vis.trailPts[o] = p.x;
              vis.trailPts[o + 1] = yVal;
              vis.trailPts[o + 2] = p.z;
            }
          } else if (vis.trailCount > 0) {
            // Smoothly drain ribbon when car stops boosting
            vis.trailPts.copyWithin(0, 3);
            vis.trailCount = Math.max(0, vis.trailCount - 1);
          }

          if (vis.trailCount >= 2) {
            const pts = vis.trailPts;
            const verts = vis.trailVertices;
            const n = vis.trailCount;
            for (let k = 0; k < n; k++) {
              const ox = pts[k * 3];
              const oy = pts[k * 3 + 1];
              const oz = pts[k * 3 + 2];
              const prevK = Math.max(0, k - 1);
              const nextK = Math.min(n - 1, k + 1);
              let dx = pts[nextK * 3] - pts[prevK * 3];
              let dz = pts[nextK * 3 + 2] - pts[prevK * 3 + 2];
              const dl = Math.hypot(dx, dz);
              if (dl > 0.001) {
                dx /= dl;
                dz /= dl;
              } else {
                dx = 1;
                dz = 0;
              }
              // Perpendicular ribbon half-width tapering from 0 at tail to 0.28 m at exhaust
              const halfW = (k / (n - 1)) * 0.28;
              const px = -dz * halfW;
              const pz = dx * halfW;
              const v0 = k * 6;
              verts[v0] = ox + px;
              verts[v0 + 1] = oy;
              verts[v0 + 2] = oz + pz;
              verts[v0 + 3] = ox - px;
              verts[v0 + 4] = oy;
              verts[v0 + 5] = oz - pz;
            }
            vis.trailMesh.geometry.attributes.position.needsUpdate = true;
            vis.trailMesh.geometry.setDrawRange(0, (n - 1) * 6);
          } else {
            vis.trailMesh.geometry.setDrawRange(0, 0);
          }
        }
      }
    }
  }

  private disposeCarVisual(vis: CarVisual): void {
    this.scene.remove(vis.group, vis.groundMarker, vis.trailMesh, vis.intentGroup);
    // Note: car body meshes + groundMarker/targetDisc geometries are shared; dispose only per-car buffers & mats
    (vis.groundMarker.material as THREE.Material).dispose();
    vis.trailMesh.geometry.dispose();
    (vis.trailMesh.material as THREE.Material).dispose();
    vis.pathLine.geometry.dispose();
    (vis.pathLine.material as THREE.Material).dispose();
    vis.ballPredLine.geometry.dispose();
    (vis.ballPredLine.material as THREE.Material).dispose();
    vis.aimLine.geometry.dispose();
    (vis.aimLine.material as THREE.Material).dispose();
    (vis.targetDisc.material as THREE.Material).dispose();
    vis.targetPin.geometry.dispose();
    (vis.targetPin.material as THREE.Material).dispose();
  }

  private computeDashedDistances(geo: THREE.BufferGeometry, count: number): void {
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const distAttr = geo.attributes.lineDistance as THREE.BufferAttribute;
    const pArr = posAttr.array as Float32Array;
    const dArr = distAttr.array as Float32Array;
    let total = 0;
    dArr[0] = 0;
    for (let i = 1; i < count; i++) {
      const o0 = (i - 1) * 3;
      const o1 = i * 3;
      const dx = pArr[o1] - pArr[o0];
      const dy = pArr[o1 + 1] - pArr[o0 + 1];
      const dz = pArr[o1 + 2] - pArr[o0 + 2];
      total += Math.sqrt(dx * dx + dy * dy + dz * dz);
      dArr[i] = total;
    }
    distAttr.needsUpdate = true;
  }

  private pickSpotlight(
    frame: ReplayFrame,
    team: Team,
    ballPos: THREE.Vector3,
    currentId: number
  ): number {
    let bestId = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < frame.cars.length; i++) {
      const car = frame.cars[i];
      if (car.team !== team || car.is_demoed) continue;
      let score = -simToThree(car.pos, this.tmpVec).distanceTo(ballPos);
      switch (this.cars.get(car.id)?.lastIntent?.role) {
        case "attack":
        case "shot":
        case "aerial":
        case "dribble":
        case "kickoff":
          score += 12;
          break;
        case "save":
        case "defend":
        case "clear":
          score += 6;
          break;
      }
      if (car.id === currentId) score += 5; // stay with the current car unless clearly beaten
      if (score > bestScore) {
        bestScore = score;
        bestId = car.id;
      }
    }
    return bestId;
  }

  private updateEntities(dt: number, now: number): void {
    const curr = this.currFrame;
    if (!curr) return;
    const prev = this.prevFrame ?? curr;
    const a = this.interpAlpha;

    // 1. Ball interpolation & exact quaternion spin (freezes cleanly when sim is paused!)
    simToThree(prev.ball_pos, this.tmpBallPos);
    simToThree(curr.ball_pos, this.tmpVec);
    this.tmpBallPos.lerp(this.tmpVec, a);
    const ballPos = this.tmpBallPos;
    this.ballGroup.position.copy(ballPos);

    const simTime = (curr.tick + a) / 30;
    const simDt =
      this.lastSimTime >= 0 && simTime > this.lastSimTime && simTime - this.lastSimTime < 0.25
        ? simTime - this.lastSimTime
        : 0;
    this.lastSimTime = simTime;

    if (simDt > 0) {
      const av = curr.ball_ang_vel;
      const axis = this.tmpVec3.set(av[0], av[2], -av[1]);
      const omega = axis.length();
      if (omega > 0.01) {
        axis.divideScalar(omega);
        this.tmpQuat0.setFromAxisAngle(axis, omega * simDt);
        this.ballMesh.quaternion.premultiply(this.tmpQuat0);
      }
    }

    const airborne = ballPos.y > BALL_R + 0.55;
    this.ballGroundRing.visible = airborne;
    this.ballGroundRing.position.set(ballPos.x, 0.06, ballPos.z);
    this.ballGroundRing.scale.setScalar(THREE.MathUtils.clamp(1 + ballPos.y * 0.045, 0.9, 2.0));
    this.ballDropLine.visible = airborne;
    if (airborne) {
      const dp = this.ballDropPositions;
      dp[0] = ballPos.x;
      dp[1] = 0.06;
      dp[2] = ballPos.z;
      dp[3] = ballPos.x;
      dp[4] = ballPos.y - BALL_R;
      dp[5] = ballPos.z;
      this.ballDropLine.geometry.attributes.position.needsUpdate = true;
    }

    // Mutator worlds: live fork between standard physics and what this world really does
    this.goalFxAge += dt;
    const pxScale =
      (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / this.viewportH;
    this.fork.update(curr, ballPos, dt, this.goalFxAge < 1.4, pxScale);
    this.markers.update(prev, curr, a);

    // 2. Boost pads (pure 32-bit split integer math — zero BigInt allocations!)
    const mask = curr.pad_active_mask;
    const maskLo = mask >>> 0;
    const maskHi = Math.floor(mask / 4294967296);
    for (let i = 0; i < this.pads.length; i++) {
      const active =
        i < 32 ? ((maskLo >>> i) & 1) === 1 : ((maskHi >>> (i - 32)) & 1) === 1;
      const pv = this.pads[i];
      if (active && !pv.wasActive) {
        pv.respawnAnim = 0.08;
      }
      pv.wasActive = active;
      pv.mesh.visible = active;
      if (active) {
        if (pv.respawnAnim < 1) {
          pv.respawnAnim = Math.min(1, pv.respawnAnim + dt * 6.5);
        }
        const s = 1 - Math.pow(1 - pv.respawnAnim, 3);
        pv.mesh.scale.setScalar(Math.max(0.05, s));
        if (pv.isBig) {
          pv.mesh.position.y = 0.78 + Math.sin(now * 0.004 + i) * 0.1;
        }
      }
    }

    // 3. Cars & 3v3 Live-Director Plan Overlays
    this.tmpSeenIds.clear();
    this.tmpSpotlightIds.clear();
    this.tmpPrevCars.clear();
    for (let i = 0; i < prev.cars.length; i++) {
      this.tmpPrevCars.set(prev.cars[i].id, prev.cars[i]);
    }
    const pulse = 0.92 + 0.16 * Math.sin(now * 0.007);

    // "Plans: Auto" surfaces exactly one car per team: its primary ball challenger or shooter
    if (this.settings.planMode !== "off") {
      this.spotlightBlue = this.pickSpotlight(curr, "blue", ballPos, this.spotlightBlue);
      this.spotlightOrange = this.pickSpotlight(curr, "orange", ballPos, this.spotlightOrange);
      if (this.spotlightBlue >= 0) this.tmpSpotlightIds.add(this.spotlightBlue);
      if (this.spotlightOrange >= 0) this.tmpSpotlightIds.add(this.spotlightOrange);
    }

    for (let i = 0; i < curr.cars.length; i++) {
      const car = curr.cars[i];
      this.tmpSeenIds.add(car.id);
      const vis = this.carVisual(car);

      const prevCar = this.tmpPrevCars.get(car.id) ?? car;
      simToThree(prevCar.pos, this.tmpVec);
      simToThree(car.pos, this.tmpVec2);
      this.tmpVec.lerp(this.tmpVec2, a);
      const pos = this.tmpVec;

      carBasisToQuat(prevCar, this.tmpQuat0);
      carBasisToQuat(car, this.tmpQuat1);

      vis.group.visible = !car.is_demoed;
      vis.group.position.copy(pos);
      vis.group.quaternion.copy(this.tmpQuat0).slerp(this.tmpQuat1, a);

      // Show crisp team ring cleanly when airborne, keep pitch clean when grounded
      const airborneCar = pos.y > 0.95;
      vis.groundMarker.visible = !car.is_demoed && airborneCar;
      vis.groundMarker.position.set(pos.x, 0.05, pos.z);

      const boosting = car.controls.boost && car.boost > 0.5 && !car.is_demoed;
      vis.flameGroup.visible = boosting;
      if (boosting) {
        const flick = 0.96 + 0.18 * Math.sin(now * 0.045 + car.id * 1.7);
        vis.flameGroup.scale.set(flick, 1, 1);
      }

      const steerRad = -car.controls.steer * 0.42;
      for (let k = 0; k < vis.frontWheelPivots.length; k++) {
        vis.frontWheelPivots[k].rotation.y = steerRad;
      }
      const fwdSpeed =
        car.vel[0] * car.forward[0] +
        car.vel[1] * car.forward[1] +
        car.vel[2] * car.forward[2];
      const spinDelta = -(fwdSpeed * S * simDt) / 0.28;
      for (let k = 0; k < vis.wheelMeshes.length; k++) {
        vis.wheelMeshes[k].rotation.z += spinDelta;
      }
      vis.trailMesh.visible = !car.is_demoed;

      const intent = vis.lastIntent;
      let targetOp = 0;
      if (!car.is_demoed && intent) {
        if (this.settings.planMode === "always") {
          targetOp = 1;
        } else if (this.settings.planMode === "auto") {
          targetOp = this.tmpSpotlightIds.has(car.id) ? 1 : 0;
        }
      }
      vis.directorOpacity += (targetOp - vis.directorOpacity) * Math.min(1, dt * 7);

      // In "Plans: On" (all 6 cars), keep the pitch razor-clean by showing only compact tethered icon+role tags
      const showGeom =
        this.settings.planMode === "auto" &&
        vis.directorOpacity > 0.12 &&
        !car.is_demoed &&
        Boolean(intent);
      vis.intentGroup.visible = showGeom;

      if (showGeom && intent) {
        const op = vis.directorOpacity;
        (vis.pathLine.material as THREE.LineDashedMaterial).opacity = 0.85 * op;
        (vis.ballPredLine.material as THREE.LineDashedMaterial).opacity = 0.58 * op;
        (vis.aimLine.material as THREE.LineDashedMaterial).opacity = 0.32 * op;
        (vis.targetDisc.material as THREE.MeshBasicMaterial).opacity = 0.85 * op;
        (vis.targetPin.material as THREE.LineBasicMaterial).opacity = 0.55 * op;

        // Only rewrite GPU line vertex buffers when intent updated (30 Hz max, 0 allocations!)
        if (vis.intentDirty) {
          vis.intentDirty = false;

          if (intent.planned_path && intent.planned_path.length >= 2) {
            const count = Math.min(MAX_PATH_PTS, intent.planned_path.length);
            const arr = vis.pathPositions;
            arr[0] = pos.x;
            arr[1] = Math.max(pos.y, 0.24);
            arr[2] = pos.z;
            for (let k = 1; k < count; k++) {
              simToThree(intent.planned_path[k], this.tmpVec2);
              const o = k * 3;
              arr[o] = this.tmpVec2.x;
              arr[o + 1] = Math.max(this.tmpVec2.y, 0.24);
              arr[o + 2] = this.tmpVec2.z;
            }
            vis.pathLine.geometry.attributes.position.needsUpdate = true;
            vis.pathLine.geometry.setDrawRange(0, count);
            this.computeDashedDistances(vis.pathLine.geometry, count);
            vis.pathLine.visible = true;
          } else {
            vis.pathLine.visible = false;
          }

          if (
            intent.predicted_ball &&
            intent.predicted_ball.length >= 2 &&
            !this.fork.enabled && // mutator worlds already show where the ball really goes
            this.tmpSpotlightIds.has(car.id)
          ) {
            const count = Math.min(MAX_BALL_PRED_PTS, intent.predicted_ball.length + 1);
            const arr = vis.ballPredPositions;
            arr[0] = ballPos.x;
            arr[1] = ballPos.y;
            arr[2] = ballPos.z;
            for (let k = 1; k < count; k++) {
              simToThree(intent.predicted_ball[k - 1], this.tmpVec2);
              const o = k * 3;
              arr[o] = this.tmpVec2.x;
              arr[o + 1] = this.tmpVec2.y;
              arr[o + 2] = this.tmpVec2.z;
            }
            vis.ballPredLine.geometry.attributes.position.needsUpdate = true;
            vis.ballPredLine.geometry.setDrawRange(0, count);
            this.computeDashedDistances(vis.ballPredLine.geometry, count);
            vis.ballPredLine.visible = true;
          } else {
            vis.ballPredLine.visible = false;
          }

          if (intent.target_pos) {
            simToThree(intent.target_pos, this.tmpVec2);
            vis.targetDisc.position.set(this.tmpVec2.x, 0.12, this.tmpVec2.z);
            vis.targetDisc.visible = true;
            const pa = vis.pinPositions;
            pa[0] = this.tmpVec2.x;
            pa[1] = 0.12;
            pa[2] = this.tmpVec2.z;
            pa[3] = this.tmpVec2.x;
            pa[4] = Math.max(1.2, this.tmpVec2.y);
            pa[5] = this.tmpVec2.z;
            vis.targetPin.geometry.attributes.position.needsUpdate = true;
            vis.targetPin.visible = true;
          } else {
            vis.targetDisc.visible = false;
            vis.targetPin.visible = false;
          }

          const distToBall = pos.distanceTo(ballPos);
          if (intent.aim_point && distToBall < 22 && this.tmpSpotlightIds.has(car.id)) {
            simToThree(intent.aim_point, this.tmpVec2);
            const aa = vis.aimPositions;
            aa[0] = ballPos.x;
            aa[1] = ballPos.y;
            aa[2] = ballPos.z;
            aa[3] = this.tmpVec2.x;
            aa[4] = this.tmpVec2.y;
            aa[5] = this.tmpVec2.z;
            vis.aimLine.geometry.attributes.position.needsUpdate = true;
            vis.aimLine.geometry.setDrawRange(0, 2);
            this.computeDashedDistances(vis.aimLine.geometry, 2);
            vis.aimLine.visible = true;
          } else {
            vis.aimLine.visible = false;
          }
        }

        if (vis.targetDisc.visible) {
          vis.targetDisc.scale.setScalar(pulse);
        }
      }
    }

    for (const [id, vis] of this.cars.entries()) {
      if (!this.tmpSeenIds.has(id)) {
        this.disposeCarVisual(vis);
        this.cars.delete(id);
      }
    }

    // 4. Animate sky clouds, campus fan/wind/motes, and goal/demo VFX (obeying active physics profile!)
    if (this.skyUniforms) {
      this.skyUniforms.uTime.value += dt;
    }
    this.campus?.update(dt);

    if (this.shockwaveAge < this.shockwaveMaxAge) {
      this.shockwaveAge += dt;
      const t = Math.min(1, this.shockwaveAge / this.shockwaveMaxAge);
      this.shockwaveUniforms.uT.value = t;
      if (t >= 1) this.shockwaveMesh.visible = false;
    }

    if (this.confettiActiveCount > 0) {
      let alive = 0;
      const drag = Math.exp(-1.1 * dt);
      for (let i = 0; i < this.confettiActiveCount; i++) {
        const p = this.confettiPool[i];
        p.age += dt;
        if (p.age >= p.maxAge) {
          this.vfxDummy.scale.setScalar(0);
          this.vfxDummy.updateMatrix();
          this.confettiMesh.setMatrixAt(i, this.vfxDummy.matrix);
          continue;
        }
        alive++;
        p.vel.x += this.particleWindX * dt;
        p.vel.y += this.particleGravityY * dt;
        p.vel.multiplyScalar(drag);
        p.pos.addScaledVector(p.vel, dt);
        if (p.pos.y < 0.08) {
          p.pos.y = 0.08;
          p.vel.multiplyScalar(0.35);
          p.vel.y = 0;
        }
        p.rot.x += p.angVel.x * dt;
        p.rot.y += p.angVel.y * dt;
        p.rot.z += p.angVel.z * dt;
        const fade = p.age > p.maxAge * 0.72 ? 1 - (p.age - p.maxAge * 0.72) / (p.maxAge * 0.28) : 1;
        this.vfxDummy.position.copy(p.pos);
        this.vfxDummy.rotation.copy(p.rot);
        this.vfxDummy.scale.setScalar(p.scale * Math.max(0, fade));
        this.vfxDummy.updateMatrix();
        this.confettiMesh.setMatrixAt(i, this.vfxDummy.matrix);
      }
      this.confettiMesh.instanceMatrix.needsUpdate = true;
      if (alive === 0) {
        this.confettiActiveCount = 0;
        this.confettiMesh.visible = false;
      }
    }

    if (this.dustActiveCount > 0) {
      let alive = 0;
      for (let i = 0; i < this.dustActiveCount; i++) {
        const d = this.dustPool[i];
        d.age += dt;
        if (d.age >= d.maxAge) {
          this.vfxDummy.scale.setScalar(0);
          this.vfxDummy.updateMatrix();
          this.dustMesh.setMatrixAt(i, this.vfxDummy.matrix);
          continue;
        }
        alive++;
        const t = d.age / d.maxAge;
        d.pos.addScaledVector(d.vel, dt);
        d.vel.multiplyScalar(Math.exp(-2.8 * dt));
        const sc = d.baseScale * (0.55 + t * 1.35) * (1 - t * 0.85);
        this.vfxDummy.position.copy(d.pos);
        this.vfxDummy.rotation.set(0, 0, 0);
        this.vfxDummy.scale.setScalar(Math.max(0.01, sc));
        this.vfxDummy.updateMatrix();
        this.dustMesh.setMatrixAt(i, this.vfxDummy.matrix);
      }
      this.dustMesh.instanceMatrix.needsUpdate = true;
      if (alive === 0) {
        this.dustActiveCount = 0;
        this.dustMesh.visible = false;
      }
    }

    if (this.fovPunchAge < 0.34) {
      this.fovPunchAge += dt;
      const t = Math.min(1, this.fovPunchAge / 0.34);
      const targetFov = 48 - 2.8 * Math.sin(t * Math.PI);
      if (Math.abs(this.camera.fov - targetFov) > 0.01) {
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
      }
    } else if (Math.abs(this.camera.fov - 48) > 0.01) {
      this.camera.fov = 48;
      this.camera.updateProjectionMatrix();
    }
  }

  private projectOverlays(): void {
    const curr = this.currFrame;
    if (!curr || !this.onProjections) return;

    // Fast path: when plans are completely hidden & faded out, pass empty array (0 projections!)
    if (this.settings.planMode === "off") {
      let anyVisible = false;
      for (const vis of this.cars.values()) {
        if (vis.directorOpacity > 0.08) {
          anyVisible = true;
          break;
        }
      }
      if (!anyVisible) {
        this.tmpProjected.length = 0;
        this.onProjections(this.tmpProjected);
        return;
      }
    }

    const w = this.viewportW;
    const h = this.viewportH;
    const isCompact = this.settings.planMode === "always";
    const padX = isCompact ? 46 : 106;
    const nearEdge = isCompact ? 84 : 160;
    const offX = isCompact ? 26 : 50;
    const offY = isCompact ? -30 : -40;
    this.tmpProjected.length = 0;
    this.tmpVisibleProjected.length = 0;

    // Ball footprint on screen, so a tag never covers the thing everyone is watching
    this.tmpVec.copy(this.ballGroup.position).project(this.camera);
    const ballX = (this.tmpVec.x * 0.5 + 0.5) * w;
    const ballY = (-this.tmpVec.y * 0.5 + 0.5) * h;
    const ballPx =
      (BALL_R * h) /
      (2 *
        Math.tan(deg(this.camera.fov) / 2) *
        Math.max(1, this.ballGroup.position.distanceTo(this.camera.position)));
    const clearX = ballPx + (isCompact ? 36 : 88);
    const clearY = ballPx + 12;

    for (let i = 0; i < curr.cars.length; i++) {
      const car = curr.cars[i];
      const vis = this.cars.get(car.id);
      if (!vis) continue;

      this.tmpVec.copy(vis.group.position);
      this.tmpVec.y += 1.25;
      this.tmpVec.project(this.camera);
      const inFront = this.tmpVec.z >= -1 && this.tmpVec.z <= 1;
      const sx = (this.tmpVec.x * 0.5 + 0.5) * w;
      const sy = (-this.tmpVec.y * 0.5 + 0.5) * h;

      // Off-screen cars are never clamped to the border: the tag fades with its car as it leaves frame
      const edgeDist = Math.min(sx, w - sx, sy, h - sy);
      const edgeFade = inFront ? THREE.MathUtils.clamp(edgeDist / OVERLAY_EDGE_FADE_PX, 0, 1) : 0;
      const opacity = vis.directorOpacity * edgeFade;
      // Auto: the outgoing car's tag drops at once, so a team never shows two plans mid-handover
      const selected = this.settings.planMode !== "auto" || this.tmpSpotlightIds.has(car.id);

      let item = this.projectedPool[i];
      if (!item) {
        item = {
          carId: 0,
          team: "blue",
          driver: "",
          carX: 0,
          carY: 0,
          tagX: 0,
          tagY: 0,
          visible: false,
          opacity: 0,
          role: "idle",
          label: "",
          compact: false,
          boost: 0,
          isDemoed: false,
        };
        this.projectedPool[i] = item;
      }
      let dirX = sx < nearEdge ? 1 : sx > w - nearEdge ? -1 : car.team === "blue" ? -1 : 1;
      let liftY = 0;
      if (Math.abs(sy + offY - ballY) < clearY) {
        if (Math.abs(sx + dirX * offX - ballX) < clearX) dirX = sx < ballX ? -1 : 1;
        if (Math.abs(sx + dirX * offX - ballX) < clearX) liftY = ballY - clearY - (sy + offY);
      }
      item.carId = car.id;
      item.team = car.team;
      item.driver = this.drivers.get(car.id) ?? "";
      item.carX = sx;
      item.carY = sy;
      item.tagX = THREE.MathUtils.clamp(sx + dirX * offX, padX, Math.max(padX, w - padX));
      // The narrow layout has a two-row scoreboard and a two-row dock
      const top = w <= 640 ? 116 : 82;
      const bottom = w <= 640 ? 140 : 104;
      item.tagY = THREE.MathUtils.clamp(sy + offY + liftY, top, Math.max(top, h - bottom));
      item.visible = selected && !car.is_demoed && opacity > 0.08;
      item.opacity = opacity;
      item.role = vis.lastIntent?.role ?? "idle";
      item.label = vis.lastIntent?.label ?? "";
      item.compact = isCompact;
      item.boost = Math.round(car.boost);
      item.isDemoed = car.is_demoed;
      this.tmpProjected.push(item);
      if (item.visible) this.tmpVisibleProjected.push(item);
    }

    // Multi-car iterative repulsion solver so up to 6 tethered pills NEVER overlap!
    const visTags = this.tmpVisibleProjected;
    const repW = isCompact ? 84 : 190;
    const repH = isCompact ? 27 : 32;
    for (let iter = 0; iter < 4; iter++) {
      for (let i = 0; i < visTags.length; i++) {
        for (let j = i + 1; j < visTags.length; j++) {
          const a = visTags[i];
          const b = visTags[j];
          const dx = Math.abs(a.tagX - b.tagX);
          const dy = Math.abs(a.tagY - b.tagY);
          if (dx < repW && dy < repH) {
            const push = (repH + 2 - dy) * 0.52;
            if (a.tagY <= b.tagY) {
              a.tagY = Math.max(82, a.tagY - push);
              b.tagY = Math.min(h - 102, b.tagY + push);
            } else {
              b.tagY = Math.max(82, b.tagY - push);
              a.tagY = Math.min(h - 102, a.tagY + push);
            }
          }
        }
      }
    }

    this.onProjections(this.tmpProjected);
  }

  private updateCamera(dt: number): void {
    const ballPos = this.ballGroup.position;

    if (this.cinemaCam !== "none") {
      this.cinemaTime += Math.min(dt, 0.05);
      const t = this.cinemaTime;

      if (this.cinemaCam === "volley_fixed") {
        // Rock-steady TV volleyball broadcast sideline angle across the 7 m net:
        // frames both halves cleanly with zero pan jitter (also yields huge GIF compression wins).
        this.camPos.set(35.5, 16.8, 5.5);
        this.camLook.set(0.0, 9.8, 0.0);
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(this.camLook);
        return;
      }

      if (this.cinemaCam === "goal_fixed") {
        // Locked-off shot of the orange goal. Like volley_fixed, a still background keeps GIFs small.
        this.camPos.set(7, 7.5, -HL + 27);
        this.camLook.set(1.5, 5.2, -HL);
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(this.camLook);
        return;
      }

      if (this.cinemaCam === "courier_close") {
        // Tighter, smooth aerial close-up for Crossed Wires so car tumbles, boost flames & beacons pop
        const car = this.currFrame?.cars[0];
        const vis = car ? this.cars.get(car.id) : undefined;
        const focus = vis ? this.tmpVec4.copy(ballPos).lerp(vis.group.position, 0.45) : this.tmpVec4.copy(ballPos);
        const angle = -0.25 + t * 0.14;
        const desiredPos = this.tmpVec.set(
          THREE.MathUtils.clamp(focus.x + Math.cos(angle) * 18.5, -HW + 3, HW + 8),
          THREE.MathUtils.clamp(focus.y + 4.8, 6.5, H - 1.8),
          THREE.MathUtils.clamp(focus.z + Math.sin(angle) * 14.0 + 4.5, -HL + 3, HL - 3)
        );
        const lookPt = this.tmpVec2.set(focus.x, Math.max(2.5, focus.y - 0.5), focus.z);
        const kPos = dt > 0.5 ? 1 : 1 - Math.exp(-5.0 * dt);
        const kLook = dt > 0.5 ? 1 : 1 - Math.exp(-7.5 * dt);
        this.camPos.lerp(desiredPos, kPos);
        this.camLook.lerp(lookPt, kLook);
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(this.camLook);
        return;
      }

      if (this.cinemaCam === "aerial_pov") {
        // Dynamic low-angle behind-car chase cam that tilts smoothly into the sky on fast aerials
        const car = this.currFrame?.cars[0];
        const vis = car ? this.cars.get(car.id) : undefined;
        if (car && vis) {
          const carPos = vis.group.position;
          const toBall = this.tmpVec.subVectors(ballPos, carPos);
          toBall.y = 0;
          if (toBall.lengthSq() < 0.25) toBall.set(0, 0, -1);
          toBall.normalize();
          const right = this.tmpVec3.crossVectors(toBall, this.tmpUpVec).normalize();
          const sideSwing = Math.sin(t * 0.65) * 3.8 + 2.4;
          const desiredPos = this.tmpVec2
            .copy(carPos)
            .addScaledVector(toBall, -11.5)
            .addScaledVector(right, sideSwing);
          desiredPos.y = THREE.MathUtils.clamp(carPos.y * 0.55 + 3.6, 2.4, H - 2.0);
          desiredPos.x = THREE.MathUtils.clamp(desiredPos.x, -HW + 2.2, HW - 2.2);
          desiredPos.z = THREE.MathUtils.clamp(desiredPos.z, -HL + 2.2, HL - 2.2);

          const lookPt = this.tmpVec4.copy(ballPos).lerp(carPos, 0.28);
          lookPt.y = Math.max(1.5, lookPt.y);

          const kPos = dt > 0.5 ? 1 : 1 - Math.exp(-7.0 * dt);
          const kLook = dt > 0.5 ? 1 : 1 - Math.exp(-9.0 * dt);
          this.camPos.lerp(desiredPos, kPos);
          this.camLook.lerp(lookPt, kLook);
          this.camera.position.copy(this.camPos);
          this.camera.lookAt(this.camLook);
          return;
        }
      }

      if (this.cinemaCam === "low_orbit") {
        // Dramatic low-to-mid sideline crane sweeping around soaring low-G Lunar Drift action
        const angle = -0.35 + t * 0.22;
        const radius = 34;
        const desiredPos = this.tmpVec.set(
          THREE.MathUtils.clamp(ballPos.x * 0.45 + Math.cos(angle) * radius, -HW + 3, HW + 14),
          THREE.MathUtils.clamp(12.5 + ballPos.y * 0.42 + Math.sin(t * 0.5) * 2.5, 9.5, 24),
          THREE.MathUtils.clamp(ballPos.z * 0.72 + Math.sin(angle) * 22 + 8, -HL * 0.85, HL * 0.85)
        );
        const lookPt = this.tmpVec2.set(
          ballPos.x * 0.82,
          Math.max(2.2, ballPos.y * 0.72),
          ballPos.z * 0.85
        );
        const k = dt > 0.5 ? 1 : 1 - Math.exp(-4.5 * dt);
        this.camPos.lerp(desiredPos, k);
        this.camLook.lerp(lookPt, dt > 0.5 ? 1 : 1 - Math.exp(-6.5 * dt));
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(this.camLook);
        return;
      }

      if (this.cinemaCam === "hero_sweep") {
        // Tight widescreen broadcast-style stadium dolly sweeping toward the scoring zone
        const sweep = Math.sin(t * 0.38) * 9.5;
        const desiredPos = this.tmpVec.set(
          THREE.MathUtils.clamp(34 + ballPos.x * 0.3 + sweep * 0.5, 26, 48),
          THREE.MathUtils.clamp(17.5 + ballPos.y * 0.45 - t * 0.65, 13.5, 28),
          THREE.MathUtils.clamp(ballPos.z * 0.72 + 13 - t * 1.4, -HL * 0.78, HL * 0.82)
        );
        const lookPt = this.tmpVec2.set(
          ballPos.x * 0.78,
          Math.max(1.4, ballPos.y * 0.62),
          ballPos.z * 0.82
        );
        const k = dt > 0.5 ? 1 : 1 - Math.exp(-4.8 * dt);
        this.camPos.lerp(desiredPos, k);
        this.camLook.lerp(lookPt, dt > 0.5 ? 1 : 1 - Math.exp(-7.2 * dt));
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(this.camLook);
        return;
      }
    }

    if (this.cameraMode === "free") {
      const panSpeed = 36 * dt;
      if (
        this.keysDown.has("KeyW") ||
        this.keysDown.has("KeyS") ||
        this.keysDown.has("KeyA") ||
        this.keysDown.has("KeyD")
      ) {
        const fwd = this.tmpVec;
        this.camera.getWorldDirection(fwd);
        fwd.y = 0;
        fwd.normalize();
        const right = this.tmpVec2.crossVectors(fwd, this.tmpUpVec).normalize();
        const delta = this.tmpVec3.set(0, 0, 0);
        if (this.keysDown.has("KeyW")) delta.addScaledVector(fwd, panSpeed);
        if (this.keysDown.has("KeyS")) delta.addScaledVector(fwd, -panSpeed);
        if (this.keysDown.has("KeyD")) delta.addScaledVector(right, panSpeed);
        if (this.keysDown.has("KeyA")) delta.addScaledVector(right, -panSpeed);
        this.camera.position.add(delta);
        this.orbit.target.add(delta);
      }
      this.orbit.update();
      this.camPos.copy(this.camera.position);
      this.camLook.copy(this.orbit.target);
      return;
    }

    if (this.cameraMode === "blue" || this.cameraMode === "orange") {
      const cars = this.currFrame?.cars;
      let car: CarFrame | undefined;
      let bestDist = Infinity;
      if (cars) {
        for (let i = 0; i < cars.length; i++) {
          const c = cars[i];
          if (c.team !== this.cameraMode || c.is_demoed) continue;
          const d = simToThree(c.pos, this.tmpVec).distanceTo(ballPos);
          if (d < bestDist) {
            bestDist = d;
            car = c;
          }
        }
      }
      const vis = car ? this.cars.get(car.id) : undefined;
      if (car && vis && !car.is_demoed) {
        const carPos = vis.group.position;
        const toBall = this.tmpVec.subVectors(ballPos, carPos);
        toBall.y = 0;
        if (toBall.lengthSq() < 0.2) toBall.set(0, 0, car.team === "blue" ? -1 : 1);
        toBall.normalize();
        const desiredPos = this.tmpVec2
          .copy(carPos)
          .addScaledVector(toBall, -10.5);
        desiredPos.y += 4.4;
        desiredPos.x = THREE.MathUtils.clamp(desiredPos.x, -HW + 2, HW - 2);
        desiredPos.z = THREE.MathUtils.clamp(desiredPos.z, -HL + 2, HL - 2);
        desiredPos.y = THREE.MathUtils.clamp(desiredPos.y, 2, H - 1.5);

        this.camPos.lerp(desiredPos, 1 - Math.exp(-7.5 * dt));
        this.camLook.lerp(ballPos, 1 - Math.exp(-8.5 * dt));
        this.camera.position.copy(this.camPos);
        this.camera.lookAt(this.camLook);
        return;
      }
    }

    this.updateAutoCamera(dt);
  }

  /**
   * Broadcast auto-director (zero allocations): the ball anchors the shot, only its nearest few
   * cars nudge the framing, and the camera trucks along so the ball stays near the middle of frame.
   */
  private updateAutoCamera(dt: number): void {
    const ball = this.markers.stage ?? this.ballGroup.position;
    const frame = this.currFrame;
    const shot = AUTO_SHOTS[this.profile];

    // A kickoff reset teleports the ball: glide over instead of whip-panning after it
    if (ball.distanceToSquared(this.autoLastBall) > 14 * 14) this.autoGlide = 1;
    this.autoLastBall.copy(ball);
    this.autoGlide = Math.max(0, this.autoGlide - dt / 1.6);

    // Distance at which a car stops counting: just past the 4th nearest, so rank swaps never pop
    const near = this.autoNearest.fill(Infinity);
    if (frame) {
      for (let i = 0; i < frame.cars.length; i++) {
        const vis = this.cars.get(frame.cars[i].id);
        if (!vis || frame.cars[i].is_demoed) continue;
        let d = vis.group.position.distanceTo(ball);
        for (let k = 0; k < near.length; k++) {
          if (d < near[k]) {
            const swap = near[k];
            near[k] = d;
            d = swap;
          }
        }
      }
    }
    const cutoff = near[AUTO_TRACKED_CARS];

    const focus = this.tmpVec.set(ball.x, 0, ball.z).multiplyScalar(4);
    let focusY = ball.y * 4;
    let weight = 4;
    if (frame) {
      for (let i = 0; i < frame.cars.length; i++) {
        const vis = this.cars.get(frame.cars[i].id);
        if (!vis || frame.cars[i].is_demoed) continue;
        const w = 0.6 * this.autoCarWeight(vis.group.position.distanceTo(ball), cutoff);
        focus.addScaledVector(vis.group.position, w);
        focusY += vis.group.position.y * w;
        weight += w;
      }
    }
    focus.y = 0;
    focus.multiplyScalar(1 / weight);
    focus.y = Math.max(1.2, (focusY / weight) * 0.68); // high balls rise in frame, turf stays visible
    // Near a wall, hold the shot slightly infield: frame pitch, not the empty apron outside it
    focus.x -= 0.4 * softExcess(focus.x, 22);
    focus.z -= 0.35 * softExcess(focus.z, 34);
    if (frame) {
      // Small lead along the ball's flight cancels the spring's lag on fast shots
      const lead = 0.16 * S;
      focus.x += THREE.MathUtils.clamp(frame.ball_vel[0] * lead, -4, 4);
      focus.z += THREE.MathUtils.clamp(-frame.ball_vel[1] * lead, -5, 5);
    }

    // Look over the camera-side wall instead of through it when low play hugs that sideline
    const nearSide =
      Math.max(
        THREE.MathUtils.smoothstep(ball.x, 20, 38),
        Math.sin(shot.azimuth) * THREE.MathUtils.smoothstep(ball.z, 26, 48)
      ) *
      (1 - THREE.MathUtils.smoothstep(ball.y, 3, 8));
    this.autoLift += (nearSide - this.autoLift) * (1 - Math.exp(-1.8 * dt));
    const elevation = shot.elevation + this.autoLift * (shot.wallElevation - shot.elevation);
    const dir = this.tmpVec2.set(
      Math.cos(elevation) * Math.cos(shot.azimuth),
      Math.sin(elevation),
      Math.cos(elevation) * Math.sin(shot.azimuth)
    );

    // Pull back only as far as needed to fit the ball and the cars that count
    const tanV = Math.tan(deg(this.camera.fov) / 2);
    const tanH = tanV * this.camera.aspect;
    let dist = this.autoFitDistance(ball, 1, focus, dir, tanH, tanV);
    if (frame) {
      for (let i = 0; i < frame.cars.length; i++) {
        const vis = this.cars.get(frame.cars[i].id);
        if (!vis || frame.cars[i].is_demoed) continue;
        const pos = vis.group.position;
        const w = this.autoCarWeight(pos.distanceTo(ball), cutoff);
        dist = Math.max(dist, this.autoFitDistance(pos, w, focus, dir, tanH, tanV));
      }
    }
    if (this.fork.visibility > 0.05) {
      const w = 0.7 * this.fork.visibility;
      dist = Math.max(dist, this.autoFitDistance(this.fork.actualEnd, w, focus, dir, tanH, tanV));
    }
    // An upright phone sees a narrow slice of the field, so it may pull back further
    const upright = THREE.MathUtils.clamp(0.95 / this.camera.aspect, 1, 1.6);
    dist = THREE.MathUtils.clamp(dist + 8, 41 * upright, 66 * upright);
    this.autoDist += (dist - this.autoDist) * (1 - Math.exp(-1.5 * dt));

    const camTarget = this.tmpVec3.set(focus.x, focus.y, focus.z * 0.94);
    camTarget.addScaledVector(dir, this.autoDist);
    camTarget.z = THREE.MathUtils.clamp(camTarget.z, -HL * 0.9, HL + 10);
    focus.y += shot.headroom * tanV * this.autoDist * (1 - this.autoLift);

    const ease = this.autoGlide * this.autoGlide;
    // Near-equal time constants make the camera truck with play; a large gap would whip-pan instead
    smoothDamp(this.camLook, focus, this.camLookVel, 0.42 + 0.6 * ease, dt);
    smoothDamp(this.camPos, camTarget, this.camPosVel, 0.48 + 0.6 * ease, dt);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  /** Corner posts between the Auto camera and the ball dissolve so they never slice through the play. */
  private fadeForegroundPosts(dt: number): void {
    const auto = this.cameraMode === "auto" && this.cinemaCam === "none";
    const cam = this.camera.position;
    const toBall = this.tmpVec.subVectors(this.ballGroup.position, cam).setY(0);
    const ballDist = toBall.length();
    toBall.divideScalar(Math.max(ballDist, 1e-3));
    const k = 1 - Math.exp(-7 * dt);
    for (const post of this.stanchions) {
      const depth =
        (post.position.x - cam.x) * toBall.x + (post.position.z - cam.z) * toBall.z;
      const mat = post.material;
      mat.opacity += ((auto && depth < ballDist + 4 ? 0 : 1) - mat.opacity) * k;
      post.visible = mat.opacity > 0.02;
    }
  }

  /** 1 for cars in the thick of play, easing to 0 by ~40 m or once they fall outside the nearest few. */
  private autoCarWeight(dist: number, cutoff: number): number {
    const rank = cutoff === Infinity ? 1 : THREE.MathUtils.clamp((cutoff - dist) / 6, 0, 1);
    return rank * (1 - THREE.MathUtils.smoothstep(dist, 14, 40));
  }

  /** Camera distance that keeps `p` inside the safe frame when looking at `focus` along -`dir`. */
  private autoFitDistance(
    p: THREE.Vector3,
    weight: number,
    focus: THREE.Vector3,
    dir: THREE.Vector3,
    tanH: number,
    tanV: number
  ): number {
    const rel = this.tmpVec4.subVectors(p, focus);
    const depth = rel.dot(dir);
    const flat = Math.hypot(dir.x, dir.z);
    const across = Math.abs((rel.x * dir.z - rel.z * dir.x) / flat);
    const up = Math.abs(rel.lengthSq() - depth * depth - across * across);
    return weight * (Math.max(across / (tanH * 0.74), Math.sqrt(up) / (tanV * 0.62)) + depth);
  }

  private onContentVisibilityChange = (ev: Event): void => {
    const skipped = (ev as Event & { skipped?: boolean }).skipped;
    this.pausedRendering = Boolean(skipped);
    if (!this.pausedRendering) {
      this.lastRenderTime = performance.now();
    }
  };

  private onDocumentVisibilityChange = (): void => {
    this.tabHidden = document.hidden;
    if (!this.tabHidden) {
      this.lastRenderTime = performance.now();
    }
  };

  private bindInputs(): void {
    const dom = this.renderer.domElement;

    const handoffToFree = () => {
      if (this.cameraMode !== "free") {
        this.setCameraMode("free");
        this.onCameraModeChange?.("free");
      }
    };

    // A mouse press takes over at once. A finger has to drag or pinch, so a stray tap keeps the Auto camera.
    const touches = new Map<number, PointerEvent>();
    const takeOver = () => {
      const held = [...touches.values()];
      touches.clear();
      handoffToFree();
      // OrbitControls was off when the fingers landed; replay them so this same gesture moves the camera
      for (const e of held) dom.dispatchEvent(new PointerEvent("pointerdown", e));
    };
    dom.addEventListener("pointerdown", (e) => {
      if (this.cameraMode === "free") return;
      if (e.pointerType !== "touch") return handoffToFree();
      touches.set(e.pointerId, e);
      if (touches.size > 1) takeOver();
    });
    dom.addEventListener("pointermove", (e) => {
      const start = touches.get(e.pointerId);
      if (start && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 10) takeOver();
    });
    for (const type of ["pointerup", "pointercancel"] as const) {
      dom.addEventListener(type, (e) => touches.delete(e.pointerId));
    }
    dom.addEventListener("wheel", handoffToFree, { passive: true });
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (
      document.activeElement &&
      ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)
    ) {
      return;
    }
    this.keysDown.add(e.code);
    if (["KeyW", "KeyA", "KeyS", "KeyD"].includes(e.code) && this.cameraMode !== "free") {
      this.setCameraMode("free");
      this.onCameraModeChange?.("free");
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private handleResize(): void {
    if (this.cinemaFixedSize) return;
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.viewportW = w;
    this.viewportH = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const dt = Math.min((now - this.lastRenderTime) / 1000, 0.05);
    this.lastRenderTime = now;
    if (this.pausedRendering || this.tabHidden) return;

    if (this.liveStreamMode && this.currFrame) {
      this.interpAlpha = this.livePlaying
        ? Math.min(1, Math.max(0, (now - this.liveArrivalMs) / this.liveExpectedStepMs))
        : 1;
    }

    // Update entities first -> update camera using fresh ball/car positions -> project crisp 2D overlays!
    this.updateEntities(dt, now);
    this.updateCamera(dt);
    this.fadeForegroundPosts(dt);
    this.projectOverlays();
    this.renderer.render(this.scene, this.camera);
    this.onAfterRender?.(this.renderer.domElement, this.tmpVisibleProjected);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.orbit.dispose();
    this.resizeObserver.disconnect();
    this.container.removeEventListener(
      "contentvisibilityautostatechange",
      this.onContentVisibilityChange
    );
    document.removeEventListener("visibilitychange", this.onDocumentVisibilityChange);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    for (const vis of this.cars.values()) {
      this.disposeCarVisual(vis);
    }
    this.cars.clear();
    this.campus?.dispose();
    this.fork.dispose();
    this.markers.dispose();
    this.sharedGroundMarkerGeo.dispose();
    this.sharedTargetDiscGeo.dispose();
    this.shockwaveMesh.geometry.dispose();
    (this.shockwaveMesh.material as THREE.Material).dispose();
    this.confettiMesh.geometry.dispose();
    (this.confettiMesh.material as THREE.Material).dispose();
    this.dustMesh.geometry.dispose();
    (this.dustMesh.material as THREE.Material).dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
