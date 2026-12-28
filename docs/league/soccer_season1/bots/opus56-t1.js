var RocketBotModule = (function () {
"use strict";
var R = 91.25, G = -650, DT = 1 / 30, PI = Math.PI;
var sqrt = Math.sqrt, abs = Math.abs, atan2 = Math.atan2, sin = Math.sin, cos = Math.cos, rnd = Math.random;
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function hyp(a, b) { return sqrt(a * a + b * b); }

// ---------------------------------------------------------------- ball model
var N = 150;
var BX = new Float64Array(N + 1), BY = new Float64Array(N + 1), BZ = new Float64Array(N + 1);
var BVX = new Float64Array(N + 1), BVY = new Float64Array(N + 1), BVZ = new Float64Array(N + 1);
var BWX = new Float64Array(N + 1), BWY = new Float64Array(N + 1), BWZ = new Float64Array(N + 1);
var bx = 0, by = 0, bz = 0, vx = 0, vy = 0, vz = 0, wx = 0, wy = 0, wz = 0;
var goalK = 0, goalSide = 0; // predicted goal slice

function bounce(nx, ny, nz, pen) {
  bx += nx * pen; by += ny * pen; bz += nz * pen;
  var vn = vx * nx + vy * ny + vz * nz;
  if (vn >= 0) return;
  // slip at contact: v + w x (-R n)
  var sx = vx - vn * nx - R * (wy * nz - wz * ny);
  var sy = vy - vn * ny - R * (wz * nx - wx * nz);
  var sz = vz - vn * nz - R * (wx * ny - wy * nx);
  var s = sqrt(sx * sx + sy * sy + sz * sz);
  var e = vn < -25 ? 1.6 : 1.0;
  vx -= e * vn * nx; vy -= e * vn * ny; vz -= e * vn * nz;
  if (s > 0.01) {
    var m = s * 0.285714, cap = -0.35 * e * vn;
    if (m > cap) m = cap;
    var k = -m / s, tx = sx * k, ty = sy * k, tz = sz * k;
    vx += tx; vy += ty; vz += tz;
    k = -1 / (0.4 * R);
    wx += k * (ny * tz - nz * ty); wy += k * (nz * tx - nx * tz); wz += k * (nx * ty - ny * tx);
  }
}
function collide() {
  var ax = bx < 0 ? -bx : bx, ay = by < 0 ? -by : by, sx = bx < 0 ? -1 : 1, sy = by < 0 ? -1 : 1;
  var low = bz < 256, high = bz > 1792;
  if (ax < 3840 && ay < 4864 && ax + ay < 7700) {
    if (bz < R) bounce(0, 0, 1, R - bz); else if (bz > 2048 - R) bounce(0, 0, -1, bz - 2048 + R);
    return;
  }
  var i, d, nx, ny, u, w, q;
  for (i = 0; i < 3; i++) {
    if (i === 0) { d = 4096 - ax; nx = -sx; ny = 0; }
    else if (i === 1) {
      d = 5120 - ay; nx = 0; ny = -sy;
      if (d < 256 && ax < 892.755 && bz < 642.775) {
        // goal mouth: posts and crossbar edges
        if (d > 0) {
          u = 892.755 - ax;
          if (u < R) { q = hyp(u, d); if (q < R && q > 1) bounce(-sx * u / q, -sy * d / q, 0, R - q); }
          w = 642.775 - bz;
          if (w < R) { q = hyp(w, d); if (q < R && q > 1) bounce(0, -sy * d / q, -w / q, R - q); }
        } else {
          if (892.755 - ax < R) bounce(-sx, 0, 0, R - 892.755 + ax);
          if (642.775 - bz < R) bounce(0, 0, -1, R - 642.775 + bz);
        }
        continue;
      }
    } else { d = (8064 - ax - ay) * 0.70710678; nx = -sx * 0.70710678; ny = -sy * 0.70710678; }
    if (d < 256) {
      if (low) {
        u = 256 - d; w = 256 - bz; q = hyp(u, w);
        if (q > 256 - R) bounce(nx * u / q, ny * u / q, w / q, q - 256 + R);
      } else if (high) {
        u = 256 - d; w = bz - 1792; q = hyp(u, w);
        if (q > 256 - R) bounce(nx * u / q, ny * u / q, -w / q, q - 256 + R);
      } else if (d < R) bounce(nx, ny, 0, R - d);
    }
  }
  if (bz < R) bounce(0, 0, 1, R - bz); else if (bz > 2048 - R) bounce(0, 0, -1, bz - 2048 + R);
}
function ballStep(dt) {
  vz += G * dt;
  var f = 1 - 0.0305 * dt; vx *= f; vy *= f; vz *= f;
  bx += vx * dt; by += vy * dt; bz += vz * dt;
  if (bz < R || bz > 1700 || bx > 3840 || bx < -3840 || by > 4864 || by < -4864 || bx + by > 7700 || bx + by < -7700 || bx - by > 7700 || by - bx > 7700) collide();
}
function predict(b) {
  bx = b.pos[0]; by = b.pos[1]; bz = b.pos[2]; vx = b.vel[0]; vy = b.vel[1]; vz = b.vel[2];
  wx = b.ang_vel[0]; wy = b.ang_vel[1]; wz = b.ang_vel[2];
  goalK = 0; goalSide = 0;
  for (var k = 0; k <= N; k++) {
    BX[k] = bx; BY[k] = by; BZ[k] = bz; BVX[k] = vx; BVY[k] = vy; BVZ[k] = vz; BWX[k] = wx; BWY[k] = wy; BWZ[k] = wz;
    if (goalK) continue;
    ballStep(DT / 2); ballStep(DT / 2);
    if (by > 5215) { goalK = k + 1; goalSide = 1; } else if (by < -5215) { goalK = k + 1; goalSide = -1; }
  }
}

// ---------------------------------------------------------------- car model tables
var KAP = new Float64Array(60), THR = new Float64Array(60);
(function () {
  var a = [[0, .0069], [500, .00398], [1000, .00235], [1500, .001375], [1750, .0011], [2300, .00088], [3000, .0008]];
  for (var i = 0; i < 60; i++) {
    var v = i * 50, j = 0; while (j < 5 && a[j + 1][0] < v) j++;
    KAP[i] = a[j][1] + (a[j + 1][1] - a[j][1]) * (v - a[j][0]) / (a[j + 1][0] - a[j][0]);
    THR[i] = v < 1400 ? 1600 - v * (1440 / 1400) : v < 1410 ? 160 : 0;
  }
})();

// Contact: car pose (cp, f, r, u, cv, cw) against ball state in globals (bx..). Returns true and updates the ball velocity.
var F = [1, 0, 0], RR = [0, 1, 0], U = [0, 0, 1];
var px = 0, py = 0, pz = 0, cvx = 0, cvy = 0, cvz = 0, cwx = 0, cwy = 0, cwz = 0;
var fx = 1, fy = 0, fz = 0, rx = 0, ry = 1, rz = 0, ux = 0, uy = 0, uz = 1;
function hitTest() {
  var dx = bx - px, dy = by - py, dz = bz - pz;
  var lx = dx * fx + dy * fy + dz * fz - 13.88, ly = dx * rx + dy * ry + dz * rz, lz = dx * ux + dy * uy + dz * uz - 20.75;
  var qx = lx > 60.25 ? 60.25 : lx < -60.25 ? -60.25 : lx, qy = ly > 43.33 ? 43.33 : ly < -43.33 ? -43.33 : ly, qz = lz > 19.33 ? 19.33 : lz < -19.33 ? -19.33 : lz;
  var ex = lx - qx, ey = ly - qy, ez = lz - qz, d2 = ex * ex + ey * ey + ez * ez;
  if (d2 > R * R) return false;
  var d = sqrt(d2); if (d < 1) return false;
  ex /= d; ey /= d; ez /= d;
  var nx = ex * fx + ey * rx + ez * ux, ny = ex * fy + ey * ry + ez * uy, nz = ex * fz + ey * rz + ez * uz;
  qx += 13.88; qz += 20.75;
  var cx = qx * fx + qy * rx + qz * ux, cy = qx * fy + qy * ry + qz * uy, cz = qx * fz + qy * rz + qz * uz;
  // relative contact velocity ball - car
  var sx = vx - R * (wy * nz - wz * ny) - (cvx + cwy * cz - cwz * cy);
  var sy = vy - R * (wz * nx - wx * nz) - (cvy + cwz * cx - cwx * cz);
  var sz = vz - R * (wx * ny - wy * nx) - (cvz + cwx * cy - cwy * cx);
  var vn = sx * nx + sy * ny + sz * nz;
  // psyonix extra impulse from pre-hit velocities
  var hx = dx, hy = dy, hz = dz * 0.35, q = 1 / sqrt(hx * hx + hy * hy + hz * hz); hx *= q; hy *= q; hz *= q;
  q = 0.35 * (hx * fx + hy * fy + hz * fz); hx -= q * fx; hy -= q * fy; hz -= q * fz;
  q = 1 / sqrt(hx * hx + hy * hy + hz * hz); hx *= q; hy *= q; hz *= q;
  var ax = vx - cvx, ay = vy - cvy, az = vz - cvz, rs = sqrt(ax * ax + ay * ay + az * az);
  if (rs > 4600) rs = 4600;
  var c = rs < 500 ? 0.65 : rs < 2300 ? 0.65 - (rs - 500) * 0.1 / 1800 : 0.55 - (rs - 2300) * 0.25 / 2300;
  c *= rs;
  if (vn < 0) {
    // local r x n for angular effective mass
    var gx = qy * ez - qz * ey, gy = qz * ex - qx * ez, gz = qx * ey - qy * ex;
    var kn = 1 / 30 + 1 / 180 + gx * gx / 135200 + gy * gy / 240300 + gz * gz / 330600;
    var jn = -vn / kn;
    sx -= vn * nx; sy -= vn * ny; sz -= vn * nz;
    var s = sqrt(sx * sx + sy * sy + sz * sz);
    vx += jn * nx / 30; vy += jn * ny / 30; vz += jn * nz / 30;
    if (s > 1) {
      var jt = s / (3.5 / 30 + 1 / 180 + 0.004); if (jt > 2 * jn) jt = 2 * jn;
      var k = -jt / s / 30, tx = sx * k, ty = sy * k, tz = sz * k;
      vx += tx; vy += ty; vz += tz;
      k = -1 / (0.4 * R);
      wx += k * (ny * tz - nz * ty); wy += k * (nz * tx - nx * tz); wz += k * (nx * ty - ny * tx);
    }
  }
  vx += hx * c; vy += hy * c; vz += hz * c;
  return true;
}

// ---------------------------------------------------------------- state
var cars = [], me = null, mates = [], opps = [], tick = 0, sgn = 1, now = 0;
var out = { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
var label = "";
var pads = [];
var mem = null;
function newMem() {
  return { attacker: 0, second: 0, last: 0, plan: null, jumpT: -9, dodgeT: -9, jumping: false, air: null, flip: null, lastTick: -1, kick: null, padId: -1, hf: null, rev: 0, stuck: 0, lastThr: 0 };
}
function norm(o) {
  sgn = o.my_team === "blue" ? 1 : -1;
  var s = sgn, i, c, k;
  cars = []; mates = []; opps = [];
  for (i = 0; i < o.cars.length; i++) {
    c = o.cars[i];
    k = {
      id: c.id, mine: c.team === o.my_team, x: c.pos[0] * s, y: c.pos[1] * s, z: c.pos[2],
      vx: c.vel[0] * s, vy: c.vel[1] * s, vz: c.vel[2], wx: c.ang_vel[0] * s, wy: c.ang_vel[1] * s, wz: c.ang_vel[2],
      fx: c.forward[0] * s, fy: c.forward[1] * s, fz: c.forward[2], rx: c.right[0] * s, ry: c.right[1] * s, rz: c.right[2],
      ux: c.up[0] * s, uy: c.up[1] * s, uz: c.up[2], boost: c.boost, ground: c.on_ground, flip: c.has_flip, demo: c.is_demoed, dt: c.demo_timer || 0,
      eta: 99, etaK: N, v: 0, sp: 0
    };
    k.v = k.vx * k.fx + k.vy * k.fy + k.vz * k.fz; k.sp = hyp(k.vx, k.vy);
    cars.push(k); (k.mine ? mates : opps).push(k);
    if (c.id === o.my_car_id) me = k;
  }
  mates.sort(function (a, b) { return a.id - b.id; });
  var b = o.ball;
  return { pos: [b.pos[0] * s, b.pos[1] * s, b.pos[2]], vel: [b.vel[0] * s, b.vel[1] * s, b.vel[2]], ang_vel: [b.ang_vel[0] * s, b.ang_vel[1] * s, b.ang_vel[2]] };
}

// earliest intercept estimate
function computeEta(c) {
  if (c.demo) { c.eta = c.dt + 3.5; c.etaK = N; return; }
  var t0 = 0, x = c.x, y = c.y, v, bst = c.boost, dist = 0, k;
  if (!c.ground && c.z > 60) {
    t0 = (c.vz + sqrt(c.vz * c.vz + 1300 * (c.z - 17))) / 650; x += c.vx * t0 * 0.8; y += c.vy * t0 * 0.8; t0 += 0.1;
  }
  var hx = c.fx, hy = c.fy, h = hyp(hx, hy);
  if (c.uz < 0.5 && c.ground) { hx = 0; hy = 0; t0 += c.z / 1500; } else if (h > 0.1) { hx /= h; hy /= h; }
  v = c.v; if (v < 0) v = v * 0.3;
  var kstart = (t0 * 30) | 0, late = 1e9; c.bk = goalK ? goalK - 1 : N;
  for (k = 2; k <= N; k += 2) {
    if (k > kstart) {
      var a = v < 0 ? 3000 : THR[(v / 50) | 0];
      if (bst > 0 && v < 2290) { a += 991.67; bst -= 2.2222; }
      v += a / 15; if (v > 2300) v = 2300;
      dist += v / 15;
    }
    if (goalK && k > goalK) break;
    var dx = BX[k] - x, dy = BY[k] - y, d = hyp(dx, dy), z = BZ[k];
    var ca = d > 1 ? (dx * hx + dy * hy) / d : 1;
    var need = d - 140 + (1 - ca) * (330 + 0.12 * abs(v));
    if (dist < need) { var lt = (need - dist) / 1500 + (z > 250 ? (z - 250) / 500 : 0); if (lt < late) { late = lt; c.bk = k; } continue; }
    var t = k / 30;
    if (z > 140) {
      var tm = z < 330 ? 0.2 + (z - 140) / 420 : (c.boost < 15 ? 99 : 0.55 + z / 850);
      if (t < t0 + tm) continue;
    }
    c.eta = t; c.etaK = k; return;
  }
  c.eta = 5.2 + hyp(BX[N] - x, BY[N] - y) / 2000; c.etaK = goalK ? goalK - 1 : N;
}

// ---------------------------------------------------------------- outcome value
var tcHit = 0;
function oppBlock(x, y, z, t) {
  // probability that some opponent is in place at time t
  var best = 0, i, c, m;
  for (i = 0; i < opps.length; i++) {
    c = opps[i]; if (c.demo) continue;
    m = hyp(x - c.x - c.vx * 0.3, y - c.y - c.vy * 0.3) - 170;
    m = t - 0.15 - (m > 0 ? m / 1500 : 0) - (z > 200 ? (z - 200) / 600 : 0);
    m = 0.5 + m * 1.3;
    if (m > best) best = m;
  }
  return best > 1 ? 1 : best;
}
function valueAfter(tc) {
  // ball in globals just after contact at time tc
  var i, t = 0, blk = 0, st = 1 / 20, b, sx = bx, sy = by, P = 0, crossed = false, e = -99, ex, m, sg;
  for (i = 0; i < 56; i++) {
    ballStep(st); t += st;
    if (!crossed && by > 5010) {
      crossed = true;
      sg = 50 + 0.075 * hyp(bx - sx, by - sy);
      ex = bx < 0 ? -bx : bx;
      m = 800 - ex; if (bz > 400) { ex = 551 - bz; if (ex < m) m = ex; }
      P = clamp(0.5 + 0.5 * m / sg, 0, 1);
      if (P <= 0) { if (e > -90) return e; }
      else { b = 10 - 7.5 * blk - 0.4 * t; if (e < -90) e = fieldVal(bx, 4600, tc + t); return e + (b - e) * P; }
    }
    if (by > 5215) return 10 - 7.5 * blk - 0.4 * t;
    if (by < -5215) return -14 + t;
    if ((i & 3) === 3 && by > 1500 && blk < 1) { b = oppBlock(bx, by, bz, tc + t); if (b > blk) blk = b; }
    if (i === 35) e = fieldVal(bx, by, tc + t);
  }
  return e;
}
function fieldVal(x, y, t) {
  var v = 2.6 * y / 5120, ax = abs(x);
  if (y > 2500) v += 0.9 * clamp(1 - ax / 3000, 0, 1) * (y - 2500) / 2600;
  if (y < -1500) v -= 1.8 * clamp(1 - ax / 3200, 0, 1) * (-y - 1500) / 3600;
  // possession
  var bm = 9e9, bo = 9e9, i, c, d;
  for (i = 0; i < cars.length; i++) {
    c = cars[i]; if (c.demo) continue;
    d = hyp(x - c.x - c.vx * 0.5, y - c.y - c.vy * 0.5);
    if (c.mine) { if (c !== me) { if (c.y > y) d += 500; if (d < bm) bm = d; } else { d += 700; if (d < bm) bm = d; } }
    else { if (c.y < y) d += 500; if (d < bo) bo = d; }
  }
  return v + clamp((bo - bm) / 2500, -0.6, 0.6);
}

// ---------------------------------------------------------------- approach controller (shared by rollouts and real driving)
var cS = 0, cT = 0, cB = false, OFF = 150;
function approach(x, y, hx, hy, v, tau, gx, gy, phx, phy, sm) {
  var cx = gx - phx * OFF, cy = gy - phy * OFF;
  var dx = cx - x, dy = cy - y, d = hyp(dx, dy);
  var along = dx * phx + dy * phy;
  var s = d * sm; if (s > 1100) s = 1100;
  if (along > 0 && d < 260) s = 0;
  var tx, ty;
  if (s === 0) { tx = gx - x; ty = gy - y; } else { tx = dx - phx * s; ty = dy - phy * s; }
  var ca = tx * hx + ty * hy, sa = hx * ty - hy * tx;
  var a = atan2(sa, ca);
  cS = a * 3.2; if (cS > 1) cS = 1; else if (cS < -1) cS = -1;
  var path = d * (1 + 0.12 * abs(a)) + (d > 1 ? (1 - along / d) * 0.12 * d : 0);
  var vd = tau > 0.034 ? path / tau : 2300;
  if (abs(a) > 1.4 && d < 900 && vd > 900) vd = 900;
  if (vd > 2300) vd = 2300;
  var dv = vd - v;
  cB = false;
  if (dv > 0) { cT = 1; if ((dv > 220 || (v > 1350 && dv > 20)) && abs(a) < 1.0) cB = true; }
  else if (dv < -350) cT = -1; else if (dv < -60) cT = 0; else cT = v > 1400 ? 1 : 0.3;
}

// rotate the pose by angle a around axis (kx,ky,kz)
function rotPose(kx, ky, kz, a) {
  var c = cos(a), s = sin(a), q = 1 - c, d, x, y, z;
  d = (kx * fx + ky * fy + kz * fz) * q; x = fx * c + (ky * fz - kz * fy) * s + kx * d; y = fy * c + (kz * fx - kx * fz) * s + ky * d; z = fz * c + (kx * fy - ky * fx) * s + kz * d; fx = x; fy = y; fz = z;
  d = (kx * ux + ky * uy + kz * uz) * q; x = ux * c + (ky * uz - kz * uy) * s + kx * d; y = uy * c + (kz * ux - kx * uz) * s + ky * d; z = uz * c + (kx * uy - ky * ux) * s + kz * d; ux = x; uy = y; uz = z;
  rx = uy * fz - uz * fy; ry = uz * fx - ux * fz; rz = ux * fy - uy * fx;
}
function loadMe() {
  px = me.x; py = me.y; pz = me.z; cvx = me.vx; cvy = me.vy; cvz = me.vz; cwx = me.wx; cwy = me.wy; cwz = me.wz;
  fx = me.fx; fy = me.fy; fz = me.fz; rx = me.rx; ry = me.ry; rz = me.rz; ux = me.ux; uy = me.uy; uz = me.uz;
}
function loadBall(t) {
  var k = t * 30, i = k | 0; if (i >= N) i = N - 1; var f = k - i, g = 1 - f;
  bx = BX[i] * g + BX[i + 1] * f; by = BY[i] * g + BY[i + 1] * f; bz = BZ[i] * g + BZ[i + 1] * f;
  vx = BVX[i]; vy = BVY[i]; vz = BVZ[i]; wx = BWX[i]; wy = BWY[i]; wz = BWZ[i];
}
var dodgeAxX = 0, dodgeAxY = 0;
function applyDodge(ang) {
  // ang: direction relative to car heading (right positive)
  var h = hyp(fx, fy) || 1, hx = fx / h, hy = fy / h;
  var fs = cvx * hx + cvy * hy, dx = cos(ang), dy = sin(ang), ra = abs(fs) / 2300;
  var back = abs(fs) < 100 ? dx < 0 : (dx >= 0) !== (fs >= 0);
  var ix = 500 * dx * (back ? 1.0667 * (1 + 1.5 * ra) : 1), iy = 500 * dy * (1 + 0.9 * ra);
  cvx += ix * hx - iy * hy; cvy += ix * hy + iy * hx;
  // rotation axis: forward dodge pitches nose down => +right axis; right dodge rolls right => -(-fwd)
  var wxx = dx * -hy + dy * -hx * -1, wyy = dx * hx + dy * hy; // right=(-hy,hx); forward=(hx,hy)
  dodgeAxX = dx * -hy - dy * hx; dodgeAxY = dx * hx - dy * hy;
  cwx = dodgeAxX * 5.5; cwy = dodgeAxY * 5.5; cwz = 0;
}

// Rollout. mode 0 drive, 1 jump+dodge, 2 jump only, 3 double jump, 4 aerial
// p: {tk, phi, mode, tj (jump time), td (dodge time), da (dodge angle offset)}; all times relative to now
var hitVal = 0, hitT = 0, boostUsed = 0;
function rollout(p, wantVal) {
  loadMe();
  var t = 0, bst = me.boost, tk = p.tk, ik = clamp(Math.round(tk * 30), 1, N), gx = BX[ik], gy = BY[ik], gz = BZ[ik];
  var phx = cos(p.phi), phy = sin(p.phi), ground = me.ground && me.uz > 0.7;
  var v = me.v, lat = me.vx * me.rx + me.vy * me.ry, h = hyp(fx, fy) || 1, hx = fx / h, hy = fy / h, w = me.wz;
  var mode = p.mode, tj = mode === 0 ? 99 : p.tj, td = mode === 1 || mode === 3 ? p.td : 99, jEnd = tj + 0.2, dodged = false, jumped = false;
  var end = tk + 0.35, sub, i, n, near, dx, dy, dz, d2, used = 0, k, acc, dt;
  if (!ground) { jumped = true; tj = -1; jEnd = mem.jumping && mem.lastJump && mem.dodgeT < 0 ? mem.jumpT + 0.2 - now : -1; if (jEnd > td - 0.034) jEnd = td - 0.034; }
  if (goalK && end > goalK / 30) end = goalK / 30;
  if (end > N / 30 - 0.1) end = N / 30 - 0.1;
  while (t < end) {
    if (!jumped && t >= tj - 0.001) {
      jumped = true; cvx = hx * v - hy * lat; cvy = hx * -0 + hy * v + hx * lat; cvz = 291.67; fx = hx; fy = hy; fz = 0; rx = -hy; ry = hx; rz = 0; ux = 0; uy = 0; uz = 1; pz = 17; cwx = 0; cwy = 0; cwz = 0; jEnd = t + 0.2; if (jEnd > td - 0.034) jEnd = td - 0.034;
    }
    if (!jumped) {
      approach(px, py, hx, hy, v, (mode ? tj - t + (tk - tj) : tk - t), gx, gy, phx, phy, p.sm);
      k = abs(v); var wt = v * KAP[(k / 50) | 0] * cS; w += (wt - w) * 0.33;
      acc = 0;
      if (cT > 0) acc = v < 0 ? 3500 : THR[(k / 50) | 0] * cT; else if (cT < 0) acc = -3500; else acc = v > 0 ? -525 : 525;
      if (cB && bst > 0) { acc += 991.67; bst -= 1.111; used += 1.111; }
      v += acc * DT; if (v > 2300) v = 2300;
      var a = w * DT, c = 1 - a * a / 2, s = a - a * a * a / 6, ohx = hx; hx = hx * c - hy * s; hy = ohx * s + hy * c;
      lat *= 0.72;
      cvx = hx * v - hy * lat; cvy = hy * v + hx * lat; cvz = 0; fx = hx; fy = hy; fz = 0; rx = -hy; ry = hx; rz = 0; ux = 0; uy = 0; uz = 1; pz = 17; cwx = 0; cwy = 0; cwz = w;
    } else {
      if (!dodged && t >= td - 0.001) {
        dodged = true;
        if (mode === 3) cvz += 291.67;
        else {
          loadBall(t); dx = bx - px; dy = by - py;
          var hh = hyp(fx, fy) || 1; applyDodge(atan2(fx * dy - fy * dx, fx * dx + fy * dy) + p.da);
        }
      }
    }
    i = t * 30 + 0.001 | 0; if (i > N) i = N;
    dx = BX[i] - px; dy = BY[i] - py; dz = BZ[i] - pz; d2 = dx * dx + dy * dy + dz * dz;
    near = 200 + (hyp(BVX[i] - cvx, BVY[i] - cvy) + abs(BVZ[i] - cvz)) * DT;
    n = d2 < near * near ? 4 : 1; dt = DT / n;
    for (sub = 0; sub < n; sub++) {
      if (jumped) {
        acc = t < jEnd ? 1458.33 + G : G;
        cvz += acc * dt; if (pz <= 17 && cvz < 0) { cvz = 0; pz = 17; if (t > tj + 0.3) return false; }
        if (dodged && mode === 1) rotPose(dodgeAxX, dodgeAxY, 0, 5.5 * dt);
      }
      px += cvx * dt; py += cvy * dt; pz += cvz * dt; t += dt;
      if (n > 1) {
        loadBall(t);
        if (hitTest()) {
          hitT = t; boostUsed = used;
          if (wantVal) { hitVal = valueAfter(t); }
          return true;
        }
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------- planning for the car that goes to the ball
var minOpp = 99;
function score(p) {
  if (!rollout(p, true)) { p.val = -99; return -99; }
  var v = hitVal - 0.9 * hitT - 0.01 * boostUsed;
  if (hitT > minOpp - 0.05) v -= clamp((hitT - minOpp + 0.05) * 3, 0, 2.2);
  p.val = v; p.th = hitT;
  return v;
}
function wrap(a) { while (a > PI) a -= 2 * PI; while (a < -PI) a += 2 * PI; return a; }
function jumpLead(z) {
  // time from take-off until the car centre is about right to strike a ball at height z
  var h = clamp(z - 75, 12, 232) , t;
  if (h < 74) t = (-291.67 + sqrt(291.67 * 291.67 + 2 * 808 * h)) / 808;
  else { var q = 453 * 453 - 1300 * (h - 74); t = 0.2 + (453 - sqrt(q > 0 ? q : 0)) / 650; }
  return t;
}
function randPlan() {
  var tk = me.eta + (rnd() < 0.55 ? rnd() * 0.35 : rnd() * 1.6) - 0.1;
  if (tk < 0.05) tk = 0.05;
  if (tk > 4.6) tk = 4.6;
  if (goalK && tk > goalK / 30) tk = goalK / 30 - 0.05 - rnd() * 0.2;
  var k = clamp(Math.round(tk * 30), 1, N), x = BX[k], y = BY[k], z = BZ[k], phi, q = rnd();
  if (q < 0.55) phi = atan2(5200 - y, (rnd() * 2 - 1) * 750 - x);
  else if (q < 0.8) phi = atan2(y - me.y, x - me.x) + (rnd() - 0.5) * 0.8;
  else phi = atan2(4000 - y, (rnd() < 0.5 ? -1 : 1) * 3500 - x);
  // compensate for the ball's own velocity
  if (rnd() < 0.6) { var tv = hyp(BVX[k], BVY[k]); if (tv > 100) { var ux1 = cos(phi) * 1900 - BVX[k] * 0.6, uy1 = sin(phi) * 1900 - BVY[k] * 0.6; phi = atan2(uy1, ux1); } }
  phi += (rnd() - 0.5) * 0.3;
  var mode = z > 330 ? 3 : z > 135 ? (rnd() < 0.6 ? 1 : rnd() < 0.5 ? 2 : 3) : rnd() < 0.5 ? 0 : 1;
  var lead = mode === 0 ? 0 : jumpLead(z) + (rnd() - 0.4) * 0.2, tj = 0, td = 0;
  if (mode === 3) { lead = clamp(0.35 + (z - 250) / 500, 0.3, 1.2) + (rnd() - 0.5) * 0.2; }
  if (mode === 1 && lead < 0.13) lead = 0.13;
  if (lead > tk) { tk = lead; }
  tj = tk - lead;
  td = mode === 3 ? tj + 0.24 : tk - rnd() * 0.14; if (mode === 1 && td < tj + 0.1) td = tj + 0.1;
  return { tk: tk, phi: phi, mode: mode, tj: tj, td: td, da: rnd() < 0.5 ? 0 : (rnd() - 0.5) * 0.9, val: -99, th: 0, sm: 0.3 + rnd() * 0.55 };
}
function mutate(p) {
  var g = rnd() < 0.5 ? 1 : 0.35, d = (rnd() - 0.5) * 0.25 * g;
  var q = { tk: p.tk + d, phi: p.phi + (rnd() - 0.5) * 0.4 * g, mode: p.mode, tj: p.tj + d, td: p.td + d, da: p.da + (rnd() - 0.5) * 0.4 * g, val: -99, th: 0, sm: clamp(p.sm + (rnd() - 0.5) * 0.3 * g, 0.1, 1) };
  if (rnd() < 0.4 && p.mode) q.tj += (rnd() - 0.5) * 0.12 * g;
  if (rnd() < 0.4 && p.mode === 1) q.td += (rnd() - 0.5) * 0.08;
  if (q.tk < 0.03) q.tk = 0.03; if (q.tj < 0) q.tj = 0; if (q.tk > 4.7) q.tk = 4.7;
  if (q.td < q.tj + 0.07) q.td = q.tj + 0.07;
  if (rnd() < 0.08) q.mode = p.mode === 0 ? 1 : 0;
  return q;
}
var NNEW = 5, NMUT = 5;
function planHit() {
  var best = null, bv = -98, i, p, v;
  if (mem.plan) {
    p = mem.plan; p.tk -= DT; p.tj -= DT; p.td -= DT;
    if (p.tk > -0.1) { if (p.tj < 0) p.tj = 0; v = score(p); if (v > -98) { best = p; bv = v + 0.25; } }
  }
  var weak = !best || bv < 5, nn = !best ? 14 : weak ? 9 : 4, nm = weak ? 7 : 6;
  for (i = 0; i < nn; i++) { p = randPlan(); v = score(p); if (v > bv) { bv = v; best = p; } }
  if (best) for (i = 0; i < nm; i++) { p = mutate(best); v = score(p); if (v > bv) { bv = v; best = p; } }
  mem.plan = best;
  return best;
}

// ---------------------------------------------------------------- low-level controls
function orient(tfx, tfy, tfz, tux, tuy, tuz) {
  var a = tfx * me.fx + tfy * me.fy + tfz * me.fz, b = tfx * me.rx + tfy * me.ry + tfz * me.rz, c = tfx * me.ux + tfy * me.uy + tfz * me.uz;
  var ep = atan2(c, sqrt(a * a + b * b) * (a < 0 ? -1 : 1)), ey = atan2(b, a);
  if (a < 0) { ep = atan2(c, a); if (abs(b) > abs(c)) ep = 0; else ey = 0; }
  var ub = tux * me.rx + tuy * me.ry + tuz * me.rz, uc = tux * me.ux + tuy * me.uy + tuz * me.uz, er = atan2(ub, uc);
  var wp = -(me.wx * me.rx + me.wy * me.ry + me.wz * me.rz), wyw = me.wx * me.ux + me.wy * me.uy + me.wz * me.uz, wr = -(me.wx * me.fx + me.wy * me.fy + me.wz * me.fz);
  out.pitch = clamp(3.6 * ep - 0.72 * wp, -1, 1); out.yaw = clamp(3.6 * ey - 0.75 * wyw, -1, 1); out.roll = clamp(2.2 * er - 0.32 * wr, -1, 1);
}
function recover(tx, ty) {
  // land on wheels, nose along velocity
  var hx = me.vx, hy = me.vy, h = hyp(hx, hy);
  if (tx !== undefined && h < 700) { hx = tx - me.x; hy = ty - me.y; h = hyp(hx, hy); }
  if (h < 50) { hx = me.fx; hy = me.fy; h = hyp(hx, hy) || 1; }
  hx /= h; hy /= h;
  var t = 0.5, nx = 0, ny = 0, nz = 1;
  // wall landing
  var fxp = me.x + me.vx * 0.6, fyp = me.y + me.vy * 0.6;
  if (me.z > 350) {
    if (fxp > 4000) { nx = -1; nz = 0.2; } else if (fxp < -4000) { nx = 1; nz = 0.2; }
    else if (abs(fyp) > 5020 && abs(fxp) > 950) { ny = fyp > 0 ? -1 : 1; nz = 0.2; }
  }
  if (nx || ny) { var vn = hx * nx + hy * ny; hx -= vn * nx; hy -= vn * ny; orient(hx, hy, -0.6, nx, ny, nz); }
  else orient(hx, hy, 0, nx, ny, nz);
  out.throttle = 1; out.boost = false; out.jump = false; out.steer = 0;
}
var steerA = 0;
function steerTo(tx, ty, tz) {
  var dx = tx - me.x, dy = ty - me.y, dz = (me.uz < 0.7 ? tz - me.z : 0);
  var a = dx * me.fx + dy * me.fy + dz * me.fz, b = dx * me.rx + dy * me.ry + dz * me.rz;
  steerA = atan2(b, a);
  out.steer = clamp(steerA * 3.2 - (me.wz) * 0.06, -1, 1);
  return steerA;
}
function startFlip(ang) {
  if (!me.ground || me.uz < 0.95) return false;
  mem.flip = { t: now, ang: ang }; return true;
}
var KPS = [
  { v0: 964.835, a0: 1.0653, ja: 0.067, post: 482.26, off: -0.066516, ty: 19.058 },
  { v0: 855.453, a0: 1.02538, ja: 0.067, post: 593.15, off: -0.0491816, ty: 62.7828 },
  { v0: 886.8, a0: 1.0044, ja: 0.067, post: 440.27, off: -0.055244, ty: 41.781 }
];
var KP = KPS[0];
function runSpeedFlip() {
  // diagonal dodge with an early pitch cancel, boosting throughout
  var f = mem.flip, e = now - f.t, s = f.ang > 0 ? 1 : -1;
  out.throttle = 1; out.boost = true; out.steer = 0; label = "sflip";
  if (e < KP.ja - 0.001) { out.jump = true; out.yaw = 0; }
  else if (!f.d && mem.lastJump) { out.jump = false; }
  else if (!f.d) { f.d = now; out.jump = true; out.pitch = -cos(f.ang); out.yaw = sin(f.ang); }
  else {
    e = now - f.d;
    if (e < 0.05) { out.pitch = -1; out.yaw = 0; }
    else if (e < 0.62) { out.pitch = 1; out.roll = s; out.yaw = 0.0; }
    else {
      var d = hyp(me.x, me.y) || 1; orient(-me.x / d, -me.y / d, 0, 0, 0, 1);
    }
    if (me.ground && e > 0.3 || e > 1.3) mem.flip = null;
  }
}
function runFlip() {
  if (mem.flip.sp) { runSpeedFlip(); return; }
  // jump, then dodge in direction ang for speed
  var f = mem.flip, e = now - f.t;
  out.throttle = 1; out.boost = false; out.steer = 0;
  if (e < 0.08) { out.jump = true; }
  else if (e < 0.12) { out.jump = false; }
  else if (e < 0.16) { out.jump = true; out.pitch = -cos(f.ang); out.yaw = sin(f.ang); out.roll = 0; }
  else if (e < 0.7 && !me.ground) { out.jump = false; out.pitch = -cos(f.ang); out.yaw = 0; out.roll = 0; }
  else { mem.flip = null; if (!me.ground) recover(); }
  label = "flip";
}
// drive to a point; arrive=true to slow down
function driveTo(tx, ty, vd, useBoost) {
  tx = clamp(tx, -3950, 3950);
  // do not cut through the goal posts
  if (abs(me.y) > 5050 && abs(me.x) < 900) { if (abs(ty) < 5050) tx = clamp(tx, -700, 700); }
  var a = steerTo(tx, ty, 17), aa = abs(a), d = hyp(tx - me.x, ty - me.y), v = me.v;
  if (aa > 1.7 && v > -200 && v < 700 && d > 350 && d < 1400 && me.uz > 0.9 && vd < 2000) {
    // short way backwards
  }
  if (aa > 1.2 && me.sp > 350 && me.uz > 0.9 && d > 300) out.handbrake = true;
  if (aa > 0.9 && d < 700 && vd > 900) vd = 900;
  var dv = vd - v;
  if (dv > 0) out.throttle = dv > 100 ? 1 : 0.5; else out.throttle = dv < -500 ? -1 : dv < -120 ? -0.02 : 0.1;
  if (v < 0 && out.throttle > 0) out.throttle = 1;
  out.boost = useBoost && dv > 150 && v < 2200 && aa < 0.35 && me.ground && (v > 900 || dv > 900);
  if (!out.boost && aa < 0.12 && v > 950 && v < 1900 && d > 1500 + v * 0.6 && vd > 1500 && me.ground && me.uz > 0.98 && abs(me.wz) < 0.6 && abs(me.y + me.vy * 1.0) < 4900 && abs(me.x + me.vx) < 3900) startFlip(a);
}

// ---------------------------------------------------------------- jump execution once airborne near the ball
function airHit() {
  // choose the dodge timing and direction from the true state
  var t = now - mem.jumpT, i, p, v, best = null, bv = -90;
  var canDodge = me.flip && mem.dodgeT < 0 && t < 1.4;
  var hold = t < 0.2;
  var base = { tk: 0.8, phi: 0, mode: 2, tj: -1, td: 99, da: 0 };
  v = score(base); if (v > -90) { bv = v; best = base; }
  if (canDodge) {
    for (i = 0; i < 11; i++) {
      var td = i < 4 ? 0 : (i - 3) * 0.034, da = i === 0 ? 0 : i === 1 ? 0.5 : i === 2 ? -0.5 : (rnd() - 0.5) * 1.4;
      if ((t < 0.05 || mem.lastJump) && td < 0.034) td += 0.034;
      p = { tk: 0.8, phi: 0, mode: 1, tj: -1, td: td, da: da };
      v = score(p); if (v > bv + 0.05) { bv = v; best = p; }
    }
  }
  out.jump = hold && mem.mode !== 9;
  if (best && best.mode === 1 && best.td < 0.017) {
    if (mem.lastJump) { out.jump = false; } // must release first
    else {
      var ang = atan2(me.fx * (BY[1] - me.y) - me.fy * (BX[1] - me.x), me.fx * (BX[1] - me.x) + me.fy * (BY[1] - me.y)) + best.da;
      out.jump = true; out.pitch = -cos(ang); out.yaw = sin(ang); out.roll = 0; mem.dodgeT = now; mem.dodgeA = ang; mem.mode = 1; label = "dodge";
      return;
    }
  }
  if (best && best.mode === 1 && best.td < 0.05) out.jump = false;
  if (mem.mode === 3 && t > 0.21 && mem.dodgeT < 0 && canDodge) {
    if (mem.lastJump) out.jump = false; else { out.jump = true; mem.dodgeT = now; out.pitch = 0; out.yaw = 0; out.roll = 0; return; }
  }
  // keep level, face the ball
  var dx = BX[3] - me.x, dy = BY[3] - me.y, d = hyp(dx, dy);
  if (mem.mode===3) { if (d > 60) orient(dx / d, dy / d, 0.1, 0, 0, 1);} else orient(me.fx, me.fy, 0, 0, 0, 1);
  out.throttle = 1;
  label = "jump";
}

// ---------------------------------------------------------------- aerials
function aerialCheck(k, fromGround, nx, ny, nz) {
  // can the car centre reach the point just behind ball slice k (contact normal n)?
  var T = k / 30, a = { ok: false, k: k, nx: nx, ny: ny, nz: nz, val: -99 };
  var tx = BX[k] - nx * 138, ty = BY[k] - ny * 138, tz = BZ[k] - nz * 112 - 10;
  var qx = me.x, qy = me.y, qz = me.z, qvx = me.vx, qvy = me.vy, qvz = me.vz, T0 = 0;
  if (fromGround) { qz += 74 + 453 * 0.05; qvz += 453 + 291.67 - 33; qx += qvx * 0.25; qy += qvy * 0.25; T0 = 0.25; }
  var r = T - T0; if (r < 0.03) r = 0.03;
  a.dx = tx - qx - qvx * r; a.dy = ty - qy - qvy * r; a.dz = tz - qz - qvz * r + 325 * r * r;
  a.d = sqrt(a.dx * a.dx + a.dy * a.dy + a.dz * a.dz); a.r = r; a.tx = tx; a.ty = ty; a.tz = tz;
  a.qvx = qvx; a.qvy = qvy; a.qvz = qvz;
  var ca = (a.dx * me.fx + a.dy * me.fy + a.dz * me.fz) / (a.d || 1), th = Math.acos(clamp(ca, -1, 1));
  var tt = a.d < 60 ? 0 : 0.28 * th; a.th = th;
  var rr = r - tt; if (rr < 0.05) return a;
  var A = 1060, need = a.d / A, disc = rr * rr - 2 * need;
  if (disc < 0) return a;
  var bt = rr - sqrt(disc); a.s = bt;
  if (bt * 33.3 > me.boost - 2 || bt > rr * 0.92) return a;
  a.ok = true;
  return a;
}
function aerialVal(a) {
  // simulate the contact at arrival
  var d = a.d || 1, q = 1060 * a.s / d;
  cvx = a.qvx + a.dx * q; cvy = a.qvy + a.dy * q; cvz = a.qvz - 650 * a.r + a.dz * q; cwx = cwy = cwz = 0;
  var sp = sqrt(cvx * cvx + cvy * cvy + cvz * cvz); if (sp > 2300) { q = 2300 / sp; cvx *= q; cvy *= q; cvz *= q; }
  if (a.d > 60) { fx = a.dx / d; fy = a.dy / d; fz = a.dz / d; } else { fx = me.fx; fy = me.fy; fz = me.fz; }
  q = hyp(fx, fy); if (q < 0.05) { fx = me.fx; fy = me.fy; fz = 0.9; q = hyp(fx, fy) || 1; }
  var h = sqrt(fx * fx + fy * fy + fz * fz); fx /= h; fy /= h; fz /= h; q = hyp(fx, fy) || 1;
  ux = -fz * fx / q; uy = -fz * fy / q; uz = q;
  rx = uy * fz - uz * fy; ry = uz * fx - ux * fz; rz = ux * fy - uy * fx;
  var T = a.k / 30, i;
  loadBall(T);
  // relative closing direction
  var cx = vx - cvx, cy = vy - cvy, cz = vz - cvz; h = sqrt(cx * cx + cy * cy + cz * cz) || 1; cx /= h; cy /= h; cz /= h;
  px = a.tx - cx * -40; py = a.ty - cy * -40; pz = a.tz - cz * -40;
  for (i = 0; i < 9; i++) {
    if (hitTest()) {
      a.val = valueAfter(T) - 0.9 * T - 0.2 * a.s - 0.35;
      if (T > minOpp - 0.05) a.val -= clamp((T - minOpp + 0.05) * 3, 0, 2.2);
      return a.val;
    }
    px -= cx * 14; py -= cy * 14; pz -= cz * 14;
  }
  return -99;
}
function aimNormal(k) {
  // random contact normal: mix of goal direction and approach direction
  var x = BX[k], y = BY[k], z = BZ[k], tx = (rnd() * 2 - 1) * 800, gx = tx - x, gy = 5200 - y, gz = (rnd() * 700 - 100) - z * 0.6;
  if (y < -2000 && rnd() < 0.5) { gx = (x > 0 ? 1 : -1) * 2500; gy = 2500; gz = 300; }
  var d = sqrt(gx * gx + gy * gy + gz * gz) || 1, ax = x - me.x - me.vx * 0.3, ay = y - me.y - me.vy * 0.3, az = z - me.z, ad = sqrt(ax * ax + ay * ay + az * az) || 1, m = rnd();
  gx = gx / d * m + ax / ad * (1 - m); gy = gy / d * m + ay / ad * (1 - m); gz = gz / d * m + az / ad * (1 - m);
  d = sqrt(gx * gx + gy * gy + gz * gz) || 1;
  return [gx / d, gy / d, gz / d];
}
function tryAerial(minVal) {
  if (!me.ground || me.uz < 0.9 || me.boost < 20 || abs(me.wz) > 2) return false;
  var best = null, bv = minVal, k, a, n, i, c = 0;
  for (k = 14; k < 80; k += 2) {
    if (goalK && k >= goalK) break;
    if (BZ[k] < 300) continue;
    if (BZ[k] < 420 && BVZ[k] < 0 && k > 30) continue;
    if (k / 30 > minOpp + 0.7) break;
    // quick reach test
    var dx = BX[k] - me.x - me.vx * k / 30, dy = BY[k] - me.y - me.vy * k / 30;
    if (dx * dx + dy * dy > 1060 * 1060 * 0.25 * Math.pow(k / 30, 4)) continue;
    for (i = 0; i < 2; i++) {
      n = aimNormal(k); a = aerialCheck(k, true, n[0], n[1], n[2]);
      if (!a.ok || a.th > 1.7) continue;
      if (aerialVal(a) > bv) { bv = a.val; best = a; }
      c++;
    }
    if (c > 8) break;
  }
  if (!best) return false;
  mem.air = { t: now, k: tick + best.k, dj: false, n: [best.nx, best.ny, best.nz] };
  return true;
}
function runAerial() {
  var A = mem.air, e = now - A.t, k = A.k - tick, i, a, b, n, kk;
  label = "aerial"; out.throttle = 1;
  if (k < -4 || (me.ground && e > 0.35) || (goalK && k > goalK + 3)) { mem.air = null; return false; }
  if (e < 0.2) { out.jump = true; }
  else if (e < 0.235) out.jump = false;
  else if (!A.dj && me.flip) { A.dj = true; out.jump = true; out.pitch = 0; out.yaw = 0; out.roll = 0; out.boost = A.b || false; return true; }
  kk = k < 1 ? 1 : k > N ? N : k;
  a = aerialCheck(kk, e < 0.1, A.n[0], A.n[1], A.n[2]);
  if (e > 0.1) {
    if (a.ok) { aerialVal(a); a.val += 0.25; }
    for (i = 0; i < 7; i++) {
      var g = i < 2 ? 1 : 0.4, kj = kk + (a.ok ? ((rnd() * 5) | 0) - 2 : ((rnd() * 24) | 0) - 5);
      if (kj < 2 || kj > N || (goalK && kj >= goalK) || BZ[kj] < 150) continue;
      if (i === 0) n = aimNormal(kj); else { n = [A.n[0] + (rnd() - 0.5) * g, A.n[1] + (rnd() - 0.5) * g, A.n[2] + (rnd() - 0.5) * g]; b = sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1; n = [n[0] / b, n[1] / b, n[2] / b]; }
      b = aerialCheck(kj, false, n[0], n[1], n[2]);
      if (b.ok && b.r > 0.08 && aerialVal(b) > (a.ok ? a.val : -50)) a = b;
    }
    if (a.ok) { A.k = tick + a.k; A.n = [a.nx, a.ny, a.nz]; k = a.k; kk = a.k; A.bad = 0; }
    else if (k > 3) { A.bad = (A.bad || 0) + 1; if (A.bad > 9) { mem.air = null; return false; } }
  }
  var dirx, diry, dirz, d;
  if (a.d > 40 && k > 2) { dirx = a.dx / a.d; diry = a.dy / a.d; dirz = a.dz / a.d; }
  else { dirx = BX[kk] - me.x; diry = BY[kk] - me.y; dirz = BZ[kk] - me.z; d = sqrt(dirx * dirx + diry * diry + dirz * dirz) || 1; dirx /= d; diry /= d; dirz /= d; }
  if (e > 0.04) orient(dirx, diry, dirz, 0, 0, 1);
  var ca = dirx * me.fx + diry * me.fy + dirz * me.fz;
  out.boost = A.b = ca > 0.85 && a.d > 40 && k > 1 && e > 0.05;
  return true;
}

// ---------------------------------------------------------------- roles (computed identically on every car)
function roles() {
  var i, c, best = null, bs = 1e9, s;
  for (i = 0; i < cars.length; i++) computeEta(cars[i]);
  minOpp = 99; for (i = 0; i < opps.length; i++) if (opps[i].eta < minOpp) minOpp = opps[i].eta;
  for (i = 0; i < mates.length; i++) {
    c = mates[i]; s = c.eta;
    var by1 = BY[c.etaK], over = c.y - by1;
    if (over > 0) s += 0.35 + clamp(over / 1500, 0, 1) * 0.9;
    if (c.boost < 10) s += 0.1;
    if (c.id === mem.attacker) s -= 0.3; else if (c.id === mem.last && by1 > -2500) s += 0.12;
    c.score = s;
    if (s < bs) { bs = s; best = c; }
  }
  mem.attacker = best.id;
  var rest = []; for (i = 0; i < mates.length; i++) if (mates[i] !== best) rest.push(mates[i]);
  if (rest.length < 2) { mem.second = rest.length ? rest[0].id : 0; mem.last = 0; return; }
  // the deeper car (or the one that gets home first) is last man
  var a = rest[0], b = rest[1];
  var da = hyp(a.x, a.y + 4600) - (a.vy < 0 ? 300 : 0) + (a.demo ? 5000 : 0), db = hyp(b.x, b.y + 4600) - (b.vy < 0 ? 300 : 0) + (b.demo ? 5000 : 0);
  if (mem.second === a.id) da += 500; else if (mem.second === b.id) db += 500;
  mem.second = da > db ? a.id : b.id; mem.last = da > db ? b.id : a.id;
}

// ---------------------------------------------------------------- support play
function pickPad(tx, ty, maxDetour, wantBig) {
  var best = null, bs = 1e9, i, p, d1 = hyp(tx - me.x, ty - me.y);
  for (i = 0; i < pads.length; i++) {
    p = pads[i];
    var dx = p.x - me.x, dy = p.y - me.y, d = hyp(dx, dy);
    if (!p.on && p.cd > d / 1500) continue;
    var det = d + hyp(tx - p.x, ty - p.y) - d1;
    var fc = d > 1 ? (dx * me.fx + dy * me.fy) / d : 1;
    var s = det + (1 - fc) * (250 + me.sp * 0.3);
    if (p.big) s -= wantBig; else s -= 0;
    if (s < maxDetour && s < bs) {
      // leave it if a teammate is closer
      var ok = true; for (var j = 0; j < mates.length; j++) if (mates[j] !== me && hyp(mates[j].x - p.x, mates[j].y - p.y) < d - 200) ok = false;
      if (ok) { bs = s; best = p; }
    }
  }
  return best;
}
function hold(tx, ty, x, y, slack) {
  // wait around (tx,ty) looking at (x,y)
  var d = hyp(tx - me.x, ty - me.y);
  var a = steerTo(x, y, 17), tv = abs(a) > 0.4 ? 450 : clamp(d * 0.8 - 80, 0, 300);
  if (me.y > ty + slack && abs(a) < 0.8) tv = -250;
  var dv = tv - me.v; out.throttle = clamp(dv / 250, -1, 1);
  if (abs(a) > 0.4 && abs(out.throttle) < 0.2) out.throttle = 0.35;
  if (me.v < -30) out.steer = -out.steer;
  if (abs(a) > 1.3 && me.sp > 300) out.handbrake = true;
}
function support(isLast) {
  // reference ball: where it will be shortly
  var k = clamp((mates.length ? Math.min(1.0, minEta()) : 1) * 30 | 0, 6, 30);
  var x = BX[k], y = BY[k], tx, ty, d, i, c;
  if (goalK && goalSide > 0) { x = 0; y = 0; }
  var covered = false; // is another mate goal-side of the ball and deeper than me?
  for (i = 0; i < mates.length; i++) { c = mates[i]; if (c !== me && !c.demo && c.y < y - 800 && c.y < me.y) covered = true; }
  if (isLast) {
    ty = y - 3600; if (y > 2500) ty = y - 4100; tx = x * 0.35;
    if (ty < -4550) ty = -4550;
    if (ty > -400) ty = -400;
    if (y < -1500) { tx = clamp(x * 0.22, -550, 550); }
  } else {
    ty = y - 1900; tx = x * 0.55 + (x > 0 ? -300 : 300);
    if (ty > 2700) ty = 2700;
    if (y < -1800) { ty = Math.max(-4600, y - 1500); tx = x > 0 ? -900 : 900; if (y < -3600) { ty = -4300; } }
  }
  d = hyp(tx - me.x, ty - me.y);
  // out of position: goal-side cover comes first
  var behind = me.y - ty, hurry = isLast ? behind > 1000 || y < -1000 : !covered && behind > 700;
  var need = 100 - me.boost, pad = null;
  if (need > 12) {
    pad = pickPad(tx, ty, need > 55 ? (hurry ? 400 : 1300) : need > 30 ? (hurry ? 250 : 700) : 200, need > 45 ? (hurry ? 250 : isLast ? 900 : 1500) : 0);
  }
  var far = d > 2500 || (me.y > y && d > 900);
  if (pad) {
    label = "boost"; driveTo(pad.x, pad.y, 2300, (me.boost > 60 && far) || (hurry && behind > 1500 && me.boost > 20));
    return;
  }
  label = isLast ? "last" : "second";
  if (d > 500) {
    var vd = clamp(d * 1.1, 500, 2300);
    if (me.y > y - 300 || (hurry && d > 1200)) vd = 2300;
    driveTo(tx, ty, vd, (far && me.boost > 35) || (hurry && behind > 1500 && me.boost > 12));
  } else hold(tx, ty, x, y, 350);
}
function minEta() { var m = 99, i; for (i = 0; i < cars.length; i++) if (cars[i].eta < m) m = cars[i].eta; return m; }

// ---------------------------------------------------------------- attacker
function keeper(p) {
  // last man and an opponent gets there first: guard the goal instead of diving in
  var i, c, o = null, th = p ? p.th : me.eta;
  if (!me.ground || mem.jumping || (p && p.val > 5)) return false;
  if (goalK && goalSide < 0) return false;
  for (i = 0; i < mates.length; i++) { c = mates[i]; if (c !== me && !c.demo && c.y < me.y + 200 && c.y < BY[0] - 500 && c.uz > 0.7) return false; }
  for (i = 0; i < opps.length; i++) if (!o || opps[i].eta < o.eta) o = opps[i];
  if (!o || o.eta + KG > th || o.eta > 2.2) return false;
  var k = o.etaK, x = BX[k], y = BY[k], gx = x, gy = y + 5120, D = hyp(gx, gy);
  if (D < 1500 || y > 2500) return false;
  // the opponent has to be going for it
  var dx = x - o.x, dy = y - o.y, d = hyp(dx, dy);
  if (d > 400 && o.vx * dx + o.vy * dy < 250 * d) return false;
  var f = clamp(D * 0.3, 450, 1500), tx = clamp(gx / D * f, -900, 900), ty = clamp(-5120 + gy / D * f, -4750, 0);
  label = "keeper"; d = hyp(tx - me.x, ty - me.y);
  if (d > 380) driveTo(tx, ty, clamp(d * 1.5, 500, 2300), d > 1500 && me.boost > 15);
  else hold(tx, ty, x, y, 300);
  return true;
}
var KG = 0.15;
function attack() {
  var p = null;
  if (me.ground && me.uz > 0.8 || !me.ground) {
    p = planHit();
    if (me.ground && tryAerial(p ? p.val + 0.3 : -3)) { mem.plan = null; runAerial(); return; }
  }
  if (keeper(p)) return;
  if (p) {
    label = "hit" + p.mode;
    var ik = clamp(Math.round(p.tk * 30), 1, N);
    if (p.mode && p.tj < 0.017 && me.ground) {
      mem.jumping = true; mem.jumpT = now; mem.dodgeT = -9; mem.mode = p.mode; out.jump = true; out.throttle = 1; label = "jump0"; return;
    }
    approach(me.x, me.y, me.fx, me.fy, me.v, p.tk, BX[ik], BY[ik], cos(p.phi), sin(p.phi), p.sm);
    out.steer = cS; out.throttle = cT; out.boost = cB && me.ground;
    return;
  }
  // no contact found: go to the intercept point, from our side of the ball
  label = "chase";
  var urgent = goalK && goalSide < 0;
  var k = me.eta > 5 ? (me.bk || me.etaK) : me.etaK, x = BX[k], y = BY[k], z = BZ[k], tx = x, ty = y;
  if (urgent) { ty = Math.max(y - 60, -5060); }
  else if (z > 200) { ty -= 250; }
  if (me.y > y - 50 && !urgent) { ty = y - 500; if (abs(me.x - x) < 300) tx = x + (me.x > x ? 350 : -350); }
  var d = hyp(tx - me.x, ty - me.y), vd = me.eta > 0.1 && !urgent ? clamp(d / me.eta * 1.1, 600, 2300) : 2300;
  driveTo(tx, ty, vd, me.boost > 0);
}

// ---------------------------------------------------------------- kickoff
function kickoff() {
  var i, c, best = null, bd = 1e9, d;
  for (i = 0; i < mates.length; i++) { c = mates[i]; d = hyp(c.x, c.y) + (c.x > 0 ? 1 : 0) + c.id * 0.01; if (mem.kickId === c.id) d -= 600; if (d < bd) { bd = d; best = c; } }
  mem.kickId = best.id;
  if (best === me) {
    label = "kickoff"; d = hyp(me.x, me.y);
    if (!mem.k1) { KP = KPS[d < 3500 ? 0 : d < 4200 ? 1 : 2]; mem.kside = me.x > 0 ? 1 : -1; }
    var a = steerTo(mem.kside * KP.ty, -60, 17);
    out.throttle = 1; out.boost = true;
    if (!mem.k1 && me.sp > KP.v0 && d > 1700 && me.ground) { mem.k1 = true; mem.flip = { t: now, ang: KP.a0 * mem.kside, sp: 1 }; runFlip(); return; }
    if (!mem.k1) { steerTo(-mem.kside * KP.off * d, -60, 17); }
    if (d < KP.post + me.sp * 0.02 && me.ground && !mem.k2) { mem.k2 = true; startFlip(steerA); }
    return;
  }
  // others: one cheats up, one takes a big pad and covers
  var o = null; for (i = 0; i < mates.length; i++) if (mates[i] !== best && mates[i] !== me) o = mates[i];
  var deep = o ? (me.y < o.y - 1 || (abs(me.y - o.y) < 1 && me.id < o.id)) : true;
  if (deep) {
    label = "kback";
    d = hyp(me.x, me.y + 4650);
    if (d > 420) driveTo(0, -4650, clamp(d * 1.6, 400, 1800), false);
    else { steerTo(0, 0, 17); out.throttle = me.v > 60 ? -0.3 : abs(steerA) > 0.3 ? 0.35 : 0; }
  } else { label = "kcheat"; driveTo(me.x * 0.15, -1900, 1300, false); }
}

function neutral() { out.throttle = 0; out.steer = 0; out.pitch = 0; out.yaw = 0; out.roll = 0; out.jump = false; out.boost = false; out.handbrake = false; }

function step(o) {
  neutral(); label = "";
  if (!mem) mem = newMem();
  tick = o.tick; now = tick / 30;
  if (mem.lastTick >= 0 && (tick < mem.lastTick || tick > mem.lastTick + 20)) mem = newMem();
  mem.lastTick = tick;
  var ball = norm(o), i;
  if (!me || me.demo) { mem.plan = null; mem.air = null; mem.flip = null; mem.jumping = false; predict(ball); roles(); return fin(); }
  pads = [];
  for (i = 0; i < o.pads.length; i++) { var q = o.pads[i]; pads.push({ x: q.pos[0] * sgn, y: q.pos[1] * sgn, big: q.is_big, on: q.is_active, cd: q.cooldown }); }
  predict(ball); roles();
  var ko = abs(ball.pos[0]) < 5 && abs(ball.pos[1]) < 5 && hyp(ball.vel[0], ball.vel[1]) < 5 && ball.pos[2] < 120;
  if (!ko || o.is_kickoff_pause) { mem.k1 = false; mem.k2 = false; mem.kickId = 0; }
  if (mem.jumping && (now - mem.jumpT > 1.6 || (me.ground && now - mem.jumpT > 0.25))) mem.jumping = false;
  if (mem.flip) { runFlip(); return fin(); }
  if (mem.air) { if (runAerial()) return fin(); neutral(); }
  if (mem.jumping) {
    var since = now - mem.jumpT;
    if (mem.dodgeT > 0 && mem.mode !== 3) {
      var e = now - mem.dodgeT;
      if (e < 0.35) { out.pitch = -cos(mem.dodgeA); out.yaw = 0; out.throttle = 1; label = "dodging"; return fin(); }
      mem.jumping = false;
    } else if (since < 0.9) { airHit(); return fin(); } else mem.jumping = false;
  }
  if (!me.ground) { recover(BX[20], BY[20]); label = "recover"; if (mem.plan) mem.plan = null; return fin(); }
  if (ko) { kickoff(); return fin(); }
  if (mem.rev > 0) {
    mem.rev--; steerTo(0, clamp(me.y, -4000, 4000), 17); out.throttle = -1; out.steer = -out.steer; label = "rev";
    if (me.v < -500 || mem.rev === 0) mem.rev = 0;
    return fin();
  }
  if (me.sp < 120 && mem.lastThr > 0.6) { if (++mem.stuck > 14) { mem.stuck = 0; mem.rev = 22; } } else mem.stuck = 0;
  if (mem.attacker === me.id) attack(); else { mem.plan = null; support(mem.second !== me.id); }
  return fin();
}
function fin() {
  mem.lastJump = out.jump; mem.lastThr = out.throttle;
  return {
    controls: { throttle: +out.throttle || 0, steer: +out.steer || 0, pitch: +out.pitch || 0, yaw: +out.yaw || 0, roll: +out.roll || 0, jump: !!out.jump, boost: !!out.boost, handbrake: !!out.handbrake },
    intent: { role: mem.attacker === (me && me.id) ? "attack" : mem.second === (me && me.id) ? "support" : "defend", label: label }
  };
}
return {
  _t: {
    predict: predict, B: [BX, BY, BZ, BVX, BVY, BVZ, BWX, BWY, BWZ],
    hit: function (b, c) { bx = b.pos[0]; by = b.pos[1]; bz = b.pos[2]; vx = b.vel[0]; vy = b.vel[1]; vz = b.vel[2]; wx = wy = wz = 0; px = c.pos[0]; py = c.pos[1]; pz = c.pos[2]; cvx = c.vel[0]; cvy = c.vel[1]; cvz = c.vel[2]; cwx = cwy = cwz = 0; fx = c.f[0]; fy = c.f[1]; fz = c.f[2]; ux = c.u[0]; uy = c.u[1]; uz = c.u[2]; rx = uy * fz - uz * fy; ry = uz * fx - ux * fz; rz = ux * fy - uy * fx; var h = hitTest(); return [h, vx, vy, vz]; }
  },
  bot: {
    reset: function (m) { mem = newMem(); },
    step: step
  }
};
})();
