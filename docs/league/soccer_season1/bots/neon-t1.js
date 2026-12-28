// 3v3 Vehicular Soccer Controller — v5
// Upgrades over v4:
//   - Unconditional goal-box escape + wall-clamped strike targets (eliminates own-goal wall traps!)
//   - Solid centered diagonal kickoff (no mid-run flip) + fast center kickoffs + forward-facing 3rd guard
//   - Committed big-pad lock-on (this.boostPadId) + small-pad patrol + Role 1 boost discipline (45-60+ avg boost)
//   - Safe backpost flip gating (zero overshoots into own net)
//   - Balanced wrongSidePen for relentless defensive/corner pressure + crisp aerial opportunism

var RocketBotModule = (function () {
  "use strict";

  // --- Arena & Physics Constants ---
  var GRAV_Z = -650.0;
  var BALL_R = 91.25;
  var BALL_REST_Z = 93.15;
  var BALL_DRAG = 0.03;
  var BALL_REST = 0.60;
  var BOOST_ACCEL_AIR = 1058.3334;
  var BOOST_RATE = 33.333332;
  var CAR_MAX_SPEED = 2300.0;

  var FIELD_X = 4096.0;
  var FIELD_Y = 5120.0;
  var CEIL_Z = 2048.0;
  var GOAL_HW = 892.755;
  var GOAL_H = 642.775;
  var CORNER_SUM = 8064.0;
  var SQRT1_2 = 0.7071067811865476;

  // Empirically calibrated RocketSim air angular torque limits
  var T_PITCH = 12.46;
  var T_YAW = 9.11;
  var T_ROLL = 38.34;
  var MAX_W = 5.5;

  // Ball trajectory buffers (105 ticks = 3.5s at 30 Hz)
  var PRED_N = 106;
  var DT = 1.0 / 30.0;
  var bx = new Float64Array(PRED_N);
  var by = new Float64Array(PRED_N);
  var bz = new Float64Array(PRED_N);
  var bvx = new Float64Array(PRED_N);
  var bvy = new Float64Array(PRED_N);
  var bvz = new Float64Array(PRED_N);

  // --- Math Helpers ---
  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }
  function clamp1(v) {
    if (!(v === v)) return 0.0;
    return v < -1.0 ? -1.0 : (v > 1.0 ? 1.0 : v);
  }
  function sign(v) {
    return v < 0 ? -1.0 : 1.0;
  }
  function dist2D(x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function dist3D(x1, y1, z1, x2, y2, z2) {
    var dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  // --- 1. Ball Trajectory Predictor ---
  function predictBall(ball) {
    var px = ball.pos[0], py = ball.pos[1], pz = ball.pos[2];
    var vx = ball.vel[0], vy = ball.vel[1], vz = ball.vel[2];
    var dragFactor = 1.0 - BALL_DRAG * DT;
    var wallX = FIELD_X - BALL_R;
    var wallY = FIELD_Y - BALL_R;
    var ceilZ = CEIL_Z - BALL_R;
    var cornerLim = CORNER_SUM - BALL_R * 1.41421356;

    var goalTeam = 0; // +1 enters Blue goal (-y), -1 enters Orange goal (+y)
    var goalTick = -1;
    var goalX = 0.0, goalZ = 150.0;

    bx[0] = px; by[0] = py; bz[0] = pz;
    bvx[0] = vx; bvy[0] = vy; bvz[0] = vz;

    var atRest = (vx * vx + vy * vy + vz * vz < 1.0 && pz <= BALL_REST_Z + 1.0);

    for (var i = 1; i < PRED_N; i++) {
      if (atRest || goalTeam !== 0) {
        bx[i] = px; by[i] = py; bz[i] = pz;
        bvx[i] = vx; bvy[i] = vy; bvz[i] = vz;
        continue;
      }

      vx *= dragFactor;
      vy *= dragFactor;
      vz = (vz + GRAV_Z * DT) * dragFactor;

      px += vx * DT;
      py += vy * DT;
      pz += vz * DT;

      if (pz < BALL_REST_Z) {
        pz = BALL_REST_Z;
        if (vz < -45.0) {
          var vn = -vz;
          vz = vn * BALL_REST;
          var vt = Math.sqrt(vx * vx + vy * vy);
          if (vt > 1.0) {
            var sc = (vt - Math.min(0.285 * vt, 0.56 * vn)) / vt;
            vx *= sc; vy *= sc;
          }
        } else {
          vz = 0.0;
          vx *= 0.998;
          vy *= 0.998;
        }
      } else if (pz > ceilZ) {
        pz = ceilZ;
        if (vz > 0.0) vz = -vz * BALL_REST;
      }

      if (px > wallX) {
        px = wallX;
        if (vx > 0.0) {
          var vn1 = vx;
          vx = -vn1 * BALL_REST;
          var vt1 = Math.sqrt(vy * vy + vz * vz);
          if (vt1 > 1.0) {
            var sc1 = (vt1 - Math.min(0.285 * vt1, 0.56 * vn1)) / vt1;
            vy *= sc1; vz *= sc1;
          }
        }
      } else if (px < -wallX) {
        px = -wallX;
        if (vx < 0.0) {
          var vn2 = -vx;
          vx = vn2 * BALL_REST;
          var vt2 = Math.sqrt(vy * vy + vz * vz);
          if (vt2 > 1.0) {
            var sc2 = (vt2 - Math.min(0.285 * vt2, 0.56 * vn2)) / vt2;
            vy *= sc2; vz *= sc2;
          }
        }
      }

      var ax = px < 0 ? -px : px;
      var ay = py < 0 ? -py : py;
      if (ax + ay > cornerLim) {
        var nx = px > 0 ? -SQRT1_2 : SQRT1_2;
        var ny = py > 0 ? -SQRT1_2 : SQRT1_2;
        var pen = (ax + ay - cornerLim) * SQRT1_2;
        px += nx * pen;
        py += ny * pen;
        var vnc = vx * nx + vy * ny;
        if (vnc < 0.0) {
          var imp = -(1.0 + BALL_REST) * vnc;
          var vtx = vx - vnc * nx;
          var vty = vy - vnc * ny;
          var vtz = vz;
          var vtm = Math.sqrt(vtx * vtx + vty * vty + vtz * vtz);
          vx += nx * imp;
          vy += ny * imp;
          if (vtm > 1.0) {
            var fdrop = Math.min(0.285 * vtm, 0.56 * (-vnc)) / vtm;
            vx -= vtx * fdrop;
            vy -= vty * fdrop;
            vz -= vtz * fdrop;
          }
        }
      }

      var inGoalMouth = (px > -GOAL_HW + 20.0 && px < GOAL_HW - 20.0 && pz < GOAL_H - 20.0);
      if (py > wallY) {
        if (!inGoalMouth) {
          py = wallY;
          if (vy > 0.0) {
            var vn3 = vy;
            vy = -vn3 * BALL_REST;
            var vt3 = Math.sqrt(vx * vx + vz * vz);
            if (vt3 > 1.0) {
              var sc3 = (vt3 - Math.min(0.285 * vt3, 0.56 * vn3)) / vt3;
              vx *= sc3; vz *= sc3;
            }
          }
        } else if (py > FIELD_Y + BALL_R * 0.6) {
          goalTeam = -1;
          goalTick = i;
          goalX = px;
          goalZ = pz;
        }
      } else if (py < -wallY) {
        if (!inGoalMouth) {
          py = -wallY;
          if (vy < 0.0) {
            var vn4 = -vy;
            vy = vn4 * BALL_REST;
            var vt4 = Math.sqrt(vx * vx + vz * vz);
            if (vt4 > 1.0) {
              var sc4 = (vt4 - Math.min(0.285 * vt4, 0.56 * vn4)) / vt4;
              vx *= sc4; vz *= sc4;
            }
          }
        } else if (py < -FIELD_Y - BALL_R * 0.6) {
          goalTeam = 1;
          goalTick = i;
          goalX = px;
          goalZ = pz;
        }
      }

      bx[i] = px; by[i] = py; bz[i] = pz;
      bvx[i] = vx; bvy[i] = vy; bvz[i] = vz;
    }

    return {
      goalTeam: goalTeam,
      goalTick: goalTick,
      goalX: goalX,
      goalZ: goalZ
    };
  }

  // --- 2. Ground Time-to-Reach Estimator ---
  function estimateGroundETA(car, tx, ty) {
    var dx = tx - car.pos[0];
    var dy = ty - car.pos[1];
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 40.0) return 0.0;

    var dirX = dx / dist, dirY = dy / dist;
    var f = car.forward;
    var fl = Math.sqrt(f[0] * f[0] + f[1] * f[1]) + 1e-6;
    var fx = f[0] / fl, fy = f[1] / fl;
    var cosA = clamp(fx * dirX + fy * dirY, -1.0, 1.0);
    var angle = Math.acos(cosA);

    var curSpeedAlong = car.vel[0] * dirX + car.vel[1] * dirY;
    var turnTime = angle * 0.22;
    var v0 = Math.max(0.0, curSpeedAlong);
    if (angle > 1.2) v0 *= 0.35;

    var boostTime = Math.min(car.boost / BOOST_RATE, 2.2);
    var maxSpd = car.boost > 6.0 ? Math.min(CAR_MAX_SPEED, 1410.0 + boostTime * 780.0) : 1410.0;
    var accel = car.boost > 6.0 ? 1950.0 : 1080.0;

    var tAcc = Math.max(0.0, (maxSpd - v0) / accel);
    var dAcc = v0 * tAcc + 0.5 * accel * tAcc * tAcc;
    var driveTime;
    if (dist <= dAcc) {
      driveTime = (-v0 + Math.sqrt(v0 * v0 + 2.0 * accel * dist)) / accel;
    } else {
      driveTime = tAcc + (dist - dAcc) / maxSpd;
    }
    var airPenalty = car.on_ground ? (car.pos[2] > 150.0 ? 0.45 : 0.0) : Math.max(0.15, (car.pos[2] - 17.0) / 480.0);
    return turnTime + driveTime + airPenalty;
  }

  // --- 3. 3D Critically-Damped Attitude Controller ---
  function aimOrientation(car, tfx, tfy, tfz, tux, tuy, tuz, rollStrength) {
    var F = car.forward, R = car.right, U = car.up;
    var w = car.ang_vel;

    var wp = -(w[0] * R[0] + w[1] * R[1] + w[2] * R[2]);
    var wy =  (w[0] * U[0] + w[1] * U[1] + w[2] * U[2]);
    var wr = -(w[0] * F[0] + w[1] * F[1] + w[2] * F[2]);

    var lf = tfx * F[0] + tfy * F[1] + tfz * F[2];
    var lr = tfx * R[0] + tfy * R[1] + tfz * R[2];
    var lu = tfx * U[0] + tfy * U[1] + tfz * U[2];

    var errPitch = Math.atan2(lu, lf);
    var errYaw = Math.atan2(lr, lf);
    if (lf < -0.55) errYaw *= 0.3;

    var ur = tux * R[0] + tuy * R[1] + tuz * R[2];
    var uu = tux * U[0] + tuy * U[1] + tuz * U[2];
    var errRoll = Math.atan2(ur, uu);

    function axisCtrl(err, rate, T_max) {
      var ae = err < 0 ? -err : err;
      var wDes;
      if (ae < 0.08) {
        wDes = err * 10.5;
      } else {
        wDes = (err < 0 ? -1.0 : 1.0) * Math.min(MAX_W, Math.sqrt(1.70 * T_max * ae));
      }
      return clamp1((wDes - rate) / (T_max * 0.050));
    }

    return {
      pitch: axisCtrl(errPitch, wp, T_PITCH),
      yaw: axisCtrl(errYaw, wy, T_YAW),
      roll: clamp1(axisCtrl(errRoll, wr, T_ROLL) * rollStrength),
      alignDot: lf
    };
  }

  // --- 4. Aerial Intercept Planner ---
  function planAerial(car, teamSign, minZ, maxZ, maxTime, allowDefense) {
    if (car.boost < 20.0 && car.on_ground) return null;
    if (!car.on_ground && car.boost < 5.0) return null;

    var oppGoalY = teamSign * FIELD_Y;
    var maxTick = Math.min(PRED_N - 1, Math.floor(maxTime / DT));
    var startTick = car.on_ground ? 8 : 3;

    var f = car.forward;
    var fl = Math.sqrt(f[0] * f[0] + f[1] * f[1]) + 1e-6;
    var fx = f[0] / fl, fy = f[1] / fl;
    var curHSpd = Math.sqrt(car.vel[0] * car.vel[0] + car.vel[1] * car.vel[1]);

    var bestImm = null;
    var bestRunup = null;

    for (var i = startTick; i <= maxTick; i += 2) {
      var z = bz[i];
      if (z < minZ || z > maxZ) continue;
      var t = i * DT;
      var x = bx[i], y = by[i];

      if (!allowDefense) {
        var toBallY = y - car.pos[1];
        if (toBallY * teamSign < -200.0 && y * teamSign < -1200.0) continue;
      }

      var dxG = clamp(x * 0.35, -500.0, 500.0) - x;
      var dyG = oppGoalY - y;
      var dG = Math.sqrt(dxG * dxG + dyG * dyG) + 1e-6;
      var aimX = x - (dxG / dG) * 35.0;
      var aimY = y - (dyG / dG) * 35.0;
      var aimZ = z - 12.0;

      var hdx = aimX - car.pos[0], hdy = aimY - car.pos[1];
      var hd = Math.sqrt(hdx * hdx + hdy * hdy) + 1e-6;
      var dotH = (hdx * fx + hdy * fy) / hd;
      if (car.on_ground && dotH < 0.35) continue;

      var useDJ = (z > 410.0);
      var extraZ = car.on_ground ? (useDJ ? 660.0 : 460.0) : 0.0;
      var vz0 = car.vel[2] + extraZ;
      var turnPen = car.on_ground ? (dotH > 0.92 ? 0.14 : 0.22) : 0.06;
      var tThrust = Math.max(0.15, t - turnPen);

      var rx = aimX - car.pos[0] - car.vel[0] * t;
      var ry = aimY - car.pos[1] - car.vel[1] * t;
      var rz = aimZ - car.pos[2] - vz0 * t - 0.5 * GRAV_Z * t * t;
      var invT2 = 2.0 / (tThrust * tThrust);
      var ax = rx * invT2, ay = ry * invT2, az = rz * invT2;
      var aMag = Math.sqrt(ax * ax + ay * ay + az * az);

      var boostNeeded = (aMag / BOOST_ACCEL_AIR) * tThrust * BOOST_RATE + (car.on_ground ? 7.0 : 3.0);

      if (!bestImm && aMag <= BOOST_ACCEL_AIR * 0.80 && boostNeeded <= car.boost + 4.0) {
        bestImm = {
          ready: true,
          tick: i, time: t,
          x: aimX, y: aimY, z: aimZ,
          bx: x, by: y, bz: z,
          ax: ax, ay: ay, az: az, aMag: aMag,
          boostNeeded: boostNeeded,
          useDoubleJump: useDJ,
          dotH: dotH
        };
      }

      if (!bestRunup && car.on_ground && t > 0.70 && curHSpd < 1550.0 && car.boost >= 32.0) {
        var tRun = 0.30;
        var tAir = t - tRun;
        var vRun = Math.min(CAR_MAX_SPEED, curHSpd + 1850.0 * tRun);
        var vxR = (hdx / hd) * vRun;
        var vyR = (hdy / hd) * vRun;
        var pxR = car.pos[0] + 0.5 * (car.vel[0] + vxR) * tRun;
        var pyR = car.pos[1] + 0.5 * (car.vel[1] + vyR) * tRun;
        var rxR = aimX - pxR - vxR * tAir;
        var ryR = aimY - pyR - vyR * tAir;
        var rzR = aimZ - 17.0 - extraZ * tAir - 0.5 * GRAV_Z * tAir * tAir;
        var tThR = Math.max(0.15, tAir - 0.14);
        var aMagR = Math.sqrt(rxR * rxR + ryR * ryR + rzR * rzR) * (2.0 / (tThR * tThR));
        var bNeedR = (aMagR / BOOST_ACCEL_AIR) * tThR * BOOST_RATE + tRun * BOOST_RATE + 7.0;
        if (aMagR <= BOOST_ACCEL_AIR * 0.80 && bNeedR <= car.boost + 4.0) {
          bestRunup = {
            ready: false,
            tick: i, time: t,
            x: aimX, y: aimY, z: aimZ,
            bx: x, by: y, bz: z,
            useDoubleJump: useDJ,
            dotH: dotH
          };
        }
      }

      if (bestImm) break;
    }

    if (bestRunup && (!bestImm || bestRunup.time < bestImm.time - 0.15)) {
      return bestRunup;
    }
    return bestImm || bestRunup;
  }

  // --- 5. Ground Intercept Finder ---
  function findGroundIntercept(car, maxZ, startTick, maxTickLim) {
    var lim = maxTickLim !== undefined ? Math.min(PRED_N - 1, maxTickLim) : PRED_N - 1;
    var best = null;
    for (var i = startTick; i <= lim; i += 2) {
      if (bz[i] > maxZ) continue;
      var tBall = i * DT;
      var eta = estimateGroundETA(car, bx[i], by[i]);
      if (eta <= tBall + 0.08) {
        best = {
          tick: i, time: tBall, eta: eta,
          x: bx[i], y: by[i], z: bz[i],
          vx: bvx[i], vy: bvy[i], vz: bvz[i],
          reachable: true
        };
        break;
      }
    }
    if (!best) {
      var fallIdx = lim;
      for (var j = startTick; j <= lim; j += 3) {
        if (bz[j] <= maxZ) { fallIdx = j; break; }
      }
      best = {
        tick: fallIdx, time: fallIdx * DT,
        eta: estimateGroundETA(car, bx[fallIdx], by[fallIdx]),
        x: bx[fallIdx], y: by[fallIdx], z: bz[fallIdx],
        vx: bvx[fallIdx], vy: bvy[fallIdx], vz: bvz[fallIdx],
        reachable: false
      };
    }
    return best;
  }

  // --- 6. Unconditional Goalpost-Safe Navigation Waypoint ---
  function sanitizeNavTarget(car, tx, ty) {
    var cx = car.pos[0], cy = car.pos[1];
    var ballInPosGoal = (by[0] > FIELD_Y - 120.0 && Math.abs(bx[0]) < GOAL_HW);
    var ballInNegGoal = (by[0] < -FIELD_Y + 120.0 && Math.abs(bx[0]) < GOAL_HW);

    // UNCONDITIONAL exit if car is inside Orange goal (+y) and ball isn't there!
    if (cy > FIELD_Y - 110.0 && !ballInPosGoal) {
      return { x: clamp(cx * 0.20, -320.0, 320.0), y: FIELD_Y - 580.0 };
    }
    // UNCONDITIONAL exit if car is inside Blue goal (-y) and ball isn't there!
    if (cy < -FIELD_Y + 110.0 && !ballInNegGoal) {
      return { x: clamp(cx * 0.20, -320.0, 320.0), y: -FIELD_Y + 580.0 };
    }

    // Clamp target strictly inside playable pitch (NEVER drive into goal box unless ball is inside it!)
    var sx = clamp(tx, -FIELD_X + 190.0, FIELD_X - 190.0);
    var sy;
    if (ballInPosGoal && ty > FIELD_Y - 150.0 && Math.abs(sx) < GOAL_HW - 150.0) {
      sy = clamp(ty, -FIELD_Y + 190.0, FIELD_Y + 250.0);
    } else if (ballInNegGoal && ty < -FIELD_Y + 150.0 && Math.abs(sx) < GOAL_HW - 150.0) {
      sy = clamp(ty, -FIELD_Y - 250.0, FIELD_Y - 190.0);
    } else {
      sy = clamp(ty, -FIELD_Y + 195.0, FIELD_Y - 195.0);
    }

    // Corner wall bevel clamp
    var sum = Math.abs(sx) + Math.abs(sy);
    if (sum > CORNER_SUM - 250.0) {
      var excess = (sum - (CORNER_SUM - 250.0)) * 0.5;
      sx -= sign(sx) * excess;
      sy -= sign(sy) * excess;
    }

    // Avoid slamming into goalposts when approaching a ball inside a goal mouth
    if (sy > FIELD_Y - 100.0 && cy <= FIELD_Y - 150.0 && Math.abs(cx) > 720.0) {
      return { x: clamp(cx, -500.0, 500.0), y: FIELD_Y - 380.0 };
    }
    if (sy < -FIELD_Y + 100.0 && cy >= -FIELD_Y + 150.0 && Math.abs(cx) > 720.0) {
      return { x: clamp(cx, -500.0, 500.0), y: -FIELD_Y + 380.0 };
    }

    return { x: sx, y: sy };
  }

  // --- 7. Elite Boost Economy (Big-Pad Commitment + Small-Pad Patrol + Route Detour) ---
  function applyPadDetour(car, tx, ty, pads, maxSmallDetour, maxBigDetour, avoidBallDist) {
    if (car.boost > 88.0) return { x: tx, y: ty, grabbed: false };
    var cx = car.pos[0], cy = car.pos[1];
    var directDist = dist2D(cx, cy, tx, ty);

    var bestPad = null;
    var bestScore = 1e9;
    var bigLim = car.boost < 58.0 ? maxBigDetour : (car.boost < 76.0 ? maxBigDetour * 0.45 : 0.0);

    for (var i = 0; i < pads.length; i++) {
      var p = pads[i];
      var px = p.pos[0], py = p.pos[1];
      if (avoidBallDist > 0.0 && dist2D(px, py, bx[0], by[0]) < avoidBallDist) continue;
      var d1 = dist2D(cx, cy, px, py);
      if (d1 < 75.0) continue;
      if (!p.is_active && p.cooldown > d1 / 1250.0) continue;

      var d2 = dist2D(px, py, tx, ty);
      var extra = (d1 + d2) - directDist;
      var limit = p.is_big ? Math.max(maxSmallDetour, bigLim) : maxSmallDetour;
      if (extra < limit && d1 < directDist + (p.is_big ? bigLim * 0.75 : 200.0)) {
        var score = extra - (p.is_big ? 750.0 : 120.0);
        if (score < bestScore) {
          bestScore = score;
          bestPad = p;
        }
      }
    }
    if (bestPad) {
      return { x: bestPad.pos[0], y: bestPad.pos[1], grabbed: true, isBig: bestPad.is_big, id: bestPad.id };
    }
    return { x: tx, y: ty, grabbed: false, isBig: false, id: -1 };
  }

  function findAnchorSmallPad(car, ancX, ancY, pads, maxRadius, avoidBallDist) {
    var best = null;
    var bestScore = 1e9;
    for (var i = 0; i < pads.length; i++) {
      var p = pads[i];
      if (p.is_big || !p.is_active) continue;
      var px = p.pos[0], py = p.pos[1];
      if (avoidBallDist > 0.0 && dist2D(px, py, bx[0], by[0]) < avoidBallDist) continue;
      var dAnc = dist2D(ancX, ancY, px, py);
      if (dAnc > maxRadius) continue;
      var dCar = dist2D(car.pos[0], car.pos[1], px, py);
      if (dCar < 65.0) continue;
      var score = dCar * 0.65 + dAnc * 0.55;
      if (score < bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  function selectCommittedBigPad(botState, car, ancX, ancY, teamSign, pads, maxDistCar, maxDistAnc, allowOppCorner) {
    // 1. Check if we already locked onto a valid active big pad — FINISH PICKING IT UP!
    if (botState.boostPadId >= 0 && car.boost < 80.0) {
      for (var i = 0; i < pads.length; i++) {
        var lp = pads[i];
        if (lp.id === botState.boostPadId) {
          var dC = dist2D(car.pos[0], car.pos[1], lp.pos[0], lp.pos[1]);
          var dB = dist2D(lp.pos[0], lp.pos[1], bx[0], by[0]);
          if ((lp.is_active || lp.cooldown < dC / 1300.0) && dC < 3200.0 && dB > 1050.0) {
            return lp;
          }
          break;
        }
      }
      botState.boostPadId = -1;
    }

    // 2. Otherwise acquire a new safe big pad!
    var best = null;
    var bestScore = 1e9;
    for (var j = 0; j < pads.length; j++) {
      var p = pads[j];
      if (!p.is_big) continue;
      var px = p.pos[0], py = p.pos[1];
      if (!allowOppCorner && py * teamSign > 3000.0) continue;
      if (dist2D(px, py, bx[0], by[0]) < 1150.0) continue;

      var dCar = dist2D(car.pos[0], car.pos[1], px, py);
      if (dCar > maxDistCar) continue;
      if (!p.is_active && p.cooldown > dCar / 1300.0) continue;

      var dAnc = dist2D(ancX, ancY, px, py);
      if (dAnc > maxDistAnc) continue;

      var score = dCar * 0.9 + dAnc * 0.4;
      if (score < bestScore) {
        bestScore = score;
        best = p;
      }
    }
    if (best) botState.boostPadId = best.id;
    return best;
  }

  // --- 8. Ground Driving Controller ---
  function driveToPoint(car, tx, ty, desiredSpeed, allowBoost, allowReverse, stopAtTarget) {
    // Wall escape when on wall away from ball
    if (car.on_ground && car.pos[2] > 135.0) {
      var distBall3 = dist3D(car.pos[0], car.pos[1], car.pos[2], bx[0], by[0], bz[0]);
      if (distBall3 > 520.0) {
        if (car.pos[2] > 260.0) {
          return { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: false, handbrake: false };
        }
        var downAng = Math.atan2(-car.right[2], -car.forward[2]);
        return {
          throttle: 1.0, steer: clamp1(downAng * 2.5),
          pitch: 0.0, yaw: 0.0, roll: 0.0,
          jump: false, boost: false, handbrake: false
        };
      }
    }

    var nav = sanitizeNavTarget(car, tx, ty);
    tx = nav.x; ty = nav.y;

    var dx = tx - car.pos[0];
    var dy = ty - car.pos[1];
    var dist = Math.sqrt(dx * dx + dy * dy);

    var F = car.forward, R = car.right;
    var lf = dx * F[0] + dy * F[1];
    var lr = dx * R[0] + dy * R[1];
    var angle = Math.atan2(lr, lf);
    var absAng = Math.abs(angle);

    var curSpeed = Math.sqrt(car.vel[0] * car.vel[0] + car.vel[1] * car.vel[1]);
    var fwdSpeed = car.vel[0] * F[0] + car.vel[1] * F[1];

    // Universal goal-backwall & wall nose-jam escape (zero stuck cars ever!)
    var jammedInGoal = (Math.abs(car.pos[1]) > FIELD_Y - 120.0 && lf < -40.0 && (Math.abs(car.pos[1]) > FIELD_Y + 260.0 || curSpeed < 220.0));
    var jammedOnWall = (curSpeed < 150.0 && absAng > 1.75 && dist > 180.0);
    if (jammedInGoal || jammedOnWall) {
      return {
        throttle: -1.0, steer: angle >= 0.0 ? -1.0 : 1.0,
        pitch: 0.0, yaw: 0.0, roll: 0.0,
        jump: false, boost: false, handbrake: false
      };
    }

    if (allowReverse && dist < 400.0 && absAng > 2.35 && fwdSpeed < 340.0) {
      return {
        throttle: -1.0, steer: angle > 0 ? -1.0 : 1.0,
        pitch: 0.0, yaw: 0.0, roll: 0.0,
        jump: false, boost: false, handbrake: false
      };
    }

    var steer = clamp1(angle * 3.1);
    if (absAng > 0.35) steer = sign(angle);

    var handbrake = (absAng > 1.06 && curSpeed > 380.0);

    var turnCapSpeed = desiredSpeed;
    if (stopAtTarget && dist < 1150.0) {
      var brakeSpd = Math.sqrt(2.0 * 900.0 * Math.max(0.0, dist - 65.0));
      turnCapSpeed = Math.min(turnCapSpeed, Math.max(170.0, brakeSpd));
    }
    if (absAng > 1.35) turnCapSpeed = Math.min(turnCapSpeed, 760.0);
    else if (absAng > 0.80) turnCapSpeed = Math.min(turnCapSpeed, 1340.0);
    else if (absAng > 0.42) turnCapSpeed = Math.min(turnCapSpeed, 1900.0);

    var speedErr = turnCapSpeed - fwdSpeed;
    var throttle = 1.0;
    var boost = false;

    if (handbrake) {
      throttle = 0.85;
    } else if (speedErr > 100.0) {
      throttle = 1.0;
      var boostAngLim = (fwdSpeed < 1250.0) ? 0.42 : 0.30;
      if (allowBoost && absAng < boostAngLim && !car.is_supersonic && car.boost > 0.5 &&
          turnCapSpeed > 1300.0 && fwdSpeed < turnCapSpeed - 60.0 && fwdSpeed < 2240.0) {
        boost = true;
      }
    } else if (speedErr > -90.0) {
      throttle = clamp1(0.35 + speedErr / 220.0);
    } else if (speedErr > -340.0) {
      throttle = 0.0;
    } else {
      throttle = -1.0;
    }

    if (stopAtTarget && dist < 150.0) {
      boost = false;
      if (fwdSpeed > 240.0) throttle = -0.8;
    }

    return {
      throttle: throttle, steer: steer,
      pitch: 0.0, yaw: 0.0, roll: 0.0,
      jump: false, boost: boost, handbrake: handbrake
    };
  }

  // --- 9. Air Recovery Controller ---
  function airRecovery(car) {
    var vx = car.vel[0], vy = car.vel[1];
    var hSpd = Math.sqrt(vx * vx + vy * vy);
    var tfx, tfy;
    if (hSpd > 140.0) {
      tfx = vx / hSpd; tfy = vy / hSpd;
    } else {
      var fl = Math.sqrt(car.forward[0] * car.forward[0] + car.forward[1] * car.forward[1]) + 1e-6;
      tfx = car.forward[0] / fl; tfy = car.forward[1] / fl;
    }
    var att = aimOrientation(car, tfx, tfy, -0.05, 0.0, 0.0, 1.0, 1.0);
    var stuckRoof = (car.pos[2] < 55.0 && car.up[2] < 0.25 && Math.abs(car.vel[2]) < 45.0);
    return {
      throttle: 1.0, steer: 0.0,
      pitch: att.pitch, yaw: att.yaw, roll: att.roll,
      jump: stuckRoof,
      boost: false,
      handbrake: (car.pos[2] < 75.0 && car.vel[2] < 0.0)
    };
  }

  // --- 10. Shot Target Selector ---
  function pickShotTarget(ballX, ballY, teamSign, opponents) {
    var goalY = teamSign * (FIELD_Y + 140.0);
    var candidates = [-620.0, -310.0, 0.0, 310.0, 620.0];
    var bestX = clamp(ballX * 0.30, -520.0, 520.0);
    var bestScore = -1e9;

    for (var i = 0; i < candidates.length; i++) {
      var gx = candidates[i];
      var dx = gx - ballX, dy = goalY - ballY;
      var len = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      var ux = dx / len, uy = dy / len;

      var angleScore = Math.abs(uy) * 650.0 - Math.abs(gx - ballX * 0.20) * 0.14;
      var minBlock = 2000.0;
      for (var j = 0; j < opponents.length; j++) {
        var op = opponents[j];
        if (op.is_demoed) continue;
        var ox = op.pos[0] - ballX, oy = op.pos[1] - ballY;
        var proj = ox * ux + oy * uy;
        if (proj > 0.0 && proj < len + 300.0) {
          var perp = Math.abs(ox * (-uy) + oy * ux);
          if (perp < minBlock) minBlock = perp;
        }
      }
      var score = angleScore + Math.min(minBlock, 1250.0) * 1.2;
      if (score > bestScore) {
        bestScore = score;
        bestX = gx;
      }
    }
    return { x: bestX, y: goalY };
  }

  // --- 11. Wall-Safe Strike / Clear Trajectory Planner ---
  function computeStrikePlan(car, hit, goalX, goalY, teamSign, isClear, timeMargin) {
    var bpx = hit.x, bpy = hit.y;
    var sdx = goalX - bpx, sdy = goalY - bpy;
    var sLen = Math.sqrt(sdx * sdx + sdy * sdy) + 1e-6;
    var sux = sdx / sLen, suy = sdy / sLen;

    var contactX = bpx - sux * (BALL_R + 28.0);
    var contactY = bpy - suy * (BALL_R + 28.0);

    var c2bx = bpx - car.pos[0], c2by = bpy - car.pos[1];
    var c2bDist = Math.sqrt(c2bx * c2bx + c2by * c2by) + 1e-6;
    var cux = c2bx / c2bDist, cuy = c2by / c2bDist;

    var rx = car.pos[0] - bpx, ry = car.pos[1] - bpy;
    var alongDist = rx * sux + ry * suy;
    var perpDist = rx * (-suy) + ry * sux;
    var absPerp = Math.abs(perpDist);

    var align = cux * sux + cuy * suy;
    var contested = (timeMargin < 0.45);

    // Shrink approach offset near walls/backwalls so we never drive into a wall or own goal!
    var nearBackWall = (Math.abs(bpy) > FIELD_Y - 1050.0);
    var nearSideWall = (Math.abs(bpx) > FIELD_X - 800.0);
    var wallShrink = (nearBackWall || nearSideWall) ? 0.35 : 1.0;

    var targetX, targetY;
    if (alongDist > 55.0 && c2bDist < 1250.0) {
      var sideSign = (perpDist >= 0.0) ? 1.0 : -1.0;
      var px = -suy * sideSign, py = sux * sideSign;
      var swingBack = (contested ? 200.0 : 300.0) * wallShrink;
      var swingOut = (contested ? 240.0 : 290.0);
      targetX = bpx - sux * swingBack + px * swingOut;
      targetY = bpy - suy * swingBack + py * swingOut;
    } else {
      var offsetMult = (contested ? 0.24 : (isClear ? 0.45 : 0.75)) * wallShrink;
      var offsetDist = absPerp < 105.0 ? 0.0 : Math.min(c2bDist * 0.46, (absPerp - 55.0) * offsetMult);
      if (contested && align > 0.25) offsetDist *= 0.25;
      targetX = contactX - sux * offsetDist;
      targetY = contactY - suy * offsetDist;
    }

    // Clamp target strictly inside pitch (unless ball itself is in goal mouth)
    targetX = clamp(targetX, -FIELD_X + 200.0, FIELD_X - 200.0);
    var ballInMouth = (Math.abs(bpy) > FIELD_Y - 160.0 && Math.abs(bpx) < GOAL_HW - 80.0);
    if (!ballInMouth) {
      targetY = clamp(targetY, -FIELD_Y + 210.0, FIELD_Y - 210.0);
    }

    var distToTarget = dist2D(car.pos[0], car.pos[1], targetX, targetY);
    var desiredSpeed = CAR_MAX_SPEED;
    var waitingForHighBall = (bz[Math.min(5, PRED_N - 1)] > 235.0 && hit.time > 0.35);
    if (hit.time > 0.12 && !contested) {
      var reqSpd = distToTarget / Math.max(0.08, hit.time);
      if (waitingForHighBall) {
        desiredSpeed = clamp(reqSpd * 1.06, 550.0, CAR_MAX_SPEED);
      } else {
        desiredSpeed = clamp(reqSpd * 1.38, 1450.0, CAR_MAX_SPEED);
      }
    }

    var f = car.forward;
    var fl = Math.sqrt(f[0] * f[0] + f[1] * f[1]) + 1e-6;
    var fx = f[0] / fl, fy = f[1] / fl;
    var facingBall = (fx * cux + fy * cuy);
    var curSpd = Math.sqrt(car.vel[0] * car.vel[0] + car.vel[1] * car.vel[1]);

    var liveDist = dist2D(car.pos[0], car.pos[1], bx[0], by[0]);
    var relVx = car.vel[0] - bvx[0], relVy = car.vel[1] - bvy[0];
    var closingSpd = (relVx * (bx[0] - car.pos[0]) + relVy * (by[0] - car.pos[1])) / (liveDist + 1e-6);
    var ttc = closingSpd > 240.0 ? (liveDist - 125.0) / closingSpd : 9.9;

    var contactTick = clamp(Math.round(Math.max(0.06, ttc) / DT), 1, 8);
    var futureZ = bz[contactTick];
    var holdTicks = clamp(Math.round((futureZ - 95.0) / 26.0), 1, 4);

    var maxDodgeZ = (!isClear && !contested && bpy * teamSign > 1200.0) ? 185.0 : 235.0;

    var canDodge = (
      car.on_ground &&
      car.has_flip &&
      liveDist < 430.0 &&
      ttc > 0.0 && ttc < (0.15 + holdTicks * DT) &&
      futureZ <= maxDodgeZ &&
      align > (isClear ? 0.12 : (contested ? 0.22 : 0.58)) &&
      facingBall > 0.80 &&
      curSpd > 500.0
    );

    // Role 1 boost discipline: preserve ~18 boost on uncontested cruises / waiting for high falling ball!
    var boostReserveOK = contested || isClear || (car.boost > 18.0) || (curSpd < 1380.0);
    var allowBoost = !waitingForHighBall && boostReserveOK && (align > 0.0 || distToTarget > 500.0 || contested);

    return {
      targetX: targetX,
      targetY: targetY,
      desiredSpeed: desiredSpeed,
      canDodge: canDodge,
      holdTicks: holdTicks,
      dodgeDirX: sux,
      dodgeDirY: suy,
      align: align,
      allowBoost: allowBoost
    };
  }

  // --- 12. Deterministic Shared-State 3v3 Role Assignment ---
  function assignRoles(obs, pred, teamSign) {
    var myTeam = obs.my_team;
    var mates = [];
    var opps = [];
    for (var i = 0; i < obs.cars.length; i++) {
      var c = obs.cars[i];
      if (c.team === myTeam) mates.push(c);
      else opps.push(c);
    }
    mates.sort(function (a, b) { return a.id - b.id; });

    var ownGoalY = -teamSign * FIELD_Y;

    var ballAtCenter = (Math.abs(obs.ball.pos[0]) < 25.0 && Math.abs(obs.ball.pos[1]) < 25.0 &&
                        Math.abs(obs.ball.vel[0]) < 15.0 && Math.abs(obs.ball.vel[1]) < 15.0);
    var isKickoff = obs.is_kickoff_pause || ballAtCenter;

    var minOppETA = 9.9;
    for (var o = 0; o < opps.length; o++) {
      if (opps[o].is_demoed) continue;
      var oEta = estimateGroundETA(opps[o], bx[10], by[10]);
      if (oEta < minOppETA) minOppETA = oEta;
    }

    var roles = {};
    if (mates.length === 1) {
      roles[mates[0].id] = "first";
      return {
        roles: roles, isKickoff: isKickoff, mates: mates, opps: opps,
        firstId: mates[0].id, firstCar: mates[0],
        firstDist: dist2D(mates[0].pos[0], mates[0].pos[1], bx[0], by[0]),
        ownThreat: (pred.goalTeam === teamSign && pred.goalTick > 0),
        minOppETA: minOppETA, firstCanSave: true
      };
    }

    if (isKickoff) {
      var koList = mates.map(function (c) {
        var d = dist2D(c.pos[0], c.pos[1], 0.0, 0.0);
        var tie = -c.pos[0] * teamSign * 0.005;
        return { car: c, score: (c.is_demoed ? 1e6 : d + tie) };
      });
      koList.sort(function (a, b) { return a.score - b.score; });
      roles[koList[0].car.id] = "first";
      if (koList.length > 1) roles[koList[1].car.id] = "second";
      if (koList.length > 2) roles[koList[2].car.id] = "third";
      return {
        roles: roles, isKickoff: true, mates: mates, opps: opps,
        firstId: koList[0].car.id, firstCar: koList[0].car,
        firstDist: dist2D(koList[0].car.pos[0], koList[0].car.pos[1], 0.0, 0.0),
        ownThreat: false, minOppETA: minOppETA, firstCanSave: true
      };
    }

    var ownThreat = (pred.goalTeam === teamSign && pred.goalTick > 0);
    var scored = [];

    for (var m = 0; m < mates.length; m++) {
      var mc = mates[m];
      if (mc.is_demoed) {
        scored.push({ car: mc, score: 1e6, eta: 99.0, goalDist: 9999.0, canSave: false });
        continue;
      }

      var intercept = ownThreat
        ? findGroundIntercept(mc, 290.0, 0, Math.max(1, pred.goalTick - 1))
        : findGroundIntercept(mc, 225.0, 0);
      var eta = intercept.eta;
      var canSave = false;

      if (ownThreat) {
        canSave = intercept.reachable && (intercept.tick < pred.goalTick);
        var glTick = Math.max(1, pred.goalTick - 2);
        var glEta = estimateGroundETA(mc, bx[glTick], by[glTick]);
        if (glEta <= glTick * DT + 0.08) {
          canSave = true;
          if (glEta < eta) eta = glEta;
        }
        if (pred.goalZ > 220.0 && mc.boost >= 20.0) {
          var asv = planAerial(mc, teamSign, 200.0, 680.0, pred.goalTick * DT, true);
          if (asv && asv.ready && asv.tick < pred.goalTick) {
            canSave = true;
            if (asv.time < eta) eta = asv.time;
          }
        }
      } else if (bz[10] > 320.0 && mc.boost >= 26.0) {
        var aer = planAerial(mc, teamSign, 320.0, 1200.0, 1.85, false);
        if (aer && aer.ready && aer.time + 0.14 < eta) {
          eta = aer.time + 0.14;
        }
      }

      // Balanced wrong-side penalty (allows close wing pressure without abandoning ball!)
      var carBehindBall = (intercept.y - mc.pos[1]) * teamSign;
      var wrongSidePen = 0.0;
      if (carBehindBall < -140.0) {
        var isWide = (Math.abs(intercept.x) > 2200.0);
        var basePen = isWide ? 0.55 : 0.78;
        wrongSidePen = basePen + Math.min(0.65, (-carBehindBall) / 1800.0);
        if (ownThreat) wrongSidePen += 1.5;
      }

      var dx = intercept.x - mc.pos[0], dy = intercept.y - mc.pos[1];
      var d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      var f = mc.forward;
      var fl = Math.sqrt(f[0] * f[0] + f[1] * f[1]) + 1e-6;
      var facingDot = (dx * f[0] + dy * f[1]) / (d * fl);
      var facePen = (1.0 - facingDot) * 0.24;

      var velToward = (mc.vel[0] * dx + mc.vel[1] * dy) / d;
      var momBonus = -clamp(velToward / 2200.0, -0.25, 0.45) * 0.35;

      var boostPen = mc.boost < 12.0 ? 0.20 : (mc.boost < 28.0 ? 0.07 : 0.0);
      var airPen = (!mc.on_ground && mc.pos[2] > 180.0 && dist3D(mc.pos[0], mc.pos[1], mc.pos[2], bx[6], by[6], bz[6]) > 850.0) ? 0.70 : 0.0;
      var wallPen = (mc.on_ground && mc.pos[2] > 180.0 && dist3D(mc.pos[0], mc.pos[1], mc.pos[2], bx[0], by[0], bz[0]) > 650.0) ? 0.90 : 0.0;

      var threatScore = ownThreat ? (canSave ? -5.0 : 0.0) : 0.0;
      var totalScore = threatScore + eta + wrongSidePen + facePen + momBonus + boostPen + airPen + wallPen + mc.id * 1e-4;
      var distToOwnGoal = dist2D(mc.pos[0], mc.pos[1], 0.0, ownGoalY);

      scored.push({
        car: mc, score: totalScore, eta: eta,
        goalDist: distToOwnGoal, canSave: canSave, intercept: intercept
      });
    }

    scored.sort(function (a, b) { return a.score - b.score; });
    roles[scored[0].car.id] = "first";

    if (scored.length === 2) {
      roles[scored[1].car.id] = "third";
    } else if (scored.length >= 3) {
      var cA = scored[1], cB = scored[2];
      var aThird = cA.car.is_demoed ? 1e6 : (cA.goalDist - cA.car.boost * 4.0);
      var bThird = cB.car.is_demoed ? 1e6 : (cB.goalDist - cB.car.boost * 4.0);
      if (aThird <= bThird) {
        roles[cA.car.id] = "third";
        roles[cB.car.id] = "second";
      } else {
        roles[cB.car.id] = "third";
        roles[cA.car.id] = "second";
      }
    }

    return {
      roles: roles, isKickoff: false, mates: mates, opps: opps,
      firstId: scored[0].car.id, firstCar: scored[0].car,
      firstDist: dist2D(scored[0].car.pos[0], scored[0].car.pos[1], bx[0], by[0]),
      firstCanSave: scored[0].canSave,
      ownThreat: ownThreat,
      minOppETA: minOppETA
    };
  }

  // --- 13. Main Bot Controller ---
  var bot = {
    reset: function (meta) {
      this.meta = meta || {};
      this.maneuver = null;
      this.boostPadId = -1;
    },

    step: function (obs) {
      var me = null;
      for (var i = 0; i < obs.cars.length; i++) {
        if (obs.cars[i].id === obs.my_car_id) { me = obs.cars[i]; break; }
      }
      if (!me || me.is_demoed) {
        this.maneuver = null;
        this.boostPadId = -1;
        return {
          controls: { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false },
          intent: { role: "demoed", label: "Respawning" }
        };
      }

      var teamSign = (obs.my_team === "blue") ? 1.0 : -1.0;
      var ownGoalY = -teamSign * FIELD_Y;
      var oppGoalY = teamSign * FIELD_Y;

      var pred = predictBall(obs.ball);
      var team = assignRoles(obs, pred, teamSign);
      var myRole = team.roles[me.id] || "first";
      var isDrill = (this.meta && this.meta.mode === "drill") || (team.mates.length === 1);

      if (obs.is_kickoff_pause) {
        this.maneuver = null;
        this.boostPadId = -1;
        return {
          controls: { throttle: 1.0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false },
          intent: { role: myRole, label: "Kickoff ready" }
        };
      }

      // Clear big-pad lock if we became 1st man, got boost, or goal threat arose
      if (myRole === "first" || me.boost >= 82.0 || team.ownThreat) {
        this.boostPadId = -1;
      }

      // === EXECUTE ONGOING MANEUVERS ===
      if (this.maneuver) {
        var m = this.maneuver;
        var elapsed = obs.tick - m.startTick;

        if (m.kind === "dodge") {
          if (elapsed > m.holdTicks + 20 || (elapsed > m.holdTicks + 7 && me.on_ground)) {
            this.maneuver = null;
          } else if (elapsed < m.holdTicks) {
            return {
              controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: m.boostBefore, handbrake: false },
              intent: { role: myRole, label: "Dodge jump" }
            };
          } else if (elapsed === m.holdTicks) {
            return {
              controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: false, handbrake: false },
              intent: { role: myRole, label: "Dodge release" }
            };
          } else if (elapsed <= m.holdTicks + 2) {
            var ddx = m.dx, ddy = m.dy;
            if (m.isShot) {
              var lbx = bx[1] - me.pos[0], lby = by[1] - me.pos[1];
              var lbl = Math.sqrt(lbx * lbx + lby * lby) + 1e-6;
              if (lbl < 360.0) {
                ddx = (lbx / lbl) * 0.72 + m.dx * 0.28;
                ddy = (lby / lbl) * 0.72 + m.dy * 0.28;
              }
            }
            var F = me.forward, R = me.right;
            var fl = Math.sqrt(F[0] * F[0] + F[1] * F[1]) + 1e-6;
            var rl = Math.sqrt(R[0] * R[0] + R[1] * R[1]) + 1e-6;
            var df = (ddx * F[0] + ddy * F[1]) / fl;
            var dr = (ddx * R[0] + ddy * R[1]) / rl;
            var mag = Math.sqrt(df * df + dr * dr) + 1e-6;
            df /= mag; dr /= mag;
            return {
              controls: {
                throttle: 1.0, steer: 0.0,
                pitch: clamp1(-df),
                yaw: clamp1(dr),
                roll: 0.0,
                jump: true,
                boost: false,
                handbrake: false
              },
              intent: { role: myRole, label: "Dodge flip!" }
            };
          } else {
            return { controls: airRecovery(me), intent: { role: myRole, label: "Dodge recover" } };
          }
        }

        // Fast Aerial Execution — STRICTLY MONOTONIC targetTick!
        if (m.kind === "aerial") {
          var ticksLeft = m.targetTick - obs.tick;
          var tRem = ticksLeft * DT;
          var idx = clamp(ticksLeft, 0, PRED_N - 1);
          var tx = bx[idx], ty = by[idx], tz = bz[idx];
          var drift = dist3D(tx, ty, tz, m.origX, m.origY, m.origZ);

          var abort = (elapsed > 90) ||
                      (tRem < -0.10) ||
                      (elapsed > 8 && me.on_ground) ||
                      (drift > 420.0) ||
                      (!isDrill && myRole !== "first" && !team.ownThreat) ||
                      (me.boost < 1.0 && tz > me.pos[2] + 220.0 && tRem > 0.25);

          if (abort) {
            this.maneuver = null;
          } else {
            var gdx = clamp(tx * 0.35, -500.0, 500.0) - tx;
            var gdy = oppGoalY - ty;
            var gd = Math.sqrt(gdx * gdx + gdy * gdy) + 1e-6;
            var aimX = tx - (gdx / gd) * 32.0;
            var aimY = ty - (gdy / gd) * 32.0;
            var aimZ = tz - 10.0;

            var tEff = Math.max(0.08, tRem);
            var rx = aimX - me.pos[0] - me.vel[0] * tEff;
            var ry = aimY - me.pos[1] - me.vel[1] * tEff;
            var rz = aimZ - me.pos[2] - me.vel[2] * tEff - 0.5 * GRAV_Z * tEff * tEff;

            var ax = 2.0 * rx / (tEff * tEff);
            var ay = 2.0 * ry / (tEff * tEff);
            var az = 2.0 * rz / (tEff * tEff);
            var aMag = Math.sqrt(ax * ax + ay * ay + az * az) + 1e-6;

            var dfx, dfy, dfz;
            if (tRem < 0.22 || aMag < 100.0) {
              var bdx = tx - me.pos[0], bdy = ty - me.pos[1], bdz = tz - me.pos[2];
              var bd = Math.sqrt(bdx * bdx + bdy * bdy + bdz * bdz) + 1e-6;
              dfx = bdx / bd; dfy = bdy / bd; dfz = bdz / bd;
            } else {
              dfx = ax / aMag; dfy = ay / aMag; dfz = az / aMag;
            }

            if (elapsed < 5) {
              var att0 = aimOrientation(me, dfx, dfy, dfz, 0.0, 0.0, 1.0, 0.35);
              return {
                controls: {
                  throttle: 1.0, steer: 0.0,
                  pitch: att0.pitch, yaw: att0.yaw, roll: att0.roll,
                  jump: true,
                  boost: (att0.alignDot > 0.35 && me.boost > 1.0),
                  handbrake: false
                },
                intent: { role: myRole, label: "Aerial takeoff" }
              };
            } else if (m.useDoubleJump && elapsed === 5) {
              return {
                controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: (me.boost > 1.0), handbrake: false },
                intent: { role: myRole, label: "Aerial prep DJ" }
              };
            } else if (m.useDoubleJump && elapsed === 6 && me.has_flip) {
              return {
                controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: (me.boost > 1.0), handbrake: false },
                intent: { role: myRole, label: "Aerial DJ!" }
              };
            } else {
              var att = aimOrientation(me, dfx, dfy, dfz, 0.0, 0.0, 1.0, 0.30);
              var needBoost = (aMag > 125.0) && (att.alignDot > 0.65) && (me.boost > 0.5);
              if (tRem < 0.28 && att.alignDot > 0.72 && aMag > 80.0 && me.boost > 0.5) needBoost = true;
              return {
                controls: {
                  throttle: 1.0, steer: 0.0,
                  pitch: att.pitch, yaw: att.yaw, roll: att.roll,
                  jump: false,
                  boost: needBoost,
                  handbrake: false
                },
                intent: { role: myRole, label: "Aerial fly" }
              };
            }
          }
        }
      }

      // === AIRBORNE RECOVERY ===
      if (!me.on_ground) {
        return { controls: airRecovery(me), intent: { role: myRole, label: "Air recovery" } };
      }

      // === KICKOFF LOGIC (Solid 50/50 diagonal + blazing center + forward-facing guard!) ===
      if (team.isKickoff) {
        if (myRole === "first") {
          var distBall = dist2D(me.pos[0], me.pos[1], 0.0, 0.0);
          var spdK = Math.sqrt(me.vel[0] * me.vel[0] + me.vel[1] * me.vel[1]);
          var isDiag = (Math.abs(me.pos[0]) > 700.0);

          var koTargetX = 0.0;
          var koTargetY = -teamSign * 50.0;

          if (isDiag) {
            // Diagonal: drive straight over pad (±1788, ∓2300), curve slightly goal-side -> rock-solid 50/50 dodge!
            if (distBall > 2820.0) {
              koTargetX = sign(me.pos[0]) * 1788.0;
              koTargetY = -teamSign * 2300.0;
            } else if (distBall > 900.0) {
              koTargetX = 0.0;
              koTargetY = -teamSign * 140.0;
            }
          } else {
            // Off-center / far-center: align cleanly down x=0 over (0, ∓2816) pad!
            if (distBall > 2850.0) {
              koTargetX = 0.0;
              koTargetY = -teamSign * 2816.0;
            }
          }

          // Final centered dodge through ball center toward opponent goal!
          if (distBall < 450.0 && me.has_flip) {
            var kdx = -me.pos[0] * 0.85, kdy = -me.pos[1] + teamSign * 80.0;
            var kd = Math.sqrt(kdx * kdx + kdy * kdy) + 1e-6;
            this.maneuver = { kind: "dodge", startTick: obs.tick, holdTicks: 2, dx: kdx / kd, dy: kdy / kd, boostBefore: true, isShot: true };
            return {
              controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: true, handbrake: false },
              intent: { role: "first", label: "Kickoff flip" }
            };
          }

          // Mid-run speed-flip ONLY on center spawns (far enough to land cleanly before final dodge!)
          if (!isDiag && distBall > 2050.0 && distBall < 3200.0 && spdK > 1000.0 && Math.abs(me.pos[0]) < 60.0 && Math.abs(me.vel[0]) < 65.0 && me.has_flip) {
            var bdxK = 0.0 - me.pos[0], bdyK = (-teamSign * 30.0) - me.pos[1];
            var bdK = Math.sqrt(bdxK * bdxK + bdyK * bdyK) + 1e-6;
            var fkl = Math.sqrt(me.forward[0] * me.forward[0] + me.forward[1] * me.forward[1]) + 1e-6;
            var ballAlign = (bdxK * me.forward[0] + bdyK * me.forward[1]) / (bdK * fkl);
            if (ballAlign > 0.996) {
              this.maneuver = { kind: "dodge", startTick: obs.tick, holdTicks: 2, dx: bdxK / bdK, dy: bdyK / bdK, boostBefore: true, isShot: false };
              return {
                controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: true, handbrake: false },
                intent: { role: "first", label: "Kickoff speedflip" }
              };
            }
          }

          return { controls: driveToPoint(me, koTargetX, koTargetY, CAR_MAX_SPEED, true, false, false), intent: { role: "first", label: "Kickoff boost" } };
        } else if (myRole === "second") {
          // Cheat smoothly up center line grabbing center small pads
          return { controls: driveToPoint(me, 0.0, -teamSign * 1700.0, 1320.0, false, false, true), intent: { role: "second", label: "Kickoff cheat" } };
        } else {
          // 3rd man on kickoff: ALWAYS face forward toward ball, NEVER turn backwards!
          var myYfromOwn = (me.pos[1] - ownGoalY) * teamSign;
          if (myYfromOwn < 850.0) {
            // Far-center goalie spawn (0, ∓4608): inch forward over (0, ∓4240) pad (+12 boost) and hold facing ball!
            return { controls: driveToPoint(me, 0.0, ownGoalY + teamSign * 880.0, 820.0, false, false, true), intent: { role: "third", label: "Kickoff guard" } };
          } else {
            // Off-center spawn (no far goalie): stay facing ball near (0, ∓3700) without turning around!
            return { controls: driveToPoint(me, 0.0, -teamSign * 3600.0, 450.0, false, false, true), intent: { role: "third", label: "Kickoff hold" } };
          }
        }
      }

      // === EMERGENCY SAVE OVERRIDE FOR ROLE 3 ===
      var emergencySave = (myRole === "third" && team.ownThreat && pred.goalTick <= 48 && !team.firstCanSave);

      // === ROLE 1: ATTACK / CHALLENGE / SAVE / AERIAL ===
      if (myRole === "first" || emergencySave) {
        if (team.ownThreat) {
          if (pred.goalZ > 240.0) {
            var aerSave = planAerial(me, teamSign, 200.0, 680.0, Math.max(0.5, pred.goalTick * DT), true);
            if (aerSave && aerSave.ready && aerSave.tick < pred.goalTick) {
              this.maneuver = {
                kind: "aerial", startTick: obs.tick, targetTick: obs.tick + aerSave.tick,
                origX: aerSave.bx, origY: aerSave.by, origZ: aerSave.bz,
                useDoubleJump: aerSave.useDoubleJump
              };
              return {
                controls: { throttle: 1.0, steer: 0.0, pitch: 0.6, yaw: 0.0, roll: 0.0, jump: true, boost: true, handbrake: false },
                intent: { role: myRole, label: "Aerial save!" }
              };
            }
          }
          var saveHit = findGroundIntercept(me, 290.0, 0, Math.max(1, pred.goalTick - 1));
          if (!saveHit.reachable || saveHit.tick >= pred.goalTick) {
            var gTick = Math.max(1, pred.goalTick - 2);
            saveHit = { tick: gTick, time: gTick * DT, x: bx[gTick], y: by[gTick], z: bz[gTick], vx: bvx[gTick], vy: bvy[gTick], vz: bvz[gTick] };
          }
          var clearSide = (saveHit.x >= 0.0) ? 1.0 : -1.0;
          var clearGoalX = clearSide * 3800.0;
          var clearGoalY = saveHit.y + teamSign * 2600.0;
          var savePlan = computeStrikePlan(me, saveHit, clearGoalX, clearGoalY, teamSign, true, 0.0);

          if (pred.goalTick < 35 && savePlan.align < 0.25) {
            savePlan.targetX = saveHit.x;
            savePlan.targetY = saveHit.y - teamSign * 40.0;
            savePlan.desiredSpeed = CAR_MAX_SPEED;
            savePlan.allowBoost = true;
          }
          if (savePlan.canDodge) {
            this.maneuver = { kind: "dodge", startTick: obs.tick, holdTicks: savePlan.holdTicks, dx: savePlan.dodgeDirX, dy: savePlan.dodgeDirY, boostBefore: false, isShot: true };
            return {
              controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: false, handbrake: false },
              intent: { role: myRole, label: "Dodge save!" }
            };
          }
          return { controls: driveToPoint(me, savePlan.targetX, savePlan.targetY, savePlan.desiredSpeed, savePlan.allowBoost, false, false), intent: { role: myRole, label: "Goal save!" } };
        }

        // Ground intercept first (to compare vs aerial!)
        var hit = findGroundIntercept(me, 210.0, 0);

        // 1B. Fast Aerial Strike / Clear!
        var ballHighNow = (bz[0] > 320.0 || bz[8] > 350.0 || bz[16] > 390.0);
        var minAerBoost = isDrill ? 20.0 : 24.0;
        if (ballHighNow && me.boost >= minAerBoost) {
          var aerMinZ = isDrill ? 400.0 : 335.0;
          var aerMaxT = isDrill ? 3.0 : 1.90;
          var aerPlan = planAerial(me, teamSign, aerMinZ, 1200.0, aerMaxT, false);
          var worthAerial = isDrill || (aerPlan && (aerPlan.time < hit.time - 0.16 || bz[Math.min(18, PRED_N - 1)] > 335.0));
          if (aerPlan && worthAerial) {
            if (aerPlan.ready && (aerPlan.dotH > 0.85 || aerPlan.time < 1.15)) {
              this.maneuver = {
                kind: "aerial", startTick: obs.tick, targetTick: obs.tick + aerPlan.tick,
                origX: aerPlan.bx, origY: aerPlan.by, origZ: aerPlan.bz,
                useDoubleJump: aerPlan.useDoubleJump
              };
              return {
                controls: { throttle: 1.0, steer: 0.0, pitch: 0.6, yaw: 0.0, roll: 0.0, jump: true, boost: true, handbrake: false },
                intent: { role: "first", label: "Fast aerial!" }
              };
            } else {
              return { controls: driveToPoint(me, aerPlan.x, aerPlan.y, CAR_MAX_SPEED, true, false, false), intent: { role: "first", label: "Aerial runup" } };
            }
          }
        }

        // 1C. Aggressive Ground / Bounce Strike, Center Pass, or Clear
        var myETA = hit.eta;
        var timeMargin = team.minOppETA - myETA;

        var inOwnThird = (hit.y * teamSign < -2100.0);
        var inOwnCorner = (hit.y * teamSign < -2500.0 && Math.abs(hit.x) > 1200.0);
        var inOppCorner = (!isDrill && hit.y * teamSign > 3300.0 && Math.abs(hit.x) > 1750.0);

        var aimTarget;
        if (inOwnCorner) {
          aimTarget = { x: sign(hit.x) * 3200.0, y: oppGoalY * 0.55 };
        } else if (inOwnThird && Math.abs(hit.x) < 1200.0) {
          var clrSide = (me.pos[0] >= hit.x) ? -1.0 : 1.0;
          aimTarget = { x: clrSide * 2500.0, y: oppGoalY * 0.75 };
        } else if (inOppCorner) {
          aimTarget = { x: 0.0, y: oppGoalY - teamSign * 520.0 };
        } else {
          aimTarget = pickShotTarget(hit.x, hit.y, teamSign, team.opps);
        }

        var plan = computeStrikePlan(me, hit, aimTarget.x, aimTarget.y, teamSign, inOwnThird, timeMargin);

        var tx = plan.targetX, ty = plan.targetY;
        if (!isDrill && dist2D(me.pos[0], me.pos[1], hit.x, hit.y) > 1450.0 && me.boost < 58.0 && timeMargin > 0.25) {
          var det = applyPadDetour(me, tx, ty, obs.pads, 200.0, 0.0, 0.0);
          tx = det.x; ty = det.y;
        }

        var distToT = dist2D(me.pos[0], me.pos[1], tx, ty);
        var mySpd = Math.sqrt(me.vel[0] * me.vel[0] + me.vel[1] * me.vel[1]);
        var dtx = tx - me.pos[0], dty = ty - me.pos[1];
        var fLen = Math.sqrt(me.forward[0] * me.forward[0] + me.forward[1] * me.forward[1]) + 1e-6;
        var alignT = (dtx * me.forward[0] + dty * me.forward[1]) / ((distToT + 1e-6) * fLen);

        if (plan.canDodge) {
          this.maneuver = { kind: "dodge", startTick: obs.tick, holdTicks: plan.holdTicks, dx: plan.dodgeDirX, dy: plan.dodgeDirY, boostBefore: false, isShot: true };
          return {
            controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: false, handbrake: false },
            intent: { role: "first", label: "Power shot!" }
          };
        }

        if (distToT > 2350.0 && alignT > 0.985 && mySpd > 950.0 && mySpd < 1800.0 && me.boost < 28.0 && me.has_flip && Math.abs(bx[0]) < 3200.0) {
          this.maneuver = { kind: "dodge", startTick: obs.tick, holdTicks: 2, dx: dtx / distToT, dy: dty / distToT, boostBefore: false, isShot: false };
          return {
            controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: false, handbrake: false },
            intent: { role: "first", label: "Speed flip" }
          };
        }

        return { controls: driveToPoint(me, tx, ty, plan.desiredSpeed, plan.allowBoost, true, false), intent: { role: "first", label: inOwnThird ? "Clear" : (inOppCorner ? "Center pass" : "Strike") } };
      }

      // === ROLE 2: AGGRESSIVE REBOUND / MIDFIELD SUPPORT ===
      if (myRole === "second") {
        var fbx = bx[18], fby = by[18];
        var ballInOppHalf = (fby * teamSign > 0.0);

        var supX, supY;
        if (ballInOppHalf) {
          supX = clamp(-fbx * 0.42, -1550.0, 1550.0);
          if (Math.abs(fbx) < 600.0) supX = (me.pos[0] >= 0 ? 1050.0 : -1050.0);
          supY = clamp(fby - teamSign * 1300.0, -1800.0, 3100.0);
        } else {
          supX = clamp(-fbx * 0.35, -1550.0, 1550.0);
          supY = clamp(fby - teamSign * 1450.0, -FIELD_Y + 950.0, FIELD_Y - 950.0);
          if ((fby - supY) * teamSign < 980.0) supY = fby - teamSign * 1200.0;
        }

        if (dist2D(supX, supY, bx[0], by[0]) < 1250.0) {
          var awX = supX - bx[0], awY = supY - by[0];
          var aL = Math.sqrt(awX * awX + awY * awY) + 1e-6;
          supX = bx[0] + (awX / aL) * 1300.0;
          supY = by[0] + (awY / aL) * 1300.0;
          if ((by[0] - supY) * teamSign < 450.0) supY = by[0] - teamSign * 1280.0;
        }

        var myDistBall = dist2D(me.pos[0], me.pos[1], bx[0], by[0]);
        if (myDistBall < 900.0 && team.firstDist < 1300.0) {
          supX = clamp(-bx[0] * 0.5, -2000.0, 2000.0);
          supY = clamp(by[0] - teamSign * 1900.0, -FIELD_Y + 800.0, FIELD_Y - 800.0);
        }

        // Committed Big-Pad Collection + Small-Pad Patrol for Role 2!
        var grabbingBoost2 = false;
        if (!team.ownThreat && (me.boost < 56.0 || this.boostPadId >= 0) && fby * teamSign < 2600.0) {
          var allowOppC2 = (fby * teamSign > 1600.0);
          var bp2 = selectCommittedBigPad(this, me, supX, supY, teamSign, obs.pads, 2800.0, 3100.0, allowOppC2);
          if (bp2) {
            supX = bp2.pos[0]; supY = bp2.pos[1];
            grabbingBoost2 = true;
          }
        }
        if (!grabbingBoost2 && me.boost < 80.0) {
          var dSupNow = dist2D(me.pos[0], me.pos[1], supX, supY);
          if (dSupNow < 1050.0) {
            var sp2 = findAnchorSmallPad(me, supX, supY, obs.pads, 850.0, 1150.0);
            if (sp2) { supX = sp2.pos[0]; supY = sp2.pos[1]; grabbingBoost2 = true; }
          } else {
            var det2 = applyPadDetour(me, supX, supY, obs.pads, 460.0, 1400.0, 1150.0);
            supX = det2.x; supY = det2.y;
            if (det2.isBig) { this.boostPadId = det2.id; grabbingBoost2 = true; }
          }
        }

        var d2 = dist2D(me.pos[0], me.pos[1], supX, supY);
        var spd2 = d2 > 1100.0 ? 1900.0 : (d2 > 420.0 ? 1400.0 : 950.0);
        var urgentBack2 = (fby * teamSign < -1400.0 && (me.pos[1] - fby) * teamSign > -400.0);
        var useBoost2 = (d2 > 1300.0 && (me.boost > 72.0 || (urgentBack2 && me.boost > 24.0)));

        var mySpd2 = Math.sqrt(me.vel[0] * me.vel[0] + me.vel[1] * me.vel[1]);
        var f2l = Math.sqrt(me.forward[0] * me.forward[0] + me.forward[1] * me.forward[1]) + 1e-6;
        var al2 = ((supX - me.pos[0]) * me.forward[0] + (supY - me.pos[1]) * me.forward[1]) / ((d2 + 1e-6) * f2l);
        if (d2 > 1900.0 && al2 > 0.975 && mySpd2 > 900.0 && mySpd2 < 1850.0 && me.boost < 60.0 && me.has_flip && myDistBall > 1150.0 && Math.abs(supY) < 3800.0) {
          this.maneuver = { kind: "dodge", startTick: obs.tick, holdTicks: 2, dx: (supX - me.pos[0]) / d2, dy: (supY - me.pos[1]) / d2, boostBefore: false, isShot: false };
          return {
            controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: false, handbrake: false },
            intent: { role: "second", label: "Rotate flip" }
          };
        }

        return { controls: driveToPoint(me, supX, supY, spd2, useBoost2, false, !grabbingBoost2), intent: { role: "second", label: grabbingBoost2 ? "Big/pad grab" : "Support" } };
      }

      // === ROLE 3: DEFENSIVE ANCHOR / BACKPOST / SWEEPER ===
      var fbx3 = bx[22], fby3 = by[22];
      var ballAdv = fby3 * teamSign;
      var ancX, ancY;

      if (ballAdv > 2400.0) {
        ancX = clamp(fbx3 * 0.20, -950.0, 950.0);
        ancY = -teamSign * 650.0;
      } else if (ballAdv > 400.0) {
        ancX = clamp(-sign(fbx3) * 320.0, -620.0, 620.0);
        ancY = ownGoalY + teamSign * 2600.0;
      } else if (ballAdv > -1500.0) {
        ancX = clamp(-sign(fbx3) * 440.0, -660.0, 660.0);
        ancY = ownGoalY + teamSign * 1450.0;
      } else {
        if (Math.abs(fbx3) > 900.0) {
          ancX = clamp(fbx3 * 0.15 - sign(fbx3) * 260.0, -580.0, 580.0);
        } else {
          ancX = clamp(fbx3 * 0.45, -520.0, 520.0);
        }
        ancY = ownGoalY + teamSign * 380.0;
      }

      if (dist2D(ancX, ancY, bx[0], by[0]) < 1200.0) {
        ancX = clamp(-sign(bx[0]) * 520.0, -680.0, 680.0);
        ancY = ownGoalY + teamSign * 360.0;
      }

      // Committed Big-Pad Collection + Small-Pad Patrol for Role 3!
      var grabbingBoost3 = false;
      if (!team.ownThreat && (me.boost < 58.0 || this.boostPadId >= 0) && ballAdv > -2200.0) {
        var bp3 = selectCommittedBigPad(this, me, ancX, ancY, teamSign, obs.pads, 2900.0, 3200.0, false);
        if (bp3) {
          ancX = bp3.pos[0]; ancY = bp3.pos[1];
          grabbingBoost3 = true;
        }
      }
      if (!grabbingBoost3 && !team.ownThreat && me.boost < 80.0) {
        var dAncNow = dist2D(me.pos[0], me.pos[1], ancX, ancY);
        if (dAncNow < 1050.0 && ballAdv > -3200.0) {
          var sp3 = findAnchorSmallPad(me, ancX, ancY, obs.pads, 880.0, 1200.0);
          if (sp3) { ancX = sp3.pos[0]; ancY = sp3.pos[1]; grabbingBoost3 = true; }
        } else if (ballAdv > -2800.0) {
          var det3 = applyPadDetour(me, ancX, ancY, obs.pads, 460.0, 1400.0, 1200.0);
          ancX = det3.x; ancY = det3.y;
          if (det3.isBig) { this.boostPadId = det3.id; grabbingBoost3 = true; }
        }
      }

      var d3 = dist2D(me.pos[0], me.pos[1], ancX, ancY);
      var myDistBall3 = dist2D(me.pos[0], me.pos[1], bx[0], by[0]);

      if (d3 < 210.0 && !grabbingBoost3) {
        var faceCtrl = driveToPoint(me, bx[8], by[8], 220.0, false, false, false);
        faceCtrl.boost = false;
        var spdNow3 = Math.sqrt(me.vel[0] * me.vel[0] + me.vel[1] * me.vel[1]);
        if (spdNow3 > 220.0) faceCtrl.throttle = -0.6;
        else faceCtrl.throttle = 0.05;
        return { controls: faceCtrl, intent: { role: "third", label: "Goalie ready" } };
      }

      var spd3 = d3 > 1200.0 ? 1950.0 : (d3 > 450.0 ? 1400.0 : 950.0);
      var urgentBack3 = (ballAdv < -1200.0 && (me.pos[1] - ancY) * teamSign > 500.0);
      var boost3 = (d3 > 1200.0 && (urgentBack3 ? me.boost > 18.0 : me.boost > 72.0));

      // Safe Backpost Flip (NEVER flip straight into own goal box!)
      var safeBackFlipDist = (Math.abs(ancY) > 3800.0) ? 2650.0 : 1850.0;
      var mySpd3 = Math.sqrt(me.vel[0] * me.vel[0] + me.vel[1] * me.vel[1]);
      var f3l = Math.sqrt(me.forward[0] * me.forward[0] + me.forward[1] * me.forward[1]) + 1e-6;
      var al3 = ((ancX - me.pos[0]) * me.forward[0] + (ancY - me.pos[1]) * me.forward[1]) / ((d3 + 1e-6) * f3l);
      if (d3 > safeBackFlipDist && al3 > 0.975 && mySpd3 > 900.0 && mySpd3 < 1850.0 && me.boost < 60.0 && me.has_flip && myDistBall3 > 1200.0) {
        this.maneuver = { kind: "dodge", startTick: obs.tick, holdTicks: 2, dx: (ancX - me.pos[0]) / d3, dy: (ancY - me.pos[1]) / d3, boostBefore: false, isShot: false };
        return {
          controls: { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: false, handbrake: false },
          intent: { role: "third", label: "Backpost flip" }
        };
      }

      return {
        controls: driveToPoint(me, ancX, ancY, spd3, boost3, false, !grabbingBoost3),
        intent: { role: "third", label: grabbingBoost3 ? "Big/pad grab" : (ballAdv > 1000.0 ? "Midfield anchor" : "Backpost guard") }
      };
    }
  };

  return { bot: bot };
})();
