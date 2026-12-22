import { ARENA, CarSnapshot, Team, Vec3 } from "./types";

export const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v));

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const len2D = (a: Vec3): number => Math.hypot(a[0], a[1]);
export const dist = (a: Vec3, b: Vec3): number => len(sub(a, b));
export const dist2D = (a: Vec3, b: Vec3): number => len2D(sub(a, b));

export function norm(a: Vec3): Vec3 {
  const l = len(a);
  return l > 1e-5 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
}

export function norm2D(a: Vec3): Vec3 {
  const l = len2D(a);
  return l > 1e-5 ? [a[0] / l, a[1] / l, 0] : [0, 1, 0];
}

export function attackGoalPos(team: Team): Vec3 {
  return [0, team === "blue" ? ARENA.HALF_LENGTH + 120 : -ARENA.HALF_LENGTH - 120, 120];
}

export function ownGoalPos(team: Team): Vec3 {
  return [0, team === "blue" ? -ARENA.HALF_LENGTH + 80 : ARENA.HALF_LENGTH - 80, 60];
}

/**
 * Project a world point into the car's local (forward, right, up) frame.
 * local[0] = forward distance, local[1] = right offset, local[2] = up offset.
 */
export function worldToLocal(car: CarSnapshot, worldTarget: Vec3): Vec3 {
  const d = sub(worldTarget, car.pos);
  return [dot(d, car.forward), dot(d, car.right), dot(d, car.up)];
}

export function steerAngleTo(car: CarSnapshot, worldTarget: Vec3): number {
  const local = worldToLocal(car, worldTarget);
  return Math.atan2(local[1], local[0]);
}

/**
 * Fast closed-step ballistic ball predictor (respects gravity, floor/wall/ceiling bounces).
 */
export function predictBall(
  pos: Vec3,
  vel: Vec3,
  steps = 20,
  dt = 0.1
): Vec3[] {
  const out: Vec3[] = [];
  let px = pos[0], py = pos[1], pz = pos[2];
  let vx = vel[0], vy = vel[1], vz = vel[2];
  const r = ARENA.BALL_RADIUS;
  const maxX = ARENA.HALF_WIDTH - r;
  const maxY = ARENA.HALF_LENGTH - r;
  const maxZ = ARENA.HEIGHT - r;

  for (let i = 0; i < steps; i++) {
    vz += ARENA.GRAVITY_Z * dt;
    // Slight air drag
    const drag = Math.max(0, 1 - 0.03 * dt);
    vx *= drag;
    vy *= drag;
    vz *= drag;

    px += vx * dt;
    py += vy * dt;
    pz += vz * dt;

    if (pz < r) {
      pz = r;
      vz = Math.abs(vz) * 0.6;
      vx *= 0.94;
      vy *= 0.94;
    } else if (pz > maxZ) {
      pz = maxZ;
      vz = -Math.abs(vz) * 0.6;
    }
    if (Math.abs(px) > maxX) {
      px = Math.sign(px) * maxX;
      vx = -vx * 0.6;
    }
    if (Math.abs(py) > maxY && Math.abs(px) > ARENA.GOAL_HALF_WIDTH) {
      py = Math.sign(py) * maxY;
      vy = -vy * 0.6;
    }

    out.push([px, py, pz]);
  }
  return out;
}

export function buildArcPath(from: Vec3, to: Vec3, via?: Vec3): Vec3[] {
  const pts: Vec3[] = [from];
  if (via) {
    for (let i = 1; i <= 6; i++) {
      const t = i / 6;
      const omt = 1 - t;
      pts.push([
        omt * omt * from[0] + 2 * omt * t * via[0] + t * t * to[0],
        omt * omt * from[1] + 2 * omt * t * via[1] + t * t * to[1],
        35,
      ]);
    }
  } else {
    pts.push(to);
  }
  return pts;
}
