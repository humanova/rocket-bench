var RocketBotModule = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // ../bots/demo-aero-tactician/bot.ts
  var bot_exports = {};
  __export(bot_exports, {
    bot: () => bot
  });

  // ../sdk/ts/src/types.ts
  var ARENA = {
    HALF_WIDTH: 4096,
    HALF_LENGTH: 5120,
    HEIGHT: 2044,
    CORNER_CUT: 1152,
    GOAL_HALF_WIDTH: 892.755,
    GOAL_HEIGHT: 642.775,
    GOAL_DEPTH: 880,
    BALL_RADIUS: 92.75,
    GRAVITY_Z: -650
  };
  function neutralControls() {
    return {
      throttle: 0,
      steer: 0,
      pitch: 0,
      yaw: 0,
      roll: 0,
      jump: false,
      boost: false,
      handbrake: false
    };
  }

  // ../sdk/ts/src/math.ts
  var clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  var sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  var scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  var len2D = (a) => Math.hypot(a[0], a[1]);
  var dist2D = (a, b) => len2D(sub(a, b));
  function norm2D(a) {
    const l = len2D(a);
    return l > 1e-5 ? [a[0] / l, a[1] / l, 0] : [0, 1, 0];
  }
  function attackGoalPos(team) {
    return [0, team === "blue" ? ARENA.HALF_LENGTH + 120 : -ARENA.HALF_LENGTH - 120, 120];
  }
  function ownGoalPos(team) {
    return [0, team === "blue" ? -ARENA.HALF_LENGTH + 80 : ARENA.HALF_LENGTH - 80, 60];
  }
  function worldToLocal(car, worldTarget) {
    const d = sub(worldTarget, car.pos);
    return [dot(d, car.forward), dot(d, car.right), dot(d, car.up)];
  }
  function steerAngleTo(car, worldTarget) {
    const local = worldToLocal(car, worldTarget);
    return Math.atan2(local[1], local[0]);
  }
  function predictBall(pos, vel, steps = 20, dt = 0.1) {
    const out = [];
    let px = pos[0], py = pos[1], pz = pos[2];
    let vx = vel[0], vy = vel[1], vz = vel[2];
    const r = ARENA.BALL_RADIUS;
    const maxX = ARENA.HALF_WIDTH - r;
    const maxY = ARENA.HALF_LENGTH - r;
    const maxZ = ARENA.HEIGHT - r;
    for (let i = 0; i < steps; i++) {
      vz += ARENA.GRAVITY_Z * dt;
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
  function buildArcPath(from, to, via) {
    const pts = [from];
    if (via) {
      for (let i = 1; i <= 6; i++) {
        const t = i / 6;
        const omt = 1 - t;
        pts.push([
          omt * omt * from[0] + 2 * omt * t * via[0] + t * t * to[0],
          omt * omt * from[1] + 2 * omt * t * via[1] + t * t * to[1],
          35
        ]);
      }
    } else {
      pts.push(to);
    }
    return pts;
  }

  // ../bots/demo-aero-tactician/bot.ts
  function clampField(p) {
    return [
      clamp(p[0], -ARENA.HALF_WIDTH + 170, ARENA.HALF_WIDTH - 170),
      clamp(p[1], -ARENA.HALF_LENGTH + 130, ARENA.HALF_LENGTH - 130),
      clamp(p[2], 20, ARENA.HEIGHT - 120)
    ];
  }
  function squadRank(obs, me, ySign) {
    const alive = obs.cars.filter((c) => c.team === obs.my_team && !c.is_demoed).map((c) => {
      const wrong = (c.pos[1] - obs.ball.pos[1]) * ySign > 220 ? 1100 : 0;
      const speedBonus = -Math.min(300, len2D(c.vel) * 0.12);
      return { id: c.id, score: dist2D(c.pos, obs.ball.pos) + wrong + speedBonus };
    }).sort((a, b) => a.score - b.score || a.id - b.id);
    const idx = alive.findIndex((m) => m.id === me.id);
    return [idx >= 0 ? idx : 0, alive.length];
  }
  function driveTo(me, target, allowBoost, hold, lookAt) {
    const c = neutralControls();
    const d = dist2D(me.pos, target);
    const ang = steerAngleTo(me, target);
    c.steer = clamp(ang * 2.6, -1, 1);
    c.handbrake = Math.abs(ang) > 1.3 && len2D(me.vel) > 520;
    if (hold && d < 260) {
      const ba = steerAngleTo(me, lookAt);
      c.steer = clamp(ba * 2.1, -1, 1);
      c.throttle = clamp((d - 110) / 210, -0.35, 0.45);
    } else {
      c.throttle = Math.abs(ang) > 2.25 ? -0.65 : 1;
      c.boost = allowBoost && me.on_ground && Math.abs(ang) < 0.24 && !me.is_supersonic;
    }
    if (!me.on_ground) {
      c.roll = clamp(-me.right[2] * 3, -1, 1);
      c.pitch = clamp(me.forward[2] * 2.5, -1, 1);
      c.yaw = clamp(ang * 1.6, -1, 1);
    }
    return c;
  }
  var AeroTacticianBot = class {
    constructor() {
      __publicField(this, "name", "aero-tactician");
      __publicField(this, "flipTicks", 0);
    }
    reset() {
      this.flipTicks = 0;
    }
    step(obs) {
      const me = obs.cars.find((c2) => c2.id === obs.my_car_id);
      if (!me || me.is_demoed) {
        return { controls: neutralControls(), intent: { role: "recover", label: "Respawning" } };
      }
      const ySign = obs.my_team === "blue" ? 1 : -1;
      const oppGoal = attackGoalPos(obs.my_team);
      const myGoal = ownGoalPos(obs.my_team);
      const pred = predictBall(obs.ball.pos, obs.ball.vel, 22, 0.08);
      const isKickoff = obs.is_kickoff_pause || len2D(obs.ball.pos) < 40 && len2D(obs.ball.vel) < 20;
      const [rank, teamSize] = squadRank(obs, me, ySign);
      let threat = null;
      for (const p of pred) {
        if (p[1] * ySign < -ARENA.HALF_LENGTH + 980 && Math.abs(p[0]) < ARENA.GOAL_HALF_WIDTH + 340) {
          threat = p;
          break;
        }
      }
      if (teamSize >= 2 && rank >= 1) {
        if (isKickoff) {
          if (rank === 1) {
            const t3 = clampField([obs.ball.pos[0] * 0.15, -ySign * 1400, 20]);
            return {
              controls: driveTo(me, t3, false, true, obs.ball.pos),
              intent: { role: "rotate", label: "2nd \xB7 Kickoff cheat", target_pos: t3, planned_path: [me.pos, t3] }
            };
          }
          const pad = obs.pads.find((p) => p.is_big && p.is_active && p.pos[1] * ySign < -2500);
          const t2 = pad ? pad.pos : myGoal;
          return {
            controls: driveTo(me, t2, true, !pad, obs.ball.pos),
            intent: { role: pad ? "boost" : "defend", label: pad ? "3rd \xB7 Corner boost" : "3rd \xB7 Anchor net", target_pos: t2, planned_path: [me.pos, t2] }
          };
        }
        if (rank >= 2) {
          if (threat) {
            const t3 = clampField([clamp(threat[0], -ARENA.GOAL_HALF_WIDTH, ARENA.GOAL_HALF_WIDTH), threat[1] - ySign * 75, 20]);
            const c2 = driveTo(me, t3, true, false, obs.ball.pos);
            if (me.on_ground && dist2D(me.pos, obs.ball.pos) < 350 && obs.ball.pos[2] > 140) c2.jump = true;
            return {
              controls: c2,
              intent: { role: "defend", label: "3rd \xB7 Clutch save!", target_pos: t3, planned_path: [me.pos, t3], predicted_ball: pred }
            };
          }
          const bpX = obs.ball.pos[0] >= 0 ? -540 : 540;
          const t2 = clampField([bpX * 0.7 + obs.ball.pos[0] * 0.2, myGoal[1] + (obs.ball.pos[1] - myGoal[1]) * 0.26, 20]);
          return {
            controls: driveTo(me, t2, dist2D(me.pos, t2) > 1200 && me.boost > 40, true, obs.ball.pos),
            intent: { role: "shadow", label: "3rd \xB7 Backpost sweep", target_pos: t2, planned_path: [me.pos, t2] }
          };
        }
        if (me.boost < 28) {
          const pad = obs.pads.filter((p) => p.is_big && p.is_active).sort((a, b) => dist2D(me.pos, a.pos) - dist2D(me.pos, b.pos))[0];
          if (pad && dist2D(me.pos, pad.pos) < 1850) {
            return {
              controls: driveTo(me, pad.pos, false, false, obs.ball.pos),
              intent: { role: "boost", label: "2nd \xB7 Boost refill", target_pos: pad.pos, planned_path: [me.pos, pad.pos] }
            };
          }
        }
        const wingX = obs.ball.pos[0] >= 0 ? clamp(obs.ball.pos[0] - 1600, -2300, 800) : clamp(obs.ball.pos[0] + 1600, -800, 2300);
        const t = clampField([wingX, obs.ball.pos[1] - ySign * 1700, 20]);
        return {
          controls: driveTo(me, t, dist2D(me.pos, t) > 1400 && me.boost > 35, true, obs.ball.pos),
          intent: {
            role: "rotate",
            label: obs.ball.pos[1] * ySign > 200 ? "2nd \xB7 Center pass lane" : "2nd \xB7 Midfield cover",
            target_pos: t,
            planned_path: [me.pos, t]
          }
        };
      }
      if (threat && obs.ball.vel[1] * ySign < -250) {
        const t = clampField([clamp(threat[0], -ARENA.GOAL_HALF_WIDTH, ARENA.GOAL_HALF_WIDTH), threat[1] - ySign * 70, 20]);
        const c2 = driveTo(me, t, true, false, obs.ball.pos);
        if (me.on_ground && dist2D(me.pos, obs.ball.pos) < 420 && obs.ball.pos[2] > 160) {
          c2.jump = true;
          c2.pitch = 0.6;
          c2.boost = true;
        }
        return {
          controls: c2,
          intent: { role: "defend", label: "1st \xB7 Emergency save!", target_pos: t, planned_path: [me.pos, t], predicted_ball: pred }
        };
      }
      const speedEst = Math.max(1050, len2D(me.vel));
      let intercept = obs.ball.pos;
      let interceptT = 0;
      for (let i = 0; i < pred.length; i++) {
        const t = (i + 1) * 0.08;
        const p = pred[i];
        if (p[2] <= 980 && dist2D(me.pos, p) <= speedEst * t + 240) {
          intercept = p;
          interceptT = t;
          break;
        }
      }
      const prefix = teamSize >= 2 ? "1st \xB7 " : "";
      const wrongSide = (me.pos[1] - obs.ball.pos[1]) * ySign > 210;
      const aerialCandidate = !isKickoff && !wrongSide && me.boost > 25 && intercept[2] > 270 && dist2D(me.pos, intercept) < 2200;
      if (aerialCandidate) {
        const ang2 = steerAngleTo(me, intercept);
        const c2 = neutralControls();
        if (me.on_ground) {
          c2.throttle = 1;
          c2.steer = clamp(ang2 * 2.5, -1, 1);
          c2.boost = Math.abs(ang2) < 0.3;
          if (Math.abs(ang2) < 0.25 && dist2D(me.pos, intercept) < 1550) {
            c2.jump = true;
            c2.pitch = 1;
            c2.boost = true;
          }
        } else {
          const local = worldToLocal(me, intercept);
          const horiz = Math.max(1, Math.hypot(local[0], local[1]));
          const yawErr = Math.atan2(local[1], Math.max(1, local[0]));
          const pitchErr = Math.atan2(local[2], horiz);
          c2.yaw = clamp(yawErr * 3.4, -1, 1);
          c2.pitch = clamp(-pitchErr * 3.6, -1, 1);
          c2.roll = clamp(-me.right[2] * 2.2, -1, 1);
          c2.boost = local[0] > 0 && Math.abs(yawErr) < 0.5 && Math.abs(pitchErr) < 0.55;
          c2.jump = me.pos[2] < 220 && me.vel[2] < 460;
        }
        return {
          controls: c2,
          intent: {
            role: "attack",
            label: `${prefix}Aerial z=${Math.round(intercept[2])}`,
            target_pos: intercept,
            aim_point: oppGoal,
            planned_path: [me.pos, intercept],
            predicted_ball: pred
          }
        };
      }
      const toGoal = norm2D(sub(oppGoal, intercept));
      const behind = isKickoff ? 12 : clamp(dist2D(me.pos, intercept) * 0.24, 90, 460);
      let target = clampField(sub(intercept, scale(toGoal, behind)));
      let via;
      let role = "attack";
      let label = `${prefix}Strike @ ${interceptT.toFixed(1)}s`;
      if (isKickoff) {
        role = "kickoff";
        label = `${prefix}Fast kickoff`;
        target = [obs.ball.pos[0], obs.ball.pos[1] - ySign * 42, 20];
      } else if (wrongSide) {
        role = "defend";
        label = `${prefix}Wide shadow rotate`;
        const side = me.pos[0] >= obs.ball.pos[0] ? 1 : -1;
        via = clampField([obs.ball.pos[0] + side * 740, obs.ball.pos[1] - ySign * 650, 20]);
        target = clampField([myGoal[0], myGoal[1] + ySign * 480, 20]);
      }
      const c = driveTo(me, via ?? target, true, false, obs.ball.pos);
      const ang = steerAngleTo(me, via ?? target);
      if (this.flipTicks > 0) {
        this.flipTicks--;
        c.pitch = -1;
        c.jump = this.flipTicks === 4 || this.flipTicks === 1;
        c.boost = false;
      } else if (me.on_ground && role === "attack" && !wrongSide && dist2D(me.pos, obs.ball.pos) < 350 && obs.ball.pos[2] < 185 && Math.abs(ang) < 0.2 && len2D(me.vel) > 780) {
        this.flipTicks = 5;
        c.jump = true;
        c.pitch = -1;
        label = `${prefix}Power flip strike!`;
      }
      return {
        controls: c,
        intent: {
          role,
          label,
          target_pos: target,
          aim_point: oppGoal,
          planned_path: buildArcPath(me.pos, target, via),
          predicted_ball: pred
        }
      };
    }
  };
  var bot = new AeroTacticianBot();
  return __toCommonJS(bot_exports);
})();
