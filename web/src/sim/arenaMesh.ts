import { ArenaMeshData, Vec3 } from "../types";

export const UU_TO_BT = 1.0 / 50.0;

export const ARENA_DIMS = {
  HALF_WIDTH: 4096.0,
  HALF_LENGTH: 5120.0,
  HEIGHT: 2048.0,
  CORNER_CUT: 1152.0,
  GOAL_HALF_WIDTH: 892.755,
  GOAL_HEIGHT: 642.775,
  GOAL_DEPTH: 880.0,
  BALL_RADIUS: 92.75,
  FLOOR_WALL_RAMP: 256.0,
  CEIL_WALL_RAMP: 256.0,
} as const;

class MeshBuilder {
  verts: Vec3[] = [];
  tris: [number, number, number][] = [];

  pushVert(v: Vec3): number {
    const idx = this.verts.length;
    this.verts.push(v);
    return idx;
  }

  addQuad(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, inwardHint: Vec3): void {
    const e1: Vec3 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2: Vec3 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const n: Vec3 = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const dot = n[0] * inwardHint[0] + n[1] * inwardHint[1] + n[2] * inwardHint[2];

    const i0 = this.pushVert(p0);
    const i1 = this.pushVert(p1);
    const i2 = this.pushVert(p2);
    const i3 = this.pushVert(p3);

    if (dot >= 0) {
      this.tris.push([i0, i1, i2]);
      this.tris.push([i0, i2, i3]);
    } else {
      this.tris.push([i0, i2, i1]);
      this.tris.push([i0, i3, i2]);
    }
  }

  addWallRamp(
    a: [number, number],
    b: [number, number],
    inward: [number, number],
    radius: number,
    baseZ: number,
    isCeiling: boolean,
    segments: number
  ): void {
    const zDir = isCeiling ? -1.0 : 1.0;
    const ringA: Vec3[] = [];
    const ringB: Vec3[] = [];

    for (let s = 0; s <= segments; s++) {
      const theta = (s / segments) * (Math.PI / 2);
      const inset = radius * (1.0 - Math.cos(theta));
      const dz = radius * (1.0 - Math.sin(theta)) * zDir;
      ringA.push([a[0] + inward[0] * inset, a[1] + inward[1] * inset, baseZ + dz]);
      ringB.push([b[0] + inward[0] * inset, b[1] + inward[1] * inset, baseZ + dz]);
    }

    const hint: Vec3 = [inward[0], inward[1], zDir];
    for (let s = 0; s < segments; s++) {
      this.addQuad(ringA[s], ringB[s], ringB[s + 1], ringA[s + 1], hint);
    }
  }
}

/**
 * Arena geometry (Unreal Units), procedurally generated from published dimensions, 1-to-1 with `crates/sim/src/arena_mesh.rs`.
 */
export function generateArenaMesh(): ArenaMeshData {
  const hw = ARENA_DIMS.HALF_WIDTH;
  const hl = ARENA_DIMS.HALF_LENGTH;
  const h = ARENA_DIMS.HEIGHT;
  const cut = ARENA_DIMS.CORNER_CUT;
  const gw = ARENA_DIMS.GOAL_HALF_WIDTH;
  const gh = ARENA_DIMS.GOAL_HEIGHT;
  const gd = ARENA_DIMS.GOAL_DEPTH;
  const rFloor = ARENA_DIMS.FLOOR_WALL_RAMP;
  const rCeil = ARENA_DIMS.CEIL_WALL_RAMP;

  const cx = hw - cut;
  const cy = hl - cut;

  const b = new MeshBuilder();

  // 1. Backboards & recessed goals
  for (const ySign of [-1.0, 1.0]) {
    const y = ySign * hl;
    const yBack = ySign * (hl + gd);
    const inwardY: Vec3 = [0, -ySign, 0];

    b.addQuad([-cx, y, 0], [-gw, y, 0], [-gw, y, h], [-cx, y, h], inwardY);
    b.addQuad([gw, y, 0], [cx, y, 0], [cx, y, h], [gw, y, h], inwardY);
    b.addQuad([-gw, y, gh], [gw, y, gh], [gw, y, h], [-gw, y, h], inwardY);

    b.addQuad([-gw, yBack, 0], [gw, yBack, 0], [gw, yBack, gh], [-gw, yBack, gh], inwardY);
    b.addQuad([-gw, y, 0], [-gw, yBack, 0], [-gw, yBack, gh], [-gw, y, gh], [1, 0, 0]);
    b.addQuad([gw, y, 0], [gw, yBack, 0], [gw, yBack, gh], [gw, y, gh], [-1, 0, 0]);
    b.addQuad([-gw, y, gh], [gw, y, gh], [gw, yBack, gh], [-gw, yBack, gh], [0, 0, -1]);

    const postMargin = 48.0;
    b.addWallRamp([-cx, y], [-gw - postMargin, y], [0, -ySign], rFloor, 0, false, 4);
    b.addWallRamp([gw + postMargin, y], [cx, y], [0, -ySign], rFloor, 0, false, 4);
    b.addWallRamp([-cx, y], [cx, y], [0, -ySign], rCeil, h, true, 3);
  }

  // 2. Side wall ramps
  for (const xSign of [-1.0, 1.0]) {
    const x = xSign * hw;
    b.addWallRamp([x, -cy], [x, cy], [-xSign, 0], rFloor, 0, false, 4);
    b.addWallRamp([x, -cy], [x, cy], [-xSign, 0], rCeil, h, true, 3);
  }

  // 3. 45-degree corners + ramps
  const invSqrt2 = Math.SQRT1_2;
  for (const xSign of [-1.0, 1.0]) {
    for (const ySign of [-1.0, 1.0]) {
      const pA: [number, number] = [xSign * cx, ySign * hl];
      const pB: [number, number] = [xSign * hw, ySign * cy];
      const inward2D: [number, number] = [-xSign * invSqrt2, -ySign * invSqrt2];
      const inward3D: Vec3 = [inward2D[0], inward2D[1], 0];

      b.addQuad([pA[0], pA[1], 0], [pB[0], pB[1], 0], [pB[0], pB[1], h], [pA[0], pA[1], h], inward3D);
      b.addWallRamp(pA, pB, inward2D, rFloor, 0, false, 4);
      b.addWallRamp(pA, pB, inward2D, rCeil, h, true, 3);
    }
  }

  return { verts: b.verts, tris: b.tris };
}

/**
 * Encode ArenaMeshData into RocketSim's binary `.cmf` format in Bullet units (`UU_TO_BT = 1/50`).
 */
export function encodeCmfBullet(mesh: ArenaMeshData): Uint8Array {
  const numTris = mesh.tris.length;
  const numVerts = mesh.verts.length;
  const buf = new ArrayBuffer(8 + numTris * 12 + numVerts * 12);
  const view = new DataView(buf);
  let off = 0;

  view.setInt32(off, numTris, true);
  off += 4;
  view.setInt32(off, numVerts, true);
  off += 4;

  for (const tri of mesh.tris) {
    view.setInt32(off, tri[0], true);
    view.setInt32(off + 4, tri[1], true);
    view.setInt32(off + 8, tri[2], true);
    off += 12;
  }

  for (const v of mesh.verts) {
    view.setFloat32(off, v[0] * UU_TO_BT, true);
    view.setFloat32(off + 4, v[1] * UU_TO_BT, true);
    view.setFloat32(off + 8, v[2] * UU_TO_BT, true);
    off += 12;
  }

  return new Uint8Array(buf);
}
