// Sky Volley Bot v6 - Optimized Continuous Air-Carry + Surgical 1-Touch Shot + Hard Safety Shield
var RocketBotModule = (function () {
  var GRAV = 650.0;
  var A_THROT = 66.667;
  var DT = 1.0 / 30.0;
  var K_DRAG = -Math.log(0.97);
  var G_OVER_K = GRAV / K_DRAG;

  var T_ROLL = 38.3495, D_ROLL = 4.7937;
  var T_PITCH = 12.4636, D_PITCH = 2.8762;
  var T_YAW = 9.1080, D_YAW = 1.9175;

  var D120 = Math.pow(0.97, 1.0 / 120.0);
  var D4 = D120 * D120 * D120 * D120;
  var B_PV = (D120 + D120*D120 + D120*D120*D120 + D4) / 120.0;
  var B_VG = -(650.0 / 120.0) * (1.0 + D120 + D120*D120 + D120*D120*D120);
  var B_PG = -(650.0 / 14400.0) * (1.0 + (1.0 + D120) + (1.0 + D120 + D120*D120) + (1.0 + D120 + D120*D120 + D120*D120*D120));

  // Tuned parameters
  var P = {"useShot": 0.3299, "tLead": 0.1234, "tLeadDist": 0.0001, "aimOppX": 528.8801, "offXScale": 0.0192, "offXMax": 74.5857, "offY": 100.1582, "offZ": 140.5524, "pushXRate": 3.653, "pushY": 322.2878, "pushZ": 439.9338, "kpH": 4.4742, "kdH": 3.9027, "kpZ": 3.7076, "kdZ": 1.8197, "boostTh": 315.8612, "alignTh": 0.5844, "hoverZ": 610.5528};
  var burnTicks = 0;
  var lastShot = null;

  var NORMALS = (function () {
    var list = [];
    var azDeg = [-52, -30, -12, 0, 12, 30, 52];
    var elDeg = [-18, 4, 24, 44, 62, 78];
    for (var i = 0; i < elDeg.length; i++) {
      var el = elDeg[i] * Math.PI / 180.0;
      var ce = Math.cos(el), se = Math.sin(el);
      for (var j = 0; j < azDeg.length; j++) {
        if (elDeg[i] >= 72 && Math.abs(azDeg[j]) > 32) continue;
        var az = azDeg[j] * Math.PI / 180.0;
        list.push([Math.sin(az) * ce, Math.cos(az) * ce, se]);
      }
    }
    return list;
  })();

  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
  function dot3(a, b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }

  function axisCtrl(e, v, T, D, alwaysDamp) {
    var eLead = e - v * (0.35 * DT);
    var aEff = T * 0.95;
    var tau = 0.038;
    var eLin = aEff * tau * tau;
    var ae = Math.abs(eLead);
    var vDes = ae <= eLin ? eLead / tau : (eLead > 0 ? 1 : -1) * Math.sqrt(2.0 * aEff * (ae - 0.5 * eLin));
    vDes = clamp(vDes, -5.5, 5.5);
    var accReq = (vDes - v) / 0.033;
    if (alwaysDamp) accReq += D * v;
    else { var absU = Math.abs(accReq / T); if (absU < 1.0) accReq += D * v * (1.0 - absU); }
    return clamp(accReq / T, -1.0, 1.0);
  }

  function orientCar(car, dF, dU) {
    var F = car.forward, R = car.right, U = car.up, w = car.ang_vel;
    var ff = dot3(dF, F), fr = dot3(dF, R), fu = dot3(dF, U);
    var angle = Math.acos(clamp(ff, -1.0, 1.0));
    var s = Math.sqrt(fu*fu + fr*fr);
    var ep = s > 1e-5 ? angle * (fu / s) : (ff < 0 ? Math.PI : 0.0);
    var ey = s > 1e-5 ? angle * (fr / s) : 0.0;
    var wF = dot3(w, F), wR = dot3(w, R), wU = dot3(w, U);
    var refU = Math.abs(dF[2]) > 0.90 ? [0, -1, 0] : dU;
    var roll = angle > 0.28 ? clamp(wF * 0.75, -1, 1) : axisCtrl(Math.atan2(dot3(refU, R), dot3(refU, U)), -wF, T_ROLL, D_ROLL, true);
    return { pitch: axisCtrl(ep, -wR, T_PITCH, D_PITCH, false), yaw: axisCtrl(ey, wU, T_YAW, D_YAW, false), roll: roll, angle: angle };
  }

  function predictBall(ball, nSteps) {
    var px = ball.pos[0], py = ball.pos[1], pz = ball.pos[2];
    var vx = ball.vel[0], vy = ball.vel[1], vz = ball.vel[2];
    var out = new Array(nSteps + 1);
    out[0] = [px, py, pz, vx, vy, vz];
    for (var i = 1; i <= nSteps; i++) {
      px += B_PV * vx; py += B_PV * vy; pz += B_PV * vz + B_PG;
      vx *= D4; vy *= D4; vz = D4 * vz + B_VG;
      out[i] = [px, py, pz, vx, vy, vz];
    }
    return out;
  }

  function predictBallHit(nx, ny, nz, fx, fy, fz, vcx, vcy, vcz, vbx, vby, vbz) {
    var rvx = vcx - vbx, rvy = vcy - vby, rvz = vcz - vbz;
    var vn = rvx*nx + rvy*ny + rvz*nz;
    if (vn <= 35.0) return null;
    var rvSpd = Math.sqrt(rvx*rvx + rvy*rvy + rvz*rvz);
    var nDotF = nx*fx + ny*fy + nz*fz;
    var ex = nx - 0.35 * nDotF * fx;
    var ey = ny - 0.35 * nDotF * fy;
    var ez = (nz - 0.35 * nDotF * fz) * 0.35;
    var eMag = Math.sqrt(ex*ex + ey*ey + ez*ez);
    if (eMag < 1e-5) { ex = nx; ey = ny; ez = nz; eMag = 1.0; }
    ex /= eMag; ey /= eMag; ez /= eMag;
    var dvx = 0.573 * vn * nx + 0.666 * rvSpd * ex + 0.174 * rvx;
    var dvy = 0.573 * vn * ny + 0.666 * rvSpd * ey + 0.174 * rvy;
    var dvz = 0.573 * vn * nz + 0.666 * rvSpd * ez + 0.174 * rvz;
    return [vbx + dvx, vby + dvy, vbz + dvz];
  }

  function evalShot(x0, y0, z0, vx, vy, vz, minZNet) {
    if (vy < 120.0) return null;
    var zPeak = z0;
    if (vz > 0) {
      var expPk = G_OVER_K / (vz + G_OVER_K);
      var tPk = -Math.log(expPk) / K_DRAG;
      var Epk = (1.0 - expPk) / K_DRAG;
      zPeak = z0 + vz * Epk - G_OVER_K * (tPk - Epk);
      if (zPeak > 1830.0) return null;
    }
    var zNet = z0, tNet = 0.0;
    if (y0 < 0.0) {
      var Enet = -y0 / vy;
      var arg = 1.0 - K_DRAG * Enet;
      if (arg <= 0.02) return null;
      tNet = -Math.log(arg) / K_DRAG;
      zNet = z0 + vz * Enet - G_OVER_K * (tNet - Enet);
      if (zNet < minZNet) return null;
      var xNet = x0 + vx * Enet;
      if (Math.abs(xNet) > 2040.0) return null;
    }
    var disc = vz * vz + 1300.0 * (z0 - 150.0);
    if (disc <= 0) return null;
    var t = (vz + Math.sqrt(disc)) / 650.0;
    if (t <= tNet + 0.06 || t > 5.0) return null;
    for (var it = 0; it < 4; it++) {
      var ek = Math.exp(-K_DRAG * t), E = (1.0 - ek) / K_DRAG;
      var zt = z0 + vz * E - G_OVER_K * (t - E), vzt = vz * ek - G_OVER_K * (1.0 - ek);
      if (Math.abs(vzt) < 10.0) break;
      t -= (zt - 150.0) / vzt;
      if (t < 0.05) { t = 0.05; break; }
    }
    var EL = (1.0 - Math.exp(-K_DRAG * t)) / K_DRAG;
    var landX = x0 + vx * EL, landY = y0 + vy * EL;
    if (Math.abs(landX) > 2040.0 || landY < 130.0 || landY > 3040.0) return null;
    return { landX: landX, landY: landY, tLand: t, zNet: zNet, zPeak: zPeak };
  }

  function applySafetyBarrier(car, ax, ay, az) {
    var px = car.pos[0], py = car.pos[1], pz = car.pos[2];
    var vx = car.vel[0], vy = car.vel[1], vz = car.vel[2];
    var F = car.forward;

    var angUp = Math.acos(clamp(F[2], -1.0, 1.0));
    var tTurnUp = 0.05 + 0.16 * (angUp / Math.PI);
    var vDn = vz < 0 ? -vz : 0.0;
    var vDnEnd = vDn + GRAV * tTurnUp;
    var dStopZ = vDn * tTurnUp + 0.5 * GRAV * tTurnUp * tTurnUp + (vDnEnd * vDnEnd) / (2.0 * 440.0);
    var zMargin = pz - 188.0;
    if (vDn > 50.0 && zMargin < dStopZ + 42.0) {
      if (zMargin < dStopZ + 8.0) {
        var emergJump = (car.has_flip && !car.on_ground && car.up[2] > 0.65 && pz < 290.0 && vz < -220.0);
        return { ax: ax * 0.25, ay: ay * 0.25, az: 600.0, overrideDir: [0.0, 0.0, 1.0], emergencyJump: emergJump };
      }
      var azReq = (vDn * vDn) / (2.0 * Math.max(zMargin, 25.0)) + 80.0;
      if (az < azReq) az = azReq;
    } else if (pz < 200.0 && vz < 50.0) {
      return { ax: ax * 0.3, ay: ay * 0.3, az: 550.0, overrideDir: [0.0, 0.0, 1.0], emergencyJump: false };
    }

    if (vz > 0) {
      var dCeil = (1900.0 - 115.0) - pz;
      var stopFree = (vz * vz) / (2.0 * 595.0);
      if (dCeil < stopFree + 60.0) {
        if (az > -GRAV) az = -GRAV;
        if (dCeil < stopFree - 10.0) {
          return { ax: ax * 0.2, ay: ay * 0.2, az: -1500.0, overrideDir: [0.0, 0.0, -1.0], emergencyJump: false };
        }
      }
    }

    var aBrakeH = 720.0;
    if (vx > 0) {
      var tTX = 0.08 + 0.22 * (Math.acos(clamp(-F[0], -1, 1)) / Math.PI);
      var dStop = vx * tTX + (vx * vx) / (2.0 * aBrakeH);
      var dWall = (2200.0 - 125.0) - px;
      if (dWall < dStop + 45.0) {
        ax = Math.min(ax, -(vx * vx) / (2.0 * Math.max(dWall - vx * tTX * 0.5, 20.0)) - 220.0);
        if (dWall < dStop - 10.0) return { ax: -900, ay: 0, az: 0, overrideDir: [-0.82, 0, 0.57], emergencyJump: false };
      }
    }
    if (vx < 0) {
      var tTX2 = 0.08 + 0.22 * (Math.acos(clamp(F[0], -1, 1)) / Math.PI);
      var dStop2 = (-vx) * tTX2 + (vx * vx) / (2.0 * aBrakeH);
      var dWall2 = px - (-2200.0 + 125.0);
      if (dWall2 < dStop2 + 45.0) {
        ax = Math.max(ax, (vx * vx) / (2.0 * Math.max(dWall2 + vx * tTX2 * 0.5, 20.0)) + 220.0);
        if (dWall2 < dStop2 - 10.0) return { ax: 900, ay: 0, az: 0, overrideDir: [0.82, 0, 0.57], emergencyJump: false };
      }
    }
    if (vy > 0) {
      var tTY = 0.08 + 0.22 * (Math.acos(clamp(-F[1], -1, 1)) / Math.PI);
      var dStopY = vy * tTY + (vy * vy) / (2.0 * aBrakeH);
      var dWallY = (300.0 - 105.0) - py;
      if (dWallY < dStopY + 50.0) {
        ay = Math.min(ay, -(vy * vy) / (2.0 * Math.max(dWallY - vy * tTY * 0.5, 20.0)) - 260.0);
        if (dWallY < dStopY - 10.0) return { ax: 0, ay: -900, az: 0, overrideDir: [0, -0.82, 0.57], emergencyJump: false };
      }
    }
    if (vy < 0) {
      var tTY2 = 0.08 + 0.22 * (Math.acos(clamp(F[1], -1, 1)) / Math.PI);
      var dStopY2 = (-vy) * tTY2 + (vy * vy) / (2.0 * aBrakeH);
      var dWallY2 = py - (-3200.0 + 125.0);
      if (dWallY2 < dStopY2 + 45.0) {
        ay = Math.max(ay, (vy * vy) / (2.0 * Math.max(dWallY2 + vy * tTY2 * 0.5, 20.0)) + 220.0);
        if (dWallY2 < dStopY2 - 10.0) return { ax: 0, ay: 900, az: 0, overrideDir: [0, 0.82, 0.57], emergencyJump: false };
      }
    }
    return { ax: ax, ay: ay, az: az, overrideDir: null, emergencyJump: false };
  }

  function fly(car, ax, ay, az, dU, forceNose, boostThresh, alignThresh) {
    var safe = applySafetyBarrier(car, ax, ay, az);
    ax = safe.ax; ay = safe.ay; az = safe.az;

    if (safe.emergencyJump) {
      return {
        controls: {
          throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0,
          jump: true, boost: true, handbrake: false
        }
      };
    }

    var tx = ax, ty = ay, tz = az + GRAV;
    var coast = (!safe.overrideDir && tz < 60.0 && Math.hypot(tx, ty) < 280.0 && car.pos[2] < 1650.0);
    if (!safe.overrideDir && !coast && tz < 0.0 && car.pos[2] < 550.0) tz = 80.0;
    var tMag = Math.sqrt(tx*tx + ty*ty + tz*tz);

    var dF;
    if (safe.overrideDir) dF = safe.overrideDir;
    else if (forceNose) dF = forceNose;
    else if (coast) dF = [0.0, 0.35, 0.937];
    else if (tMag > 25.0) dF = [tx / tMag, ty / tMag, tz / tMag];
    else dF = [0.0, 0.25, 0.968];

    var ori = orientCar(car, dF, dU);
    var align = dot3(car.forward, dF);
    var proj = tx * car.forward[0] + ty * car.forward[1] + tz * car.forward[2];

    var boost = false;
    if (safe.overrideDir) boost = align > 0.45;
    else if (coast) boost = false;
    else if (burnTicks > 0 && burnTicks < 3) boost = true;
    else boost = (align > alignThresh && proj > boostThresh);

    if (burnTicks > 0 && burnTicks < 3) burnTicks++;
    else if (boost) burnTicks++;
    else burnTicks = 0;

    return {
      controls: {
        throttle: 1.0, steer: 0.0,
        pitch: ori.pitch, yaw: ori.yaw, roll: ori.roll,
        jump: false, boost: boost, handbrake: false
      }
    };
  }

  return {
    bot: {
      reset(meta) { burnTicks = 0; lastShot = null; },
      step(obs) {
        var me = null, opp = null;
        for (var i = 0; i < obs.cars.length; i++) {
          if (obs.cars[i].id === obs.my_car_id) me = obs.cars[i];
          else opp = obs.cars[i];
        }
        if (!me) return { controls: { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false } };

        var now = obs.tick * DT;
        var ball = obs.ball;
        var pred = predictBall(ball, 100);

        var ballAlreadyGoingOver = false;
        if (obs.volley && obs.volley.touched_last && ball.vel[1] > 160.0) {
          var curShot = evalShot(ball.pos[0], ball.pos[1], ball.pos[2], ball.vel[0], ball.vel[1], ball.vel[2], 760.0);
          if (curShot) ballAlreadyGoingOver = true;
        }

        var ballThreat = false;
        var firstOurK = -1;
        var dropK = 99;
        for (var kk = 0; kk <= 99; kk++) {
          var bp = pred[kk];
          if (bp[2] < 165.0) { dropK = kk; break; }
          if (bp[1] <= 180.0 && firstOurK < 0) firstOurK = kk;
          if (bp[1] <= 80.0 && bp[2] < 1860.0 && Math.abs(bp[0]) < 2180.0) ballThreat = true;
        }
        if (ballAlreadyGoingOver) ballThreat = false;

        var px = me.pos[0], py = me.pos[1], pz = me.pos[2];
        var vx = me.vel[0], vy = me.vel[1], vz = me.vel[2];
        var fx0 = me.forward[0], fy0 = me.forward[1], fz0 = me.forward[2];
        var clock = obs.volley ? obs.volley.clock : 7.0;
        var oppX = opp ? opp.pos[0] : 0.0;
        var oppY = opp ? opp.pos[1] : 1500.0;
        var oppVx = opp ? opp.vel[0] : 0.0;
        var oppVy = opp ? opp.vel[1] : 0.0;

        if (ballThreat) {
          var kStart = Math.max(2, firstOurK);
          var kEnd = Math.min(88, Math.max(kStart, dropK - 2));

          // TIER 1: SURGICAL 1-TOUCH SHOT OVER THE NET!
          if (P.useShot > 0.5) {
            var bestShot = null, bestShotScore = -1e9;
            for (var k = kStart; k <= kEnd; k += (k < 16 ? 1 : 2)) {
              var b = pred[k];
              if (b[2] < 210.0 || b[2] > 1800.0 || Math.abs(b[0]) > 2080.0 || b[1] < -3060.0 || b[1] > 175.0) continue;
              var tH = k * DT;
              if (obs.volley && obs.volley.mine && tH > clock - 0.16) break;
              var invT2 = 2.0 / (tH * tH);
              var opx = clamp(oppX + oppVx * Math.min(tH + 0.35, 0.9), -2000.0, 2000.0);
              var opy = clamp(oppY + oppVy * Math.min(tH + 0.35, 0.9), 200.0, 3000.0);
              var tAbs = now + tH;
              for (var ni = 0; ni < NORMALS.length; ni++) {
                var n = NORMALS[ni];
                var nx = n[0], ny = n[1], nz = n[2];
                var pfx = b[0] - 150.0 * nx, pfy = b[1] - 150.0 * ny, pfz = b[2] - 150.0 * nz;
                if (pfz < 210.0 || pfz > 1790.0 || Math.abs(pfx) > 2070.0 || pfy < -3050.0 || pfy > 195.0) continue;
                var ax = (pfx - px - vx * tH) * invT2;
                var ay = (pfy - py - vy * tH) * invT2;
                var az = (pfz - pz - vz * tH) * invT2;
                var thx = ax, thy = ay, thz = az + GRAV;
                var thMag = Math.sqrt(thx*thx + thy*thy + thz*thz);
                if (thMag > 1110.0) continue;
                var fhx = thMag > 20.0 ? thx / thMag : nx;
                var fhy = thMag > 20.0 ? thy / thMag : ny;
                var fhz = thMag > 20.0 ? thz / thMag : nz;
                var dotF = clamp(fx0*fhx + fy0*fhy + fz0*fhz, -1.0, 1.0);
                var tTurn = 0.04 + 0.18 * (Math.acos(dotF) / Math.PI);
                if (tH > 0.16 && thMag > 1115.0 * Math.max(0.50, (tH - 0.22 * tTurn) / tH)) continue;
                if (tH > 0.26) {
                  var tm = 0.5 * tH;
                  var mx = px + vx*tm + 0.5*ax*tm*tm;
                  var my = py + vy*tm + 0.5*ay*tm*tm;
                  var mz = pz + vz*tm + 0.5*az*tm*tm;
                  if (mz < 215.0 || mz > 1805.0 || Math.abs(mx) > 2080.0 || my < -3070.0 || my > 215.0) continue;
                  var km = k >> 1;
                  if (km >= 1 && km <= k - 3) {
                    var bm = pred[km];
                    var ddx = mx - bm[0], ddy = my - bm[1], ddz = mz - bm[2];
                    if (ddx*ddx + ddy*ddy + ddz*ddz < 158.0 * 158.0) continue;
                  }
                }
                var vfx = vx + ax * tH, vfy = vy + ay * tH, vfz = vz + az * tH;
                if (vfx*vfx + vfy*vfy + vfz*vfz > 2260.0*2260.0) continue;
                var vOut = predictBallHit(nx, ny, nz, fhx, fhy, fhz, vfx, vfy, vfz, b[3], b[4], b[5]);
                if (!vOut) continue;
                var traj = evalShot(b[0], b[1], b[2], vOut[0], vOut[1], vOut[2], 780.0);
                if (!traj) continue;
                var oppDist = Math.hypot(traj.landX - opx, traj.landY - opy);
                var rivalTime = Math.sqrt(2.0 * oppDist / 900.0);
                var unsave = rivalTime - traj.tLand;
                var netMargin = Math.min((traj.zNet - 780.0) / 300.0, 0.45);
                var effortPen = (thMag / 1110.0) * 0.40;
                var hyst = (lastShot && Math.abs(tAbs - lastShot.tAbs) < 0.28 && Math.hypot(traj.landX - lastShot.landX, traj.landY - lastShot.landY) < 650.0) ? 0.45 : 0.0;
                var score = unsave * 2.2 + (oppDist / 1500.0) * 0.65 + netMargin - tH * 0.45 - effortPen + hyst;
                if (score > bestShotScore) {
                  bestShotScore = score;
                  bestShot = { tH: tH, tAbs: tAbs, ax: ax, ay: ay, az: az, dir: [nx, ny, nz], traj: traj };
                }
              }
            }
            if (bestShot) {
              lastShot = { tAbs: bestShot.tAbs, landX: bestShot.traj.landX, landY: bestShot.traj.landY };
              var outS = fly(me, bestShot.ax, bestShot.ay, bestShot.az, [0, 0, 1], bestShot.tH <= 0.14 ? bestShot.dir : null, 340.0, 0.48);
              outS.intent = { role: "attack", label: "shot" };
              return outS;
            }
          }

          // TIER 2: TUNABLE CLOSED-LOOP AIR-CARRY / JUGGLE OVER THE NET!
          var distB = Math.hypot(ball.pos[0] - px, ball.pos[1] - py, ball.pos[2] - pz);
          var kLook = clamp(Math.round(P.tLead * 30.0 + distB * P.tLeadDist), 1, Math.min(25, Math.max(1, dropK - 1)));
          var bL = pred[kLook];

          // Aim ball laterally away from opponent when close to net, otherwise toward center!
          var aimX = bL[1] > -900.0 ? (oppX >= 0 ? -P.aimOppX : P.aimOppX) : 0.0;
          var xOff = clamp((bL[0] - aimX) * P.offXScale, -P.offXMax, P.offXMax);
          // Dynamic y-offset: more behind ball when further from net or ball moving slowly!
          var yOff = P.offY;
          var zOff = P.offZ;

          var tx = clamp(bL[0] - xOff, -2050.0, 2050.0);
          var ty = clamp(bL[1] - yOff, -3040.0, 180.0);
          var tz = clamp(bL[2] - zOff, 210.0, 1680.0);

          // Desired velocity: match ball vel + controlled forward/up push!
          var vdx = bL[3] - xOff * P.pushXRate;
          var vdy = bL[4] + P.pushY;
          var vdz = bL[5] + P.pushZ;

          var axC = P.kpH * (tx - px) + P.kdH * (vdx - vx);
          var ayC = P.kpH * (ty - py) + P.kdH * (vdy - vy);
          var azC = P.kpZ * (tz - pz) + P.kdZ * (vdz - vz);

          // If car is ABOVE ball (pz > ball.z - 55), drop cleanly underneath!
          if (pz > ball.pos[2] - 55.0) {
            azC = -650.0;
          }

          lastShot = null;
          var outC = fly(me, axC, ayC, azC, [0, 0, 1], null, P.boostTh, P.alignTh);
          outC.intent = { role: "attack", label: "carry" };
          return outC;
        }

        // DEFENSIVE READY POSITION
        lastShot = null;
        var hx = clamp(ball.pos[0] * 0.55, -1100.0, 1100.0);
        var hy = -1250.0;
        var hz = P.hoverZ;
        var outH = fly(me, 2.6*(hx - px) - 2.4*vx, 2.6*(hy - py) - 2.4*vy, 2.6*(hz - pz) - 2.4*vz, [0, 0, 1], null, 450.0, 0.55);
        outH.intent = { role: "defend", label: "hover" };
        return outH;
      },
    },
  };
})();
