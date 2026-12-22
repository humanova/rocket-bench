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

  // ../../bots/pro-air-striker/bot.ts
  var bot_exports = {};
  __export(bot_exports, {
    bot: () => bot
  });

  // src/types.ts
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

  // src/math.ts
  var clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  var add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  var sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  var scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  var len = (a) => Math.hypot(a[0], a[1], a[2]);
  var len2D = (a) => Math.hypot(a[0], a[1]);
  var dist = (a, b) => len(sub(a, b));
  var dist2D = (a, b) => len2D(sub(a, b));
  function norm(a) {
    const l = len(a);
    return l > 1e-5 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
  }
  function norm2D(a) {
    const l = len2D(a);
    return l > 1e-5 ? [a[0] / l, a[1] / l, 0] : [0, 1, 0];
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

  // src/pro_mechanics.ts
  var cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  function predictBallDetailed(pos, vel, horizonSecs = 3.6, dt = 1 / 30) {
    const steps = Math.ceil(horizonSecs / dt);
    const out = new Array(steps);
    let px = pos[0];
    let py = pos[1];
    let pz = pos[2];
    let vx = vel[0];
    let vy = vel[1];
    let vz = vel[2];
    const r = ARENA.BALL_RADIUS;
    const maxX = ARENA.HALF_WIDTH - r;
    const maxY = ARENA.HALF_LENGTH - r;
    const maxZ = ARENA.HEIGHT - r;
    const cornerLimit = 8064 - r * 1.4142;
    const goalHalfW = ARENA.GOAL_HALF_WIDTH - r * 0.45;
    const goalH = ARENA.GOAL_HEIGHT - r * 0.45;
    const rest = 0.6;
    for (let i = 0; i < steps; i++) {
      let bounced = false;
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
        if (vz < -40) {
          vz = -vz * rest;
          bounced = true;
        } else {
          vz = 0;
        }
        vx *= 0.985;
        vy *= 0.985;
      } else if (pz > maxZ) {
        pz = maxZ;
        if (vz > 0) {
          vz = -vz * rest;
          bounced = true;
        }
      }
      if (px > maxX) {
        px = maxX;
        if (vx > 0) {
          vx = -vx * rest;
          bounced = true;
        }
      } else if (px < -maxX) {
        px = -maxX;
        if (vx < 0) {
          vx = -vx * rest;
          bounced = true;
        }
      }
      const inGoalMouth = Math.abs(px) < goalHalfW && pz < goalH;
      if (!inGoalMouth) {
        if (py > maxY) {
          py = maxY;
          if (vy > 0) {
            vy = -vy * rest;
            bounced = true;
          }
        } else if (py < -maxY) {
          py = -maxY;
          if (vy < 0) {
            vy = -vy * rest;
            bounced = true;
          }
        }
      }
      const ax = Math.abs(px);
      const ay = Math.abs(py);
      if (ax + ay > cornerLimit) {
        const sx = px >= 0 ? 1 : -1;
        const sy = py >= 0 ? 1 : -1;
        const nx = -sx * 0.70710678;
        const ny = -sy * 0.70710678;
        const pen = (ax + ay - cornerLimit) * 0.70710678;
        px += nx * pen;
        py += ny * pen;
        const vn = vx * nx + vy * ny;
        if (vn < 0) {
          vx -= (1 + rest) * vn * nx;
          vy -= (1 + rest) * vn * ny;
          bounced = true;
        }
      }
      out[i] = {
        t: (i + 1) * dt,
        pos: [px, py, pz],
        vel: [vx, vy, vz],
        bounced
      };
    }
    return out;
  }
  function alignCar3D(me, targetForward, targetUp = [0, 0, 1], freeRollSpin = 0) {
    const fT = norm(targetForward);
    let uProj = sub(targetUp, scale(fT, dot(targetUp, fT)));
    if (len(uProj) < 1e-3) {
      const fallback = Math.abs(fT[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      uProj = sub(fallback, scale(fT, dot(fallback, fT)));
    }
    const uT = norm(uProj);
    const rT = norm(cross(uT, fT));
    const fDot = clamp(dot(me.forward, fT), -1, 1);
    const noseErrRad = Math.acos(fDot);
    let axisSum;
    let tr;
    if (Math.abs(freeRollSpin) > 0.05) {
      const fCross = cross(me.forward, fT);
      const cLen = len(fCross);
      let thetaW2;
      if (cLen > 1e-4) {
        thetaW2 = scale(fCross, noseErrRad / cLen);
      } else if (fDot < 0) {
        thetaW2 = scale(me.up, Math.PI);
      } else {
        thetaW2 = [0, 0, 0];
      }
      const axisPitch2 = [-me.right[0], -me.right[1], -me.right[2]];
      const axisYaw2 = me.up;
      const eP2 = dot(thetaW2, axisPitch2);
      const wP2 = dot(me.ang_vel, axisPitch2);
      const eY2 = dot(thetaW2, axisYaw2);
      const wY2 = dot(me.ang_vel, axisYaw2);
      const pitch2 = clamp(5 * eP2 - 1.15 * wP2 - 0.14 * wP2 * Math.abs(wP2), -1, 1);
      const yaw2 = clamp(5.4 * eY2 - 1.3 * wY2 - 0.17 * wY2 * Math.abs(wY2), -1, 1);
      const roll2 = clamp(freeRollSpin, -1, 1);
      return { pitch: pitch2, yaw: yaw2, roll: roll2, noseErrRad };
    }
    axisSum = add(
      add(cross(me.forward, fT), cross(me.right, rT)),
      cross(me.up, uT)
    );
    tr = dot(me.forward, fT) + dot(me.right, rT) + dot(me.up, uT);
    const totalAngle = Math.acos(clamp((tr - 1) * 0.5, -1, 1));
    const sLen = len(axisSum);
    let thetaW;
    if (sLen > 1e-4) {
      thetaW = scale(axisSum, totalAngle / sLen);
    } else if (totalAngle > 2.5) {
      thetaW = fDot < -0.5 ? scale(me.up, Math.PI) : scale(me.forward, Math.PI);
    } else {
      thetaW = [0, 0, 0];
    }
    const axisPitch = [-me.right[0], -me.right[1], -me.right[2]];
    const axisYaw = me.up;
    const axisRoll = [-me.forward[0], -me.forward[1], -me.forward[2]];
    const eP = dot(thetaW, axisPitch);
    const wP = dot(me.ang_vel, axisPitch);
    const eY = dot(thetaW, axisYaw);
    const wY = dot(me.ang_vel, axisYaw);
    const eR = dot(thetaW, axisRoll);
    const wR = dot(me.ang_vel, axisRoll);
    const pitch = clamp(4.8 * eP - 1.15 * wP - 0.13 * wP * Math.abs(wP), -1, 1);
    const yaw = clamp(5.2 * eY - 1.3 * wY - 0.16 * wY * Math.abs(wY), -1, 1);
    const roll = clamp(4.2 * eR - 0.72 * wR - 0.05 * wR * Math.abs(wR), -1, 1);
    return { pitch, yaw, roll, noseErrRad };
  }
  function carBallisticPos(me, t) {
    return [
      me.pos[0] + me.vel[0] * t,
      me.pos[1] + me.vel[1] * t,
      me.pos[2] + me.vel[2] * t + 0.5 * ARENA.GRAVITY_Z * t * t
    ];
  }
  function solveAerialIntercept(me, pred, targetGoal, minZ, maxZ, isSave, alreadyAirborne) {
    const boostAvail = me.boost;
    if (!alreadyAirborne && boostAvail < 26) return null;
    const boostAccelAir = 1058;
    const maxBoostTime = boostAvail / 33.33;
    const fastJumpVz = alreadyAirborne ? me.has_flip ? 280 : 0 : 780;
    const singleJumpVz = alreadyAirborne ? 0 : 510;
    let sawBounce = false;
    for (let i = 2; i < pred.length; i++) {
      const s = pred[i];
      if (s.bounced) sawBounce = true;
      const t = s.t;
      if (t < 0.28 || t > 2.85) continue;
      const pz = s.pos[2];
      if (pz < minZ || pz > maxZ) continue;
      if (Math.abs(s.pos[1]) > ARENA.HALF_LENGTH + 80) continue;
      const toGoal = norm(sub(targetGoal, s.pos));
      const offset = isSave ? 0 : 58;
      const hitPos = [
        s.pos[0] - toGoal[0] * offset,
        s.pos[1] - toGoal[1] * offset,
        clamp(
          isSave ? s.pos[2] : s.pos[2] - toGoal[2] * 32 - 12,
          130,
          ARENA.HEIGHT - 95
        )
      ];
      const useDoubleJump = !alreadyAirborne && (pz > 370 || !isSave && t < 1.35);
      const extraVz = useDoubleJump ? fastJumpVz : singleJumpVz;
      const effBoostT = Math.min(maxBoostTime, Math.max(0.05, t - (alreadyAirborne ? 0.04 : 0.22)));
      const dx = hitPos[0] - (me.pos[0] + me.vel[0] * t);
      const dy = hitPos[1] - (me.pos[1] + me.vel[1] * t);
      const jumpDispZ = alreadyAirborne ? 0 : extraVz * Math.max(0, t - 0.08);
      const dz = hitPos[2] - (me.pos[2] + me.vel[2] * t + 0.5 * ARENA.GRAVITY_Z * t * t + jumpDispZ);
      const reqDist = Math.hypot(dx, dy, dz);
      const maxReach = boostAccelAir * effBoostT * Math.max(0.1, t - 0.5 * effBoostT) * (alreadyAirborne ? 0.92 : 0.8);
      if (!alreadyAirborne) {
        const horizAng = Math.abs(steerAngleTo(me, hitPos));
        const maxAng = isSave ? 0.78 : 0.42;
        if (horizAng > maxAng) continue;
        if (isSave && t > 0.95) continue;
        if (!isSave && dist2D(me.pos, hitPos) > 2750 && t > 1.8) continue;
      }
      if (reqDist <= maxReach) {
        return {
          interceptPos: hitPos,
          aimPoint: targetGoal,
          flightTime: t,
          useDoubleJump,
          isSave,
          isBackboard: sawBounce && Math.abs(s.pos[1]) > ARENA.HALF_LENGTH - 1200
        };
      }
    }
    return null;
  }
  function chooseOpenGoalCorner(obs, ySign) {
    const goalY = ySign * (ARENA.HALF_LENGTH + 110);
    const candidates = [
      [-630, goalY, 220],
      [0, goalY, 210],
      [630, goalY, 220]
    ];
    const opps = obs.cars.filter((c) => c.team !== obs.my_team && !c.is_demoed);
    if (opps.length === 0) return [0, goalY, 180];
    let best = candidates[1];
    let bestScore = -1e9;
    for (const cand of candidates) {
      let minOppDist = 1e9;
      for (const o of opps) {
        const d = dist2D(o.pos, cand);
        if (d < minOppDist) minOppDist = d;
      }
      const score = minOppDist - Math.abs(cand[0] - obs.ball.pos[0]) * 0.06;
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    return best;
  }
  function findEnRouteBoostPad(me, dest, pads, maxDetour) {
    if (me.boost >= 82) return null;
    const direct = dist2D(me.pos, dest);
    if (direct < 500) return null;
    let best = null;
    let bestScore = 1e9;
    for (const pad of pads) {
      if (!pad.is_active) continue;
      const via = dist2D(me.pos, pad.pos) + dist2D(pad.pos, dest);
      const detour = via - direct;
      const allowed = pad.is_big && me.boost < 45 ? maxDetour * 1.9 : maxDetour;
      if (detour > allowed) continue;
      const bonus = pad.is_big ? -420 : -90;
      const score = detour + bonus;
      if (score < bestScore) {
        bestScore = score;
        best = pad;
      }
    }
    return best;
  }
  function clampField(p) {
    return [
      clamp(p[0], -ARENA.HALF_WIDTH + 170, ARENA.HALF_WIDTH - 170),
      clamp(p[1], -ARENA.HALF_LENGTH + 130, ARENA.HALF_LENGTH - 130),
      clamp(p[2], 20, ARENA.HEIGHT - 120)
    ];
  }
  function computeSquadRole(obs, me, ySign) {
    const alive = obs.cars.filter((c) => c.team === obs.my_team && !c.is_demoed);
    const teamSize = alive.length;
    if (teamSize <= 1) {
      return { rank: 0, teamSize: 1, firstMan: me };
    }
    const myGoal = ownGoalPos(obs.my_team);
    const ballScored = alive.map((c) => {
      const d = dist2D(c.pos, obs.ball.pos);
      const wrongSide = (c.pos[1] - obs.ball.pos[1]) * ySign > 220 ? 1150 : 0;
      const toBall = norm2D(sub(obs.ball.pos, c.pos));
      const closingSpeed = dot(c.vel, toBall);
      const speedBonus = -clamp(closingSpeed * 0.22, -260, 420);
      const boostBonus = -c.boost * 2.2;
      const airBonus = !c.on_ground && c.pos[2] > 180 && d < 1600 ? -450 : 0;
      return { car: c, score: d + wrongSide + speedBonus + boostBonus + airBonus };
    }).sort((a, b) => a.score - b.score || a.car.id - b.car.id);
    const firstMan = ballScored[0].car;
    if (me.id === firstMan.id) {
      return { rank: 0, teamSize, firstMan };
    }
    const others = ballScored.slice(1).map((s) => s.car);
    if (others.length === 1) {
      return { rank: 1, teamSize, firstMan };
    }
    others.sort((a, b) => dist2D(a.pos, myGoal) - dist2D(b.pos, myGoal) || a.id - b.id);
    const keeper = others[0];
    if (me.id === keeper.id) {
      return { rank: teamSize - 1, teamSize, firstMan };
    }
    return { rank: 1, teamSize, firstMan };
  }
  function driveGround(me, target, desiredSpeed = 2300, allowBoost = true, holdTarget = false, lookAt = target) {
    const c = neutralControls();
    const d = dist2D(me.pos, target);
    const ang = steerAngleTo(me, target);
    const fwdSpeed = dot(me.vel, me.forward);
    if (holdTarget && d < 240) {
      const la = steerAngleTo(me, lookAt);
      c.steer = clamp(la * 2.4, -1, 1);
      c.throttle = clamp((d - 95) / 190, -0.4, 0.45);
      c.handbrake = Math.abs(la) > 1.25 && Math.abs(fwdSpeed) > 250;
      return c;
    }
    if (Math.abs(ang) > 1.38 && len2D(me.vel) > 480) {
      c.steer = ang >= 0 ? 1 : -1;
      c.throttle = 1;
      c.handbrake = true;
      return c;
    }
    if (Math.abs(ang) > 2.35 && d < 480 && fwdSpeed < 450) {
      c.throttle = -1;
      c.steer = clamp(-ang * 2.2, -1, 1);
      return c;
    }
    c.steer = clamp(ang * 2.75, -1, 1);
    if (fwdSpeed < desiredSpeed - 90) {
      c.throttle = 1;
    } else if (fwdSpeed > desiredSpeed + 160) {
      c.throttle = -0.35;
    } else {
      c.throttle = clamp((desiredSpeed - fwdSpeed) / 350, 0.05, 1);
    }
    c.boost = allowBoost && me.on_ground && Math.abs(ang) < 0.22 && fwdSpeed < Math.min(desiredSpeed - 80, 2140) && !me.is_supersonic;
    return c;
  }
  var ProRocketBot = class {
    constructor(name, cfg) {
      this.state = { kind: "none" };
      this.airRollSign = 1;
      this.flickCooldown = 0;
      this.aerialCooldown = 0;
      this.name = name;
      this.cfg = cfg;
    }
    reset() {
      this.state = { kind: "none" };
      this.flickCooldown = 0;
      this.aerialCooldown = 0;
    }
    step(obs) {
      const me = obs.cars.find((c) => c.id === obs.my_car_id);
      if (!me || me.is_demoed) {
        this.state = { kind: "none" };
        return {
          controls: neutralControls(),
          intent: { role: "recover", label: "Respawning" }
        };
      }
      if (this.flickCooldown > 0) this.flickCooldown--;
      if (this.aerialCooldown > 0) this.aerialCooldown--;
      const ySign = obs.my_team === "blue" ? 1 : -1;
      const oppGoal = chooseOpenGoalCorner(obs, ySign);
      const myGoal = ownGoalPos(obs.my_team);
      const pred = predictBallDetailed(obs.ball.pos, obs.ball.vel, 3.6, 1 / 30);
      const predPts = pred.filter((_, i) => i % 3 === 0).slice(0, 20).map((s) => s.pos);
      const isKickoff = obs.is_kickoff_pause || len2D(obs.ball.pos) < 45 && len2D(obs.ball.vel) < 25;
      const { rank, teamSize, firstMan } = computeSquadRole(obs, me, ySign);
      const active = this.stepActiveManeuver(obs, me, pred, predPts, oppGoal, myGoal, ySign);
      if (active) return active;
      if (!me.on_ground && me.pos[2] > 42) {
        return this.stepAirRecoveryAndWavedash(me, obs, predPts, oppGoal);
      }
      if (isKickoff) {
        return this.stepKickoff(obs, me, rank, teamSize, ySign, oppGoal, myGoal, predPts);
      }
      const threat = this.detectGoalThreat(pred, ySign);
      const iAmNearestToGoal = teamSize === 1 || rank === 2 || rank === 0 && dist2D(me.pos, obs.ball.pos) < 1350 && dist2D(me.pos, myGoal) < 2600;
      if (threat && iAmNearestToGoal) {
        const saveOut = this.stepProSave(obs, me, threat, pred, predPts, myGoal, oppGoal, ySign);
        if (saveOut) return saveOut;
      }
      if (teamSize >= 2 && rank >= 1) {
        return this.stepSupportOrSweeper(obs, me, rank, teamSize, firstMan, ySign, oppGoal, myGoal, pred, predPts);
      }
      return this.stepFirstManOffense(obs, me, pred, predPts, oppGoal, myGoal, ySign, teamSize);
    }
    detectGoalThreat(pred, ySign) {
      const defendY = -ySign * (ARENA.HALF_LENGTH - 320);
      for (const s of pred) {
        if (s.t > 3.1) break;
        const enteringBox = ySign > 0 ? s.pos[1] < defendY : s.pos[1] > defendY;
        if (enteringBox && Math.abs(s.pos[0]) < ARENA.GOAL_HALF_WIDTH + 340) {
          return s;
        }
      }
      return null;
    }
    stepProSave(obs, me, threat, pred, predPts, myGoal, oppGoal, ySign) {
      const clearSide = threat.pos[0] >= 0 ? 1 : -1;
      const clearTarget = [clearSide * 2800, ySign * 2200, 320];
      const fastShot = len(obs.ball.vel) > 1650;
      const launchWindow = fastShot ? 1.25 : 0.95;
      if (threat.pos[2] > 210 && me.boost >= 20 && this.aerialCooldown === 0) {
        if (threat.t <= launchWindow) {
          const savePlan = solveAerialIntercept(me, pred, clearTarget, 170, 1300, true, false);
          if (savePlan) {
            this.state = {
              kind: "fast_aerial",
              ticks: 0,
              useDoubleJump: savePlan.useDoubleJump,
              doubleJumped: false,
              airRollDir: 0,
              isSave: true,
              targetGoal: clearTarget,
              flipUsed: false
            };
            return this.stepFastAerial(obs, me, pred, predPts, this.state, ySign);
          }
          if (dist2D(me.pos, threat.pos) < 950 && threat.t < 0.85) {
            this.state = {
              kind: "fast_aerial",
              ticks: 0,
              useDoubleJump: true,
              doubleJumped: false,
              airRollDir: 0,
              isSave: true,
              targetGoal: clearTarget,
              flipUsed: false
            };
            return this.stepFastAerial(obs, me, pred, predPts, this.state, ySign);
          }
        } else if (dist2D(me.pos, myGoal) < 1250) {
          const stagePt = [
            clamp(threat.pos[0] * 0.85, -700, 700),
            -ySign * (ARENA.HALF_LENGTH - 150),
            20
          ];
          const c2 = driveGround(me, stagePt, 1400, false, true, obs.ball.pos);
          return {
            controls: c2,
            intent: {
              role: "save",
              label: `Goal-line lob read (${threat.t.toFixed(1)}s)`,
              target_pos: stagePt,
              aim_point: threat.pos,
              planned_path: [me.pos, stagePt],
              predicted_ball: predPts
            }
          };
        } else {
          const sprintPt = [
            clamp(threat.pos[0] * 0.7, -750, 750),
            -ySign * (ARENA.HALF_LENGTH - 260),
            20
          ];
          const c2 = driveGround(me, sprintPt, 2300, true, false, obs.ball.pos);
          return {
            controls: c2,
            intent: {
              role: "save",
              label: "Full-boost save recovery!",
              target_pos: sprintPt,
              aim_point: threat.pos,
              planned_path: [me.pos, sprintPt],
              predicted_ball: predPts
            }
          };
        }
      }
      const carAheadOfBall = (me.pos[1] - obs.ball.pos[1]) * ySign < -180;
      const facingOwnNet = dot(me.forward, [0, -ySign, 0]) > 0.35;
      if (carAheadOfBall && facingOwnNet && threat.pos[2] < 340) {
        let crossSample = threat;
        for (const s of pred) {
          if (s.t > threat.t + 0.1) break;
          const goalSidePt = [
            s.pos[0],
            s.pos[1] - ySign * 75,
            s.pos[2]
          ];
          const d = dist2D(me.pos, goalSidePt);
          const speed = Math.max(1150, len2D(me.vel) + (me.boost > 10 ? 750 : 250));
          if (s.pos[2] < 270 && d / speed <= s.t + 0.06) {
            crossSample = s;
            break;
          }
        }
        const sideSign = me.pos[0] >= crossSample.pos[0] ? 1 : -1;
        const dCross = dist2D(me.pos, crossSample.pos);
        const cutTarget = [
          clamp(crossSample.pos[0] + (dCross > 320 ? sideSign * 140 : -sideSign * 110), -ARENA.HALF_WIDTH + 220, ARENA.HALF_WIDTH - 220),
          clamp(crossSample.pos[1] - ySign * (dCross > 280 ? 110 : 30), -ARENA.HALF_LENGTH + 110, ARENA.HALF_LENGTH - 110),
          crossSample.pos[2]
        ];
        const c2 = driveGround(me, cutTarget, 2300, true, false, obs.ball.pos);
        const dBall2 = dist(me.pos, obs.ball.pos);
        if (me.on_ground && dBall2 < 330 && obs.ball.pos[2] < 260) {
          const localBall = worldToLocal(me, obs.ball.pos);
          const pushSide = localBall[1] >= 0 ? 1 : -1;
          this.state = {
            kind: "dodge_shot",
            ticks: 1,
            pitch: 0.15,
            yaw: pushSide,
            label: "Shadow side-flip save!"
          };
          c2.jump = true;
        }
        return {
          controls: c2,
          intent: {
            role: "save",
            label: `Shadow save @ ${crossSample.t.toFixed(1)}s`,
            target_pos: cutTarget,
            aim_point: clearTarget,
            planned_path: buildArcPath(me.pos, cutTarget),
            predicted_ball: predPts
          }
        };
      }
      let blockPt = threat.pos;
      let blockT = threat.t;
      for (const s of pred) {
        if (s.t > threat.t + 0.15) break;
        const d = dist2D(me.pos, s.pos);
        const maxSpeed = me.boost > 15 ? 1950 : 1400;
        if (s.pos[2] < 290 && d / maxSpeed <= s.t + 0.12) {
          blockPt = s.pos;
          blockT = s.t;
          break;
        }
      }
      const clearDir = norm2D(sub(clearTarget, blockPt));
      const intercept = [
        clamp(blockPt[0] - clearDir[0] * 75, -ARENA.HALF_WIDTH + 180, ARENA.HALF_WIDTH - 180),
        clamp(blockPt[1] - clearDir[1] * 75, -ARENA.HALF_LENGTH + 80, ARENA.HALF_LENGTH - 80),
        blockPt[2]
      ];
      const c = driveGround(me, intercept, 2300, true, false, obs.ball.pos);
      const dBall = dist(me.pos, obs.ball.pos);
      const ang = steerAngleTo(me, obs.ball.pos);
      if (me.on_ground && dBall < 360 && Math.abs(ang) < 0.85 && blockT < 0.35) {
        if (obs.ball.pos[2] > 165) {
          c.jump = true;
          c.boost = true;
        } else {
          const local = worldToLocal(me, obs.ball.pos);
          const dir = norm2D([local[0], local[1], 0]);
          this.state = {
            kind: "dodge_shot",
            ticks: 1,
            pitch: -dir[0],
            yaw: dir[1],
            label: "Power save clear"
          };
          c.jump = true;
        }
      }
      return {
        controls: c,
        intent: {
          role: "save",
          label: blockPt[2] > 180 ? "Aerial save setup" : `Save clear @ ${blockT.toFixed(1)}s`,
          target_pos: intercept,
          aim_point: clearTarget,
          planned_path: buildArcPath(me.pos, intercept),
          predicted_ball: predPts
        }
      };
    }
    stepKickoff(obs, me, rank, teamSize, ySign, oppGoal, myGoal, predPts) {
      if (rank === 0 || teamSize === 1) {
        const d = dist2D(me.pos, obs.ball.pos);
        const speed = len2D(me.vel);
        const target2 = [0, -ySign * (d > 650 ? 120 : 45), 93];
        const ang = steerAngleTo(me, target2);
        if (this.cfg.speedflipKickoff && !obs.is_kickoff_pause && me.on_ground && d > 1480 && d < 2680 && speed > 780 && Math.abs(ang) < 0.14) {
          if (Math.abs(me.pos[0]) >= 850) {
            const side = me.pos[0] * ySign >= 0 ? -1 : 1;
            this.state = { kind: "speedflip", ticks: 0, side };
            return this.stepSpeedflip(me, predPts, this.state);
          } else {
            this.state = { kind: "dodge_shot", ticks: 1, pitch: -1, yaw: 0, label: "Straight speed kickoff" };
            const c3 = driveGround(me, target2, 2300, true);
            c3.jump = true;
            return {
              controls: c3,
              intent: {
                role: "kickoff",
                label: "1st \xB7 Supersonic kickoff",
                target_pos: target2,
                aim_point: oppGoal,
                planned_path: [me.pos, target2],
                predicted_ball: predPts
              }
            };
          }
        }
        if (!obs.is_kickoff_pause && me.on_ground && d < 245 && Math.abs(ang) < 0.28) {
          const localBall = worldToLocal(me, obs.ball.pos);
          const fd = norm2D([localBall[0], localBall[1], 0]);
          this.state = {
            kind: "dodge_shot",
            ticks: 1,
            pitch: -fd[0],
            yaw: fd[1],
            label: "Kickoff 50/50 flip"
          };
          const c3 = driveGround(me, target2, 2300, true);
          c3.jump = true;
          return {
            controls: c3,
            intent: {
              role: "kickoff",
              label: "Kickoff 50/50 flip",
              target_pos: target2,
              aim_point: oppGoal,
              planned_path: [me.pos, target2],
              predicted_ball: predPts
            }
          };
        }
        const c2 = driveGround(me, target2, 2300, !obs.is_kickoff_pause);
        return {
          controls: c2,
          intent: {
            role: "kickoff",
            label: "1st \xB7 Speedflip kickoff",
            target_pos: target2,
            aim_point: oppGoal,
            planned_path: [me.pos, target2],
            predicted_ball: predPts
          }
        };
      }
      if (rank === 1) {
        const cheat = [0, -ySign * 1650, 20];
        const c2 = driveGround(me, cheat, 1550, false, true, obs.ball.pos);
        return {
          controls: c2,
          intent: {
            role: "support",
            label: "2nd \xB7 Kickoff cheat",
            target_pos: cheat,
            aim_point: obs.ball.pos,
            planned_path: [me.pos, cheat],
            predicted_ball: predPts
          }
        };
      }
      const target = [0, -ySign * (ARENA.HALF_LENGTH - 320), 20];
      const c = driveGround(me, target, 1800, false, true, obs.ball.pos);
      return {
        controls: c,
        intent: {
          role: "defend",
          label: "3rd \xB7 Kickoff net anchor",
          target_pos: target,
          aim_point: myGoal,
          planned_path: [me.pos, target],
          predicted_ball: predPts
        }
      };
    }
    stepSupportOrSweeper(obs, me, rank, teamSize, firstMan, ySign, oppGoal, myGoal, pred, predPts) {
      const ball = obs.ball.pos;
      const ballInOppHalf = ball[1] * ySign > 600;
      if (rank === 1 && teamSize >= 3) {
        if (ballInOppHalf && ball[2] > 260 && Math.abs(ball[0]) < 1400 && dist2D(firstMan.pos, ball) > 650 && me.boost >= 40 && this.aerialCooldown === 0 && this.cfg.aerialAggression >= 0.8) {
          const redirect = solveAerialIntercept(me, pred, oppGoal, 240, 1250, false, false);
          if (redirect && redirect.flightTime < 1.35) {
            this.airRollSign = -this.airRollSign;
            this.state = {
              kind: "fast_aerial",
              ticks: 0,
              useDoubleJump: redirect.useDoubleJump,
              doubleJumped: false,
              airRollDir: this.cfg.airRollStyle > 0.35 ? this.airRollSign : 0,
              isSave: false,
              targetGoal: oppGoal,
              flipUsed: false
            };
            return this.stepFastAerial(obs, me, pred, predPts, this.state, ySign);
          }
        }
        if (this.cfg.demoAggression > 0.4 && ball[1] * ySign > 2200 && me.boost > 35) {
          const oppKeeper = obs.cars.filter((c3) => c3.team !== obs.my_team && !c3.is_demoed).find(
            (o) => o.pos[1] * ySign > ARENA.HALF_LENGTH - 1500 && Math.abs(o.pos[0]) < 1400 && dist2D(me.pos, o.pos) < 2200
          );
          if (oppKeeper) {
            const lead = [
              oppKeeper.pos[0] + oppKeeper.vel[0] * 0.25,
              oppKeeper.pos[1] + oppKeeper.vel[1] * 0.25,
              30
            ];
            const c3 = driveGround(me, lead, 2300, true);
            return {
              controls: c3,
              intent: {
                role: "demo",
                label: "2nd \xB7 Keeper demo hunt",
                target_pos: lead,
                aim_point: oppKeeper.pos,
                planned_path: [me.pos, lead],
                predicted_ball: predPts
              }
            };
          }
        }
        if (me.boost < 32 && ball[1] * ySign > -2600) {
          const bigPad = obs.pads.filter((p) => p.is_big && p.is_active).sort((a, b) => dist2D(me.pos, a.pos) - dist2D(me.pos, b.pos))[0];
          if (bigPad && dist2D(me.pos, bigPad.pos) < 2100) {
            const c3 = driveGround(me, bigPad.pos, 2200, false);
            return {
              controls: c3,
              intent: {
                role: "boost",
                label: "2nd \xB7 100-boost refill",
                target_pos: bigPad.pos,
                aim_point: ball,
                planned_path: [me.pos, bigPad.pos],
                predicted_ball: predPts
              }
            };
          }
        }
        const passX = clamp(-Math.sign(ball[0] || 1) * Math.max(950, Math.abs(ball[0]) * 0.55), -2100, 2100);
        const passY = ySign * clamp(ball[1] * ySign - 980, -ARENA.HALF_LENGTH + 1350, ARENA.HALF_LENGTH - 850);
        let supportPt = [passX, passY, 20];
        const pad2 = findEnRouteBoostPad(me, supportPt, obs.pads, 520);
        if (pad2) supportPt = pad2.pos;
        const safeOpenField = Math.abs(me.pos[0]) < ARENA.HALF_WIDTH - 480 && Math.abs(me.pos[1]) < ARENA.HALF_LENGTH - 580;
        if (me.on_ground && safeOpenField && len2D(me.vel) < 420 && Math.abs(steerAngleTo(me, supportPt)) > 2.55 && dist2D(me.pos, supportPt) > 1650) {
          this.state = { kind: "halfflip", ticks: 0, rollDir: 1 };
          return this.stepHalfFlip(me, predPts, this.state);
        }
        const c2 = driveGround(me, supportPt, 2150, me.boost > 45 && dist2D(me.pos, supportPt) > 1100, !pad2, ball);
        return {
          controls: c2,
          intent: {
            role: "support",
            label: pad2 ? "2nd \xB7 Pad + pass lane" : "2nd \xB7 Infield pass slot",
            target_pos: supportPt,
            aim_point: oppGoal,
            planned_path: buildArcPath(me.pos, supportPt),
            predicted_ball: predPts
          }
        };
      }
      if (ball[1] * ySign < -3500 && Math.abs(ball[0]) < 1750 && dist2D(firstMan.pos, ball) > 900 && dist2D(me.pos, ball) < 1850) {
        const clearGoal = [Math.sign(ball[0] || 1) * 2800, ySign * 2600, 240];
        const cDir = norm2D(sub(clearGoal, ball));
        const hitPt = clampField([ball[0] - cDir[0] * 75, ball[1] - cDir[1] * 75, ball[2]]);
        const c2 = driveGround(me, hitPt, 2300, true);
        if (me.on_ground && dist(me.pos, ball) < 310 && ball[2] < 220) {
          const lb = worldToLocal(me, ball);
          const fd = norm2D([lb[0], lb[1], 0]);
          this.state = { kind: "dodge_shot", ticks: 1, pitch: -fd[0], yaw: fd[1], label: "3rd \xB7 Box clear flip!" };
          c2.jump = true;
        }
        return {
          controls: c2,
          intent: {
            role: "save",
            label: "3rd \xB7 Emergency box clear!",
            target_pos: hitPt,
            aim_point: clearGoal,
            planned_path: [me.pos, hitPt],
            predicted_ball: predPts
          }
        };
      }
      const backpostX = clamp(-Math.sign(ball[0] || 1) * 480, -640, 640);
      const ownGoalY = -ySign * (ARENA.HALF_LENGTH - 220);
      const sweepY = clamp(
        ownGoalY + (ball[1] - ownGoalY) * 0.3,
        -ARENA.HALF_LENGTH + 340,
        ARENA.HALF_LENGTH - 340
      );
      let anchor = [
        ball[1] * ySign < -100 ? backpostX : clamp(backpostX * 0.55 + ball[0] * 0.25, -900, 900),
        sweepY,
        20
      ];
      const pad = ball[1] * ySign > -400 ? findEnRouteBoostPad(me, anchor, obs.pads, me.boost < 35 ? 650 : 380) : null;
      if (pad) anchor = pad.pos;
      const safeOpenField3 = Math.abs(me.pos[0]) < ARENA.HALF_WIDTH - 480 && Math.abs(me.pos[1]) < ARENA.HALF_LENGTH - 580;
      if (me.on_ground && safeOpenField3 && len2D(me.vel) < 420 && Math.abs(steerAngleTo(me, anchor)) > 2.55 && dist2D(me.pos, anchor) > 1650) {
        this.state = { kind: "halfflip", ticks: 0, rollDir: -1 };
        return this.stepHalfFlip(me, predPts, this.state);
      }
      const dAnchor = dist2D(me.pos, anchor);
      const angAnchor = steerAngleTo(me, anchor);
      if (me.on_ground && dAnchor > 1800 && Math.abs(angAnchor) < 0.16 && len2D(me.vel) > 1050 && len2D(me.vel) < 1900 && me.boost < 40) {
        this.state = { kind: "dodge_shot", ticks: 1, pitch: -1, yaw: 0, label: "3rd \xB7 Free-boost flip" };
        const c2 = driveGround(me, anchor, 2300, false);
        c2.jump = true;
        return {
          controls: c2,
          intent: {
            role: "defend",
            label: "3rd \xB7 Backpost flip rotate",
            target_pos: anchor,
            aim_point: myGoal,
            planned_path: [me.pos, anchor],
            predicted_ball: predPts
          }
        };
      }
      const c = driveGround(
        me,
        anchor,
        2100,
        me.boost > 52 && dAnchor > 1250,
        !pad,
        ball
      );
      return {
        controls: c,
        intent: {
          role: "defend",
          label: pad ? "3rd \xB7 Backpost + pad" : "3rd \xB7 Backpost anchor",
          target_pos: anchor,
          aim_point: myGoal,
          planned_path: buildArcPath(me.pos, anchor),
          predicted_ball: predPts
        }
      };
    }
    stepFirstManOffense(obs, me, pred, predPts, oppGoal, myGoal, ySign, teamSize) {
      const ball = obs.ball.pos;
      const ballVel = obs.ball.vel;
      const dBall2D = dist2D(me.pos, ball);
      const mySpeed = len2D(me.vel);
      const wrongSide = (me.pos[1] - ball[1]) * ySign > 290;
      const apexZ = ball[2] + (ballVel[2] > 0 ? ballVel[2] * ballVel[2] / 1300 : 0);
      const highBallSoon = apexZ >= 530 || ball[2] > Math.max(this.cfg.aerialMinZ, 360) && dBall2D < 1300 || ball[2] > this.cfg.aerialMinZ && ballVel[2] > 280 && dBall2D < 1500 || pred.slice(0, 30).some((s) => s.pos[2] > 530);
      const goalLineDot = dot(norm2D(sub(ball, me.pos)), norm2D(sub(oppGoal, ball)));
      const goodAerialAngle = teamSize === 1 || goalLineDot > 0.22 || Math.abs(ball[1]) > 2400;
      if (highBallSoon && goodAerialAngle && !wrongSide && me.boost >= (teamSize === 1 ? 28 : 36) && this.aerialCooldown === 0 && me.on_ground) {
        const plan = solveAerialIntercept(
          me,
          pred,
          oppGoal,
          this.cfg.aerialMinZ,
          this.cfg.aerialMaxZ,
          false,
          false
        );
        if (plan) {
          const worthFlying = plan.interceptPos[2] >= 285 || plan.isBackboard && plan.interceptPos[2] >= 230 || teamSize === 1 && plan.interceptPos[2] >= 260;
          if (worthFlying) {
            this.airRollSign = -this.airRollSign;
            this.state = {
              kind: "fast_aerial",
              ticks: 0,
              useDoubleJump: plan.useDoubleJump,
              doubleJumped: false,
              airRollDir: this.cfg.airRollStyle > 0.3 ? this.airRollSign : 0,
              isSave: false,
              targetGoal: oppGoal,
              flipUsed: false
            };
            return this.stepFastAerial(obs, me, pred, predPts, this.state, ySign);
          }
        }
      }
      if (this.cfg.dribblePreference > 0.35 && this.flickCooldown === 0 && !wrongSide && ball[2] >= 85 && ball[2] <= 205 && Math.abs(ballVel[2]) < 260 && dBall2D < 260 && ball[1] * ySign > -1400) {
        const nearestOpp = obs.cars.filter((c2) => c2.team !== obs.my_team && !c2.is_demoed).sort((a, b) => dist2D(a.pos, ball) - dist2D(b.pos, ball))[0];
        const oppDist = nearestOpp ? dist2D(nearestOpp.pos, ball) : 9999;
        const toGoalAng = Math.abs(steerAngleTo(me, oppGoal));
        if (dBall2D < 175 && ball[2] > 98 && toGoalAng < 0.62 && (oppDist < 1050 || ball[1] * ySign > 2e3)) {
          const flickSide = nearestOpp && worldToLocal(me, nearestOpp.pos)[1] > 0 ? -0.65 : 0.65;
          this.state = {
            kind: "flick",
            ticks: 0,
            pitch: -0.92,
            yaw: flickSide,
            label: "45\xB0 Diagonal Flick"
          };
          this.flickCooldown = 28;
          return this.stepFlick(me, predPts, this.state);
        }
        if (dBall2D < 210 && oppDist > 1350) {
          const goalDir = norm2D(sub(oppGoal, ball));
          const carryPt = [ball[0] - goalDir[0] * 35, ball[1] - goalDir[1] * 35, 20];
          const targetSpd = clamp(len2D(ballVel) + 180, 650, 1550);
          const c2 = driveGround(me, carryPt, targetSpd, false);
          return {
            controls: c2,
            intent: {
              role: "dribble",
              label: "1st \xB7 Dribble setup",
              target_pos: carryPt,
              aim_point: oppGoal,
              planned_path: [me.pos, carryPt, oppGoal],
              predicted_ball: predPts
            }
          };
        }
      }
      let hitSample = pred[Math.min(10, pred.length - 1)];
      let fallbackReachable = null;
      const estSpeed = clamp(Math.max(mySpeed, 1e3) + (me.boost > 18 ? 760 : 360), 1100, 2100);
      for (const s of pred) {
        if (s.t > 3.5) break;
        if (s.pos[2] > 235) continue;
        const d = dist2D(me.pos, s.pos);
        if (d / estSpeed <= s.t + 0.08) {
          if (!fallbackReachable) fallbackReachable = s;
          const badCorner = Math.abs(s.pos[0]) > 1750 && s.pos[1] * ySign > 3e3 || Math.abs(s.pos[0]) > 920 && s.pos[1] * ySign > 4400;
          if (!badCorner) {
            hitSample = s;
            fallbackReachable = s;
            break;
          }
        }
      }
      if (fallbackReachable && hitSample === pred[Math.min(10, pred.length - 1)]) {
        hitSample = fallbackReachable;
      }
      const hitPos = hitSample.pos;
      const inOwnCorner = hitPos[1] * ySign < -2500;
      const strikeGoal = inOwnCorner ? [Math.sign(hitPos[0] || 1) * 2400, ySign * 2800, 220] : oppGoal;
      const toGoal = norm2D(sub(strikeGoal, hitPos));
      const safeOpenField1 = Math.abs(me.pos[0]) < ARENA.HALF_WIDTH - 480 && Math.abs(me.pos[1]) < ARENA.HALF_LENGTH - 580;
      if (wrongSide) {
        const sideSign = me.pos[0] >= ball[0] ? 1 : -1;
        const pivot = clampField([
          ball[0] + sideSign * 480,
          ball[1] - ySign * 540,
          20
        ]);
        if (me.on_ground && safeOpenField1 && len2D(me.vel) < 420 && Math.abs(steerAngleTo(me, pivot)) > 2.55 && dist2D(me.pos, pivot) > 1450) {
          this.state = { kind: "halfflip", ticks: 0, rollDir: sideSign };
          return this.stepHalfFlip(me, predPts, this.state);
        }
        const c2 = driveGround(me, pivot, 2250, me.boost > 20);
        return {
          controls: c2,
          intent: {
            role: "rotate",
            label: "1st \xB7 Shadow wrap-around",
            target_pos: pivot,
            aim_point: strikeGoal,
            planned_path: buildArcPath(me.pos, hitPos, pivot),
            predicted_ball: predPts
          }
        };
      }
      const carToBall = norm2D(sub(hitPos, me.pos));
      const alignDot = dot(carToBall, toGoal);
      const dHit = dist2D(me.pos, hitPos);
      const nearWall = Math.abs(hitPos[0]) > ARENA.HALF_WIDTH - 650 || Math.abs(hitPos[1]) > ARENA.HALF_LENGTH - 750;
      const maxOffset = nearWall ? 120 : Math.min(420, dHit * 0.52);
      const offsetDist = dHit < 270 ? 48 : clamp((1 - alignDot) * 340 + 85, 65, Math.max(65, maxOffset));
      const approach = clampField([
        hitPos[0] - toGoal[0] * offsetDist,
        hitPos[1] - toGoal[1] * offsetDist,
        hitPos[2]
      ]);
      const nearestOppToBall = obs.cars.filter((c2) => c2.team !== obs.my_team && !c2.is_demoed).reduce((best, c2) => Math.min(best, dist2D(c2.pos, ball)), 9999);
      const ballRollingIntoCorner = nearestOppToBall > 2200 && hitSample.t > 0.75 && Math.abs(ball[0]) > 1650 && ball[1] * ySign > 2600 && ball[1] * ySign < 4900 && ballVel[1] * ySign > 350;
      const aimPt = ballRollingIntoCorner ? [clamp(ball[0] * 0.2, -700, 700), ySign * 3150, 20] : highBallSoon && hitPos[2] > 260 ? [hitPos[0], hitPos[1], 20] : approach;
      const distToAim = dist2D(me.pos, aimPt);
      const needPace = nearestOppToBall > 2200 && hitSample.t > 0.45 && distToAim / hitSample.t < 1550;
      const desiredSpd = needPace ? clamp(distToAim / hitSample.t + 120, 480, 2200) : 2300;
      if (me.on_ground && safeOpenField1 && len2D(me.vel) < 420 && Math.abs(steerAngleTo(me, aimPt)) > 2.55 && dist2D(me.pos, aimPt) > 1650) {
        this.state = { kind: "halfflip", ticks: 0, rollDir: 1 };
        return this.stepHalfFlip(me, predPts, this.state);
      }
      let driveTarget = aimPt;
      if (dHit > 1500 && me.boost < 55) {
        const pad = findEnRouteBoostPad(me, aimPt, obs.pads, 320);
        if (pad) driveTarget = pad.pos;
      }
      const ang = steerAngleTo(me, driveTarget);
      if (me.on_ground && dHit > 1950 && Math.abs(ang) < 0.14 && mySpeed > 1100 && mySpeed < 1950 && me.boost < 28) {
        this.state = {
          kind: "dodge_shot",
          ticks: 1,
          pitch: -1,
          yaw: 0,
          label: "Wave-flip advance"
        };
        const c2 = driveGround(me, driveTarget, 2300, false);
        c2.jump = true;
        return {
          controls: c2,
          intent: {
            role: "attack",
            label: "1st \xB7 Speed advance flip",
            target_pos: driveTarget,
            aim_point: strikeGoal,
            planned_path: [me.pos, driveTarget],
            predicted_ball: predPts
          }
        };
      }
      const ballClose = dist(me.pos, ball) < 268;
      const shotAligned = alignDot > 0.35 && Math.abs(steerAngleTo(me, hitPos)) < 0.48;
      if (me.on_ground && ballClose && shotAligned && ball[2] < 210 && mySpeed > 600 && hitSample.t < 0.25) {
        const localBall = worldToLocal(me, ball);
        const localGoal = worldToLocal(me, strikeGoal);
        const flipVec = norm2D([localBall[0] * 0.72 + localGoal[0] * 0.28, localBall[1] * 0.78 + localGoal[1] * 0.22, 0]);
        this.state = {
          kind: "dodge_shot",
          ticks: 1,
          pitch: clamp(-flipVec[0], -1, 1),
          yaw: clamp(flipVec[1], -1, 1),
          label: inOwnCorner ? "Booming clear flip" : "Boomer power-shot"
        };
        const c2 = driveGround(me, hitPos, 2300, true);
        c2.jump = true;
        return {
          controls: c2,
          intent: {
            role: inOwnCorner ? "clear" : "shot",
            label: inOwnCorner ? "1st \xB7 Booming clear" : "1st \xB7 Power-shot flip",
            target_pos: hitPos,
            aim_point: strikeGoal,
            planned_path: [me.pos, hitPos, strikeGoal],
            predicted_ball: predPts
          }
        };
      }
      const allowBoostApproach = !needPace && (dHit < 2200 || me.boost > 35 || teamSize === 1);
      const c = driveGround(me, driveTarget, desiredSpd, allowBoostApproach);
      if (me.on_ground && ballClose && ball[2] > 140 && ball[2] < 245 && Math.abs(ang) < 0.35) {
        c.jump = true;
        c.boost = true;
      }
      return {
        controls: c,
        intent: {
          role: alignDot > 0.72 ? "shot" : "attack",
          label: hitSample.bounced && Math.abs(hitPos[1]) > 3500 ? "1st \xB7 Backboard read" : `1st \xB7 Strike @ ${hitSample.t.toFixed(1)}s`,
          target_pos: driveTarget,
          aim_point: oppGoal,
          planned_path: buildArcPath(me.pos, hitPos, dHit > 500 ? approach : void 0),
          predicted_ball: predPts
        }
      };
    }
    stepActiveManeuver(obs, me, pred, predPts, oppGoal, myGoal, ySign) {
      if (this.state.kind === "none") return null;
      switch (this.state.kind) {
        case "speedflip":
          return this.stepSpeedflip(me, predPts, this.state);
        case "halfflip":
          return this.stepHalfFlip(me, predPts, this.state);
        case "fast_aerial":
          return this.stepFastAerial(obs, me, pred, predPts, this.state, ySign);
        case "dodge_shot":
          return this.stepDodgeShot(me, predPts, this.state, oppGoal);
        case "flick":
          return this.stepFlick(me, predPts, this.state);
        case "wavedash":
          return this.stepWavedash(me, predPts, this.state);
      }
      return null;
    }
    /**
     * True Pro Diagonal Speedflip (30 Hz ticks):
     * - Ticks 0..1: slight counter-turn (~15°) + full boost
     * - Tick 2: jump + boost
     * - Tick 3: release jump (1 tick)
     * - Tick 4: diagonal front-flip (`pitch = -1, yaw = side * 0.65`) + jump + boost
     * - Ticks 5..18: IMMEDIATE FLIP CANCEL (`pitch = +1`!) + air-roll stabilization + continuous boost!
     * - Ticks 19..24: level wheels + land supersonic!
     */
    stepSpeedflip(me, predPts, st) {
      const t = st.ticks++;
      const c = neutralControls();
      c.throttle = 1;
      c.boost = true;
      if (t <= 1) {
        c.steer = -st.side * 0.55;
      } else if (t === 2) {
        c.steer = -st.side * 0.2;
        c.jump = true;
      } else if (t === 3) {
        c.jump = false;
        c.pitch = -0.25;
      } else if (t === 4) {
        c.jump = true;
        c.pitch = -1;
        c.yaw = st.side * 0.34;
      } else if (t <= 13) {
        const horizFwd = norm2D(len2D(me.vel) > 200 ? me.vel : me.forward);
        const a = alignCar3D(me, horizFwd, [0, 0, 1], 0);
        c.pitch = 1;
        c.roll = a.roll;
        c.yaw = a.yaw * 0.35;
      } else if (t <= 22 && !me.on_ground) {
        const horizFwd = norm2D(len2D(me.vel) > 200 ? me.vel : me.forward);
        const a = alignCar3D(me, horizFwd, [0, 0, 1], 0);
        c.pitch = a.pitch;
        c.yaw = a.yaw;
        c.roll = a.roll;
        c.handbrake = true;
      } else {
        this.state = { kind: "none" };
        c.handbrake = !me.on_ground;
      }
      if (t > 8 && me.on_ground) {
        this.state = { kind: "none" };
      }
      return {
        controls: c,
        intent: {
          role: "kickoff",
          label: "Speedflip cancel!",
          planned_path: [me.pos, add(me.pos, scale(me.forward, 650))],
          predicted_ball: predPts
        }
      };
    }
    /**
     * True Pro Half-Flip (180° instant turn-around):
     * - Ticks 0..2: reverse + jump
     * - Tick 3: release jump
     * - Tick 4: back-flip (`pitch = +1`)
     * - Ticks 5..14: FLIP CANCEL (`pitch = -1`) -> car flips upside-down flat
     * - Ticks 12..24: 180° Air-Roll onto wheels + boost!
     */
    stepHalfFlip(me, predPts, st) {
      const t = st.ticks++;
      const c = neutralControls();
      if (t <= 1) {
        c.throttle = -1;
      } else if (t === 2) {
        c.throttle = -1;
        c.jump = true;
      } else if (t === 3) {
        c.throttle = -1;
        c.jump = false;
      } else if (t === 4) {
        c.jump = true;
        c.pitch = 1;
      } else if (t <= 11) {
        c.pitch = -1;
        c.throttle = 1;
      } else if (t <= 25 && !me.on_ground) {
        const horizFwd = norm2D(len2D(me.vel) > 200 ? me.vel : me.forward);
        const a = alignCar3D(me, horizFwd, [0, 0, 1], 0);
        c.pitch = t <= 14 ? -0.35 : a.pitch;
        c.yaw = a.yaw;
        c.roll = a.roll;
        c.boost = me.up[2] > 0.45;
        c.throttle = 1;
      } else {
        this.state = { kind: "none" };
      }
      if (t > 10 && me.on_ground) {
        this.state = { kind: "none" };
      }
      return {
        controls: c,
        intent: {
          role: "recover",
          label: "Half-flip 180\xB0",
          planned_path: [me.pos, add(me.pos, scale(me.vel, 0.5))],
          predicted_ball: predPts
        }
      };
    }
    /**
     * Pro Double-Jump Fast Aerial + Directional Air-Roll (DAR) + Late Redirect Flip!
     *
     * Sequence at 30 Hz (dt = 33.3 ms):
     * - Ticks 0..4 (0..167 ms): hold jump + pitch UP (+1) + boost!
     * - Tick 5: release jump (pitch = 0, yaw = 0, roll = 0!) so double-jump isn't a backflip!
     * - Tick 6 (if useDoubleJump): press jump with pitch=yaw=roll=0 -> instant +292 uu/s upward impulse!
     * - Ticks 7+: closed-loop 3D ballistic intercept (`a_req = 2*(p_hit - p_ballistic) / t^2`)
     *             with continuous Directional Air-Roll (DAR) when far, snapping upright & firing
     *             a precision dodge redirect if close with flip remaining!
     */
    stepFastAerial(obs, me, pred, predPts, st, ySign) {
      const t = st.ticks++;
      const c = neutralControls();
      c.throttle = 1;
      if (t > 10 && me.on_ground || t > 95 || t > 16 && me.boost <= 1 && dist(me.pos, obs.ball.pos) > 750 && me.vel[2] < -150) {
        this.state = { kind: "none" };
        this.aerialCooldown = 14;
        return this.stepAirRecoveryAndWavedash(me, obs, predPts, st.targetGoal);
      }
      const livePlan = solveAerialIntercept(
        me,
        pred,
        st.targetGoal,
        st.isSave ? 105 : 155,
        ARENA.HEIGHT - 90,
        st.isSave,
        t >= 7
      );
      const fallbackSample = pred[Math.min(12, pred.length - 1)];
      const hitPos = livePlan ? livePlan.interceptPos : fallbackSample.pos;
      const tRem = clamp(livePlan ? livePlan.flightTime : fallbackSample.t, 0.12, 2.4);
      if (t <= 4) {
        c.jump = true;
        c.pitch = 1;
        c.boost = true;
        const a = alignCar3D(me, sub(hitPos, me.pos), [0, 0, 1], 0);
        c.yaw = a.yaw * 0.7;
        return {
          controls: c,
          intent: {
            role: st.isSave ? "save" : "aerial",
            label: st.isSave ? "Fast aerial save!" : "Fast aerial launch",
            target_pos: hitPos,
            aim_point: st.targetGoal,
            planned_path: [me.pos, hitPos],
            predicted_ball: predPts
          }
        };
      }
      if (st.useDoubleJump && t === 5) {
        c.jump = false;
        c.pitch = 0;
        c.yaw = 0;
        c.roll = 0;
        c.boost = true;
        return {
          controls: c,
          intent: {
            role: st.isSave ? "save" : "aerial",
            label: "Double-jump boost",
            target_pos: hitPos,
            aim_point: st.targetGoal,
            planned_path: [me.pos, hitPos],
            predicted_ball: predPts
          }
        };
      }
      if (st.useDoubleJump && t === 6 && !st.doubleJumped) {
        st.doubleJumped = true;
        c.jump = true;
        c.pitch = 0;
        c.yaw = 0;
        c.roll = 0;
        c.boost = true;
        return {
          controls: c,
          intent: {
            role: st.isSave ? "save" : "aerial",
            label: "Double-jump boost",
            target_pos: hitPos,
            aim_point: st.targetGoal,
            planned_path: [me.pos, hitPos],
            predicted_ball: predPts
          }
        };
      }
      const dBall = dist(me.pos, obs.ball.pos);
      if (!st.doubleJumped && !st.flipUsed && me.has_flip && dBall < 225) {
        st.flipUsed = true;
        const localBall = worldToLocal(me, obs.ball.pos);
        const fd = norm2D([localBall[0], localBall[1], 0]);
        c.jump = true;
        c.pitch = clamp(-fd[0], -1, 1);
        c.yaw = clamp(fd[1], -1, 1);
        c.boost = true;
        return {
          controls: c,
          intent: {
            role: "aerial",
            label: "Air redirect flip!",
            target_pos: obs.ball.pos,
            aim_point: st.targetGoal,
            planned_path: [me.pos, obs.ball.pos, st.targetGoal],
            predicted_ball: predPts
          }
        };
      }
      const ballistic = carBallisticPos(me, tRem);
      const deltaP = sub(hitPos, ballistic);
      const aReq = scale(deltaP, 2 / (tRem * tRem));
      const aMag = len(aReq);
      const aimVec = dBall < 260 ? norm(add(scale(norm(sub(obs.ball.pos, me.pos)), 0.72), scale(norm(sub(st.targetGoal, obs.ball.pos)), 0.28))) : aMag > 90 ? norm(aReq) : norm(sub(hitPos, me.pos));
      const doAirRoll = st.airRollDir !== 0 && t >= 8 && dBall > 320 && me.pos[2] > 230 && aMag > 160;
      const rollCmd = doAirRoll ? st.airRollDir * 0.92 : 0;
      const targetUp = !st.isSave && hitPos[2] > 520 && dBall < 360 ? [0, 0, -1] : [0, 0, 1];
      const orient = alignCar3D(me, aimVec, targetUp, rollCmd);
      c.pitch = orient.pitch;
      c.yaw = orient.yaw;
      c.roll = orient.roll;
      const aligned = orient.noseErrRad < (dBall < 340 ? 0.55 : 0.42);
      const needThrust = aMag > 130 || hitPos[2] > me.pos[2] + 90 && me.vel[2] < 200;
      c.boost = aligned && needThrust && me.boost > 0;
      if (t > 12 && dBall < 155 && dot(sub(obs.ball.pos, me.pos), me.vel) < 0) {
        this.state = { kind: "none" };
        this.aerialCooldown = 10;
      }
      const label = st.isSave ? "Fast aerial save!" : livePlan?.isBackboard ? "Air-roll backboard read" : doAirRoll ? "Air-roll aerial!" : "Fast aerial strike";
      return {
        controls: c,
        intent: {
          role: st.isSave ? "save" : "aerial",
          label,
          target_pos: hitPos,
          aim_point: st.targetGoal,
          planned_path: [me.pos, hitPos, st.targetGoal],
          predicted_ball: predPts
        }
      };
    }
    /**
     * Crisp power-shot dodge (jump -> 1-tick release -> directional flip -> recovery).
     */
    stepDodgeShot(me, predPts, st, oppGoal) {
      const t = st.ticks++;
      const c = neutralControls();
      c.throttle = 1;
      if (t === 0) {
        c.jump = true;
        c.boost = true;
      } else if (t === 1) {
        c.jump = false;
      } else if (t === 2) {
        c.jump = true;
        c.pitch = st.pitch;
        c.yaw = st.yaw;
      } else if (t <= 12 && !me.on_ground) {
        c.throttle = 1;
        if (t >= 8) {
          const horizFwd = norm2D(me.vel);
          const a = alignCar3D(me, horizFwd, [0, 0, 1], 0);
          c.pitch = a.pitch;
          c.yaw = a.yaw;
          c.roll = a.roll;
        }
      } else {
        this.state = { kind: "none" };
      }
      return {
        controls: c,
        intent: {
          role: "shot",
          label: st.label,
          aim_point: oppGoal,
          planned_path: [me.pos, add(me.pos, scale(me.forward, 420))],
          predicted_ball: predPts
        }
      };
    }
    /**
     * Pro 45° Diagonal / Front Flick:
     * - Ticks 0..1: short hop under ball while tilting slightly
     * - Tick 2: release jump
     * - Tick 3: crisp diagonal flip scooping the ball skyward toward top shelf!
     */
    stepFlick(me, predPts, st) {
      const t = st.ticks++;
      const c = neutralControls();
      c.throttle = 1;
      if (t === 0) {
        c.jump = true;
        c.yaw = -st.yaw * 0.45;
        c.boost = true;
      } else if (t === 1) {
        c.jump = false;
        c.yaw = -st.yaw * 0.45;
      } else if (t === 2) {
        c.jump = true;
        c.pitch = st.pitch;
        c.yaw = st.yaw;
        c.boost = true;
      } else if (t <= 14 && !me.on_ground) {
        if (t >= 9) {
          const a = alignCar3D(me, norm2D(me.vel), [0, 0, 1], 0);
          c.pitch = a.pitch;
          c.yaw = a.yaw;
          c.roll = a.roll;
        }
      } else {
        this.state = { kind: "none" };
      }
      return {
        controls: c,
        intent: {
          role: "shot",
          label: st.label,
          planned_path: [me.pos, add(me.pos, scale(me.forward, 500))],
          predicted_ball: predPts
        }
      };
    }
    /**
     * Pro Wavedash Recovery:
     * - Pitch nose slightly up while falling near ground -> front-flip the instant back wheels graze floor!
     */
    stepWavedash(me, predPts, st) {
      const t = st.ticks++;
      const c = neutralControls();
      c.throttle = 1;
      if (me.on_ground || t > 14 || !me.has_flip) {
        this.state = { kind: "none" };
        c.handbrake = true;
        return {
          controls: c,
          intent: { role: "recover", label: "Wavedash boost!", predicted_ball: predPts }
        };
      }
      if (me.pos[2] < 54 && me.vel[2] < -40) {
        c.jump = true;
        c.pitch = st.pitch;
        c.yaw = st.yaw;
        c.handbrake = true;
        this.state = { kind: "none" };
      } else {
        const hDir = norm2D(me.vel);
        const tilted = norm([hDir[0], hDir[1], 0.24]);
        const a = alignCar3D(me, tilted, [0, 0, 1], 0);
        c.pitch = a.pitch;
        c.yaw = a.yaw;
        c.roll = a.roll;
      }
      return {
        controls: c,
        intent: {
          role: "recover",
          label: "Wavedash landing",
          planned_path: [me.pos, add(me.pos, scale(me.vel, 0.35))],
          predicted_ball: predPts
        }
      };
    }
    /**
     * Smooth Pro Air Recovery: always land on all 4 wheels pointing along velocity vector,
     * and trigger a Wavedash whenever falling with flip available!
     */
    stepAirRecoveryAndWavedash(me, obs, predPts, oppGoal) {
      const c = neutralControls();
      c.throttle = 1;
      if (me.has_flip && me.pos[2] > 48 && me.pos[2] < 175 && me.vel[2] < -140 && len2D(me.vel) > 520 && me.up[2] > 0.65) {
        this.state = { kind: "wavedash", ticks: 0, pitch: -1, yaw: 0 };
        return this.stepWavedash(me, predPts, this.state);
      }
      const landFwd = len2D(me.vel) > 220 ? norm2D(me.vel) : norm2D(sub(obs.ball.pos, me.pos));
      const a = alignCar3D(me, landFwd, [0, 0, 1], 0);
      c.pitch = a.pitch;
      c.yaw = a.yaw;
      c.roll = a.roll;
      c.handbrake = me.pos[2] < 90;
      return {
        controls: c,
        intent: {
          role: "recover",
          label: "4-wheel air recovery",
          aim_point: oppGoal,
          planned_path: [me.pos, [me.pos[0] + me.vel[0] * 0.4, me.pos[1] + me.vel[1] * 0.4, 20]],
          predicted_ball: predPts
        }
      };
    }
  };

  // ../../bots/pro-air-striker/bot.ts
  var ProAirStrikerBot = class {
    constructor() {
      __publicField(this, "name", "pro-air-striker");
      __publicField(this, "core", new ProRocketBot("pro-air-striker", {
        airRollStyle: 1,
        aerialAggression: 1.3,
        dribblePreference: 0.2,
        demoAggression: 0.25,
        speedflipKickoff: true,
        aerialMinZ: 240,
        aerialMaxZ: 1700
      }));
      __publicField(this, "spinSign", 1);
    }
    reset() {
      this.core.reset();
      this.spinSign = 1;
    }
    step(obs) {
      const me = obs.cars.find((c) => c.id === obs.my_car_id);
      if (me && !me.is_demoed && !me.on_ground && me.pos[2] > 280 && me.boost > 22) {
        const ySign = obs.my_team === "blue" ? 1 : -1;
        const ball = obs.ball.pos;
        const oppGoal = chooseOpenGoalCorner(obs, ySign);
        const dBall = dist(me.pos, ball);
        const inAttackZone = ball[1] * ySign > 900 && ball[2] > 320;
        const towardBall = dot(me.vel, norm(sub(ball, me.pos))) > 150;
        if (inAttackZone && dBall < 920 && dBall > 140 && towardBall) {
          const pred = predictBallDetailed(ball, obs.ball.vel, 1.4, 1 / 30);
          const leadIdx = Math.min(pred.length - 1, Math.max(3, Math.floor(dBall / 1350 * 30)));
          const futureBall = pred[leadIdx].pos;
          const lowGoal = [oppGoal[0], oppGoal[1], 140];
          const toGoal = norm(sub(lowGoal, futureBall));
          const tapTarget = [
            futureBall[0] - toGoal[0] * 52,
            futureBall[1] - toGoal[1] * 52,
            Math.min(ARENA.HEIGHT - 90, futureBall[2] - toGoal[2] * 60)
          ];
          const tRem = Math.max(0.14, pred[leadIdx].t);
          const ballistic = [
            me.pos[0] + me.vel[0] * tRem,
            me.pos[1] + me.vel[1] * tRem,
            me.pos[2] + me.vel[2] * tRem + 0.5 * ARENA.GRAVITY_Z * tRem * tRem
          ];
          const aReq = scale(sub(tapTarget, ballistic), 2 / (tRem * tRem));
          const aimDir = len(aReq) > 100 ? norm(aReq) : norm(sub(tapTarget, me.pos));
          const rollRate = dBall > 260 ? this.spinSign * 0.95 : 0;
          const targetUp = futureBall[2] > 500 && dBall < 340 ? [0, 0, -1] : [0, 0, 1];
          const orient = alignCar3D(me, aimDir, targetUp, rollRate);
          const c = neutralControls();
          c.throttle = 1;
          c.pitch = orient.pitch;
          c.yaw = orient.yaw;
          c.roll = orient.roll;
          c.boost = orient.noseErrRad < 0.45 && me.boost > 0;
          return {
            controls: c,
            intent: {
              role: "aerial",
              label: dBall < 320 ? "Air-roll double-tap!" : "Air-dribble follow-up",
              target_pos: tapTarget,
              aim_point: oppGoal,
              planned_path: [me.pos, tapTarget, oppGoal],
              predicted_ball: pred.filter((_, i) => i % 3 === 0).map((s) => s.pos)
            }
          };
        }
      }
      return this.core.step(obs);
    }
  };
  var bot = new ProAirStrikerBot();
  return __toCommonJS(bot_exports);
})();
