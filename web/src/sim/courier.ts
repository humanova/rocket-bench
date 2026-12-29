import type { CarControls, Marker, Vec3 } from "../types";

/**
 * Sky courier and Crossed wires: the same rules, courses and breakdowns as crates/sim/src/courier.rs and damage.rs.
 * A seed gives the same course here as there.
 */
export const COURIER_SECS = 45;
const BOX_MIN: Vec3 = [-3500, -4500, 150];
const BOX_MAX: Vec3 = [3500, 4500, 1900];
const REACH = 300;

const f32 = Math.fround;

/** SplitMix from crates/sim/src/rng.rs. */
class SplitMix {
  constructor(private state: bigint) {}

  unit(): number {
    const wrap = (x: bigint) => BigInt.asUintN(64, x);
    this.state = wrap(this.state + 0x9e3779b97f4a7c15n);
    let z = this.state;
    z = wrap((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = wrap((z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return Number((z ^ (z >> 31n)) >> 40n) / 2 ** 24;
  }

  range(lo: number, hi: number): number {
    return f32(f32(lo) + f32(f32(f32(hi) - f32(lo)) * this.unit()));
  }
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Where a run starts and the endless chain of beacons it follows. */
class Course {
  readonly ball: Vec3;
  readonly ballVel: Vec3;
  readonly car: Vec3;
  readonly carVel: Vec3;
  readonly yaw: number;
  next: Vec3;
  after: Vec3;
  private readonly rng: SplitMix;

  constructor(seed: number) {
    const r = (this.rng = new SplitMix(BigInt(seed)));
    this.ball = [r.range(-1500, 1500), r.range(-2000, 2000), r.range(1000, 1300)];
    this.ballVel = [r.range(-150, 150), r.range(-150, 150), r.range(100, 300)];
    this.car = [
      f32(this.ball[0] + r.range(-120, 120)),
      f32(this.ball[1] + r.range(-120, 120)),
      f32(this.ball[2] - r.range(300, 450)),
    ];
    this.carVel = [
      f32(this.ballVel[0] + r.range(-100, 100)),
      f32(this.ballVel[1] + r.range(-100, 100)),
      r.range(200, 400),
    ];
    this.yaw = r.range(-Math.PI, Math.PI);
    this.next = this.beacon(this.ball);
    this.after = this.beacon(this.next);
  }

  /** Beacons are 1100 to 2000 uu apart. */
  private beacon(from: Vec3): Vec3 {
    for (;;) {
      const r = this.rng;
      const p: Vec3 = [r.range(-2600, 2600), r.range(-3600, 3600), r.range(600, 1500)];
      const d = dist(p, from);
      // f32::round rounds halves away from zero, unlike Math.round
      if (d >= 1100 && d < 2000) return p.map((x) => Math.sign(x) * Math.round(Math.abs(x))) as Vec3;
    }
  }

  advance(): void {
    this.next = this.after;
    this.after = this.beacon(this.after);
  }
}

interface Damage {
  /** `[pitch, yaw, roll]` the car acts on = `wiring` times what the bot asked for. */
  wiring: [Vec3, Vec3, Vec3];
  /** Control steps until a command takes effect. */
  lag: number;
  /** Direction in which boost pushes, along `[forward, right, up]`. */
  thruster: Vec3;
}

const NO_CONTROLS: CarControls = {
  throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false,
};

function drawDamage(r: SplitMix): Damage {
  const u = r.unit();
  const a = 2 * Math.PI * r.unit();
  const b = 2 * Math.PI * r.unit();
  const [p, q] = [Math.sqrt(1 - u), Math.sqrt(u)];
  const [x, y, z, w] = [p * Math.sin(a), p * Math.cos(a), q * Math.sin(b), q * Math.cos(b)];
  const wiring: Damage["wiring"] = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
  for (let col = 0; col < 3; col++) {
    const gain = r.range(0.7, 1.0);
    for (const row of wiring) row[col] *= gain;
  }
  const lag = Math.floor(r.unit() * 3);
  const bend = (r.range(5, 15) * Math.PI) / 180;
  const around = 2 * Math.PI * r.unit();
  return { wiring, lag, thruster: [Math.cos(bend), Math.sin(bend) * Math.cos(around), Math.sin(bend) * Math.sin(around)] };
}

/** A car that keeps breaking down: crossed control wires, a slow link and a bent thruster. */
class Breakable {
  damage: Damage = { wiring: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], lag: 0, thruster: [1, 0, 0] };
  private readonly rng: SplitMix;
  private nextAt: number;
  private readonly sent: CarControls[] = [];

  constructor(seed: number) {
    this.rng = new SplitMix(BigInt.asUintN(64, BigInt(seed) * 0xd6e8feb86659fd93n) ^ 0x5f3564952c1a7e4bn);
    this.nextAt = this.rng.range(4, 8);
  }

  /** Break down again if it is time. True if that happened. */
  advance(t: number): boolean {
    if (t < this.nextAt) return false;
    this.damage = drawDamage(this.rng);
    this.nextAt = f32(t + this.rng.range(9, 14));
    return true;
  }

  /** Send this step's command; returns what the car does during the step. */
  send(command: CarControls): CarControls {
    this.sent.push(command);
    const c = this.sent[this.sent.length - 1 - this.damage.lag] ?? NO_CONTROLS;
    const [pitch, yaw, roll] = this.damage.wiring.map((row) =>
      Math.max(-1, Math.min(1, row[0] * c.pitch + row[1] * c.yaw + row[2] * c.roll))
    );
    return { ...c, pitch, yaw, roll };
  }
}

/** One flight: carry the ball through the beacons until something leaves the air box or 45 s are up. */
export class CourierRun {
  readonly course: Course;
  visits = 0;
  breakdowns = 0;
  readonly faults: Breakable | null;

  constructor(seed: number, broken: boolean) {
    this.course = new Course(seed);
    this.faults = broken ? new Breakable(seed) : null;
  }

  /** Look at a new state before the bot acts on it. */
  check(t: number, ball: Vec3, car: Vec3): { ended?: string; visited?: boolean; broke?: boolean } {
    for (const [what, p] of [["ball", ball], ["car", car]] as const) {
      if (p.some((x, i) => x < BOX_MIN[i] || x > BOX_MAX[i])) return { ended: `The ${what} left the air box` };
    }
    const visited = dist(ball, this.course.next) < REACH;
    if (visited) {
      this.visits++;
      this.course.advance();
    }
    const broke = this.faults?.advance(t) ?? false;
    if (broke) this.breakdowns++;
    return { visited, broke };
  }

  get beacons(): Vec3[] {
    return [this.course.next, this.course.after];
  }

  get markers(): Marker[] {
    return [
      { pos: this.course.next, radius: REACH, kind: "target" },
      { pos: this.course.after, radius: REACH, kind: "place" },
    ];
  }
}
