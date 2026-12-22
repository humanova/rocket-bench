import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { PhysicsProfile } from "../types";

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _c = new THREE.Color();

function bakeColored(
  src: THREE.BufferGeometry,
  hex: number,
  px = 0,
  py = 0,
  pz = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  _p.set(px, py, pz);
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _s.set(sx, sy, sz);
  _m4.compose(_p, _q, _s);
  g.applyMatrix4(_m4);
  if (!g.attributes.normal) g.computeVertexNormals();
  for (const k of Object.keys(g.attributes)) {
    if (k !== "position" && k !== "normal") g.deleteAttribute(k);
  }
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  _c.setHex(hex);
  for (let i = 0; i < n; i++) {
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

function mergeList(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error("CampusEnvironment: mergeGeometries failed");
  return merged;
}

/** Midfield landmarks on the -X sideline; the crosswind blows from here toward +X. */
const FAN_X = -55.5;
const SIDELINE_X = -48.5;

/** Windsock mast heads (x, y, z). Kept off the +X side so nothing crosses the broadcast camera. */
const WINDSOCKS: readonly [number, number, number][] = [
  [SIDELINE_X, 8.6, 11.5],
  [-39.5, 7.6, -48.5],
  [-39.5, 7.6, 48.5],
  [15.5, 7.6, -57.5],
  [-15.5, 7.6, 57.5],
];

/**
 * Architectural "Summer Vehicle Research Campus" landmarks & physics-mode environment cues.
 * Strictly minimalist lab-meets-arcade aesthetic (no spectators, ~11 total draw calls).
 */
export class CampusEnvironment {
  public readonly group = new THREE.Group();

  private fanRotor: THREE.Group;
  private fanSpeed = 0.35;
  private targetFanSpeed = 0.35;

  private anemometer: THREE.Mesh;
  private windsocks: THREE.InstancedMesh;
  private windLevel = 0;
  private targetWindLevel = 0;

  private moonMesh: THREE.Mesh;

  // Wind ribbons and lunar wisps are animated entirely in their vertex shaders (one uniform per frame)
  private windMesh: THREE.Mesh;
  private wispMesh: THREE.Mesh;
  private uTime = { value: 0 };

  private dummy = new THREE.Object3D();
  private elapsed = 0;

  constructor(ballTexture: THREE.CanvasTexture) {
    this.buildArchitecturalLandmarks(ballTexture);
    this.buildMasts();
    this.fanRotor = this.buildWindTunnelFan();
    this.anemometer = this.buildAnemometer();
    this.windsocks = this.buildWindsocks();
    this.buildTrees();
    this.moonMesh = this.buildDayMoon();
    this.windMesh = this.buildWindRibbons();
    this.wispMesh = this.buildLunarWisps();
  }

  private buildArchitecturalLandmarks(ballTexture: THREE.CanvasTexture): void {
    const parts: THREE.BufferGeometry[] = [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
    const hemi = new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2);

    const WHITE = 0xf7f5ef;
    const STONE = 0xf0eadc;
    const ROOF = 0xc9d6dc;
    const GLASS = 0x8fb5cf;
    const TRIM = 0x64748b;

    // 1. Two optical motion-capture gantries on the -X sideline (leaves the +X broadcast camera clear)
    for (const zCenter of [-29, 29]) {
      this.addSensorGantry(parts, box, cyl, zCenter);
    }
    for (const z of [-44, 44]) this.addLidarTower(parts, box, cyl, -45.5, z);

    // 2. Sawtooth-roof Robotics Research Lab Hall on the -X campus apron (x = -96..-118, z = -74..-18)
    const hallX = -106;
    const hallZ = -46;
    const hallW = 22;
    const hallL = 56;
    const hallH = 9.5;
    parts.push(bakeColored(box, WHITE, hallX, hallH / 2, hallZ, 0, 0, 0, hallW, hallH, hallL));
    // Subtle dark architectural plinth & clerestory window band
    parts.push(bakeColored(box, TRIM, hallX + hallW / 2 + 0.06, 0.6, hallZ, 0, 0, 0, 0.14, 1.2, hallL));
    parts.push(bakeColored(box, GLASS, hallX + hallW / 2 + 0.08, 6.2, hallZ, 0, 0, 0, 0.14, 2.2, hallL - 6));
    // 4 rhythmic sawtooth skylight bays along the roof
    for (let i = 0; i < 4; i++) {
      const bayZ = hallZ - hallL / 2 + 7 + i * 14;
      parts.push(
        bakeColored(box, ROOF, hallX, hallH + 1.7, bayZ, 0.28, 0, 0, hallW - 0.6, 0.45, 13.6)
      );
      parts.push(
        bakeColored(box, GLASS, hallX, hallH + 1.85, bayZ - 6.3, 0, 0, 0, hallW - 1.4, 3.3, 0.25)
      );
    }

    // 3. White Geodesic Observatory Dome behind Blue goal ((48, 0, 148), radius 14 m)
    parts.push(bakeColored(cyl, STONE, 48, 4.5, 148, 0, 0, 0, 14.2, 9.0, 14.2));
    parts.push(bakeColored(hemi, WHITE, 48, 8.8, 148, 0, 0, 0, 14.0, 14.0, 14.0));
    parts.push(bakeColored(box, ROOF, 48, 16.5, 137.5, 0.48, 0, 0, 3.8, 13.5, 1.8));

    // 4. Calibration Water Tower tripod stilts behind Orange goal ((-64, 0, -142))
    const tx = -64;
    const tz = -142;
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      const lx = tx + Math.cos(a) * 4.2;
      const lz = tz + Math.sin(a) * 4.2;
      parts.push(bakeColored(cyl, WHITE, lx, 13.5, lz, Math.sin(a) * 0.08, 0, -Math.cos(a) * 0.08, 0.45, 27, 0.45));
    }
    parts.push(bakeColored(cyl, STONE, tx, 24.5, tz, 0, 0, 0, 5.2, 0.9, 5.2));

    const staticGeo = mergeList(parts);
    const staticMesh = new THREE.Mesh(
      staticGeo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.72,
        metalness: 0.0,
      })
    );
    staticMesh.castShadow = true;
    staticMesh.receiveShadow = true;
    this.group.add(staticMesh);

    // Soccer-ball painted water tower sphere atop tripod (1 draw call, reuses procedural ball texture!)
    const towerBall = new THREE.Mesh(
      new THREE.SphereGeometry(6.2, 24, 18),
      new THREE.MeshStandardMaterial({
        map: ballTexture,
        roughness: 0.55,
        metalness: 0.0,
      })
    );
    towerBall.position.set(tx, 30.8, tz);
    this.group.add(towerBall);

    box.dispose();
    cyl.dispose();
    hemi.dispose();
  }

  /** Steel portal frames carrying a truss of tracking cameras, plus equipment plinths and a target board. */
  private addSensorGantry(
    parts: THREE.BufferGeometry[],
    box: THREE.BufferGeometry,
    cyl: THREE.BufferGeometry,
    zCenter: number
  ): void {
    const WHITE = 0xf7f5ef;
    const CONCRETE = 0xded8ca;
    const STEEL = 0x8c9aab;
    const DARK = 0x334155;
    const LENS = 0x5fa8d3;
    const xFront = -48.6;
    const xBack = -53.4;
    const len = 24;
    const top = 8.2;
    const xMid = (xFront + xBack) / 2;
    const add = (...args: Parameters<typeof bakeColored>) => parts.push(bakeColored(...args));

    add(box, CONCRETE, xMid - 0.2, 0.17, zCenter, 0, 0, 0, 7.4, 0.34, len + 2.2);

    for (const off of [-len / 2, 0, len / 2]) {
      const z = zCenter + off;
      for (const x of [xFront, xBack]) {
        add(box, CONCRETE, x, 0.55, z, 0, 0, 0, 1.15, 0.5, 1.15);
        add(box, WHITE, x, top / 2 + 0.3, z, 0, 0, 0, 0.42, top - 0.2, 0.42);
      }
      add(box, WHITE, xMid, top + 0.2, z, 0, 0, 0, xFront - xBack + 0.42, 0.44, 0.44);
      add(box, STEEL, xMid, top - 1.35, z, 0, 0, 0.56, 5.3, 0.16, 0.16);
    }

    // Front camera truss (two chords + zig-zag web) and a single rear tie beam
    add(box, WHITE, xFront, top + 0.95, zCenter, 0, 0, 0, 0.26, 0.26, len + 1.6);
    add(box, WHITE, xFront, top - 0.15, zCenter, 0, 0, 0, 0.26, 0.26, len + 1.6);
    add(box, WHITE, xBack, top + 0.2, zCenter, 0, 0, 0, 0.3, 0.36, len);
    const bays = 12;
    for (let i = 0; i < bays; i++) {
      const z = zCenter - len / 2 + ((i + 0.5) * len) / bays;
      add(box, STEEL, xFront, top + 0.4, z, i % 2 ? 0.5 : -0.5, 0, 0, 0.12, 0.12, 2.24);
    }

    // Tracking cameras slung under the truss, all angled down at the pitch
    for (let i = 0; i < 5; i++) {
      const z = zCenter + (i - 2) * 4.7;
      const tilt = -0.42;
      add(box, STEEL, xFront, top - 0.45, z, 0, 0, 0, 0.14, 0.6, 0.14);
      add(box, WHITE, xFront + 0.1, top - 0.98, z, 0, 0, tilt, 1.25, 0.72, 0.84);
      add(cyl, DARK, xFront + 0.82, top - 1.3, z, 0, 0, Math.PI / 2 + tilt, 0.3, 0.34, 0.3);
      add(cyl, LENS, xFront + 0.97, top - 1.37, z, 0, 0, Math.PI / 2 + tilt, 0.2, 0.1, 0.2);
    }

    // Equipment plinths with dark service panels
    for (const off of [-8.6, -5.6, 9.6]) {
      const z = zCenter + off;
      add(box, WHITE, xBack + 0.9, 1.44, z, 0, 0, 0, 1.5, 2.2, 2.2);
      add(box, DARK, xBack + 1.68, 1.62, z, 0, 0, 0, 0.08, 1.2, 1.6);
      add(box, LENS, xBack + 1.73, 1.98, z - 0.42, 0, 0, 0, 0.06, 0.2, 0.42);
    }

    // Calibration target board facing the pitch
    const cols = 7;
    const rows = 4;
    const cell = 0.72;
    const boardZ = zCenter + 4.6; // clear of the middle portal frame
    add(box, WHITE, xBack + 0.55, 2.9, boardZ, 0, 0, 0, 0.16, rows * cell + 0.5, cols * cell + 0.5);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if ((r + c) % 2) continue;
        const y = 2.9 + (r - (rows - 1) / 2) * cell;
        const z = boardZ + (c - (cols - 1) / 2) * cell;
        add(box, DARK, xBack + 0.65, y, z, 0, 0, 0, 0.06, cell, cell);
      }
    }
  }

  private addLidarTower(
    parts: THREE.BufferGeometry[],
    box: THREE.BufferGeometry,
    cyl: THREE.BufferGeometry,
    x: number,
    z: number
  ): void {
    parts.push(
      bakeColored(box, 0xded8ca, x, 0.4, z, 0, 0, 0, 2.2, 0.8, 2.2),
      bakeColored(cyl, 0xf7f5ef, x, 5.2, z, 0, 0, 0, 0.24, 9.0, 0.24),
      bakeColored(box, 0x8c9aab, x, 9.6, z, 0, 0, 0, 1.5, 0.18, 1.5),
      bakeColored(cyl, 0xf7f5ef, x, 9.95, z, 0, 0, 0, 0.7, 0.5, 0.7),
      bakeColored(cyl, 0x334155, x, 10.4, z, 0, 0, 0, 0.62, 0.42, 0.62),
      bakeColored(cyl, 0xf7f5ef, x, 10.75, z, 0, 0, 0, 0.7, 0.28, 0.7)
    );
  }

  /** Light masts and instrument poles: tall and thin, so they never cast shadows across the turf. */
  private buildMasts(): void {
    const parts: THREE.BufferGeometry[] = [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
    const WHITE = 0xf7f5ef;

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const mx = sx * 63;
        const mz = sz * 75; // behind the broadcast camera's rail, so masts never cross the shot
        const yaw = Math.atan2(-mx, -mz);
        parts.push(
          bakeColored(cyl, WHITE, mx, 17, mz, 0, 0, 0, 0.42, 34, 0.42),
          bakeColored(box, 0xf0eadc, mx, 0.7, mz, 0, yaw, 0, 2.2, 1.4, 2.2),
          bakeColored(box, WHITE, mx, 34.0, mz, 0, yaw, 0, 7.6, 1.4, 0.9),
          bakeColored(
            box,
            0xfff8e6,
            mx + Math.sin(yaw) * 0.52,
            33.8,
            mz + Math.cos(yaw) * 0.52,
            0.22,
            yaw,
            0,
            6.8,
            0.95,
            0.25
          )
        );
      }
    }

    for (const [x, y, z] of WINDSOCKS) {
      parts.push(
        bakeColored(cyl, WHITE, x, y / 2, z, 0, 0, 0, 0.13, y, 0.13),
        bakeColored(box, 0xded8ca, x, 0.2, z, 0, 0, 0, 1.0, 0.4, 1.0)
      );
    }
    parts.push(
      bakeColored(cyl, WHITE, SIDELINE_X, 4.5, -11.5, 0, 0, 0, 0.15, 9.0, 0.15),
      bakeColored(box, 0xded8ca, SIDELINE_X, 0.2, -11.5, 0, 0, 0, 1.2, 0.4, 1.2)
    );

    const mesh = new THREE.Mesh(
      mergeList(parts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.0 })
    );
    mesh.castShadow = false;
    this.group.add(mesh);
    box.dispose();
    cyl.dispose();
  }

  /** Three-cup anemometer beside the midfield fan (spins up with the crosswind). */
  private buildAnemometer(): THREE.Mesh {
    const parts: THREE.BufferGeometry[] = [];
    const arm = new THREE.BoxGeometry(1.7, 0.1, 0.1);
    const cup = new THREE.SphereGeometry(0.46, 12, 8, 0, Math.PI);
    const hub = new THREE.CylinderGeometry(0.2, 0.26, 0.6, 12);
    parts.push(bakeColored(hub, 0x334155));
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      parts.push(
        bakeColored(arm, 0x8c9aab, ca * 0.85, 0.05, -sa * 0.85, 0, a, 0),
        bakeColored(cup, 0x0e9aa7, ca * 1.8, 0.05, -sa * 1.8, 0, a, 0)
      );
    }
    arm.dispose();
    cup.dispose();
    hub.dispose();
    const mesh = new THREE.Mesh(
      mergeList(parts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide })
    );
    mesh.position.set(SIDELINE_X, 9.25, -11.5);
    this.group.add(mesh);
    return mesh;
  }

  /** Striped windsocks: hang limp in still air, stream along the true wind vector in Crosswind. */
  private buildWindsocks(): THREE.InstancedMesh {
    const parts: THREE.BufferGeometry[] = [];
    const bands = 5;
    const bandLen = 0.78;
    for (let i = 0; i < bands; i++) {
      const r0 = 0.62 - i * 0.075;
      const band = new THREE.CylinderGeometry(r0 - 0.075, r0, bandLen, 12, 1, true);
      band.rotateZ(-Math.PI / 2); // axis along +X, mouth at the mast
      parts.push(bakeColored(band, i % 2 ? 0xffffff : 0x0e9aa7, (i + 0.5) * bandLen, 0, 0));
      band.dispose();
    }
    const mesh = new THREE.InstancedMesh(
      mergeList(parts),
      new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      WINDSOCKS.length
    );
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  private buildWindTunnelFan(): THREE.Group {
    // Signature midfield wind-tunnel fan facing +X across the arena
    const fanBaseX = FAN_X;
    const fanY = 8.4;

    const shroudParts: THREE.BufferGeometry[] = [];
    const torus = new THREE.TorusGeometry(6.2, 0.85, 14, 36);
    torus.rotateY(Math.PI / 2);
    const duct = new THREE.CylinderGeometry(6.35, 6.65, 3.6, 32, 1, true);
    duct.rotateZ(Math.PI / 2);
    const pylon = new THREE.BoxGeometry(2.6, 7.6, 1.4);
    const footing = new THREE.BoxGeometry(4.8, 0.9, 13.5);
    const strut = new THREE.BoxGeometry(0.45, 12.2, 0.35);

    shroudParts.push(
      bakeColored(torus, 0xf7f5ef, fanBaseX + 1.6, fanY, 0),
      bakeColored(duct, 0xede8dc, fanBaseX, fanY, 0),
      bakeColored(pylon, 0xe8e2d3, fanBaseX, 3.8, -5.2),
      bakeColored(pylon, 0xe8e2d3, fanBaseX, 3.8, 5.2),
      bakeColored(footing, 0xdad4c5, fanBaseX, 0.45, 0),
      bakeColored(strut, 0xcbd5e1, fanBaseX - 1.1, fanY, 0, 0, 0, 0),
      bakeColored(strut, 0xcbd5e1, fanBaseX - 1.1, fanY, 0, Math.PI / 2, 0, 0)
    );

    const shroudMesh = new THREE.Mesh(
      mergeList(shroudParts),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.62,
        metalness: 0.0,
        side: THREE.DoubleSide,
      })
    );
    shroudMesh.castShadow = true;
    shroudMesh.receiveShadow = true;
    this.group.add(shroudMesh);

    torus.dispose();
    duct.dispose();
    pylon.dispose();
    footing.dispose();
    strut.dispose();

    // Rotating 6-blade aerodynamic rotor
    const rotorGroup = new THREE.Group();
    rotorGroup.position.set(fanBaseX + 0.5, fanY, 0);

    const rotorParts: THREE.BufferGeometry[] = [];
    const hub = new THREE.CylinderGeometry(1.15, 1.35, 1.8, 16);
    hub.rotateZ(Math.PI / 2);
    const cone = new THREE.ConeGeometry(1.15, 1.5, 16);
    cone.rotateZ(-Math.PI / 2);
    const blade = new THREE.BoxGeometry(0.16, 4.9, 1.15);

    rotorParts.push(
      bakeColored(hub, 0x475569, 0, 0, 0),
      bakeColored(cone, 0xf7f5ef, 1.65, 0, 0)
    );
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const b = bakeColored(blade, 0x5b6b7c, 0, 3.1, 0, 0, 0.34, 0);
      _m4.makeRotationX(a);
      b.applyMatrix4(_m4);
      rotorParts.push(b);
    }

    const rotorMesh = new THREE.Mesh(
      mergeList(rotorParts),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.45,
        metalness: 0.12,
      })
    );
    rotorGroup.add(rotorMesh);
    this.group.add(rotorGroup);

    hub.dispose();
    cone.dispose();
    blade.dispose();

    return rotorGroup;
  }

  private buildTrees(): void {
    // ~150 low-poly summer campus trees (2 InstancedMeshes total; keeps +X broadcast camera cone 100% clear!)
    const placements: Array<{ x: number; z: number; scale: number; rot: number; color: number }> = [];
    const greens = [0x4f8f4a, 0x6ba550, 0x8db84f];

    let seed = 4242;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed >>> 8) / 16777216;
    };

    for (let attempt = 0; attempt < 420 && placements.length < 152; attempt++) {
      const ang = rand() * Math.PI * 2;
      const rad = 104 + rand() * 126;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;

      // Keep broadcast camera clearance (+X sideline) and lab hall / landmark footprints clear
      if (x > 36 && x < 120 && Math.abs(z) < 75) continue;
      if (x < -86 && x > -128 && z < -10 && z > -84) continue; // Sawtooth lab hall
      if (Math.hypot(x - 48, z - 148) < 26) continue; // Observatory dome
      if (Math.hypot(x + 64, z + 142) < 18) continue; // Water tower

      placements.push({
        x,
        z,
        scale: 0.8 + rand() * 0.85,
        rot: rand() * Math.PI * 2,
        color: greens[Math.floor(rand() * greens.length)],
      });
    }

    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.52, 3.6, 6);
    trunkGeo.translate(0, 1.8, 0);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x7d6352 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);

    // 2-tier stylized canopy baked into 1 geometry
    const c1 = new THREE.ConeGeometry(3.2, 6.2, 7);
    const c2 = new THREE.ConeGeometry(2.4, 5.2, 7);
    const canopyGeo = mergeList([
      bakeColored(c1, 0xffffff, 0, 5.4, 0),
      bakeColored(c2, 0xffffff, 0, 8.2, 0),
    ]);
    c1.dispose();
    c2.dispose();
    const canopyMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, placements.length);

    const col = new THREE.Color();
    for (let i = 0; i < placements.length; i++) {
      const t = placements[i];
      this.dummy.position.set(t.x, -0.05, t.z);
      this.dummy.rotation.set(0, t.rot, 0);
      this.dummy.scale.setScalar(t.scale);
      this.dummy.updateMatrix();
      trunks.setMatrixAt(i, this.dummy.matrix);
      canopies.setMatrixAt(i, this.dummy.matrix);
      col.setHex(t.color);
      canopies.setColorAt(i, col);
    }
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;

    this.group.add(trunks, canopies);
  }

  private buildDayMoon(): THREE.Mesh {
    // Pale daytime moon parked low over the ridge line, inside the Lunar Drift Auto camera's sky
    const px = 256;
    const c = document.createElement("canvas");
    c.width = px * 2;
    c.height = px;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fbfaff";
    g.fillRect(0, 0, c.width, c.height);
    let seed = 977;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed >>> 8) / 16777216;
    };
    for (let i = 0; i < 46; i++) {
      const r = i < 12 ? 22 + rand() * 30 : 4 + rand() * 11;
      const x = rand() * c.width;
      const y = px * (0.16 + rand() * 0.68);
      g.fillStyle = i < 12 ? "rgba(186, 193, 226, 0.36)" : "rgba(172, 180, 218, 0.36)";
      for (const wrap of [-c.width, 0, c.width]) {
        g.beginPath();
        g.ellipse(x + wrap, y, r, r * 0.86, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;

    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(28, 40, 28),
      new THREE.MeshBasicMaterial({ map, fog: false, toneMapped: false })
    );
    moon.position.set(-530, 84, 158);
    moon.rotation.y = 0.6;
    moon.visible = false;
    this.group.add(moon);
    return moon;
  }

  private buildWindRibbons(): THREE.Mesh {
    // Long smoke-tunnel ribbons carried along +X, the crosswind's true acceleration axis
    const count = 54;
    const segs = 20;
    const geo = new THREE.InstancedBufferGeometry();
    const strip = new Float32Array((segs + 1) * 2 * 3);
    const idx: number[] = [];
    for (let i = 0; i <= segs; i++) {
      for (let side = 0; side < 2; side++) {
        const o = (i * 2 + side) * 3;
        strip[o] = i / segs;
        strip[o + 1] = side ? 1 : -1;
      }
      if (i < segs) {
        const q = i * 2;
        idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
      }
    }
    geo.setAttribute("position", new THREE.BufferAttribute(strip, 3));
    geo.setIndex(idx);

    const lane = new Float32Array(count * 4); // y, z, phase, speed
    const shape = new Float32Array(count * 2); // length, seed
    for (let i = 0; i < count; i++) {
      const fromFan = i % 3 === 0; // every third ribbon leaves through the fan
      lane[i * 4] = fromFan ? 3.5 + Math.random() * 9.5 : 1.6 + Math.random() * 12;
      lane[i * 4 + 1] = fromFan ? (Math.random() - 0.5) * 13 : (Math.random() - 0.5) * 96;
      lane[i * 4 + 2] = Math.random();
      lane[i * 4 + 3] = 17 + Math.random() * 9;
      shape[i * 2] = 11 + Math.random() * 10;
      shape[i * 2 + 1] = Math.random() * 6.283;
    }
    geo.setAttribute("aLane", new THREE.InstancedBufferAttribute(lane, 4));
    geo.setAttribute("aShape", new THREE.InstancedBufferAttribute(shape, 2));
    geo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uTime },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `
        uniform float uTime;
        attribute vec4 aLane;
        attribute vec2 aShape;
        varying float vAlpha;
        varying float vSide;
        vec3 lanePoint(float x) {
          float s = aShape.y;
          return vec3(
            x,
            max(0.5, aLane.x + 0.6 * sin(x * 0.12 + s) + 0.2 * sin(x * 0.37 + s * 2.0)),
            aLane.y + 0.8 * sin(x * 0.09 + s * 1.7)
          );
        }
        void main() {
          float len = aShape.x;
          float head = mod(uTime * aLane.w + aLane.z * 130.0, 130.0) - 54.0;
          float x = head - (1.0 - position.x) * len;
          vec3 p = lanePoint(x);
          vec3 vp = (modelViewMatrix * vec4(p, 1.0)).xyz;
          vec3 dir = mat3(modelViewMatrix) * (lanePoint(x + 0.5) - p);
          vec3 n = normalize(cross(vp, dir));
          float taper = sin(3.14159 * pow(position.x, 0.8));
          vp += n * position.y * (0.05 + 0.13 * taper);
          vSide = position.y;
          vAlpha = taper * smoothstep(-53.0, -46.0, x) * (1.0 - smoothstep(32.0, 46.0, x));
          vAlpha *= smoothstep(9.0, 22.0, -vp.z);
          gl_Position = projectionMatrix * vec4(vp, 1.0);
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        varying float vSide;
        void main() {
          float a = vAlpha * (1.0 - vSide * vSide) * 0.72;
          if (a < 0.01) discard;
          gl_FragColor = vec4(1.0, 1.0, 1.0, a);
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.group.add(mesh);
    return mesh;
  }

  private buildLunarWisps(): THREE.Mesh {
    // Sparse luminous wisps drifting straight up off the turf: soft light, never solid debris
    const count = 38;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3)
    );
    geo.setIndex([0, 1, 2, 1, 3, 2]);
    const seedAttr = new Float32Array(count * 4); // x, z, phase, size
    for (let i = 0; i < count; i++) {
      seedAttr[i * 4] = (Math.random() - 0.5) * 74;
      seedAttr[i * 4 + 1] = (Math.random() - 0.5) * 92;
      seedAttr[i * 4 + 2] = Math.random();
      seedAttr[i * 4 + 3] = 0.7 + Math.random() * 0.6;
    }
    geo.setAttribute("aWisp", new THREE.InstancedBufferAttribute(seedAttr, 4));
    geo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uTime },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `
        uniform float uTime;
        attribute vec4 aWisp;
        varying vec2 vUv2;
        varying float vFade;
        void main() {
          float t = fract(aWisp.z + uTime * 0.042 / aWisp.w);
          float y = t * 17.0;
          vec3 base = vec3(aWisp.x + sin(uTime * 0.5 + aWisp.z * 40.0) * 0.35, y, aWisp.y);
          vec4 vp = modelViewMatrix * vec4(base + vec3(0.0, position.y * 3.4 * aWisp.w, 0.0), 1.0);
          vp.x += position.x * 0.36 * aWisp.w;
          vUv2 = position.xy;
          vFade = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.6, 1.0, t));
          vFade *= smoothstep(14.0, 28.0, -vp.z); // never bloom in front of the lens
          gl_Position = projectionMatrix * vp;
        }
      `,
      fragmentShader: `
        varying vec2 vUv2;
        varying float vFade;
        void main() {
          float across = exp(-vUv2.x * vUv2.x * 14.0);
          float tail = pow(vUv2.y, 1.8) * (1.0 - smoothstep(0.9, 1.0, vUv2.y));
          vec2 h = vec2(vUv2.x, (vUv2.y - 0.88) * 11.0);
          float head = exp(-dot(h, h) * 5.0);
          float a = (across * tail * 0.6 + head * 0.85) * vFade;
          if (a < 0.012) discard;
          gl_FragColor = vec4(0.95, 0.96, 1.0, a);
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.group.add(mesh);
    return mesh;
  }

  public setProfile(profile: PhysicsProfile): void {
    const wind = profile === "crosswind_gale";
    const lunar = profile === "lunar_drift";
    this.targetFanSpeed = wind ? 11.5 : lunar ? 0.0 : 0.35;
    this.targetWindLevel = wind ? 1 : 0;
    this.windMesh.visible = wind;
    this.wispMesh.visible = lunar;
    this.moonMesh.visible = lunar;
  }

  public update(dt: number): void {
    this.elapsed += dt;
    this.uTime.value = this.elapsed;
    const ease = Math.min(1, dt * 3.0);
    this.fanSpeed += (this.targetFanSpeed - this.fanSpeed) * ease;
    if (this.fanSpeed > 0.005) {
      this.fanRotor.rotation.x += this.fanSpeed * dt;
    }

    this.windLevel += (this.targetWindLevel - this.windLevel) * ease;
    this.anemometer.rotation.y += (0.25 + this.windLevel * 13) * dt;
    for (let i = 0; i < WINDSOCKS.length; i++) {
      const [x, y, z] = WINDSOCKS[i];
      const t = this.elapsed;
      const flutter = Math.sin(t * 9.0 + i * 2.1) * 0.05 + Math.sin(t * 4.3 + i) * 0.05;
      const sway = Math.sin(t * 0.9 + i * 1.7) * 0.04;
      this.dummy.position.set(x, y - 0.35, z);
      this.dummy.rotation.set(
        0,
        this.windLevel * flutter * 1.6,
        -1.42 * (1 - this.windLevel) - 0.1 * this.windLevel + flutter * this.windLevel + sway
      );
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.windsocks.setMatrixAt(i, this.dummy.matrix);
    }
    this.windsocks.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    (this.moonMesh.material as THREE.MeshBasicMaterial).map?.dispose();
  }
}
