var RocketBotModule = (function () {
  var PI = Math.PI, DT = 1 / 30, R = 91.25, CR = 2 / 7;
  var RH = 93.15;
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function wrap(a) { while (a > PI) a -= 2 * PI; while (a < -PI) a += 2 * PI; return a; }

  // ---------- ball model ----------
  // returns 0 none, 1 scored orange, -1 conceded (ball fully over the line)
  function ballStep(b, dt) {
    var dr = dt < 0.02 ? 0.99974621 : 0.99898523, mu = 0.35, e = 0.6, vn, s1, s2, sl, j, k;
    b.vz -= 650 * dt;
    b.vx *= dr; b.vy *= dr; b.vz *= dr;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (b.z < RH && b.vz < 0) {
      vn = -b.vz; b.z = RH;
      b.vz = vn > 30 ? vn * e : 0;
      s1 = b.vx - b.wy * R; s2 = b.vy + b.wx * R; sl = Math.sqrt(s1 * s1 + s2 * s2);
      if (sl > 1) {
        j = Math.min(CR * sl, mu * vn * (1 + (vn > 30 ? e : 0))) / sl;
        b.vx -= j * s1; b.vy -= j * s2;
        k = 2.5 * j / R; b.wy += k * s1; b.wx -= k * s2;
      }
    } else if (b.z > 1955 && b.vz > 0) { b.z = 1955; b.vz *= -e; }
    if (b.z < 256 && b.z > 0) {
      // curved ramps joining the turf to the walls (radius 256)
      var qx = b.x < 0 ? -b.x : b.x, qy = b.y < 0 ? -b.y : b.y, m1 = 0, m2 = 0, o = 0, h1;
      if (qx > 3840) { m1 = b.x > 0 ? 1 : -1; o = qx - 3840; }
      else if (qx + qy > 7702) { m1 = b.x > 0 ? 0.70711 : -0.70711; m2 = b.y > 0 ? 0.70711 : -0.70711; o = (qx + qy - 7702) * 0.70711; }
      else if (qy > 4864 && qx > 892) { m2 = b.y > 0 ? 1 : -1; o = qy - 4864; }
      if (o > 0) {
        h1 = 256 - b.z; sl = Math.sqrt(o * o + h1 * h1);
        if (sl > 164.75) {
          o /= sl; h1 /= sl; // outward normal = (m*o, -h1)
          vn = (b.vx * m1 + b.vy * m2) * o - b.vz * h1;
          k = sl - 164.75; b.x -= m1 * o * k; b.y -= m2 * o * k; b.z += h1 * k;
          if (vn > 0) { j = vn > 30 ? 1.6 * vn : vn; b.vx -= j * m1 * o; b.vy -= j * m2 * o; b.vz += j * h1; }
        }
      }
    }
    if (b.x > 4004 && b.vx > 0) { b.x = 4004; b.vx *= -e; }
    else if (b.x < -4004 && b.vx < 0) { b.x = -4004; b.vx *= -e; }
    var ay = b.y < 0 ? -b.y : b.y, ax = b.x < 0 ? -b.x : b.x;
    if (ay > 5028) {
      if (b.y > 0 ? (ax < 832 && b.z < 582) : (ax < 885 && b.z < 640)) {
        if (ay > 5211) return b.y > 0 ? 1 : -1;
      } else if (b.y * b.vy > 0) { b.y = b.y > 0 ? 5028 : -5028; b.vy *= -e; }
    }
    if (ax + ay > 7935) {
      var sx = b.x > 0 ? 0.70711 : -0.70711, sy = b.y > 0 ? 0.70711 : -0.70711;
      vn = b.vx * sx + b.vy * sy;
      if (vn > 0) { b.vx -= (1 + e) * vn * sx; b.vy -= (1 + e) * vn * sy; }
    }
    return 0;
  }
  var PX = [], PY = [], PZ = [], VX = [], VY = [], VZ = [], predN = 0, predRes = 0, predResI = 0;
  function predict(ball, secs) {
    var b = { x: ball.pos[0], y: ball.pos[1], z: ball.pos[2], vx: ball.vel[0], vy: ball.vel[1], vz: ball.vel[2],
      wx: ball.ang_vel[0], wy: ball.ang_vel[1] };
    var n = Math.ceil(secs * 30) + 2, i, k, r = 0;
    predRes = 0; predResI = 9999;
    for (i = 0; i <= n; i++) {
      PX[i] = b.x; PY[i] = b.y; PZ[i] = b.z; VX[i] = b.vx; VY[i] = b.vy; VZ[i] = b.vz;
      if (r) { predRes = r; predResI = i; i++; break; }
      if (b.vx === 0 && b.vy === 0 && b.vz === 0 && b.z < 95) continue;
      for (k = 0; k < 4 && !r; k++) r = ballStep(b, 1 / 120);
    }
    predN = i - 1; 
  }

  // ---------- car model ----------
  function curv(v) {
    if (v < 0) v = -v;
    if (v < 500) return 0.0069 - v * 5.84e-6;
    if (v < 1000) return 0.00398 - (v - 500) * 3.26e-6;
    if (v < 1500) return 0.00235 - (v - 1000) * 1.95e-6;
    if (v < 1750) return 0.001375 - (v - 1500) * 1.1e-6;
    return Math.max(0.00088, 0.0011 - (v - 1750) * 4e-7);
  }
  function thrAcc(v) { return v < 0 ? 1600 : v < 1400 ? 1600 - v * 1.02857 : v < 1410 ? 160 - (v - 1400) * 16 : 0; }

  var ops = 0, OPMAX = 430000, busy = false;
  var out = { thr: 0, steer: 0, boost: false, jump: false };
  var S0 = {};   // initial car state
  var ctx = { save: false, trem: 5, tScored: 0 };
  var hb = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0 };

  // p = [T, phi, D, e, J]
  function rollout(p, wantCtl) {
    var T = p[0], x = S0.x, y = S0.y, yaw = S0.yaw, v = S0.v, bo = S0.boost, w = S0.w;
    var iT = Math.min(predN, Math.max(0, T * 30)), i0 = Math.floor(iT), fr = iT - i0, i1 = Math.min(predN, i0 + 1);
    var bx = PX[i0] + (PX[i1] - PX[i0]) * fr, by = PY[i0] + (PY[i1] - PY[i0]) * fr;
    var gd = Math.atan2(5300 - by, -bx) + p[1], nx = Math.cos(gd), ny = Math.sin(gd);
    var e = p[3], D = p[2], J = p[4];
    var tx = bx - ny * e, ty = by + nx * e;
    var t = 0, h = DT, air = false, tj = 0, z = 17, vz = 0, avx = 0, avy = 0, minD = 1e9;
    var tEnd = Math.min(T + 0.35, ctx.trem, predN / 30), dx, dy, d, ax, ay, a, st, thr, bst, vd, acc, cx, cy, fx, fy;
    fx = Math.cos(yaw); fy = Math.sin(yaw);
    var first = true;
    while (t < tEnd) {
      ops += air ? 24 : 54; if (minD < 330) ops += 12;
      // control
      if (!air) {
        dx = tx - x; dy = ty - y; d = Math.sqrt(dx * dx + dy * dy);
        if (J > 0 && T - t <= J) {
          air = true; tj = 0; vz = 292; avx = v * (fx + 0.032 * w * fy); avy = v * (fy - 0.032 * w * fx);
          if (first && wantCtl) { out.jump = true; out.thr = 1; out.steer = 0; out.boost = false; }
        } else {
          a = D * Math.max(0, d - 170);
          ax = dx - nx * a; ay = dy - ny * a;
          a = wrap(Math.atan2(ay, ax) - yaw);
          st = clamp(a * 4, -1, 1);
          vd = T - t > 0.04 ? (d - 145) / (T - t) : 2300;
          if (d < 145) vd = Math.max(vd, 600);
          bst = false;
          if (v > vd + 60) thr = v > vd + 250 ? -1 : 0;
          else { thr = 1; if (bo > 0 && v < 2290 && vd > v + 40 && (a < 0.6 && a > -0.6) && (vd > 1300 || vd > v + 300)) bst = true; }
          if (first && wantCtl) { out.jump = false; out.thr = thr; out.steer = st; out.boost = bst; }
        }
        first = false;
      }
      h = minD < 330 ? 1 / 120 : DT;
      if (!air) {
        if (thr > 0) acc = thrAcc(v) + (bst ? 991.67 : 0); else if (thr < 0) acc = v > 0 ? -3500 : -1600; else acc = v > 0 ? -525 : 0;
        if (bst) bo -= 33.33 * h;
        v += acc * h; if (v > 2300) v = 2300;
        a = v * curv(v) * st;
        if (h > 0.02) { yaw += a * h - (a - w) * 0.025445; w = a - (a - w) * 0.567414; }
        else { yaw += a * h - (a - w) * 0.007770; w = a - (a - w) * 0.867910; }
        fx = Math.cos(yaw); fy = Math.sin(yaw);
        cx = v * (fx + 0.032 * w * fy); cy = v * (fy - 0.032 * w * fx);
        x += cx * h; y += cy * h;
        if ((x > 3600 || x < -3600 || y > 3650 || y < -3650) && (x > 3930 || x < -3930 || ((y > 4950 || y < -4950) && (x > 800 || x < -800)) || x + y > 7750 || x - y > 7750 || y - x > 7750 || -x - y > 7750)) return -1400 - minD;
      } else {
        tj += h; vz += ((tj <= 0.2 ? 1458 : 0) - 650) * h;
        x += avx * h; y += avy * h; z += vz * h; cx = avx; cy = avy;
        if (z < 17) { z = 17; vz = 0; if (tj > 0.3) break; }
      }
      t += h;
      // ball at t
      iT = t * 30; i0 = iT | 0; if (i0 >= predN) break; fr = iT - i0;
      bx = PX[i0] + (PX[i0 + 1] - PX[i0]) * fr - x; by = PY[i0] + (PY[i0 + 1] - PY[i0]) * fr - y;
      var bz = PZ[i0] + (PZ[i0 + 1] - PZ[i0]) * fr - z;
      d = Math.sqrt(bx * bx + by * by);
      var dd = d + (bz > 200 ? bz - 200 : 0);
      if (dd < minD) minD = dd;
      if (d < 210 && bz < 150) {
        var lx = bx * fx + by * fy - 13.9, ly = -bx * fy + by * fx, lz = bz - 20.8;
        var qx = lx < -60.25 ? -60.25 : lx > 60.25 ? 60.25 : lx, qy = ly < -43.35 ? -43.35 : ly > 43.35 ? 43.35 : ly,
          qz = lz < -19.35 ? -19.35 : lz > 19.35 ? 19.35 : lz;
        var ex = lx - qx, ey = ly - qy, ez = lz - qz, dist = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (dist < R + 1) {
          if (dist < 1) dist = 1;
          // world normal
          var n1 = (ex * fx - ey * fy) / dist, n2 = (ex * fy + ey * fx) / dist, n3 = ez / dist;
          var bvx = VX[i0], bvy = VY[i0], bvz = VZ[i0];
          var rx = bvx - cx, ry = bvy - cy, rz = bvz - vz;
          var rs = Math.sqrt(rx * rx + ry * ry + rz * rz), vn = rx * n1 + ry * n2 + rz * n3;
          var ox = bvx, oy = bvy, oz = bvz;
          if (vn < 0) {
            var jn = -vn * 0.78, sx = rx - vn * n1, sy = ry - vn * n2, sz = rz - vn * n3, jf = 0.12;
            ox += jn * n1 - jf * sx; oy += jn * n2 - jf * sy; oz += jn * n3 - jf * sz;
          }
          // extra hit impulse
          var hx = bx, hy = by, hz = bz * 0.35, hl = Math.sqrt(hx * hx + hy * hy + hz * hz);
          hx /= hl; hy /= hl; hz /= hl;
          var fd = (hx * fx + hy * fy) * 0.35; hx -= fx * fd; hy -= fy * fd;
          hl = Math.sqrt(hx * hx + hy * hy + hz * hz);
          var fac = rs < 500 ? 0.65 : rs < 2300 ? 0.65 - (rs - 500) * 5.556e-5 : 0.55 - (rs - 2300) * 1.087e-4;
          fac = fac * rs / hl;
          ox += hx * fac; oy += hy * fac; oz += hz * fac;
          return evalHit(x + bx, y + by, z + bz, ox, oy, oz, t);
        }
      }
    }
    return -1000 - minD - (T > ctx.trem ? 500 : 0);
  }
  var info = {};
  function evalHit(x, y, z, vx, vy, vz, tc) {
    hb.x = x; hb.y = y; hb.z = Math.max(RH, z); hb.vx = vx; hb.vy = vy; hb.vz = vz; hb.wx = 0; hb.wy = 0;
    info.v = [vx, vy, vz]; info.tc = tc;
    var t = tc, r = 0, best = 1e9, m, ax;
    var lim = ctx.trem - 0.05;
    while (t < lim && !r) {
      ops += 31;
      r = ballStep(hb, 1 / 30); t += 1 / 30;
      ax = hb.x < 0 ? -hb.x : hb.x;
      m = 5120 - hb.y + (ax > 700 ? (ax - 700) : 0) + (hb.z > 500 ? hb.z - 500 : 0);
      if (m < best) best = m;
      if (hb.vy < 50 && hb.vy > -50 && t > tc + 0.5 && hb.z < 95) break;
    }
    if (r === -1) return -700 - tc * 10;
    if (ctx.save) {
      ax = x < 0 ? -x : x;
      return 700 + 0.12 * Math.min(vy, 2000) - 120 * tc - (y < -4950 ? (-4950 - y) * 2 : 0) + 0.03 * Math.abs(vx);
    }
    if (r === 1) {
      ax = hb.x < 0 ? -hb.x : hb.x;
      return 1000 - 40 * t - 0.6 * Math.max(0, ax - 350) - 0.5 * Math.max(0, hb.z - 350);
    }
    return 200 - best * 0.1 - 20 * tc;
  }

  // ---------- planner ----------
  var bestP = null, lastSc = 0;
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function plan(N) {
    var i, p, s, bs = -1e9, bp = null, tmax = Math.min(ctx.trem, predN / 30);
    if (bestP) { bestP[0] = Math.max(0.03, bestP[0] - DT); bs = rollout(bestP) + 8; bp = bestP; }
    // rough minimum time
    var d0 = Math.sqrt((PX[0] - S0.x) * (PX[0] - S0.x) + (PY[0] - S0.y) * (PY[0] - S0.y));
    var tmin = Math.max(0.03, (d0 - 150) / 3600);
    for (i = 0; i < N && ops < OPMAX; i++) {
      if (bp && i > N * 0.45) {
        var k = i % 3 === 0 ? 1 : i % 3 === 1 ? 0.3 : 0.1;
        p = [clamp(bp[0] + rnd(-0.4, 0.4) * k, 0.03, tmax), clamp(bp[1] + rnd(-0.4, 0.4) * k, -1.2, 1.2), clamp(bp[2] + rnd(-0.4, 0.4) * k, 0, 1.2),
          clamp(bp[3] + rnd(-50, 50) * k, -100, 100), bp[4] > 0 ? clamp(bp[4] + rnd(-0.2, 0.2) * k, 0.05, 0.9) : 0];
      } else {
        var T = tmin + (tmax - tmin) * Math.pow(Math.random(), 1.5);
        var pz = PZ[Math.min(predN, Math.round(T * 30))];
        if (pz > 420 && Math.random() < 0.8) { T = rnd(tmin, tmax); pz = PZ[Math.min(predN, Math.round(T * 30))]; }
        p = [T, rnd(-0.7, 0.7), rnd(0, 0.9), rnd(-70, 70), (pz > 150 ? Math.random() < 0.7 : Math.random() < 0.1) ? rnd(0.08, 0.8) : 0];
      }
      s = rollout(p);
      if (s > bs) { bs = s; bp = p; }
    }
    bestP = bp; lastSc = bs;
    return bp;
  }

  // ---------- attitude ----------
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function attitude(car, f, c) {
    var a = dot(f, car.forward), b = dot(f, car.right), u = dot(f, car.up), w = car.ang_vel;
    var pe = Math.atan2(u, Math.max(a, a < 0 && Math.abs(u) < 0.05 ? 0.01 : a)), ye = Math.atan2(b, Math.sqrt(a * a + u * u));
    if (a < 0) ye = 0;
    var pr = -dot(w, car.right), yr = dot(w, car.up), rr = -dot(w, car.forward);
    c.pitch = clamp(4 * pe - 0.8 * pr, -1, 1);
    c.yaw = clamp(5 * ye - 1.1 * yr, -1, 1);
    var re = Math.atan2(car.right[2], car.up[2]), wt = Math.sqrt(Math.max(0, 1 - car.forward[2] * car.forward[2]));
    c.roll = clamp((1.5 * re * wt - 0.3 * rr), -1, 1);
  }

  // ---------- aerial ----------
  var aer = { on: false, phase: 0, t: 0, T: 0, zmin: 0, dbl: false };
  function aerialNeed(car, Tb, T, tSince, dbl) {
    // displacement still required after ballistic + remaining jump contributions; returns {d:[..], need}
    var i = Math.min(predN, Tb * 30), i0 = Math.floor(i), i1 = Math.min(predN, i0 + 1), fr = i - i0;
    var bx = PX[i0] + (PX[i1] - PX[i0]) * fr, by = PY[i0] + (PY[i1] - PY[i0]) * fr, bz = PZ[i0] + (PZ[i1] - PZ[i0]) * fr;
    var p = car.pos, v = car.vel;
    var dx = bx - p[0], dy = by - p[1], dz = bz - p[2];
    var ex = dx - v[0] * T, ey = dy - v[1] * T, ez = dz - v[2] * T + 325 * T * T;
    var u = car.up, t0;
    if (tSince < 0.2) {
      var hold = Math.min(T, 0.2 - Math.max(0, tSince)), j = 1458 * hold * (T - hold / 2) + (tSince < 0 ? 292 * T : 0);
      ex -= u[0] * j; ey -= u[1] * j; ez -= u[2] * j;
    }
    if (dbl && T > 0.3) { ez -= 292 * (T - Math.max(0, 0.27 - Math.max(0, tSince))); }
    // offset: aim so that the nose meets the ball
    var l = Math.sqrt(ex * ex + ey * ey + ez * ez) + 1, off = Math.min(110, l);
    ex -= ex / l * off; ey -= ey / l * off; ez -= ez / l * off; l -= off;
    // time lost to turning
    var a = (ex * car.forward[0] + ey * car.forward[1] + ez * car.forward[2]) / Math.max(l, 1);
    var ang = Math.acos(clamp(a, -1, 1));
    t0 = l < 20 ? 0 : (tSince < 0 ? 0.06 : 0) + Math.sqrt(Math.max(0, ang - 0.4) / 12.46) * (tSince < 0 ? 1.9 : 1.6);
    var te = Math.max(0.02, T - t0);
    return { d: [ex, ey, ez], l: l, need: 2 * l / (te * te) / 1058, te: te, T: T, bz: bz };
  }
  function hpen(z) { return aer.save ? 0 : z > 590 ? 0 : z > 560 ? (590 - z) * 0.003 : z > 440 ? 0.09 + (560 - z) * 0.0025 : z > 355 ? 0.39 + (440 - z) * 0.005 : 5; }
  function pickAerial(car, tSince, dbl, tau, stride) {
    var best = null, i, n, s, bt, lim = Math.min(predN, (ctx.trem - tau) * 30 - 1), i0 = Math.round(tau * 30), z, gx, gy, gz;
    for (i = i0 + 2; i < lim; i += stride) {
      z = PZ[i];
      if (z < (aer.save ? 110 : 355)) continue;
      if (best && 0.15 * i / 30 + hpen(z) > best.s) continue;
      n = aerialNeed(car, i / 30, i / 30 - tau, tSince, dbl);
      bt = n.need > 1 ? n.te : n.te * (1 - Math.sqrt(1 - n.need));
      s = 0.7 * n.need + (n.need > 0.8 ? (n.need - 0.8) * 4 : 0) + 0.15 * i / 30 + hpen(z);
      if (bt * 33.3 > car.boost) s += (bt * 33.3 - car.boost) * 0.05;
      gx = car.vel[0] + 2 * n.d[0] / n.te; gy = car.vel[1] + 2 * n.d[1] / n.te; gz = car.vel[2] + 2 * n.d[2] / n.te + (tSince < 0 ? 800 : 0) - 650 * n.T;
      gx = Math.sqrt(gx * gx + gy * gy + gz * gz); if (gx > 2250) s += (gx - 2250) * 0.003;
      if (!best || s < best.s) { n.s = s; n.i = i; best = n; }
    }
    return best;
  }
  function aerialStep(car, c) {
    var n, f, l;
    if (aer.phase === 0) {
      var bi = aer.bi > 0 ? Math.max(1, aer.bi - 1) : 45, dx, dy, dd, a, k, m, best = null, bk = 0, bm = 0;
      bi = Math.min(bi, predN);
      dx = PX[bi] - S0.x; dy = PY[bi] - S0.y; dd = Math.sqrt(dx * dx + dy * dy) + 1;
      a = wrap(Math.atan2(dy, dx) - S0.yaw);
      best = pickAerial(car, -1, true, 0, 1);
      if (best) best.s -= 0.02;
      var turning = Math.abs(a) > 0.12;
      for (m = 0; m < 2; m++) {
        // m=0: drive with boost, m=1: throttle only, m=2: coast
        var v = S0.v, bo = car.boost, q = 0, tt = 0, fk = { pos: [0, 0, 17], vel: [0, 0, 0], forward: [dx / dd, dy / dd, 0], right: car.right, up: [0, 0, 1], boost: 0 };
        for (k = 1; k <= 42; k++) {
          tt += DT;
          v += (thrAcc(v) + (m === 0 && bo > 0 ? 991 : 0)) * DT; if (v > 2300) v = 2300; if (m === 0) bo = Math.max(0, bo - 1.11);
          q += v * DT;
          if (k % 3 && k > 3) continue;
          fk.pos[0] = S0.x + dx / dd * q; fk.pos[1] = S0.y + dy / dd * q; fk.vel[0] = dx / dd * v; fk.vel[1] = dy / dd * v; fk.boost = bo;
          n = pickAerial(fk, -1, true, tt, 2);
          if (n && (!best || n.s < best.s)) { best = n; bk = k; bm = m; }
        }
      }
      if (best) aer.bi = best.i;
      if (best && bk === 0 && car.on_ground && (!turning || best.need < 0.6)) { aer.phase = 1; aer.t = 0; }
      else {
        c.steer = clamp(a * 4, -1, 1);
        c.throttle = 1;
        if (!best) { var vd = dd / Math.max(0.1, bi / 30); c.throttle = S0.v > vd + 200 ? -1 : 1; }
        c.boost = bk > 0 && bm === 0 && Math.abs(a) < 0.4;
        if (!best) aer.on = PZ[0] > 200 || VZ[0] > 0 || ctx.trem > 1;
        return;
      }
    }
    // airborne phases
    var ts = aer.t; aer.t += DT;
    if (ts > 0.35 && car.on_ground) { aer.phase = 0; aer.t = 0; if (aer.save) { aer.on = false; aer.save = false; bestP = null; c.throttle = 1; } return; }
    var dblPending = aer.dbl && ts < 0.25;
    n = pickAerial(car, ts, dblPending, 0, 1);
    if (!n) { // best effort: closest ball
      var T = 0.3, k, bn = null;
      for (k = 3; k < Math.min(predN, 90); k += 2) { n = aerialNeed(car, k / 30, k / 30, ts, dblPending); if (!bn || n.need < bn.need) bn = n; }
      n = bn;
    }
    l = Math.max(1, n.l); f = [n.d[0] / l, n.d[1] / l, n.d[2] / l];
    if (n.l < 40 || n.need < 0.05) {
      var g = [PX[2] - car.pos[0], PY[2] - car.pos[1], PZ[2] - car.pos[2]], gl = Math.sqrt(dot(g, g)) + 1;
      f = [g[0] / gl, g[1] / gl, g[2] / gl];
    }
    attitude(car, f, c);
    c.throttle = 1;
    var al = dot(f, car.forward);
    c.boost = al > 0.77 && n.need > 0.12 && n.l > 25;
    var tk = Math.round(ts * 30);
    if (tk < 6) { c.jump = true; }
    else if (tk === 6) { c.jump = false; }
    else if (tk === 7 && aer.dbl) { c.jump = true; c.pitch = 0; c.yaw = 0; c.roll = 0; }
  }

  var jmp = { on: false, t: 0, f: null }, tick0 = true, t0rem = 0, NP = 140;
  return {
    bot: {
      reset: function (meta) { tick0 = true; bestP = null; busy = false; OPMAX = 430000; jmp.on = false; aer.on = false; aer.phase = 0; aer.t = 0; aer.bi = 0; aer.save = false; },
      _dbg: function () { return { ctx: ctx, p: bestP, sc: lastSc, info: info }; },
      step: function (obs) {
        if (busy) OPMAX *= 0.85; busy = true; ops = 25000; var c = { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
        var car = null, i, label = "";
        for (i = 0; i < obs.cars.length; i++) if (obs.cars[i].id === obs.my_car_id) car = obs.cars[i];
        ctx.trem = Math.max(0.1, obs.time_remaining);
        predict(obs.ball, Math.min(ctx.trem, 6.5));
        S0.x = car.pos[0]; S0.y = car.pos[1]; S0.yaw = Math.atan2(car.forward[1], car.forward[0]);
        S0.v = dot(car.vel, car.forward); S0.boost = car.boost; S0.w = car.ang_vel[2];
        ctx.save = predRes === -1;
        if (tick0) {
          tick0 = false; t0rem = obs.time_remaining;
          var apex = 0; for (i = 0; i < predN && i < 75; i++) if (PZ[i] > apex) apex = PZ[i];
          // a high ball with only a short clock left can only be met in the air
          if (!ctx.save && (apex > 450 && t0rem < 6.6 || apex > 350 && t0rem < 5.9) && !(obs.ball.vel[1] < -500 && obs.ball.pos[1] < 0)) { aer.on = true; aer.zmin = apex > 640 ? 565 : apex > 480 ? 420 : 345; aer.dbl = true; aer.phase = 0; }
        }
        if (aer.on) {
          aerialStep(car, c); label = "aerial " + aer.phase;
          busy = false; return { controls: c, intent: { role: "attack", label: label } };
        }
        if (jmp.on) {
          jmp.t += DT;
          if (jmp.t > 0.3 && car.on_ground) { jmp.on = false; bestP = null; }
          else {
            c.jump = jmp.t < 0.2 - 1e-6; c.throttle = 1;
            attitude(car, jmp.f, c);
            busy = false; return { controls: c, intent: { role: "attack", label: "jump" } };
          }
        }
        if (!car.on_ground) {
          var h = Math.sqrt(car.vel[0] * car.vel[0] + car.vel[1] * car.vel[1]);
          attitude(car, h > 100 ? [car.vel[0] / h, car.vel[1] / h, 0] : [Math.cos(S0.yaw), Math.sin(S0.yaw), 0], c);
          c.throttle = 1;
          busy = false; return { controls: c, intent: { role: "attack", label: "recover" } };
        }
        if (car.up[2] < 0.75) {
          // up a wall: come back down towards the ball
          var g = [obs.ball.pos[0] - car.pos[0], obs.ball.pos[1] - car.pos[1], 0], gl = Math.sqrt(dot(g, g)) + 1;
          g[0] /= gl; g[1] /= gl; g[2] = -1.2;
          c.throttle = 1; c.steer = clamp(3 * Math.atan2(dot(g, car.right), dot(g, car.forward)), -1, 1);
          bestP = null;
          busy = false; return { controls: c, intent: { role: "attack", label: "wall" } };
        }
        plan(NP); if (!bestP) bestP = [Math.min(0.5, ctx.trem), 0, 0, 0, 0];
        if (ctx.save && lastSc < 0) {
          // nothing reachable from the turf or a plain jump: fly at it if we can
          aer.save = true;
          var an = car.on_ground ? pickAerial(car, -1, true, 0, 1) : null;
          if (an && an.need < 0.8 && PY[an.i] > -5000) {
            aer.on = true; aer.phase = 1; aer.t = 0; aer.dbl = true;
            aerialStep(car, c);
            busy = false; return { controls: c, intent: { role: "defend", label: "flying save" } };
          }
          aer.save = false;
          bestP = bestP.slice(); bestP[4] = 0;
        }
        if (lastSc < -900 && bestP[4] > 0) { bestP = bestP.slice(); bestP[4] = 0; }
        rollout(bestP, true);
        c.throttle = out.thr; c.steer = out.steer; c.boost = out.boost; c.jump = out.jump;
        if (out.jump) { jmp.on = true; jmp.t = 0; jmp.f = [Math.cos(S0.yaw), Math.sin(S0.yaw), 0]; }
        label = (ctx.save ? "save " : "shot ") + lastSc.toFixed(0) + " T" + bestP[0].toFixed(2) + " D" + bestP[2].toFixed(2) + " e" + bestP[3].toFixed(0) + " J" + bestP[4].toFixed(2) + " v" + (info.v ? info.v.map(function (q) { return Math.round(q); }).join(",") : "");
        busy = false; return { controls: c, intent: { role: ctx.save ? "defend" : "attack", label: label } };
      }
    }
  };
})();
