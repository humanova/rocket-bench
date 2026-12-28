// 3v3 Vehicular Soccer Controller (v4)
// High-pressure offense + full-height defense + calibrated spin-bounce predictor +
// two-phase aerials + goal-box escape + boost economy.

var RocketBotModule = (function () {
  "use strict";

  // Standard RocketSim constants
  var GRAV_Z = -650.0;
  var BALL_R = 91.25;
  var BALL_REST_Z = 93.15;
  var BALL_RESTIT = 0.60;
  var BALL_DRAG = 0.03;
  var FIELD_X = 4096.0;
  var FIELD_Y = 5120.0;
  var CEIL_Z = 2048.0;
  var GOAL_HALF_W = 892.755;
  var GOAL_H = 642.775;
  var CORNER_SUM = 8064.0;
  var INV_SQRT2 = 0.7071067811865475;
  var CORNER_LIMIT = CORNER_SUM - BALL_R * 1.4142135623730951;

  var MAX_CAR_SPEED = 2300.0;
  var MAX_THROTTLE_SPEED = 1410.0;
  var BOOST_ACCEL_AIR = 1058.3334;
  var BOOST_RATE = 33.333332;
  var JUMP_IMP = 291.66666;
  var JUMP_HOLD_DV = 260.0;

  // Ball prediction buffer: 120 steps @ 1/24 s = 5.0 s
  var PRED_N = 120;
  var PRED_DT = 1.0 / 24.0;
  var PRED_DRAG = Math.pow(1.0 - BALL_DRAG, PRED_DT);
  var pX = new Float64Array(PRED_N + 1);
  var pY = new Float64Array(PRED_N + 1);
  var pZ = new Float64Array(PRED_N + 1);
  var pVX = new Float64Array(PRED_N + 1);
  var pVY = new Float64Array(PRED_N + 1);
  var pVZ = new Float64Array(PRED_N + 1);
  var pT = new Float64Array(PRED_N + 1);

  // Per-sandbox mechanical maneuver state (NEVER used for team role assignment)
  var state = {
    mode: "match",
    dodgeActive: false,
    dodgeStage: 0,
    dodgeTick: 0,
    dodgeJumpTicks: 2,
    dodgePitch: -1,
    dodgeYaw: 0,
    dodgeEndTick: -100,

    aerialActive: false,
    aerialStage: 0,
    aerialTick: 0,
    aerialStartTick: 0,
    aerialTargetT: 0,
    aerialDoubleJump: true,
    aerialIsSave: false,

    stuckTicks: 0,
    unstuckUntil: -100,
    unstuckSteer: 1.0,
    lastTick: -1
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function signum(v) {
    return v < 0 ? -1.0 : 1.0;
  }

  function dist2D(ax, ay, bx, by) {
    var dx = ax - bx, dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function dist3D(ax, ay, az, bx, by, bz) {
    var dx = ax - bx, dy = ay - by, dz = az - bz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  // Canonical +Y attack frame (180-deg Z rotation for orange preserves handedness & all controls)
  function canonicalize(obs) {
    var s = obs.my_team === "orange" ? -1.0 : 1.0;
    var b = obs.ball;
    var ball = {
      x: s * b.pos[0], y: s * b.pos[1], z: b.pos[2],
      vx: s * b.vel[0], vy: s * b.vel[1], vz: b.vel[2],
      wx: s * b.ang_vel[0], wy: s * b.ang_vel[1], wz: b.ang_vel[2]
    };
    var cars = [];
    var myCar = null;
    var mates = [];
    var opps = [];
    for (var i = 0; i < obs.cars.length; i++) {
      var c = obs.cars[i];
      var vx = s * c.vel[0], vy = s * c.vel[1], vz = c.vel[2];
      var cc = {
        id: c.id,
        isMine: c.id === obs.my_car_id,
        isAlly: c.team === obs.my_team,
        x: s * c.pos[0], y: s * c.pos[1], z: c.pos[2],
        vx: vx, vy: vy, vz: vz,
        wx: s * c.ang_vel[0], wy: s * c.ang_vel[1], wz: c.ang_vel[2],
        fx: s * c.forward[0], fy: s * c.forward[1], fz: c.forward[2],
        rx: s * c.right[0], ry: s * c.right[1], rz: c.right[2],
        ux: s * c.up[0], uy: s * c.up[1], uz: c.up[2],
        boost: c.boost,
        onGround: c.on_ground,
        hasFlip: c.has_flip,
        isSupersonic: c.is_supersonic,
        isDemoed: c.is_demoed,
        demoTimer: c.demo_timer,
        speed: Math.sqrt(vx * vx + vy * vy + vz * vz),
        speed2D: Math.sqrt(vx * vx + vy * vy)
      };
      cars.push(cc);
      if (cc.isMine) myCar = cc;
      if (cc.isAlly) mates.push(cc);
      else opps.push(cc);
    }
    var pads = [];
    if (obs.pads) {
      for (var j = 0; j < obs.pads.length; j++) {
        var p = obs.pads[j];
        pads.push({
          id: p.id,
          x: s * p.pos[0], y: s * p.pos[1], z: p.pos[2],
          isBig: p.is_big,
          isActive: p.is_active,
          cooldown: p.cooldown
        });
      }
    }
    return { s: s, ball: ball, cars: cars, myCar: myCar, mates: mates, opps: opps, pads: pads };
  }

  // Exact RocketSim spin-coupled ball surface bounce
  function bounceSurface(bv, nx, ny, nz) {
    var vn = bv.vx * nx + bv.vy * ny + bv.vz * nz;
    if (vn >= 0) return;

    var vtx = bv.vx - vn * nx;
    var vty = bv.vy - vn * ny;
    var vtz = bv.vz - vn * nz;

    var cx = bv.wy * nz - bv.wz * ny;
    var cy = bv.wz * nx - bv.wx * nz;
    var cz = bv.wx * ny - bv.wy * nx;
    var sx = vtx - BALL_R * cx;
    var sy = vty - BALL_R * cy;
    var sz = vtz - BALL_R * cz;
    var sMag = Math.sqrt(sx * sx + sy * sy + sz * sz);

    var jn = -(1.0 + BALL_RESTIT) * vn;
    bv.vx += jn * nx;
    bv.vy += jn * ny;
    bv.vz += jn * nz;

    if (sMag > 1e-3) {
      var ratio = Math.min(1.0, 0.35 * (1.0 + BALL_RESTIT) * (-vn) / (0.2857 * sMag));
      var damp = 0.2857 * ratio;
      var dvx = -damp * sx;
      var dvy = -damp * sy;
      var dvz = -damp * sz;
      bv.vx += dvx;
      bv.vy += dvy;
      bv.vz += dvz;
      var invR = 2.5 / BALL_R;
      bv.wx += invR * (ny * dvz - nz * dvy);
      bv.wy += invR * (nz * dvx - nx * dvz);
      bv.wz += invR * (nx * dvy - ny * dvx);
    }
  }

  function predictBall(ball) {
    var x = ball.x, y = ball.y, z = ball.z;
    var bv = { vx: ball.vx, vy: ball.vy, vz: ball.vz, wx: ball.wx, wy: ball.wy, wz: ball.wz };
    var dt = PRED_DT;
    var goalSide = 0;
    var goalIdx = -1;
    var goalTime = 99.0;
    var goalX = 0, goalZ = 0;
    var wallX = FIELD_X - BALL_R;
    var wallY = FIELD_Y - BALL_R;
    var ceilZ = CEIL_Z - BALL_R;

    pX[0] = x; pY[0] = y; pZ[0] = z;
    pVX[0] = bv.vx; pVY[0] = bv.vy; pVZ[0] = bv.vz;
    pT[0] = 0.0;

    var atRest = (Math.abs(bv.vx) < 0.5 && Math.abs(bv.vy) < 0.5 && Math.abs(bv.vz) < 0.5 && z <= BALL_REST_Z + 2.0);

    for (var i = 1; i <= PRED_N; i++) {
      if (!atRest) {
        var vzNext = bv.vz + GRAV_Z * dt;
        x += bv.vx * dt;
        y += bv.vy * dt;
        z += 0.5 * (bv.vz + vzNext) * dt;
        bv.vz = vzNext;

        bv.vx *= PRED_DRAG;
        bv.vy *= PRED_DRAG;
        bv.vz *= PRED_DRAG;

        if (z < BALL_REST_Z) {
          z = BALL_REST_Z;
          if (bv.vz < -45.0) {
            bounceSurface(bv, 0.0, 0.0, 1.0);
          } else {
            bv.vz = 0.0;
            bv.vx *= 0.996;
            bv.vy *= 0.996;
            bv.wx = -bv.vy / BALL_R;
            bv.wy = bv.vx / BALL_R;
          }
        } else if (z > ceilZ) {
          z = ceilZ;
          if (bv.vz > 0) bounceSurface(bv, 0.0, 0.0, -1.0);
        }

        if (x > wallX) {
          x = wallX;
          if (bv.vx > 0) bounceSurface(bv, -1.0, 0.0, 0.0);
        } else if (x < -wallX) {
          x = -wallX;
          if (bv.vx < 0) bounceSurface(bv, 1.0, 0.0, 0.0);
        }

        if (y > wallY) {
          if (Math.abs(x) < GOAL_HALF_W - 20.0 && z < GOAL_H - 20.0) {
            if (goalSide === 0 && y > FIELD_Y - 15.0) {
              goalSide = 1; goalIdx = i; goalTime = i * dt; goalX = x; goalZ = z;
            }
            if (y > FIELD_Y + 750.0) { y = FIELD_Y + 750.0; bv.vy = 0; }
          } else {
            y = wallY;
            if (bv.vy > 0) bounceSurface(bv, 0.0, -1.0, 0.0);
          }
        } else if (y < -wallY) {
          if (Math.abs(x) < GOAL_HALF_W - 20.0 && z < GOAL_H - 20.0) {
            if (goalSide === 0 && y < -FIELD_Y + 15.0) {
              goalSide = -1; goalIdx = i; goalTime = i * dt; goalX = x; goalZ = z;
            }
            if (y < -FIELD_Y - 750.0) { y = -FIELD_Y - 750.0; bv.vy = 0; }
          } else {
            y = -wallY;
            if (bv.vy < 0) bounceSurface(bv, 0.0, 1.0, 0.0);
          }
        }

        var absSum = Math.abs(x) + Math.abs(y);
        if (absSum > CORNER_LIMIT && Math.abs(x) > GOAL_HALF_W) {
          var sx = x >= 0 ? 1.0 : -1.0;
          var sy = y >= 0 ? 1.0 : -1.0;
          var nx = -sx * INV_SQRT2;
          var ny = -sy * INV_SQRT2;
          var pen = (absSum - CORNER_LIMIT) * INV_SQRT2;
          x += nx * pen;
          y += ny * pen;
          bounceSurface(bv, nx, ny, 0.0);
        }
      }

      pX[i] = x; pY[i] = y; pZ[i] = z;
      pVX[i] = bv.vx; pVY[i] = bv.vy; pVZ[i] = bv.vz;
      pT[i] = i * dt;
    }

    return { goalSide: goalSide, goalIdx: goalIdx, goalTime: goalTime, goalX: goalX, goalZ: goalZ };
  }

  function estimateGroundETA(car, tx, ty) {
    if (car.isDemoed) return 3.5 + car.demoTimer;
    var dx = tx - car.x;
    var dy = ty - car.y;
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 100.0) return 0.05;
    var ux = dx / dist, uy = dy / dist;

    var hfl = Math.sqrt(car.fx * car.fx + car.fy * car.fy);
    var hfx = hfl > 0.01 ? car.fx / hfl : 0.0;
    var hfy = hfl > 0.01 ? car.fy / hfl : 1.0;

    var cosA = clamp(hfx * ux + hfy * uy, -1.0, 1.0);
    var angle = Math.acos(cosA);

    var turnTime = angle > 0.25 ? (angle - 0.15) * 0.34 : 0.0;
    var vAlong = car.vx * ux + car.vy * uy;
    if (angle > 1.2) vAlong = Math.min(vAlong, 200.0);
    if (vAlong < 0) vAlong = vAlong * 0.4;

    var maxSpd = car.boost > 18 ? Math.min(MAX_CAR_SPEED, 1410.0 + car.boost * 14.0) : 1410.0;
    if (vAlong > maxSpd) maxSpd = Math.min(MAX_CAR_SPEED, vAlong);
    var avgAccel = car.boost > 12 ? 1550.0 : 950.0;

    var dv = Math.max(0.0, maxSpd - Math.max(0.0, vAlong));
    var tAccel = dv / avgAccel;
    var dAccel = Math.max(0.0, vAlong) * tAccel + 0.5 * avgAccel * tAccel * tAccel;

    var travelTime;
    if (dAccel >= dist) {
      var v0 = Math.max(0.0, vAlong);
      travelTime = (-v0 + Math.sqrt(v0 * v0 + 2.0 * avgAccel * dist)) / avgAccel;
    } else {
      travelTime = tAccel + (dist - dAccel) / Math.max(900.0, maxSpd);
    }

    var airPen = car.onGround ? 0.0 : (0.18 + Math.max(0.0, car.z - 60.0) / 1400.0);
    return turnTime + travelTime + airPen;
  }

  function checkAerialFromState(cx, cy, cz, vx, vy, vz, boost, onGround, hasFlip, tx, ty, tz, tAir, useDoubleJump) {
    if (tAir < 0.25 || tAir > 2.30) return -1;
    var dz = tz - cz;
    if (dz < 180.0 && onGround) return -1;

    var startVz = vz;
    var tFly = tAir;
    if (onGround) {
      startVz += JUMP_IMP + JUMP_HOLD_DV + (useDoubleJump ? JUMP_IMP : 0.0);
      tFly = tAir - 0.12;
      if (tFly < 0.16) return -1;
    } else if (hasFlip && useDoubleJump && dz > 140.0) {
      startVz += JUMP_IMP;
    }

    var dx = tx - cx - vx * tAir;
    var dy = ty - cy - vy * tAir;
    var dzReq = dz - startVz * tAir - 0.5 * GRAV_Z * tAir * tAir;

    var invT2 = 2.0 / (tFly * tFly);
    var ax = dx * invT2;
    var ay = dy * invT2;
    var az = dzReq * invT2;
    var aMag = Math.sqrt(ax * ax + ay * ay + az * az);

    if (aMag > BOOST_ACCEL_AIR * 0.85) return -1;

    var boostNeeded = (aMag / BOOST_ACCEL_AIR) * tFly * BOOST_RATE + 9.0;
    if (boostNeeded > boost) return -1;
    return boostNeeded;
  }

  function checkTwoPhaseAerial(car, tx, ty, tz, tTotal, useDoubleJump, allowDelayed) {
    if (car.isDemoed || tTotal < 0.28 || tTotal > 2.55 || tz < 305.0 || tz > 1500.0) return null;

    var dx0 = tx - car.x, dy0 = ty - car.y;
    var dxy0 = Math.sqrt(dx0 * dx0 + dy0 * dy0) || 1.0;
    var dirX = dx0 / dxy0, dirY = dy0 / dxy0;
    var align = car.fx * dirX + car.fy * dirY;

    if (align > 0.45 || dxy0 < 220.0) {
      var bNow = checkAerialFromState(car.x, car.y, car.z, car.vx, car.vy, car.vz, car.boost, car.onGround, car.hasFlip, tx, ty, tz, tTotal, useDoubleJump);
      if (bNow >= 0) {
        return { launchNow: true, tDrive: 0.0, tAir: tTotal, boostReq: bNow };
      }
    }

    if (!allowDelayed || !car.onGround || align < 0.45 || car.boost < 36.0) return null;

    var v0 = Math.max(0.0, car.vx * dirX + car.vy * dirY);
    var driveSteps = [0.25, 0.50, 0.75, 1.05];
    for (var k = 0; k < driveSteps.length; k++) {
      var td = driveSteps[k];
      var tAir = tTotal - td;
      if (tAir < 0.45) break;

      var accel = v0 < 1410.0 ? 1750.0 : 990.0;
      var v1 = Math.min(MAX_CAR_SPEED, v0 + accel * td);
      var distDriven = 0.5 * (v0 + v1) * td;
      var boostAfter = car.boost - td * BOOST_RATE;
      if (boostAfter < 20.0) continue;

      var nx = car.x + dirX * distDriven;
      var ny = car.y + dirY * distDriven;
      var bAir = checkAerialFromState(nx, ny, 17.0, dirX * v1, dirY * v1, 0.0, boostAfter, true, true, tx, ty, tz, tAir, useDoubleJump);
      if (bAir >= 0) {
        return { launchNow: false, tDrive: td, tAir: tAir, boostReq: bAir + td * BOOST_RATE };
      }
    }
    return null;
  }

  function findIntercept(car, allowAerial, maxIdx, allowDelayedAerial) {
    var limit = maxIdx > 0 ? Math.min(maxIdx, PRED_N) : PRED_N;
    var bestGround = null;
    var bestAerial = null;

    for (var i = 1; i <= limit; i += (i < 36 ? 1 : 2)) {
      var t = pT[i];
      var bx = pX[i], by = pY[i], bz = pZ[i];

      if (bestGround === null && bz <= 245.0) {
        var eta = estimateGroundETA(car, bx, by);
        var jumpExtra = bz > 140.0 ? 0.06 : 0.0;
        if (eta + jumpExtra <= t + 0.06) {
          bestGround = { idx: i, t: t, x: bx, y: by, z: bz, vx: pVX[i], vy: pVY[i], vz: pVZ[i], eta: eta };
          if (!allowAerial) break;
        }
      }

      if (allowAerial && bestAerial === null && bz >= 325.0 && bz <= 1450.0 && t >= 0.32 && t <= 2.40) {
        var plan = checkTwoPhaseAerial(car, bx, by, bz, t, true, allowDelayedAerial);
        if (plan) {
          bestAerial = {
            idx: i, t: t, x: bx, y: by, z: bz,
            vx: pVX[i], vy: pVY[i], vz: pVZ[i],
            launchNow: plan.launchNow,
            tDrive: plan.tDrive,
            tAir: plan.tAir,
            boostReq: plan.boostReq
          };
        }
      }

      if (bestGround !== null && (!allowAerial || bestAerial !== null)) break;
    }

    if (bestGround === null) {
      bestGround = {
        idx: limit, t: pT[limit],
        x: pX[limit], y: pY[limit], z: pZ[limit],
        vx: pVX[limit], vy: pVY[limit], vz: pVZ[limit],
        eta: estimateGroundETA(car, pX[limit], pY[limit])
      };
    }
    return { ground: bestGround, aerial: bestAerial };
  }

  function orientCar3D(car, tfx, tfy, tfz, tux, tuy, tuz, rollWeight) {
    var fl = Math.sqrt(tfx * tfx + tfy * tfy + tfz * tfz);
    if (fl < 1e-5) { tfx = car.fx; tfy = car.fy; tfz = car.fz; }
    else { tfx /= fl; tfy /= fl; tfz /= fl; }

    var d = clamp(car.fx * tfx + car.fy * tfy + car.fz * tfz, -1.0, 1.0);
    var theta = Math.acos(d);
    var ax, ay, az;
    if (theta < 1e-4) {
      ax = 0; ay = 0; az = 0;
    } else if (d < -0.995) {
      ax = -car.rx; ay = -car.ry; az = -car.rz;
    } else {
      ax = car.fy * tfz - car.fz * tfy;
      ay = car.fz * tfx - car.fx * tfz;
      az = car.fx * tfy - car.fy * tfx;
      var al = Math.sqrt(ax * ax + ay * ay + az * az);
      if (al > 1e-6) { ax /= al; ay /= al; az /= al; }
    }
    var rvx = ax * theta, rvy = ay * theta, rvz = az * theta;

    var errPitch = -(rvx * car.rx + rvy * car.ry + rvz * car.rz);
    var errYaw = (rvx * car.ux + rvy * car.uy + rvz * car.uz);

    var wPitch = -(car.wx * car.rx + car.wy * car.ry + car.wz * car.rz);
    var wYaw = (car.wx * car.ux + car.wy * car.uy + car.wz * car.uz);
    var wRoll = -(car.wx * car.fx + car.wy * car.fy + car.wz * car.fz);

    var errRoll = 0.0;
    if (rollWeight > 0.01) {
      var udotf = tux * car.fx + tuy * car.fy + tuz * car.fz;
      var upx = tux - car.fx * udotf;
      var upy = tuy - car.fy * udotf;
      var upz = tuz - car.fz * udotf;
      var upl = Math.sqrt(upx * upx + upy * upy + upz * upz);
      if (upl > 0.05) {
        upx /= upl; upy /= upl; upz /= upl;
        var ur = upx * car.rx + upy * car.ry + upz * car.rz;
        var uu = upx * car.ux + upy * car.uy + upz * car.uz;
        errRoll = Math.atan2(ur, uu) * rollWeight;
      }
    }

    var sp = errPitch - wPitch * Math.abs(wPitch) / 28.0 - wPitch * 0.055;
    var sy = errYaw - wYaw * Math.abs(wYaw) / 20.0 - wYaw * 0.065;
    var sr = errRoll - wRoll * Math.abs(wRoll) / 80.0 - wRoll * 0.04;

    return {
      pitch: clamp(sp * 4.6, -1.0, 1.0),
      yaw: clamp(sy * 4.3, -1.0, 1.0),
      roll: clamp(sr * 3.8, -1.0, 1.0),
      angleErr: theta
    };
  }

  function airRecovery(car, lookX, lookY) {
    var tx, ty;
    if (car.speed2D > 250.0) {
      tx = car.vx / car.speed2D;
      ty = car.vy / car.speed2D;
    } else {
      var dx = lookX - car.x, dy = lookY - car.y;
      var dl = Math.sqrt(dx * dx + dy * dy);
      tx = dl > 1 ? dx / dl : car.fx;
      ty = dl > 1 ? dy / dl : car.fy;
    }
    var ctrl = orientCar3D(car, tx, ty, 0.0, 0.0, 0.0, 1.0, 1.0);
    var nearGround = car.z < 115.0 && car.vz < 0;
    return {
      throttle: 1.0, steer: 0.0,
      pitch: ctrl.pitch, yaw: ctrl.yaw, roll: ctrl.roll,
      jump: false, boost: false,
      handbrake: nearGround && ctrl.angleErr > 0.25
    };
  }

  function startDodge(car, dx, dy, jumpTicks, tick) {
    var dl = Math.sqrt(dx * dx + dy * dy);
    if (dl < 1e-4) { dx = car.fx; dy = car.fy; }
    else { dx /= dl; dy /= dl; }

    var hfl = Math.sqrt(car.fx * car.fx + car.fy * car.fy);
    var hfx = hfl > 0.01 ? car.fx / hfl : 0.0;
    var hfy = hfl > 0.01 ? car.fy / hfl : 1.0;
    var hrx = -hfy, hry = hfx;

    var fwdComp = dx * hfx + dy * hfy;
    var rightComp = dx * hrx + dy * hry;

    var mx = Math.max(Math.abs(fwdComp), Math.abs(rightComp), 1e-4);
    state.dodgeActive = true;
    state.dodgeStage = 0;
    state.dodgeTick = 0;
    state.dodgeJumpTicks = jumpTicks;
    state.dodgePitch = clamp(-fwdComp / mx, -1.0, 1.0);
    state.dodgeYaw = clamp(rightComp / mx, -1.0, 1.0);
    state.dodgeEndTick = tick + jumpTicks + 22;
  }

  function stepDodge(car, ball, tick) {
    state.dodgeTick++;
    if (state.dodgeStage === 0) {
      if (state.dodgeTick >= state.dodgeJumpTicks) {
        state.dodgeStage = 1;
        state.dodgeTick = 0;
      }
      return { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: false, handbrake: false };
    } else if (state.dodgeStage === 1) {
      state.dodgeStage = 2;
      state.dodgeTick = 0;
      return { throttle: 1.0, steer: 0.0, pitch: state.dodgePitch * 0.4, yaw: state.dodgeYaw * 0.4, roll: 0.0, jump: false, boost: false, handbrake: false };
    } else if (state.dodgeStage === 2) {
      if (state.dodgeTick >= 2) {
        state.dodgeStage = 3;
        state.dodgeTick = 0;
      }
      return { throttle: 1.0, steer: 0.0, pitch: state.dodgePitch, yaw: state.dodgeYaw, roll: 0.0, jump: true, boost: false, handbrake: false };
    } else {
      if (car.onGround || state.dodgeTick >= 18) {
        state.dodgeActive = false;
        return null;
      }
      if (state.dodgeTick >= 10) {
        return airRecovery(car, ball.x, ball.y);
      }
      return { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: false, handbrake: false };
    }
  }

  function startAerial(target, useDoubleJump, isSave, tick) {
    state.aerialActive = true;
    state.aerialStage = 0;
    state.aerialTick = 0;
    state.aerialStartTick = tick;
    state.aerialTargetT = target.t;
    state.aerialDoubleJump = useDoubleJump;
    state.aerialIsSave = isSave;
  }

  function stepAerial(car, ball, tick, aimGoalX) {
    state.aerialTick++;
    var elapsed = (tick - state.aerialStartTick) / 30.0;

    if (state.aerialStage >= 3 && car.onGround) {
      state.aerialActive = false;
      return null;
    }

    var nomTRem = clamp(state.aerialTargetT - elapsed, 0.05, 2.2);
    var loIdx = clamp(Math.floor((nomTRem - 0.25) / PRED_DT), 1, PRED_N);
    var hiIdx = clamp(Math.ceil((nomTRem + 0.30) / PRED_DT), 1, PRED_N);

    var remJumpVz = 0.0;
    if (state.aerialStage === 0) {
      remJumpVz = (5 - state.aerialTick) * 48.0 + (state.aerialDoubleJump ? JUMP_IMP : 0.0);
    } else if (state.aerialStage === 1 || state.aerialStage === 2) {
      remJumpVz = state.aerialDoubleJump ? JUMP_IMP : 0.0;
    }

    var bestIdx = clamp(Math.round(nomTRem / PRED_DT), 1, PRED_N);
    var bestScore = 1e9;
    var bestAx = 0, bestAy = 0, bestAz = 0;
    var bestTz = pZ[bestIdx];

    for (var i = loIdx; i <= hiIdx; i++) {
      var t = Math.max(0.08, pT[i]);
      var bx = pX[i], by = pY[i], bz = pZ[i];
      var gX = aimGoalX, gY = state.aerialIsSave ? (by + 2000.0) : FIELD_Y;
      var toGx = gX - bx, toGy = gY - by;
      var toGl = Math.sqrt(toGx * toGx + toGy * toGy) || 1.0;
      var dxG = toGx / toGl, dyG = toGy / toGl;
      // Velocity-compensated aerial shot direction so aerials actually go ON TARGET!
      var vDotD = pVX[i] * dxG + pVY[i] * dyG;
      var vPerpX = clamp(pVX[i] - vDotD * dxG, -700.0, 700.0);
      var vPerpY = clamp(pVY[i] - vDotD * dyG, -700.0, 700.0);
      var jx = dxG * 1800.0 - vPerpX * 0.55;
      var jy = dyG * 1800.0 - vPerpY * 0.55;
      var jl = Math.sqrt(jx * jx + jy * jy) || 1.0;
      jx /= jl; jy /= jl;

      var off = state.aerialIsSave ? 55.0 : (by > 500.0 ? 88.0 : 62.0);
      var axT = bx - jx * off;
      var ayT = by - jy * off;
      // Near enemy goal, hit slightly upper-center of ball to angle shots DOWN under crossbar!
      var azT = (!state.aerialIsSave && by > 2000.0 && bz > 420.0) ? (bz + 16.0) : (bz - 6.0);

      var invT2 = 2.0 / (t * t);
      var rax = (axT - car.x - car.vx * t) * invT2;
      var ray = (ayT - car.y - car.vy * t) * invT2;
      var raz = (azT - car.z - (car.vz + remJumpVz) * t - 0.5 * GRAV_Z * t * t) * invT2;
      var rmag = Math.sqrt(rax * rax + ray * ray + raz * raz);
      var score = rmag + t * 140.0;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
        bestAx = rax; bestAy = ray; bestAz = raz;
        bestTz = bz;
      }
    }

    var reqMag = Math.sqrt(bestAx * bestAx + bestAy * bestAy + bestAz * bestAz);
    var distBall = dist3D(car.x, car.y, car.z, ball.x, ball.y, ball.z);

    if (elapsed > state.aerialTargetT + 0.40 || (state.aerialStage >= 3 && bestTz < 175.0 && car.z < 185.0)) {
      state.aerialActive = false;
      return null;
    }
    if (state.aerialStage >= 3 && car.boost < 1 && reqMag > 500.0 && distBall > 350.0) {
      state.aerialActive = false;
      return null;
    }

    if (state.aerialStage === 0) {
      if (state.aerialTick >= 6) {
        state.aerialStage = state.aerialDoubleJump ? 1 : 3;
        state.aerialTick = 0;
      }
      var dir0 = orientCar3D(car, bestAx, bestAy, Math.max(bestAz, 280.0), 0, 0, 1, 0.2);
      return {
        throttle: 1.0, steer: 0.0,
        pitch: clamp(dir0.pitch, -0.2, 1.0),
        yaw: dir0.yaw * 0.7, roll: 0.0,
        jump: true,
        boost: car.boost > 0 && dir0.angleErr < 1.15,
        handbrake: false
      };
    }
    if (state.aerialStage === 1) {
      state.aerialStage = 2;
      state.aerialTick = 0;
      return { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: car.boost > 0, handbrake: false };
    }
    if (state.aerialStage === 2) {
      state.aerialStage = 3;
      state.aerialTick = 0;
      return { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: car.boost > 0, handbrake: false };
    }

    var aimX = bestAx, aimY = bestAy, aimZ = bestAz;
    if (distBall < 230.0 || reqMag < 160.0) {
      var gx2 = aimGoalX - ball.x, gy2 = FIELD_Y - ball.y;
      var gl2 = Math.sqrt(gx2 * gx2 + gy2 * gy2) || 1.0;
      aimX = (ball.x - car.x) + (gx2 / gl2) * 70.0;
      aimY = (ball.y - car.y) + (gy2 / gl2) * 70.0;
      aimZ = (ball.z - car.z);
    }

    var orient = orientCar3D(car, aimX, aimY, aimZ, 0.0, 0.0, 1.0, 0.25);
    var shouldBoost = false;
    if (car.boost > 0 && reqMag > 110.0) {
      var dotAlign = (car.fx * bestAx + car.fy * bestAy + car.fz * bestAz) / (reqMag + 1e-5);
      if (dotAlign > 0.72) shouldBoost = true;
    }

    return {
      throttle: 1.0, steer: 0.0,
      pitch: orient.pitch, yaw: orient.yaw, roll: orient.roll,
      jump: false, boost: shouldBoost, handbrake: false
    };
  }

  function driveTo(car, tx, ty, targetSpeed, allowBoost, allowFlip, ball, tick) {
    if (!car.onGround) {
      return airRecovery(car, tx, ty);
    }

    // Active unstuck recovery if pinned against a goalpost / goal back-wall!
    if (tick < state.unstuckUntil) {
      return { throttle: -1.0, steer: state.unstuckSteer, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: false, handbrake: false };
    }

    // DEEP INSIDE EITHER GOAL BOX (|y| > 5040): NEVER get stuck against back/side net walls!
    if (Math.abs(car.y) > FIELD_Y - 80.0) {
      var sY = signum(car.y);
      var targetOutside = (Math.abs(ty) < FIELD_Y - 120.0) || (signum(ty) !== sY) || (Math.abs(tx) > GOAL_HALF_W - 180.0);
      if (targetOutside) {
        // If nose is pointed into the back wall deep in the net, REVERSE STRAIGHT OUT!
        if (Math.abs(car.y) > FIELD_Y + 320.0 && car.fy * sY > 0.15) {
          var revSteer = (car.x * sY > 0) ? -0.6 : 0.6;
          return { throttle: -1.0, steer: revSteer, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: false, handbrake: false };
        }
        // Otherwise steer cleanly through center of goal mouth!
        tx = clamp(tx, -GOAL_HALF_W + 300.0, GOAL_HALF_W - 300.0);
        ty = sY * (FIELD_Y - 450.0);
        allowFlip = false;
      }
    } else if (Math.abs(ty) > FIELD_Y - 100.0 && Math.abs(car.x) > GOAL_HALF_W - 180.0) {
      // Avoid slamming into outside of goalposts
      tx = clamp(tx, -GOAL_HALF_W + 250.0, GOAL_HALF_W - 250.0);
      ty = signum(ty) * (FIELD_Y - 320.0);
      allowFlip = false;
    }

    // Jump cleanly off side/back walls when high up
    if (car.uz < 0.60 && car.z > 290.0) {
      return { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: true, boost: false, handbrake: false };
    }

    // Detect wall/post pin (low speed while trying to move)
    if (car.speed2D < 90.0 && targetSpeed > 400.0 && (Math.abs(car.y) > FIELD_Y - 150.0 || Math.abs(car.x) > FIELD_X - 180.0)) {
      state.stuckTicks++;
      if (state.stuckTicks > 12) {
        state.stuckTicks = 0;
        state.unstuckUntil = tick + 12;
        state.unstuckSteer = (car.x >= 0 ? -1.0 : 1.0);
        return { throttle: -1.0, steer: state.unstuckSteer, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: false, handbrake: false };
      }
    } else {
      state.stuckTicks = 0;
    }

    var dx = tx - car.x;
    var dy = ty - car.y;
    var dist = Math.sqrt(dx * dx + dy * dy);

    var lx = dx * car.fx + dy * car.fy + (17.0 - car.z) * car.fz;
    var ly = dx * car.rx + dy * car.ry + (17.0 - car.z) * car.rz;
    var angle = Math.atan2(ly, lx);
    var absAngle = Math.abs(angle);

    var fwdSpeed = car.vx * car.fx + car.vy * car.fy + car.vz * car.fz;
    var wYaw = car.wx * car.ux + car.wy * car.uy + car.wz * car.uz;

    var wantReverse = (absAngle > 2.38 && dist < 380.0 && fwdSpeed < 420.0);
    var steer, throttle, handbrake = false, boost = false;

    if (wantReverse) {
      var backAngle = Math.atan2(ly, -lx);
      steer = clamp(-backAngle * 2.6, -1.0, 1.0);
      throttle = -1.0;
    } else {
      steer = clamp(angle * 3.1 - wYaw * 0.12, -1.0, 1.0);

      var inOwnGoalBox = (car.y < -4450.0 && Math.abs(car.x) < 1250.0);
      if (!inOwnGoalBox && absAngle > 1.22 && car.speed2D > 400.0 && car.uz > 0.85) {
        handbrake = true;
        steer = angle > 0 ? 1.0 : -1.0;
      } else if (!inOwnGoalBox && absAngle > 0.84 && car.speed2D > 850.0 && dist < 1100.0 && car.uz > 0.85) {
        handbrake = true;
      }

      var desiredSpd = targetSpeed;
      if (absAngle > 0.72 && dist < 800.0) {
        desiredSpd = Math.min(desiredSpd, 760.0);
      } else if (absAngle > 1.30) {
        desiredSpd = Math.min(desiredSpd, 880.0);
      }

      var spdErr = desiredSpd - fwdSpeed;
      if (spdErr > 40.0) {
        throttle = 1.0;
      } else if (spdErr > -80.0) {
        throttle = clamp(0.15 + spdErr / 200.0, 0.0, 1.0);
      } else if (spdErr > -280.0) {
        throttle = 0.0;
      } else {
        throttle = clamp(spdErr / 500.0, -1.0, -0.2);
      }

      if (allowBoost && car.boost > 0 && !handbrake && absAngle < 0.28 && spdErr > 130.0 && !car.isSupersonic && fwdSpeed < 2220.0) {
        boost = true;
      }

      if (allowFlip && car.hasFlip && car.uz > 0.92 && !handbrake &&
          absAngle < 0.14 && dist > 1450.0 && fwdSpeed > 820.0 && fwdSpeed < 1850.0 &&
          !car.isSupersonic && tick > state.dodgeEndTick + 22 &&
          Math.abs(car.x) < FIELD_X - 450.0 && Math.abs(car.y) < FIELD_Y - 550.0) {
        if (car.boost < 55.0 || dist > 2400.0) {
          startDodge(car, dx, dy, 2, tick);
          return stepDodge(car, ball, tick);
        }
      }
    }

    return {
      throttle: throttle, steer: steer,
      pitch: 0.0, yaw: 0.0, roll: 0.0,
      jump: false, boost: boost, handbrake: handbrake
    };
  }

  function maybeDetourBoostPad(car, tx, ty, pads, maxDetour, maxYAllowed, avoidBallX, avoidBallY, minBallDist) {
    if (!pads || pads.length === 0 || car.boost > 88.0) return { x: tx, y: ty, isPad: false };
    var directDist = dist2D(car.x, car.y, tx, ty);
    if (directDist < 220.0 && car.boost > 45.0) return { x: tx, y: ty, isPad: false };

    var bestPad = null;
    var bestScore = 1e9;

    for (var i = 0; i < pads.length; i++) {
      var p = pads[i];
      if (!p.isActive && p.cooldown > 1.0) continue;
      if (p.y > maxYAllowed) continue;
      if (minBallDist > 0 && dist2D(p.x, p.y, avoidBallX, avoidBallY) < minBallDist) continue;

      var d1 = dist2D(car.x, car.y, p.x, p.y);
      if (d1 < 100.0) continue;
      var d2 = dist2D(p.x, p.y, tx, ty);
      var detour = (d1 + d2) - directDist;

      var allowed = p.isBig ? (car.boost < 55.0 ? maxDetour * 1.55 : maxDetour * 0.72) : (maxDetour * 0.65);
      if (detour > allowed) continue;
      if (!p.isActive && d1 / 1250.0 < p.cooldown) continue;

      var bonus = p.isBig ? (car.boost < 48 ? -700.0 : -260.0) : -150.0;
      var score = detour + bonus + d1 * 0.12;
      if (score < bestScore) {
        bestScore = score;
        bestPad = p;
      }
    }

    if (bestPad) return { x: bestPad.x, y: bestPad.y, isPad: true, isBig: bestPad.isBig };
    return { x: tx, y: ty, isPad: false };
  }

  // Open-corner goal targeting avoiding enemy defenders (leading their movement 0.35s)
  function chooseGoalTargetX(ballX, ballY, opps) {
    var candidates = [-670.0, -350.0, 0.0, 350.0, 670.0];
    var bestX = 0.0;
    var bestScore = -1e9;
    for (var c = 0; c < candidates.length; c++) {
      var gx = candidates[c];
      var dx = gx - ballX, dy = FIELD_Y - ballY;
      var dl = Math.sqrt(dx * dx + dy * dy) || 1.0;
      var ux = dx / dl, uy = dy / dl;
      var minOppDist = 3000.0;
      for (var o = 0; o < opps.length; o++) {
        var op = opps[o];
        if (op.isDemoed) continue;
        var opx = op.x + op.vx * 0.35;
        var opy = op.y + op.vy * 0.35;
        var ox = opx - ballX, oy = opy - ballY;
        var proj = ox * ux + oy * uy;
        if (proj > -100 && proj < dl + 220) {
          var perp = Math.abs(ox * uy - oy * ux);
          if (perp < minOppDist) minOppDist = perp;
        }
      }
      var farPostBonus = (ballY > 3000.0 && Math.abs(ballX) > 1050.0 && gx * ballX < 0) ? 140.0 : 0.0;
      var sc = Math.min(minOppDist, 1500.0) - Math.abs(gx) * 0.12 + farPostBonus;
      if (sc > bestScore) {
        bestScore = sc;
        bestX = gx;
      }
    }
    return bestX;
  }

  // Physics-exact velocity-compensated shot alignment (cancels sideways ball drift so moving shots go ON GOAL!)
  function computeStrikeTarget(car, bx, by, bvx, bvy, aimX, aimY) {
    var dx = aimX - bx;
    var dy = aimY - by;
    var dl = Math.sqrt(dx * dx + dy * dy) || 1.0;
    var gDirX = dx / dl;
    var gDirY = dy / dl;

    // Cancel perpendicular ball velocity so cross-pitch balls fire directly into the open net!
    var vDotD = bvx * gDirX + bvy * gDirY;
    var vPerpX = clamp(bvx - vDotD * gDirX, -750.0, 750.0);
    var vPerpY = clamp(bvy - vDotD * gDirY, -750.0, 750.0);
    var jx = gDirX * 2200.0 - vPerpX * 0.40;
    var jy = gDirY * 2200.0 - vPerpY * 0.40;
    var jl = Math.sqrt(jx * jx + jy * jy) || 1.0;
    var dirX = jx / jl;
    var dirY = jy / jl;

    var contactDist = 115.0;
    var cToBx = bx - car.x;
    var cToBy = by - car.y;
    var distCarBall = Math.sqrt(cToBx * cToBx + cToBy * cToBy) || 1.0;
    var approachX = cToBx / distCarBall;
    var approachY = cToBy / distCarBall;

    var align = approachX * dirX + approachY * dirY;
    var cross = (car.x - bx) * dirY - (car.y - by) * dirX;
    var sideSign = cross >= 0 ? 1.0 : -1.0;

    var offsetBehind = contactDist;
    var offsetSide = 0.0;

    if (align < 0.85) {
      var misalign = 1.0 - align;
      var scale = clamp(distCarBall * 0.55, 80.0, 620.0);
      offsetBehind += misalign * scale * 0.55;
      if (align < 0.2) {
        offsetSide = sideSign * clamp(misalign * 240.0, 180.0, 460.0);
      } else {
        offsetSide = sideSign * clamp((0.85 - align) * 260.0, 0.0, 240.0);
      }
    }

    var tx = bx - dirX * offsetBehind + dirY * offsetSide;
    var ty = by - dirY * offsetBehind - dirX * offsetSide;

    tx = clamp(tx, -FIELD_X + 180.0, FIELD_X - 180.0);
    ty = clamp(ty, -FIELD_Y + 120.0, FIELD_Y - 120.0);

    return { x: tx, y: ty, dirX: dirX, dirY: dirY, align: align, distCarBall: distCarBall };
  }

  // Find opponent closest to ball and whether they're lining up a clear/shot at our net
  function computeOppThreat(opps, ball) {
    var bestETA = 9.0;
    var bestFacingUs = false;
    var oppNearShoot = false;
    var oppDeepReady = false;
    for (var i = 0; i < opps.length; i++) {
      var op = opps[i];
      if (op.isDemoed) continue;
      var eta = estimateGroundETA(op, ball.x, ball.y);
      var dOpB = dist2D(op.x, op.y, ball.x, ball.y);
      // Detect an opponent cleanly behind the ball facing our goal ready to boom a long clear!
      if (op.y > ball.y + 180.0 && op.fy < -0.20 && dOpB < 2200.0 && ball.y > 400.0) {
        oppDeepReady = true;
      }
      if (eta < bestETA) {
        bestETA = eta;
        bestFacingUs = (op.y > ball.y - 200.0) && (op.fy < -0.25);
        oppNearShoot = bestFacingUs && dOpB < 750.0;
      }
    }
    return { eta: bestETA, facingUs: bestFacingUs, oppNearShoot: oppNearShoot, oppDeepReady: oppDeepReady };
  }

  function assignRoles(world, pred, obs) {
    var mates = world.mates;
    var ball = world.ball;
    var roles = {};

    if (mates.length === 1) {
      var only = mates[0];
      roles[only.id] = { role: "FIRST", intercept: findIntercept(only, true, 0, true), koRole: null, oppETA: 9.0, oppClearDanger: false };
      return roles;
    }

    var isKickoff = obs.is_kickoff_pause ||
      (Math.abs(ball.x) < 15.0 && Math.abs(ball.y) < 15.0 &&
       Math.abs(ball.vx) < 20.0 && Math.abs(ball.vy) < 20.0);

    if (isKickoff) {
      var sortedKO = mates.slice().sort(function (a, b) {
        var da = dist2D(a.x, a.y, 0, 0);
        var db = dist2D(b.x, b.y, 0, 0);
        if (Math.abs(da - db) > 60.0) return da - db;
        if (Math.abs(a.x - b.x) > 40.0) return b.x - a.x;
        return a.id - b.id;
      });
      roles[sortedKO[0].id] = { role: "KICKOFF", intercept: null, koRole: "GO" };
      if (sortedKO.length >= 2) roles[sortedKO[1].id] = { role: "KO_CHEAT", intercept: null, koRole: "CHEAT" };
      if (sortedKO.length >= 3) roles[sortedKO[2].id] = { role: "KO_BACK", intercept: null, koRole: "BACK" };
      return roles;
    }

    var oppThreat = computeOppThreat(world.opps, ball);
    var ownGoalThreat = (pred.goalSide === -1 && pred.goalTime < 2.8);
    var saveMaxIdx = ownGoalThreat ? Math.max(1, pred.goalIdx) : 0;

    var info = [];
    for (var i = 0; i < mates.length; i++) {
      var m = mates[i];
      // In 3v3, only allow delayed aerial approach when boost-rich (>= 64) to avoid draining boost!
      var ic = findIntercept(m, true, saveMaxIdx, m.boost >= 64.0);
      var tHit = ic.ground.t;
      if (ic.aerial && ic.aerial.launchNow && ic.aerial.t + 0.25 < tHit) tHit = ic.aerial.t;

      var wrongSidePen = 0.0;
      if (m.y > ball.y + 180.0 && ball.y < 3800.0) {
        wrongSidePen = 0.68 + Math.min(1.0, (m.y - ball.y) / 1400.0);
      }

      var dBall = dist2D(m.x, m.y, ball.x, ball.y);
      var commitBonus = 0.0;
      if (dBall < 1100.0 && !m.isDemoed) {
        var toBx = (ball.x - m.x) / (dBall + 1.0);
        var toBy = (ball.y - m.y) / (dBall + 1.0);
        var closing = m.vx * toBx + m.vy * toBy;
        if (closing > 250.0 && wrongSidePen < 0.4) {
          commitBonus = -0.36 * (1.0 - dBall / 1100.0);
        }
      }
      if (!m.onGround && m.z > 240.0 && ball.z > 280.0 && dBall < 1500.0) {
        commitBonus -= 0.55;
      }

      var boostPen = (m.boost < 15.0 && dBall > 1400.0) ? 0.22 : 0.0;
      var demoPen = m.isDemoed ? 12.0 : 0.0;

      var firstScore = tHit + wrongSidePen + commitBonus + boostPen + demoPen;

      if (ownGoalThreat) {
        var saveETA = estimateGroundETA(m, pred.goalX, -FIELD_Y + 260.0);
        var canSave = (saveETA <= pred.goalTime + 0.18) || (ic.ground.eta <= ic.ground.t + 0.10);
        var goalSideBonus = (m.y < ball.y - 120.0) ? -0.45 : 0.35;
        firstScore = (canSave ? 0.0 : 3.0) + Math.min(ic.ground.eta, saveETA) + goalSideBonus + demoPen;
      }

      info.push({ car: m, ic: ic, firstScore: firstScore, dBall: dBall, tHit: tHit });
    }

    info.sort(function (a, b) {
      if (Math.abs(a.firstScore - b.firstScore) > 1e-4) return a.firstScore - b.firstScore;
      return a.car.id - b.car.id;
    });

    var first = info[0];
    // Targeted clear danger: ONLY when ball is already flying fast toward our half OR opponent clearly beats us facing our goal!
    var oppClearDanger = (ball.vy < -750.0 && ball.y < 1600.0) ||
                         (oppThreat.oppNearShoot && oppThreat.eta + 0.10 < first.tHit);

    roles[first.car.id] = { role: "FIRST", intercept: first.ic, firstCar: first.car, oppETA: oppThreat.eta, oppClearDanger: oppClearDanger };

    if (info.length === 2) {
      roles[info[1].car.id] = { role: "THIRD", intercept: info[1].ic, firstCar: first.car, oppETA: oppThreat.eta, oppClearDanger: oppClearDanger };
      return roles;
    }

    var rA = info[1], rB = info[2];
    function thirdScore(item) {
      var c = item.car;
      if (c.isDemoed) return -6000.0;
      return c.y;
    }

    var sA = thirdScore(rA), sB = thirdScore(rB);
    var thirdItem, secondItem;
    if (sA < sB || (Math.abs(sA - sB) < 1.0 && rA.car.id < rB.car.id)) {
      thirdItem = rA; secondItem = rB;
    } else {
      thirdItem = rB; secondItem = rA;
    }

    roles[secondItem.car.id] = { role: "SECOND", intercept: secondItem.ic, firstCar: first.car, mateOther: thirdItem.car, oppETA: oppThreat.eta, oppClearDanger: oppClearDanger };
    roles[thirdItem.car.id] = { role: "THIRD", intercept: thirdItem.ic, firstCar: first.car, mateOther: secondItem.car, oppETA: oppThreat.eta, oppClearDanger: oppClearDanger, oppDeepReady: oppThreat.oppDeepReady };
    return roles;
  }

  // Proven High-Win Kickoff: curves diagonal behind ball on own-goal side + clean center flip + instant corner 100 boost!
  function stepKickoff(car, koRole, world, obs) {
    var ball = world.ball;
    if (obs.is_kickoff_pause) {
      return {
        controls: { throttle: 1, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false },
        intent: { role: "kickoff", label: "KO pause " + koRole }
      };
    }

    if (koRole === "GO") {
      var dBall = dist2D(car.x, car.y, ball.x, ball.y);
      var aimX = ball.x;
      var aimY = ball.y - 30.0;

      // Diagonal spawn: curve smoothly inward so we hit the 50/50 from own-goal side toward enemy goal!
      if (dBall > 2050.0 && Math.abs(car.x) > 1200.0) {
        aimX = car.x * 0.25;
        aimY = -950.0;
      }

      // Straight/off-center spawn: fast speed flip at mid-range (without getting dunked!)
      if (dBall > 1750.0 && dBall < 2750.0 && Math.abs(car.x) < 400.0 && car.speed2D > 1050.0 && car.onGround && car.hasFlip && obs.tick > state.dodgeEndTick + 10) {
        startDodge(car, aimX - car.x, aimY - car.y, 2, obs.tick);
        return { controls: stepDodge(car, ball, obs.tick), intent: { role: "kickoff", label: "KO speed flip" } };
      }

      // Final 50/50 strike flip directly through ball centerline toward enemy goal!
      if (dBall < 430.0 && car.onGround && car.hasFlip && obs.tick > state.dodgeEndTick + 8) {
        startDodge(car, ball.x - car.x, (ball.y + 400.0) - car.y, 2, obs.tick);
        return { controls: stepDodge(car, ball, obs.tick), intent: { role: "kickoff", label: "KO strike flip" } };
      }

      var ctrl = driveTo(car, aimX, aimY, MAX_CAR_SPEED, true, false, ball, obs.tick);
      return { controls: ctrl, intent: { role: "kickoff", label: "KO rush" } };
    }

    if (koRole === "CHEAT") {
      var tx = 0.0, ty = -1450.0;
      var padTarget = maybeDetourBoostPad(car, tx, ty, world.pads, 450.0, -1100.0, 0, 0, 1100.0);
      var ctrlC = driveTo(car, padTarget.x, padTarget.y, 1380.0, car.boost > 20 && dist2D(car.x, car.y, tx, ty) > 900, false, ball, obs.tick);
      return { controls: ctrlC, intent: { role: "rotate", label: "KO cheat" } };
    }

    var cornerX = car.x >= 0 ? 3072.0 : -3072.0;
    if (Math.abs(car.x) < 100.0) cornerX = -3072.0;
    var txB = cornerX, tyB = -4096.0;
    if (car.boost > 85.0) { txB = 0.0; tyB = -4350.0; }
    var ctrlB = driveTo(car, txB, tyB, MAX_CAR_SPEED, car.boost < 80.0, false, ball, obs.tick);
    return { controls: ctrlB, intent: { role: "defend", label: "KO back boost" } };
  }

  // Full-height Emergency Goal-Line Save Solver (handles ground, jump-flip, and top-shelf aerial saves!)
  function stepGoalSave(car, world, pred, obs) {
    var ball = world.ball;
    var maxI = Math.max(1, pred.goalIdx);

    var bestGroundSave = null;
    var bestAerialSave = null;

    for (var i = 1; i <= maxI; i++) {
      var t = pT[i];
      var bx = pX[i], by = pY[i], bz = pZ[i];
      if (by < -FIELD_Y + 55.0) break;

      if (bestGroundSave === null && bz <= 285.0) {
        var eta = estimateGroundETA(car, bx, by);
        if (eta <= t + 0.08) {
          bestGroundSave = { idx: i, t: t, x: bx, y: by, z: bz, vx: pVX[i], vy: pVY[i], eta: eta };
        }
      }
      if (bestAerialSave === null && bz >= 270.0 && bz <= GOAL_H + 30.0 && t >= 0.25) {
        var plan = checkTwoPhaseAerial(car, bx, by, bz, t, true, true);
        if (plan) {
          bestAerialSave = { idx: i, t: t, x: bx, y: by, z: bz, launchNow: plan.launchNow, boostReq: plan.boostReq };
        }
      }
    }

    if (bestAerialSave && (!bestGroundSave || bestAerialSave.t + 0.15 < bestGroundSave.t)) {
      var clearSide = bestAerialSave.x >= 0 ? 3500.0 : -3500.0;
      if (bestAerialSave.launchNow && car.onGround) {
        startAerial(bestAerialSave, true, true, obs.tick);
        var actA = stepAerial(car, ball, obs.tick, clearSide);
        if (actA) return { controls: actA, intent: { role: "defend", label: "Aerial save!" } };
      } else {
        var ctrlApp = driveTo(car, bestAerialSave.x, bestAerialSave.y, MAX_CAR_SPEED, true, false, ball, obs.tick);
        return { controls: ctrlApp, intent: { role: "defend", label: "Aerial save approach" } };
      }
    }

    var sp = bestGroundSave;
    if (!sp) {
      sp = { x: clamp(pred.goalX, -GOAL_HALF_W + 100.0, GOAL_HALF_W - 100.0), y: -FIELD_Y + 120.0, z: pred.goalZ, vx: ball.vx, vy: ball.vy, t: pred.goalTime };
    }

    var clearX = sp.x >= 0 ? 3400.0 : -3400.0;
    var clearY = Math.max(sp.y + 1800.0, -1800.0);
    var stSave = computeStrikeTarget(car, sp.x, sp.y, sp.vx || ball.vx, sp.vy || ball.vy, clearX, clearY);

    var tx = sp.t < 1.15 ? sp.x : stSave.x;
    var ty = sp.t < 1.15 ? Math.max(-FIELD_Y + 95.0, sp.y - 35.0) : Math.max(-FIELD_Y + 95.0, stSave.y);

    // CRITICAL FIX: Flip INTO the predicted ball contact point (NOT sideways toward clearX which can dodge AWAY from the ball!)
    var dLive = dist3D(car.x, car.y, car.z, ball.x, ball.y, ball.z);
    if (dLive < 380.0 && ball.z < 320.0 && car.onGround && car.hasFlip && obs.tick > state.dodgeEndTick + 8) {
      var relVxS = car.vx - ball.vx, relVyS = car.vy - ball.vy;
      var closingS = Math.sqrt(relVxS * relVxS + relVyS * relVyS) + 200.0;
      var tLead = clamp((dLive - 100.0) / closingS, 0.05, 0.16);
      var fbx = ball.x + ball.vx * tLead;
      var fby = ball.y + ball.vy * tLead;
      // Aim slightly toward safe-clear side of ball so we deflect it AWAY from goal mouth!
      var defX = (fbx - signum(clearX) * 35.0) - car.x;
      var defY = (fby - 35.0) - car.y;
      var jT = ball.z > 165.0 ? 4 : 2;
      startDodge(car, defX, defY, jT, obs.tick);
      return { controls: stepDodge(car, ball, obs.tick), intent: { role: "defend", label: "Flip save!" } };
    }

    var ctrlS = driveTo(car, tx, ty, MAX_CAR_SPEED, true, false, ball, obs.tick);
    return { controls: ctrlS, intent: { role: "defend", label: "Goal-line save!" } };
  }

  // FIRST MAN: Save / Aerial / Power Shot / Jump Volley / Clear / Centering Pass
  function stepFirstMan(car, roleInfo, world, pred, obs) {
    var ball = world.ball;
    var opps = world.opps;
    var ic = roleInfo.intercept;
    var gHit = ic.ground;
    var aHit = ic.aerial;
    var isDrillMode = (world.mates.length === 1 && opps.length === 0);

    // 1. Emergency own-goal save
    if (pred.goalSide === -1 && pred.goalTime < 2.8) {
      return stepGoalSave(car, world, pred, obs);
    }

    // 2. Proactive aerials (immediate fast aerials in 3v3; two-phase approach in drills OR boost-rich 3v3!)
    if (aHit && car.onGround && car.uz > 0.85 && obs.tick > state.dodgeEndTick + 14) {
      var aerialAdv = gHit.t - aHit.t;
      var inGoodSide = (car.y < aHit.y + 380.0) || (aHit.y < -1400.0);
      var wantAerial = false;

      if (isDrillMode) {
        if (aHit.z >= 410.0 && (aerialAdv > 0.42 || (ball.z >= 520.0 && ball.vz > 100.0))) {
          wantAerial = true;
        }
      } else {
        if (aHit.launchNow) {
          if (aHit.z >= 332.0 && aHit.z <= 1280.0 && aerialAdv > 0.26 && inGoodSide && car.boost >= aHit.boostReq + 7.0) {
            if (aHit.y > -3800.0 || car.y < aHit.y) wantAerial = true;
          }
        } else {
          // Only burn ground approach boost in 3v3 if high-value uncontested aerial with plenty of boost!
          if (aHit.z >= 380.0 && aHit.z <= 1150.0 && aerialAdv > 0.55 && inGoodSide && car.boost >= aHit.boostReq + 26.0 && roleInfo.oppETA > aHit.t - 0.15) {
            if (aHit.y > -2500.0) wantAerial = true;
          }
        }
      }

      if (wantAerial) {
        var enemyBackA = false;
        for (var eia = 0; eia < opps.length; eia++) {
          if (!opps[eia].isDemoed && opps[eia].y > 1100.0) { enemyBackA = true; break; }
        }
        var gtx = (aHit.y > -1000.0 || !enemyBackA) ? chooseGoalTargetX(aHit.x, aHit.y, opps) : (aHit.x >= 0 ? 3200.0 : -3200.0);
        if (aHit.launchNow) {
          startAerial(aHit, aHit.z > 395.0, false, obs.tick);
          var actAir = stepAerial(car, ball, obs.tick, gtx);
          if (actAir) {
            return { controls: actAir, intent: { role: "attack", label: "Aerial @ z=" + Math.round(aHit.z) } };
          }
        } else {
          var ctrlApp = driveTo(car, aHit.x, aHit.y, MAX_CAR_SPEED, true, false, ball, obs.tick);
          return { controls: ctrlApp, intent: { role: "attack", label: "Aerial approach" } };
        }
      }
    }

    // 3. Ground / Bounce Shot, Jump Volley, or Clear
    var bx = gHit.x, by = gHit.y;
    var aimX, aimY, label;

    if (by < -2500.0) {
      var enemyBack = false;
      for (var ei = 0; ei < opps.length; ei++) {
        if (!opps[ei].isDemoed && opps[ei].y > 1100.0) { enemyBack = true; break; }
      }
      if (!enemyBack && car.y < by - 50.0 && Math.abs(bx) < 2600.0) {
        // Enemy completely overcommitted (zero defenders back) — boom straight at their empty net!
        aimX = chooseGoalTargetX(bx, by, opps);
        aimY = FIELD_Y + 220.0;
        label = "Counter shot!";
      } else {
        // Structured opponent back: clear wide & upfield past their midfield defenders!
        aimX = bx >= 0 ? Math.min(3500.0, bx + 1700.0) : Math.max(-3500.0, bx - 1700.0);
        aimY = by + 3600.0;
        label = "Clear";
      }
    } else if (by > 3550.0 && Math.abs(bx) > 1650.0) {
      aimX = 0.0;
      aimY = FIELD_Y - 220.0;
      label = "Center pass";
    } else {
      aimX = chooseGoalTargetX(bx, by, opps);
      aimY = FIELD_Y + 220.0;
      label = "Strike @ " + gHit.t.toFixed(1) + "s";
    }

    var strike = computeStrikeTarget(car, bx, by, gHit.vx, gHit.vy, aimX, aimY);
    var dTarget = dist2D(car.x, car.y, strike.x, strike.y);
    var reqSpd = MAX_CAR_SPEED;

    if (gHit.t > 0.35 && ball.z > 225.0) {
      var etaRaw = estimateGroundETA(car, strike.x, strike.y);
      if (etaRaw < gHit.t - 0.12) {
        reqSpd = clamp(dTarget / Math.max(0.18, gHit.t - 0.05), 750.0, MAX_CAR_SPEED);
      }
    }

    var dLiveBall = dist2D(car.x, car.y, ball.x, ball.y);
    var relVx = car.vx - ball.vx, relVy = car.vy - ball.vy;
    var toBx = (ball.x - car.x) / (dLiveBall + 1.0);
    var toBy = (ball.y - car.y) / (dLiveBall + 1.0);
    var closingSpd = relVx * toBx + relVy * toBy;
    var fwdAlignBall = car.fx * toBx + car.fy * toBy;

    var hitDirY = (ball.y - car.y) / (dLiveBall + 1.0);
    var safeStrikeDir = (by > -2000.0) ? (strike.align > 0.48 && hitDirY > -0.14) : (strike.align > 0.42 && hitDirY > -0.25);
    var flipDist = clamp(235.0 + closingSpd * 0.085, 275.0, 365.0);

    // Lead-predicted contact dodge into ball aimed cleanly along velocity-compensated strike normal!
    if (car.onGround && car.hasFlip && car.uz > 0.85 && obs.tick > state.dodgeEndTick + 12 &&
        dLiveBall < flipDist && dLiveBall > 100.0 &&
        ball.z < 215.0 && closingSpd > 290.0 && fwdAlignBall > 0.72 && safeStrikeDir) {
      var jumpT = ball.z > 145.0 ? 3 : 2;
      var tLeadF = clamp((dLiveBall - 105.0) / Math.max(closingSpd, 400.0), 0.04, 0.14);
      var fbxF = ball.x + ball.vx * tLeadF + strike.dirX * 32.0;
      var fbyF = ball.y + ball.vy * tLeadF + strike.dirY * 32.0;
      startDodge(car, fbxF - car.x, fbyF - car.y, jumpT, obs.tick);
      return { controls: stepDodge(car, ball, obs.tick), intent: { role: "attack", label: "Power flip shot!" } };
    }

    // Restored Jump Volley for mid-height bounces (z=195..295) with velocity lead!
    if (!isDrillMode && car.onGround && car.hasFlip && car.uz > 0.85 && obs.tick > state.dodgeEndTick + 12 &&
        dLiveBall < 365.0 && ball.z >= 195.0 && ball.z < 298.0 &&
        fwdAlignBall > 0.78 && closingSpd > 380.0 && safeStrikeDir) {
      var tLeadV = clamp((dLiveBall - 105.0) / Math.max(closingSpd, 450.0), 0.05, 0.16);
      var fbxV = ball.x + ball.vx * tLeadV + strike.dirX * 28.0;
      var fbyV = ball.y + ball.vy * tLeadV + strike.dirY * 28.0;
      startDodge(car, fbxV - car.x, fbyV - car.y, 4, obs.tick);
      return { controls: stepDodge(car, ball, obs.tick), intent: { role: "attack", label: "Jump volley!" } };
    }

    // Boost logic: aggressive on offense/saves, smart conservation in midfield
    var racingOpp = (roleInfo.oppETA < gHit.t + 0.35);
    var allowBoost = (reqSpd > 1350.0) && (isDrillMode || racingOpp || car.boost > 22.0 || by > 900.0 || by < -2100.0);
    var allowFlip = (dTarget > 1750.0 && gHit.t > 1.30 && strike.align > 0.65 && !isDrillMode);

    var driveX = strike.x, driveY = strike.y;
    if (dTarget > 1150.0 && gHit.t > 1.15 && car.boost < 55.0 && !racingOpp) {
      var pad = maybeDetourBoostPad(car, driveX, driveY, world.pads, 250.0, FIELD_Y, ball.x, ball.y, 0.0);
      driveX = pad.x; driveY = pad.y;
    }

    var ctrl = driveTo(car, driveX, driveY, reqSpd, allowBoost, allowFlip, ball, obs.tick);
    return { controls: ctrl, intent: { role: "attack", label: label } };
  }

  // SECOND MAN: High-pressure offensive support + pass receiver + boost economy
  function stepSecondMan(car, roleInfo, world, pred, obs) {
    var ball = world.ball;
    var first = roleInfo.firstCar;

    if (pred.goalSide === -1 && pred.goalTime < 1.55) {
      var firstETA = first ? estimateGroundETA(first, pred.goalX, -FIELD_Y + 250.0) : 99.0;
      if (firstETA > pred.goalTime + 0.25) {
        return stepGoalSave(car, world, pred, obs);
      }
    }

    var lookIdx = Math.min(18, PRED_N);
    var fx = pX[lookIdx], fy = pY[lookIdx];

    var tx, ty, label;
    if (fy > 2000.0 && Math.abs(fx) > 1300.0 && !roleInfo.oppClearDanger) {
      // Ready in open center slot for centering pass / rebound!
      tx = clamp(-fx * 0.26, -880.0, 880.0);
      ty = clamp(fy - 1350.0, 450.0, 3200.0);
      label = "2nd · Ready for pass";
    } else if (fy > -100.0) {
      tx = clamp(fx * 0.34 - signum(fx) * 560.0, -2350.0, 2350.0);
      ty = clamp(fy - (roleInfo.oppClearDanger ? 2100.0 : 1750.0), -1600.0, 2500.0);
      label = "2nd · Offensive support";
    } else {
      tx = clamp(-signum(fx) * 780.0, -2200.0, 2200.0);
      ty = clamp(fy - 1500.0, -4300.0, -500.0);
      label = "2nd · Midfield shadow";
    }

    // Strict anti-double-commit pushout
    var dTB = dist2D(tx, ty, ball.x, ball.y);
    if (dTB < 1200.0) {
      var pushX = tx - ball.x, pushY = ty - ball.y;
      var pl = Math.sqrt(pushX * pushX + pushY * pushY) || 1.0;
      tx = clamp(ball.x + (pushX / pl) * 1250.0, -FIELD_X + 350, FIELD_X - 350);
      ty = clamp(ball.y + (pushY / pl) * 1250.0, -FIELD_Y + 350, FIELD_Y - 350);
    }

    var myDistBall = dist2D(car.x, car.y, ball.x, ball.y);
    if (myDistBall < 920.0 && first && !first.isDemoed && dist2D(first.x, first.y, ball.x, ball.y) < 1200.0) {
      tx = clamp(car.x + signum(car.x - ball.x) * 850.0, -FIELD_X + 400, FIELD_X - 400);
      ty = clamp(ball.y - 1600.0, -FIELD_Y + 500, FIELD_Y - 500);
      label = "2nd · Peel out";
    }

    // Generous boost pickup for 2nd man (keeps boost economy 40-50+!)
    var maxPadY = roleInfo.oppClearDanger ? Math.min(fy - 300.0, 1500.0) : Math.min(fy + 800.0, 4200.0);
    var maxDetour = car.boost < 42.0 ? 1200.0 : (car.boost < 72.0 ? 640.0 : 300.0);
    var pad = maybeDetourBoostPad(car, tx, ty, world.pads, maxDetour, maxPadY, ball.x, ball.y, 960.0);
    if (pad.isPad) { tx = pad.x; ty = pad.y; }

    var dToT = dist2D(car.x, car.y, tx, ty);
    var desiredSpd = dToT > 1400.0 ? 1800.0 : (dToT > 500.0 ? 1300.0 : 860.0);
    if (dToT < 340.0) {
      tx = car.x * 0.3 + ball.x * 0.7;
      ty = clamp(ball.y - 1500.0, -4200.0, 2600.0);
      desiredSpd = 690.0;
    }

    var allowBoost = (car.boost > 52.0 && dToT > 1600.0) || (car.y > ball.y + 450.0 && car.boost > 32.0);
    var allowFlip = (dToT > 1800.0 && car.boost < 58.0);
    var ctrl = driveTo(car, tx, ty, desiredSpd, allowBoost, allowFlip, ball, obs.tick);
    return { controls: ctrl, intent: { role: "rotate", label: label } };
  }

  // THIRD MAN: Aggressive midfield pressure on offense + rock-solid backpost defense on danger + boost farming!
  function stepThirdMan(car, roleInfo, world, pred, obs) {
    var ball = world.ball;
    var first = roleInfo.firstCar;

    if (pred.goalSide === -1 && pred.goalTime < 2.6) {
      var mySaveETA = estimateGroundETA(car, pred.goalX, -FIELD_Y + 220.0);
      var firstSaveETA = first ? estimateGroundETA(first, pred.goalX, -FIELD_Y + 220.0) : 99.0;
      var firstChasingBehind = first ? (first.y > ball.y + 100.0) : true;
      if ((pred.goalTime < 1.65 && car.y < -3300.0) || firstChasingBehind || mySaveETA < firstSaveETA + 0.20 || firstSaveETA > pred.goalTime + 0.12) {
        return stepGoalSave(car, world, pred, obs);
      }
    }

    // Immediate goal-mouth scramble clear: never sit passive at backpost when ball is right in front of our net!
    if (ball.y < -3850.0 && Math.abs(ball.x) < 1300.0 && ball.vy < -60.0 && car.y < -4000.0 && car.y < ball.y + 120.0) {
      var firstOutWide = !first || first.isDemoed || first.y > ball.y + 160.0 || Math.abs(first.x) > 1350.0;
      if (firstOutWide) {
        var clrX = ball.x >= 0 ? 3400.0 : -3400.0;
        var clrY = ball.y + 2200.0;
        var stClr = computeStrikeTarget(car, ball.x, ball.y, ball.vx, ball.vy, clrX, clrY);
        var dBox = dist2D(car.x, car.y, ball.x, ball.y);
        if (dBox < 340.0 && ball.z < 270.0 && car.onGround && car.hasFlip && obs.tick > state.dodgeEndTick + 10) {
          startDodge(car, (ball.x + ball.vx * 0.08) - car.x, (ball.y + ball.vy * 0.08) - car.y, ball.z > 155 ? 4 : 2, obs.tick);
          return { controls: stepDodge(car, ball, obs.tick), intent: { role: "defend", label: "3rd · Box flip clear!" } };
        }
        return { controls: driveTo(car, stClr.x, Math.max(-FIELD_Y + 110.0, stClr.y), MAX_CAR_SPEED, true, false, ball, obs.tick), intent: { role: "defend", label: "3rd · Box clear!" } };
      }
    }

    var lookIdx = Math.min(24, PRED_N);
    var fx = pX[lookIdx], fy = pY[lookIdx];
    var boomerWatch = roleInfo.oppClearDanger || roleInfo.oppDeepReady;

    var tx, ty, label;
    if (fy > 1600.0 && !roleInfo.oppClearDanger) {
      // Adaptive depth: hold aggressive midfield when opponents are forward/chasing, drop deeper when a boomer-clear defender is lined up!
      tx = clamp(fx * 0.24, -1100.0, 1100.0);
      ty = boomerWatch ? clamp(fy - 4150.0, -3200.0, -750.0) : clamp(fy - 3400.0, -2500.0, 200.0);
      label = "3rd · Midfield anchor";
    } else if (fy > -1100.0) {
      tx = clamp(fx * 0.26, -1020.0, 1020.0);
      ty = clamp(fy - (boomerWatch ? 3550.0 : 2750.0), -4720.0, boomerWatch ? -1750.0 : -1400.0);
      label = "3rd · Deep shadow";
    } else {
      var backpostX = fx >= 0 ? -620.0 : 620.0;
      tx = backpostX;
      ty = -4760.0;
      label = "3rd · Backpost guard";
    }

    if (dist2D(tx, ty, ball.x, ball.y) < 1150.0 && fy > -3600.0) {
      ty = clamp(ball.y - 1600.0, -4820.0, -800.0);
    }

    // Boost farming on 3rd man: NEVER detour out to wide sidelines (|x| > 2600) while ball is in midfield/defensive half!
    var maxPadY = roleInfo.oppClearDanger ? Math.min(-1000.0, fy - 1600.0) : Math.min(400.0, fy - 1100.0);
    var maxDetour = (fy < -2000.0 || roleInfo.oppClearDanger) ? 350.0 : (car.boost < 45.0 ? 1150.0 : (car.boost < 72.0 ? 680.0 : 300.0));
    var pad = maybeDetourBoostPad(car, tx, ty, world.pads, maxDetour, maxPadY, ball.x, ball.y, 1050.0);
    if (pad.isPad) {
      var tooWideForMidfield = (fy < 1000.0 && Math.abs(pad.x) > 2600.0 && car.boost > 22.0);
      if (!tooWideForMidfield && !(fy < -2200.0 && pad.isBig && dist2D(car.x, car.y, pad.x, pad.y) > 850.0)) {
        tx = pad.x; ty = pad.y;
        label = "3rd · Boost & defend";
      }
    }

    var dToT = dist2D(car.x, car.y, tx, ty);
    var urgentBack = (roleInfo.oppClearDanger && car.y > ty + 850.0 && fy < 800.0);
    var desiredSpd = urgentBack ? 2150.0 : (dToT > 1600.0 ? 1850.0 : (dToT > 600.0 ? 1320.0 : 780.0));

    // Smart backpost stance: stay angled ACROSS goal facing the ball side (never turned backward when a shot arrives!)
    if (dToT < 310.0 && fy < -1000.0) {
      var ballSideX = fx >= 0 ? 450.0 : -450.0;
      tx = clamp(car.x * 0.25 + ballSideX * 0.75, -720.0, 720.0);
      ty = -4680.0;
      desiredSpd = 460.0;
    }

    var allowBoost = (urgentBack && car.boost > 18.0) || (car.boost > 52.0 && dToT > 1700.0 && fy < 600.0) || (car.y > ball.y + 350.0 && car.boost > 28.0);
    var allowFlip = (dToT > 1850.0 && car.boost < 58.0);
    var ctrl = driveTo(car, tx, ty, desiredSpd, allowBoost, allowFlip, ball, obs.tick);
    return { controls: ctrl, intent: { role: "shadow", label: label } };
  }

  return {
    bot: {
      reset: function (meta) {
        state.mode = (meta && meta.mode) ? meta.mode : "match";
        state.dodgeActive = false;
        state.dodgeStage = 0;
        state.dodgeTick = 0;
        state.dodgeEndTick = -100;
        state.aerialActive = false;
        state.aerialStage = 0;
        state.aerialTick = 0;
        state.stuckTicks = 0;
        state.unstuckUntil = -100;
        state.lastTick = -1;
      },

      step: function (obs) {
        var world = canonicalize(obs);
        var car = world.myCar;
        if (!car || car.isDemoed) {
          state.dodgeActive = false;
          state.aerialActive = false;
          return {
            controls: { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false },
            intent: { role: "demoed", label: "Respawning" }
          };
        }

        if (obs.is_kickoff_pause || obs.tick < state.lastTick) {
          state.dodgeActive = false;
          state.aerialActive = false;
          state.stuckTicks = 0;
        }
        state.lastTick = obs.tick;

        var pred = predictBall(world.ball);

        if (state.aerialActive) {
          var gtx = state.aerialIsSave
            ? (world.ball.x >= 0 ? 3500.0 : -3500.0)
            : (world.ball.y > -1000.0 ? chooseGoalTargetX(world.ball.x, world.ball.y, world.opps) : (world.ball.x >= 0 ? 3200.0 : -3200.0));
          var airCtrl = stepAerial(car, world.ball, obs.tick, gtx);
          if (airCtrl) {
            return { controls: airCtrl, intent: { role: state.aerialIsSave ? "defend" : "attack", label: state.aerialIsSave ? "Aerial save!" : "Aerial flight" } };
          }
        }

        if (state.dodgeActive) {
          var dodgeCtrl = stepDodge(car, world.ball, obs.tick);
          if (dodgeCtrl) {
            return { controls: dodgeCtrl, intent: { role: "attack", label: "Flipping" } };
          }
        }

        if (!car.onGround && car.z > 55.0) {
          return {
            controls: airRecovery(car, world.ball.x, world.ball.y),
            intent: { role: "recover", label: "Air recovery" }
          };
        }

        var roles = assignRoles(world, pred, obs);
        var myRole = roles[car.id];

        if (myRole.koRole) {
          return stepKickoff(car, myRole.koRole, world, obs);
        }
        if (myRole.role === "FIRST") {
          return stepFirstMan(car, myRole, world, pred, obs);
        }
        if (myRole.role === "SECOND") {
          return stepSecondMan(car, myRole, world, pred, obs);
        }
        return stepThirdMan(car, myRole, world, pred, obs);
      }
    }
  };
})();
