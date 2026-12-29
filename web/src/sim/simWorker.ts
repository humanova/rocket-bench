/// <reference lib="webworker" />

import { ARENA_DIMS, encodeCmfBullet, generateArenaMesh } from "./arenaMesh";
import { COURIER_SECS, CourierRun } from "./courier";
import { GAUNTLET_DRILLS, GauntletDrillSpec, PRACTICE_DRILLS } from "./gauntletDrills";
import { SOLO_TASK_BOT, SOLO_TASKS, soloTaskBundle, SoloTask, SoloTaskId } from "../soloTasks";
import type {
  BotIntent,
  CarControls,
  CarFrame,
  MatchEvent,
  PadStatic,
  PhysicsProfile,
  ReplayFrame,
  ReplayHeader,
  Team,
  Vec3,
} from "../types";

interface WasmRocketSim {
  HEAPU8: Uint8Array;
  HEAPF32: Float32Array;
  _malloc(size: number): number;
  _free(ptr: number): void;
  _rs_init_from_cmf(dataPtr: number, len: number): number;
  _rs_arena_create(tickRate: number): number;
  _rs_arena_set_physics_profile(arenaPtr: number, profileId: number): void;
  _rs_arena_destroy(arenaPtr: number): void;
  _rs_arena_add_car(arenaPtr: number, teamIdx: number): number;
  _rs_arena_reset_kickoff(arenaPtr: number, seed: number): void;
  _rs_arena_set_ball_state(
    arenaPtr: number,
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number
  ): void;
  _rs_arena_set_car_state(
    arenaPtr: number,
    carId: number,
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    yaw: number,
    pitch: number,
    roll: number,
    boost: number
  ): void;
  _rs_arena_set_car_controls(
    arenaPtr: number,
    carId: number,
    throttle: number,
    steer: number,
    pitch: number,
    yaw: number,
    roll: number,
    jump: number,
    boost: number,
    handbrake: number
  ): void;
  _rs_arena_step(arenaPtr: number, ticks: number): void;
  _rs_arena_bend_boost(arenaPtr: number, carId: number, forward: number, right: number, up: number): void;
  _rs_arena_is_ball_scored(arenaPtr: number): number;
  _rs_arena_get_static_pads(arenaPtr: number, outBufPtr: number): number;
  _rs_arena_read_state(arenaPtr: number, outBufPtr: number): number;
}

interface BotInstance {
  reset?(meta: Record<string, unknown>): void;
  step(obs: Record<string, unknown>): { controls?: Partial<CarControls>; intent?: BotIntent };
}

interface BotCatalogMeta {
  bot_id: string;
  bundle_url: string | null;
  runnable_in_browser: boolean;
}

export type WorkerCommand =
  | { cmd: "init"; origin: string; catalog: BotCatalogMeta[] }
  | { cmd: "start_showcase" }
  | {
      cmd: "start_match";
      blueBotId: string;
      orangeBotId: string;
      teamSize: number;
      durationSecs: number;
      seed?: number;
      loopShowcase?: boolean;
      physicsProfile?: PhysicsProfile;
    }
  | { cmd: "start_gauntlet"; botId: string; startIndex?: number; physicsProfile?: PhysicsProfile }
  | { cmd: "start_task"; task: SoloTaskId; seed?: number }
  | { cmd: "gauntlet_jump"; index: number }
  | { cmd: "set_speed"; speed: number }
  | { cmd: "set_paused"; paused: boolean }
  | { cmd: "set_hidden"; hidden: boolean }
  | { cmd: "stop" };

const BOT_HZ = 30;
const PHYSICS_HZ = 120;
const TICKS_PER_STEP = 4;
const DT = 1 / BOT_HZ;

let wasm: WasmRocketSim | null = null;
let wasmInitPromise: Promise<WasmRocketSim> | null = null;
let stateBufPtr = 0;
let padBufPtr = 0;
// The site may live in a subfolder (GitHub Pages serves it under /rocket-bench/), so the domain alone is not enough
let originUrl = self.location?.origin
  ? new URL(import.meta.env.BASE_URL, self.location.origin).href.replace(/\/$/, "")
  : "";
let catalogMap = new Map<string, BotCatalogMeta>();
const factoryCache = new Map<string, () => BotInstance>();
const codeFetchInflight = new Map<string, Promise<() => BotInstance>>();

let simSpeed = 2;
let paused = false;
let tabHidden = false;
let runToken = 0; // increments on every mode/match switch to cleanly abort prior loop

const SHOWCASE_PAIRS: [string, string][] = [
  ["claude-opus-5-6", "gemini-4-neon-xhigh"],
  ["gemini-4-neon-xhigh", "claude-opus-5-5"],
  ["claude-opus-5-5", "claude-opus-5-6"],
  ["pro-air-striker", "gemini-4-neon-xhigh"],
  ["pro-air-striker", "pro-grand-tactician"],
  ["claude-opus-5-5", "pro-grand-tactician"],
  ["pro-air-striker", "pro-flick-enforcer"],
  ["pro-grand-tactician", "pro-flick-enforcer"],
];
let showcaseIdx = 0;

function post(msg: unknown): void {
  self.postMessage(msg);
}

function clampVal(v: unknown, lo = -1, hi = 1): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : 0;
  return Math.max(lo, Math.min(hi, n));
}

function sanitizeControls(raw?: Partial<CarControls>): CarControls {
  if (!raw) {
    return {
      throttle: 0,
      steer: 0,
      pitch: 0,
      yaw: 0,
      roll: 0,
      jump: false,
      boost: false,
      handbrake: false,
    };
  }
  return {
    throttle: clampVal(raw.throttle),
    steer: clampVal(raw.steer),
    pitch: clampVal(raw.pitch),
    yaw: clampVal(raw.yaw),
    roll: clampVal(raw.roll),
    jump: Boolean(raw.jump),
    boost: Boolean(raw.boost),
    handbrake: Boolean(raw.handbrake),
  };
}

function cleanVec3(v: unknown): Vec3 | undefined {
  if (!Array.isArray(v) || v.length < 3) return undefined;
  const x = Number(v[0]);
  const y = Number(v[1]);
  const z = Number(v[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return undefined;
  return [
    Math.max(-10000, Math.min(10000, x)),
    Math.max(-10000, Math.min(10000, y)),
    Math.max(-1000, Math.min(5000, z)),
  ];
}

function sanitizeIntent(raw?: BotIntent): BotIntent | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: BotIntent = {
    role: String(raw.role ?? "").slice(0, 24),
    label: String(raw.label ?? "").slice(0, 72),
  };
  const tp = cleanVec3(raw.target_pos);
  if (tp) out.target_pos = tp;
  const ap = cleanVec3(raw.aim_point);
  if (ap) out.aim_point = ap;
  if (Array.isArray(raw.planned_path) && raw.planned_path.length > 0) {
    out.planned_path = raw.planned_path
      .map(cleanVec3)
      .filter((p): p is Vec3 => p !== undefined)
      .slice(0, 16);
  }
  if (Array.isArray(raw.predicted_ball) && raw.predicted_ball.length > 0) {
    out.predicted_ball = raw.predicted_ball
      .map(cleanVec3)
      .filter((p): p is Vec3 => p !== undefined)
      .slice(0, 24);
  }
  return out;
}

async function ensureWasmReady(): Promise<WasmRocketSim> {
  if (wasm) return wasm;
  if (wasmInitPromise) return wasmInitPromise;

  wasmInitPromise = (async () => {
    const jsUrl = `${originUrl}/wasm/rocketsim.js?v=${__WASM_VERSION__}`;
    const modFactory = (await import(/* @vite-ignore */ jsUrl)).default as (
      opts?: Record<string, unknown>
    ) => Promise<WasmRocketSim>;

    const inst = await modFactory({
      locateFile: (p: string) => `${originUrl}/wasm/${p}?v=${__WASM_VERSION__}`,
    });

    // Initialize RocketSim from our in-memory `.cmf` mesh, procedurally generated from published dimensions
    const mesh = generateArenaMesh();
    const cmfBytes = encodeCmfBullet(mesh);
    const cmfPtr = inst._malloc(cmfBytes.length);
    inst.HEAPU8.set(cmfBytes, cmfPtr);
    const ok = inst._rs_init_from_cmf(cmfPtr, cmfBytes.length);
    inst._free(cmfPtr);
    if (!ok) {
      throw new Error("RocketSim WASM failed to initialize procedural arena collision mesh");
    }

    // Reusable flat buffers: 4096 floats for arena state, 256 floats for static pads
    stateBufPtr = inst._malloc(4096 * 4);
    padBufPtr = inst._malloc(256 * 4);
    wasm = inst;
    return inst;
  })();

  try {
    return await wasmInitPromise;
  } catch (err) {
    wasmInitPromise = null;
    throw err;
  }
}

// Start warming WASM immediately on worker script boot (overlaps with main-thread JSON loads!)
if (originUrl && originUrl.startsWith("http")) {
  void ensureWasmReady().catch(() => {});
}

/** `botId` is a bot of the catalog, or the path of a bundle for bots that only play one task. */
async function fetchBotFactory(botId: string): Promise<() => BotInstance> {
  const cached = factoryCache.get(botId);
  if (cached) return cached;

  const inflight = codeFetchInflight.get(botId);
  if (inflight) return inflight;

  const p = (async () => {
    const bundle = botId.startsWith("/") ? botId : catalogMap.get(botId)?.bundle_url;
    if (!bundle) {
      throw new Error(`Bot "${botId}" is not available as a browser bundle`);
    }
    const url = bundle.startsWith("http") ? bundle : `${originUrl}${bundle}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch bot bundle ${url} (HTTP ${res.status})`);
    }
    const code = await res.text();
    // Compile once per botId; each car calls factory() to get an isolated bot instance!
    const factory = new Function(
      `"use strict";
      var RocketBotModule;
      ${code}
      var mod = typeof RocketBotModule !== "undefined" ? RocketBotModule : {};
      var b = mod.bot || mod.default || mod;
      if (!b || typeof b.step !== "function") {
        throw new Error("Bot bundle must export RocketBotModule.bot.step(obs)");
      }
      return b;`
    ) as () => BotInstance;
    factoryCache.set(botId, factory);
    return factory;
  })();

  codeFetchInflight.set(botId, p);
  try {
    return await p;
  } finally {
    codeFetchInflight.delete(botId);
  }
}

interface ParsedArenaState {
  ballPos: Vec3;
  ballVel: Vec3;
  ballAngVel: Vec3;
  isBallScored: boolean;
  padActiveMask: number;
  pads: Array<{
    id: number;
    pos: Vec3;
    is_big: boolean;
    is_active: boolean;
    cooldown: number;
  }>;
  cars: Array<{
    id: number;
    team: Team;
    pos: Vec3;
    vel: Vec3;
    ang_vel: Vec3;
    forward: Vec3;
    right: Vec3;
    up: Vec3;
    boost: number;
    on_ground: boolean;
    has_flip: boolean;
    is_supersonic: boolean;
    is_demoed: boolean;
    demo_timer: number;
    ballHitValid: boolean;
    ballHitTick: number;
    controls: CarControls;
  }>;
}

function readStaticPads(rs: WasmRocketSim, arenaPtr: number): PadStatic[] {
  const count = rs._rs_arena_get_static_pads(arenaPtr, padBufPtr);
  const f = rs.HEAPF32;
  const base = padBufPtr >> 2;
  const pads: PadStatic[] = [];
  for (let i = 0; i < count; i++) {
    const o = base + i * 4;
    pads.push({
      id: i,
      pos: [f[o], f[o + 1], f[o + 2]],
      is_big: f[o + 3] > 0.5,
    });
  }
  return pads;
}

interface PadObsState {
  id: number;
  pos: Vec3;
  is_big: boolean;
  is_active: boolean;
  cooldown: number;
}

const padPoolCache = new Map<number, PadObsState[]>();

function getReusablePadPool(staticPads: PadStatic[]): PadObsState[] {
  const n = staticPads.length;
  let pool = padPoolCache.get(n);
  if (!pool) {
    pool = staticPads.map((sp, i) => ({
      id: i,
      pos: sp.pos,
      is_big: sp.is_big,
      is_active: true,
      cooldown: 0,
    }));
    padPoolCache.set(n, pool);
  }
  return pool;
}

function readArenaState(
  rs: WasmRocketSim,
  arenaPtr: number,
  staticPads: PadStatic[]
): ParsedArenaState {
  rs._rs_arena_read_state(arenaPtr, stateBufPtr);
  const f = rs.HEAPF32;
  let o = stateBufPtr >> 2;

  const ballPos: Vec3 = [f[o++], f[o++], f[o++]];
  const ballVel: Vec3 = [f[o++], f[o++], f[o++]];
  const ballAngVel: Vec3 = [f[o++], f[o++], f[o++]];
  const isBallScored = f[o++] > 0.5;
  const numPads = Math.round(f[o++]);
  const numCars = Math.round(f[o++]);

  let padActiveMask = 0;
  const pads = getReusablePadPool(staticPads);
  let bit = 1;
  for (let i = 0; i < numPads; i++) {
    const isActive = f[o++] > 0.5;
    const cooldown = f[o++];
    if (isActive && i < 52) {
      padActiveMask += bit;
    }
    bit *= 2;
    const p = pads[i];
    if (p) {
      p.is_active = isActive;
      p.cooldown = cooldown;
    }
  }

  const cars: ParsedArenaState["cars"] = [];
  for (let i = 0; i < numCars; i++) {
    const id = Math.round(f[o++]);
    const team: Team = f[o++] < 0.5 ? "blue" : "orange";
    const pos: Vec3 = [f[o++], f[o++], f[o++]];
    const vel: Vec3 = [f[o++], f[o++], f[o++]];
    const ang_vel: Vec3 = [f[o++], f[o++], f[o++]];
    const forward: Vec3 = [f[o++], f[o++], f[o++]];
    const right: Vec3 = [f[o++], f[o++], f[o++]];
    const up: Vec3 = [f[o++], f[o++], f[o++]];
    const boost = f[o++];
    const on_ground = f[o++] > 0.5;
    const has_flip = f[o++] > 0.5;
    const is_supersonic = f[o++] > 0.5;
    const is_demoed = f[o++] > 0.5;
    const demo_timer = f[o++];
    const ballHitValid = f[o++] > 0.5;
    const ballHitTick = f[o++];
    const throttle = f[o++];
    const steer = f[o++];
    const pitch = f[o++];
    const yaw = f[o++];
    const roll = f[o++];
    const flags = Math.round(f[o++]);

    cars.push({
      id,
      team,
      pos,
      vel,
      ang_vel,
      forward,
      right,
      up,
      boost,
      on_ground,
      has_flip,
      is_supersonic,
      is_demoed,
      demo_timer,
      ballHitValid,
      ballHitTick,
      controls: {
        throttle,
        steer,
        pitch,
        yaw,
        roll,
        jump: (flags & 1) !== 0,
        boost: (flags & 2) !== 0,
        handbrake: (flags & 4) !== 0,
      },
    });
  }

  return {
    ballPos,
    ballVel,
    ballAngVel,
    isBallScored,
    padActiveMask,
    pads,
    cars,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitPaced(nextTickAt: number, token: number): Promise<number> {
  while ((paused || tabHidden) && token === runToken) {
    await sleep(tabHidden ? 150 : 40);
    nextTickAt = performance.now();
  }
  if (token !== runToken) return nextTickAt;
  const stepMs = 1000 / (BOT_HZ * Math.max(0.25, simSpeed));
  const target = nextTickAt + stepMs;
  const delay = target - performance.now();
  if (delay > 1) {
    await sleep(delay);
  }
  const now = performance.now();
  return now - target > 220 ? now : target;
}

function profileToId(profile: PhysicsProfile | undefined): number {
  if (profile === "lunar_drift") return 1;
  if (profile === "crosswind_gale") return 2;
  return 0;
}

/**
 * Run a full live 1v1/2v2/3v3 RocketSim match inside the browser Web Worker!
 */
async function runBrowserMatch(
  token: number,
  blueBotId: string,
  orangeBotId: string,
  teamSize: number,
  durationSecs: number,
  seed: number,
  loopShowcase: boolean,
  physicsProfile: PhysicsProfile = "standard"
): Promise<void> {
  const [rs, blueFactory, orangeFactory] = await Promise.all([
    ensureWasmReady(),
    fetchBotFactory(blueBotId),
    fetchBotFactory(orangeBotId),
  ]);
  if (token !== runToken) return;

  const n = Math.max(1, Math.min(4, Math.round(teamSize)));
  const arenaPtr = rs._rs_arena_create(PHYSICS_HZ);
  const profileId = profileToId(physicsProfile);
  if (profileId !== 0) {
    rs._rs_arena_set_physics_profile(arenaPtr, profileId);
  }

  try {
    const controllers = new Map<number, { team: Team; bot: BotInstance }>();
    for (let i = 0; i < n; i++) {
      const id = rs._rs_arena_add_car(arenaPtr, 0);
      const bot = blueFactory();
      bot.reset?.({ match_id: `browser-${seed}`, team: "blue", car_id: id, bot_hz: BOT_HZ, mode: "match", seed });
      controllers.set(id, { team: "blue", bot });
    }
    for (let i = 0; i < n; i++) {
      const id = rs._rs_arena_add_car(arenaPtr, 1);
      const bot = orangeFactory();
      bot.reset?.({ match_id: `browser-${seed}`, team: "orange", car_id: id, bot_hz: BOT_HZ, mode: "match", seed });
      controllers.set(id, { team: "orange", bot });
    }

    rs._rs_arena_reset_kickoff(arenaPtr, seed);
    const staticPads = readStaticPads(rs, arenaPtr);

    const header: ReplayHeader = {
      version: 1,
      match_id: `local-${seed}`,
      created_at: new Date().toISOString(),
      mode: `${n}v${n}`,
      tick_rate_hz: BOT_HZ,
      duration_secs: durationSecs,
      seed,
      blue_bot: blueBotId,
      orange_bot: orangeBotId,
      final_score_blue: 0,
      final_score_orange: 0,
      physics_profile: physicsProfile,
      pads: staticPads,
    };

    post({ type: "match_start", header, spectators: 1 });

    let tick = 0;
    let timeRemaining = durationSecs;
    let isOvertime = false;
    let scoreBlue = 0;
    let scoreOrange = 0;
    let kickoffPauseLeft = Math.round(1.1 * BOT_HZ);
    let goalHoldLeft = 0;
    let ballTouchedSinceKickoff = false;
    let activeThreatFor: { team: Team; tick: number } | null = null;
    let lastShotTick = -100;
    const prevDemoed = new Map<number, boolean>();
    const prevHitTick = new Map<number, number>();
    let kickoffCount = 0;
    const maxTicks = Math.round((durationSecs + 180) * BOT_HZ);

    let nextTickAt = performance.now();

    while (token === runToken && tick < maxTicks) {
      const st = readArenaState(rs, arenaPtr, staticPads);
      const newEvents: MatchEvent[] = [];
      const elapsed = tick * DT;

      // Track demos, aerial touches, saves
      for (const c of st.cars) {
        const wasDemoed = prevDemoed.get(c.id) ?? false;
        if (c.is_demoed && !wasDemoed) {
          const attacker: Team = c.team === "blue" ? "orange" : "blue";
          newEvents.push({
            tick,
            time: elapsed,
            kind: "demo",
            team: attacker,
            car_id: c.id,
            pos: c.pos,
            detail: `${attacker} demo!`,
          });
        }
        prevDemoed.set(c.id, c.is_demoed);

        if (c.ballHitValid && c.ballHitTick > (prevHitTick.get(c.id) ?? 0)) {
          prevHitTick.set(c.id, c.ballHitTick);
          ballTouchedSinceKickoff = true;
          if (!c.on_ground && st.ballPos[2] > 320) {
            newEvents.push({
              tick,
              time: elapsed,
              kind: "aerial_touch",
              team: c.team,
              car_id: c.id,
              pos: st.ballPos,
              detail: `${c.team} aerial touch (z=${Math.round(st.ballPos[2])})`,
            });
          }
          if (
            activeThreatFor &&
            activeThreatFor.team === c.team &&
            tick - activeThreatFor.tick <= BOT_HZ * 3 &&
            st.ballVel[1] * (c.team === "blue" ? 1 : -1) > -100
          ) {
            newEvents.push({
              tick,
              time: elapsed,
              kind: "save",
              team: c.team,
              car_id: c.id,
              pos: st.ballPos,
              detail: `${c.team} save!`,
            });
            activeThreatFor = null;
          }
        }
      }

      // Shot threat detection
      if (goalHoldLeft === 0 && tick - lastShotTick > 35) {
        for (const attacker of ["blue", "orange"] as Team[]) {
          const ySign = attacker === "blue" ? 1 : -1;
          const vy = st.ballVel[1] * ySign;
          if (vy > 650) {
            const distY = ARENA_DIMS.HALF_LENGTH - st.ballPos[1] * ySign;
            if (distY > 0 && distY < 3800) {
              const tHit = distY / vy;
              const gxThreat = physicsProfile === "crosswind_gale" ? 290 : 0;
              const gzThreat =
                physicsProfile === "lunar_drift"
                  ? -240
                  : physicsProfile === "crosswind_gale"
                    ? -780
                    : -650;
              const projX = st.ballPos[0] + st.ballVel[0] * tHit + 0.5 * gxThreat * tHit * tHit;
              const projZ = st.ballPos[2] + st.ballVel[2] * tHit + 0.5 * gzThreat * tHit * tHit;
              if (
                Math.abs(projX) < ARENA_DIMS.GOAL_HALF_WIDTH + 120 &&
                projZ > 0 &&
                projZ < ARENA_DIMS.GOAL_HEIGHT + 160
              ) {
                lastShotTick = tick;
                activeThreatFor = { team: attacker === "blue" ? "orange" : "blue", tick };
                break;
              }
            }
          }
        }
      }

      // Step every car's bot controller (reuse shared ball + cars obs objects across all 6 cars)
      const ballObs = { pos: st.ballPos, vel: st.ballVel, ang_vel: st.ballAngVel };
      const carFrames: CarFrame[] = new Array(st.cars.length);
      for (let ci = 0; ci < st.cars.length; ci++) {
        const c = st.cars[ci];
        const slot = controllers.get(c.id);
        let controls = sanitizeControls();
        let intent: BotIntent | undefined;

        if (goalHoldLeft === 0 && slot) {
          try {
            const out = slot.bot.step({
              tick,
              time_remaining: timeRemaining,
              is_overtime: isOvertime,
              is_kickoff_pause: kickoffPauseLeft > 0,
              score_blue: scoreBlue,
              score_orange: scoreOrange,
              my_car_id: c.id,
              my_team: c.team,
              ball: ballObs,
              cars: st.cars,
              pads: st.pads,
            });
            controls = sanitizeControls(out?.controls);
            intent = sanitizeIntent(out?.intent);
          } catch {
            controls = sanitizeControls();
          }
        }

        if (kickoffPauseLeft > 0) {
          rs._rs_arena_set_car_controls(arenaPtr, c.id, 0, 0, 0, 0, 0, 0, 0, 0);
        } else {
          rs._rs_arena_set_car_controls(
            arenaPtr,
            c.id,
            controls.throttle,
            controls.steer,
            controls.pitch,
            controls.yaw,
            controls.roll,
            controls.jump ? 1 : 0,
            controls.boost ? 1 : 0,
            controls.handbrake ? 1 : 0
          );
        }

        carFrames[ci] = {
          id: c.id,
          team: c.team,
          pos: c.pos,
          vel: c.vel,
          forward: c.forward,
          right: c.right,
          up: c.up,
          boost: c.boost,
          on_ground: c.on_ground,
          is_supersonic: c.is_supersonic,
          is_demoed: c.is_demoed,
          controls,
          intent,
        };
      }

      // Advance RocketSim physics (4 ticks @ 120 Hz = 33.3ms)
      if (kickoffPauseLeft > 0) {
        kickoffPauseLeft--;
        if (kickoffPauseLeft === 0) {
          newEvents.push({
            tick,
            time: elapsed,
            kind: "kickoff",
            pos: [0, 0, ARENA_DIMS.BALL_RADIUS],
            detail: "Kickoff!",
          });
        }
      } else {
        rs._rs_arena_step(arenaPtr, TICKS_PER_STEP);
      }

      const afterScored = rs._rs_arena_is_ball_scored(arenaPtr) !== 0;

      // Goal detection
      if (goalHoldLeft > 0) {
        goalHoldLeft--;
        if (goalHoldLeft === 0) {
          if (isOvertime) {
            break;
          }
          kickoffCount++;
          rs._rs_arena_reset_kickoff(arenaPtr, seed + kickoffCount * 97);
          kickoffPauseLeft = Math.round(1.0 * BOT_HZ);
          ballTouchedSinceKickoff = false;
          activeThreatFor = null;
        }
      } else if (afterScored) {
        const postSt = readArenaState(rs, arenaPtr, staticPads);
        const scoringTeam: Team = postSt.ballPos[1] > 0 ? "blue" : "orange";
        if (scoringTeam === "blue") scoreBlue++;
        else scoreOrange++;
        goalHoldLeft = Math.round(2.1 * BOT_HZ);
        activeThreatFor = null;
        newEvents.push({
          tick,
          time: elapsed,
          kind: "goal",
          team: scoringTeam,
          pos: postSt.ballPos,
          detail: `${scoringTeam.toUpperCase()} GOAL!`,
        });
      }

      // Clock & Overtime
      if (goalHoldLeft === 0 && kickoffPauseLeft === 0 && ballTouchedSinceKickoff) {
        if (!isOvertime) {
          timeRemaining = Math.max(0, timeRemaining - DT);
          if (timeRemaining <= 0 && st.ballPos[2] <= ARENA_DIMS.BALL_RADIUS + 18) {
            if (scoreBlue !== scoreOrange) {
              break;
            }
            isOvertime = true;
            kickoffCount++;
            rs._rs_arena_reset_kickoff(arenaPtr, seed + kickoffCount * 97);
            kickoffPauseLeft = Math.round(1.1 * BOT_HZ);
            ballTouchedSinceKickoff = false;
            newEvents.push({
              tick,
              time: elapsed,
              kind: "overtime",
              detail: "OVERTIME!",
            });
          }
        } else {
          timeRemaining += DT;
        }
      }

      const frame: ReplayFrame = {
        tick,
        time_remaining: timeRemaining,
        is_overtime: isOvertime,
        score_blue: scoreBlue,
        score_orange: scoreOrange,
        ball_pos: st.ballPos,
        ball_vel: st.ballVel,
        ball_ang_vel: st.ballAngVel,
        cars: carFrames,
        pad_active_mask: st.padActiveMask,
      };

      post({ type: "frame", frame, new_events: newEvents, spectators: 1 });
      tick++;

      nextTickAt = await waitPaced(nextTickAt, token);
    }

    if (token !== runToken) return;

    header.final_score_blue = scoreBlue;
    header.final_score_orange = scoreOrange;
    header.winner = scoreBlue > scoreOrange ? "blue" : scoreOrange > scoreBlue ? "orange" : undefined;
    post({ type: "match_end", header });

    // Brief celebration pause before next match
    const pauseMs = Math.max(900, Math.round(2800 / Math.max(0.5, simSpeed)));
    await sleep(pauseMs);
    if (token !== runToken) return;

    if (loopShowcase) {
      showcaseIdx = (showcaseIdx + 1) % SHOWCASE_PAIRS.length;
      const [nextB, nextO] = SHOWCASE_PAIRS[showcaseIdx];
      const nextSeed = (seed + 1337) & 0x7fffffff;
      void runBrowserMatch(token, nextB, nextO, n, durationSecs, nextSeed, true, physicsProfile);
    } else {
      // Auto-rematch on custom matchups so the arena never freezes dead!
      const nextSeed = (seed + 911) & 0x7fffffff;
      void runBrowserMatch(token, blueBotId, orangeBotId, n, durationSecs, nextSeed, false, physicsProfile);
    }
  } finally {
    rs._rs_arena_destroy(arenaPtr);
  }
}

/** World 3 of the WASM bridge: standard physics with boost that never runs out. */
const COURIER_WORLD = 3;

/** Fly Sky courier or Crossed wires, one random course after the other. Same loop as crates/sim/src/episode.rs. */
async function runBrowserCourier(token: number, task: SoloTask, broken: boolean, firstSeed: number): Promise<void> {
  const [rs, botFactory] = await Promise.all([ensureWasmReady(), fetchBotFactory(soloTaskBundle(task.id))]);

  for (let seed = firstSeed; token === runToken; seed++) {
    const arenaPtr = rs._rs_arena_create(PHYSICS_HZ);
    try {
      rs._rs_arena_set_physics_profile(arenaPtr, COURIER_WORLD);
      const run = new CourierRun(seed, broken);
      const { car, carVel, yaw, ball, ballVel } = run.course;
      const carId = rs._rs_arena_add_car(arenaPtr, 0);
      rs._rs_arena_set_car_state(arenaPtr, carId, ...car, ...carVel, yaw, 0, 0, 100);
      rs._rs_arena_set_ball_state(arenaPtr, ...ball, ...ballVel);
      const bot = botFactory();
      bot.reset?.({ match_id: "browser-courier", team: "blue", car_id: carId, bot_hz: BOT_HZ, mode: "drill", seed: 0 });

      const staticPads = readStaticPads(rs, arenaPtr);
      const header: ReplayHeader = {
        version: 1,
        match_id: `${task.id}-${seed}`,
        created_at: new Date().toISOString(),
        mode: broken ? "crossed_wires" : "courier",
        tick_rate_hz: BOT_HZ,
        duration_secs: COURIER_SECS,
        seed,
        blue_bot: SOLO_TASK_BOT,
        orange_bot: "-",
        final_score_blue: 0,
        final_score_orange: 0,
        physics_profile: "custom",
        pads: staticPads,
      };
      post({ type: "match_start", header, spectators: 1 });

      const maxTicks = COURIER_SECS * BOT_HZ;
      let command = sanitizeControls();
      let ended = "Flew to the end";
      let nextTickAt = performance.now();
      for (let tick = 0; tick <= maxTicks && token === runToken; tick++) {
        const st = readArenaState(rs, arenaPtr, staticPads);
        const me = st.cars[0];
        // What was asked for, which is not always what the car did
        me.controls = command;

        const now = run.check(tick * DT, st.ballPos, me.pos);
        if (now.broke) post({ type: "gauntlet_banner", text: "WIRES CROSSED", passed: false });
        if (now.ended) ended = now.ended;
        const over = Boolean(now.ended) || tick === maxTicks;

        let intent: BotIntent | undefined;
        if (!over) {
          const [next, after] = run.beacons;
          command = sanitizeControls();
          try {
            const out = bot.step({
              tick,
              time_remaining: (maxTicks - tick) * DT,
              is_overtime: false,
              is_kickoff_pause: false,
              score_blue: 0,
              score_orange: 0,
              my_car_id: carId,
              my_team: "blue",
              ball: { pos: st.ballPos, vel: st.ballVel, ang_vel: st.ballAngVel },
              cars: st.cars,
              pads: st.pads,
              beacons: [[...next], [...after]],
            });
            command = sanitizeControls(out?.controls);
            intent = sanitizeIntent(out?.intent);
          } catch {
            // A bot that throws lets go of the controls, as in the verifier
          }
          const c = run.faults?.send(command) ?? command;
          rs._rs_arena_set_car_controls(
            arenaPtr, carId, c.throttle, c.steer, c.pitch, c.yaw, c.roll,
            c.jump ? 1 : 0, c.boost ? 1 : 0, c.handbrake ? 1 : 0
          );
        }

        const frame: ReplayFrame = {
          tick,
          time_remaining: (maxTicks - tick) * DT,
          is_overtime: false,
          score_blue: run.visits,
          score_orange: 0,
          ball_pos: st.ballPos,
          ball_vel: st.ballVel,
          ball_ang_vel: st.ballAngVel,
          cars: [{ ...me, controls: command, intent }],
          pad_active_mask: 0,
          markers: run.markers,
        };
        post({ type: "frame", frame, spectators: 1 });
        if (over) break;

        if (run.faults) {
          for (let i = 0; i < TICKS_PER_STEP; i++) {
            rs._rs_arena_step(arenaPtr, 1);
            rs._rs_arena_bend_boost(arenaPtr, carId, ...run.faults.damage.thruster);
          }
        } else {
          rs._rs_arena_step(arenaPtr, TICKS_PER_STEP);
        }
        nextTickAt = await waitPaced(nextTickAt, token);
      }
      if (token !== runToken) return;
      post({ type: "gauntlet_banner", text: `${ended} · ${run.visits} beacons`, passed: ended === "Flew to the end" });
      await sleep(2500);
    } finally {
      rs._rs_arena_destroy(arenaPtr);
    }
  }
}

/** A set of drills and who runs it. */
interface DrillSession {
  /** Shown as the driver. */
  botId: string;
  /** What `fetchBotFactory` loads. */
  bundle: string;
  drills: GauntletDrillSpec[];
  physics: PhysicsProfile;
}

/** Run a set of pass/fail drills live, by default the 20 drills of the Aerial control task. */
async function runBrowserGauntlet(token: number, session: DrillSession, startIndex = 0): Promise<void> {
  const { botId, bundle, drills, physics: physicsProfile } = session;
  const [rs, botFactory] = await Promise.all([
    ensureWasmReady(),
    fetchBotFactory(bundle),
  ]);
  if (token !== runToken) return;

  const bot = botFactory();
  const results: Array<{
    index: number;
    category: string;
    name: string;
    label: string;
    status: "pending" | "running" | "pass" | "fail";
    detail?: string;
  }> = drills.map((d, i) => ({
    index: i,
    category: d.category,
    name: d.name,
    label: d.label,
    status: "pending",
  }));

  let idx = Math.max(0, Math.min(drills.length - 1, startIndex));

  while (token === runToken && idx < drills.length) {
    const drill = drills[idx];
    results[idx].status = "running";
    results[idx].detail = undefined;

    const arenaPtr = rs._rs_arena_create(PHYSICS_HZ);
    const profileId = profileToId(physicsProfile);
    if (profileId !== 0) {
      rs._rs_arena_set_physics_profile(arenaPtr, profileId);
    }
    try {
      const carId = rs._rs_arena_add_car(arenaPtr, 0);
      rs._rs_arena_set_car_state(
        arenaPtr,
        carId,
        drill.carPos[0],
        drill.carPos[1],
        drill.carPos[2],
        drill.carVel[0],
        drill.carVel[1],
        drill.carVel[2],
        drill.carYaw,
        0,
        0,
        drill.carBoost
      );
      rs._rs_arena_set_ball_state(
        arenaPtr,
        drill.ballPos[0],
        drill.ballPos[1],
        drill.ballPos[2],
        drill.ballVel[0],
        drill.ballVel[1],
        drill.ballVel[2]
      );
      bot.reset?.({
        match_id: "browser-drill",
        team: "blue",
        car_id: carId,
        bot_hz: BOT_HZ,
        mode: "drill", // opaque, as in the verifier
        seed: 0,
      });

      const staticPads = readStaticPads(rs, arenaPtr);
      const passedSoFar = results.filter((r) => r.status === "pass").length;
      const doneSoFar = results.filter((r) => r.status === "pass" || r.status === "fail").length;

      const header: ReplayHeader = {
        version: 1,
        match_id: `gauntlet-${botId}-${idx}`,
        created_at: new Date().toISOString(),
        mode: "Gauntlet",
        tick_rate_hz: BOT_HZ,
        duration_secs: drill.maxSecs,
        seed: idx,
        blue_bot: botId,
        orange_bot: `${drill.label}`,
        final_score_blue: passedSoFar,
        final_score_orange: doneSoFar - passedSoFar,
        physics_profile: physicsProfile,
        pads: staticPads,
      };
      post({ type: "match_start", header, spectators: 1 });
      post({
        type: "gauntlet_state",
        botId,
        currentIndex: idx,
        drill,
        results: results.map((r) => ({ ...r })),
      });

      const maxTicks = Math.round(drill.maxSecs * BOT_HZ);
      // Same rules as crates/sim/src/rollout.rs: saves and goals only count if the car touched the ball.
      let passed = false;
      let detail = "";
      let prevHitTick = 0;
      let touches = 0;
      let nextTickAt = performance.now();
      let st = readArenaState(rs, arenaPtr, staticPads);

      for (let tick = 0; tick < maxTicks && token === runToken; tick++) {
        const me = st.cars[0];
        const newEvents: MatchEvent[] = [];

        let controls = sanitizeControls();
        let intent: BotIntent | undefined;
        try {
          const out = bot.step({
            tick,
            time_remaining: (maxTicks - tick) * DT,
            is_overtime: false,
            is_kickoff_pause: false,
            score_blue: passedSoFar,
            score_orange: doneSoFar - passedSoFar,
            my_car_id: carId,
            my_team: "blue",
            ball: { pos: st.ballPos, vel: st.ballVel, ang_vel: st.ballAngVel },
            cars: st.cars,
            pads: st.pads,
          });
          controls = sanitizeControls(out?.controls);
          intent = sanitizeIntent(out?.intent);
        } catch {
          controls = sanitizeControls();
        }

        rs._rs_arena_set_car_controls(
          arenaPtr,
          carId,
          controls.throttle,
          controls.steer,
          controls.pitch,
          controls.yaw,
          controls.roll,
          controls.jump ? 1 : 0,
          controls.boost ? 1 : 0,
          controls.handbrake ? 1 : 0
        );
        rs._rs_arena_step(arenaPtr, TICKS_PER_STEP);

        // Single state read per tick — reused as `st` for the next tick!
        const after = readArenaState(rs, arenaPtr, staticPads);
        st = after;
        const afterCar = after.cars[0];
        let finished = false;

        const touched = Boolean(afterCar && afterCar.ballHitValid && afterCar.ballHitTick > prevHitTick);
        if (touched) {
          prevHitTick = afterCar.ballHitTick;
          touches++;
        }

        if (drill.goal.kind === "score_orange") {
          if (after.isBallScored && after.ballPos[1] > 0) {
            passed = touches > 0;
            detail = `${passed ? "Scored" : "Untouched goal"} in ${((tick + 1) * DT).toFixed(2)}s`;
            newEvents.push({
              tick,
              time: tick * DT,
              kind: "goal",
              team: "blue",
              pos: after.ballPos,
              detail: `${passed ? "PASS" : "FAIL"} · ${detail}`,
            });
            finished = true;
          }
        } else if (drill.goal.kind === "save_blue") {
          if (after.isBallScored && after.ballPos[1] < 0) {
            detail = `Conceded at ${((tick + 1) * DT).toFixed(2)}s`;
            newEvents.push({
              tick,
              time: tick * DT,
              kind: "goal",
              team: "orange",
              pos: after.ballPos,
              detail: `FAIL · ${detail}`,
            });
            finished = true;
          }
        } else if (drill.goal.kind === "aerial_touch") {
          // Wheels register the ball as ground, so a belly-first contact can read as grounded.
          const airborne = !me?.on_ground || !afterCar?.on_ground;
          if (touched && airborne && after.ballPos[2] >= drill.goal.minZ) {
            passed = true;
            detail = `Aerial z=${Math.round(after.ballPos[2])} in ${((tick + 1) * DT).toFixed(2)}s`;
            newEvents.push({
              tick,
              time: tick * DT,
              kind: "aerial_touch",
              team: "blue",
              pos: after.ballPos,
              detail: `PASS · ${detail}`,
            });
            finished = true;
          }
        }

        const frame: ReplayFrame = {
          tick,
          time_remaining: Math.max(0, (maxTicks - tick) * DT),
          is_overtime: false,
          score_blue: passedSoFar + (finished && passed ? 1 : 0),
          score_orange: doneSoFar - passedSoFar + (finished && !passed ? 1 : 0),
          ball_pos: after.ballPos,
          ball_vel: after.ballVel,
          ball_ang_vel: after.ballAngVel,
          cars: me
            ? [
                {
                  id: me.id,
                  team: me.team,
                  pos: afterCar ? afterCar.pos : me.pos,
                  vel: afterCar ? afterCar.vel : me.vel,
                  forward: afterCar ? afterCar.forward : me.forward,
                  right: afterCar ? afterCar.right : me.right,
                  up: afterCar ? afterCar.up : me.up,
                  boost: afterCar ? afterCar.boost : me.boost,
                  on_ground: afterCar ? afterCar.on_ground : me.on_ground,
                  is_supersonic: afterCar ? afterCar.is_supersonic : me.is_supersonic,
                  is_demoed: afterCar ? afterCar.is_demoed : me.is_demoed,
                  controls,
                  intent,
                },
              ]
            : [],
          pad_active_mask: after.padActiveMask,
        };

        post({ type: "frame", frame, new_events: newEvents, spectators: 1 });
        nextTickAt = await waitPaced(nextTickAt, token);
        if (finished) break;
      }

      if (token !== runToken) return;

      if (!detail) {
        if (drill.goal.kind === "save_blue") {
          passed = touches > 0;
          detail = passed ? "Saved!" : "Never touched the ball";
          post({
            type: "gauntlet_banner",
            text: passed ? "PASS · SAVED!" : "FAIL · NO TOUCH",
            passed,
          });
        } else if (drill.goal.kind === "aerial_touch") {
          detail = `Missed z>=${drill.goal.minZ}`;
        } else {
          detail = "Timed out";
        }
      }

      results[idx].status = passed ? "pass" : "fail";
      results[idx].detail = detail;
      post({
        type: "gauntlet_state",
        botId,
        currentIndex: idx,
        drill,
        results: results.map((r) => ({ ...r })),
      });

      // Short visual pause so spectator sees PASS/FAIL before next drill
      await sleep(Math.max(450, Math.round(1050 / Math.max(0.5, simSpeed))));
      idx++;
    } finally {
      rs._rs_arena_destroy(arenaPtr);
    }
  }

  if (token === runToken) {
    // Loop back from drill 0 after brief summary pause
    await sleep(2200);
    if (token === runToken) {
      void runBrowserGauntlet(token, session);
    }
  }
}

let drillSession: DrillSession | null = null;

self.onmessage = async (ev: MessageEvent<WorkerCommand>) => {
  const msg = ev.data;
  try {
    if (msg.cmd === "init") {
      originUrl = msg.origin;
      catalogMap = new Map(msg.catalog.map((c) => [c.bot_id, c]));
      await ensureWasmReady();
      post({ type: "ready" });
    } else if (msg.cmd === "start_showcase") {
      runToken++;
      paused = false;
      const [b, o] = SHOWCASE_PAIRS[showcaseIdx % SHOWCASE_PAIRS.length];
      const seed = Math.floor(Date.now() % 100000);
      void runBrowserMatch(runToken, b, o, 3, 90, seed, true);
    } else if (msg.cmd === "start_match") {
      runToken++;
      paused = false;
      const seed = msg.seed ?? Math.floor(Date.now() % 100000);
      void runBrowserMatch(
        runToken,
        msg.blueBotId,
        msg.orangeBotId,
        msg.teamSize,
        msg.durationSecs,
        seed,
        Boolean(msg.loopShowcase),
        msg.physicsProfile ?? "standard"
      );
    } else if (msg.cmd === "start_gauntlet") {
      runToken++;
      paused = false;
      drillSession = {
        botId: msg.botId,
        bundle: msg.botId,
        drills: GAUNTLET_DRILLS,
        physics: msg.physicsProfile ?? "standard",
      };
      await runBrowserGauntlet(runToken, drillSession, msg.startIndex);
    } else if (msg.cmd === "start_task") {
      const task = SOLO_TASKS.find((t) => t.id === msg.task);
      if (!task) throw new Error(`Unknown task "${msg.task}"`);
      runToken++;
      paused = false;
      if (task.run.kind === "courier") {
        const seed = msg.seed ?? Math.floor(Math.random() * 1e6);
        await runBrowserCourier(runToken, task, task.run.broken, seed);
      } else {
        drillSession = {
          botId: SOLO_TASK_BOT,
          bundle: soloTaskBundle(task.id),
          drills: task.run.set === "gauntlet" ? GAUNTLET_DRILLS : PRACTICE_DRILLS,
          physics: task.run.physics,
        };
        await runBrowserGauntlet(runToken, drillSession);
      }
    } else if (msg.cmd === "gauntlet_jump") {
      if (!drillSession) return;
      runToken++;
      paused = false;
      await runBrowserGauntlet(runToken, drillSession, msg.index);
    } else if (msg.cmd === "set_speed") {
      simSpeed = Math.max(0.25, Math.min(4, msg.speed));
    } else if (msg.cmd === "set_paused") {
      paused = Boolean(msg.paused);
    } else if (msg.cmd === "set_hidden") {
      tabHidden = Boolean(msg.hidden);
    } else if (msg.cmd === "stop") {
      runToken++;
    }
  } catch (err) {
    post({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
