// Sky volley: shooting MPC over guided aerial approaches with an exact ball/car contact model.
var P = {
  nR: 60, nBurst: 120, nIdle: 0,
  rdX: 1.0, rdY: -700, rdZ: 950, kp: 2.2, kd: 2.6,
  netM: 18, outM: 40, setV: 0.5, setT: 2.3, setK: 0.5, reactT: 0.22, zlow: 380, rho0: 0.55, rho1: 1.25, base: 0.35,
  recK: 1, style: 0, dvx: 0, dvy: 600, dz: 1500, rdXV: 0.45, rdYB: 0.1, rdZB: 0.3, attS: 0.75, tie: 0.03, pSet: 0.6, pPre: 0.1, NE: 8, opp3: 0, rdMax: -350, maxOps: 330000, mf: 0.25
};
var K = 0.030459, G = 650;
var BX = new Float64Array(420), BY = new Float64Array(420), BZ = new Float64Array(420);
var ops = 0;
var S = {}; // start state scalars
var O = {}; // rollout output
var A = {}; // app-level per step context
function rnd() { return Math.random(); }
function gauss() { return (Math.random() + Math.random() + Math.random() + Math.random() - 2) * 1.73; }

function loadCar(c, bt) {
  S.px = c.pos[0]; S.py = c.pos[1]; S.pz = c.pos[2]; S.vx = c.vel[0]; S.vy = c.vel[1]; S.vz = c.vel[2];
  S.wx = c.ang_vel[0]; S.wy = c.ang_vel[1]; S.wz = c.ang_vel[2];
  S.fx = c.forward[0]; S.fy = c.forward[1]; S.fz = c.forward[2];
  S.ux = c.up[0]; S.uy = c.up[1]; S.uz = c.up[2]; S.bt = bt;
}
function ballTable(b, n) {
  var x = b.pos[0], y = b.pos[1], z = b.pos[2], vx = b.vel[0], vy = b.vel[1], vz = b.vel[2], d = 0.99974621, g = G / 120, h = 1 / 120;
  for (var i = 0; i <= n; i++) {
    BX[i] = x; BY[i] = y; BZ[i] = z;
    vx *= d; vy *= d; vz = vz * d - g; x += vx * h; y += vy * h; z += vz * h;
  }
}

// Plan: T, target offset o (car pos rel. to ball centre at T), final velocity vf (or law=0 for constant accel),
// tau/final aim direction a, fb boost in the final phase
// Runs the plan, writes O.{hit,t,b*,c*,ctl}. Returns score.
function roll(pl, first) {
  var px = S.px, py = S.py, pz = S.pz, vx = S.vx, vy = S.vy, vz = S.vz, wx = S.wx, wy = S.wy, wz = S.wz;
  var fx = S.fx, fy = S.fy, fz = S.fz, ux = S.ux, uy = S.uy, uz = S.uz, bt = S.bt;
  var rx = uy * fz - uz * fy, ry = uz * fx - ux * fz, rz = ux * fy - uy * fx;
  var T = pl.T, kT = Math.round(T * 120); if (kT < 0) kT = 0; if (kT > 400) kT = 400;
  var tx = BX[kT] + pl.ox, ty = BY[kT] + pl.oy, tz = BZ[kT] + pl.oz;
  var kEnd = kT + 14, k = 0, mind = 1e9, law = pl.law, wx0, dx, dy, dz, nx = 0, ny = 0, nz = 1, l, tg, i;
  var tau = pl.tau, k1 = pl.t1 * 120;
  var cp = 0, cy = 0, bo = false, c, s, th, wp, wyw, wr, q, m, near, h, ax, ay, az, acc, bb, j;
  O.hit = false;
  for (; k <= kEnd; k += 4) {
    tg = (kT - k) / 120;
    dx = BX[k] - px; dy = BY[k] - py; dz = BZ[k] - pz;
    q = dx * dx + dy * dy + dz * dz;
    if (q < mind) mind = q;
    // --- guidance
    if (k < k1) { nx = pl.dx; ny = pl.dy; nz = pl.dz; bo = pl.b1; }
    else if (tg > tau && tg > 0.05) {
      if (law) {
        q = 6 / (tg * tg); s = 1 / tg;
        nx = (tx - px) * q - (4 * vx + 2 * pl.vx) * s; ny = (ty - py) * q - (4 * vy + 2 * pl.vy) * s; nz = (tz - pz) * q - (4 * vz + 2 * pl.vz) * s + G;
      } else {
        q = 2 / (tg * tg);
        nx = (tx - px - vx * tg) * q; ny = (ty - py - vy * tg) * q; nz = (tz - pz - vz * tg) * q + G;
      }
      bo = fx * nx + fy * ny + fz * nz > 540;
      l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6); nx *= l; ny *= l; nz *= l;
    } else if (tau > 0.05) { nx = pl.ax; ny = pl.ay; nz = pl.az; bo = pl.fb; }
    // --- pointing
    c = fx * nx + fy * ny + fz * nz; s = ux * nx + uy * ny + uz * nz; q = rx * nx + ry * ny + rz * nz;
    l = Math.sqrt(s * s + q * q); th = Math.atan2(l, c); l = l > 1e-4 ? th / l : 0;
    s *= l; q *= l; // pitch error, yaw error (rad)
    wp = -(rx * wx + ry * wy + rz * wz); wyw = ux * wx + uy * wy + uz * wz; wr = -(fx * wx + fy * wy + fz * wz);
    m = s < 0 ? -s : s; m = m > 0.2 ? Math.sqrt(20 / m) : 10; cp = (s * m - wp) * 2.4; cp = cp > 1 ? 1 : cp < -1 ? -1 : cp;
    m = q < 0 ? -q : q; m = m > 0.2 ? Math.sqrt(14.5 / m) : 8.5; cy = (q * m - wyw) * 3.3; cy = cy > 1 ? 1 : cy < -1 ? -1 : cy;
    if (k === 0) { O.p = cp; O.y = cy; O.b = bo; if (first) return 0; }
    // --- distance to go decides the step size
    ax = dx * dx + dy * dy + dz * dz;
    ops += 38; near = ax < 122500; // 350 uu
    if (!near && ax < 490000) { // maybe a fast closing
      q = Math.sqrt(ax); ay = ((BX[k + 1] - BX[k]) * 120 - vx) * dx + ((BY[k + 1] - BY[k]) * 120 - vy) * dy + ((BZ[k + 1] - BZ[k]) * 120 - vz) * dz;
      if (q + ay / q / 30 < 230) near = true;
    }
    if (!near) {
      if (bt > 0) { if (bo || bt < 0.0999) bt += 1 / 30; else bt = 0; } else if (bo) bt = 1 / 30;
      acc = bt > 0 ? 1125 : 66.7;
      // angular update, closed form over 1/30
      m = cp < 0 ? -cp : cp; ax = 2.876 * (1 - m); wp += (12.4636 * cp - ax * wp) * (0.033333 - 0.000555 * ax);
      m = cy < 0 ? -cy : cy; ax = 1.9175 * (1 - m); wyw += (9.108 * cy - ax * wyw) * (0.033333 - 0.000555 * ax);
      wr *= 0.852;
      ax = -rx * wp + ux * wyw - fx * wr; ay = -ry * wp + uy * wyw - fy * wr; az = -rz * wp + uz * wyw - fz * wr;
      l = ax * ax + ay * ay + az * az; if (l > 30.25) { l = Math.sqrt(30.25 / l); ax *= l; ay *= l; az *= l; }
      // mean rate over the step (semi implicit: 0.375 old + 0.625 new)
      dx = (wx * 0.375 + ax * 0.625) / 30; dy = (wy * 0.375 + ay * 0.625) / 30; dz = (wz * 0.375 + az * 0.625) / 30; wx = ax; wy = ay; wz = az;
      l = 1 - (dx * dx + dy * dy + dz * dz) * 0.5; // ~cos; 2nd order rotation
      ax = dy * fz - dz * fy; ay = dz * fx - dx * fz; az = dx * fy - dy * fx; q = (dx * fx + dy * fy + dz * fz) * 0.5;
      nx = fx * l + ax + dx * q; ny = fy * l + ay + dy * q; m = fz * l + az + dz * q;
      s = 1 / Math.sqrt(nx * nx + ny * ny + m * m); nx *= s; ny *= s; m *= s;
      ax = fx + nx; ay = fy + ny; az = fz + m; fx = nx; fy = ny; fz = m;
      nx = dy * uz - dz * uy; ny = dz * ux - dx * uz; m = dx * uy - dy * ux; q = (dx * ux + dy * uy + dz * uz) * 0.5;
      ux = ux * l + nx + dx * q; uy = uy * l + ny + dy * q; uz = uz * l + m + dz * q;
      q = ux * fx + uy * fy + uz * fz; ux -= q * fx; uy -= q * fy; uz -= q * fz; s = 1 / Math.sqrt(ux * ux + uy * uy + uz * uz); ux *= s; uy *= s; uz *= s;
      rx = uy * fz - uz * fy; ry = uz * fx - ux * fz; rz = ux * fy - uy * fx;
      acc *= 0.5 / 30; ax *= acc; ay *= acc; az = az * acc - G / 30;
      // semi implicit over 4 ticks: pos gets v*dt + a*dt^2*0.625
      px += (vx + ax * 0.625) / 30; py += (vy + ay * 0.625) / 30; pz += (vz + az * 0.625) / 30;
      vx += ax; vy += ay; vz += az;
      l = vx * vx + vy * vy + vz * vz; if (l > 5290000) { l = 2300 / Math.sqrt(l); vx *= l; vy *= l; vz *= l; }
    } else {
      ops += 62;
      for (i = 0; i < 4; i++) {
        // contact?
        j = k + i;
        dx = BX[j] - px; dy = BY[j] - py; dz = BZ[j] - pz;
        // box coordinates
        ax = dx * fx + dy * fy + dz * fz - 13.8757; ay = dx * rx + dy * ry + dz * rz; az = dx * ux + dy * uy + dz * uz - 20.755;
        s = ax > 60.25 ? 60.25 : ax < -60.25 ? -60.25 : ax; q = ay > 43.35 ? 43.35 : ay < -43.35 ? -43.35 : ay; m = az > 19.33 ? 19.33 : az < -19.33 ? -19.33 : az;
        l = (ax - s) * (ax - s) + (ay - q) * (ay - q) + (az - m) * (az - m);
        if (l < 8510) { // 92.25^2
          O.k = j; O.bt = bt; ops += 420;
          return contactPhase(px, py, pz, vx, vy, vz, wx, wy, wz, fx, fy, fz, ux, uy, uz, bt, cp, cy, bo, j, i);
        }
        if (bt > 0) { if (bo || bt < 0.0999) bt += 1 / 120; else bt = 0; } else if (bo) bt = 1 / 120;
        acc = (bt > 0 ? 1125 : 66.7) / 120;
        m = cp < 0 ? -cp : cp; s = wp + (12.4636 * cp - 2.876 * (1 - m) * wp) / 120;
        m = cy < 0 ? -cy : cy; q = wyw + (9.108 * cy - 1.9175 * (1 - m) * wyw) / 120;
        m = wr * 0.96005;
        wx = -rx * s + ux * q - fx * m; wy = -ry * s + uy * q - fy * m; wz = -rz * s + uz * q - fz * m;
        vx += fx * acc; vy += fy * acc; vz += fz * acc - G / 120;
        px += vx / 120; py += vy / 120; pz += vz / 120;
        l = wx * wx + wy * wy + wz * wz; if (l > 30.25) { l = Math.sqrt(30.25 / l); wx *= l; wy *= l; wz *= l; }
        dx = wx / 120; dy = wy / 120; dz = wz / 120; // small: 2nd order is plenty
        l = 1 - (dx * dx + dy * dy + dz * dz) * 0.5;
        s = (dx * fx + dy * fy + dz * fz) * 0.5; ax = fx * l + dy * fz - dz * fy + dx * s; ay = fy * l + dz * fx - dx * fz + dy * s; az = fz * l + dx * fy - dy * fx + dz * s;
        s = (dx * ux + dy * uy + dz * uz) * 0.5; m = ux * l + dy * uz - dz * uy + dx * s; q = uy * l + dz * ux - dx * uz + dy * s; uz = uz * l + dx * uy - dy * ux + dz * s; ux = m; uy = q;
        fx = ax; fy = ay; fz = az;
        rx = uy * fz - uz * fy; ry = uz * fx - ux * fz; rz = ux * fy - uy * fx;
        wp = -(rx * wx + ry * wy + rz * wz); wyw = ux * wx + uy * wy + uz * wz; wr = -(fx * wx + fy * wy + fz * wz);
      }
      l = vx * vx + vy * vy + vz * vz; if (l > 5290000) { l = 2300 / Math.sqrt(l); vx *= l; vy *= l; vz *= l; }
    }
    if (py > 285 || py < -3185 || px > 2185 || px < -2185 || pz < 165 || pz > 1885) return -3 - Math.sqrt(mind) * 0.001 + k * 0.001;
  }
  return -2 - Math.sqrt(mind) * 0.001;
}

// From the first contact on: tick-exact until ball and car have parted, then judge
function contactPhase(px, py, pz, vx, vy, vz, wx, wy, wz, fx, fy, fz, ux, uy, uz, bt, cp, cy, bo, k, sub) {
  var bx = BX[k], by = BY[k], bz = BZ[k];
  var bvx = (BX[k + 1] - bx) * 120, bvy = (BY[k + 1] - by) * 120, bvz = (BZ[k + 1] - bz) * 120; // velocity after this tick's forces
  var bpvx = bvx, bpvy = bvy, bpvz = bvz + G / 120, bwx = S.bwx, bwy = S.bwy, bwz = S.bwz;
  var rx, ry, rz, dx, dy, dz, ax, ay, az, s, q, m, l, n = 0, gap = 0, acc, lastE = -9, ex, ey, ez;
  var nx, ny, nz, cx, cyy, cz, nvx, nvy, nvz, wp, wyw, wr, nwx, nwy, nwz, vrx, vry, vrz, vn, tx, ty, tz, tl;
  var a1, a2, a3, b1, b2, b3, Ann, Att, Ant, jn, jt, e, dist, gx;
  for (; n < 10 && gap < 2; n++) {
    rx = uy * fz - uz * fy; ry = uz * fx - ux * fz; rz = ux * fy - uy * fx;
    // forces
    if (bt > 0) { if (bo || bt < 0.0999) bt += 1 / 120; else bt = 0; } else if (bo) bt = 1 / 120;
    acc = (bt > 0 ? 1125 : 66.7) / 120;
    wp = -(rx * wx + ry * wy + rz * wz); wyw = ux * wx + uy * wy + uz * wz; wr = -(fx * wx + fy * wy + fz * wz);
    m = cp < 0 ? -cp : cp; s = wp + (12.4636 * cp - 2.876 * (1 - m) * wp) / 120;
    m = cy < 0 ? -cy : cy; q = wyw + (9.108 * cy - 1.9175 * (1 - m) * wyw) / 120;
    m = wr * 0.96005;
    nwx = -rx * s + ux * q - fx * m; nwy = -ry * s + uy * q - fy * m; nwz = -rz * s + uz * q - fz * m;
    nvx = vx + fx * acc; nvy = vy + fy * acc; nvz = vz + fz * acc - G / 120;
    // contact
    dx = bx - px; dy = by - py; dz = bz - pz;
    ax = dx * fx + dy * fy + dz * fz - 13.8757; ay = dx * rx + dy * ry + dz * rz; az = dx * ux + dy * uy + dz * uz - 20.755;
    s = ax > 60.25 ? 60.25 : ax < -60.25 ? -60.25 : ax; q = ay > 43.35 ? 43.35 : ay < -43.35 ? -43.35 : ay; m = az > 19.33 ? 19.33 : az < -19.33 ? -19.33 : az;
    ax -= s; ay -= q; az -= m; l = Math.sqrt(ax * ax + ay * ay + az * az) + 1e-9; dist = l - 91.25;
    if (dist < 1) {
      gap = 0; ax /= l; ay /= l; az /= l;
      nx = fx * ax + rx * ay + ux * az; ny = fy * ax + ry * ay + uy * az; nz = fz * ax + rz * ay + uz * az;
      cx = dx - nx * l; cyy = dy - ny * l; cz = dz - nz * l; // contact point rel. car
      // relative velocity at the contact (ball - car), rb = -n R
      vrx = nvx + nwy * cz - nwz * cyy; vry = nvy + nwz * cx - nwx * cz; vrz = nvz + nwx * cyy - nwy * cx;
      vrx = bvx - (bwy * nz - bwz * ny) * 91.25 - vrx; vry = bvy - (bwz * nx - bwx * nz) * 91.25 - vry; vrz = bvz - (bwx * ny - bwy * nx) * 91.25 - vrz;
      vn = vrx * nx + vry * ny + vrz * nz; tx = vrx - vn * nx; ty = vry - vn * ny; tz = vrz - vn * nz; tl = Math.sqrt(tx * tx + ty * ty + tz * tz) + 1e-6;
      tx /= tl; ty /= tl; tz /= tl;
      // rc x n and rc x t in the car frame
      a1 = cyy * nz - cz * ny; a2 = cz * nx - cx * nz; a3 = cx * ny - cyy * nx;
      b1 = cyy * tz - cz * ty; b2 = cz * tx - cx * tz; b3 = cx * ty - cyy * tx;
      ax = a1 * fx + a2 * fy + a3 * fz; ay = a1 * rx + a2 * ry + a3 * rz; az = a1 * ux + a2 * uy + a3 * uz;
      s = b1 * fx + b2 * fy + b3 * fz; q = b1 * rx + b2 * ry + b3 * rz; m = b1 * ux + b2 * uy + b3 * uz;
      Ann = 0.0388889 + ax * ax * 7.39735e-6 + ay * ay * 4.16233e-6 + az * az * 3.02510e-6;
      Att = 0.0388889 + 0.0833333 + s * s * 7.39735e-6 + q * q * 4.16233e-6 + m * m * 3.02510e-6;
      Ant = ax * s * 7.39735e-6 + ay * q * 4.16233e-6 + az * m * 3.02510e-6;
      jn = 0; jt = 0; e = dist > 0 ? -dist * 120 : 0;
      vn = e - vn;
      for (gx = 0; gx < 4; gx++) {
        jn = (vn - Ant * jt) / Ann; if (jn < 0) jn = 0;
        jt = (-tl - Ant * jn) / Att; if (jt < -2 * jn) jt = -2 * jn; else if (jt > 2 * jn) jt = 2 * jn;
      }
      ex = nx * jn + tx * jt; ey = ny * jn + ty * jt; ez = nz * jn + tz * jt;
      // car
      nvx -= ex / 180; nvy -= ey / 180; nvz -= ez / 180;
      ax = (ax * jn + s * jt) * 7.39735e-6; ay = (ay * jn + q * jt) * 4.16233e-6; az = (az * jn + m * jt) * 3.02510e-6;
      nwx -= fx * ax + rx * ay + ux * az; nwy -= fy * ax + ry * ay + uy * az; nwz -= fz * ax + rz * ay + uz * az;
      // extra impulse uses the velocities before the tick
      vrx = bpvx - vx; vry = bpvy - vy; vrz = bpvz - vz;
      bvx += ex / 30; bvy += ey / 30; bvz += ez / 30;
      s = -91.25 / 99918.75 * jt; // I_ball = 0.4*30*R^2
      bwx += (ny * tz - nz * ty) * s; bwy += (nz * tx - nx * tz) * s; bwz += (nx * ty - ny * tx) * s;
      if (n > lastE + 1) {
        lastE = n;
        s = Math.sqrt(vrx * vrx + vry * vry + vrz * vrz); if (s > 4600) s = 4600;
        dz *= 0.35; l = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz); dx *= l; dy *= l; dz *= l;
        q = (dx * fx + dy * fy + dz * fz) * 0.35; dx -= q * fx; dy -= q * fy; dz -= q * fz;
        l = s * (s < 500 ? 0.65 : s < 2300 ? 0.65 - (s - 500) * 5.5556e-5 : 0.55 - (s - 2300) * 1.08696e-4) / Math.sqrt(dx * dx + dy * dy + dz * dz);
        bvx += dx * l; bvy += dy * l; bvz += dz * l;
      }
    } else gap++;
    // integrate
    vx = nvx; vy = nvy; vz = nvz; px += vx / 120; py += vy / 120; pz += vz / 120;
    l = nwx * nwx + nwy * nwy + nwz * nwz; if (l > 30.25) { l = Math.sqrt(30.25 / l); nwx *= l; nwy *= l; nwz *= l; }
    wx = nwx; wy = nwy; wz = nwz;
    dx = wx / 120; dy = wy / 120; dz = wz / 120;
    ax = fx + dy * fz - dz * fy; ay = fy + dz * fx - dx * fz; az = fz + dx * fy - dy * fx; l = 1 / Math.sqrt(ax * ax + ay * ay + az * az); 
    m = ux + dy * uz - dz * uy; q = uy + dz * ux - dx * uz; uz = uz + dx * uy - dy * ux; ux = m; uy = q; fx = ax * l; fy = ay * l; fz = az * l;
    bx += bvx / 120; by += bvy / 120; bz += bvz / 120;
    bpvx = bvx; bpvy = bvy; bpvz = bvz;
    bvx *= 0.999746; bvy *= 0.999746; bvz = bvz * 0.999746 - G / 120;
  }
  O.hit = true; O.t = k / 120; k += n;
  O.bx = bx; O.by = by; O.bz = bz; O.bvx = bpvx; O.bvy = bpvy; O.bvz = bpvz;
  O.px = px; O.py = py; O.pz = pz; O.vx = vx; O.vy = vy; O.vz = vz; O.fx = fx; O.fy = fy; O.fz = fz;
  return judge(bx, by, bz, bpvx, bpvy, bpvz, k / 120, px, py, pz, vx, vy, vz, fx, fy, fz);
}
var F = new Float64Array(42), NET = null;
function rivRho(bx, by, bz, vx, vy, vz, t0, tn, tl) {
  var qx = A.rx + A.rvx * 0.3, qy = A.ry + A.rvy * 0.3, qz = A.rz + A.rvz * 0.3, te, best = 9, ts = tn - 250 / (vy + 1), t, z, i, q; if (ts < 0.05) ts = 0.05;
  var dt = (tl - ts) / 7, ex, ey, ez;
  for (i = 0; i < 8; i++) {
    t = ts + dt * i; z = bz + vz * t - 325 * t * t; if (z < P.zlow && i > 0) break;
    te = t + (t0 < 0.15 ? t0 : 0.15) - P.reactT; if (te < 0.03) te = 0.03;
    ex = bx + vx * t - qx; ey = by + vy * t - qy; ez = z - qz; q = Math.sqrt(ex * ex + ey * ey + ez * ez); q = q < 150 ? 0 : (1 - 150 / q) * 2 / (te * te);
    ex *= q; ey *= q; ez = ez * q + G; q = Math.sqrt(ex * ex + ey * ey + ez * ez) / 1125; if (q < best) best = q;
  }
  return best;
}
// fills F, all from the toucher's point of view, right after the touch
function feats(bx, by, bz, vx, vy, vz, t0, px, py, pz, cvx, cvy, cvz, fx, fy, fz, rho) {
  var f = F, q, tl, tn, t = t0 < 0.4 ? t0 : 0.4;
  f[0] = bx / 2000; f[1] = by / 2000; f[2] = bz / 1000 - 1; f[3] = vx / 1500; f[4] = vy / 1500; f[5] = vz / 1000;
  f[6] = px / 2000; f[7] = py / 2000; f[8] = pz / 1000 - 1; f[9] = cvx / 1500; f[10] = cvy / 1500; f[11] = cvz / 1000; f[12] = fx; f[13] = fy; f[14] = fz;
  f[15] = (A.rx + A.rvx * t * 0.7) / 2000; f[16] = (A.ry + A.rvy * t * 0.7) / 2000; f[17] = (A.rz + A.rvz * t * 0.7) / 1000 - 1; f[18] = A.rvx / 1500; f[19] = A.rvy / 1500; f[20] = A.rvz / 1000; f[21] = A.rfx; f[22] = A.rfy; f[23] = A.rfz;
  q = A.clock0 - t0; f[24] = by < 0 && A.mine ? q / 7 : 1; f[25] = (A.cross > 9 ? 2 : 6.5 - 0.5 * A.cross) / 7;
  q = vz * vz + 2 * G * (bz - 150); tl = q > 0 ? (vz + Math.sqrt(q)) / G : 0; if (tl > 4) tl = 4;
  tn = by < 0 ? (vy > 1 ? -by / vy : 9) : 0; if (tn > tl) { tn = 3; f[27] = 1; f[30] = 0; } else { q = bz + vz * tn - 325 * tn * tn; f[27] = q / 1000 - 0.7; f[30] = 1; }
  f[26] = tl / 2; f[28] = tn / 2; f[29] = (rho > 3 ? 3 : rho) / 2;
  q = 1 - K * tl * 0.5; f[31] = (bx + vx * tl * q) / 2000; f[32] = (by + vy * tl * q) / 3000;
  f[33] = cl4((bx - px) / 300); f[34] = cl4((by - py) / 300); f[35] = cl4((bz - pz) / 300); f[36] = cl4((vx - cvx) / 600); f[37] = cl4((vy - cvy) / 600); f[38] = cl4((vz - cvz) / 600);
  f[39] = (pz + cvz * 0.4 - (cvz < 0 ? cvz * cvz / 800 : 0)) / 1000 - 0.8; f[40] = (py + cvy * 0.4 + cvy * (cvy < 0 ? -cvy : cvy) / 1800) / 1000; f[41] = (px + cvx * 0.4 + cvx * (cvx < 0 ? -cvx : cvx) / 1800) / 1000;
}
function cl4(x) { return x > 4 ? 4 : x < -4 ? -4 : x; }
function netVal(bx, by, bz, vx, vy, vz, t0, px, py, pz, cvx, cvy, cvz, fx, fy, fz, rho) {
  feats(bx, by, bz, vx, vy, vz, t0, px, py, pz, cvx, cvy, cvz, fx, fy, fz, rho); return NET(F);
}
function sig(x) { return x > 8 ? 1 : x < -8 ? 0 : 1 / (1 + Math.exp(-x)); }

// value of the situation right after my touch at time t0 from now
function judge(bx, by, bz, vx, vy, vz, t0, px, py, pz, cvx, cvy, cvz, fx, fy, fz) {
  var clock = A.clock - t0, t, tl, tn, zn, xn, q, l, val, y, x, z, i, r;
  if (P.style) {
    if (vz * vz * (vz > 0 ? 1 : 0) / 1300 + bz > 1880) return -1.5;
    x = vx - (P.dvx - (bx > 1500 ? 400 : bx < -1500 ? -400 : 0)); y = vy - P.dvy; z = (P.dz - bz) * 1.3; z = z > 450 ? 450 : z < -60 ? -60 : z; z = vz - z;
    q = Math.sqrt(x * x + y * y + z * z); x = cvx - vx; y = cvy - vy; z = cvz - vz * 0.5; return -(q + 0.4 * Math.sqrt(x * x + y * y + z * z)) / 1000 - 0.1 * t0;
  }
  if (A.mine && clock < 0.03) return -1.5;
  // time until z = 150
  q = vz * vz + 2 * G * (bz - 150); if (q < 0) return -1.6;
  tl = (vz + Math.sqrt(q)) / G;
  // apex above the court?
  var apex = vz > 0 ? bz + vz * vz / (2 * G) : bz;
  if (vz > 0 && apex > 1900 - P.outM * 0.5) { if (apex > 1895) return -1.1 - (apex - 1900) * 0.0004; }
  tn = by < 0 ? (vy > 1 ? -by / vy : 99) : 0; if (tn < 9) tn = tn * (1 + K * tn * 0.5);
  if (tn < tl && by < 0) {
    if (A.mine && tn > clock - 0.04) return -1.2;
    zn = bz + vz * tn - 325 * tn * tn; xn = bx + vx * tn;
    if (zn < 700) return -1 + (zn - 700) * 0.0005;
    val = sig((zn - 700 - P.netM * (0.6 + tn)) / (P.netM * 0.25 * (0.6 + tn)));
    if (xn > 2190 || xn < -2190) return -1.05;
  } else if (by >= 0 && vy > 0) { tn = 0; val = 1; }
  else return judgeSet(bx, by, bz, vx, vy, vz, tl, clock, px, py, pz, cvx, cvy, cvz, apex, t0, fx, fy, fz);
  // where does it come down
  q = tl * (1 - K * tl * 0.5); x = bx + vx * q; y = by + vy * q;
  l = 3200 - y; r = 2200 - (x < 0 ? -x : x); if (r < l) l = r;
  if (l < 5) return -0.9 + (l < -1500 ? -0.3 : l * 0.0002) ;
  val *= sig((l - P.outM * (0.4 + tl)) / (P.outM * 0.3 * (0.4 + tl)));
  // how hard is it for the rival to get there: least acceleration needed along the flight
  var qx = A.rx + A.rvx * 0.3, qy = A.ry + A.rvy * 0.3, qz = A.rz + A.rvz * 0.3, te, best = 9, ts = tn - 250 / (vy + 1); if (ts < 0.05) ts = 0.05;
  var dt = (tl - ts) / 7, ex, ey, ez;
  for (i = 0; i < 8; i++) {
    t = ts + dt * i; z = bz + vz * t - 325 * t * t; if (z < P.zlow && i > 0) break;
    te = t + (t0 < 0.15 ? t0 : 0.15) - P.reactT; if (te < 0.03) te = 0.03;
    ex = bx + vx * t - qx; ey = by + vy * t - qy; ez = z - qz; q = Math.sqrt(ex * ex + ey * ey + ez * ez); q = q < 150 ? 0 : (1 - 150 / q) * 2 / (te * te);
    ex *= q; ey *= q; ez = ez * q + G; q = Math.sqrt(ex * ex + ey * ey + ez * ez) / 1125; if (q < best) best = q;
  }
  O.rho = best;
  if (NET) { q = netVal(bx, by, bz, vx, vy, vz, t0, px, py, pz, cvx, cvy, cvz, fx, fy, fz, best); return val * q - (1 - val) * 0.6 - 0.01 * t0 + P.tie * (bz > 1500 ? 1.5 : bz / 1000); }
  q = (best - P.rho0) / (P.rho1 - P.rho0); q = q < 0 ? 0 : q > 1 ? 1 : q;
  var win = P.base + (1 - P.base) * q * q * (3 - 2 * q);
  // my own recovery, only matters while the ball lives
  var tt = 0.12 + 0.28 * Math.acos(cvy > 0 ? fy : -fy) / 1.57 * 1.0, over = 0, life = tl + 0.05, ys;
  // y towards the net (limit 300)
  if (cvy > 0) { t = tt + cvy / 900; if (t > life) { t = life; ys = py + cvy * t - (t > tt ? 450 * (t - tt) * (t - tt) : 0); } else ys = py + cvy * tt + cvy * cvy / 1800; if (ys > 220) over += (ys - 220) * 0.004; }
  t = cvx < 0 ? -cvx : cvx; ys = (px * cvx > 0 ? (px < 0 ? -px : px) : -(px < 0 ? -px : px)) + t * 0.35 + t * t / 1800; if (ys > 2100) over += (ys - 2100) * 0.004 * (life > 1 ? 1 : life);
  if (cvz < 0) { ys = pz + cvz * 0.3 - 0.5 * 200 * 0.09 - cvz * cvz / 800; if (ys < 200) { t = pz + cvz * life - 100 * life; if (t < 200 || q < 1) over += (200 - ys) * 0.002 * (q >= 1 && t > 250 ? 0.2 : 1); } }
  else { ys = pz + cvz * 0.1 + cvz * cvz / 1400; if (ys > 1850) over += (ys - 1850) * 0.004; }
  if (over > 1.5) over = 1.5;
  return val * (win + 0.0) - (1 - val) * 0.8 - over - 0.03 * t0;
}
// the ball stays on my side: worth it if it hangs high and slow in front of me
function judgeSet(bx, by, bz, vx, vy, vz, tl, clock, px, py, pz, cvx, cvy, cvz, apex, t0, fx, fy, fz) {
  if (!A.mine && by > 0) return -1.4;
  var q = tl, x, y, v = P.setV;
  if (tl < 1) return -1 + 0.3 * tl;
  if (clock < 1.2) return -0.8 + 0.2 * clock;
  x = bx + vx * tl * 0.6; y = by + vy * tl * 0.6;
  if (y < -2900 || by + vy * tl < -3150) return -1;
  x = x < 0 ? -x : x; if (x > 1900 || (bx + vx * tl) * (vx > 0 ? 1 : -1) > 2150) return -1;
  if (NET) { if (y > -300) return -0.7; return netVal(bx, by, bz, vx, vy, vz, t0, px, py, pz, cvx, cvy, cvz, fx, fy, fz, 3) - 0.01 * t0; }
  v -= x * 0.00006; q = y + 1500; v -= (q < 0 ? -q : q) * 0.00008;
  if (y > -400) v -= 0.3;
  if (tl < P.setT) v -= (P.setT - tl) * P.setK;
  q = (cvx - vx) * (cvx - vx) + (cvy - vy) * (cvy - vy); v -= Math.sqrt(q) * 0.0001;
  if (cvz < -400) v -= (-400 - cvz) * 0.0004;
  if (pz < 450) v -= (450 - pz) * 0.001;
  return v;
}

function freshPlan() {
  // pick time by feasibility, then choose an aim for the ball and the matching contact offset
  var T, kT, i, q, dx, dy, dz, tg, need;
  for (i = 0; i < 6; i++) {
    T = 0.08 + rnd() * (A.Tmax - 0.08); kT = Math.round(T * 120); if (kT > 400) kT = 400;
    if (BY[kT] > 330 || BZ[kT] < 230) continue;
    q = 2 / (T * T); dx = BX[kT] - S.px; dy = BY[kT] - 60 - S.py; dz = BZ[kT] - 60 - S.pz; tg = Math.sqrt(dx * dx + dy * dy + dz * dz); tg = tg > 160 ? 1 - 130 / tg : 0.1;
    dx = (dx * tg - S.vx * T) * q; dy = (dy * tg - S.vy * T) * q; dz = (dz * tg - S.vz * T) * q + G;
    need = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (need < 1250) break;
  }
  if (kT > 398) kT = 398;
  var x = BX[kT], y = BY[kT], z = BZ[kT], vx = (BX[kT + 1] - x) * 120, vy = (BY[kT + 1] - y) * 120, vz = (BZ[kT + 1] - z) * 120;
  // desired target in the far half
  var gx = (rnd() * 2 - 1) * 1800, gy = 300 + rnd() * 2400, sp = 900 + rnd() * 2200, d = Math.sqrt((gx - x) * (gx - x) + (gy - y) * (gy - y)), ft = d / sp;
  var wx = (gx - x) / ft, wy = (gy - y) / ft, tn = -y / wy; if (tn < 0.01) tn = 0.01;
  var wz = (150 - z + 325 * ft * ft) / ft, zmin = (760 - z + 325 * tn * tn) / tn; if (y < 0 && wz < zmin) wz = zmin;
  if (rnd() < P.pSet && y < -200) { wx = gauss() * 80; wy = gauss() * 150 + 100; wz = 400 + rnd() * 600; }
  var ix = wx - vx, iy = wy - vy, iz = (wz - vz) * 1.4, l = Math.sqrt(ix * ix + iy * iy + iz * iz) + 1, D = 95 + rnd() * 70;
  ix = ix / l + gauss() * 0.18; iy = iy / l + gauss() * 0.18; iz = iz / l + gauss() * 0.18; l = D / Math.sqrt(ix * ix + iy * iy + iz * iz);
  var pl = { T: T, ox: -ix * l, oy: -iy * l, oz: -iz * l - 10, law: rnd() < 0.5 ? 1 : 0, vx: 0, vy: 0, vz: 0, tau: 0, ax: 0, ay: 1, az: 0, fb: true, t1: 0, dx: 0, dy: 0, dz: 1, b1: true, s: -9 };
  // final velocity of the car: along the impulse
  l = 1 / D * l; q = 300 + rnd() * 1500;
  pl.vx = ix * l * q; pl.vy = iy * l * q; pl.vz = iz * l * q;
  if (rnd() < 0.5) { pl.tau = 0.08 + rnd() * 0.35; pl.ax = ix * l; pl.ay = iy * l; pl.az = iz * l; pl.fb = rnd() < 0.7; }
  if (T > 0.35 && rnd() < P.pPre) { pl.t1 = rnd() * T * 0.75; dx = gauss(); dy = gauss(); dz = gauss() + 0.8; if (rnd() < 0.5) { dx = ix * l + gauss() * 0.3; dy = iy * l + gauss() * 0.3; dz = iz * l + gauss() * 0.3; } q = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz + 1e-9); pl.dx = dx * q; pl.dy = dy * q; pl.dz = dz * q; pl.b1 = rnd() < 0.6; }
  return pl;
}
function mutate(p, s) {
  var a = p.ax, b = p.ay, c = p.az, l;
  var n = { T: p.T, ox: p.ox, oy: p.oy, oz: p.oz, law: p.law, vx: p.vx, vy: p.vy, vz: p.vz, tau: p.tau, ax: a, ay: b, az: c, fb: p.fb, t1: p.t1, dx: p.dx, dy: p.dy, dz: p.dz, b1: p.b1, s: -9 };
  l = rnd();
  if (l < 0.75) { n.ox += gauss() * 30 * s; n.oy += gauss() * 30 * s; n.oz += gauss() * 30 * s; }
  if (l > 0.55) { n.T += gauss() * 0.08 * s; if (n.T < 0.02) n.T = 0.02; }
  if (n.law && rnd() < 0.6) { n.vx += gauss() * 250 * s; n.vy += gauss() * 250 * s; n.vz += gauss() * 250 * s; }
  if (rnd() < 0.5) {
    if (n.tau > 0.05) {
      n.tau += gauss() * 0.06 * s; if (n.tau < 0) n.tau = 0;
      a += gauss() * 0.3 * s; b += gauss() * 0.3 * s; c += gauss() * 0.3 * s; l = 1 / Math.sqrt(a * a + b * b + c * c + 1e-9); n.ax = a * l; n.ay = b * l; n.az = c * l;
      if (rnd() < 0.1) n.fb = !n.fb;
    } else if (rnd() < 0.3) { n.tau = 0.08 + rnd() * 0.25; l = Math.sqrt(n.ox * n.ox + n.oy * n.oy + n.oz * n.oz) + 1; n.ax = -n.ox / l; n.ay = -n.oy / l; n.az = -n.oz / l; n.fb = rnd() < 0.7; }
  }
  if (n.t1 > 0 && rnd() < 0.5) {
    n.t1 += gauss() * 0.08 * s; if (n.t1 < 0) n.t1 = 0;
    a = n.dx + gauss() * 0.3 * s; b = n.dy + gauss() * 0.3 * s; c = n.dz + gauss() * 0.3 * s; l = 1 / Math.sqrt(a * a + b * b + c * c + 1e-9); n.dx = a * l; n.dy = b * l; n.dz = c * l;
    if (rnd() < 0.1) n.b1 = !n.b1;
  }
  return n;
}
var NE = 8;
function insert(el, p) {
  var i = el.length - 1, NE = P.NE; if (el.length >= NE && el[i].s >= p.s) return;
  if (el.length < NE) { el.push(p); i++; } else el[i] = p;
  while (i > 0 && el[i - 1].s < p.s) { el[i] = el[i - 1]; i--; } el[i] = p;
}
// hover / move to a point
function pointCtl(nx, ny, nz, out) {
  var bo, l, c, s, q, th, m, rx, ry, rz, wp, wy;
  bo = S.fx * nx + S.fy * ny + S.fz * nz > 560;
  l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6); nx *= l; ny *= l; nz *= l;
  rx = S.uy * S.fz - S.uz * S.fy; ry = S.uz * S.fx - S.ux * S.fz; rz = S.ux * S.fy - S.uy * S.fx;
  c = S.fx * nx + S.fy * ny + S.fz * nz; s = S.ux * nx + S.uy * ny + S.uz * nz; q = rx * nx + ry * ny + rz * nz;
  l = Math.sqrt(s * s + q * q); th = Math.atan2(l, c); l = l > 1e-4 ? th / l : 0; s *= l; q *= l;
  wp = -(rx * S.wx + ry * S.wy + rz * S.wz); wy = S.ux * S.wx + S.uy * S.wy + S.uz * S.wz;
  m = Math.abs(s); m = m > 0.2 ? Math.sqrt(20 / m) : 10; out.pitch = Math.max(-1, Math.min(1, (s * m - wp) * 2.4));
  m = Math.abs(q); m = m > 0.2 ? Math.sqrt(14.5 / m) : 8.5; out.yaw = Math.max(-1, Math.min(1, (q * m - wy) * 3.3));
  out.boost = bo;
}
function ready(o, me, rv, out) {
  // where to wait for the next ball
  var b = o.ball, tx = P.rdX * b.pos[0] + P.rdXV * b.vel[0], ty = P.rdY - P.rdYB * (b.pos[1] - 1200), tz = P.rdZ + P.rdZB * (b.pos[2] - 1100);
  if (tx > 1500) tx = 1500; if (tx < -1500) tx = -1500; if (ty > P.rdMax) ty = P.rdMax; if (ty < -2200) ty = -2200; if (tz > 1500) tz = 1500; if (tz < 650) tz = 650;
  var ax = P.kp * (tx - S.px) - P.kd * S.vx, ay = P.kp * (ty - S.py) - P.kd * S.vy, az = P.kp * (tz - S.pz) - P.kd * S.vz;
  var h = Math.sqrt(ax * ax + ay * ay); var lim = 900; if (h > lim) { ax *= lim / h; ay *= lim / h; }
  if (az > 500) az = 500; if (az < -900) az = -900;
  pointCtl(ax, ay, az + G, out);
}
var el = [], bt = 0, prevBall = null, lastHitSeen = -1, dbg = {};
// where does the ball go if nobody touches it?  returns: >0 I must play it; 0 leave it
function fate(o) {
  var i, n = 300, last = o.volley.touched_last, y, z, x, mine = o.ball.pos[1] < 0, clk = o.volley.clock;
  A.inT = 9; A.arr = 9;
  for (i = 0; i <= n; i += 4) {
    x = BX[i]; y = BY[i]; z = BZ[i];
    if (!mine && y < 0) { if (z < 700) return last ? 1 : (z < 692 ? 0 : 1); mine = true; A.arr = i / 120; }
    if (mine && y >= 0) { return z < 700 && last ? 1 : 2; } // leaves my half
    if (z < 150) return mine ? 1 : 3;
    if (z > 1900 || x > 2200 || x < -2200 || y > 3200 || y < -3200) {
      if (last) return mine ? 1 : 3;
      return (z > 1912 || Math.abs(x) > 2212 || Math.abs(y) > 3212 || i < 8) ? 0 : 1;
    }
  }
  return mine ? 1 : 3;
}
var RocketBotModule = {
  bot: {
    reset: function (meta) { el = []; bt = 0; prevBall = null; },
    step: function (o) {
      var me, rv, i, c = o.cars; for (i = 0; i < c.length; i++) if (c[i].id === o.my_car_id) me = c[i]; else rv = c[i];
      var out = { throttle: 1, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
      var b = o.ball; loadCar(me, bt); S.bwx = b.ang_vel[0]; S.bwy = b.ang_vel[1]; S.bwz = b.ang_vel[2];
      A.mine = o.volley.mine; A.clock = A.mine ? o.volley.clock : 99; A.rx = rv.pos[0]; A.ry = rv.pos[1]; A.rz = rv.pos[2]; A.rvx = rv.vel[0]; A.rvy = rv.vel[1]; A.rvz = rv.vel[2]; A.rfx = rv.forward[0]; A.rfy = rv.forward[1]; A.rfz = rv.forward[2]; A.cross = o.volley.crossings; A.clock0 = o.volley.clock;
      ballTable(b, 400);
      // ball trajectory changed?
      var burst = !prevBall;
      if (prevBall) { var ex = b.vel[0] - prevBall[0] * 0.99898, ey = b.vel[1] - prevBall[1] * 0.99898, ez = b.vel[2] - prevBall[2] * 0.99898 + 21.66; if (ex * ex + ey * ey + ez * ez > 100) burst = true; }
      prevBall = b.vel;
      ops = 6000;
      var f = fate(o), n, p, s, best = null, lab = 'ready';
      var opp = false;
      if ((f === 2 || (f === 3 && P.opp3)) && !P.style) for (i = 24; i <= 180; i += 12) if (BY[i] < 200 && BZ[i] > 500) { opp = true; break; }
      if (f === 3 && P.style && BY[40] < 330 && BZ[40] > 700) opp = true;
      if (f === 1 || opp) {
        A.Tmax = 0.3; for (i = 8; i <= 300; i += 8) if (BY[i] < 250 && BZ[i] > 230) A.Tmax = i / 120; if (A.mine && A.Tmax > A.clock) A.Tmax = A.clock; if (A.Tmax < 0.12) A.Tmax = 0.12;
        var old = el; el = []; 
        for (i = 0; i < old.length; i++) { p = old[i]; if (burst && i > 3) break; p.T -= 1 / 30; if (p.t1 > 0) p.t1 = p.t1 > 0.034 ? p.t1 - 1 / 30 : 0; if (p.T < 0) p.T = 0; p.s = roll(p, false); insert(el, p); }
        if (burst) { n = P.nBurst; for (i = 0; i < n * 0.55 && ops < P.maxOps; i++) { p = freshPlan(); p.s = roll(p, false); insert(el, p); } n *= 0.45; }
        else n = o.tick < 360 ? P.nR : o.tick < 660 ? P.nR * 0.6 : P.nR * 0.35;
        for (i = 0; i < n && ops < P.maxOps; i++) {
          if (rnd() < P.mf || el.length === 0) p = freshPlan(); else { s = rnd(); p = mutate(el[Math.floor(s * s * el.length)], i % 2 ? 0.35 : 1); }
          p.s = roll(p, false); insert(el, p);
        }
        best = el[0]; if (P.expl && burst) A.shift = rnd() < P.expl ? 1 + Math.floor(rnd() * 3) : 0; if (P.expl && A.shift && el.length > A.shift && best.T > 0.2) best = el[A.shift];
      } else el = [];
      if (best && best.s > (opp ? (P.style ? -1.2 : P.attS) : -2.6)) {
        roll(best, true); out.pitch = O.p; out.yaw = O.y; out.boost = O.b; lab = 'hit';
        dbg.s = best.s; dbg.T = best.T;
      } else ready(o, me, rv, out);
      dbg.lab = lab; dbg.f = f;
      if (bt > 0) { if (out.boost || bt < 0.0999) bt += 1 / 30; else bt = 0; } else if (out.boost) bt = 1 / 30;
      return { controls: out, intent: { role: 'attack', label: lab === 'hit' ? 'hit ' + best.s.toFixed(2) + ' ' + best.T.toFixed(2) : lab + f } };
    }
  }
};

function logFeat(o, me, rv) { // o as obs of the toucher
  var b = o.ball, tn, tl, q, rho = 3; A.rx = rv.pos[0]; A.ry = rv.pos[1]; A.rz = rv.pos[2]; A.rvx = rv.vel[0]; A.rvy = rv.vel[1]; A.rvz = rv.vel[2]; A.rfx = rv.forward[0]; A.rfy = rv.forward[1]; A.rfz = rv.forward[2];
  A.mine = o.volley.mine; A.clock0 = o.volley.clock; A.cross = o.volley.crossings;
  q = b.vel[2] * b.vel[2] + 2 * G * (b.pos[2] - 150); tl = q > 0 ? (b.vel[2] + Math.sqrt(q)) / G : 0; tn = b.pos[1] < 0 ? (b.vel[1] > 1 ? -b.pos[1] / b.vel[1] : 99) : 0;
  if (tn < tl && b.vel[1] > 0) rho = rivRho(b.pos[0], b.pos[1], b.pos[2], b.vel[0], b.vel[1], b.vel[2], 0, tn, tl);
  feats(b.pos[0], b.pos[1], b.pos[2], b.vel[0], b.vel[1], b.vel[2], 0, me.pos[0], me.pos[1], me.pos[2], me.vel[0], me.vel[1], me.vel[2], me.forward[0], me.forward[1], me.forward[2], rho);
  return Array.from(F);
}
RocketBotModule.bot.logFeat = logFeat;

NET=function(f){var x0=f[0],x1=f[1],x2=f[2],x3=f[3],x4=f[4],x5=f[5],x6=f[6],x7=f[7],x8=f[8],x9=f[9],x10=f[10],x11=f[11],x12=f[12],x13=f[13],x14=f[14],x15=f[15],x16=f[16],x17=f[17],x18=f[18],x19=f[19],x20=f[20],x21=f[21],x22=f[22],x23=f[23],x24=f[24],x25=f[25],x26=f[26],x27=f[27],x28=f[28],x29=f[29],x30=f[30],x31=f[31],x32=f[32],x33=f[33],x34=f[34],x35=f[35],x36=f[36],x37=f[37],x38=f[38],x39=f[39],x40=f[40],x41=f[41];var a0=(-0.0086486)*x0+(-0.086555)*x1+0.13194*x2+0.0091784*x3+(-0.025642)*x4+(-0.36434)*x5+(-0.003869)*x6+(-0.11631)*x7+0.32776*x8+0.021841*x9+0.23631*x10+(-0.053263)*x11+(-0.024923)*x12+(-0.40434)*x13+0.034891*x14+(-0.053171)*x15+(-0.93693)*x16+0.06128*x17+(-0.04429)*x18+(-0.55763)*x19+(-0.2874)*x20+0.0045378*x21+0.018919*x22+0.033512*x23+(-0.21156)*x24+0.078814*x25+0.057403*x26+0.20597*x27+0.17453*x28+(-0.53045)*x29+(-0.058474)*x30+(-0.010341)*x31+(-0.11409)*x32+0.026857*x33+0.12112*x34+(-0.6267)*x35+(-0.029212)*x36+(-0.66858)*x37+(-0.46974)*x38+(-0.25397)*x39+(-0.076861)*x40+0.030948*x41+0.64041;if(a0<0)a0=a0*0.05;var a1=(-0.011356)*x0+0.36752*x1+(-0.30093)*x2+0.014166*x3+0.11754*x4+0.21169*x5+(-0.008228)*x6+0.40342*x7+(-0.27368)*x8+0.029008*x9+(-0.16865)*x10+0.15293*x11+(-0.013038)*x12+(-0.23312)*x13+(-0.43679)*x14+(-0.019384)*x15+0.46572*x16+(-0.10659)*x17+(-0.016071)*x18+0.15809*x19+(-0.27804)*x20+(-0.012637)*x21+0.00082382*x22+0.1696*x23+(-0.16316)*x24+0.13556*x25+(-0.24591)*x26+0.56724*x27+0.32227*x28+0.45597*x29+(-0.56545)*x30+0.017587*x31+0.40826*x32+0.013237*x33+(-0.19868)*x34+(-0.042807)*x35+0.0007385*x36+0.73256*x37+0.19003*x38+(-0.17001)*x39+0.58602*x40+(-0.015629)*x41+(-0.14421);if(a1<0)a1=a1*0.05;var a2=0.013655*x0+(-0.23486)*x1+(-0.3484)*x2+(-0.012416)*x3+0.40671*x4+0.10557*x5+0.0098087*x6+(-0.30681)*x7+(-0.27965)*x8+0.0278*x9+0.18786*x10+0.074943*x11+(-0.012765)*x12+(-0.1203)*x13+0.038544*x14+(-0.0062588)*x15+(-0.57604)*x16+(-0.13999)*x17+0.010564*x18+(-0.46271)*x19+0.21532*x20+0.026114*x21+0.07673*x22+0.024955*x23+0.2286*x24+(-0.011519)*x25+(-0.31385)*x26+(-0.36554)*x27+(-0.41707)*x28+(-0.081552)*x29+(-0.029026)*x30+0.0096844*x31+0.19546*x32+0.074037*x33+0.49104*x34+(-0.27438)*x35+(-0.059432)*x36+0.36702*x37+0.067335*x38+(-0.3386)*x39+(-0.30778)*x40+(-0.0098407)*x41+(-0.13606);if(a2<0)a2=a2*0.05;var a3=0.11332*x0+0.031548*x1+(-0.10144)*x2+0.028611*x3+0.086523*x4+(-0.19097)*x5+(-0.09112)*x6+(-0.025943)*x7+0.054351*x8+(-0.37255)*x9+(-0.085914)*x10+(-0.14851)*x11+(-0.37449)*x12+(-0.16038)*x13+(-0.16993)*x14+0.39346*x15+0.012012*x16+0.042721*x17+0.00074242*x18+(-0.026539)*x19+0.0095056*x20+0.031051*x21+(-0.040645)*x22+0.062129*x23+0.24948*x24+(-0.013294)*x25+(-0.10212)*x26+0.074368*x27+0.052214*x28+(-0.098935)*x29+(-0.039216)*x30+0.47262*x31+(-0.026624)*x32+1.5224*x33+0.38687*x34+(-0.337)*x35+0.99547*x36+0.44888*x37+(-0.049589)*x38+(-0.17572)*x39+(-0.033168)*x40+(-0.35956)*x41+0.20874;if(a3<0)a3=a3*0.05;var a4=(-0.0077106)*x0+0.026743*x1+0.39822*x2+(-0.04493)*x3+(-0.1304)*x4+0.731*x5+0.015844*x6+(-0.0075782)*x7+0.28718*x8+(-0.021707)*x9+(-0.039268)*x10+0.34562*x11+0.013121*x12+0.38097*x13+(-0.10831)*x14+(-0.043182)*x15+0.032017*x16+(-0.25233)*x17+0.0059298*x18+0.23731*x19+0.011083*x20+0.027142*x21+0.16599*x22+0.097232*x23+(-0.02952)*x24+0.16334*x25+0.64577*x26+(-0.36794)*x27+0.35238*x28+(-0.54565)*x29+(-0.051142)*x30+(-0.0074169)*x31+0.058868*x32+(-0.017834)*x33+0.41532*x34+0.34975*x35+(-0.022101)*x36+(-0.1776)*x37+0.73162*x38+0.09959*x39+(-0.1141)*x40+0.0055689*x41+(-0.25688);if(a4<0)a4=a4*0.05;var a5=0.064122*x0+(-0.023226)*x1+(-0.17703)*x2+(-0.71548)*x3+(-0.12666)*x4+0.13052*x5+0.1918*x6+0.027125*x7+(-0.11714)*x8+(-0.42866)*x9+(-0.099308)*x10+0.20172*x11+0.19932*x12+0.16754*x13+(-0.037769)*x14+0.072361*x15+(-0.0040214)*x16+(-0.030316)*x17+(-0.069014)*x18+(-0.29676)*x19+(-0.086214)*x20+0.03713*x21+(-0.034585)*x22+0.039474*x23+0.21133*x24+(-0.10869)*x25+(-0.1846)*x26+0.34119*x27+(-0.22946)*x28+0.081731*x29+(-0.20076)*x30+(-0.88587)*x31+(-0.175)*x32+(-0.81576)*x33+(-0.38771)*x34+(-0.17716)*x35+(-0.74899)*x36+(-0.0056706)*x37+(-0.057776)*x38+0.040154*x39+(-0.057886)*x40+(-0.2794)*x41+(-1.1643);if(a5<0)a5=a5*0.05;var a6=(-0.0068074)*x0+0.064475*x1+0.12959*x2+(-0.002603)*x3+(-0.10696)*x4+(-0.19724)*x5+(-0.0019296)*x6+0.056353*x7+0.11381*x8+0.0017108*x9+(-0.11586)*x10+(-0.10305)*x11+0.0050303*x12+0.053618*x13+(-0.049536)*x14+0.0062173*x15+(-0.81919)*x16+(-0.95486)*x17+(-0.0022657)*x18+(-0.71878)*x19+(-0.84044)*x20+(-0.0011178)*x21+(-0.16601)*x22+(-0.4942)*x23+(-0.37997)*x24+0.40521*x25+0.18126*x26+0.36267*x27+0.2757*x28+(-1.0714)*x29+0.20228*x30+0.043011*x31+0.19259*x32+(-0.042404)*x33+0.21692*x34+0.17579*x35+0.022328*x36+0.14559*x37+(-0.21075)*x38+0.29905*x39+0.071457*x40+(-0.011278)*x41+0.89247;if(a6<0)a6=a6*0.05;var a7=(-0.0067027)*x0+0.30343*x1+(-0.039378)*x2+0.018811*x3+(-0.5443)*x4+(-0.19958)*x5+0.012042*x6+0.34592*x7+0.080417*x8+0.015184*x9+(-0.25654)*x10+0.10443*x11+(-0.015731)*x12+(-0.14842)*x13+(-0.28448)*x14+0.034058*x15+(-0.35278)*x16+0.19696*x17+(-0.0021428)*x18+(-0.16913)*x19+0.075662*x20+0.0098186*x21+0.018101*x22+(-0.14346)*x23+0.53341*x24+0.086294*x25+(-0.0093558)*x26+0.3749*x27+0.5222*x28+0.087286*x29+(-0.47722)*x30+(-0.03408)*x31+(-0.40663)*x32+(-0.012976)*x33+(-0.15872)*x34+(-0.43392)*x35+0.036658*x36+(-0.72331)*x37+(-0.54482)*x38+(-0.05519)*x39+0.19171*x40+(-0.0048006)*x41+(-0.33554);if(a7<0)a7=a7*0.05;var a8=0.0074676*x0+(-0.17001)*x1+(-0.27707)*x2+0.012932*x3+0.1417*x4+(-0.33281)*x5+0.0020777*x6+(-0.15901)*x7+(-0.14918)*x8+0.020367*x9+0.00063377*x10+(-0.29217)*x11+(-0.051448)*x12+(-0.38479)*x13+(-0.14859)*x14+0.081799*x15+1.0117*x16+(-0.34505)*x17+(-0.025314)*x18+0.199*x19+0.14384*x20+0.020394*x21+(-0.079049)*x22+0.1221*x23+(-0.49522)*x24+(-0.20896)*x25+(-0.25262)*x26+0.19544*x27+(-0.33902)*x28+(-0.29048)*x29+0.19725*x30+(-0.002847)*x31+0.036984*x32+0.064919*x33+0.056102*x34+(-0.50309)*x35+(-0.0029817)*x36+0.32729*x37+(-0.041398)*x38+(-0.44259)*x39+(-0.062456)*x40+(-0.01908)*x41+0.69958;if(a8<0)a8=a8*0.05;var a9=0.0143*x0+(-0.19594)*x1+(-0.52515)*x2+0.048878*x3+0.014257*x4+(-0.39318)*x5+0.0060843*x6+(-0.19996)*x7+(-0.3967)*x8+0.02316*x9+(-0.15018)*x10+(-0.41482)*x11+(-0.013732)*x12+(-0.27273)*x13+(-0.26297)*x14+(-0.079384)*x15+0.22374*x16+0.17217*x17+(-0.033518)*x18+0.44701*x19+0.095269*x20+(-0.012318)*x21+(-0.048556)*x22+(-0.30365)*x23+0.3289*x24+(-0.04682)*x25+(-0.58085)*x26+0.15255*x27+0.045642*x28+(-0.29249)*x29+(-0.072186)*x30+(-0.0062823)*x31+(-0.14952)*x32+0.072169*x33+0.15975*x34+(-0.36087)*x35+0.029207*x36+0.37633*x37+0.057735*x38+(-0.1838)*x39+(-0.52041)*x40+0.0058703*x41+0.54182;if(a9<0)a9=a9*0.05;var a10=0.025224*x0+0.5079*x1+0.13858*x2+(-0.026904)*x3+(-0.23467)*x4+0.22833*x5+0.019936*x6+0.51031*x7+0.091816*x8+(-0.043283)*x9+(-0.28715)*x10+(-0.027962)*x11+0.036456*x12+0.047947*x13+(-0.033703)*x14+(-0.012011)*x15+(-0.19565)*x16+(-0.6021)*x17+0.0079116*x18+(-0.56671)*x19+(-0.65476)*x20+0.014702*x21+(-0.15297)*x22+(-0.18111)*x23+0.68546*x24+0.14174*x25+0.26385*x26+0.31914*x27+(-0.10605)*x28+(-0.15327)*x29+0.039326*x30+0.021648*x31+0.2188*x32+(-0.012047)*x33+0.064232*x34+0.15335*x35+0.0074013*x36+0.050795*x37+0.42518*x38+0.27502*x39+0.56091*x40+(-0.030294)*x41+(-0.098704);if(a10<0)a10=a10*0.05;var a11=0.065517*x0+0.12446*x1+0.0090288*x2+(-0.031518)*x3+0.0099546*x4+(-0.26943)*x5+0.061675*x6+0.067454*x7+0.086658*x8+(-0.043369)*x9+(-0.27263)*x10+(-0.40216)*x11+0.029978*x12+0.11335*x13+0.18501*x14+(-0.027481)*x15+0.669*x16+(-0.18384)*x17+0.080174*x18+0.56247*x19+(-0.3213)*x20+(-0.0070686)*x21+0.31281*x22+0.01976*x23+0.10332*x24+(-0.12092)*x25+(-0.10266)*x26+(-0.5258)*x27+0.48542*x28+0.17667*x29+(-0.054379)*x30+(-0.051773)*x31+0.15788*x32+0.033376*x33+0.45808*x34+(-0.30425)*x35+0.087242*x36+0.68494*x37+0.24815*x38+(-0.046689)*x39+(-0.02109)*x40+(-0.011022)*x41+(-0.22715);if(a11<0)a11=a11*0.05;var a12=(-0.12553)*x0+0.12251*x1+(-0.0061445)*x2+0.12392*x3+(-0.059074)*x4+0.14375*x5+0.03048*x6+(-0.0061913)*x7+(-0.034714)*x8+0.12356*x9+(-0.094191)*x10+0.064856*x11+0.56483*x12+(-0.54232)*x13+0.49423*x14+0.28872*x15+0.030826*x16+0.066428*x17+0.1652*x18+(-0.031)*x19+(-0.18806)*x20+0.030082*x21+(-0.0017983)*x22+(-0.075997)*x23+0.015334*x24+(-0.2169)*x25+(-0.34973)*x26+(-0.04607)*x27+0.24691*x28+0.11891*x29+(-0.51031)*x30+(-0.25786)*x31+0.23974*x32+(-1.0568)*x33+1.04*x34+(-0.25121)*x35+(-0.013024)*x36+0.056797*x37+0.16286*x38+0.086746*x39+(-0.23317)*x40+0.054983*x41+(-0.47978);if(a12<0)a12=a12*0.05;var a13=0.0088023*x0+0.11943*x1+0.37422*x2+(-0.033959)*x3+(-0.19393)*x4+0.18776*x5+0.0070512*x6+0.071109*x7+0.26927*x8+(-0.043872)*x9+(-0.2008)*x10+(-0.031684)*x11+0.0056535*x12+(-0.0092706)*x13+(-0.18897)*x14+0.018433*x15+(-0.43129)*x16+0.51738*x17+0.025262*x18+(-0.047319)*x19+0.42162*x20+0.012376*x21+0.30194*x22+0.10728*x23+(-0.3001)*x24+(-0.050478)*x25+0.30787*x26+0.13005*x27+0.044297*x28+(-0.060986)*x29+(-0.026328)*x30+(-0.020955)*x31+0.30085*x32+(-0.0038001)*x33+0.35198*x34+0.3845*x35+0.010374*x36+(-0.018082)*x37+0.42872*x38+0.2512*x39+(-0.15807)*x40+0.0055746*x41+(-0.16709);if(a13<0)a13=a13*0.05;var a14=(-0.0016982)*x0+0.023228*x1+0.40714*x2+(-0.015186)*x3+(-0.67217)*x4+(-0.0086741)*x5+(-0.00098044)*x6+0.11652*x7+0.36909*x8+(-0.016384)*x9+(-0.42024)*x10+0.033324*x11+0.0051524*x12+0.28983*x13+0.39783*x14+(-0.040597)*x15+0.90116*x16+0.18576*x17+0.0034217*x18+0.43963*x19+(-0.25113)*x20+0.013649*x21+(-0.018989)*x22+(-0.26784)*x23+0.30877*x24+(-0.015635)*x25+0.082518*x26+0.094753*x27+(-0.2804)*x28+(-0.32501)*x29+0.34158*x30+(-0.0059253)*x31+(-0.53454)*x32+(-0.0019506)*x33+(-0.45852)*x34+0.067221*x35+(-0.0035117)*x36+(-0.64604)*x37+(-0.052112)*x38+0.35529*x39+0.031277*x40+0.015034*x41+(-0.33055);if(a14<0)a14=a14*0.05;var a15=(-0.0044842)*x0+(-0.029508)*x1+0.13657*x2+0.021869*x3+(-0.40045)*x4+0.15519*x5+(-0.007635)*x6+0.085802*x7+0.35034*x8+0.041273*x9+(-0.20815)*x10+0.16342*x11+(-0.0085341)*x12+0.62187*x13+0.65517*x14+0.016763*x15+0.27985*x16+(-0.15217)*x17+(-0.00045649)*x18+0.017253*x19+0.18239*x20+0.0081885*x21+0.23086*x22+0.061533*x23+(-0.55948)*x24+(-0.0073597)*x25+0.18102*x26+(-0.32553)*x27+0.3017*x28+(-0.12166)*x29+0.054652*x30+0.011882*x31+(-0.24983)*x32+(-0.0071857)*x33+(-1.2477)*x34+(-0.72976)*x35+0.00052577*x36+(-0.46354)*x37+(-0.088442)*x38+0.3864*x39+(-0.22098)*x40+(-0.012576)*x41+(-0.052103);if(a15<0)a15=a15*0.05;var a16=0.083912*x0+0.17512*x1+(-0.25159)*x2+(-0.073508)*x3+(-0.10042)*x4+0.012215*x5+(-0.11078)*x6+0.047336*x7+(-0.11623)*x8+(-0.047075)*x9+(-0.15059)*x10+0.015773*x11+(-0.64056)*x12+(-0.58091)*x13+0.36745*x14+(-0.082855)*x15+(-0.019125)*x16+(-0.030015)*x17+(-0.12595)*x18+0.13889*x19+(-0.065913)*x20+(-0.057364)*x21+(-0.043426)*x22+(-0.032216)*x23+(-0.15267)*x24+(-0.044338)*x25+(-0.33386)*x26+(-0.017802)*x27+0.017051*x28+0.15707*x29+(-0.040609)*x30+0.22319*x31+(-0.052252)*x32+1.1416*x33+1.1874*x34+(-0.75467)*x35+(-0.063083)*x36+0.15818*x37+(-0.000010708)*x38+0.17969*x39+(-0.24625)*x40+(-0.084032)*x41+0.16588;if(a16<0)a16=a16*0.05;var a17=(-0.010897)*x0+0.00088661*x1+(-0.1293)*x2+0.69003*x3+(-0.16331)*x4+0.16207*x5+(-0.15426)*x6+0.039956*x7+(-0.10483)*x8+0.39666*x9+(-0.12766)*x10+0.1866*x11+(-0.21082)*x12+0.15294*x13+(-0.028004)*x14+(-0.13021)*x15+(-0.12002)*x16+0.013081*x17+0.068409*x18+(-0.21246)*x19+(-0.11196)*x20+(-0.039146)*x21+(-0.044535)*x22+0.076288*x23+0.23083*x24+(-0.11202)*x25+(-0.22083)*x26+0.12582*x27+(-0.08938)*x28+(-0.005735)*x29+(-0.22202)*x30+0.96924*x31+(-0.15349)*x32+0.80004*x33+(-0.34683)*x34+(-0.17785)*x35+0.70263*x36+(-0.11934)*x37+(-0.021528)*x38+0.019074*x39+(-0.10535)*x40+0.18295*x41+(-0.98832);if(a17<0)a17=a17*0.05;var a18=(-0.007987)*x0+(-0.23237)*x1+(-0.20496)*x2+(-0.041479)*x3+0.087625*x4+0.068827*x5+(-0.020787)*x6+(-0.16596)*x7+(-0.22805)*x8+(-0.0070027)*x9+0.046965*x10+0.093533*x11+(-0.00010593)*x12+0.15264*x13+0.020552*x14+0.0028511*x15+(-1.9803)*x16+0.064403*x17+0.016503*x18+(-1.1444)*x19+0.1688*x20+0.013777*x21+0.11576*x22+0.026619*x23+(-0.11581)*x24+0.28907*x25+0.072478*x26+0.22536*x27+0.082845*x28+(-0.13023)*x29+0.22057*x30+(-0.019716)*x31+0.018205*x32+0.022152*x33+(-0.47206)*x34+0.067856*x35+(-0.0096623)*x36+0.075461*x37+0.031175*x38+(-0.083329)*x39+0.22074*x40+0.021572*x41+0.35568;if(a18<0)a18=a18*0.05;var a19=(-0.1824)*x0+(-0.010302)*x1+(-0.07929)*x2+0.35596*x3+0.13387*x4+(-0.23599)*x5+(-0.20775)*x6+0.00012731*x7+(-0.0625)*x8+0.37485*x9+(-0.068877)*x10+(-0.18668)*x11+(-0.27563)*x12+(-0.12554)*x13+(-0.1026)*x14+(-0.051821)*x15+0.04329*x16+(-0.10437)*x17+(-0.15779)*x18+(-0.61113)*x19+(-0.0014677)*x20+0.13856*x21+(-0.12631)*x22+(-0.15866)*x23+0.098096*x24+(-0.06169)*x25+(-0.26338)*x26+0.4044*x27+0.090461*x28+(-0.067925)*x29+(-0.30459)*x30+0.30785*x31+0.12285*x32+0.18296*x33+0.060314*x34+(-0.081792)*x35+(-0.00079212)*x36+0.52439*x37+(-0.075692)*x38+(-0.031754)*x39+(-0.07021)*x40+0.11416*x41+(-0.42962);if(a19<0)a19=a19*0.05;var a20=(-0.018388)*x0+0.47481*x1+0.36721*x2+(-0.004249)*x3+(-0.092268)*x4+(-0.048713)*x5+(-0.024397)*x6+0.37591*x7+0.21283*x8+(-0.0027214)*x9+(-0.014049)*x10+0.27471*x11+(-0.028365)*x12+(-0.17888)*x13+0.09633*x14+0.09462*x15+0.19945*x16+0.3939*x17+(-0.020414)*x18+0.018676*x19+0.4544*x20+0.0097483*x21+(-0.073609)*x22+0.010705*x23+(-0.0034834)*x24+0.13403*x25+0.22281*x26+0.15937*x27+(-0.52019)*x28+0.35063*x29+0.59625*x30+(-0.0069048)*x31+0.50586*x32+(-0.061369)*x33+0.63828*x34+0.46591*x35+0.00069286*x36+(-0.091349)*x37+(-0.48259)*x38+0.66409*x39+0.16461*x40+(-0.011318)*x41+0.27121;if(a20<0)a20=a20*0.05;var a21=(-0.020177)*x0+0.2051*x1+0.44268*x2+0.0045526*x3+(-0.22591)*x4+(-0.0046986)*x5+(-0.023201)*x6+0.17329*x7+0.15772*x8+(-0.0030756)*x9+(-0.42377)*x10+(-0.29278)*x11+(-0.022012)*x12+(-0.041374)*x13+(-0.38822)*x14+0.018333*x15+(-0.24935)*x16+(-0.19474)*x17+(-0.040317)*x18+0.025994*x19+(-0.10811)*x20+(-0.013433)*x21+0.37538*x22+0.20769*x23+(-0.10044)*x24+(-0.074318)*x25+0.22862*x26+(-0.031698)*x27+0.33439*x28+(-0.33928)*x29+(-0.39337)*x30+0.020381*x31+0.23023*x32+0.019351*x33+0.23154*x34+0.99337*x35+(-0.011214)*x36+0.4557*x37+0.55621*x38+(-0.68331)*x39+0.092774*x40+0.0046138*x41+(-0.2721);if(a21<0)a21=a21*0.05;var a22=0.00076237*x0+0.3985*x1+0.057117*x2+(-0.010157)*x3+(-0.43087)*x4+(-0.23788)*x5+0.010605*x6+0.48838*x7+0.17299*x8+0.008255*x9+(-0.38901)*x10+(-0.28503)*x11+0.0075264*x12+(-0.051699)*x13+0.044658*x14+(-0.019784)*x15+(-0.16513)*x16+(-1.0663)*x17+0.0056668*x18+(-0.24333)*x19+(-0.16725)*x20+0.0041817*x21+(-0.085793)*x22+0.20463*x23+0.32207*x24+(-0.48965)*x25+(-0.10827)*x26+(-0.24383)*x27+0.0632*x28+0.28234*x29+0.040958*x30+(-0.027897)*x31+(-0.11275)*x32+0.017819*x33+(-0.68351)*x34+(-0.30785)*x35+(-0.024535)*x36+(-0.060786)*x37+0.12557*x38+(-0.6496)*x39+0.45225*x40+0.019798*x41+0.64791;if(a22<0)a22=a22*0.05;var a23=(-0.0070618)*x0+(-0.33926)*x1+0.014048*x2+0.022188*x3+0.19212*x4+(-0.31166)*x5+(-0.00076285)*x6+(-0.26793)*x7+0.074995*x8+0.055159*x9+0.43112*x10+(-0.17221)*x11+(-0.057021)*x12+0.05522*x13+0.2129*x14+(-0.00029052)*x15+0.79833*x16+0.15172*x17+(-0.03483)*x18+0.66696*x19+(-0.21114)*x20+0.023048*x21+0.24701*x22+0.15896*x23+0.093695*x24+(-0.034997)*x25+(-0.20242)*x26+(-0.24531)*x27+0.29885*x28+(-0.061423)*x29+(-0.088173)*x30+0.062363*x31+(-0.026727)*x32+0.023838*x33+(-0.50628)*x34+(-0.1862)*x35+(-0.055809)*x36+(-0.56585)*x37+(-0.13949)*x38+(-0.16444)*x39+(-0.045935)*x40+(-0.033612)*x41+(-0.18232);if(a23<0)a23=a23*0.05;var a24=0.17467*x0+(-0.10305)*x1+0.033841*x2+(-0.043562)*x3+(-0.13953)*x4+0.041673*x5+0.17545*x6+(-0.1165)*x7+0.015802*x8+0.13466*x9+(-0.12934)*x10+0.014729*x11+0.3622*x12+0.046961*x13+(-0.18456)*x14+0.1988*x15+0.44208*x16+(-0.085568)*x17+(-0.21609)*x18+0.43217*x19+0.25637*x20+(-0.033571)*x21+(-0.10393)*x22+0.071684*x23+(-0.096823)*x24+(-0.18)*x25+(-0.34013)*x26+(-0.1178)*x27+(-0.14207)*x28+0.10902*x29+(-0.012306)*x30+0.24385*x31+(-0.085223)*x32+0.027028*x33+0.13154*x34+0.019349*x35+(-0.45719)*x36+0.047043*x37+0.0048603*x38+0.23856*x39+(-0.21888)*x40+0.86111*x41+(-2.1626);if(a24<0)a24=a24*0.05;var a25=(-0.008341)*x0+(-0.11233)*x1+0.016778*x2+(-0.011434)*x3+(-0.15002)*x4+0.090793*x5+(-0.0086218)*x6+(-0.062048)*x7+(-0.023338)*x8+(-0.0017299)*x9+(-0.073689)*x10+0.025228*x11+0.0053341*x12+0.045019*x13+(-0.14074)*x14+0.0043091*x15+(-0.074238)*x16+(-0.11012)*x17+(-0.0027691)*x18+0.087852*x19+0.033978*x20+(-0.00028515)*x21+(-0.20457)*x22+(-0.051793)*x23+(-2.6165)*x24+(-0.17188)*x25+0.17627*x26+(-0.16963)*x27+0.11363*x28+0.19261*x29+0.14267*x30+0.010764*x31+(-0.1987)*x32+(-0.0055858)*x33+(-0.49168)*x34+0.20809*x35+0.016655*x36+(-0.16016)*x37+0.1451*x38+0.13282*x39+(-0.14019)*x40+(-0.0011309)*x41+0.41893;if(a25<0)a25=a25*0.05;var a26=0.14082*x0+0.084767*x1+(-0.32121)*x2+(-0.11217)*x3+(-0.14444)*x4+(-0.17915)*x5+0.26985*x6+0.048452*x7+(-0.060223)*x8+(-0.049449)*x9+(-0.24911)*x10+(-0.073239)*x11+0.58713*x12+(-0.14611)*x13+(-0.0024838)*x14+(-0.74741)*x15+(-0.026087)*x16+(-0.053365)*x17+(-0.038135)*x18+0.1616*x19+0.25341*x20+0.036055*x21+0.011465*x22+0.13909*x23+(-0.038089)*x24+0.047915*x25+(-0.1636)*x26+0.25033*x27+0.20803*x28+(-0.20748)*x29+0.14534*x30+(-0.20823)*x31+0.071518*x32+(-0.9318)*x33+0.43206*x34+(-0.65159)*x35+(-0.1414)*x36+0.30227*x37+(-0.16626)*x38+(-0.051573)*x39+(-0.11456)*x40+0.23079*x41+0.11197;if(a26<0)a26=a26*0.05;var a27=(-0.010431)*x0+0.49848*x1+0.028103*x2+0.008498*x3+0.30923*x4+0.077954*x5+0.010695*x6+0.50222*x7+(-0.084507)*x8+(-0.0043759)*x9+0.34557*x10+0.068254*x11+0.0040665*x12+0.45774*x13+(-0.066665)*x14+(-0.024227)*x15+0.18235*x16+(-0.1794)*x17+(-0.0083608)*x18+0.10519*x19+0.012391*x20+(-0.0018318)*x21+(-0.024313)*x22+(-0.10739)*x23+0.3559*x24+(-0.091244)*x25+(-0.0015701)*x26+0.78829*x27+(-0.42574)*x28+(-0.042372)*x29+0.22873*x30+0.010057*x31+0.98993*x32+(-0.01318)*x33+0.032605*x34+0.43285*x35+0.0028337*x36+(-0.15843)*x37+0.030166*x38+0.7383*x39+1.2872*x40+(-0.00049226)*x41+(-0.70609);if(a27<0)a27=a27*0.05;var a28=(-0.020141)*x0+0.23388*x1+(-0.41837)*x2+0.032558*x3+(-0.0020012)*x4+(-0.47179)*x5+(-0.029513)*x6+0.1953*x7+(-0.22019)*x8+0.0073463*x9+(-0.29349)*x10+(-0.21234)*x11+(-0.045709)*x12+(-0.27928)*x13+(-0.27001)*x14+0.034988*x15+(-0.25106)*x16+(-0.82979)*x17+(-0.019832)*x18+0.015724*x19+0.079184*x20+0.014151*x21+0.13528*x22+0.29645*x23+0.28748*x24+(-0.1434)*x25+(-0.26385)*x26+0.46941*x27+(-0.42871)*x28+(-0.14658)*x29+(-0.086746)*x30+(-0.056382)*x31+0.035996*x32+0.048709*x33+0.41124*x34+(-0.64224)*x35+0.0049828*x36+0.75019*x37+(-0.41801)*x38+(-0.022065)*x39+(-0.013261)*x40+0.032297*x41+0.36518;if(a28<0)a28=a28*0.05;var a29=0.040661*x0+0.053938*x1+(-0.46622)*x2+(-0.014438)*x3+0.074711*x4+(-0.29369)*x5+0.03538*x6+0.026958*x7+(-0.37366)*x8+(-0.016172)*x9+(-0.014219)*x10+(-0.092658)*x11+(-0.013001)*x12+0.093211*x13+(-0.21361)*x14+(-0.0096017)*x15+1.0247*x16+0.037136*x17+(-0.0097829)*x18+0.67183*x19+0.15576*x20+0.011001*x21+0.1545*x22+0.3407*x23+(-0.25696)*x24+0.20975*x25+(-0.52113)*x26+(-0.99397)*x27+(-0.28428)*x28+0.17606*x29+0.31175*x30+0.009908*x31+(-0.071355)*x32+0.054927*x33+0.064231*x34+(-0.32056)*x35+0.0064403*x36+0.20678*x37+(-0.37455)*x38+(-0.084362)*x39+0.086268*x40+(-0.024634)*x41+0.46271;if(a29<0)a29=a29*0.05;var a30=0.010378*x0+(-0.31217)*x1+0.033571*x2+(-0.00010654)*x3+(-0.27172)*x4+0.093487*x5+0.025931*x6+(-0.011009)*x7+0.01586*x8+0.0065277*x9+0.20569*x10+(-0.11805)*x11+0.016543*x12+0.2402*x13+(-0.1699)*x14+(-0.048124)*x15+(-0.021317)*x16+0.18361*x17+0.011325*x18+0.10494*x19+(-0.01969)*x20+(-0.0015048)*x21+(-0.12787)*x22+(-0.06143)*x23+(-0.56116)*x24+0.12403*x25+0.17782*x26+(-0.010513)*x27+0.21728*x28+(-0.12115)*x29+0.016443*x30+(-0.037306)*x31+(-0.26642)*x32+(-0.027852)*x33+(-1.7607)*x34+0.017369*x35+(-0.020961)*x36+(-1.1302)*x37+0.29684*x38+(-0.24175)*x39+0.35798*x40+0.0015401*x41+0.50249;if(a30<0)a30=a30*0.05;var a31=(-0.018183)*x0+(-0.27327)*x1+0.097299*x2+0.027835*x3+(-0.068549)*x4+0.74767*x5+(-0.0020525)*x6+(-0.18754)*x7+(-0.32679)*x8+0.037672*x9+(-0.045159)*x10+0.59615*x11+0.011352*x12+(-0.33539)*x13+0.08109*x14+0.054712*x15+0.11004*x16+0.052886*x17+(-0.0082744)*x18+0.34625*x19+(-0.19679)*x20+0.0060291*x21+0.19309*x22+(-0.13538)*x23+0.020614*x24+(-0.22141)*x25+0.30582*x26+(-0.36724)*x27+(-0.057669)*x28+(-0.022452)*x29+(-0.29421)*x30+(-0.067366)*x31+(-0.32073)*x32+(-0.030657)*x33+(-0.20033)*x34+1.4156*x35+0.031954*x36+(-0.038849)*x37+0.29222*x38+0.14668*x39+(-0.2762)*x40+0.015895*x41+(-0.67819);if(a31<0)a31=a31*0.05;var a32=(-0.078408)*x0+0.024799*x1+0.32157*x2+0.067052*x3+0.0026726*x4+0.32933*x5+(-0.064699)*x6+(-0.040801)*x7+0.1062*x8+0.032575*x9+(-0.12178)*x10+0.19795*x11+(-0.015261)*x12+(-0.20497)*x13+0.083799*x14+(-0.04765)*x15+0.3693*x16+0.32577*x17+(-0.011109)*x18+(-0.58435)*x19+0.26817*x20+0.033955*x21+(-0.15988)*x22+(-0.26219)*x23+0.37002*x24+0.0076557*x25+0.3806*x26+0.16174*x27+0.26602*x28+(-0.38264)*x29+(-0.25326)*x30+0.070608*x31+0.026729*x32+(-0.016595)*x33+(-0.15765)*x34+0.68298*x35+0.037796*x36+0.19395*x37+0.13485*x38+0.033328*x39+0.16038*x40+0.038482*x41+(-0.2053);if(a32<0)a32=a32*0.05;var a33=0.0086428*x0+(-0.024694)*x1+(-0.34883)*x2+0.029183*x3+0.38034*x4+(-0.26153)*x5+(-0.0043714)*x6+(-0.00488)*x7+(-0.27371)*x8+0.033693*x9+0.21968*x10+(-0.091855)*x11+(-0.013086)*x12+0.020545*x13+(-0.012105)*x14+(-0.013833)*x15+0.68643*x16+0.94976*x17+(-0.022114)*x18+(-0.19314)*x19+(-0.40324)*x20+0.014271*x21+0.59669*x22+0.065023*x23+0.20404*x24+0.12635*x25+(-0.19767)*x26+0.20508*x27+0.33517*x28+(-0.25705)*x29+(-0.022331)*x30+0.023791*x31+0.3743*x32+(-0.0070855)*x33+(-0.31904)*x34+(-0.087026)*x35+(-0.021339)*x36+0.36092*x37+(-0.20063)*x38+(-0.14843)*x39+0.43955*x40+(-0.0055649)*x41+(-0.27611);if(a33<0)a33=a33*0.05;var a34=(-0.14925)*x0+0.024058*x1+(-0.041857)*x2+(-0.048532)*x3+0.12665*x4+(-0.18784)*x5+0.075445*x6+(-0.042767)*x7+0.086079*x8+0.32143*x9+(-0.064044)*x10+(-0.14108)*x11+0.31846*x12+(-0.13351)*x13+(-0.1696)*x14+(-0.044711)*x15+0.030956*x16+(-0.029377)*x17+0.085918*x18+(-0.025703)*x19+0.011245*x20+(-0.047661)*x21+(-0.045316)*x22+0.049342*x23+0.24575*x24+0.0034592*x25+(-0.083596)*x26+0.031951*x27+(-0.047583)*x28+0.027317*x29+(-0.076344)*x30+(-0.63019)*x31+0.0019604*x32+(-1.5485)*x33+0.39682*x34+(-0.47798)*x35+(-0.92827)*x36+0.51002*x37+(-0.075966)*x38+(-0.22799)*x39+(-0.061152)*x40+0.30575*x41+0.2145;if(a34<0)a34=a34*0.05;var a35=(-0.1727)*x0+(-0.089404)*x1+(-0.0062956)*x2+0.02162*x3+(-0.15008)*x4+0.085068*x5+(-0.18251)*x6+(-0.10631)*x7+(-0.0083716)*x8+(-0.13675)*x9+(-0.15262)*x10+0.070208*x11+(-0.33379)*x12+(-0.0069189)*x13+(-0.15404)*x14+(-0.18247)*x15+0.35227*x16+(-0.076062)*x17+0.21094*x18+0.34087*x19+0.27129*x20+0.065946*x21+(-0.11071)*x22+0.048167*x23+(-0.19064)*x24+(-0.36599)*x25+(-0.44175)*x26+0.014784*x27+(-0.31224)*x28+0.021243*x29+(-0.21312)*x30+(-0.013178)*x31+(-0.10506)*x32+(-0.0058892)*x33+0.099323*x34+0.023649*x35+0.39159*x36+0.092501*x37+0.014112*x38+0.2086*x39+(-0.21485)*x40+(-0.9003)*x41+(-1.3669);if(a35<0)a35=a35*0.05;var a36=0.0015522*x0+(-0.14467)*x1+0.2749*x2+(-0.0028511)*x3+(-0.56461)*x4+(-0.15599)*x5+(-0.016401)*x6+(-0.093495)*x7+0.29848*x8+(-0.0076704)*x9+(-0.52662)*x10+(-0.25192)*x11+0.00068734*x12+(-0.21641)*x13+(-0.45551)*x14+0.076287*x15+(-0.86336)*x16+0.024545*x17+0.042218*x18+(-0.14547)*x19+(-0.14273)*x20+0.023743*x21+(-0.11769)*x22+0.019231*x23+(-0.45074)*x24+(-0.17675)*x25+0.1847*x26+(-0.15812)*x27+(-0.24759)*x28+0.11682*x29+0.60452*x30+(-0.055204)*x31+(-0.43595)*x32+(-0.0049403)*x33+(-0.24216)*x34+(-0.2021)*x35+0.0087221*x36+(-0.13744)*x37+0.052427*x38+0.12352*x39+(-0.61919)*x40+(-0.0062889)*x41+0.11536;if(a36<0)a36=a36*0.05;var a37=(-0.005424)*x0+(-0.39538)*x1+(-0.41567)*x2+0.023748*x3+0.088397*x4+(-0.060537)*x5+(-0.0075899)*x6+(-0.3673)*x7+(-0.42346)*x8+0.012195*x9+0.23467*x10+0.075723*x11+(-0.0098138)*x12+(-0.005913)*x13+0.022274*x14+(-0.011884)*x15+0.12492*x16+(-0.27078)*x17+(-0.018158)*x18+0.11663*x19+0.58712*x20+0.000046924*x21+0.026243*x22+0.037589*x23+(-0.19713)*x24+0.16424*x25+(-0.87089)*x26+(-1.5994)*x27+0.63135*x28+0.25309*x29+(-0.24642)*x30+0.01273*x31+(-1.2997)*x32+(-0.015316)*x33+(-0.11831)*x34+0.028215*x35+0.0023921*x36+(-0.24431)*x37+(-0.21536)*x38+0.045408*x39+(-0.34925)*x40+0.001345*x41+0.4821;if(a37<0)a37=a37*0.05;var a38=0.048214*x0+0.021222*x1+(-0.032841)*x2+0.41096*x3+0.091208*x4+(-0.026928)*x5+(-0.098603)*x6+(-0.020496)*x7+(-0.030034)*x8+0.24998*x9+0.052775*x10+(-0.075309)*x11+(-0.18399)*x12+0.0021403*x13+(-0.031114)*x14+(-0.60114)*x15+0.052406*x16+(-0.14172)*x17+(-0.33395)*x18+0.013567*x19+0.10919*x20+0.025414*x21+(-0.04603)*x22+0.011979*x23+0.10613*x24+(-0.13453)*x25+(-0.12064)*x26+(-0.16324)*x27+0.04574*x28+0.087237*x29+(-0.18659)*x30+0.62063*x31+0.17988*x32+0.83723*x33+0.03545*x34+(-0.013535)*x35+0.42186*x36+0.049268*x37+0.052712*x38+0.03735*x39+(-0.13976)*x40+0.050815*x41+(-0.081434);if(a38<0)a38=a38*0.05;var a39=0.011053*x0+0.32032*x1+0.1185*x2+(-0.041351)*x3+0.96646*x4+0.39522*x5+(-0.021971)*x6+0.10786*x7+0.028662*x8+(-0.029276)*x9+0.57808*x10+0.18932*x11+(-0.026224)*x12+(-0.12807)*x13+(-0.015134)*x14+(-0.035051)*x15+0.19294*x16+0.092268*x17+(-0.016512)*x18+0.14794*x19+(-0.21193)*x20+0.00032552*x21+0.045439*x22+(-0.11444)*x23+(-0.17247)*x24+0.00086511*x25+0.1082*x26+0.34589*x27+0.26288*x28+0.022923*x29+(-0.83819)*x30+(-0.0070565)*x31+1.2129*x32+0.019101*x33+1.3667*x34+0.15106*x35+(-0.026302)*x36+0.98199*x37+0.37461*x38+0.1217*x39+0.33056*x40+0.011996*x41+(-0.46214);if(a39<0)a39=a39*0.05;var b0=(-0.37873)*a0+(-0.27267)*a1+0.13493*a2+(-0.18228)*a3+(-0.053469)*a4+(-0.21243)*a5+(-0.22271)*a6+(-0.36424)*a7+0.045775*a8+0.45424*a9+(-0.25309)*a10+(-0.011859)*a11+(-0.26901)*a12+0.18501*a13+(-0.22031)*a14+(-0.15925)*a15+(-0.16537)*a16+(-0.17227)*a17+0.028188*a18+0.086856*a19+(-0.34931)*a20+(-0.27263)*a21+(-0.24586)*a22+0.41433*a23+0.073396*a24+(-0.26676)*a25+(-0.061605)*a26+(-0.04135)*a27+0.35185*a28+0.43465*a29+0.047557*a30+0.10727*a31+0.26738*a32+(-0.097547)*a33+(-0.29402)*a34+(-0.033604)*a35+(-0.21925)*a36+0.17243*a37+(-0.43456)*a38+(-1.1973)*a39+0.18983;if(b0<0)b0=b0*0.05;var b1=0.0000040404*a0+0.000018699*a1+(-0.00003524)*a2+0.000015999*a3+0.00012984*a4+8.5678e-7*a5+0.000003087*a6+(-0.0000059189)*a7+0.0000049785*a8+0.000049245*a9+(-0.0000031209)*a10+0.000041101*a11+0.0000012829*a12+0.000044416*a13+0.0000053557*a14+0.000029343*a15+(-0.000013003)*a16+(-0.000011396)*a17+0.000037791*a18+(-0.000019861)*a19+0.000070028*a20+0.000016259*a21+(-0.0000088612)*a22+0.00010313*a23+(-0.000026396)*a24+0.0000012111*a25+0.0000094755*a26+(-0.0000045902)*a27+(-0.000019403)*a28+(-0.0000077144)*a29+0.0000083246*a30+0.0001393*a31+0.0001273*a32+0.0000083754*a33+0.000056056*a34+(-0.0000035792)*a35+0.000014051*a36+0.00015798*a37+0.000015781*a38+0.000028369*a39+(-0.013964);if(b1<0)b1=b1*0.05;var b2=0.32322*a0+0.020956*a1+0.55944*a2+(-0.74795)*a3+0.34406*a4+(-0.062892)*a5+(-0.2185)*a6+0.3531*a7+0.54377*a8+0.50781*a9+(-0.069755)*a10+(-0.55231)*a11+(-0.58736)*a12+(-0.10141)*a13+(-0.15837)*a14+0.067891*a15+(-0.26253)*a16+0.033553*a17+0.0028089*a18+(-0.48191)*a19+0.4844*a20+0.24463*a21+0.022046*a22+(-0.54891)*a23+0.32457*a24+0.6028*a25+0.071041*a26+(-0.082346)*a27+0.31712*a28+0.10253*a29+(-0.24198)*a30+0.23401*a31+0.19617*a32+0.14305*a33+(-0.73815)*a34+0.088021*a35+(-0.21395)*a36+0.16665*a37+(-0.15697)*a38+0.57921*a39+(-0.30977);if(b2<0)b2=b2*0.05;var b3=(-0.52306)*a0+0.70523*a1+0.22986*a2+(-0.00073162)*a3+0.40711*a4+(-0.25478)*a5+0.073747*a6+(-0.029225)*a7+(-0.23122)*a8+0.22772*a9+0.224*a10+0.46806*a11+(-0.17022)*a12+0.019446*a13+(-0.012023)*a14+0.48532*a15+(-0.11766)*a16+(-0.12711)*a17+(-0.49425)*a18+(-0.037534)*a19+(-0.28754)*a20+(-0.009968)*a21+0.013582*a22+0.22348*a23+(-0.1152)*a24+(-0.18004)*a25+(-0.072032)*a26+0.097178*a27+0.31832*a28+0.32777*a29+0.080493*a30+0.024266*a31+(-0.047399)*a32+(-0.73732)*a33+0.024024*a34+(-0.24468)*a35+0.18327*a36+(-0.060593)*a37+(-0.12845)*a38+(-0.34205)*a39+(-0.27741);if(b3<0)b3=b3*0.05;var b4=0.50356*a0+(-0.55825)*a1+(-0.32789)*a2+0.049356*a3+(-0.35455)*a4+(-0.13225)*a5+(-0.31909)*a6+0.30123*a7+(-0.016381)*a8+(-0.22152)*a9+0.18807*a10+0.095145*a11+0.26847*a12+(-0.17236)*a13+(-0.32305)*a14+(-0.69541)*a15+0.075914*a16+(-0.2285)*a17+(-0.041795)*a18+0.067091*a19+(-0.25862)*a20+(-0.2132)*a21+(-0.20007)*a22+0.0031921*a23+(-0.38623)*a24+(-0.64592)*a25+0.012958*a26+(-0.84646)*a27+0.014491*a28+0.21511*a29+(-0.33601)*a30+0.35995*a31+(-0.25603)*a32+0.24772*a33+0.11203*a34+(-0.32511)*a35+0.25488*a36+(-1.0338)*a37+0.28322*a38+1.3186*a39+(-0.19829);if(b4<0)b4=b4*0.05;var b5=(-0.21012)*a0+(-0.20846)*a1+0.35022*a2+0.30678*a3+0.080548*a4+0.22628*a5+0.29591*a6+(-0.20755)*a7+(-0.37352)*a8+(-0.44785)*a9+(-0.32586)*a10+0.64207*a11+0.19859*a12+0.094577*a13+0.19319*a14+0.33541*a15+0.12074*a16+0.1136*a17+0.52761*a18+0.36434*a19+0.2564*a20+(-0.12291)*a21+0.57131*a22+0.079327*a23+(-0.028056)*a24+0.22242*a25+0.052186*a26+0.32954*a27+0.20451*a28+(-0.25009)*a29+0.31426*a30+(-0.4986)*a31+(-0.0058754)*a32+(-0.42203)*a33+0.45265*a34+0.22956*a35+0.59003*a36+0.35148*a37+0.43211*a38+(-0.79054)*a39+(-1.1101);if(b5<0)b5=b5*0.05;var b6=0.24903*a0+(-0.074232)*a1+0.19171*a2+0.43122*a3+(-0.46311)*a4+(-0.63009)*a5+(-0.020768)*a6+(-0.59948)*a7+(-0.53127)*a8+(-0.10557)*a9+0.27501*a10+0.17606*a11+0.28437*a12+(-0.15875)*a13+(-0.24648)*a14+0.17614*a15+0.11174*a16+(-0.60533)*a17+(-0.24888)*a18+0.34219*a19+(-0.68439)*a20+0.53614*a21+(-0.37388)*a22+(-0.50734)*a23+0.69037*a24+(-0.050722)*a25+(-0.079384)*a26+0.6254*a27+(-0.45761)*a28+0.53326*a29+0.71622*a30+(-0.70761)*a31+(-0.032905)*a32+0.39428*a33+0.48456*a34+0.67839*a35+(-0.095114)*a36+0.44857*a37+(-0.055324)*a38+(-0.084783)*a39+0.54974;if(b6<0)b6=b6*0.05;var b7=(-0.67516)*a0+(-0.74801)*a1+(-0.11489)*a2+0.28213*a3+(-0.33342)*a4+0.38774*a5+0.084554*a6+0.30129*a7+0.40153*a8+0.35678*a9+0.14978*a10+0.099837*a11+0.14915*a12+(-0.3291)*a13+(-0.0062798)*a14+(-0.13312)*a15+0.57334*a16+0.3554*a17+(-0.25466)*a18+0.12018*a19+0.063629*a20+(-0.072076)*a21+(-1.0248)*a22+(-0.14366)*a23+(-0.67859)*a24+(-0.0027116)*a25+0.59554*a26+(-0.4061)*a27+(-0.046856)*a28+0.068788*a29+0.51739*a30+0.41662*a31+(-0.5714)*a32+0.74318*a33+0.24868*a34+(-0.6052)*a35+(-0.39421)*a36+(-1.6086)*a37+0.13194*a38+(-0.46711)*a39+0.12242;if(b7<0)b7=b7*0.05;var b8=0.23956*a0+0.092304*a1+(-0.17738)*a2+(-0.62527)*a3+(-0.681)*a4+(-0.22724)*a5+0.25514*a6+(-0.47421)*a7+(-0.41062)*a8+(-0.23228)*a9+0.47056*a10+(-0.18416)*a11+(-0.031724)*a12+0.16789*a13+0.21585*a14+0.15571*a15+0.22524*a16+(-0.17444)*a17+(-0.1547)*a18+0.18897*a19+0.36966*a20+(-0.021973)*a21+(-0.31932)*a22+0.24245*a23+0.020178*a24+(-0.10698)*a25+0.25998*a26+0.12881*a27+0.44922*a28+(-0.28765)*a29+(-0.78982)*a30+(-0.0051249)*a31+(-0.026893)*a32+0.21428*a33+(-0.8219)*a34+(-0.0036585)*a35+(-0.035555)*a36+0.22054*a37+(-0.53613)*a38+(-0.23533)*a39+0.47447;if(b8<0)b8=b8*0.05;var b9=(-0.3912)*a0+0.35512*a1+(-0.19384)*a2+0.24748*a3+(-0.12847)*a4+0.37872*a5+(-1.0154)*a6+0.37616*a7+0.18691*a8+(-0.11311)*a9+(-0.13558)*a10+0.68103*a11+0.32242*a12+0.14924*a13+0.46818*a14+0.6988*a15+0.30116*a16+0.28022*a17+(-0.22437)*a18+0.45887*a19+(-0.1263)*a20+0.15309*a21+(-0.37741)*a22+0.11689*a23+0.55614*a24+0.84022*a25+0.11732*a26+0.78053*a27+(-0.49958)*a28+0.49483*a29+0.48507*a30+0.15619*a31+(-0.66889)*a32+0.25202*a33+0.33963*a34+0.79286*a35+(-0.35093)*a36+0.17969*a37+0.26972*a38+(-0.16032)*a39+0.14846;if(b9<0)b9=b9*0.05;var b10=(-0.0000043872)*a0+0.000054889*a1+0.0000096614*a2+0.000063853*a3+0.0002368*a4+(-0.0000053894)*a5+0.0000020519*a6+(-0.000026462)*a7+(-0.000016233)*a8+0.00010859*a9+(-0.000036156)*a10+0.000088201*a11+0.000013724*a12+0.00007895*a13+(-0.000042937)*a14+(-0.0000082805)*a15+0.000044235*a16+(-0.000029389)*a17+0.000075497*a18+0.0000014796*a19+0.0000077392*a20+0.000052765*a21+(-0.000021507)*a22+0.00012782*a23+(-0.000027194)*a24+(-0.0000030814)*a25+(-0.0000077044)*a26+(-0.000069694)*a27+(-0.0000053764)*a28+(-0.0000038131)*a29+0.00004406*a30+0.00027926*a31+0.00025315*a32+0.000015961*a33+0.000018571*a34+(-0.000041731)*a35+0.00001586*a36+0.00028086*a37+0.000030923*a38+0.000042118*a39+(-0.019654);if(b10<0)b10=b10*0.05;var b11=0.10663*a0+(-0.4555)*a1+0.30996*a2+0.321*a3+(-0.059993)*a4+0.11443*a5+0.84042*a6+0.60646*a7+(-0.5554)*a8+0.13966*a9+(-1.0097)*a10+0.040566*a11+0.34903*a12+0.24665*a13+0.51713*a14+(-0.31085)*a15+0.43421*a16+0.1066*a17+(-0.022476)*a18+0.055883*a19+(-0.42574)*a20+(-0.20113)*a21+(-0.84192)*a22+0.58129*a23+0.34572*a24+0.442*a25+0.32365*a26+(-0.61239)*a27+0.69196*a28+(-0.91037)*a29+(-0.65538)*a30+(-0.18323)*a31+0.061396*a32+(-0.26753)*a33+0.24085*a34+0.29162*a35+(-0.42847)*a36+(-0.58679)*a37+(-0.071591)*a38+0.22259*a39+0.51881;if(b11<0)b11=b11*0.05;var b12=(-0.011038)*a0+0.38035*a1+(-0.10634)*a2+(-0.69837)*a3+(-0.32643)*a4+(-0.11311)*a5+(-0.38463)*a6+0.38841*a7+(-0.52476)*a8+(-0.16695)*a9+0.035696*a10+0.27846*a11+(-0.089611)*a12+0.23854*a13+0.11297*a14+0.1567*a15+(-0.16512)*a16+(-0.11468)*a17+(-0.87352)*a18+(-0.079503)*a19+0.012186*a20+(-0.40396)*a21+(-0.34675)*a22+(-0.003462)*a23+(-0.059506)*a24+(-0.40354)*a25+(-0.28639)*a26+0.097016*a27+(-0.17924)*a28+0.051958*a29+(-1.078)*a30+(-0.38948)*a31+(-0.059626)*a32+(-0.004498)*a33+(-0.67946)*a34+0.023783*a35+(-0.16372)*a36+0.60924*a37+(-0.22314)*a38+0.4552*a39+0.23178;if(b12<0)b12=b12*0.05;var b13=(-0.10641)*a0+(-0.050998)*a1+0.055451*a2+(-0.069169)*a3+0.22842*a4+0.16259*a5+0.29501*a6+(-0.48829)*a7+(-0.049673)*a8+(-0.21769)*a9+(-0.016483)*a10+0.30672*a11+(-0.059802)*a12+(-0.423)*a13+(-0.52191)*a14+0.24936*a15+0.18921*a16+0.3541*a17+0.6835*a18+0.16365*a19+0.66696*a20+(-0.30462)*a21+(-0.071609)*a22+(-0.1322)*a23+0.27134*a24+0.4597*a25+0.23741*a26+0.328*a27+0.55084*a28+(-0.57135)*a29+0.10456*a30+0.050412*a31+0.56056*a32+0.085282*a33+(-0.21431)*a34+0.15675*a35+(-0.16766)*a36+(-0.00056585)*a37+(-0.43314)*a38+(-0.49389)*a39+(-0.067982);if(b13<0)b13=b13*0.05;var b14=(-0.44309)*a0+(-0.40943)*a1+(-0.20969)*a2+0.069816*a3+0.13674*a4+(-0.091752)*a5+(-0.4106)*a6+0.012476*a7+0.11444*a8+(-0.15385)*a9+(-0.49925)*a10+0.13391*a11+(-0.12567)*a12+0.18239*a13+(-0.34641)*a14+0.014051*a15+0.11425*a16+(-0.16736)*a17+(-0.65351)*a18+(-0.13478)*a19+0.025075*a20+(-0.40339)*a21+(-0.3332)*a22+0.095516*a23+(-0.25739)*a24+(-0.3314)*a25+0.079433*a26+(-0.32711)*a27+(-0.14738)*a28+0.68236*a29+(-0.028065)*a30+0.1471*a31+0.12002*a32+(-0.018296)*a33+0.1385*a34+(-0.28784)*a35+(-0.0086914)*a36+(-0.083715)*a37+0.049281*a38+0.038266*a39+0.077462;if(b14<0)b14=b14*0.05;var b15=0.45815*a0+0.0072117*a1+0.52698*a2+0.0043236*a3+(-0.29541)*a4+(-0.13982)*a5+0.62324*a6+(-0.06374)*a7+(-0.50934)*a8+(-0.12621)*a9+0.38757*a10+0.053868*a11+0.28815*a12+(-0.13946)*a13+(-0.014509)*a14+(-0.027234)*a15+0.066287*a16+(-0.2406)*a17+0.8803*a18+0.17577*a19+(-0.20883)*a20+0.15241*a21+0.090726*a22+(-0.4686)*a23+0.2308*a24+(-0.1253)*a25+(-0.27223)*a26+(-0.040438)*a27+0.44963*a28+(-0.92008)*a29+(-0.06242)*a30+(-0.1825)*a31+0.005731*a32+(-0.57354)*a33+0.13564*a34+0.4072*a35+(-0.026798)*a36+0.4328*a37+0.20433*a38+0.024381*a39+(-0.4814);if(b15<0)b15=b15*0.05;var b16=(-0.50854)*a0+0.16729*a1+(-0.3035)*a2+(-0.07973)*a3+0.1268*a4+(-0.56373)*a5+(-0.54582)*a6+(-0.28143)*a7+(-0.32368)*a8+(-0.48013)*a9+0.20695*a10+0.0033361*a11+(-0.32978)*a12+0.096519*a13+(-0.76236)*a14+(-0.46916)*a15+(-0.57692)*a16+(-0.67807)*a17+0.19221*a18+(-0.071397)*a19+0.50992*a20+(-0.31385)*a21+(-0.2458)*a22+0.032577*a23+(-0.24556)*a24+(-0.45389)*a25+(-0.43828)*a26+(-0.057871)*a27+0.050192*a28+0.035764*a29+(-0.21452)*a30+0.11671*a31+(-0.31461)*a32+0.079307*a33+(-0.0049398)*a34+(-0.082159)*a35+(-0.28751)*a36+(-0.23531)*a37+0.22718*a38+0.070107*a39+0.57546;if(b16<0)b16=b16*0.05;var b17=0.081742*a0+0.36245*a1+(-0.37129)*a2+(-0.31348)*a3+0.0087676*a4+(-0.35338)*a5+0.30168*a6+(-0.41139)*a7+0.03232*a8+0.039934*a9+0.39379*a10+0.19283*a11+(-0.13107)*a12+0.35781*a13+(-0.30471)*a14+0.014092*a15+(-0.26439)*a16+(-0.34515)*a17+(-0.64983)*a18+0.060705*a19+(-0.14199)*a20+(-0.27767)*a21+(-0.32495)*a22+(-0.2177)*a23+(-0.087611)*a24+(-0.61001)*a25+(-0.3291)*a26+0.0068675*a27+0.41414*a28+(-0.016098)*a29+(-0.23922)*a30+0.30692*a31+0.15076*a32+(-0.17831)*a33+(-0.22798)*a34+(-0.059706)*a35+(-0.3555)*a36+0.28387*a37+(-0.0099481)*a38+0.12004*a39+0.51145;if(b17<0)b17=b17*0.05;var b18=(-0.32379)*a0+(-0.2345)*a1+(-0.034536)*a2+(-0.11924)*a3+0.10023*a4+(-0.29211)*a5+(-0.50682)*a6+(-0.015014)*a7+(-0.2246)*a8+0.017512*a9+0.0067467*a10+0.32087*a11+(-0.055652)*a12+0.39125*a13+(-0.29347)*a14+(-0.15321)*a15+0.08522*a16+(-0.17168)*a17+0.17896*a18+(-0.20213)*a19+0.40595*a20+(-0.22536)*a21+(-0.22421)*a22+(-0.11077)*a23+(-0.27241)*a24+(-0.54912)*a25+(-0.10568)*a26+(-0.22731)*a27+0.15365*a28+0.30673*a29+(-0.19927)*a30+0.38614*a31+0.44185*a32+(-0.13648)*a33+0.0085043*a34+(-0.2713)*a35+(-0.3399)*a36+(-0.083816)*a37+0.13845*a38+(-0.17221)*a39+0.17733;if(b18<0)b18=b18*0.05;var b19=(-0.19215)*a0+0.32775*a1+0.1352*a2+(-0.0076804)*a3+(-0.49746)*a4+0.57035*a5+(-0.65954)*a6+(-0.1127)*a7+(-0.13812)*a8+0.24328*a9+(-0.11309)*a10+(-0.017761)*a11+0.47725*a12+0.2759*a13+(-0.22395)*a14+0.3765*a15+0.3521*a16+0.61396*a17+(-0.078779)*a18+0.24175*a19+(-0.2434)*a20+0.17436*a21+(-0.83886)*a22+0.33167*a23+(-0.054562)*a24+0.54656*a25+0.25094*a26+0.91278*a27+(-0.85129)*a28+0.26606*a29+(-0.17782)*a30+(-0.42002)*a31+(-0.12387)*a32+0.10194*a33+(-0.0562)*a34+0.01062*a35+0.80853*a36+0.70359*a37+(-0.098471)*a38+(-0.12734)*a39+0.68114;if(b19<0)b19=b19*0.05;var c0=1.5476*b0+0.00003036*b1+(-1.915)*b2+1.2996*b3+2.3314*b4+1.9243*b5+(-2.2451)*b6+2.7577*b7+1.8012*b8+(-2.1416)*b9+0.00041369*b10+(-2.3417)*b11+2.0196*b12+(-1.4715)*b13+1.1319*b14+1.9366*b15+1.6298*b16+1.2052*b17+1.1534*b18+(-2.0627)*b19+(-0.8343);return 1/(1+Math.exp(-c0));};

Object.assign(P,{"nR":100,"nBurst":180});
