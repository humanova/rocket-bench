var RocketBotModule = (function () {
  "use strict";
  var P = {
    // role / intercept
    wrongSide: 0.55, attHyst: 0.18, reach: 125,
    // shot scoring
    timeW: 1.1, contestW: 1.2, goalBase: 6, goalT: 1.3, openW: 2.5, vy: 2.2, vcx: 0.5, ownC: 1.2,
    // slice choice
    alignW: 0.9, sliceSpan: 36, standoff: 0.35,
    // positions
    supBack: 1900, supX: 0.35, lastF: 0.42, lastX: 0.25, lastMax: -400, defBack: 1500,
    supMax: 2800,
    // mpc
    mpcT: 1.0, nRand: 30, nRef: 14, nAir: 14, aerT: 60, aerLead: 6, aerSp: 0, kfSp: 1550, kfD: 1900,
    aerial: 1, aerMinZ: 300, flipDist: 1500,
    padW: 900, dbg: 0
  };
  P.contestW=0.3;P.openW=1.2;P.alignW=0.35;P.vy=3.5;P.aerLead=2;P.timeW=1.4;P.standoff=0.45;P.mpcT=1.15;
  var sqrt = Math.sqrt, abs = Math.abs, max = Math.max, min = Math.min, atan2 = Math.atan2, acos = Math.acos;
  var DT = 1 / 30;
  // ---------------------------------------------------------------- ball prediction
  var N = 240, BX = new Float64Array(N), BY = new Float64Array(N), BZ = new Float64Array(N);
  var VX = new Float64Array(N), VY = new Float64Array(N), VZ = new Float64Array(N);
  var base = 0, total = 0, H = 0, goalK = -1, goalSide = 0, goalAbs = -1, lastTick = -99;
  var R = 93.0, DRAG30 = Math.pow(0.97, 1 / 30), DRAG120 = Math.pow(0.97, 1 / 120);
  var sx, sy, sz, svx, svy, svz, swx, swy, swz;
  function bounce(nx, ny, nz, pen) {
    sx += nx * pen; sy += ny * pen; sz += nz * pen;
    var vn = svx * nx + svy * ny + svz * nz;
    if (vn >= 0) return;
    var px = svx - vn * nx, py = svy - vn * ny, pz = svz - vn * nz;
    // contact velocity: v - R * (w x n)
    var cx = px - R * (swy * nz - swz * ny), cy = py - R * (swz * nx - swx * nz), cz = pz - R * (swx * ny - swy * nx);
    var s = sqrt(cx * cx + cy * cy + cz * cz) + 1e-6;
    var k = min(0.2857, 0.35 * 1.6 * -vn / s);
    var e = vn < -25 ? 0.6 : 0;
    var dx = -k * cx, dy = -k * cy, dz = -k * cz;
    svx = px + dx - e * vn * nx; svy = py + dy - e * vn * ny; svz = pz + dz - e * vn * nz;
    var q = 1 / (0.4 * R);
    swx -= (ny * dz - nz * dy) * q; swy -= (nz * dx - nx * dz) * q; swz -= (nx * dy - ny * dx) * q;
    var w = sqrt(swx * swx + swy * swy + swz * swz);
    if (w > 6) { w = 6 / w; swx *= w; swy *= w; swz *= w; }
  }
  // returns true if touching a surface
  function collide() {
    var ax = sx < 0 ? -sx : sx, ay = sy < 0 ? -sy : sy;
    var dw = 4096 - ax, nx = sx < 0 ? 1 : -1, ny = 0;
    var d2 = 5120 - ay;
    if (d2 < dw) {
      if (ax < 892 - 45 && sz < 642 - 45) { if (d2 < 256) { dw = 1e4; } }
      else { dw = d2; nx = 0; ny = sy < 0 ? 1 : -1; }
    }
    var d3 = (8064 - ax - ay) * 0.70711;
    if (d3 < dw) { dw = d3; nx = sx < 0 ? 0.70711 : -0.70711; ny = sy < 0 ? 0.70711 : -0.70711; }
    var hit = false;
    if (dw < 256 && sz < 256) {
      var a = 256 - dw, b = 256 - sz, s = sqrt(a * a + b * b);
      if (s > 256 - R) { bounce(nx * a / s, ny * a / s, b / s, s - 256 + R); hit = true; }
    } else if (dw < 256 && sz > 2044 - 256) {
      var a2 = 256 - dw, b2 = sz - (2044 - 256), s2 = sqrt(a2 * a2 + b2 * b2);
      if (s2 > 256 - R) { bounce(nx * a2 / s2, ny * a2 / s2, -b2 / s2, s2 - 256 + R); hit = true; }
    } else {
      if (sz < R) { bounce(0, 0, 1, R - sz); hit = true; }
      else if (sz > 2044 - R) { bounce(0, 0, -1, sz - 2044 + R); hit = true; }
      if (dw < R) { bounce(nx, ny, 0, R - dw); hit = true; }
    }
    return hit;
  }
  function predict(b) {
    sx = b.pos[0]; sy = b.pos[1]; sz = b.pos[2]; svx = b.vel[0]; svy = b.vel[1]; svz = b.vel[2];
    swx = b.ang_vel[0]; swy = b.ang_vel[1]; swz = b.ang_vel[2];
    base = 0; goalAbs = -1; goalSide = 0; total = N;
    BX[0] = sx; BY[0] = sy; BZ[0] = sz; VX[0] = svx; VY[0] = svy; VZ[0] = svz;
    for (var i = 1; i < N; i++) {
      var ax = sx < 0 ? -sx : sx, ay = sy < 0 ? -sy : sy;
      if (sz < 95.5 && svz < 15 && svz > -30 && ax < 3700 && ay < 4700 && ax + ay < 7500) {
        // rolling / sliding on the turf
        var cx = svx - R * swy, cy = svy + R * swx, s = sqrt(cx * cx + cy * cy);
        if (s > 5) { // slip: friction towards rolling
          var k = min(0.2857, 0.35 * 650 * DT / s);
          svx -= k * cx; svy -= k * cy;
          swy += k * cx / (0.4 * R); swx -= k * cy / (0.4 * R);
        }
        svx *= DRAG30; svy *= DRAG30; svz = 0; sz = 93.15;
        sx += svx * DT; sy += svy * DT;
      } else {
        var oz = svz;
        var tx = sx + svx * DT, ty = sy + svy * DT, tz = sz + svz * DT - 0.45139;
        var bx = tx < 0 ? -tx : tx, by = ty < 0 ? -ty : ty;
        if (tz > R + 2 && tz < 1940 && bx < 3830 && by < 4850 && bx + by < 7700) {
          sx = tx; sy = ty; sz = tz; svz = (svz - 650 * DT) * DRAG30; svx *= DRAG30; svy *= DRAG30;
        } else {
          for (var j = 0; j < 4; j++) {
            svz -= 650 / 120; svx *= DRAG120; svy *= DRAG120; svz *= DRAG120;
            sx += svx / 120; sy += svy / 120; sz += svz / 120;
            collide();
          }
        }
      }
      BX[i] = sx; BY[i] = sy; BZ[i] = sz; VX[i] = svx; VY[i] = svy; VZ[i] = svz;
      if (sy > 5213 || sy < -5213) { goalAbs = i; goalSide = sy > 0 ? 1 : -1; total = i + 1; break; }
    }
  }
  function updatePrediction(b, tick) {
    var d = tick - lastTick; lastTick = tick;
    var i = base + d, ok = false;
    if (d > 0 && d < 5 && i < total - 1 && (i < 90 || goalAbs >= 0)) {
      var ex = b.pos[0] - BX[i], ey = b.pos[1] - BY[i], ez = b.pos[2] - BZ[i];
      var fx = b.vel[0] - VX[i], fy = b.vel[1] - VY[i], fz = b.vel[2] - VZ[i];
      if (ex * ex + ey * ey + ez * ez < 64 && fx * fx + fy * fy + fz * fz < 400) ok = true;
    }
    if (ok) base = i; else predict(b);
    H = min(150, total - base);
    goalK = goalAbs >= 0 && goalAbs - base < 150 ? goalAbs - base : -1;
  }
  // ---------------------------------------------------------------- cars
  function thr(v) { return v < 0 ? 3500 : v < 1400 ? 1600 - v * 1.02857 : v < 1410 ? 16 * (1410 - v) : 0; }
  function curv(v) {
    if (v < 500) return 0.0069 - v * 5.84e-6;
    if (v < 1000) return 0.00398 - (v - 500) * 3.26e-6;
    if (v < 1500) return 0.00235 - (v - 1000) * 1.95e-6;
    if (v < 1750) return 0.001375 - (v - 1500) * 1.1e-6;
    return 0.0011 - (v - 1750) * 4e-7;
  }
  function mkCar() { return { pos: [0, 0, 0], vel: [0, 0, 0], f: [0, 0, 0], r: [0, 0, 0], u: [0, 0, 0], w: [0, 0, 0] }; }
  var pool = {};
  function loadCar(c, S, myTeam) {
    var o = pool[c.id] || (pool[c.id] = mkCar());
    o.id = c.id; o.mine = c.team === myTeam;
    var a = c.pos, b = o.pos; b[0] = S * a[0]; b[1] = S * a[1]; b[2] = a[2];
    a = c.vel; b = o.vel; b[0] = S * a[0]; b[1] = S * a[1]; b[2] = a[2];
    a = c.forward; b = o.f; b[0] = S * a[0]; b[1] = S * a[1]; b[2] = a[2];
    a = c.right; b = o.r; b[0] = S * a[0]; b[1] = S * a[1]; b[2] = a[2];
    a = c.up; b = o.u; b[0] = S * a[0]; b[1] = S * a[1]; b[2] = a[2];
    a = c.ang_vel; b = o.w; b[0] = S * a[0]; b[1] = S * a[1]; b[2] = a[2];
    o.boost = c.boost; o.ground = c.on_ground; o.flip = c.has_flip; o.demo = c.is_demoed; o.demoT = c.demo_timer || 0;
    return o;
  }
  // landing state + 1D reach table
  function prep(c) {
    var p = c.pos, v = c.vel, f = c.f, tl = 0, x = p[0], y = p[1], sp, fx = f[0], fy = f[1], n;
    if (c.demo) { tl = c.demoT + 0.1; x = 0; y = c.mine ? -4600 : 4600; fx = 0; fy = c.mine ? 1 : -1; sp = 0; }
    else if (c.ground && c.u[2] > 0.7) {
      n = sqrt(fx * fx + fy * fy) + 1e-6; fx /= n; fy /= n;
      sp = v[0] * fx + v[1] * fy;
    } else if (c.ground) { // on a wall
      tl = 0.25 + p[2] / 1300;
      sp = sqrt(v[0] * v[0] + v[1] * v[1]) * 0.7;
      x += v[0] * tl * 0.7; y += v[1] * tl * 0.7;
      x = max(-3900, min(3900, x)); y = max(-4950, min(4950, y));
      n = sqrt(v[0] * v[0] + v[1] * v[1]);
      if (n > 200) { fx = v[0] / n; fy = v[1] / n; } else { fx = -x / 4096; fy = 0.2; n = sqrt(fx * fx + fy * fy); fx /= n; fy /= n; }
    } else {
      var h = max(0, p[2] - 17);
      tl = (v[2] + sqrt(v[2] * v[2] + 1300 * h)) / 650;
      x += v[0] * tl; y += v[1] * tl;
      x = max(-3950, min(3950, x)); y = max(-5000, min(5000, y));
      sp = sqrt(v[0] * v[0] + v[1] * v[1]);
      if (sp > 250) { fx = v[0] / sp; fy = v[1] / sp; }
      else { n = sqrt(fx * fx + fy * fy) + 1e-6; fx /= n; fy /= n; }
    }
    c.tl = tl; c.x = x; c.y = y; c.fx = fx; c.fy = fy; c.sp = sp;
    // piecewise reach: optional reverse phase, boost phase, then throttle only
    var bo = c.demo ? 33 : c.boost, s = sp; c.t00 = 0; c.d00 = 0;
    if (s < 0) { c.t00 = -s / 3500; c.d00 = s * c.t00 * 0.5; s = 0; }
    if (s > 2299) s = 2299;
    c.ib = TB[(s / 5) | 0]; c.xb0 = lut(XB, c.ib); c.tb = bo / 33.33;
    var ie = c.ib + c.tb * 60;
    c.d1 = lut(XB, ie) - c.xb0; c.v1 = ie >= NT - 1 ? 2300 : VB[ie | 0];
    if (c.v1 < 1405) { c.i1 = TN[(c.v1 / 5) | 0]; c.x1 = lut(XN, c.i1); }
  }
  var NT = 300, XB = new Float64Array(NT), VB = new Float64Array(NT), XN = new Float64Array(NT), VN = new Float64Array(NT), TB = new Float64Array(461), TN = new Float64Array(461);
  (function () {
    var v = 0, x = 0, i, h = 1 / 60;
    for (i = 1; i < NT; i++) { v = min(2300, v + (thr(v) + 991) * h); x += v * h; VB[i] = v; XB[i] = x; }
    v = 0; x = 0;
    for (i = 1; i < NT; i++) { v = min(1410, v + thr(v) * h); x += v * h; VN[i] = v; XN[i] = x; }
    var j = 0; for (i = 0; i <= 460; i++) { while (j < NT - 1 && VB[j] < i * 5) j++; TB[i] = j; }
    j = 0; for (i = 0; i <= 460; i++) { while (j < NT - 1 && VN[j] < i * 5) j++; TN[i] = j; }
  })();
  function lut(T, i) { // last segment extrapolates linearly
    var j = i | 0; if (j > NT - 2) j = NT - 2; return T[j] + (T[j + 1] - T[j]) * (i - j);
  }
  function reachDist(c, t) {
    t -= c.t00; if (t <= 0) return 0;
    if (t < c.tb) return c.d00 + lut(XB, c.ib + t * 60) - c.xb0;
    t -= c.tb;
    if (c.v1 >= 1405) return c.d00 + c.d1 + c.v1 * t;
    return c.d00 + c.d1 + lut(XN, c.i1 + t * 60) - c.x1;
  }
  // can car c be at ball slice k (index relative to now)?
  function canReach(c, k, slack) {
    var i = base + k, dx = BX[i] - c.x, dy = BY[i] - c.y, D = sqrt(dx * dx + dy * dy) + 1e-6;
    var z = BZ[i], t = k * DT;
    if (z > 135) { if (z > 310 || t < c.tl + 0.12 + (z - 135) / 520) return false; }
    var co = (dx * c.fx + dy * c.fy) / D; if (co > 1) co = 1; else if (co < -1) co = -1;
    var a = acos(co), sp = c.sp > 0 ? c.sp : 0;
    var De = D - P.reach - slack, dl = c.tl;
    if (a > 0.1) {
      if (D > 250) De += sp * (a - sqrt(1 - co * co)) / 2.2; else if (a > 1) De += 200;
      if (sp < 900) dl += a * 0.16 * (1 - sp / 900);
      if (a > 2) dl += (a - 2) * 0.25;
    }
    if (De <= 0) return t >= dl * 0.6;
    return t > dl && reachDist(c, t - dl) >= De;
  }
  function intercept(c) {
    var lim = H - 1;
    // airborne and on a ballistic collision course with the ball?
    if (!c.ground && !c.demo) {
      var p = c.pos, v = c.vel;
      for (var q = 0; q < 24 && q < lim; q += 2) {
        var t = q * DT, ii = base + q, ex = p[0] + v[0] * t - BX[ii], ey = p[1] + v[1] * t - BY[ii], ez = p[2] + v[2] * t - 325 * t * t - BZ[ii];
        if (ex * ex + ey * ey + ez * ez < 48400) return q;
      }
    }
    var cx = c.x, cy = c.y, tl = c.tl;
    for (var k = 0; k <= lim; k += 3) {
      var dx = BX[base + k] - cx, dy = BY[base + k] - cy, m = 2300 * (k * DT - tl) + 260;
      if (BZ[base + k] > 310 || (dx * dx + dy * dy > m * m)) continue;
      if (canReach(c, k, 0)) {
        if (k > 1 && canReach(c, k - 2, 0)) return k - 2;
        if (k > 0 && canReach(c, k - 1, 0)) return k - 1;
        return k;
      }
    }
    return 999;
  }
  // ---------------------------------------------------------------- outcome scoring of a ball state
  var opps = [], mates = [], me = null;
  function ownTouchValue(x, y, z, vx, vy, vz, t0) {
    var dt = 1 / 15, t = 0, i, ax, ay;
    for (i = 0; i < 36; i++) {
      vz -= 650 * dt; x += vx * dt; y += vy * dt; z += vz * dt; t += dt;
      if (z < 93) { z = 93; if (vz < 0) vz = vz < -60 ? -vz * 0.6 : 0; vx *= 0.96; vy *= 0.96; }
      ax = x < 0 ? -x : x; ay = y < 0 ? -y : y;
      if (ay > 5120) {
        var bk = (ay - 5120) / (vy < 0 ? -vy : vy), cx = x - vx * bk, cz = z - vz * bk;
        var acx = cx < 0 ? -cx : cx;
        if (acx < 830 && cz < 580) {
          if (y < 0) return -25 + t * 2;
          // our goal: how open is it?
          var open = 1;
          for (var o = 0; o < opps.length; o++) {
            var c = opps[o]; if (c.demo) continue;
            var ex = c.x - cx, ey = c.y - 5000, d = sqrt(ex * ex + ey * ey);
            var m = (d - 250 - 1100 * (t - bk + t0)) / 1000;
            if (cz > 330) m += 0.4;
            if (m < 0) m = 0; if (m < open) open = m;
          }
          return P.goalBase + P.openW * open - P.goalT * (t - bk);
        }
        y = y < 0 ? -10240 - y : 10240 - y; vy = -vy * 0.6;
      }
      if (ax > 4003) { x = x < 0 ? -8006 - x : 8006 - x; vx = -vx * 0.6; }
      if (ax + ay > 7930) { // corner reflection
        var nx = x < 0 ? 0.7071 : -0.7071, ny = y < 0 ? 0.7071 : -0.7071, vn = vx * nx + vy * ny;
        if (vn < 0) { vx -= 1.6 * vn * nx; vy -= 1.6 * vn * ny; }
      }
      if (i === 19) break;
    }
    // positional value 1.3 s after the touch
    var s = P.vy * y / 5120;
    ax = x < 0 ? -x : x;
    if (y > 0) s += P.vcx * (y / 5120) * (1 - ax / 4096); else s -= P.ownC * (-y / 5120) * (1 - ax / 4096);
    // who gets there first?
    var bo = 1e9, bm = 1e9;
    for (i = 0; i < opps.length; i++) { var c1 = opps[i], q1 = (c1.x - x) * (c1.x - x) + (c1.y - y) * (c1.y - y); if (q1 < bo) bo = q1; }
    for (i = 0; i < mates.length; i++) { var c2 = mates[i], q2 = (c2.x - x) * (c2.x - x) + (c2.y - y) * (c2.y - y); if (q2 < bm) bm = q2; }
    s += 0.5 * max(-1, min(1, (sqrt(bo) - sqrt(bm)) / 2500));
    return s;
  }
  // ---------------------------------------------------------------- rollouts (sampling MPC for the touch)
  // plan: [lateral aim offset, boost(0/1), jump time (s, >5 = never), hold (s), dodge delay after jump (s, >5 none), dodge angle offset, throttle]
  var hitT = -1, hvx = 0, hvy = 0, hvz = 0, hitZ = 0;
  function contact(px, py, pz, fx, fy, fz, rx, ry, rz, ux, uy, uz, vx, vy, vz, wx, wy, wz, bx, by, bz, bvx, bvy, bvz) {
    var dx = bx - px, dy = by - py, dz = bz - pz;
    var lx = dx * fx + dy * fy + dz * fz - 13.9, ly = dx * rx + dy * ry + dz * rz, lz = dx * ux + dy * uy + dz * uz - 20.8;
    var qx = lx > 60.25 ? 60.25 : lx < -60.25 ? -60.25 : lx, qy = ly > 43.35 ? 43.35 : ly < -43.35 ? -43.35 : ly, qz = lz > 19.35 ? 19.35 : lz < -19.35 ? -19.35 : lz;
    var nx = lx - qx, ny = ly - qy, nz = lz - qz, d = sqrt(nx * nx + ny * ny + nz * nz);
    if (d > 92.5) return false;
    if (d < 1) { nx = 0; ny = 0; nz = 1; d = 1; }
    nx /= d; ny /= d; nz /= d;
    var Nx = fx * nx + rx * ny + ux * nz, Ny = fy * nx + ry * ny + uy * nz, Nz = fz * nx + rz * ny + uz * nz;
    // contact arm from the car origin
    var ax = fx * (qx + 13.9) + rx * qy + ux * (qz + 20.8), ay = fy * (qx + 13.9) + ry * qy + uy * (qz + 20.8), az = fz * (qx + 13.9) + rz * qy + uz * (qz + 20.8);
    var rvx = vx - bvx, rvy = vy - bvy, rvz = vz - bvz;
    var cvx = rvx + wy * az - wz * ay, cvy = rvy + wz * ax - wx * az, cvz = rvz + wx * ay - wy * ax;
    var vn = cvx * Nx + cvy * Ny + cvz * Nz;
    hvx = bvx; hvy = bvy; hvz = bvz;
    if (vn > 0) {
      var c1 = ay * Nz - az * Ny, c2 = az * Nx - ax * Nz, c3 = ax * Ny - ay * Nx;
      var meff = 1 / (0.038889 + (c1 * c1 + c2 * c2 + c3 * c3) / 260000), j = vn * meff / 30;
      hvx += Nx * j; hvy += Ny * j; hvz += Nz * j;
      var tx = cvx - vn * Nx, ty = cvy - vn * Ny, tz = cvz - vn * Nz;
      hvx += 0.24 * tx; hvy += 0.24 * ty; hvz += 0.24 * tz;
    }
    var rs = sqrt(rvx * rvx + rvy * rvy + rvz * rvz);
    if (rs > 1) {
      var ez = dz * 0.35, fd = (dx * fx + dy * fy + ez * fz) * 0.35;
      var ex = dx - fx * fd, ey = dy - fy * fd; ez -= fz * fd;
      var el = sqrt(ex * ex + ey * ey + ez * ez) + 1e-6;
      var cs = min(rs, 4600), cu = cs < 500 ? 0.65 : cs < 2300 ? 0.65 - (cs - 500) * 5.5556e-5 : 0.55 - (cs - 2300) * 1.087e-4;
      var ad = cs * cu / el;
      hvx += ex * ad; hvy += ey * ad; hvz += ez * ad;
    }
    var sp = sqrt(hvx * hvx + hvy * hvy + hvz * hvz);
    if (sp > 6000) { sp = 6000 / sp; hvx *= sp; hvy *= sp; hvz *= sp; }
    return true;
  }
  // state for rollouts is taken from `me` and jump bookkeeping
  var jumpT = -1, jumpHeld = false, dodged = false, dodgeT = -1, airT = 0;
  function rollout(pl, kAim, horizon) {
    var p = me.pos, v = me.vel, F = me.f, Rr = me.r, U = me.u, W = me.w;
    var px = p[0], py = p[1], pz = p[2], vx = v[0], vy = v[1], vz = v[2];
    var fx = F[0], fy = F[1], fz = F[2], rx = Rr[0], ry = Rr[1], rz = Rr[2], ux = U[0], uy = U[1], uz = U[2];
    var wx = W[0], wy = W[1], wz = W[2];
    var gr = me.ground && jumpT < 0, bo = me.boost, t = 0, dt;
    var tj = gr ? pl[2] : -(jumpT < 0 ? 9 : jumpT), hold = pl[3], td = pl[4], fl = dodged ? dodgeT : -1, canD = me.flip && !dodged, thv = pl[6];
    var ia = base + (pl[7] - tickN); if (ia > total - 1) ia = total - 1; if (ia < base) ia = base;
    var ax = BX[ia], ay = BY[ia];
    var ddx = ax - px, ddy = ay - py, dl = sqrt(ddx * ddx + ddy * ddy) + 1e-6;
    ax += -ddy / dl * pl[0]; ay += ddx / dl * pl[0];
    var sp = vx * fx + vy * fy + vz * fz, sl = vx * rx + vy * ry, om = wz;
    var last = total - 1;
    hitT = -1;
    while (t < horizon) {
      var it = base + t * 30, i0 = it | 0; if (i0 >= last) return -1e3;
      var fr = it - i0;
      var bx = BX[i0] + (BX[i0 + 1] - BX[i0]) * fr, by = BY[i0] + (BY[i0 + 1] - BY[i0]) * fr, bz = BZ[i0] + (BZ[i0 + 1] - BZ[i0]) * fr;
      var ex = bx - px, ey = by - py, ez = bz - pz, e2 = ex * ex + ey * ey + ez * ez;
      if (e2 < 40000) {
        if (contact(px, py, pz, fx, fy, fz, rx, ry, rz, ux, uy, uz, vx, vy, vz, wx, wy, wz, bx, by, bz, VX[i0], VY[i0], VZ[i0])) {
          hitT = t; hitZ = bz;
          return ownTouchValue(bx, by, bz, hvx, hvy, hvz, t);
        }
      }
      dt = e2 < 122500 ? 1 / 120 : 1 / 60; used++;
      if (gr && t >= tj) { gr = false; vx = sp * fx; vy = sp * fy; vz += 291.67; jumpHeldSim = true; wz = om; wx = 0; wy = 0; }
      if (gr) {
        var gx = ax - px, gy = ay - py, gl = sqrt(gx * gx + gy * gy) + 1e-6, cr = (fx * gy - fy * gx) / gl, dn = fx * gx + fy * gy;
        var st = dn > 0 ? cr * 3.5 : (cr > 0 ? 1 : -1); if (gl < 60) st = 0;
        if (st > 1) st = 1; else if (st < -1) st = -1;
        var as = sp < 0 ? -sp : sp;
        om += (st * curv(as) * sp - om) * dt * 18;
        var a = om * dt, nx = fx - ry * 0 + rx * a, ny = fy + ry * a, nl = 1 / sqrt(nx * nx + ny * ny);
        fx = nx * nl; fy = ny * nl; fz = 0; rx = -fy; ry = fx; rz = 0; ux = 0; uy = 0; uz = 1;
        var acc = thv > 0 ? thr(sp) * thv : (sp > 0 ? -3500 : -1600);
        if (pl[1] > 0 && bo > 0) { acc += 991; bo -= 33.3 * dt; }
        sp += acc * dt; if (sp > 2300) sp = 2300;
        sl *= 1 - 6 * dt;
        vx = sp * fx + sl * rx; vy = sp * fy + sl * ry; vz = 0;
        px += vx * dt; py += vy * dt;
      } else {
        var ta = t - tj; // time since jump
        vz -= 650 * dt;
        if (ta < hold && fl < 0) { vx += ux * 1458 * dt; vy += uy * 1458 * dt; vz += uz * 1458 * dt; }
        if (canD && fl < 0 && ta >= td && ta < 1.4) {
          canD = false;
          if (pl[5] > 50) { vx += ux * 291.67; vy += uy * 291.67; vz += uz * 291.67; td = 99; px += vx * dt; py += vy * dt; pz += vz * dt; t += dt; continue; }
          fl = 0;
          var hl = sqrt(fx * fx + fy * fy) + 1e-6, hx = fx / hl, hy = fy / hl;
          var el = sqrt(ex * ex + ey * ey) + 1e-6, c = (hx * ex + hy * ey) / el, s = (hx * ey - hy * ex) / el;
          var ca = Math.cos(pl[5]), sa = Math.sin(pl[5]), c2 = c * ca - s * sa, s2 = s * ca + c * sa;
          var vf = vx * hx + vy * hy, sc = 1 + 0.9 * min(1, abs(vf) / 2300);
          var iF = c2 * 500, iS = s2 * 500 * sc; if (c2 < 0) iF = c2 * 533 * (1 + 1.5 * min(1, abs(vf) / 2300));
          vx += hx * iF - hy * iS; vy += hy * iF + hx * iS;
          // flip rotation axis (nose goes down for a forward dodge): w along +right for forward
          wx = (rx * c2 - fx * s2) * 5.5; wy = (ry * c2 - fy * s2) * 5.5; wz = (rz * c2 - fz * s2) * 5.5;
        }
        if (fl >= 0) {
          fl += dt;
          if (fl > 0.15 && (vz < 0 || fl < 0.21) && fl < 0.65) vz *= dt > 0.01 ? 0.4225 : 0.65;
        } else if (pl[1] > 0 && bo > 0) { vx += fx * 1058 * dt; vy += fy * 1058 * dt; vz += fz * 1058 * dt; bo -= 33.3 * dt; }
        if (fl < 0) { wx *= 1 - 3 * dt; wy *= 1 - 3 * dt; wz *= 1 - 3 * dt; }
        // rotate frame
        var qx = fx + (wy * fz - wz * fy) * dt, qy = fy + (wz * fx - wx * fz) * dt, qz = fz + (wx * fy - wy * fx) * dt;
        var ox = ux + (wy * uz - wz * uy) * dt, oy = uy + (wz * ux - wx * uz) * dt, oz = uz + (wx * uy - wy * ux) * dt;
        var ql = 1 / sqrt(qx * qx + qy * qy + qz * qz); fx = qx * ql; fy = qy * ql; fz = qz * ql;
        var dd = ox * fx + oy * fy + oz * fz; ox -= dd * fx; oy -= dd * fy; oz -= dd * fz;
        ql = 1 / sqrt(ox * ox + oy * oy + oz * oz); ux = ox * ql; uy = oy * ql; uz = oz * ql;
        rx = uy * fz - uz * fy; ry = uz * fx - ux * fz; rz = ux * fy - uy * fx;
        px += vx * dt; py += vy * dt; pz += vz * dt;
        if (pz < 17 && vz < 0) return -1e3;
      }
      t += dt;
    }
    return -1e3;
  }
  var jumpHeldSim = false;
  var dbgS = '', best = null, bestS = -1e9, bestT = 0, planAge = 99;
  function rnd(a, b) { return a + (b - a) * Math.random(); }
  var used = 0;
  function tryPlan(pl, kAim, hor, tw) {
    if (used > 9500) return;
    var s = rollout(pl, kAim, hor);
    if (hitT < 0) return;
    s -= tw * hitT;
    if (s > bestS) { bestS = s; best = pl; bestT = hitT; if (P.dbg) dbgS = 'P ' + hitT.toFixed(3) + ' ' + hvx.toFixed(0) + ' ' + hvy.toFixed(0) + ' ' + hvz.toFixed(0) + ' ' + s.toFixed(2) + ' ' + pl.map(function (q) { return q.toFixed(2); }).join(','); }
  }
  var OFFS = [0, 30, -30, 60, -60, 90, -90];
  function mutate(p, g) {
    var q = [p[0] + rnd(-40, 40) * g, p[1], p[2], p[3], p[4], p[5], p[6], p[7]];
    if (q[2] < 5) q[2] = max(0, q[2] + rnd(-0.08, 0.08) * g);
    if (q[4] < 5) { q[4] = max(q[3] + 0.034, q[4] + rnd(-0.07, 0.07) * g); if (q[5] < 50) q[5] += rnd(-0.45, 0.45) * g; }
    if (Math.random() < 0.3) q[7] += Math.random() < 0.5 ? 1 : -1;
    return q;
  }
  function mpc(k0, ks, tw) {
    var prev = planAge < 3 ? best : null, i, pl, T, span = ks - k0;
    best = null; bestS = -1e9;
    var hor = min(1.5, ks * DT + 0.35), t0 = tickN + k0, z = BZ[min(total - 1, base + k0)];
    if (me.ground && jumpT < 0) {
      if (prev) {
        if (prev[2] < 5) prev[2] = max(0, prev[2] - DT * planAge);
        tryPlan(prev, 0, hor, tw);
      }
      for (i = 0; i < 7; i++) tryPlan([OFFS[i], 1, 9, 0, 9, 0, 1, t0], 0, hor, tw);
      if (span > 0) for (i = 0; i < 5; i++) tryPlan([OFFS[i], 0, 9, 0, 9, 0, 1, tickN + ks], 0, hor, tw);
      for (i = 0; i < P.nRand; i++) {
        var k = k0 + (Math.random() * (span + 4) | 0), zz = BZ[min(total - 1, base + k)]; T = k * DT;
        var hd = zz > 170 ? 0.2 : rnd(0.03, 0.2), m = Math.random();
        pl = [rnd(-95, 95), Math.random() < 0.7 ? 1 : 0, max(0, rnd(T - 0.6, T - 0.05)), hd, m < 0.2 ? 9 : hd + rnd(0.035, 0.32), m > 0.88 && zz > 250 ? 99 : rnd(-0.6, 0.6), 1, tickN + k];
        if ((i & 3) === 3) { pl[6] = i & 4 ? 0.3 : -1; pl[1] = 0; if (Math.random() < 0.4) pl[2] = 9; }
        tryPlan(pl, 0, hor, tw);
      }
    } else {
      // airborne: when / where to dodge
      var ta = jumpT;
      tryPlan([0, 0, 0, jumpHeld ? 0.2 : 0, 9, 0, 1, t0], 0, hor, tw);
      if (me.flip && !dodged && ta >= 0 && ta < 1.3) {
        if (prev) tryPlan(prev, 0, hor, tw);
        for (i = 0; i < P.nAir; i++) {
          var td = ta + (i < 5 ? i * 0.034 : rnd(0, 0.35));
          tryPlan([0, 0, 0, jumpHeld ? min(0.2, max(0, td - 0.034)) : 0, td, i < 5 ? 0 : rnd(-0.8, 0.8), 1, t0], 0, hor, tw);
        }
        if (ta < 0.6) tryPlan([0, 0, 0, jumpHeld ? min(0.2, ta) : 0, ta + 0.034, 99, 1, t0], 0, hor, tw);
      }
    }
    if (best) for (i = 0; i < P.nRef; i++) tryPlan(mutate(best, i < P.nRef / 2 ? 0.7 : 0.25), 0, hor, tw);
    planAge = 0;
    return best !== null;
  }
  // ---------------------------------------------------------------- controls
  var out = { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
  function clamp(x) { return x > 1 ? 1 : x < -1 ? -1 : x; }
  // orient so that forward -> d, up -> (ux,uy,uz) as far as possible
  function orient(dx, dy, dz, ux, uy, uz) {
    var f = me.f, r = me.r, u = me.u, w = me.w;
    var lf = dx * f[0] + dy * f[1] + dz * f[2], lr = dx * r[0] + dy * r[1] + dz * r[2], lu = dx * u[0] + dy * u[1] + dz * u[2];
    var side = sqrt(lr * lr + lu * lu), ang = atan2(side, lf), ep = 0, ey = 0;
    if (side > 1e-4) { ep = ang * lu / side; ey = ang * lr / side; } else if (lf < 0) ey = 3;
    var wp = -(w[0] * r[0] + w[1] * r[1] + w[2] * r[2]), wy = w[0] * u[0] + w[1] * u[1] + w[2] * u[2], wr = -(w[0] * f[0] + w[1] * f[1] + w[2] * f[2]);
    // roll error: rotate up towards desired up
    var ur = ux * r[0] + uy * r[1] + uz * r[2], uu = ux * u[0] + uy * u[1] + uz * u[2];
    var er = atan2(ur, uu); // desired up is to our right -> roll right (positive)
    if (ang > 1.2) er *= 0.4;
    out.pitch = clamp(ep * 4.5 - wp * 1.15);
    out.yaw = clamp(ey * 4.5 - wy * 1.3);
    out.roll = clamp(er * 3 - wr * 0.42);
  }
  function recover() {
    var v = me.vel, p = me.pos, n = sqrt(v[0] * v[0] + v[1] * v[1]), dx, dy, ux = 0, uy = 0, uz = 1;
    if (n > 200) { dx = v[0] / n; dy = v[1] / n; } else { n = sqrt(me.f[0] * me.f[0] + me.f[1] * me.f[1]) + 1e-6; dx = me.f[0] / n; dy = me.f[1] / n; }
    var dz = 0, h = max(0, p[2] - 17), tl = (v[2] + sqrt(v[2] * v[2] + 1300 * h)) / 650;
    var ex = p[0] + v[0] * tl, ey = p[1] + v[1] * tl;
    if (abs(ex) > 4000 && p[2] > 150 && tl > 0.35) { ux = ex > 0 ? -1 : 1; uz = 0; dx = 0; dy = v[1] >= 0 ? 0.6 : -0.6; dz = -0.8; }
    else if (abs(ey) > 5030 && p[2] > 150 && tl > 0.35 && (abs(ex) > 850)) { uy = ey > 0 ? -1 : 1; uz = 0; dy = 0; dx = v[0] >= 0 ? 0.6 : -0.6; dz = -0.8; }
    orient(dx, dy, dz, ux, uy, uz);
    out.throttle = 1;
    if (p[2] < 45 && me.u[2] < 0.2 && abs(v[2]) < 60 && n < 1200) { out.jump = (tickN & 7) < 2; }
    if (tl < 0.12 && me.u[2] > 0.8) { var df = me.f[0] * dx + me.f[1] * dy; if (df < 0.8) out.handbrake = true; }
  }
  var tickN = 0;
  function drive(tx, ty, vdes, boostOK) {
    var p = me.pos, f = me.f, r = me.r, dx = tx - p[0], dy = ty - p[1], dz = 17 - p[2];
    if (me.u[2] > 0.7) dz = 0;
    var lf = dx * f[0] + dy * f[1] + dz * f[2], lr = dx * r[0] + dy * r[1] + dz * r[2], a = atan2(lr, lf), D = sqrt(dx * dx + dy * dy);
    var sp = me.vel[0] * f[0] + me.vel[1] * f[1] + me.vel[2] * f[2], wz = me.w[0] * me.u[0] + me.w[1] * me.u[1] + me.w[2] * me.u[2];
    var aa = abs(a);
    if (aa > 2.3 && D < 900 && sp < 500 && vdes < 1500) { // back up
      out.throttle = -1; var ab = a > 0 ? a - Math.PI : a + Math.PI; out.steer = clamp(-ab * 3); return aa;
    }
    out.steer = clamp(a * 3.6 - wz * 0.12);
    // tight targets: slow down if the turning circle does not fit
    var rad = 1 / curv(abs(sp));
    if (aa > 0.35 && D < 2 * rad * Math.sin(min(aa, 1.57)) * 1.0) vdes = min(vdes, max(450, D * 1.1));
    if (aa > 1.5 && sp > 500 && me.u[2] > 0.8) out.handbrake = true;
    var e = vdes - sp;
    if (e > 0) { out.throttle = e > 60 ? 1 : max(0.05, e / 60); if (boostOK && e > 120 && aa < 0.45 && sp < 2280) out.boost = me.boost > 0; }
    else out.throttle = e < -250 ? -1 : e < -60 ? 0 : 0.05;
    return aa;
  }
  // speed flip replacement: front dodge while travelling when it is safe
  var fPhase = 0, fT = 0, fdx = 0, fdy = 1;
  function maybeFlip(tx, ty, vdes, D) {
    var f = me.f, dx = tx - me.pos[0], dy = ty - me.pos[1], sp = me.vel[0] * f[0] + me.vel[1] * f[1];
    if (!me.ground || me.u[2] < 0.95 || sp < 900 || sp > 1950 || vdes < sp + 250 || D < P.flipDist + sp * 0.5) return false;
    if ((dx * f[0] + dy * f[1]) / (D + 1) < 0.985 || abs(me.w[2]) > 0.8) return false;
    fPhase = 1; fT = 0; return true;
  }
  // ---------------------------------------------------------------- aerials
  var aer = null; // {k: abs tick of contact, ox,oy,oz}
  var ATx, ATy, ATz;
  // boost need of flying to (ball at slice k) + offset; returns -1 when infeasible
  function aerialNeed(c, k, ox, oy, oz) {
    var i = base + k, T = k * DT, p = c.pos, v = c.vel;
    var x = p[0] + v[0] * T, y = p[1] + v[1] * T, z = p[2] + v[2] * T - 325 * T * T;
    if (c.ground) { z += 291.67 * T + 291.67 * (T - 0.1); }
    else if (jumpHeld && c === me && jumpT < 0.2) z += 1458 * (0.2 - jumpT) * (T - 0.5 * (0.2 - jumpT));
    var ex = BX[i] + ox - x, ey = BY[i] + oy - y, ez = BZ[i] + oz - z;
    var D = sqrt(ex * ex + ey * ey + ez * ez);
    ATx = ex; ATy = ey; ATz = ez;
    if (D < 40) return 0;
    var cf = (ex * c.f[0] + ey * c.f[1] + ez * c.f[2]) / D; if (cf > 1) cf = 1; if (cf < -1) cf = -1;
    var phi = acos(cf), t1 = 0.55 * sqrt(phi) * (phi > 0.3 ? 1 : 0.5) + (c.ground ? 0.05 : 0), Tb = T - t1;
    if (Tb <= 0.05) return -1;
    var req = 2 * D / (Tb * Tb);
    if (req > 1020) return -1;
    return Tb * (1 - sqrt(1 - req / 1060)) * 33.3;
  }
  function findAerial(c, kmax) {
    var i, k;
    for (k = 9; k < kmax && k < H - 1; k += 3) {
      i = base + k;
      if (BZ[i] < P.aerMinZ) continue;
      var dx = BX[i] - c.pos[0], dy = BY[i] - c.pos[1], D = sqrt(dx * dx + dy * dy) + 1;
      var co = (dx * c.f[0] + dy * c.f[1]) / D;
      if (co < 0.9 && D > 250) continue;
      var need = aerialNeed(c, k, -dx / D * 150, -dy / D * 150, -40);
      if (need >= 0 && need < c.boost - 4) return k;
    }
    return -1;
  }
  // choose the contact offset for the best resulting ball
  function aimAerial(k) {
    var i = base + k, T = max(0.05, k * DT), v = me.vel, bx = BX[i], by = BY[i], bz = BZ[i];
    var dx = bx - me.pos[0], dy = by - me.pos[1], n = sqrt(dx * dx + dy * dy) + 1; dx /= n; dy /= n;
    aerialNeed(me, k, -dx * 130, -dy * 130, -40);
    var D = sqrt(ATx * ATx + ATy * ATy + ATz * ATz) + 1, fx = ATx / D, fy = ATy / D, fz = ATz / D;
    if (D < 80) { fx = me.f[0]; fy = me.f[1]; fz = me.f[2]; }
    var gz = me.ground ? 583 : jumpHeld ? 1458 * max(0, 0.2 - jumpT) : 0, q = D > 60 ? min(1060 * T, 1.7 * D / T) : 0;
    var vx = v[0] + fx * q, vy = v[1] + fy * q, vz = v[2] + gz - 650 * T + fz * q, sp = sqrt(vx * vx + vy * vy + vz * vz);
    if (sp > 2300) { vx *= 2300 / sp; vy *= 2300 / sp; vz *= 2300 / sp; }
    // frame with up as vertical as possible: r = z x f
    var rl = sqrt(fx * fx + fy * fy) + 1e-6, rx = -fy / rl, ry = fx / rl, ux = -ry * fz, uy = rx * fz, uz = fx * ry - fy * rx;
    var bs = -1e9, vh = sqrt(vx * vx + vy * vy) + 1e-6, ax = vx / vh, ay = vy / vh;
    if (vh < 300) { ax = dx; ay = dy; }
    aer.ox = -dx * 130; aer.oy = -dy * 130; aer.oz = -40;
    for (var a = -2; a <= 2; a++) for (var e = -1; e <= 2; e++) {
      var ca = Math.cos(a * 0.42), sa = Math.sin(a * 0.42), ce = Math.cos(e * 0.35), se = Math.sin(e * 0.35);
      var hx = (ax * ca - ay * sa) * ce, hy = (ay * ca + ax * sa) * ce, hz = se;
      var s0 = 0.85 * (60.25 * abs(hx * fx + hy * fy + hz * fz) + 43.35 * abs(hx * rx + hy * ry) + 19.35 * abs(hx * ux + hy * uy + hz * uz)) + 88;
      var cx = bx - hx * s0 - 13.9 * fx - 20.8 * ux, cy = by - hy * s0 - 13.9 * fy - 20.8 * uy, cz = bz - hz * s0 - 13.9 * fz - 20.8 * uz;
      if (!contact(cx, cy, cz, fx, fy, fz, rx, ry, 0, ux, uy, uz, vx, vy, vz, 0, 0, 0, bx, by, bz, VX[i], VY[i], VZ[i])) continue;
      var s = ownTouchValue(bx, by, bz, hvx, hvy, hvz, T);
      if (aerialNeed(me, k, cx - bx, cy - by, cz - bz) < 0) s -= 3;
      if (s > bs) { bs = s; aer.ox = cx - bx; aer.oy = cy - by; aer.oz = cz - bz; }
    }
    aer.s = bs;
  }
  function flyAerial() {
    var k = aer.k - tickN; // slices until contact
    if (k < -4 || k > H - 2 || (me.ground && jumpT > 0.3) || (dodged && dodgeT >= 0)) { aer = null; return false; }
    if (k < 1) k = 1;
    if (k > 3 && (tickN % 3 === 0 || !aer.oz)) aimAerial(k);
    var need = aerialNeed(me, k, aer.ox, aer.oy, aer.oz), i = base + k;
    if (need < 0 && k > 5) { aer.bad++; if (aer.bad > 5) { aer = null; return false; } } else aer.bad = 0;
    var ex = ATx, ey = ATy, ez = ATz, D = sqrt(ex * ex + ey * ey + ez * ez) + 1e-6, T = k * DT;
    if (me.ground && jumpT < 0) { out.jump = true; jumpT = 0; jumpHeld = true; dodged = false; }
    else if (jumpT < 0.2 && jumpHeld) out.jump = true; else { jumpHeld = false; }
    if (k <= 8 && me.flip && !dodged && !jumpHeld && jumpT > 0.22 && jumpT < 1.35 && !lastJump) {
      if (mpc(k, k, 1.0) && best[4] < 5 && best[5] < 50 && jumpT >= best[4] - 0.017) { airTouch(true); return true; }
    }
    var tx = ex / D, ty = ey / D, tz = ez / D;
    if (D < 60 || T < 0.12) { // face the ball
      var bx = BX[i] - me.pos[0], by = BY[i] - me.pos[1], bz = BZ[i] - me.pos[2], bl = sqrt(bx * bx + by * by + bz * bz) + 1; tx = bx / bl; ty = by / bl; tz = bz / bl;
    }
    orient(tx, ty, tz, 0, 0, 1);
    if (jumpT < 0.07) { out.yaw = 0; out.roll = 0; out.pitch = max(0, out.pitch); }
    var al = tx * me.f[0] + ty * me.f[1] + tz * me.f[2];
    if (al > 0.82 && D > 45 && 2 * D / (T * T) > 150) out.boost = true;
    out.throttle = 1;
    return true;
  }
  // ---------------------------------------------------------------- execute an mpc plan
  function execPlan(kAim) {
    var pl = best;
    if (me.ground && jumpT < 0) {
      var i = max(base, min(total - 1, base + pl[7] - tickN)), ax = BX[i], ay = BY[i], dx = ax - me.pos[0], dy = ay - me.pos[1], d = sqrt(dx * dx + dy * dy) + 1e-6;
      if (pl[2] <= 0.017) {
        out.jump = true; jumpT = 0; jumpHeld = true; dodged = false; out.throttle = 1; out.boost = pl[1] > 0;
        return;
      }
      ax += -dy / d * pl[0]; ay += dx / d * pl[0];
      var gx = ax - me.pos[0], gy = ay - me.pos[1], lf = gx * me.f[0] + gy * me.f[1], lr = gx * me.r[0] + gy * me.r[1], gl = sqrt(gx * gx + gy * gy) + 1e-6;
      out.steer = gl < 60 ? 0 : lf > 0 ? clamp(3.5 * lr / gl) : (lr > 0 ? 1 : -1);
      out.throttle = pl[6]; out.boost = pl[1] > 0 && me.boost > 0;
    } else airTouch(true);
  }
  function airTouch(have) {
    var pl = best, i = base + 1;
    var bx = BX[i] - me.pos[0], by = BY[i] - me.pos[1], bz = BZ[i] - me.pos[2], n = sqrt(bx * bx + by * by) + 1e-6;
    out.throttle = 1;
    if (have && pl[4] < 5 && me.flip && !dodged) {
      if (jumpT >= pl[4] - 0.017) {
        if (!lastJump) {
          var hl = sqrt(me.f[0] * me.f[0] + me.f[1] * me.f[1]) + 1e-6, hx = me.f[0] / hl, hy = me.f[1] / hl;
          var c = (hx * bx + hy * by) / n, s = (hx * by - hy * bx) / n, ca = Math.cos(pl[5]), sa = Math.sin(pl[5]);
          if (pl[5] > 50) { out.jump = true; dodged = true; jumpHeld = false; dodgeT = -1; return; }
          out.jump = true; out.pitch = -(c * ca - s * sa); out.yaw = s * ca + c * sa; out.roll = 0; dodged = true; dodgeT = 0; jumpHeld = false;
          return;
        }
        jumpHeld = false; out.jump = false;
      } else if (jumpHeld && jumpT < 0.2 && jumpT < pl[4] - 0.05 && jumpT < pl[3]) out.jump = true; else jumpHeld = false;
    } else if (jumpHeld && jumpT < 0.2 && (!have || jumpT < pl[3])) out.jump = true; else jumpHeld = false;
    if (dodged && dodgeT >= 0) return;
    orient(bx / n, by / n, max(-0.2, min(0.45, bz / n * 0.5)), 0, 0, 1);
  }
  // ---------------------------------------------------------------- strategy
  var attId = -1, lastId = -1, lastJump = false, team = [], kOpp = 999, label = "";
  var pads = null;
  function pickPad(tx, ty, wantBig) {
    var bestP = null, bs = 0, x = me.x, y = me.y, D = sqrt((tx - x) * (tx - x) + (ty - y) * (ty - y));
    var need = (100 - me.boost) / 100;
    for (var i = 0; i < pads.length; i++) {
      var q = pads[i], S = Sg; var qx = S * q.pos[0], qy = S * q.pos[1];
      var ax = qx - x, ay = qy - y, d1 = sqrt(ax * ax + ay * ay);
      if (!q.is_active && q.cooldown > d1 / 1500) continue;
      if (d1 > 3500) continue;
      var d2 = sqrt((tx - qx) * (tx - qx) + (ty - qy) * (ty - qy)), det = d1 + d2 - D;
      var co = (ax * me.fx + ay * me.fy) / (d1 + 1); if (co < 0.3) det += (0.3 - co) * 700; if (co < 0.85 && d1 < 350) det += 700;
      var val = q.is_big ? need * 2.2 * P.padW * wantBig : min(need, 0.25) * 2.2 * P.padW;
      // avoid pads near the ball or a teammate heading there
      var s = val - det;
      if (s > bs) { bs = s; bestP = q; }
    }
    return bestP;
  }
  var Sg = 1;
  function goTo(tx, ty, urgent, faceBall) {
    var dx = tx - me.pos[0], dy = ty - me.pos[1], D = sqrt(dx * dx + dy * dy);
    var pad = me.boost < 85 && !urgent ? pickPad(tx, ty, 1) : null, vd;
    if (pad) {
      tx = Sg * pad.pos[0]; ty = Sg * pad.pos[1]; dx = tx - me.pos[0]; dy = ty - me.pos[1]; D = sqrt(dx * dx + dy * dy);
      vd = max(1000, min(1750, D * 1.6 + 500));
      if (maybeFlip(tx, ty, 2300, D)) return;
      drive(tx, ty, vd, false); return;
    }
    vd = urgent ? 2300 : min(2000, D * 1.25);
    if (D < 380 && !urgent) {
      // hold position, turn towards the ball, keep rolling a little
      var bx = BX[base] - me.pos[0], by = BY[base] - me.pos[1], a = atan2(bx * me.r[0] + by * me.r[1], bx * me.f[0] + by * me.f[1]);
      drive(me.pos[0] + bx, me.pos[1] + by, abs(a) > 0.5 ? 500 : 260, false); return;
    }
    if (D > 1200 && maybeFlip(tx, ty, vd + 400, D)) return;
    drive(tx, ty, vd, urgent || (me.boost > 45 && D > 2200));
  }
  function chooseSlice(k0) {
    // earliest is best unless a later slice gives a much better angle
    var bestK = k0, bs = 1e9, span = kOpp < k0 + 20 ? 9 : P.sliceSpan;
    for (var k = k0; k < H - 1 && k <= k0 + span; k += 3) {
      if (k > k0 && !canReach(me, k, 0)) continue;
      var i = base + k, dx = BX[i] - me.x, dy = BY[i] - me.y, d = sqrt(dx * dx + dy * dy) + 1e-6;
      var gx = -BX[i] * 0.9, gy = 5200 - BY[i], g = sqrt(gx * gx + gy * gy) + 1e-6;
      var co = (dx * gx + dy * gy) / (d * g);
      var s = k * DT + P.alignW * (1 - co) + (BZ[i] > 140 ? 0.12 : 0);
      if (s < bs) { bs = s; bestK = k; }
    }
    return bestK;
  }
  function attack() {
    var k0 = me.k0, i, p = me.pos;
    // aerial option
    if (P.aerial && me.ground && me.u[2] > 0.9 && jumpT < 0 && me.boost > 15) {
      var ka = findAerial(me, min(P.aerT, k0 === 999 ? P.aerT : k0 - P.aerLead));
      if (ka > 0 && BY[base + ka] > me.pos[1] - 300) {
        aer = { k: tickN + ka, bad: 0 }; label = "aerial"; flyAerial(); return;
      }
    }
    if (k0 === 999) { // unreachable: get under it
      i = base + min(H - 1, 45); goTo(BX[i], BY[i] - 500, true, true); return;
    }
    var ks = chooseSlice(k0);
    i = base + ks;
    var T = ks * DT, dx = BX[i] - p[0], dy = BY[i] - p[1], D = sqrt(dx * dx + dy * dy) + 1e-6;
    if (min(ks, k0) * DT < P.mpcT && me.u[2] > 0.9) {
      var tw = P.timeW + (kOpp < k0 + 12 ? P.contestW : 0);
      if (mpc(k0, ks, tw)) { label = "mpc"; execPlan(k0); return; }
    }
    // approach
    var gx = -BX[i] * 0.9, gy = 5200 - BY[i], g = sqrt(gx * gx + gy * gy) + 1e-6; gx /= g; gy /= g;
    var co = (dx * gx + dy * gy) / D, mis = max(0, 1 - co), off = min(D * P.standoff * min(1, mis * 1.5), 700);
    var tx = BX[i] - gx * (off + 60), ty = BY[i] - gy * (off + 60);
    tx = max(-3950, min(3950, tx)); ty = max(-5000, min(5000, ty));
    var Dt = sqrt((tx - p[0]) * (tx - p[0]) + (ty - p[1]) * (ty - p[1]));
    var vd = ks > k0 + 3 ? max(500, Dt / max(0.1, T) * 1.08) : 2300;
    label = "approach";
    var hi = false;
    if (me.boost > 25) for (var h = 15; h < 60 && h < H; h += 9) if (BZ[base + h] > 350) hi = true;
    if (T > 1.5 && !hi && maybeFlip(tx, ty, vd, Dt)) return;
    drive(tx, ty, vd, true);
  }
  function support() {
    var ka = 999, i; for (i = 0; i < team.length; i++) if (team[i].id === attId) ka = team[i].k0;
    var j = base + min(H - 1, min(ka, 24)), bx = BX[j], by = BY[j], tx, ty;
    if (by > -1200) { tx = bx * P.supX; ty = min(P.supMax, by - P.supBack); }
    else { ty = max(-4850, by - P.defBack); tx = bx * 0.5; if (ty < -4300) tx = max(-750, min(750, bx * 0.4)); }
    label = "support"; goTo(tx, ty, kOpp < 25 && me.y > by && by < 0, true);
  }
  function last() {
    var j = base + min(H - 1, 15), bx = BX[j], by = BY[j];
    var ty = -5120 + (by + 5120) * P.lastF, tx = bx * P.lastX;
    if (by < -1800) { ty = -4850; tx = max(-500, min(500, bx * 0.15)); }
    ty = max(-4850, min(P.lastMax, ty));
    label = "last"; goTo(tx, ty, me.y > by + 200 && by < 1000, true);
  }
  function kickoffRole(ids) {
    // closest car goes, ties broken by x
    var b = null, bd = 1e18;
    for (var i = 0; i < team.length; i++) { var c = team[i], d = c.pos[0] * c.pos[0] + c.pos[1] * c.pos[1] + (c.pos[0] > 0 ? 1000 : 0); if (!c.demo && d < bd) { bd = d; b = c; } }
    return b;
  }
  function kickoff() {
    var D = sqrt(me.pos[0] * me.pos[0] + me.pos[1] * me.pos[1]), sp = sqrt(me.vel[0] * me.vel[0] + me.vel[1] * me.vel[1]);
    label = "kickoff";
    if (D < 900 && me.ground && me.k0 < 30) { if (mpc(me.k0, me.k0, 2)) { execPlan(me.k0); return; } }
    if (D > P.kfD && sp > P.kfSp && me.ground && fPhase === 0 && (me.f[0] * -me.pos[0] + me.f[1] * -me.pos[1]) / D > 0.99) { fPhase = 1; fT = 0; }
    drive(0, 0, 2300, true);
  }
  function step(obs) {
    var S = obs.my_team === "blue" ? 1 : -1, i, c, ob = obs.ball;
    Sg = S; tickN = obs.tick; pads = obs.pads;
    out.throttle = 0; out.steer = 0; out.pitch = 0; out.yaw = 0; out.roll = 0; out.jump = false; out.boost = false; out.handbrake = false;
    label = ""; used = 0; dbgS = "";
    var b = { pos: [S * ob.pos[0], S * ob.pos[1], ob.pos[2]], vel: [S * ob.vel[0], S * ob.vel[1], ob.vel[2]], ang_vel: [S * ob.ang_vel[0], S * ob.ang_vel[1], ob.ang_vel[2]] };
    updatePrediction(b, obs.tick);
    team.length = 0; opps.length = 0; mates.length = 0; me = null;
    for (i = 0; i < obs.cars.length; i++) {
      c = loadCar(obs.cars[i], S, obs.my_team); prep(c);
      if (c.mine) { team.push(c); if (c.id === obs.my_car_id) me = c; else mates.push(c); } else opps.push(c);
    }
    if (me.demo) { jumpT = -1; dodged = false; aer = null; fPhase = 0; }
    // jump bookkeeping
    if (jumpT >= 0) jumpT += DT;
    if (dodgeT >= 0) dodgeT += DT;
    if (me.ground && jumpT > 0.12) { jumpT = -1; dodged = false; dodgeT = -1; jumpHeld = false; aer = null; if (fPhase > 1) fPhase = 0; }
    planAge++;
    kOpp = 999;
    for (i = 0; i < opps.length; i++) { c = opps[i]; c.k0 = intercept(c); if (c.k0 < kOpp) kOpp = c.k0; }
    var att = null, bs = 1e9, s;
    for (i = 0; i < team.length; i++) {
      c = team[i]; c.k0 = intercept(c);
      s = c.k0 === 999 ? 8 + sqrt((c.x - BX[base]) * (c.x - BX[base]) + (c.y - BY[base]) * (c.y - BY[base])) / 2000 : c.k0 * DT;
      if (c.k0 !== 999 && c.y > BY[base + c.k0] + 100) s += P.wrongSide;
      if (c.id === attId) s -= P.attHyst;
      if (c.demo) s += 20;
      c.s = s; if (s < bs) { bs = s; att = c; }
    }
    var ko = BX[base] === 0 && BY[base] === 0 && VX[base] === 0 && VY[base] === 0;
    if (ko) att = kickoffRole();
    attId = att.id;
    // last man: lowest y among the others
    var l = null, ls = 1e9;
    for (i = 0; i < team.length; i++) { c = team[i]; if (c.id === attId) continue; s = c.y + (c.demo ? 9000 : 0) - (c.id === lastId ? 500 : 0); if (s < ls) { ls = s; l = c; } }
    lastId = l ? l.id : -1;
    // ---- act
    if (me.demo) { /* nothing */ }
    else if (fPhase > 0) flipRun();
    else if (aer && flyAerial()) { label = "aerial"; }
    else if (!me.ground && jumpT >= 0 && !dodged && jumpT < 1.0) { // in a jump for a touch
      var got = mpc(min(H - 2, 20), min(H - 2, 20), 1.0); airTouch(got); if (!got && jumpT > 0.45) { out.jump = false; recover(); } label = "air";
    }
    else if (!me.ground) { recover(); if (dodged && dodgeT < 0.6) { /* let the flip finish */ out.pitch = out.pitch * 0.5; } label = "recover"; }
    else if (me.id === attId) { if (ko) kickoff(); else attack(); }
    else if (me.id === lastId) last();
    else support();
    if (fPhase === 1 && fT === 0) flipRun();
    lastJump = out.jump;
    if (!(out.steer >= -1 && out.steer <= 1)) out.steer = 0;
    if (!(out.throttle >= -1 && out.throttle <= 1)) out.throttle = 1;
    if (!(out.pitch >= -1 && out.pitch <= 1)) out.pitch = 0;
    if (!(out.yaw >= -1 && out.yaw <= 1)) out.yaw = 0;
    if (!(out.roll >= -1 && out.roll <= 1)) out.roll = 0;
    out.jump = !!out.jump; out.boost = !!out.boost; out.handbrake = !!out.handbrake;
    if (S < 0) { /* rotation by 180 deg about z leaves the controls unchanged */ }
    return { controls: out, intent: { role: me.id === attId ? "attack" : me.id === lastId ? "defend" : "support", label: P.dbg ? label + ' ' + dbgS : label } };
  }
  function flipRun() {
    out.throttle = 1;
    if (fPhase === 1) {
      if (fT < 0.06) { out.jump = true; jumpT = 0; dodged = false; out.boost = me.boost > 0 && attId === me.id; }
      else if (fT < 0.095) { out.jump = false; }
      else { out.jump = true; out.pitch = -1; fPhase = 2; dodged = true; dodgeT = 0; }
      if (fT > 0.05 && me.ground && fT > 0.15) fPhase = 0;
    } else {
      if (fT > 0.75 || dodgeT > 0.62) { recover(); }
      if (fT > 1.6 || (me.ground && fT > 0.3)) fPhase = 0;
    }
    fT += DT; label = "flip";
  }
  return {
    _t: { predict: predict, BX: BX, BY: BY, BZ: BZ, VX: VX, VY: VY, VZ: VZ },
    bot: {
      reset: function (meta) {
        base = 0; total = 0; lastTick = -99; attId = -1; lastId = -1; jumpT = -1; jumpHeld = false; dodged = false; dodgeT = -1; aer = null; fPhase = 0; best = null; planAge = 99; lastJump = false; pool = {};
      },
      step: P.dbg ? step : function (obs) {
        try { return step(obs); } catch (e) {
          aer = null; best = null; planAge = 99; fPhase = 0;
          return { controls: { throttle: 1, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false }, intent: { role: "support", label: "fallback" } };
        }
      }
    }
  };
})();
