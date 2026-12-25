var RocketBotModule = (function () {
  var G = 650, BA = 1058.33, DT = 1 / 30;
  var NP = 120;
  var bpx = new Float64Array(NP + 1), bpy = new Float64Array(NP + 1), bpz = new Float64Array(NP + 1);
  var bvx = new Float64Array(NP + 1), bvy = new Float64Array(NP + 1), bvz = new Float64Array(NP + 1);
  var P = {
    kp: 3.0, kd: 0.6, kr: 2.5, krd: 0.35, ky: 3.0, kyd: 0.7,
    off: 160, homeY: -1000, homeZ: 950, amax: 0.85, k1: 0.9, k2: 0.6, cmax: 2200,
    netZ: 800, wTilt: 0.7, wKp: 8, wKd: 4, crossOK: 950, nearOff: -30, s2Below: 500, vyT: 450, pop1K: 3.0, pop1Y: 30, s2plan: 0, s2r: 1.6, s2nx: 0, s2ny: 0.45, s2nz: 0.89, urg: 1.8, pop1V: 700, s2Z: 400, s2Off: 60, bfMinZ: 450, bfA0: 0.25, bfA1: 0.15, bfR: 330, bfTol: 70, bfTolV: 150, bfKp: 9, bfKd: 5, bfAz: 150, bfCone: 1.2, pokeW: 1, pokeY: 0, pokeZ: 0, pokeMinZ: 300, carryD: 330, carryV: 450, carryY: 350, popX: 0, popY: 90, popY2: 20, popV: 1000, popTol: 35, popTolV: 120, popT: 1.3, popMinZ: 800, popH: 300, aKp: 8, aKd: 4, aMax: 700, aKz: 6, aKdz: 3, azMin: 450, tilt: 0.6, dY0: 15, dYk: 0.1, dV: 350, dNet: -350, zlo: 300, liftZ: 1250, liftV: 650, sdist: 420, ualign: 0.55, lowA: 0.35, lowT: 0.45, alo: 0.8, ahi: 0.95, topZ: 1780, smin: 300, smax: 1700, endT: 0.1
  };
  var S = { burn: 0, acc: 0, tick: 0, label: "", planTick: -1, stageTick: -1, pnx: 0, pny: 1, pnz: 0, ps: 0 };
  var SHOT = { ok: false, nx: 0, ny: 1, nz: 0, s: 0, score: -1e9, lx: 0, ly: 0, tf: 0 };
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function predictBall(b) {
    var x = b.pos[0], y = b.pos[1], z = b.pos[2], vx = b.vel[0], vy = b.vel[1], vz = b.vel[2];
    var h = DT / 4, d = 1 - 0.03 * h;
    bpx[0] = x; bpy[0] = y; bpz[0] = z; bvx[0] = vx; bvy[0] = vy; bvz[0] = vz;
    for (var i = 1; i <= NP; i++) {
      vz -= G * h; vx *= d; vy *= d; vz *= d; x += vx * h; y += vy * h; z += vz * h;
      vz -= G * h; vx *= d; vy *= d; vz *= d; x += vx * h; y += vy * h; z += vz * h;
      vz -= G * h; vx *= d; vy *= d; vz *= d; x += vx * h; y += vy * h; z += vz * h;
      vz -= G * h; vx *= d; vy *= d; vz *= d; x += vx * h; y += vy * h; z += vz * h;
      bpx[i] = x; bpy[i] = y; bpz[i] = z; bvx[i] = vx; bvy[i] = vy; bvz[i] = vz;
    }
  }
  function aim(car, dx, dy, dz, ctl) {
    var f = car.forward, r = car.right, u = car.up, w = car.ang_vel;
    var df = dx * f[0] + dy * f[1] + dz * f[2];
    var dr = dx * r[0] + dy * r[1] + dz * r[2];
    var du = dx * u[0] + dy * u[1] + dz * u[2];
    var pe = Math.atan2(du, df);
    var ye = Math.atan2(dr, df);
    if (df < 0) {
      var ang = Math.acos(clamp(df, -1, 1));
      var lat = Math.sqrt(dr * dr + du * du) + 1e-9;
      pe = ang * du / lat; ye = ang * dr / lat;
    }
    var wp = -(w[0] * r[0] + w[1] * r[1] + w[2] * r[2]);
    var wy = (w[0] * u[0] + w[1] * u[1] + w[2] * u[2]);
    var wr = -(w[0] * f[0] + w[1] * f[1] + w[2] * f[2]);
    var lat2 = dr * dr + du * du;
    var re = 0;
    if (lat2 > 0.0025) re = Math.atan2(dr * (du >= 0 ? 1 : -1), Math.abs(du));
    var wgt = clamp((1 - df) * 4, 0, 1);
    ctl.roll = clamp(P.kr * re * wgt - P.krd * wr, -1, 1);
    ctl.pitch = clamp(P.kp * pe - P.kd * wp, -1, 1);
    ctl.yaw = clamp(P.ky * ye - P.kyd * wy, -1, 1);
    return df;
  }
  // projected overshoot toward a boundary along axis (dx,dy,dz) (direction pointing away from boundary)
  function proj(car, dx, dy, dz, grav) {
    var f = car.forward, v = car.vel;
    var c = f[0] * dx + f[1] * dy + f[2] * dz;
    var tt = 0.5 * Math.sqrt(Math.acos(c > 1 ? 1 : (c < -1 ? -1 : c))) + 0.1;
    var w = -(v[0] * dx + v[1] * dy + v[2] * dz);
    var acc = grav ? BA - 650 : BA * 0.95;
    var w2 = w + (grav ? 650 * tt : 0);
    var d = w * tt + (grav ? 325 * tt * tt : 0) + (w2 > 0 ? w2 * w2 / (2 * acc) : 0);
    return d;
  }
  function danger(car) {
    var p = car.pos;
    if (p[2] - proj(car, 0, 0, 1, true) < P.zlo) return true;
    if (p[2] + proj(car, 0, 0, -1, false) > 1770) return true;
    if (p[1] + proj(car, 0, -1, 0, false) > 210) return true;
    if (p[1] - proj(car, 0, 1, 0, false) < -3050) return true;
    if (p[0] + proj(car, -1, 0, 0, false) > 2050) return true;
    if (p[0] - proj(car, 1, 0, 0, false) < -2050) return true;
    return false;
  }
  // thrust (ax,ay,az) = desired boost acceleration (gravity already compensated)
  function thrust(car, ax, ay, az, ctl, mode) {
    var p = car.pos, v = car.vel;
    var ex = 0, ey = 0, ez = 0, q;
    q = p[2] - proj(car, 0, 0, 1, true); if (q < P.zlo) ez = (P.zlo - q) * 4;
    q = p[2] + proj(car, 0, 0, -1, false); if (q > 1770) ez = -(q - 1770) * 4;
    q = p[1] + proj(car, 0, -1, 0, false); if (q > 210) ey = -(q - 210) * 4;
    q = p[1] - proj(car, 0, 1, 0, false); if (q < -3050) ey = (-3050 - q) * 4;
    q = p[0] + proj(car, -1, 0, 0, false); if (q > 2050) ex = -(q - 2050) * 4;
    q = p[0] - proj(car, 1, 0, 0, false); if (q < -2050) ex = (-2050 - q) * 4;
    var em = ex !== 0 || ey !== 0 || ez !== 0;
    if (em) {
      var en = Math.sqrt(ex * ex + ey * ey + ez * ez);
      var sc = en > 300 ? 0 : 1 - en / 300;
      ax = ax * sc + ex * 3; ay = ay * sc + ey * 3; az = az * sc + ez * 3 + 650 * (1 - sc);
    }
    var A = Math.sqrt(ax * ax + ay * ay + az * az) + 1e-6;
    var al = aim(car, ax / A, ay / A, az / A, ctl);
    var duty = A / BA;
    if (em) duty *= 2;
    if (al < P.alo) duty = 0; else if (al < P.ahi) duty *= (al - P.alo) / (P.ahi - P.alo);
    duty = clamp(duty, 0, 1);
    if (S.burn > 0) { S.burn--; ctl.boost = true; S.acc += duty - 1; }
    else {
      S.acc += duty;
      if (S.acc >= 0.999) { ctl.boost = true; S.burn = 2; S.acc -= 1; } else ctl.boost = false;
    }
    if (S.acc < -1.5) S.acc = -1.5; if (S.acc > 1.5) S.acc = 1.5;
    ctl.throttle = al > 0.3 ? clamp(duty * 4, 0, 1) : 0;
    return em;
  }
  // guidance to reach P with velocity V after T s
  var GA = [0, 0, 0, 0, 0, 0];
  function guide(p, v, Px, Py, Pz, Vx, Vy, Vz, T) {
    var T2 = T * T;
    var dPx = Px - p[0] - v[0] * T, dPy = Py - p[1] - v[1] * T, dPz = Pz - p[2] - v[2] * T + 325 * T2;
    var dVx = Vx - v[0], dVy = Vy - v[1], dVz = Vz - v[2] + 650 * T;
    var a0x = 6 * dPx / T2 - 2 * dVx / T, a0y = 6 * dPy / T2 - 2 * dVy / T, a0z = 6 * dPz / T2 - 2 * dVz / T;
    var jx = (6 * dVx * T - 12 * dPx) / (T2 * T), jy = (6 * dVy * T - 12 * dPy) / (T2 * T), jz = (6 * dVz * T - 12 * dPz) / (T2 * T);
    GA[0] = a0x; GA[1] = a0y; GA[2] = a0z; GA[3] = a0x + jx * T; GA[4] = a0y + jy * T; GA[5] = a0z + jz * T;
  }
  // hit direction n for desired delta-v u (unit), model dv ~ k1 s n + k2 s h(n)
  var NV = [0, 0, 0, 0];
  function solveN(ux, uy, uz, dvm) {
    var nx = ux, ny = uy, nz = uz;
    for (var it = 0; it < 3; it++) {
      var hx = nx, hy = ny, hz = nz * 0.35;
      var hn = Math.sqrt(hx * hx + hy * hy + hz * hz) + 1e-9;
      var mx = P.k1 * nx + P.k2 * hx / hn, my = P.k1 * ny + P.k2 * hy / hn, mz = P.k1 * nz + P.k2 * hz / hn;
      var mn = Math.sqrt(mx * mx + my * my + mz * mz) + 1e-9;
      nx += ux - mx / mn; ny += uy - my / mn; nz += uz - mz / mn;
      var nn = Math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-9;
      nx /= nn; ny /= nn; nz /= nn;
      NV[3] = dvm / mn;
    }
    NV[0] = nx; NV[1] = ny; NV[2] = nz;
  }
  var LX = [-1700, -900, 0, 900, 1700];
  var LY = [900, 1600, 2300, 2900];
  var TF = [0.7, 0.95, 1.25, 1.6, 2.0];
  // choose shot from hit point H (ball pos/vel at hit time th from now)
  function chooseShot(Hx, Hy, Hz, Vx, Vy, Vz, th, op) {
    var best = -1e9, bi = -1;
    var ox = op ? op.pos[0] : 0, oy = op ? op.pos[1] : 2000, oz = op ? op.pos[2] : 1000;
    var ovx = op ? op.vel[0] : 0, ovy = op ? op.vel[1] : 0, ovz = op ? op.vel[2] : 0;
    for (var a = 0; a < 5; a++) for (var b = 0; b < 4; b++) for (var c = 0; c < 5; c++) {
      var lx = LX[a], ly = LY[b], tf = TF[c];
      var vx = (lx - Hx) / tf, vy = (ly - Hy) / tf, vz = (150 - Hz) / tf + 325 * tf;
      if (vy < 300) continue;
      var tn = Hy < 0 ? -Hy / vy : 0;
      var zn = Hz + vz * tn - 325 * tn * tn;
      if (Hy < 0 && zn < P.netZ) continue;
      if (vz > 0 && Hz + vz * vz / 1300 > P.topZ) continue;
      var dx = vx - Vx, dy = vy - Vy, dz = vz - Vz;
      var dvm = Math.sqrt(dx * dx + dy * dy + dz * dz);
      var sreq = dvm / (P.k1 + P.k2) * 1.05;
      if (sreq > P.smax) continue;
      // opponent reach slack along the path after the net
      var sl = 1e9;
      for (var q = 0; q < 4; q++) {
        var tau = tn + (tf - tn) * (0.25 + 0.25 * q);
        var qx = Hx + vx * tau, qy = Hy + vy * tau, qz = Hz + vz * tau - 325 * tau * tau;
        var T = th + tau;
        var Dx = qx - ox - ovx * T, Dy = qy - oy - ovy * T, Dz = qz - oz - ovz * T + 325 * T * T;
        var D = Math.sqrt(Dx * Dx + Dy * Dy + Dz * Dz);
        var te = T - 0.3; if (te < 0) te = 0;
        var s1 = D - 0.5 * BA * 0.85 * te * te;
        if (s1 < sl) sl = s1;
      }
      var sc = sl - 0.15 * dvm - 200 * tf;
      if (sc > best) { best = sc; bi = a * 100 + b * 10 + c; SHOT.lx = lx; SHOT.ly = ly; SHOT.tf = tf; SHOT.dx = dx; SHOT.dy = dy; SHOT.dz = dz; SHOT.dvm = dvm; }
    }
    if (bi < 0) {
      // fallback: pop ball up gently towards the net
      var dx2 = -Vx * 0.5, dy2 = 600 - Vy, dz2 = 500 - Vz;
      if (Hz > 1300) dz2 = 100 - Vz;
      SHOT.dx = dx2; SHOT.dy = dy2; SHOT.dz = dz2; SHOT.dvm = Math.sqrt(dx2 * dx2 + dy2 * dy2 + dz2 * dz2);
      best = -1e8;
    }
    var m = SHOT.dvm + 1e-6;
    solveN(SHOT.dx / m, SHOT.dy / m, SHOT.dz / m, m);
    SHOT.nx = NV[0]; SHOT.ny = NV[1]; SHOT.nz = NV[2]; SHOT.s = clamp(NV[3], P.smin, P.smax);
    SHOT.score = best;
    return best;
  }
  function feasible(car, k, nx, ny, nz, s) {
    var T = k * DT;
    var Cx = bpx[k] - nx * P.off, Cy = bpy[k] - ny * P.off, Cz = bpz[k] - nz * P.off;
    if (Cy > 220 || Cz < 200 || Cz > 1800) return 99;
    var Vx = bvx[k] + nx * s, Vy = bvy[k] + ny * s, Vz = bvz[k] + nz * s;
    if (Vx * Vx + Vy * Vy + Vz * Vz > P.cmax * P.cmax) return 50;
    guide(car.pos, car.vel, Cx, Cy, Cz, Vx, Vy, Vz, T);
    var a0 = Math.sqrt(GA[0] * GA[0] + GA[1] * GA[1] + GA[2] * GA[2]);
    var a1 = Math.sqrt(GA[3] * GA[3] + GA[4] * GA[4] + GA[5] * GA[5]);
    var f = car.forward;
    var al = (GA[0] * f[0] + GA[1] * f[1] + GA[2] * f[2]) / (a0 + 1e-6);
    var turn = 0.55 * Math.sqrt(Math.acos(al > 1 ? 1 : (al < -1 ? -1 : al)));
    var te = T - turn; if (te < 0.03) te = 0.03;
    var lim = BA * P.amax * (te / T) * (te / T);
    var r1 = (a0 + a1) * 0.5 / (lim * 1.15), r2 = a0 / (lim * 1.4), r3 = a1 / (lim * 1.6);
    if (r2 > r1) r1 = r2; if (r3 > r1) r1 = r3;
    return r1;
  }
  // constant-accel requirement to be at C at time T
  var RQ = [0, 0, 0, 0, 0, 0, 0];
  function req(car, Cx, Cy, Cz, T) {
    var p = car.pos, v = car.vel, f = car.forward;
    var Dx = Cx - p[0] - v[0] * T, Dy = Cy - p[1] - v[1] * T, Dz = Cz - p[2] - v[2] * T + 325 * T * T;
    var D = Math.sqrt(Dx * Dx + Dy * Dy + Dz * Dz) + 1e-6;
    var A = 2 * D / (T * T);
    var al = (Dx * f[0] + Dy * f[1] + Dz * f[2]) / D;
    var turn = D < 30 ? 0 : 0.55 * Math.sqrt(Math.acos(al > 1 ? 1 : (al < -1 ? -1 : al)));
    var te = T - turn; if (te < 0.03) te = 0.03;
    RQ[0] = A / (BA * P.amax * (te / T) * (te / T));
    RQ[1] = 2 * (Cx - p[0]) / T - v[0]; RQ[2] = 2 * (Cy - p[1]) / T - v[1]; RQ[3] = 2 * (Cz - p[2]) / T - v[2];
    RQ[4] = Dx; RQ[5] = Dy; RQ[6] = Dz;
    return RQ[0];
  }
  var EL = [-0.5, -0.25, 0, 0.25, 0.5, 0.8, 1.15, 1.45];
  var NE = 8;
  var AZ = [-0.5, -0.25, 0, 0.25, 0.5];
  var CE = new Float64Array(8), SE = new Float64Array(8), CA = new Float64Array(5), SA = new Float64Array(5);
  for (var ii = 0; ii < 8; ii++) { CE[ii] = Math.cos(EL[ii]); SE[ii] = Math.sin(EL[ii]); }
  for (var ii2 = 0; ii2 < 5; ii2++) { CA[ii2] = Math.cos(AZ[ii2]); SA[ii2] = Math.sin(AZ[ii2]); }
  var BEST = { k: -1, nx: 0, ny: 1, nz: 0, sc: -1e9, kind: 0, cx: 0, cy: 0, cz: 0, ox: 0, oy: 0, oz: 0 };
  // evaluate outcome; returns score or -1e9 if invalid
  function outcome(Hx, Hy, Hz, vx, vy, vz, th, op, clock) {
    if (vz > 0 && Hz + vz * vz / 1300 > P.topZ) return -1e9;
    var disc = vz * vz + 1300 * (Hz - 150);
    if (disc < 0) disc = 0;
    var tl = (vz + Math.sqrt(disc)) / 650;
    var ly = Hy + vy * tl, lx = Hx + vx * tl;
    if (lx > 2150 || lx < -2150) {
      // leaves sideways before landing?
      return -1e9;
    }
    if (ly > 3150) return -1e9;
    if (ly < 0) {
      // stays on our side: keep-alive only if it buys time
      if (Hy > -100) return -1e9;
      if (ly < -3150) return -1e9;
      if (tl < 1.1 || th + 1.0 > clock) return -1e9;
      return -5000 + tl * 100 + vy * 1.5;
    }
    var tn = 0;
    if (Hy < 0) {
      if (vy <= 50) return -1e9;
      tn = -Hy / vy;
      var zn = Hz + vz * tn - 325 * tn * tn;
      if (zn < P.netZ) return -1e9;
    }
    // opponent reach slack along the path after the net
    var ox = op ? op.pos[0] : 0, oy = op ? op.pos[1] : 2000, oz = op ? op.pos[2] : 1000;
    var ovx = op ? op.vel[0] : 0, ovy = op ? op.vel[1] : 0, ovz = op ? op.vel[2] : 0;
    var sl = 1e9;
    for (var q = 0; q < 4; q++) {
      var tau = tn + (tl - tn) * (0.25 + 0.25 * q);
      var qx = Hx + vx * tau, qy = Hy + vy * tau, qz = Hz + vz * tau - 325 * tau * tau;
      var T = th + tau;
      var Dx = qx - ox - ovx * T, Dy = qy - oy - ovy * T, Dz = qz - oz - ovz * T + 325 * T * T;
      var D = Math.sqrt(Dx * Dx + Dy * Dy + Dz * Dz);
      var te = T - 0.35; if (te < 0) te = 0;
      var s1 = D - 0.5 * BA * 0.8 * te * te;
      if (s1 < sl) sl = s1;
    }
    return sl - 150 * tl;
  }
  function plan(me, op, clock) {
    BEST.k = -1; BEST.sc = -1e9;
    var p = me.pos;
    var found = 0;
    for (var k = 2; k <= NP; k += (k < 30 ? 1 : 2)) {
      var X = bpx[k], Y = bpy[k], Z = bpz[k];
      if (Z < 170) break;
      if (Y > 400 || X > 2120 || X < -2120 || Z > 1850) continue;
      var T = k * DT;
      if (found && k > found + 12) break;
      for (var e = 0; e < NE; e++) {
        for (var a = 0; a < 5; a++) {
          var nx = CE[e] * SA[a], ny = CE[e] * CA[a], nz = SE[e];
          var Cx = X - nx * P.off, Cy = Y - ny * P.off, Cz = Z - nz * P.off;
          if (Cy > 230 || Cz < 220 || Cz > 1820) continue;
          var r = req(me, Cx, Cy, Cz, T);
          if (r > 1) continue;
          var ux = RQ[1] - bvx[k], uy = RQ[2] - bvy[k], uz = RQ[3] - bvz[k];
          var um = Math.sqrt(ux * ux + uy * uy + uz * uz) + 1e-6;
          var un = (ux * nx + uy * ny + uz * nz);
          if (un < P.ualign * um || um > 2600) continue;
          var hz = nz * 0.35, hn = Math.sqrt(nx * nx + ny * ny + hz * hz);
          var f2 = um > 2300 ? 0.55 : 0.65 - 0.1 * (um - 500) / 1800;
          if (f2 > 0.65) f2 = 0.65;
          var k1 = P.k1 * un, k2 = f2 * um / hn;
          var vx = bvx[k] + k1 * nx + k2 * nx, vy = bvy[k] + k1 * ny + k2 * ny, vz = bvz[k] + k1 * nz + k2 * hz;
          var sc = outcome(X, Y, Z, vx, vy, vz, T, op, clock);
          if (sc <= -1e9) continue;
          sc -= T * 300 + r * 200;
          if (!found) found = k;
          if (sc > BEST.sc) { BEST.sc = sc; BEST.k = k; BEST.nx = nx; BEST.ny = ny; BEST.nz = nz; BEST.cx = Cx; BEST.cy = Cy; BEST.cz = Cz; BEST.ox = vx; BEST.oy = vy; BEST.oz = vz; }
        }
      }
    }
    return BEST.k;
  }
  function goTo(me, Cx, Cy, Cz, T, ctl, bx, by, bz) {
    if (T < 0.05) T = 0.05;
    req(me, Cx, Cy, Cz, T);
    var Dx = RQ[4], Dy = RQ[5], Dz = RQ[6];
    var D = Math.sqrt(Dx * Dx + Dy * Dy + Dz * Dz) + 1e-6;
    var A = 2 * D / (T * T);
    if (bx !== undefined && A < P.lowA * BA && T < P.lowT && !danger(me)) {
      // on course: point nose at the ball, thrust only if aligned with need
      var p = me.pos, f = me.forward;
      var ex = bx - p[0], ey = by - p[1], ez = bz - p[2];
      var en = Math.sqrt(ex * ex + ey * ey + ez * ez) + 1e-6;
      aim(me, ex / en, ey / en, ez / en, ctl);
      var al = (Dx * f[0] + Dy * f[1] + Dz * f[2]) / D;
      ctl.boost = al > 0.7 && A > 0.4 * BA;
      ctl.throttle = 1;
      return;
    }
    var u = T > 0.4 ? P.urg : 1;
    thrust(me, Dx / D * A * u, Dy / D * A * u, Dz / D * A * u, ctl, 1);
  }
  function stageFeas(me, k, T) {
    var X = bpx[k], Y = bpy[k], Z = bpz[k];
    var ndx = clamp(-X * 0.00015, -0.3, 0.3), ndy = 0.9, ndz = 0.35;
    var nn = Math.sqrt(ndx * ndx + ndy * ndy + ndz * ndz);
    var Sx = X - ndx / nn * P.sdist, Sy = Y - ndy / nn * P.sdist, Sz = Z - ndz / nn * P.sdist;
    if (Sz < 330) Sz = 330;
    if (Sy < -3000) return 99;
    guide(me.pos, me.vel, Sx, Sy, Sz, bvx[k], bvy[k], bvz[k], T);
    var a0 = Math.sqrt(GA[0] * GA[0] + GA[1] * GA[1] + GA[2] * GA[2]);
    var a1 = Math.sqrt(GA[3] * GA[3] + GA[4] * GA[4] + GA[5] * GA[5]);
    var f = me.forward;
    var al = (GA[0] * f[0] + GA[1] * f[1] + GA[2] * f[2]) / (a0 + 1e-6);
    var turn = 0.45 * Math.sqrt(Math.acos(al > 1 ? 1 : (al < -1 ? -1 : al)));
    var te = T - turn; if (te < 0.03) te = 0.03;
    var lim = BA * 0.95 * (te / T) * (te / T);
    var r = (a0 > a1 ? a0 : a1) / lim;
    STG[0] = Sx; STG[1] = Sy; STG[2] = Sz;
    return r;
  }
  var STG = [0, 0, 0];
  // ball-frame positioning and strike
  function bframe(me, ball, ctl) {
    var p = me.pos, v = me.vel;
    var rx = p[0] - ball.pos[0], ry = p[1] - ball.pos[1], rz = p[2] - ball.pos[2];
    var wx = v[0] - ball.vel[0], wy = v[1] - ball.vel[1], wz = v[2] - ball.vel[2];
    // desired push direction
    var dist = -ball.pos[1];
    var al = clamp(P.bfA0 + P.bfA1 * dist / 1000, 0.2, 0.9);
    var hx = clamp(-ball.pos[0] * 0.0004, -0.4, 0.4), hy = 1;
    var hn = Math.sqrt(hx * hx + hy * hy);
    var sa = Math.sin(al), ca = Math.cos(al);
    var dx = sa * hx / hn, dy = sa * hy / hn, dz = ca;
    var tx = -dx * P.bfR, ty = -dy * P.bfR, tz = -dz * P.bfR;
    var ex = tx - rx, ey = ty - ry, ez = tz - rz;
    var e = Math.sqrt(ex * ex + ey * ey + ez * ez), w = Math.sqrt(wx * wx + wy * wy + wz * wz);
    if (S.bfStrike > 0 || (e < P.bfTol && w < P.bfTolV)) {
      if (S.bfStrike <= 0) S.bfStrike = 30;
      S.bfStrike--;
      var cx = -rx, cy = -ry, cz = -rz, cn = Math.sqrt(cx * cx + cy * cy + cz * cz) + 1e-6;
      var a1 = aim(me, cx / cn, cy / cn, cz / cn, ctl);
      ctl.boost = a1 > 0.85; ctl.throttle = 1;
      if (cn > 700) S.bfStrike = 0;
      if (danger(me)) { thrust(me, 0, 0, 650, ctl, 0); }
      return "bstrike";
    }
    var ax = P.bfKp * ex - P.bfKd * wx, ay = P.bfKp * ey - P.bfKd * wy, az = P.bfKp * ez - P.bfKd * wz;
    // avoid passing through the ball: if close and wrong side, push away
    var rn = Math.sqrt(rx * rx + ry * ry + rz * rz) + 1e-6;
    if (rn < 260) { ax += rx / rn * 600; ay += ry / rn * 600; az += rz / rn * 600; }
    var ah = Math.sqrt(ax * ax + ay * ay);
    if (az < P.bfAz) az = P.bfAz;
    if (ah > P.bfCone * az) { ax *= P.bfCone * az / ah; ay *= P.bfCone * az / ah; }
    var am = Math.sqrt(ax * ax + ay * ay + az * az);
    if (am > BA) { ax *= BA / am; ay *= BA / am; az *= BA / am; }
    thrust(me, ax, ay, az, ctl, 0);
    return "bpos " + e.toFixed(0);
  }
  function step(obs) {
    S.tick++;
    var me = null, op = null;
    for (var i = 0; i < obs.cars.length; i++) { if (obs.cars[i].id === obs.my_car_id) me = obs.cars[i]; else op = obs.cars[i]; }
    var ctl = { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
    if (!me) return { controls: ctl };
    var ball = obs.ball;
    predictBall(ball);
    var p = me.pos, v = me.vel;
    var clock = obs.volley.mine ? obs.volley.clock : 7;
    var label = "home";
    // detect touches: ball velocity deviates from ballistic
    if (S.pbv) {
      var ddx = ball.vel[0] - S.pbv[0], ddy = ball.vel[1] - S.pbv[1], ddz = ball.vel[2] - (S.pbv[2] - 650 * DT);
      if (ddx * ddx + ddy * ddy + ddz * ddz > 120 * 120) { if (S.tick - (S.lastT || -99) > 6) S.touches++; S.lastT = S.tick; }
    }
    S.pbv = [ball.vel[0] * (1 - 0.03 * DT), ball.vel[1] * (1 - 0.03 * DT), ball.vel[2]];
    if (S.tick <= 2) { S.server = obs.volley.mine && ball.pos[2] - p[2] > 200; S.touches = 0; }
    if (S.server && obs.volley.mine && obs.volley.crossings === 0 && ball.pos[2] > 420) {
      var ox2 = ball.pos[0] - p[0], oy2 = ball.pos[1] - p[1], oz2 = ball.pos[2] - p[2];
      if (S.touches === 0) {
        var tz = oz2 > 100 ? oz2 : 100;
        var tcp = clamp((oz2 - 160) / 500, 0.15, 0.7);
        var lx = ox2 + (ball.vel[0] - v[0]) * tcp, ly = oy2 - P.pop1Y + (ball.vel[1] - v[1]) * tcp;
        var dxp = clamp(lx / tz, -0.5, 0.5) * P.pop1K, dyp = clamp(ly / tz, -0.5, 0.5) * P.pop1K;
        var dn2 = Math.sqrt(dxp * dxp + dyp * dyp + 1);
        var al2 = aim(me, dxp / dn2, dyp / dn2, 1 / dn2, ctl);
        ctl.boost = al2 > 0.9 && (v[2] - ball.vel[2]) < P.pop1V;
        ctl.throttle = 1;
        S.hz = p[2];
        if (!danger(me)) return { controls: ctl, intent: { role: "attack", label: "pop1" } };
      } else if (S.touches >= 1 && (function () { for (var q = 1; q <= NP; q++) { if (bpy[q] > 0) return bpz[q] < P.crossOK; if (bpz[q] < 150) return true; } return true; })()) {
        if (S.touches !== S.seenT) { S.seenT = S.touches; S.strike2 = false; }
        var apx = ball.pos[2] + (ball.vel[2] > 0 ? ball.vel[2] * ball.vel[2] / 1300 : 0);
        if (!S.strike2) S.hz = clamp(apx - P.s2Below, 450, 1050);
        if (!S.strike2 && ball.vel[2] < 0 && oz2 < P.s2Z) S.strike2 = true;
        if (!S.strike2) {
          var kd2 = 15;
          for (var kk3 = 1; kk3 <= NP; kk3++) { if (bvz[kk3] < 0 && bpz[kk3] < S.hz + P.s2Z) { kd2 = kk3; break; } }
          var off2 = ball.pos[1] > -650 ? P.nearOff : P.s2Off * clamp((-ball.pos[1] - 300) / 800, 0.15, 1.5) * (ball.vel[1] > P.vyT ? 0.3 : 1);
          var hx2 = bpx[kd2] - p[0] + 0 * clamp(ball.pos[0] * 0.0004, -0.4, 0.4);
          var hy2 = bpy[kd2] - off2 - p[1];
          var hvx2 = v[0] - ball.vel[0], hvy2 = v[1] - ball.vel[1];
          var axq = P.wKp * hx2 - P.wKd * hvx2, ayq = P.wKp * hy2 - P.wKd * hvy2;
          var tzq = S.hz;
          var azq = 650 + 5 * (tzq - p[2]) - 3 * v[2];
          if (azq < 350) azq = 350;
          var hlq = P.wTilt * azq, ahq = Math.sqrt(axq * axq + ayq * ayq);
          if (ahq > hlq) { axq *= hlq / ahq; ayq *= hlq / ahq; }
          thrust(me, axq, ayq, azq, ctl, 0);
          return { controls: ctl, intent: { role: "attack", label: "wait2" } };
        }
        if (P.s2plan) {
          var kq2 = -1;
          for (var kk2 = 2; kk2 <= 40; kk2++) {
            if (bpz[kk2] < 350) break;
            if (req(me, bpx[kk2] - P.s2nx * 140, bpy[kk2] - P.s2ny * 140, bpz[kk2] - P.s2nz * 140, kk2 * DT) <= P.s2r) { kq2 = kk2; break; }
          }
          if (kq2 > 0 && !danger(me)) {
            goTo(me, bpx[kq2] - P.s2nx * 140, bpy[kq2] - P.s2ny * 140, bpz[kq2] - P.s2nz * 140, kq2 * DT, ctl, bpx[kq2], bpy[kq2], bpz[kq2]);
            if (kq2 * DT > 0.3) { ctl.boost = ctl.boost; }
            return { controls: ctl, intent: { role: "attack", label: "strike2 " + (kq2 * DT).toFixed(2) } };
          }
        }
        if (true) {
          var tl8 = Math.sqrt(ox2 * ox2 + oy2 * oy2 + oz2 * oz2) / 700;
          var tx8 = ox2 + (ball.vel[0] - v[0]) * tl8, ty8 = oy2 - 20 + (ball.vel[1] - v[1]) * tl8, tz8 = oz2 + (ball.vel[2] - v[2]) * tl8;
          if (tz8 < 80) tz8 = 80;
          var tn8 = Math.sqrt(tx8 * tx8 + ty8 * ty8 + tz8 * tz8) + 1e-6;
          var al8 = aim(me, tx8 / tn8, ty8 / tn8, tz8 / tn8, ctl);
          ctl.boost = al8 > 0.8; ctl.throttle = 1;
          if (!danger(me)) return { controls: ctl, intent: { role: "attack", label: "strike2" } };
        }
      }
    }
    // carried ball near the net: knock it back towards their side
    if (op) {
      var cdx = op.pos[0] - ball.pos[0], cdy = op.pos[1] - ball.pos[1], cdz = op.pos[2] - ball.pos[2];
      var cd = Math.sqrt(cdx * cdx + cdy * cdy + cdz * cdz);
      var bsp = Math.sqrt(ball.vel[0] * ball.vel[0] + ball.vel[1] * ball.vel[1] + ball.vel[2] * ball.vel[2]);
      if (cd < P.carryD && bsp < P.carryV && ball.pos[1] < P.carryY && ball.pos[1] > -900 && ball.pos[2] > 500) {
        var bestk = -1;
        for (var kc2 = 3; kc2 <= 60; kc2 += 2) {
          var tt2 = kc2 * DT;
          var X2 = ball.pos[0] + ball.vel[0] * tt2 * 0.5, Y2 = ball.pos[1] + ball.vel[1] * tt2 * 0.5, Z2 = ball.pos[2];
          var Cy2 = Y2 - 150; if (Cy2 > 200) Cy2 = 200;
          if (req(me, X2, Cy2, Z2 - 30, tt2) < 1) { bestk = kc2; break; }
        }
        if (bestk < 0) bestk = 60;
        var tt3 = bestk * DT;
        var X3 = ball.pos[0] + ball.vel[0] * tt3 * 0.5, Y3 = ball.pos[1] + ball.vel[1] * tt3 * 0.5, Z3 = ball.pos[2];
        var Cy3 = Y3 - 150; if (Cy3 > 200) Cy3 = 200;
        if (tt3 < 0.35 && !danger(me)) {
          var ex3 = X3 - p[0], ey3 = Y3 - p[1], ez3 = Z3 - p[2];
          var en3 = Math.sqrt(ex3 * ex3 + ey3 * ey3 + ez3 * ez3) + 1e-6;
          var al3 = aim(me, ex3 / en3, ey3 / en3, ez3 / en3, ctl);
          ctl.boost = al3 > 0.8; ctl.throttle = 1;
        } else goTo(me, X3, Cy3, Z3 - 30, tt3, ctl, X3, Y3, Z3);
        return { controls: ctl, intent: { role: "attack", label: "block " + tt3.toFixed(2) } };
      }
    }
    var k = plan(me, op, clock);
    if (k > 0) {
      var T = k * DT;
      if (T > 0.12 || danger(me)) goTo(me, BEST.cx, BEST.cy, BEST.cz, T, ctl, bpx[k], bpy[k], bpz[k]);
      else {
        aim(me, bpx[k] - p[0], bpy[k] - p[1], bpz[k] - p[2], ctl);
        var dd = Math.sqrt((bpx[k] - p[0]) * (bpx[k] - p[0]) + (bpy[k] - p[1]) * (bpy[k] - p[1]) + (bpz[k] - p[2]) * (bpz[k] - p[2])) + 1e-6;
        aim(me, (bpx[k] - p[0]) / dd, (bpy[k] - p[1]) / dd, (bpz[k] - p[2]) / dd, ctl);
        ctl.boost = true;
      }
      label = "hit " + T.toFixed(2) + " sc" + BEST.sc.toFixed(0) + " o" + BEST.ox.toFixed(0) + "," + BEST.oy.toFixed(0) + "," + BEST.oz.toFixed(0);
    } else {
      var ks = -1;
      if (obs.volley.mine || bpy[20] < 0) {
        // staging behind the ball
        if (S.stageTick > S.tick) {
          var kq = S.stageTick - S.tick;
          if (kq >= 2 && kq <= NP && bpz[kq] > 450 && stageFeas(me, kq, kq * DT) < 1.3) ks = kq;
        }
        if (ks < 0) {
          for (var k6 = 9; k6 <= 60; k6 += 3) {
            if (bpz[k6] < 450) break;
            if (bpy[k6] > 0) continue;
            if (bpz[k6 + 15 > NP ? NP : k6 + 15] < 300) break;
            if (stageFeas(me, k6, k6 * DT) < 1) { ks = k6; break; }
          }
        }
      }
      if (ks > 0) {
        S.stageTick = S.tick + ks;
        stageFeas(me, ks, ks * DT);
        if (ks <= 2) { guide(p, v, STG[0] + bvx[ks] * 0.3, STG[1] + bvy[ks] * 0.3, STG[2] + bvz[ks] * 0.3, bvx[ks], bvy[ks], bvz[ks], 0.3); }
        thrust(me, GA[0], GA[1], GA[2], ctl, 0);
        label = "stage " + (ks * DT).toFixed(2);
        S.label = label;
        return { controls: ctl, intent: { role: "attack", label: label } };
      }
      // lift: car below ball -> pop it up to buy time
      if (obs.volley.mine && obs.volley.crossings === 0) {
        var bz0 = ball.pos[2], hdx = ball.pos[0] - p[0], hdy = ball.pos[1] - p[1], hdz = bz0 - p[2];
        var hdist = Math.sqrt(hdx * hdx + hdy * hdy);
        if (hdz > 60 && hdist < hdz * 1.2 + 60 && bz0 < P.liftZ && ball.vel[2] < 400 && ball.pos[1] < -300) {
          var kl = -1;
          for (var k7 = 3; k7 <= 45; k7++) {
            if (bpz[k7] < 400) break;
            var Lx = bpx[k7], Ly = bpy[k7] - 35, Lz = bpz[k7] - 155;
            var rl = req(me, Lx, Ly, Lz, k7 * DT);
            var uz = RQ[3] - bvz[k7];
            var voz = bvz[k7] + 1.3 * uz;
            if (rl <= 1.25 && uz > 200 && bpz[k7] + (voz > 0 ? voz * voz / 1300 : 0) < 1750) { kl = k7; break; }
          }
          if (kl > 0) {
            goTo(me, bpx[kl], bpy[kl] - 35, bpz[kl] - 155, kl * DT, ctl, bpx[kl], bpy[kl] - 20, bpz[kl]);
            label = "lift " + (kl * DT).toFixed(2);
            return { controls: ctl, intent: { role: "attack", label: label } };
          }
          var kc = 15;
          guide(p, v, bpx[kc], bpy[kc] - 60, bpz[kc] - 260, bvx[kc], bvy[kc], 0, 0.5);
          thrust(me, GA[0], GA[1], GA[2], ctl, 0);
          label = "liftw";
          return { controls: ctl, intent: { role: "attack", label: label } };
        }
      }
      // poke / chase if ball ours, else home
      var kb = -1;
      if (obs.volley.mine || bpy[30] < 0) {
        for (var k3 = 2; k3 <= NP; k3++) {
          if (bpz[k3] < 170) break;
          if (bpy[k3] > 380 || bpz[k3] < P.pokeMinZ) continue;
          var cx3 = bpx[k3] - p[0], cy3 = bpy[k3] - p[1], cz3 = bpz[k3] - p[2];
          var cn3 = Math.sqrt(cx3 * cx3 + cy3 * cy3 + cz3 * cz3) + 1e-6;
          cx3 = cx3 / cn3 * P.pokeW; cy3 = cy3 / cn3 * P.pokeW + P.pokeY; cz3 = cz3 / cn3 * P.pokeW + P.pokeZ;
          cn3 = Math.sqrt(cx3 * cx3 + cy3 * cy3 + cz3 * cz3) + 1e-6;
          var C3x = bpx[k3] - cx3 / cn3 * P.off, C3y = bpy[k3] - cy3 / cn3 * P.off, C3z = bpz[k3] - cz3 / cn3 * P.off;
          if (C3y > 230) continue;
          if (req(me, C3x, C3y, C3z, k3 * DT) < 1.0) { kb = k3; break; }
        }
        if (kb < 0) {
          var rb = 1e9;
          for (var k4 = 2; k4 <= NP; k4 += 2) {
            if (bpz[k4] < 170) break;
            if (bpy[k4] > 380) continue;
            var rr = req(me, bpx[k4], bpy[k4] - P.off * 0.5, bpz[k4] - P.off * 0.8, k4 * DT);
            if (rr < rb) { rb = rr; kb = k4; }
          }
        }
      }
      if (kb > 0) {
        var cx5 = bpx[kb] - p[0], cy5 = bpy[kb] - p[1], cz5 = bpz[kb] - p[2];
        var cn5 = Math.sqrt(cx5 * cx5 + cy5 * cy5 + cz5 * cz5) + 1e-6;
        cx5 = cx5 / cn5 * P.pokeW; cy5 = cy5 / cn5 * P.pokeW + P.pokeY; cz5 = cz5 / cn5 * P.pokeW + P.pokeZ;
        cn5 = Math.sqrt(cx5 * cx5 + cy5 * cy5 + cz5 * cz5) + 1e-6;
        goTo(me, bpx[kb] - cx5 / cn5 * P.off, bpy[kb] - cy5 / cn5 * P.off, bpz[kb] - cz5 / cn5 * P.off, kb * DT, ctl, bpx[kb], bpy[kb], bpz[kb]);
        label = "poke " + (kb * DT).toFixed(2);
      } else {
        var hx = clamp(ball.pos[0] * 0.7, -1500, 1500), hy = P.homeY;
        if (ball.pos[1] > 0 && ball.vel[1] < -100) {
          var tcr = ball.pos[1] / -ball.vel[1];
          hx = clamp(ball.pos[0] + ball.vel[0] * (tcr + 0.6), -1600, 1600);
        }
        guide(p, v, hx, hy, P.homeZ, 0, 0, 0, 1.2);
        thrust(me, GA[0], GA[1], GA[2], ctl, 0);
      }
    }
    S.label = label;
    return { controls: ctl, intent: { role: "attack", label: label } };
  }
  function reset(meta) { S.burn = 0; S.acc = 0; S.tick = 0; S.planTick = -1; S.stageTick = -1; S.pbv = null; S.touches = 0; S.server = false; S.strike = false; S.served = false; S.popping = 0; S.bfStrike = 0; S.strike2 = false; S.hz = 800; S.lastT = -99; S.seenT = 0; }
  return { bot: { reset: reset, step: step }, P: P, aim: aim };
})();
