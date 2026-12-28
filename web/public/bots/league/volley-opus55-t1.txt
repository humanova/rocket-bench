var RocketBotModule = (function () {
  var G = 650, BOOST = 1058.33, DT = 1 / 30;
  var P = {
    homeY: -1700, homeZ: 1000, R: 135, sfac: 1.45, amax: 820, vmaxOut: 2100,
    netZ: 900, rivalA: 650, rivalReach: 170
  };
  var st = { lastBoost: 0, sd: 0 };

  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }

  // orientation controller: aim forward at (fx,fy,fz), keep roof toward (ux,uy,uz)
  function orient(car, fx, fy, fz, ux, uy, uz, c) {
    var f = car.forward, r = car.right, u = car.up, w = car.ang_vel;
    // target right = up x forward  (since f x r = u  => r = u x f)
    var rx = uy * fz - uz * fy, ry = uz * fx - ux * fz, rz = ux * fy - uy * fx;
    // R = Mt * Mc^T, Mt cols (ft, rt, ut), Mc cols (f, r, u)
    var R00 = fx * f[0] + rx * r[0] + ux * u[0], R01 = fx * f[1] + rx * r[1] + ux * u[1], R02 = fx * f[2] + rx * r[2] + ux * u[2];
    var R10 = fy * f[0] + ry * r[0] + uy * u[0], R11 = fy * f[1] + ry * r[1] + uy * u[1], R12 = fy * f[2] + ry * r[2] + uy * u[2];
    var R20 = fz * f[0] + rz * r[0] + uz * u[0], R21 = fz * f[1] + rz * r[1] + uz * u[1], R22 = fz * f[2] + rz * r[2] + uz * u[2];
    var tr = R00 + R11 + R22;
    var ang = Math.acos(clamp((tr - 1) / 2, -1, 1));
    var ex = R21 - R12, ey = R02 - R20, ez = R10 - R01;
    var sn = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (sn > 1e-6) { var k = ang / sn; ex *= k; ey *= k; ez *= k; } else { ex = 0; ey = 0; ez = 0; }
    var ep = -(ex * r[0] + ey * r[1] + ez * r[2]);
    var eyw = ex * u[0] + ey * u[1] + ez * u[2];
    var er = -(ex * f[0] + ey * f[1] + ez * f[2]);
    var wp = -(w[0] * r[0] + w[1] * r[1] + w[2] * r[2]);
    var wy = w[0] * u[0] + w[1] * u[1] + w[2] * u[2];
    var wr = -(w[0] * f[0] + w[1] * f[1] + w[2] * f[2]);
    var wdp = (ep > 0 ? 1 : -1) * Math.min(5.5, Math.sqrt(2 * 0.6 * 12.4 * Math.abs(ep)));
    var wdy = (eyw > 0 ? 1 : -1) * Math.min(5.5, Math.sqrt(2 * 0.6 * 9.1 * Math.abs(eyw)));
    var wdr = (er > 0 ? 1 : -1) * Math.min(5.5, Math.sqrt(2 * 0.5 * 36 * Math.abs(er)));
    if (Math.abs(ep) < 0.08) wdp = ep * 5;
    if (Math.abs(eyw) < 0.08) wdy = eyw * 5;
    if (Math.abs(er) < 0.08) wdr = er * 7;
    c.pitch = clamp((wdp - wp) / (12.4 * 0.15), -1, 1);
    c.yaw = clamp((wdy - wy) / (9.1 * 0.15), -1, 1);
    c.roll = clamp((wdr - wr) / (36 * 0.12), -1, 1);
    return fx * f[0] + fy * f[1] + fz * f[2];
  }

  // apply desired thrust accel vector (world), returns controls
  function thrust(car, ax, ay, az, c, upHint) {
    var m = Math.sqrt(ax * ax + ay * ay + az * az);
    if (m < 1e-3) { ax = 0; ay = 0; az = 1; m = 1; }
    var fx = ax / m, fy = ay / m, fz = az / m;
    var minfz = car.pos[2] < 1300 ? 0.3 : 0.0;
    if (car.pos[2] < 600) minfz = 0.5;
    if (car.pos[2] > 1650) minfz = -0.5;
    if (fz < minfz) { var hh = Math.sqrt(fx * fx + fy * fy); var sc = Math.sqrt(1 - minfz * minfz) / (hh > 1e-6 ? hh : 1); fx *= sc; fy *= sc; fz = minfz; }
    // roof hint: toward -y (back) so the nose up, or toward world up
    var ux = car.up[0], uy = car.up[1], uz = car.up[2];
    if (upHint) { ux = upHint[0]; uy = upHint[1]; uz = upHint[2]; }
    // make roof orthogonal-ish
    var d = ux * fx + uy * fy + uz * fz;
    ux -= d * fx; uy -= d * fy; uz -= d * fz;
    var um = Math.sqrt(ux * ux + uy * uy + uz * uz);
    if (um < 0.1) { ux = 0; uy = -1; uz = 0; d = uy * fy; ux -= d * fx; uy -= d * fy; uz -= d * fz; um = Math.sqrt(ux * ux + uy * uy + uz * uz); }
    ux /= um; uy /= um; uz /= um;
    var ff = orient(car, fx, fy, fz, ux, uy, uz, c);
    // sigma-delta boost on the projected thrust
    var f = car.forward;
    var along = ax * f[0] + ay * f[1] + az * f[2];
    var want = ff > 0.5 ? along : 0;
    if (ff <= 0.5 && f[2] > 0.5 && car.vel[2] < 0 && car.pos[2] < 900) want = BOOST;
    st.sd += want * DT;
    var b = false;
    if (st.sd > 0.5 * BOOST * DT) { b = true; st.sd -= BOOST * DT; }
    if (st.sd < -BOOST * DT) st.sd = -BOOST * DT;
    if (st.sd > 2 * BOOST * DT) st.sd = 2 * BOOST * DT;
    c.boost = b;
    c.throttle = 1;
    return b;
  }

  function predictBall(b, n, dt) {
    var px = b.pos[0], py = b.pos[1], pz = b.pos[2], vx = b.vel[0], vy = b.vel[1], vz = b.vel[2];
    var out = new Array(n);
    var damp = Math.pow(0.97, dt / 2);
    for (var i = 0; i < n; i++) {
      // two half substeps
      vz -= G * dt / 2; vx *= damp; vy *= damp; vz *= damp;
      px += vx * dt / 2; py += vy * dt / 2; pz += vz * dt / 2;
      vz -= G * dt / 2; vx *= damp; vy *= damp; vz *= damp;
      px += vx * dt / 2; py += vy * dt / 2; pz += vz * dt / 2;
      out[i] = [px, py, pz, vx, vy, vz];
    }
    return out;
  }

  // choose outgoing ball velocity from ball position B (with ball vel vb) given rival state at time tHit from now
  function chooseShot(B, rv, tHit, cdx, cdy, cdz) {
    var best = null, bestS = -1e9;
    var LX = [-1900, -1200, -500, 0, 500, 1200, 1900];
    var LY = [500, 1000, 1600, 2200, 2800];
    var TT = [0.7, 0.9, 1.1, 1.35, 1.6, 1.9];
    var rpx = rv.pos[0] + rv.vel[0] * tHit, rpy = rv.pos[1] + rv.vel[1] * tHit, rpz = rv.pos[2] + rv.vel[2] * tHit;
    var rvx = rv.vel[0], rvy = rv.vel[1], rvz = rv.vel[2];
    for (var a = 0; a < 7; a++) for (var bI = 0; bI < 5; bI++) for (var k = 0; k < 6; k++) {
      var T = TT[k];
      var lx = LX[a], ly = LY[bI], lz = 120;
      var vx = (lx - B[0]) / T, vy = (ly - B[1]) / T, vz = (lz - B[2]) / T + 0.5 * G * T;
      // drag compensation
      var dc = 1 + 0.015 * T; vx *= dc; vy *= dc;
      var sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
      if (sp > P.vmaxOut || vy < 200) continue;
      var gx = vx - B[3], gy = vy - B[4], gz = vz - B[5];
      var gm = Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-6;
      var cs = (gx * cdx + gy * cdy + gz * cdz) / gm;
      if (cs < 0.55) continue;
      var tn = -B[1] / vy;
      var zn = B[2] + vz * tn - 0.5 * G * tn * tn;
      if (zn < P.netZ) continue;
      if (vz > 0 && B[2] + vz * vz / (2 * G) > 1780) continue;
      // rival margin along the trajectory on their side
      var mn = 1e9;
      for (var q = 0; q <= 6; q++) {
        var tau = tn + (T - tn) * q / 6;
        var X = B[0] + vx * tau, Y = B[1] + vy * tau, Z = B[2] + vz * tau - 0.5 * G * tau * tau;
        var tt = tau + tHit;
        var dx = X - rpx - rvx * tau, dy = Y - rpy - rvy * tau, dz = Z - rpz - (rvz * tau - 0) ;
        var dist = Math.sqrt(dx * dx + dy * dy + dz * dz) - P.rivalReach;
        var m = dist - 0.5 * P.rivalA * tt * tt;
        if (m < mn) mn = m;
      }
      var s = mn + 300 * cs - 0.1 * gm - 150 * T - 0.15 * sp + (zn > 1100 ? 0 : (zn - 1100) * 0.5);
      if (s > bestS) { bestS = s; best = [vx, vy, vz, s, T, lx, ly]; }
    }
    return best;
  }

  function safety(me, c) {
    var p = me.pos, v = me.vel;
    // predicted stops
    var ax = 0, ay = 0, az = 0, danger = false;
    var stopY = p[1] + (v[1] > 0 ? v[1] * v[1] / (2 * 700) : 0);
    if (stopY > 180) { ay = -1100; danger = true; }
    var stopYb = p[1] - (v[1] < 0 ? v[1] * v[1] / (2 * 700) : 0);
    if (stopYb < -3050) { ay = 1100; danger = true; }
    var stopZ = p[2] + (v[2] < 0 ? v[2] * 0.35 - v[2] * v[2] / (2 * 350) : 0);
    if (stopZ < 330) { az = 1500; danger = true; }
    var stopZu = p[2] + (v[2] > 0 ? v[2] * v[2] / (2 * 1200) : 0);
    if (stopZu > 1800) { az = -900; danger = true; }
    var stopX = p[0] + (v[0] > 0 ? v[0] * v[0] / (2 * 700) : 0);
    if (stopX > 2050) { ax = -1100; danger = true; }
    var stopXb = p[0] - (v[0] < 0 ? v[0] * v[0] / (2 * 700) : 0);
    if (stopXb < -2050) { ax = 1100; danger = true; }
    if (!danger) return false;
    if (az === 0) az = G - v[2] * 1.0;
    thrust(me, ax, ay, az, c, null);
    return true;
  }

  function goTo(me, tx, ty, tz, tvx, tvy, tvz, c, kp, kd) {
    var p = me.pos, v = me.vel;
    var ax = kp * (tx - p[0]) + kd * (tvx - v[0]);
    var ay = kp * (ty - p[1]) + kd * (tvy - v[1]);
    var az = kp * (tz - p[2]) + kd * (tvz - v[2]) + G;
    var h = Math.sqrt(ax * ax + ay * ay);
    if (h > 800) { ax *= 800 / h; ay *= 800 / h; }
    az = clamp(az, 0, 1200);
    thrust(me, ax, ay, az, c, null);
  }

  var bot = {
    reset: function (meta) { st = { lastBoost: 0, sd: 0 }; },
    step: function (obs) {
      var c = { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
      var me = null, rv = null;
      for (var i = 0; i < obs.cars.length; i++) {
        if (obs.cars[i].id === obs.my_car_id) me = obs.cars[i]; else rv = obs.cars[i];
      }
      if (!me) return { controls: c };
      if (!rv) rv = me;
      var ball = obs.ball;
      var label = "idle";
      var N = 90;
      var path = predictBall(ball, N, DT);
      var p = me.pos, v = me.vel;
      var mine = obs.volley ? obs.volley.mine : ball.pos[1] < 0;
      // find intercept (aerial, constant accel)
      var found = -1, shot = null;
      var f0 = me.forward;
      var best = null;
      for (var k = 2; k < N; k++) {
        var B = path[k];
        if (B[2] < 230) break;
        if (B[1] > 60 || B[2] > 1820) continue;
        var T = k * DT, T2 = T * T;
        // approach direction from where we would be
        var qx = B[0] - p[0] - v[0] * T * 0.3, qy = B[1] - p[1] - v[1] * T * 0.3, qz = B[2] - p[2] - v[2] * T * 0.3;
        var qm = Math.sqrt(qx * qx + qy * qy + qz * qz) + 1e-6;
        var nx = qx / qm, ny = qy / qm, nz = qz / qm;
        var Cx = B[0] - nx * P.R, Cy = B[1] - ny * P.R, Cz = B[2] - nz * P.R;
        var ax = 2 * (Cx - p[0] - v[0] * T) / T2, ay = 2 * (Cy - p[1] - v[1] * T) / T2, az = 2 * (Cz - p[2] - v[2] * T) / T2 + G;
        var am = Math.sqrt(ax * ax + ay * ay + az * az);
        var cang = (ax * f0[0] + ay * f0[1] + az * f0[2]) / (am + 1e-6);
        var turnT = Math.acos(clamp(cang, -1, 1)) / 3.0 + 0.05;
        if (am < P.amax && T > turnT) {
          // arrival velocity
          var V1y = v[1] + (ay) * T;
          var stopY = Cy + (V1y > 0 ? V1y * V1y / (2 * 650) : 0);
          if (stopY > 220 || Cz < 260) continue;
          // must send ball forward: ny > 0.15 and outgoing crossing ok (checked roughly)
          var V1x = v[0] + ax * T, V1z = v[2] + (az - G) * T;
          var sRel = (V1x - B[3]) * nx + (V1y - B[4]) * ny + (V1z - B[5]) * nz;
          if (sRel < 150) continue;
          var ox = B[3] + P.sfac * sRel * nx, oy = B[4] + P.sfac * sRel * ny, oz = B[5] + P.sfac * sRel * nz;
          if (oy < 250) continue;
          var tn = -B[1] / oy;
          var zn = B[2] + oz * tn - 0.5 * G * tn * tn;
          var apex = oz > 0 ? B[2] + oz * oz / (2 * G) : B[2];
          // landing y (z=150)
          var disc = oz * oz + 2 * G * (B[2] - 150);
          var tl = (oz + Math.sqrt(disc)) / G;
          var ly = B[1] + oy * tl, lx = B[0] + ox * tl;
          var ok = zn > 820 && apex < 1820 && ly < 3150 && Math.abs(lx) < 2150;
          if (ok) { found = k; best = [ax, ay, az, T, ly, lx, zn]; break; }
        }
      }
      if (found >= 0) {
        var ax = best[0], ay = best[1], az = best[2], T = best[3];
        if (T < 0.1) {
          var bx = path[0][0] - p[0], by = path[0][1] - p[1], bz = path[0][2] - p[2];
          var bm = Math.sqrt(bx * bx + by * by + bz * bz) + 1;
          thrust(me, bx / bm * 900 + ax * 0.3, by / bm * 900 + ay * 0.3, bz / bm * 900 + az * 0.3 + 300, c, null);
        } else {
          thrust(me, ax, ay, az, c, null);
        }
        label = "hit T=" + T.toFixed(2) + " ly=" + best[4].toFixed(0) + " zn=" + best[6].toFixed(0);
      } else if (mine) {
        // staging: get behind and below the ball's path
        var kk = 0;
        for (kk = 10; kk < N - 1; kk++) if (path[kk][2] < 700 || path[kk][1] > -150) break;
        kk = Math.min(kk, 30);
        var B = path[kk];
        var sx = B[0], sy = Math.min(B[1] - 380, -250), sz = clamp(B[2] - 330, 350, 1500);
        var hd = Math.sqrt((p[0] - ball.pos[0]) * (p[0] - ball.pos[0]) + (p[1] - ball.pos[1]) * (p[1] - ball.pos[1]));
        if (hd < 260 && p[2] < ball.pos[2] && p[1] > sy + 80) sz = Math.min(sz, ball.pos[2] - 450);
        sz = Math.max(sz, 330);
        goTo(me, sx, sy, sz, 0, 0, 0, c, 3.0, 2.6);
        label = "stage";
      } else {
        // wait / position
        var hx = clamp(ball.pos[0] * 0.5, -1500, 1500);
        var hy = P.homeY, hz = P.homeZ;
        goTo(me, hx, hy, hz, 0, 0, 0, c, 1.6, 2.0);
        label = "wait";
      }
      safety(me, c);
      return { controls: c, intent: { role: "attack", label: label } };
    }
  };
  return { bot: bot };
})();
