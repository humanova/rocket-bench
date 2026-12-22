import type { PhysicsProfile } from "../types";
import { ARENA_DIMS } from "./arenaMesh";

/** Ball-relevant constants of one physics profile (Unreal Units, seconds). */
export interface BallPhysics {
  /** Acceleration in RocketSim axes (X = pitch width, Y = goal to goal, Z = up). */
  gx: number;
  gy: number;
  gz: number;
  drag: number;
  restitution: number;
}

/** Must match `rs_arena_set_physics_profile` in `wasm/rocketsim/bridge.cpp`. */
export const BALL_PHYSICS: Record<PhysicsProfile, BallPhysics> = {
  standard: { gx: 0, gy: 0, gz: -650, drag: 0.03, restitution: 0.6 },
  lunar_drift: { gx: 0, gy: 0, gz: -240, drag: 0.015, restitution: 0.88 },
  crosswind_gale: { gx: 290, gy: 0, gz: -780, drag: 0.095, restitution: 0.52 },
};

const TICK = 1 / 120;
const TICKS_PER_SAMPLE = 4;
const BALL_RADIUS = 91.25;
const CONTACT_MARGIN = 1.9; // Engine rest height is 93.15
const REST_SPEED = 25; // Below this normal speed the ball settles instead of bouncing
const FRICTION = 0.35;
const MAX_SPEED = 6000;
const MAX_SPIN = 6;
const RAMP = ARENA_DIMS.FLOOR_WALL_RAMP;
const CORNER_DIST = (ARENA_DIMS.HALF_WIDTH + ARENA_DIMS.HALF_LENGTH - ARENA_DIMS.CORNER_CUT) * Math.SQRT1_2;

// Scratch state shared by one integration (module-level so predicting never allocates)
const p = new Float64Array(3);
const v = new Float64Array(3);
const w = new Float64Array(3);

/** Resolve one contact plane (unit normal pointing into the arena) with Coulomb friction and spin. */
function bounce(nx: number, ny: number, nz: number, restitution: number): void {
  const vn = v[0] * nx + v[1] * ny + v[2] * nz;
  if (vn >= 0) return;
  const dvn = -vn * (vn < -REST_SPEED ? 1 + restitution : 1);

  // Slip velocity of the contact point: tangential velocity plus spin x (-radius * normal)
  const r = -BALL_RADIUS;
  const sx = v[0] - vn * nx + (w[1] * nz - w[2] * ny) * r;
  const sy = v[1] - vn * ny + (w[2] * nx - w[0] * nz) * r;
  const sz = v[2] - vn * nz + (w[0] * ny - w[1] * nx) * r;
  const slip = Math.sqrt(sx * sx + sy * sy + sz * sz);

  v[0] += dvn * nx;
  v[1] += dvn * ny;
  v[2] += dvn * nz;
  if (slip < 1e-3) return;

  // A solid sphere needs 2/7 of the slip speed to reach pure rolling
  const k = Math.min(slip * (2 / 7), FRICTION * dvn) / slip;
  const jx = -sx * k;
  const jy = -sy * k;
  const jz = -sz * k;
  v[0] += jx;
  v[1] += jy;
  v[2] += jz;
  const s = 2.5 / r;
  w[0] += (ny * jz - nz * jy) * s;
  w[1] += (nz * jx - nx * jz) * s;
  w[2] += (nx * jy - ny * jx) * s;
}

/**
 * Collide with one wall and its floor/ceiling ramps. `d` is the ball center's distance to the wall.
 * Returns true if the ramp already handled the floor or ceiling.
 */
function collideWall(d: number, nx: number, ny: number, restitution: number): boolean {
  const reach = BALL_RADIUS + CONTACT_MARGIN;
  if (d >= RAMP) return false;
  const top = ARENA_DIMS.HEIGHT - p[2];
  const h = Math.min(p[2], top);
  if (h < RAMP) {
    const a = RAMP - d;
    const b = RAMP - h;
    const rho = Math.sqrt(a * a + b * b);
    if (rho > RAMP - reach) {
      const up = top < p[2] ? -1 : 1;
      bounce((nx * a) / rho, (ny * a) / rho, (up * b) / rho, restitution);
    }
    return true;
  }
  if (d < reach) bounce(nx, ny, 0, restitution);
  return false;
}

export interface BallPath {
  /** xyz triplets in RocketSim coordinates; the first sample is the starting state. */
  readonly points: Float32Array;
  count: number;
  /** Sample index of the first floor contact, or -1. */
  landing: number;
}

export function createBallPath(horizonSecs: number): BallPath {
  const samples = Math.round(horizonSecs / (TICK * TICKS_PER_SAMPLE)) + 1;
  return { points: new Float32Array(samples * 3), count: 0, landing: -1 };
}

/**
 * Integrate the ball at the engine's 120 Hz using its order of operations (damping, acceleration,
 * contacts, position), without cars. Stops early once the ball crosses a goal line.
 */
export function predictBall(
  physics: BallPhysics,
  pos: ArrayLike<number>,
  vel: ArrayLike<number>,
  angVel: ArrayLike<number>,
  out: BallPath
): void {
  for (let i = 0; i < 3; i++) {
    p[i] = pos[i];
    v[i] = vel[i];
    w[i] = angVel[i];
  }
  const damping = Math.pow(1 - physics.drag, TICK);
  const reach = BALL_RADIUS + CONTACT_MARGIN;
  const pts = out.points;
  const samples = pts.length / 3;
  out.landing = -1;
  pts[0] = p[0];
  pts[1] = p[1];
  pts[2] = p[2];

  let n = 1;
  for (; n < samples; n++) {
    for (let t = 0; t < TICKS_PER_SAMPLE; t++) {
      v[0] = v[0] * damping + physics.gx * TICK;
      v[1] = v[1] * damping + physics.gy * TICK;
      v[2] = v[2] * damping + physics.gz * TICK;

      const ax = Math.abs(p[0]);
      const ay = Math.abs(p[1]);
      const sx = p[0] < 0 ? 1 : -1;
      const sy = p[1] < 0 ? 1 : -1;
      const e = physics.restitution;
      const inGoalMouth =
        ax < ARENA_DIMS.GOAL_HALF_WIDTH && p[2] < ARENA_DIMS.GOAL_HEIGHT;

      let onRamp = collideWall(ARENA_DIMS.HALF_WIDTH - ax, sx, 0, e);
      if (!inGoalMouth) onRamp = collideWall(ARENA_DIMS.HALF_LENGTH - ay, 0, sy, e) || onRamp;
      onRamp =
        collideWall(
          CORNER_DIST - (ax + ay) * Math.SQRT1_2,
          sx * Math.SQRT1_2,
          sy * Math.SQRT1_2,
          e
        ) || onRamp;
      if (p[2] <= reach) {
        if (out.landing < 0) out.landing = n;
        if (!onRamp) bounce(0, 0, 1, e);
      } else if (!onRamp && ARENA_DIMS.HEIGHT - p[2] <= reach) {
        bounce(0, 0, -1, e);
      }

      const speed = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
      if (speed > MAX_SPEED) {
        const k = MAX_SPEED / speed;
        v[0] *= k;
        v[1] *= k;
        v[2] *= k;
      }
      const spin = Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
      if (spin > MAX_SPIN) {
        const k = MAX_SPIN / spin;
        w[0] *= k;
        w[1] *= k;
        w[2] *= k;
      }

      p[0] += v[0] * TICK;
      p[1] += v[1] * TICK;
      p[2] += v[2] * TICK;
    }
    if (Math.abs(p[1]) > ARENA_DIMS.HALF_LENGTH + BALL_RADIUS) break;

    const o = n * 3;
    pts[o] = p[0];
    pts[o + 1] = p[1];
    pts[o + 2] = p[2];
  }
  out.count = n;
}
