var RocketBotModule = (function () {
  "use strict";

  var GRAVITY = -650.0;
  var BALL_R = 92.75;
  var ARENA_X = 4096.0;
  var ARENA_Y = 5120.0;
  var ARENA_Z = 2048.0;
  var CORNER_SUM = 8064.0;
  var GOAL_HALF_W = 893.0;
  var GOAL_H = 642.775;
  var DT = 1.0 / 30.0;

  function clamp(v, lo, hi) {
    if (!(v === v)) return 0;
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function dot3(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }

  function len3(v) {
    return Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  }

  function len2(x, y) {
    return Math.sqrt(x * x + y * y);
  }

  function dist3(a, b) {
    var dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function dist2(a, b) {
    var dx = a[0] - b[0], dy = a[1] - b[1];
    return Math.sqrt(dx * dx + dy * dy);
  }

  // Deterministic 30 Hz 3D ball trajectory predictor (pure function of obs.ball)
  function predictBall(ball, horizonSecs, stepDt) {
    var steps = Math.round(horizonSecs / stepDt);
    var px = ball.pos[0], py = ball.pos[1], pz = ball.pos[2];
    var vx = ball.vel[0], vy = ball.vel[1], vz = ball.vel[2];
    var drag = 1.0 - 0.03 * stepDt;
    var rest = 0.6;
    var out = new Array(steps + 1);
    out[0] = { t: 0, pos: [px, py, pz], vel: [vx, vy, vz] };

    for (var i = 1; i <= steps; i++) {
      vz += GRAVITY * stepDt;
      vx *= drag;
      vy *= drag;
      vz *= drag;
      px += vx * stepDt;
      py += vy * stepDt;
      pz += vz * stepDt;

      // Floor
      if (pz < BALL_R) {
        pz = BALL_R;
        if (vz < 0) {
          vz = -vz * rest;
          if (vz < 28) vz = 0;
          vx *= 0.88;
          vy *= 0.88;
        }
      }
      // Ceiling
      if (pz > ARENA_Z - BALL_R) {
        pz = ARENA_Z - BALL_R;
        if (vz > 0) vz = -vz * rest;
      }
      // Side walls
      if (px > ARENA_X - BALL_R) {
        px = ARENA_X - BALL_R;
        if (vx > 0) vx = -vx * rest;
      } else if (px < -(ARENA_X - BALL_R)) {
        px = -(ARENA_X - BALL_R);
        if (vx < 0) vx = -vx * rest;
      }
      // Back walls (except goal mouth)
      var inMouth = Math.abs(px) < (GOAL_HALF_W - BALL_R * 0.45) && pz < (GOAL_H - BALL_R * 0.45);
      if (!inMouth) {
        if (py > ARENA_Y - BALL_R) {
          py = ARENA_Y - BALL_R;
          if (vy > 0) vy = -vy * rest;
        } else if (py < -(ARENA_Y - BALL_R)) {
          py = -(ARENA_Y - BALL_R);
          if (vy < 0) vy = -vy * rest;
        }
      } else {
        if (py > ARENA_Y + 750) { py = ARENA_Y + 750; vx = 0; vy = 0; vz = 0; }
        if (py < -(ARENA_Y + 750)) { py = -(ARENA_Y + 750); vx = 0; vy = 0; vz = 0; }
      }
      // 45-degree corner walls
      var cLimit = CORNER_SUM - BALL_R * 1.4142;
      var absSum = Math.abs(px) + Math.abs(py);
      if (absSum > cLimit) {
        var sx = px >= 0 ? 1 : -1;
        var sy = py >= 0 ? 1 : -1;
        var nx = -sx * 0.70710678;
        var ny = -sy * 0.70710678;
        var pen = (absSum - cLimit) * 0.70710678;
        px += nx * pen;
        py += ny * pen;
        var vn = vx * nx + vy * ny;
        if (vn < 0) {
          vx -= (1.0 + rest) * vn * nx;
          vy -= (1.0 + rest) * vn * ny;
        }
      }

      out[i] = { t: i * stepDt, pos: [px, py, pz], vel: [vx, vy, vz] };
    }
    return out;
  }

  function estimateCarEta(car, targetPos) {
    if (car.is_demoed) return 99.0;
    var dx = targetPos[0] - car.pos[0];
    var dy = targetPos[1] - car.pos[1];
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 1e-3) return 0.0;
    var ux = dx / dist, uy = dy / dist;
    var dotF = ux * car.forward[0] + uy * car.forward[1];
    var velToward = ux * car.vel[0] + uy * car.vel[1];
    var turnPenalty = (1.0 - clamp(dotF, -1, 1)) * 0.36;
    var maxSpd = car.boost > 18 ? 2080.0 : 1390.0;
    var avgSpd = clamp(0.45 * Math.max(velToward, 0) + 0.55 * maxSpd, 650.0, 2220.0);
    var wallPen = (car.on_ground && car.pos[2] > 140 && car.up[2] < 0.65) ? 0.85 : 0.0;
    var airPen = (!car.on_ground && car.pos[2] > 140) ? 0.32 : 0.0;
    return dist / avgSpd + turnPenalty + airPen + wallPen;
  }

  function analyzeThreat(traj, teamSign) {
    for (var i = 0; i < traj.length; i++) {
      var p = traj[i].pos;
      var v = traj[i].vel;
      var ySigned = p[1] * teamSign;
      if (ySigned < -4550 && Math.abs(p[0]) < GOAL_HALF_W + 320 && p[2] < GOAL_H + 220) {
        return { urgent: true, time: traj[i].t, pos: p, vel: v, idx: i };
      }
      if (i <= 24 && ySigned < -3500 && Math.abs(p[0]) < 1450 && (v[1] * teamSign) < -480) {
        var dtGoal = (-ARENA_Y * teamSign - p[1]) / v[1];
        if (dtGoal > 0 && dtGoal < 1.8) {
          var gx = p[0] + v[0] * dtGoal;
          if (Math.abs(gx) < GOAL_HALF_W + 300) {
            return { urgent: true, time: traj[i].t, pos: p, vel: v, idx: i };
          }
        }
      }
    }
    return { urgent: false, time: 99.0, pos: traj[0].pos, vel: traj[0].vel, idx: 0 };
  }

  function findGroundIntercept(car, traj) {
    for (var i = 0; i < traj.length; i++) {
      var pt = traj[i];
      if (pt.pos[2] > 240 && i < traj.length - 1) continue;
      var eta = estimateCarEta(car, pt.pos);
      if (eta <= pt.t + 0.08) {
        return { idx: i, t: pt.t, pos: pt.pos, vel: pt.vel, eta: eta };
      }
    }
    var bestI = traj.length - 1;
    var bestDiff = 99;
    for (var j = 0; j < traj.length; j++) {
      if (traj[j].pos[2] <= 255) {
        var d = Math.abs(estimateCarEta(car, traj[j].pos) - traj[j].t);
        if (d < bestDiff) { bestDiff = d; bestI = j; }
      }
    }
    return { idx: bestI, t: traj[bestI].t, pos: traj[bestI].pos, vel: traj[bestI].vel, eta: estimateCarEta(car, traj[bestI].pos) };
  }

  // Calibrated 3D aerial intercept planner with takeoff jump-impulse accounting!
  function findAerialIntercept(car, traj, teamSign, minZ, maxT, maxHorizDist, isMidAir, prevT, extraJumpVz) {
    if (car.is_demoed) return null;
    if (!isMidAir) {
      if (car.boost < 14) return null;
      if (!car.on_ground || car.pos[2] > 70 || car.up[2] < 0.85) return null;
      var b0 = traj[0];
      if (b0.pos[2] < 165 && b0.vel[2] < 220) return null;
    }

    var attackGoal = [0, ARENA_Y * teamSign, 240];
    var best = null;
    var bestScore = 1e9;
    var stepDt = traj.length > 1 ? (traj[1].t - traj[0].t) : DT;
    var startI = isMidAir ? 1 : Math.max(5, Math.round(0.20 / stepDt));
    var endI = Math.min(traj.length - 1, Math.round(maxT / stepDt));

    for (var i = startI; i <= endI; i++) {
      var pt = traj[i];
      var t = pt.t;
      var bz = pt.pos[2];
      if (bz < minZ || bz > 1220) continue;

      // Avoid launching on a low fast-falling ball right before it bounces
      if (!isMidAir && pt.vel[2] < -540 && bz < 320) continue;

      var hdx0 = pt.pos[0] - car.pos[0];
      var hdy0 = pt.pos[1] - car.pos[1];
      var hDist = Math.sqrt(hdx0 * hdx0 + hdy0 * hdy0);
      if (hDist > maxHorizDist) continue;
      if (!isMidAir && bz > 450 && hDist < (bz - 160) * 0.36) continue;

      // Subtle behind-ball offset toward attacking goal (tighter mid-air for 100% solid contact!)
      var gdx = attackGoal[0] - pt.pos[0];
      var gdy = attackGoal[1] - pt.pos[1];
      var gdz = attackGoal[2] - pt.pos[2];
      var gd = Math.sqrt(gdx * gdx + gdy * gdy + gdz * gdz) + 1e-5;
      var hitOff = isMidAir ? 26.0 : 42.0;
      var tx = pt.pos[0] - (gdx / gd) * hitOff;
      var ty = pt.pos[1] - (gdy / gd) * hitOff;
      var tz = clamp(pt.pos[2] - (gdz / gd) * (hitOff * 0.15), 140, 1250);

      // Only forbid aerials that would knock the ball directly toward our OWN goal mouth!
      var toBallY = (ty - car.pos[1]) * teamSign;
      var nearOwnMouth = (pt.pos[1] * teamSign) < -2400 && Math.abs(pt.pos[0]) < 1550;
      if (!isMidAir && nearOwnMouth && toBallY < -180) continue;

      // Single-jump for z<=480 (laser accuracy, zero overshoot); double-jump for high z>480
      var useDoubleJump = !isMidAir && (bz > 480);
      var jumpVz = !isMidAir ? (useDoubleJump ? 720.0 : 460.0) : (extraJumpVz || 0.0);

      var v0x = car.vel[0];
      var v0y = car.vel[1];
      var v0z = car.vel[2] + jumpVz;

      var rx = tx - car.pos[0] - v0x * t;
      var ry = ty - car.pos[1] - v0y * t;
      var rz = tz - car.pos[2] - v0z * t - 0.5 * GRAVITY * t * t;

      var invT2 = 2.0 / (t * t);
      var ax = rx * invT2;
      var ay = ry * invT2;
      var az = rz * invT2;
      var aMag = Math.sqrt(ax * ax + ay * ay + az * az);

      // Generous mid-air envelope so launched aerials stay locked on target through takeoff & homing!
      var maxAllowedA = isMidAir ? 1650.0 : 920.0;
      if (aMag > maxAllowedA) continue;
      if (!isMidAir && az < -200.0) continue;

      var boostNeeded = 34.0 * t * Math.min(1.0, aMag / 980.0) + (isMidAir ? 0.0 : 8.0);
      if (!isMidAir && car.boost < boostNeeded) continue;

      if (!isMidAir && hDist > 150) {
        var hdot = (hdx0 * car.forward[0] + hdy0 * car.forward[1]) / hDist;
        if (hdot < 0.55) continue;
      }

      var score = t + 0.00042 * aMag;
      if (!isMidAir && bz >= 300 && bz <= 880) score -= 0.08;
      if (isMidAir && prevT > 0) score += 0.55 * Math.abs(t - prevT);

      if (score < bestScore) {
        bestScore = score;
        best = {
          t: t,
          pos: [tx, ty, tz],
          ballPos: pt.pos,
          accel: [ax, ay, az],
          aMag: aMag,
          doubleJump: useDoubleJump,
          boostNeeded: boostNeeded,
          hDist: hDist
        };
      }
    }
    return best;
  }

  // Smooth, rock-steady, unanimous obs-only role assignment (ZERO flickering!)
  function assignRoles(obs) {
    var teamSign = obs.my_team === "blue" ? 1.0 : -1.0;
    var ball = obs.ball;
    var bSpd = len3(ball.vel);
    var isKickoff = (Math.abs(ball.pos[0]) < 25 && Math.abs(ball.pos[1]) < 25 && bSpd < 15);
    var traj = predictBall(ball, 2.5, DT);
    var threat = analyzeThreat(traj, teamSign);

    var mates = [];
    for (var i = 0; i < obs.cars.length; i++) {
      if (obs.cars[i].team === obs.my_team) mates.push(obs.cars[i]);
    }
    mates.sort(function (a, b) { return a.id - b.id; });

    if (mates.length === 0) {
      return { firstId: obs.my_car_id, secondId: -1, thirdId: -1, isKickoff: isKickoff, threat: threat, traj: traj };
    }
    if (mates.length === 1) {
      return { firstId: mates[0].id, secondId: -1, thirdId: -1, isKickoff: isKickoff, threat: threat, traj: traj };
    }

    if (isKickoff) {
      var byDist = mates.slice().sort(function (a, b) {
        var da = dist2(a.pos, [0, 0]);
        var db = dist2(b.pos, [0, 0]);
        if (Math.abs(da - db) > 35.0) return da - db;
        return a.id - b.id;
      });
      return {
        firstId: byDist[0].id,
        secondId: byDist.length >= 3 ? byDist[1].id : -1,
        thirdId: byDist[byDist.length - 1].id,
        isKickoff: true,
        threat: threat,
        traj: traj
      };
    }

    var ballYSigned = ball.pos[1] * teamSign;
    var inDefZone = ballYSigned < -2200;
    var ballHigh = ball.pos[2] > 270;
    var anyGoalSide = false;
    for (var k = 0; k < mates.length; k++) {
      if (!mates[k].is_demoed && (mates[k].pos[1] * teamSign) <= ballYSigned + (inDefZone ? 140 : 250)) {
        anyGoalSide = true;
      }
    }

    var scores = [];
    for (var m = 0; m < mates.length; m++) {
      var c = mates[m];
      if (c.is_demoed) {
        scores.push({ id: c.id, car: c, cost: 999.0 + c.id * 1e-4 });
        continue;
      }
      var dBallNow = dist3(c.pos, ball.pos);
      var ic = findGroundIntercept(c, traj);
      var cost = threat.urgent ? estimateCarEta(c, threat.pos) : ic.eta;

      var carYSigned = c.pos[1] * teamSign;
      var wrongMargin = inDefZone ? 150 : 300;
      if (carYSigned > ballYSigned + wrongMargin && anyGoalSide) {
        var basePen = (inDefZone || threat.urgent) ? 1.25 : 0.85;
        cost += basePen + Math.min(0.65, (carYSigned - ballYSigned - wrongMargin) / 1600.0);
      }

      // Close-range ownership lock (eliminates role-flip double-commits!)
      if (dBallNow < 820 && (carYSigned <= ballYSigned + (inDefZone ? 180 : 440) || !anyGoalSide)) {
        cost -= 0.56 * (1.0 - dBallNow / 820.0);
      }

      // Strong airborne aerial lock: once flying toward elevated ball, keep 1st man unanimously!
      if (!c.on_ground && c.pos[2] > 65 && ball.pos[2] > 150 && dBallNow < 2200) {
        var dx = ball.pos[0] - c.pos[0], dy = ball.pos[1] - c.pos[1], dz = ball.pos[2] - c.pos[2];
        var velToBall = (c.vel[0] * dx + c.vel[1] * dy + c.vel[2] * dz) / Math.max(1.0, dBallNow);
        if (velToBall > 180) {
          cost -= 1.30;
        }
      }

      // Smooth boost bonus (stronger when ball is high so boost-loaded teammate takes aerials!)
      var boostWeight = ballHigh ? 0.0085 : 0.0045;
      cost -= clamp(c.boost, 0, 70) * boostWeight;

      cost += c.id * 1e-5;
      scores.push({ id: c.id, car: c, cost: cost });
    }

    scores.sort(function (a, b) { return a.cost - b.cost; });
    var firstId = scores[0].id;

    var rem = scores.slice(1);
    if (rem.length === 1) {
      return { firstId: firstId, secondId: -1, thirdId: rem[0].id, isKickoff: false, threat: threat, traj: traj };
    }

    var ownGoal = [0, -ARENA_Y * teamSign, 0];
    rem.sort(function (a, b) {
      if (a.car.is_demoed !== b.car.is_demoed) return a.car.is_demoed ? 1 : -1;
      var da = dist2(a.car.pos, ownGoal) - a.car.boost * 4.0;
      var db = dist2(b.car.pos, ownGoal) - b.car.boost * 4.0;
      if (Math.abs(da - db) > 20.0) return da - db;
      return a.id - b.id;
    });

    return { firstId: firstId, secondId: rem[1].id, thirdId: rem[0].id, isKickoff: false, threat: threat, traj: traj };
  }

  function findBestBoostPad(me, obs, preferPos, teamSign, ballPos, minBallDist, bigOnly) {
    var best = null;
    var bestScore = 1e9;
    var pads = obs.pads;
    for (var i = 0; i < pads.length; i++) {
      var p = pads[i];
      if (!p.is_active) continue;
      if (bigOnly && !p.is_big) continue;
      if (dist2(p.pos, ballPos) < minBallDist) continue;
      var dMe = dist2(me.pos, p.pos);
      var dPref = dist2(p.pos, preferPos);
      var contested = false;
      for (var k = 0; k < obs.cars.length; k++) {
        var oc = obs.cars[k];
        if (oc.team === obs.my_team && oc.id !== me.id && !oc.is_demoed) {
          if (dist2(oc.pos, p.pos) < dMe - 250 && dist2(oc.pos, p.pos) < 950) {
            contested = true;
            break;
          }
        }
      }
      if (contested) continue;
      var valBonus = p.is_big ? -1300.0 : -120.0;
      var score = dMe + 0.58 * dPref + valBonus;
      if (score < bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  function detourSmallPad(me, targetXY, obs, ballPos, minBallDist) {
    if (me.boost > 85) return targetXY;
    var dT = len2(targetXY[0] - me.pos[0], targetXY[1] - me.pos[1]);
    if (dT < 500) return targetXY;
    var ux = (targetXY[0] - me.pos[0]) / dT;
    var uy = (targetXY[1] - me.pos[1]) / dT;
    var bestPad = null;
    var bestDev = 360.0;
    var pads = obs.pads;
    for (var i = 0; i < pads.length; i++) {
      var p = pads[i];
      if (!p.is_active) continue;
      if (dist2(p.pos, ballPos) < minBallDist) continue;
      var dx = p.pos[0] - me.pos[0];
      var dy = p.pos[1] - me.pos[1];
      var proj = dx * ux + dy * uy;
      if (proj < 200 || proj > dT - 140) continue;
      var perp = Math.abs(dx * (-uy) + dy * ux);
      var maxPerp = p.is_big ? 600.0 : 320.0;
      if (perp < maxPerp && perp < bestDev) {
        bestDev = perp;
        bestPad = p;
      }
    }
    return bestPad ? [bestPad.pos[0], bestPad.pos[1]] : targetXY;
  }

  function sanitizeTargetXY(me, tx, ty) {
    var x = clamp(tx, -ARENA_X + 220, ARENA_X - 220);
    var y = clamp(ty, -ARENA_Y + 150, ARENA_Y - 150);
    if (Math.abs(me.pos[1]) > ARENA_Y - 120) {
      var exitY = me.pos[1] > 0 ? (ARENA_Y - 360) : -(ARENA_Y - 360);
      if (Math.abs(me.pos[0]) > GOAL_HALF_W - 220 || Math.abs(x) > GOAL_HALF_W - 180) {
        return [clamp(me.pos[0], -GOAL_HALF_W + 250, GOAL_HALF_W - 250), exitY];
      }
    }
    if (Math.abs(ty) > ARENA_Y - 120 && Math.abs(me.pos[0]) > GOAL_HALF_W - 150) {
      var mouthY = ty > 0 ? (ARENA_Y - 250) : -(ARENA_Y - 250);
      return [clamp(tx, -GOAL_HALF_W + 220, GOAL_HALF_W - 220), mouthY];
    }
    return [x, y];
  }

  function aimAir(me, desiredFwd, desiredUp) {
    var f = me.forward, r = me.right, u = me.up, av = me.ang_vel;
    var flen = len3(desiredFwd);
    var dFwd = [desiredFwd[0] / (flen + 1e-6), desiredFwd[1] / (flen + 1e-6), desiredFwd[2] / (flen + 1e-6)];

    var errPitch = Math.atan2(dot3(dFwd, u), dot3(dFwd, f));
    var errYaw = Math.atan2(dot3(dFwd, r), dot3(dFwd, f));

    var dr = dot3(av, r);
    var du = dot3(av, u);
    var df = dot3(av, f);

    var pitch = clamp(4.6 * errPitch + 0.56 * dr, -1.0, 1.0);
    var yaw = clamp(4.6 * errYaw - 0.56 * du, -1.0, 1.0);

    var roll = 0.0;
    if (desiredUp) {
      var ulen = len3(desiredUp);
      var dUp = [desiredUp[0] / (ulen + 1e-6), desiredUp[1] / (ulen + 1e-6), desiredUp[2] / (ulen + 1e-6)];
      var errRoll = Math.atan2(dot3(dUp, r), dot3(dUp, u));
      roll = clamp(2.8 * errRoll + 0.38 * df, -1.0, 1.0);
    }

    return {
      pitch: pitch,
      yaw: yaw,
      roll: roll,
      alignDot: dot3(dFwd, f),
      angErr: Math.abs(errPitch) + Math.abs(errYaw)
    };
  }

  function airRecovery(me, targetPos) {
    var vx = me.vel[0], vy = me.vel[1];
    var hSpd = len2(vx, vy);
    var desFwd;
    if (hSpd > 200) {
      desFwd = [vx / hSpd, vy / hSpd, -0.05];
    } else {
      var dx = targetPos[0] - me.pos[0], dy = targetPos[1] - me.pos[1];
      var d = Math.max(1.0, len2(dx, dy));
      desFwd = [dx / d, dy / d, -0.05];
    }
    var rot = aimAir(me, desFwd, [0, 0, 1]);
    return {
      throttle: 1.0, steer: 0.0,
      pitch: rot.pitch, yaw: rot.yaw, roll: rot.roll,
      jump: false, boost: false, handbrake: false
    };
  }

  function wallOrTurtleRecovery(me) {
    if (me.up[2] < 0.35 && me.pos[2] < 75) {
      return {
        throttle: 0.5, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 1.0,
        jump: true, boost: false, handbrake: false
      };
    }
    if (me.on_ground && me.up[2] < 0.72 && me.pos[2] > 140) {
      return {
        throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0,
        jump: true, boost: false, handbrake: false
      };
    }
    if (me.on_ground && me.up[2] < 0.75 && me.pos[2] > 85) {
      var down = [0, 0, -1];
      var angDown = Math.atan2(dot3(down, me.right), dot3(down, me.forward));
      return {
        throttle: 1.0,
        steer: clamp(angDown * 3.0, -1.0, 1.0),
        pitch: 0.0, yaw: 0.0, roll: 0.0,
        jump: false, boost: false, handbrake: Math.abs(angDown) > 1.3
      };
    }
    return null;
  }

  function driveTo(me, tx, ty, desiredSpeed, allowBoost, minBoostReserve) {
    var safe = sanitizeTargetXY(me, tx, ty);
    var dx = safe[0] - me.pos[0];
    var dy = safe[1] - me.pos[1];
    var dist = len2(dx, dy);
    var speed = len2(me.vel[0], me.vel[1]);

    if (dist < 40) {
      return {
        throttle: speed > 80 ? -0.5 : 0.0,
        steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0,
        jump: false, boost: false, handbrake: false,
        ang: 0.0, dist: dist
      };
    }

    var ux = dx / dist, uy = dy / dist;
    var dotF = ux * me.forward[0] + uy * me.forward[1];
    var dotR = ux * me.right[0] + uy * me.right[1];
    var ang = Math.atan2(dotR, dotF);

    var fwdSpeed = me.vel[0] * me.forward[0] + me.vel[1] * me.forward[1];
    var throttle = 1.0;
    var steer = clamp(ang * 2.9, -1.0, 1.0);
    var handbrake = false;
    var boost = false;

    if (Math.abs(ang) > 2.38 && dist < 420 && fwdSpeed < 340) {
      throttle = -1.0;
      steer = clamp(-ang * 2.5, -1.0, 1.0);
    } else {
      if (Math.abs(ang) > 1.28 && speed > 440 && me.on_ground) {
        handbrake = true;
      }
      if (desiredSpeed < 1380) {
        var spdErr = desiredSpeed - fwdSpeed;
        if (spdErr < -250) throttle = -0.6;
        else if (spdErr < -50) throttle = 0.0;
        else throttle = clamp(spdErr / 350.0, 0.15, 1.0);
      } else {
        throttle = 1.0;
      }
      if (
        allowBoost &&
        !me.is_supersonic &&
        speed < Math.min(desiredSpeed - 70, 2240) &&
        Math.abs(ang) < 0.34 &&
        !handbrake &&
        me.boost > (minBoostReserve || 0)
      ) {
        boost = true;
      }
    }

    return {
      throttle: throttle, steer: steer,
      pitch: 0.0, yaw: 0.0, roll: 0.0,
      jump: false, boost: boost, handbrake: handbrake,
      ang: ang, dist: dist
    };
  }

  function createBot() {
    return {
      meta: null,
      dodgeTimer: 0,
      dodgePitch: -1,
      dodgeYaw: 0,
      aerialActive: false,
      aerialTicks: 0,
      aerialDoubleJump: false,
      aerialTargetT: 0.0,

      reset: function (meta) {
        this.meta = meta;
        this.dodgeTimer = 0;
        this.dodgePitch = -1;
        this.dodgeYaw = 0;
        this.aerialActive = false;
        this.aerialTicks = 0;
        this.aerialDoubleJump = false;
        this.aerialTargetT = 0.0;
      },

      startDodge: function (pitch, yaw) {
        this.dodgeTimer = 1;
        this.dodgePitch = clamp(pitch, -1, 1);
        this.dodgeYaw = clamp(yaw, -1, 1);
      },

      stepDodge: function (me) {
        var t = this.dodgeTimer;
        this.dodgeTimer++;
        var c = { throttle: 1, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
        if (t <= 2) {
          c.jump = true;
        } else if (t === 3) {
          c.jump = false;
        } else if (t >= 4 && t <= 6) {
          c.jump = true;
          c.pitch = this.dodgePitch;
          c.yaw = this.dodgeYaw;
        } else if (t <= 14) {
          if (t >= 11 && !me.on_ground) {
            var rec = airRecovery(me, [0, 0, 0]);
            c.pitch = rec.pitch;
            c.yaw = rec.yaw;
            c.roll = rec.roll;
          }
        } else {
          this.dodgeTimer = 0;
        }
        if (t > 6 && me.on_ground) {
          this.dodgeTimer = 0;
        }
        return c;
      },

      step: function (obs) {
        var idle = {
          controls: { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false },
          intent: { role: "idle", label: "Kickoff wait" }
        };

        if (obs.is_kickoff_pause) {
          this.dodgeTimer = 0;
          this.aerialActive = false;
          this.aerialTicks = 0;
          return idle;
        }

        var me = null;
        for (var i = 0; i < obs.cars.length; i++) {
          if (obs.cars[i].id === obs.my_car_id) { me = obs.cars[i]; break; }
        }
        if (!me || me.is_demoed) {
          this.dodgeTimer = 0;
          this.aerialActive = false;
          return { controls: idle.controls, intent: { role: "recover", label: "Respawning" } };
        }

        var teamSign = obs.my_team === "blue" ? 1.0 : -1.0;
        var ball = obs.ball;

        // 1. Unanimous obs-only decentralized role assignment
        var roles = assignRoles(obs);
        var myRole = (me.id === roles.firstId) ? "first" : ((me.id === roles.thirdId) ? "third" : "second");

        if (me.on_ground && this.aerialTicks > 5) {
          this.aerialActive = false;
          this.aerialTicks = 0;
        }

        if (this.dodgeTimer > 0) {
          var dc = this.stepDodge(me);
          return { controls: dc, intent: { role: myRole === "first" ? "attack" : "recover", label: myRole + " · Dodge" } };
        }

        // ============================================================
        // ACTIVE 3D AERIAL FLIGHT CONTROLLER (takeoff-aware, zero premature abort!)
        // ============================================================
        if (this.aerialActive) {
          this.aerialTicks++;
          this.aerialTargetT = Math.max(0.03, this.aerialTargetT - DT);
          var dBall3 = dist3(me.pos, ball.pos);

          // Account for remaining upward jump impulse during initial takeoff ticks!
          var extraJumpVz = 0.0;
          if (this.aerialTicks <= 5) extraJumpVz += (6 - this.aerialTicks) * 44.0;
          if (this.aerialDoubleJump && this.aerialTicks < 7) extraJumpVz += 270.0;

          var aer = findAerialIntercept(
            me, roles.traj, teamSign,
            135.0,
            Math.min(1.55, this.aerialTargetT + 0.45),
            2600.0,
            true,
            this.aerialTargetT,
            extraJumpVz
          );

          var velToBall = ((ball.pos[0] - me.pos[0]) * me.vel[0] + (ball.pos[1] - me.pos[1]) * me.vel[1] + (ball.pos[2] - me.pos[2]) * me.vel[2]) / Math.max(1.0, dBall3);
          var passedBall = (this.aerialTicks > 14 && dBall3 > 460 && velToBall < -200);
          var ballGrounded = (this.aerialTicks > 12 && ball.pos[2] < 135 && ball.vel[2] < 50 && dBall3 > 380);
          var outOfReach = (this.aerialTicks > 14 && !aer && dBall3 > 550);
          var outOfBoostBelow = (this.aerialTicks > 14 && me.boost < 1 && me.pos[2] < ball.pos[2] - 260 && me.vel[2] < 0);

          if (
            (myRole !== "first" && this.aerialTicks > 8) ||
            this.aerialTicks > 62 ||
            passedBall ||
            ballGrounded ||
            outOfReach ||
            outOfBoostBelow
          ) {
            this.aerialActive = false;
            this.aerialTicks = 0;
          } else {
            if (aer) this.aerialTargetT = aer.t;
            var tgtPos = aer ? aer.pos : ball.pos;
            var tRem = aer ? aer.t : Math.max(0.05, dBall3 / 1550.0);
            var ctrl = { throttle: 1, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };

            if (this.aerialTicks <= 5) {
              ctrl.jump = true;
            } else if (this.aerialDoubleJump && this.aerialTicks === 6) {
              ctrl.jump = false;
            } else if (this.aerialDoubleJump && this.aerialTicks === 7 && me.has_flip) {
              ctrl.jump = true;
              ctrl.pitch = 0;
              ctrl.yaw = 0;
              ctrl.roll = 0;
              ctrl.boost = me.boost > 0;
              return { controls: ctrl, intent: { role: "aerial", label: "1st · Fast aerial 2nd jump" } };
            }

            var desDir;
            var needThrust = true;
            if (aer && tRem > 0.14 && dBall3 > 360) {
              desDir = aer.accel;
              needThrust = aer.aMag > 95;
            } else {
              // Laser-guided terminal homing into ball center
              var leadIdx = clamp(Math.round(tRem / DT), 0, roles.traj.length - 1);
              var lp = roles.traj[leadIdx].pos;
              var atkGoal = [0, ARENA_Y * teamSign, 240];
              var gx = atkGoal[0] - lp[0], gy = atkGoal[1] - lp[1], gz = atkGoal[2] - lp[2];
              var gl = Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-5;
              var aimX = lp[0] - (gx / gl) * 24;
              var aimY = lp[1] - (gy / gl) * 24;
              var aimZ = lp[2] - (gz / gl) * 8;
              desDir = [aimX - me.pos[0], aimY - me.pos[1], aimZ - me.pos[2] + 0.5 * 650 * tRem * tRem];
              needThrust = true;
            }

            var rot = aimAir(me, desDir, [0, 0, 1]);
            ctrl.pitch = rot.pitch;
            ctrl.yaw = rot.yaw;
            ctrl.roll = rot.roll;

            var alignThresh = this.aerialTicks <= 8 ? 0.42 : (dBall3 < 480 ? 0.55 : 0.72);
            if (needThrust && rot.alignDot > alignThresh && me.boost > 0) {
              ctrl.boost = true;
            }

            // Close-range air-dodge strike when level with ball and holding flip
            if (dBall3 < 235 && me.has_flip && this.aerialTicks >= 8 && Math.abs(ball.pos[2] - me.pos[2]) < 85) {
              var bx = ball.pos[0] - me.pos[0], by = ball.pos[1] - me.pos[1];
              var bl = len2(bx, by) + 1e-5;
              var dfb = (bx * me.forward[0] + by * me.forward[1]) / bl;
              var drb = (bx * me.right[0] + by * me.right[1]) / bl;
              if (dfb > 0.52) {
                ctrl.jump = true;
                ctrl.pitch = clamp(-dfb, -1, 1);
                ctrl.yaw = clamp(drb, -1, 1);
                this.aerialActive = false;
              }
            }

            return { controls: ctrl, intent: { role: "aerial", label: "1st · 3D Aerial z=" + Math.round(tgtPos[2]) } };
          }
        }

        // Immediate Wall / Ceiling / Upside-Down escape
        var wallEsc = wallOrTurtleRecovery(me);
        if (wallEsc) {
          return { controls: wallEsc, intent: { role: "recover", label: myRole + " · Wall escape" } };
        }

        // Airborne recovery onto wheels
        if (!me.on_ground && me.pos[2] > 55) {
          return { controls: airRecovery(me, ball.pos), intent: { role: "recover", label: myRole + " · Air recovery" } };
        }

        // ============================================================
        // KICKOFF COORDINATION
        // ============================================================
        if (roles.isKickoff) {
          if (myRole === "first") {
            var kTargetY = -55.0 * teamSign;
            var dKick = dist2(me.pos, [0, kTargetY]);
            var kd = driveTo(me, 0, kTargetY, 2300, true, 0);
            if (dKick < 390 && Math.abs(kd.ang) < 0.25 && me.on_ground) {
              this.startDodge(-1.0, 0.0);
              return { controls: this.stepDodge(me), intent: { role: "kickoff", label: "1st · Kickoff strike" } };
            }
            return { controls: kd, intent: { role: "kickoff", label: "1st · Kickoff charge" } };
          }
          if (myRole === "second") {
            var padSide = me.pos[0] >= 0 ? 1 : -1;
            var padX = padSide * 3072.0;
            var padY = -4096.0 * teamSign;
            return { controls: driveTo(me, padX, padY, 2100, me.boost < 28, 10), intent: { role: "boost", label: "2nd · Kickoff corner boost" } };
          }
          return { controls: driveTo(me, 0, -4280.0 * teamSign, 1200, false, 30), intent: { role: "shadow", label: "3rd · Kickoff net guard" } };
        }

        // ============================================================
        // ROLE 1: 1ST MAN (Challenger / Aerial Striker / Goalie Save)
        // ============================================================
        if (myRole === "first") {
          if (!roles.threat.urgent) {
            var mateClose = false;
            for (var j = 0; j < obs.cars.length; j++) {
              var tc = obs.cars[j];
              if (tc.team === obs.my_team && tc.id !== me.id && !tc.is_demoed) {
                if (dist3(tc.pos, ball.pos) < 800 && dist3(me.pos, ball.pos) > 840) {
                  mateClose = true;
                  break;
                }
              }
            }
            if (mateClose) {
              var shX = clamp(ball.pos[0] * 0.72, -2800, 2800);
              var shY = clamp(ball.pos[1] - 1100 * teamSign, -4500, 4500);
              return { controls: driveTo(me, shX, shY, 1300, false, 40), intent: { role: "attack", label: "1st · Yield clear" } };
            }
          }

          // A. 3D AERIAL LAUNCH (calibrated, takeoff-aware, high-hit-rate!)
          var minAerZ = roles.threat.urgent ? 200.0 : 235.0;
          var aerialOpt = findAerialIntercept(me, roles.traj, teamSign, minAerZ, 1.40, 2150.0, false, 0, 0);
          if (aerialOpt && me.on_ground && me.pos[2] < 65) {
            this.aerialActive = true;
            this.aerialTicks = 1;
            this.aerialDoubleJump = aerialOpt.doubleJump;
            this.aerialTargetT = aerialOpt.t;
            var launchRot = aimAir(me, aerialOpt.accel, [0, 0, 1]);
            return {
              controls: {
                throttle: 1.0, steer: 0.0,
                pitch: launchRot.pitch, yaw: launchRot.yaw, roll: launchRot.roll,
                jump: true, boost: me.boost > 10 && launchRot.alignDot > 0.22, handbrake: false
              },
              intent: { role: "aerial", label: "1st · Launch aerial z=" + Math.round(aerialOpt.ballPos[2]) }
            };
          }

          // B. EMERGENCY GOAL-LINE SAVE
          if (roles.threat.urgent) {
            var tp = roles.threat.pos;
            var clearSignX = tp[0] >= 0 ? 1.0 : -1.0;
            var saveX = tp[0] - clearSignX * 55;
            var saveY = tp[1] - teamSign * 55;
            var sv = driveTo(me, saveX, saveY, 2300, true, 0);
            var dSave = dist2(me.pos, tp);
            if (dSave < 350 && Math.abs(sv.ang) < 0.55 && me.on_ground) {
              if (tp[2] > 165) {
                this.aerialActive = true;
                this.aerialTicks = 1;
                this.aerialDoubleJump = tp[2] > 420;
                this.aerialTargetT = Math.max(0.15, roles.threat.time);
                sv.jump = true;
                sv.boost = me.boost > 0;
                return { controls: sv, intent: { role: "save", label: "1st · Aerial save" } };
              } else {
                this.startDodge(-1.0, clamp(sv.ang * 1.4, -0.8, 0.8));
                return { controls: this.stepDodge(me), intent: { role: "save", label: "1st · Goal save dodge" } };
              }
            }
            return { controls: sv, intent: { role: "save", label: "1st · Urgent save" } };
          }

          // C. FULL-SPEED VELOCITY-COMPENSATED STRIKE & CLEAR
          var ic = findGroundIntercept(me, roles.traj);
          var bp = ic.pos;
          var bv = ic.vel;
          var ballYSigned = bp[1] * teamSign;
          var dToBp = dist2(me.pos, bp);

          var aimTargetX, aimTargetY;
          var isDirectShot = false;
          if (ballYSigned < -3250 && Math.abs(bp[0]) > 1800) {
            aimTargetX = (bp[0] >= 0 ? 1 : -1) * 3300;
            aimTargetY = 1400 * teamSign;
          } else if (ballYSigned > 3850 && Math.abs(bp[0]) > 1750) {
            aimTargetX = 0;
            aimTargetY = 4720 * teamSign;
          } else {
            aimTargetX = clamp(bp[0] * 0.15, -360, 360);
            aimTargetY = (ARENA_Y + 220) * teamSign;
            isDirectShot = true;
          }

          var sdx = aimTargetX - bp[0];
          var sdy = aimTargetY - bp[1];
          var sd = Math.max(1.0, len2(sdx, sdy));
          var sux = sdx / sd, suy = sdy / sd;

          var vPerp = bv[0] * (-suy) + bv[1] * sux;
          var compScale = isDirectShot ? 0.36 : 0.22;
          var shotSpdRef = 1800.0;
          var corrX = sux * shotSpdRef - (-suy) * clamp(vPerp * compScale, -560, 560);
          var corrY = suy * shotSpdRef - sux * clamp(vPerp * compScale, -560, 560);
          var corrL = Math.max(1.0, len2(corrX, corrY));
          var cux = corrX / corrL, cuy = corrY / corrL;

          var offset = clamp((dToBp - 200) * 0.26, 65.0, 340.0);
          var appX = bp[0] - cux * offset;
          var appY = bp[1] - cuy * offset;

          var toBallX = bp[0] - me.pos[0], toBallY = bp[1] - me.pos[1];
          var toBallLen = Math.max(1.0, len2(toBallX, toBallY));
          var hitAlignment = (toBallX * cux + toBallY * cuy) / toBallLen;

          if (hitAlignment < 0.15 && dToBp < 1100) {
            var cross = toBallX * cuy - toBallY * cux;
            var side = cross >= 0 ? 1.0 : -1.0;
            var perpX = -cuy * side;
            var perpY = cux * side;
            appX = bp[0] - cux * 250 + perpX * 380;
            appY = bp[1] - cuy * 250 + perpY * 380;
          }

          var desiredSpd = 2300;
          if (ball.pos[2] > 235 && ic.t > 0.30) {
            desiredSpd = clamp(dToBp / Math.max(0.18, ic.t), 700, 2300);
          }

          var allowBst = (desiredSpd > 1420 || dToBp < 1600 || ballYSigned < -1000);
          var drv = driveTo(me, appX, appY, desiredSpd, allowBst, 5);

          // Power-shot forward dodge
          var dNow = dist2(me.pos, ball.pos);
          var nowAlign = ((ball.pos[0] - me.pos[0]) * cux + (ball.pos[1] - me.pos[1]) * cuy) / Math.max(1.0, dNow);
          var minDodgeAlign = (ballYSigned > 1400 && isDirectShot) ? 0.56 : 0.36;
          if (
            dNow < 330 &&
            ball.pos[2] < 190 &&
            me.on_ground &&
            Math.abs(drv.ang) < 0.32 &&
            nowAlign > minDodgeAlign
          ) {
            this.startDodge(-1.0, clamp(drv.ang * 1.35, -0.7, 0.7));
            return { controls: this.stepDodge(me), intent: { role: "attack", label: "1st · Power shot dodge" } };
          }

          // Medium-height volley (ball z = 190..380 right ahead): clean single-jump 3D aerial volley!
          if (
            dNow < 680 &&
            ball.pos[2] >= 190 &&
            ball.pos[2] <= 390 &&
            me.on_ground &&
            Math.abs(drv.ang) < 0.40 &&
            nowAlign > 0.25 &&
            me.boost >= 10
          ) {
            this.aerialActive = true;
            this.aerialTicks = 1;
            this.aerialDoubleJump = false;
            this.aerialTargetT = clamp(dNow / Math.max(950, len2(me.vel[0], me.vel[1]) + 320), 0.20, 0.62);
            drv.jump = true;
            drv.boost = true;
            return { controls: drv, intent: { role: "aerial", label: "1st · Jump volley launch" } };
          }

          // Free speed flip ONLY on low distant balls (never lock wheels in a flip under a high aerial ball!)
          var mySpd = len2(me.vel[0], me.vel[1]);
          if (
            ball.pos[2] < 240 &&
            dToBp > 2100 &&
            ic.t > 1.0 &&
            me.on_ground &&
            Math.abs(drv.ang) < 0.14 &&
            mySpd > 750 &&
            mySpd < 1650 &&
            me.boost < 42
          ) {
            this.startDodge(-1.0, 0.0);
            return { controls: this.stepDodge(me), intent: { role: "attack", label: "1st · Speed flip" } };
          }

          return { controls: drv, intent: { role: "attack", label: "1st · Strike" } };
        }

        // ============================================================
        // HARD ANTI-DOUBLE-COMMIT EVACUATION FOR 2ND & 3RD MAN
        // ============================================================
        var dBallMe = dist2(me.pos, ball.pos);
        var bNext = roles.traj[Math.min(9, roles.traj.length - 1)].pos;
        var dBallNext = dist2(me.pos, bNext);
        var evacRadius = (myRole === "third" && (ball.pos[1] * teamSign) < -3400) ? 1050 : 1320;
        if (dBallMe < evacRadius || dBallNext < evacRadius - 120) {
          var awayX = me.pos[0] - ball.pos[0];
          var awayY = me.pos[1] - ball.pos[1];
          var awayL = Math.max(1.0, len2(awayX, awayY));
          var escX = me.pos[0] + (awayX / awayL) * 1350;
          var escY = me.pos[1] + (awayY / awayL) * 900 - 950 * teamSign;
          var escCtrl = driveTo(me, escX, escY, 2200, me.boost > 35 && dBallMe < 980, 25);
          return { controls: escCtrl, intent: { role: "recover", label: myRole + " · Rotate wide" } };
        }

        // ============================================================
        // ROLE 2: 2ND MAN (Midfield / Slot Support + Boost Economy)
        // ============================================================
        if (myRole === "second") {
          var bY = ball.pos[1] * teamSign;
          var oppSideX;
          if (bY > 2200 && Math.abs(ball.pos[0]) > 1400) {
            oppSideX = clamp(-ball.pos[0] * 0.22, -750, 750);
          } else {
            oppSideX = ball.pos[0] >= 0 ? -1200.0 : 1200.0;
            if (Math.abs(ball.pos[0]) < 550) oppSideX = me.pos[0] >= 0 ? 1150.0 : -1150.0;
          }
          var supY = clamp(bY - 1450.0, -3000.0, 3200.0) * teamSign;
          var supPos = [oppSideX, supY];

          if (dist2(supPos, ball.pos) < 1550) {
            supPos[1] = clamp(supPos[1] - 900 * teamSign, -3600, 3300);
          }

          if (me.boost < 58) {
            var bigPad = findBestBoostPad(me, obs, supPos, teamSign, ball.pos, 1500, true);
            if (bigPad && dist2(me.pos, bigPad.pos) < 2800) {
              var bc = driveTo(me, bigPad.pos[0], bigPad.pos[1], 1900, me.boost > 20 && dist2(me.pos, bigPad.pos) > 1100, 22);
              return { controls: bc, intent: { role: "boost", label: "2nd · Grabbing 100 boost" } };
            }
          }

          var wp2 = detourSmallPad(me, supPos, obs, ball.pos, 1450);
          var dToSup = dist2(me.pos, wp2);
          var spd2 = dToSup > 850 ? 1750 : clamp(dToSup * 1.45, 220, 1250);
          var sc = driveTo(me, wp2[0], wp2[1], spd2, dToSup > 1650 && me.boost > 55, 45);

          if (dToSup < 320 && len2(me.vel[0], me.vel[1]) < 360) {
            var face = driveTo(me, ball.pos[0], ball.pos[1], 0, false, 100);
            sc.throttle = Math.abs(face.ang) > 0.35 ? 0.16 : 0.0;
            sc.steer = face.steer;
            sc.boost = false;
          }
          return { controls: sc, intent: { role: "support", label: "2nd · Midfield support" } };
        }

        // ============================================================
        // ROLE 3: 3RD MAN (Rock-Solid Backpost Goalkeeper + Back Boost)
        // ============================================================
        var bYSigned = ball.pos[1] * teamSign;
        var backpostX = ball.pos[0] >= 0 ? -520.0 : 520.0;
        if (Math.abs(ball.pos[0]) < 450) backpostX = 0.0;
        var backpostY;
        if (bYSigned > 2000) backpostY = -2250.0 * teamSign;
        else if (bYSigned > -300) backpostY = -3750.0 * teamSign;
        else backpostY = -4680.0 * teamSign;
        var bpPos = [backpostX, backpostY];

        if (dist2(bpPos, ball.pos) < 1600) {
          bpPos[1] = -4780.0 * teamSign;
          bpPos[0] = clamp(-ball.pos[0] * 0.25, -620, 620);
        }

        if (bYSigned > 350 && me.boost < 64 && !roles.threat.urgent) {
          var defPad = findBestBoostPad(me, obs, bpPos, teamSign, ball.pos, 1750, true);
          if (defPad && (defPad.pos[1] * teamSign) < -1400 && dist2(me.pos, defPad.pos) < 2800) {
            var dpc = driveTo(me, defPad.pos[0], defPad.pos[1], 1900, me.boost > 22 && dist2(me.pos, defPad.pos) > 1050, 24);
            return { controls: dpc, intent: { role: "boost", label: "3rd · Back boost refill" } };
          }
        }

        var wp3 = detourSmallPad(me, bpPos, obs, ball.pos, 1550);
        var dToBp3 = dist2(me.pos, wp3);
        var needRetreat = (me.pos[1] * teamSign) > (backpostY * teamSign) + 1150 && bYSigned < 600;
        var spd3 = needRetreat ? 2250 : (dToBp3 > 800 ? 1600 : clamp(dToBp3 * 1.35, 0, 1150));
        var gc = driveTo(me, wp3[0], wp3[1], spd3, needRetreat, 20);

        if (dToBp3 < 280 && len2(me.vel[0], me.vel[1]) < 300) {
          var face3 = driveTo(me, ball.pos[0], ball.pos[1], 0, false, 100);
          gc.throttle = Math.abs(face3.ang) > 0.35 ? 0.18 : 0.0;
          gc.steer = face3.steer;
          gc.boost = false;
        }

        return { controls: gc, intent: { role: "shadow", label: "3rd · Backpost guard" } };
      }
    };
  }

  return {
    bot: createBot()
  };
})();
