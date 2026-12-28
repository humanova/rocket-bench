var RocketBotModule = (function () {
'use strict';
var sqrt = Math.sqrt, atan2 = Math.atan2, sin = Math.sin, cos = Math.cos, pow = Math.pow;
var DT = 1 / 30, G = 650, R = 93.15;
var AIRA = 1058.33, NP = 150;
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function abs(x) { return x < 0 ? -x : x; }
function hyp(a, b) { return sqrt(a * a + b * b); }

// ---------------------------------------------------------------- ball
// b = [x,y,z,vx,vy,vz,wx,wy,wz]
function bounce(b, nx, ny, nz, pen) {
  b[0] += nx * pen; b[1] += ny * pen; b[2] += nz * pen;
  var vn = b[3] * nx + b[4] * ny + b[5] * nz;
  if (vn >= 0) return;
  var px = b[3] - vn * nx, py = b[4] - vn * ny, pz = b[5] - vn * nz;
  // surface slip = v_par + w x (-R n)
  var sx = px - R * (b[7] * nz - b[8] * ny), sy = py - R * (b[8] * nx - b[6] * nz), sz = pz - R * (b[6] * ny - b[7] * nx);
  var s = sqrt(sx * sx + sy * sy + sz * sz);
  var e = vn < -12 ? 0.6 : 0;
  var jn = -(1 + e) * vn;
  var k = 2 / 7;
  if (s > 1e-3) { var m = 0.35 * jn / s; if (m < k) k = m; } else k = 0;
  var dx = -k * sx, dy = -k * sy, dz = -k * sz;
  b[3] = px + dx - e * vn * nx; b[4] = py + dy - e * vn * ny; b[5] = pz + dz - e * vn * nz;
  // torque: r x F with r = -R n, I = 2/5 m R^2
  var q = -2.5 / R;
  b[6] += q * (ny * dz - nz * dy); b[7] += q * (nz * dx - nx * dz); b[8] += q * (nx * dy - ny * dx);
  var ww = b[6] * b[6] + b[7] * b[7] + b[8] * b[8];
  if (ww > 36) { ww = 6 / sqrt(ww); b[6] *= ww; b[7] *= ww; b[8] *= ww; }
}
var RT2 = 0.70710678;
function stepBall(b, dt) {
  var dr = 1 - 0.03046 * dt;
  b[3] *= dr; b[4] *= dr; b[5] = b[5] * dr - G * dt;
  b[0] += b[3] * dt; b[1] += b[4] * dt; b[2] += b[5] * dt + G * dt * dt * 0.25;
  var ax = b[0] < 0 ? -b[0] : b[0], ay = b[1] < 0 ? -b[1] : b[1], z = b[2];
  if (ax < 3830 && ay < 4850 && ax + ay < 7690) {
    if (z < R) bounce(b, 0, 0, 1, R - z);
    else if (z > 2044 - R) bounce(b, 0, 0, -1, z - 2044 + R);
    return;
  }
  var sgx = b[0] < 0 ? -1 : 1, sgy = b[1] < 0 ? -1 : 1;
  // goal mouth
  if (ay > 4850 && ax < 892.755 && z < 642.775) {
    if (z < R) bounce(b, 0, 0, 1, R - z);
    var ey = 5120 - ay;
    if (ey < 0) return;
    var gx = 892.755 - ax, gz = 642.775 - z, d;
    if (gx < gz) { d = sqrt(gx * gx + ey * ey); if (d < R && d > 1) bounce(b, -sgx * gx / d, -sgy * ey / d, 0, R - d); }
    else { d = sqrt(gz * gz + ey * ey); if (d < R && d > 1) bounce(b, 0, -sgy * ey / d, -gz / d, R - d); }
    return;
  }
  var dw = 4096 - ax, nx = -sgx, ny = 0, d2 = 5120 - ay, d3 = (8064 - ax - ay) * RT2;
  if (d2 < dw) { dw = d2; nx = 0; ny = -sgy; }
  if (d3 < dw) { dw = d3; nx = -sgx * RT2; ny = -sgy * RT2; }
  var dz = z, nz = 1;
  if (2044 - z < z) { dz = 2044 - z; nz = -1; }
  if (dw < 256 && dz < 256) {
    var a = 256 - dw, c = 256 - dz, h = sqrt(a * a + c * c);
    if (256 - h < R && h > 0) bounce(b, nx * a / h, ny * a / h, nz * c / h, R - 256 + h);
    return;
  }
  if (dw < R) bounce(b, nx, ny, 0, R - dw);
  if (dz < R) bounce(b, 0, 0, nz, R - dz);
}

// predicted path: PA[p0 + i] is the ball i ticks from now
var newPath = true, PA = [], p0 = 0, goalI = 999, goalS = 0;
function pushSlices(b, n) {
  for (var i = 0; i < n; i++) {
    var y = b[1];
    if (y < 5215 && y > -5215) { stepBall(b, DT / 2); stepBall(b, DT / 2); }
    PA.push([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8]]);
  }
}
function updatePath(b) {
  var ok = false;
  if (PA.length > p0 + 2) {
    var q = PA[p0 + 1];
    var e = abs(q[0] - b[0]) + abs(q[1] - b[1]) + abs(q[2] - b[2]);
    var ev = abs(q[3] - b[3]) + abs(q[4] - b[4]) + abs(q[5] - b[5]);
    ok = e < 4 && ev < 25;
  }
  newPath = !ok;
  if (ok) { p0++; pushSlices(PA[PA.length - 1].slice(), 1); if (p0 > 400) { PA = PA.slice(p0); p0 = 0; } }
  else { PA = [b.slice()]; p0 = 0; pushSlices(b.slice(), NP); }
  goalI = 999; goalS = 0;
  var last = PA[p0 + NP - 1][1];
  if (last > 5205 || last < -5205) {
    goalS = last > 0 ? 1 : -1;
    var lo = 0, hi = NP - 1;
    while (lo < hi) { var m = (lo + hi) >> 1; if (abs(PA[p0 + m][1]) > 5205) hi = m; else lo = m + 1; }
    goalI = lo;
  }
}

// ---------------------------------------------------------------- car
function view(c, s) {
  var p = c.pos, v = c.vel, w = c.ang_vel, f = c.forward, r = c.right, u = c.up;
  return {
    id: c.id, team: c.team,
    x: s * p[0], y: s * p[1], z: p[2], vx: s * v[0], vy: s * v[1], vz: v[2],
    wx: s * w[0], wy: s * w[1], wz: w[2],
    fx: s * f[0], fy: s * f[1], fz: f[2], rx: s * r[0], ry: s * r[1], rz: r[2], ux: s * u[0], uy: s * u[1], uz: u[2],
    boost: c.boost, gr: c.on_ground, flip: c.has_flip, demo: c.is_demoed, dt: c.demo_timer || 0,
    vf: v[0] * f[0] + v[1] * f[1] + v[2] * f[2], eta: 9, etaI: NP
  };
}
function accelAt(v) { return v < 1400 ? 1600 - 1.02857 * v : v < 1410 ? 160 - 16 * (v - 1400) : 0; }
function curv(v) {
  if (v < 500) return 0.0069 - 5.84e-6 * v;
  if (v < 1000) return 0.00398 - 3.26e-6 * (v - 500);
  if (v < 1500) return 0.00235 - 1.95e-6 * (v - 1000);
  if (v < 1750) return 0.001375 - 1.1e-6 * (v - 1500);
  return 0.0011 - 4e-7 * (v - 1750);
}
// distance table, step 1/15 s, extended on demand
function distTable(v0, boost, n) { return { s: [0], v: v0, b: boost, n: 1 }; }
function lookup(T, t) {
  if (t <= 0) return 0;
  var q = t * 15, i = q | 0, s = T.s;
  if (i > 74) i = 74;
  if (i + 1 >= T.n) {
    var v = T.v, b = T.b, n = T.n, d = s[n - 1];
    while (n <= i + 1) {
      var a = v < 1400 ? 1600 - 1.02857 * v : v < 1410 ? 160 - 16 * (v - 1400) : 0;
      if (b > 0) { a += 991.67; b -= 2.2222; }
      var nv = v + a * 0.0666667; if (nv > 2300) nv = 2300;
      d += (v + nv) * 0.0333333; v = nv; s[n++] = d;
    }
    T.v = v; T.b = b; T.n = n;
  }
  return s[i] + (s[i + 1] - s[i]) * (q - i);
}
function turnLoss(c1) { // c1 = 1 - cos(phi); (phi - sin phi) / 2.4
  return (0.25 * c1 + 0.32 * c1 * c1 * c1) / 2.4;
}
function computeEta(c) {
  if (c.demo) { c.eta = 6 + c.dt; c.etaI = NP - 1; return; }
  var v0 = c.vf; if (v0 < 0) v0 = 0;
  var S = distTable(v0, c.boost, 75);
  var base = 0;
  if (!c.gr) { var vz = c.vz; base = (vz + sqrt(vz * vz + 1300 * (c.z > 17 ? c.z - 17 : 0))) / 650 * 0.6; }
  var lim = goalI < NP ? goalI : NP, D = 4000;
  for (var i = 0; i < lim; i += 2) {
    var b = PA[p0 + i], z = b[2], t = i * DT;
    if (z > 135) {
      if (z < 270) { if (t < 0.3) continue; }
      else if (z < 420) { if (t < 0.6) continue; }
      else if (c.boost < 25 || z > 1500 || t < 0.7 + (z - 400) / 800) continue;
    }
    var dx = b[0] - c.x, dy = b[1] - c.y; D = sqrt(dx * dx + dy * dy);
    var cs = D > 1 ? (dx * c.fx + dy * c.fy) / D : 1;
    if (lookup(S, t - base - turnLoss(1 - cs)) >= D - 150) { c.eta = t; c.etaI = i; return; }
  }
  c.eta = 5 + D / 2000; c.etaI = NP - 1;
}

// ---------------------------------------------------------------- hit model
function curveHit(s) { return s < 500 ? 0.65 : s < 2300 ? 0.65 - 0.1 * (s - 500) / 1800 : s < 4600 ? 0.55 - 0.25 * (s - 2300) / 2300 : 0.3; }
var IBOX = [180 / 12 * (86.7 * 86.7 + 38.7 * 38.7), 180 / 12 * (120.5 * 120.5 + 38.7 * 38.7), 180 / 12 * (120.5 * 120.5 + 86.7 * 86.7)];
// ball velocity after contact. car: view-like object with x..,vx..,f,r,u,w ; b: ball array
function hitBall(c, b, out) {
  var ox = c.x + 13.9 * c.fx + 20.8 * c.ux, oy = c.y + 13.9 * c.fy + 20.8 * c.uy, oz = c.z + 13.9 * c.fz + 20.8 * c.uz;
  var dx = b[0] - ox, dy = b[1] - oy, dz = b[2] - oz;
  var lf = clamp(dx * c.fx + dy * c.fy + dz * c.fz, -60.25, 60.25), lr = clamp(dx * c.rx + dy * c.ry + dz * c.rz, -43.35, 43.35), lu = clamp(dx * c.ux + dy * c.uy + dz * c.uz, -19.35, 19.35);
  var ax = lf * c.fx + lr * c.rx + lu * c.ux, ay = lf * c.fy + lr * c.ry + lu * c.uy, az = lf * c.fz + lr * c.rz + lu * c.uz; // from box centre to contact
  var nx = dx - ax, ny = dy - ay, nz = dz - az, nl = sqrt(nx * nx + ny * ny + nz * nz) + 1e-6;
  nx /= nl; ny /= nl; nz /= nl;
  // relative velocity of car surface wrt ball surface
  var cvx = c.vx + c.wy * az - c.wz * ay, cvy = c.vy + c.wz * ax - c.wx * az, cvz = c.vz + c.wx * ay - c.wy * ax;
  var bvx = b[3] - R * (b[7] * nz - b[8] * ny), bvy = b[4] - R * (b[8] * nx - b[6] * nz), bvz = b[5] - R * (b[6] * ny - b[7] * nx);
  var rx = cvx - bvx, ry = cvy - bvy, rz = cvz - bvz;
  var vn = rx * nx + ry * ny + rz * nz;
  if (vn < 0) vn = 0;
  // effective mass along n (car rotational part)
  var tx = ay * nz - az * ny, ty = az * nx - ax * nz, tz = ax * ny - ay * nx;
  var tf = tx * c.fx + ty * c.fy + tz * c.fz, tr = tx * c.rx + ty * c.ry + tz * c.rz, tu = tx * c.ux + ty * c.uy + tz * c.uz;
  var k = 1 / 30 + 1 / 180 + tf * tf / IBOX[0] + tr * tr / IBOX[1] + tu * tu / IBOX[2];
  var jn = vn / k;
  var qx = rx - vn * nx, qy = ry - vn * ny, qz = rz - vn * nz, ql = sqrt(qx * qx + qy * qy + qz * qz) + 1e-6;
  var jt = ql / (3.5 / 30 + 1 / 180 + 0.004); if (jt > 2 * jn) jt = 2 * jn;
  var fx = (jn * nx + jt * qx / ql) / 30, fy = (jn * ny + jt * qy / ql) / 30, fz = (jn * nz + jt * qz / ql) / 30;
  // extra impulse
  var ex = b[0] - c.x, ey = b[1] - c.y, ez = (b[2] - c.z) * 0.35, el = sqrt(ex * ex + ey * ey + ez * ez);
  ex /= el; ey /= el; ez /= el;
  var ed = (ex * c.fx + ey * c.fy + ez * c.fz) * 0.35;
  ex -= ed * c.fx; ey -= ed * c.fy; ez -= ed * c.fz; el = sqrt(ex * ex + ey * ey + ez * ez);
  var ux = b[3] - c.vx, uy = b[4] - c.vy, uz = b[5] - c.vz, sp = sqrt(ux * ux + uy * uy + uz * uz); if (sp > 4600) sp = 4600;
  var m = sp * curveHit(sp) / el;
  out[0] = b[3] + fx + ex * m; out[1] = b[4] + fy + ey * m; out[2] = b[5] + fz + ez * m;
}

// ---------------------------------------------------------------- state
var lead = 0, stuckN = 0, revT = -1, S = {}, ctl, label, tick = 0, cars, me, mates, opps, pads, sgn = 1, team = {}, ball;

function resetAll() { S = { mode: 'none' }; team = { att: -1, third: -1, sw: 0 }; stuckN = 0; revT = -1; lastPlan = null; PA = []; p0 = 0; tick = 0; }

// ---------------------------------------------------------------- rollouts
var BC = 0.014, CW = 0.25;
var RO = { hit: false, t: 0, v: 0, out: [0, 0, 0], b: null, vn: 0 }, OUT = [0, 0, 0];
var CC = {};
function obbTouch(c, bx, by, bz) {
  var dx = bx - c.x - 13.9 * c.fx - 20.8 * c.ux, dy = by - c.y - 13.9 * c.fy - 20.8 * c.uy, dz = bz - c.z - 13.9 * c.fz - 20.8 * c.uz;
  var a = dx * c.fx + dy * c.fy + dz * c.fz, b = dx * c.rx + dy * c.ry + dz * c.rz, u = dx * c.ux + dy * c.uy + dz * c.uz;
  a = a > 60.25 ? a - 60.25 : a < -60.25 ? a + 60.25 : 0; b = b > 43.35 ? b - 43.35 : b < -43.35 ? b + 43.35 : 0; u = u > 19.35 ? u - 19.35 : u < -19.35 ? u + 19.35 : 0;
  return a * a + b * b + u * u < 8649;
}
// simulate the car with a simple policy until it touches the ball.
//  (tx,ty): steering target; jumpAt: tick of the jump (-1 never, <-1: already in the air since -jumpAt-2 ticks)
//  hold: ticks of jump hold; dodgeAt: ticks after take-off for the dodge (-1 none); (ddx,ddy): world dodge direction (0,0 = to the ball)
function rollout(c0, tx, ty, spd, jumpAt, hold, dodgeAt, ddx, ddy, maxT, pl) {
  var c = CC, k, q;
  c.x = c0.x; c.y = c0.y; c.z = c0.z; c.vx = c0.vx; c.vy = c0.vy; c.vz = c0.vz; c.wx = c0.wx; c.wy = c0.wy; c.wz = c0.wz;
  c.fx = c0.fx; c.fy = c0.fy; c.fz = c0.fz; c.rx = c0.rx; c.ry = c0.ry; c.rz = c0.rz; c.ux = c0.ux; c.uy = c0.uy; c.uz = c0.uz;
  var boost = c0.boost, air = jumpAt < -1, el = air ? -jumpAt - 2 : 0, v = c0.vf, vs = c0.vx * c0.rx + c0.vy * c0.ry;
  var yr = c0.wz, dod = false, dt4 = DT / 4, ftm = 0;
  RO.hit = false; RO.used = 0;
  for (k = 0; k < maxT; k++) {
    var ba = PA[p0 + k], bb = PA[p0 + k + 1];
    if (!air && k === jumpAt) { air = true; el = 0; c.vz += 291.67; c.wx = c.wy = 0; c.wz = yr; }
    var a = 0, yt = 0, bst = false;
    if (!air) {
      if (pl) { aimPoint(c, pl); tx = AX; ty = AY; }
      var dx = tx - c.x, dy = ty - c.y, lx = dx * c.fx + dy * c.fy, ly = dx * c.rx + dy * c.ry;
      var an = lx > 0 ? ly / (lx + 0.28 * (ly > 0 ? ly : -ly)) : (ly > 0 ? 2 : -2);
      var st = an * 4.5 - yr * 0.12; if (st > 1) st = 1; else if (st < -1) st = -1;
      if (spd < v - 250) a = -3500; else if (spd < v - 30) a = -300; else { a = accelAt(v > 0 ? v : 0); if (boost > 0 && spd > v + 120 && an < 0.3 && an > -0.3) { a += 991.67; boost -= 1.111; RO.used += 1.111; } }
      yt = st * curv(v > 0 ? v : 0) * v;
    } else if (el === dodgeAt && !dod) {
      dod = true;
      var ux = ddx, uy = ddy;
      if (ux === 0 && uy === 0) { ux = ba[0] - c.x; uy = ba[1] - c.y; }
      var hl = sqrt(c.fx * c.fx + c.fy * c.fy) + 1e-6, hx = c.fx / hl, hy = c.fy / hl, gx = -hy, gy = hx; // right on the ground (x-forward, y-right)
      var lf = ux * hx + uy * hy, lr = ux * gx + uy * gy, nn = sqrt(lf * lf + lr * lr) + 1e-6; lf /= nn; lr /= nn;
      var vf = c.vx * hx + c.vy * hy, ra = (vf < 0 ? -vf : vf) / 2300;
      var If = 500 * lf, Ir = 500 * lr * (1 + 0.9 * ra); if (lf < 0) If *= 1 + 1.5 * ra;
      c.vx += If * hx + Ir * gx; c.vy += If * hy + Ir * gy;
      var sp = sqrt(c.vx * c.vx + c.vy * c.vy); if (sp > 2300) { c.vx *= 2300 / sp; c.vy *= 2300 / sp; }
      c.wx = 5.5 * (c.rx * lf - c.fx * lr); c.wy = 5.5 * (c.ry * lf - c.fy * lr); c.wz = 5.5 * (c.rz * lf - c.fz * lr);
    }
    if (!air) { // coarse step while far away
      var fdx = bb[0] - c.x, fdy = bb[1] - c.y;
      if (fdx * fdx + fdy * fdy > 160000) {
        v += a * DT; if (v > 2300) v = 2300;
        yr += (yt - yr) * 0.63; vs *= 0.41;
        var da2 = yr * DT, f2 = c.fx - c.fy * da2, g2 = c.fy + c.fx * da2, l2 = 1 / sqrt(f2 * f2 + g2 * g2);
        c.fx = f2 * l2; c.fy = g2 * l2; c.rx = -c.fy; c.ry = c.fx;
        c.vx = c.fx * v + c.rx * vs; c.vy = c.fy * v + c.ry * vs; c.wz = yr;
        c.x += c.vx * DT; c.y += c.vy * DT;
        continue;
      }
    }
    for (q = 0; q < 4; q++) {
      if (!air) {
        v += a * dt4; if (v > 2300) v = 2300;
        yr += (yt - yr) * 0.22; vs *= 0.8;
        var da = yr * dt4, fx = c.fx - c.fy * da, fy = c.fy + c.fx * da, l = 1 / sqrt(fx * fx + fy * fy);
        c.fx = fx * l; c.fy = fy * l; c.rx = -c.fy; c.ry = c.fx;
        c.vx = c.fx * v + c.rx * vs; c.vy = c.fy * v + c.ry * vs; c.wz = yr;
      } else {
        c.vz -= G * dt4;
        if (el < hold) c.vz += 1458.33 * dt4;
        if (dod) {
          ftm += dt4;
          if (ftm > 0.15 && (c.vz < 0 || ftm < 0.21)) c.vz *= 0.65;
          // rotate the body
          rot(c, dt4);
        }
      }
      c.x += c.vx * dt4; c.y += c.vy * dt4; c.z += c.vz * dt4;
      if (c.z < 17) { c.z = 17; if (c.vz < 0) c.vz = 0; }
      var w = (q + 1) * 0.25, bx = ba[0] + (bb[0] - ba[0]) * w, by = ba[1] + (bb[1] - ba[1]) * w, bz = ba[2] + (bb[2] - ba[2]) * w;
      var ex = bx - c.x, ey = by - c.y, ez = bz - c.z;
      if (ex * ex + ey * ey + ez * ez < 40000 && obbTouch(c, bx, by, bz)) {
        hitBall(c, [bx, by, bz, bb[3], bb[4], bb[5], bb[6], bb[7], bb[8]], OUT);
        RO.hit = true; RO.t = (k + w) * DT; RO.v = valueOut(bx, by, bz, OUT[0], OUT[1], OUT[2], RO.t);
        RO.x = c.x; RO.y = c.y; RO.z = c.z;
        return RO.v;
      }
    }
    if (air) el++;
  }
  return -99;
}
var AX = 0, AY = 0;
function aimPoint(c, p) {
  if (p.direct) { AX = p.bx; AY = p.by; return; }
  var ex = p.px - c.x, ey = p.py - c.y, E = sqrt(ex * ex + ey * ey);
  if (E < 220) { AX = p.bx - p.nx * 60; AY = p.by - p.ny * 60; }
  else {
    var back = E > 200 ? (E - 200) * 0.45 : 0; if (back > 900) back = 900;
    AX = p.px - p.nx * back; AY = p.py - p.ny * back;
    if (AX > 4050) AX = 4050; else if (AX < -4050) AX = -4050;
    if (AX > 850 || AX < -850) { if (AY > 5060) AY = 5060; else if (AY < -5060) AY = -5060; }
  }
}
function rot(c, h) {
  var x = c.wx * h, y = c.wy * h, z = c.wz * h, a, b, d, l;
  a = c.fx + y * c.fz - z * c.fy; b = c.fy + z * c.fx - x * c.fz; d = c.fz + x * c.fy - y * c.fx; l = 1 / sqrt(a * a + b * b + d * d); c.fx = a * l; c.fy = b * l; c.fz = d * l;
  a = c.rx + y * c.rz - z * c.ry; b = c.ry + z * c.rx - x * c.rz; d = c.rz + x * c.ry - y * c.rx; l = 1 / sqrt(a * a + b * b + d * d); c.rx = a * l; c.ry = b * l; c.rz = d * l;
  // up = f x r
  c.ux = c.fy * c.rz - c.fz * c.ry; c.uy = c.fz * c.rx - c.fx * c.rz; c.uz = c.fx * c.ry - c.fy * c.rx;
}
var oppEta = 9, TW = 0.45, TP = 1.5;
function tcst(t) { var x = t - oppEta + 0.15; return TW * t + (x > 0 ? TP * x : 0); }
function lineCross(x, y, z, vx, vy, vz, Y) { // -> crossing [t, x, z] of the plane y = Y, with ground bounces; null when never
  var dy = Y - y; if (dy * vy <= 0) return null;
  var t = 0, n;
  for (n = 0; n < 4; n++) {
    var tl = dy / vy;
    var tf = (vz + sqrt(vz * vz + 1300 * (z > 93 ? z - 93 : 0))) / 650;
    if (tl <= tf || (n === 3)) { if (tl > 6) return null; var zz = n === 3 ? 93 : z + vz * tl - 325 * tl * tl; return [t + tl, x + vx * tl, zz]; }
    x += vx * tf; dy -= vy * tf; t += tf; z = 93;
    var vi = vz - 650 * tf; if (vi > 0) vi = 0;
    var h = sqrt(vx * vx + vy * vy) + 1, f = 0.35 * 1.6 * -vi / h; if (f > 0.2857) f = 0.2857;
    vx *= 1 - f; vy *= 1 - f; vz = -0.6 * vi;
    if (vz < 60) { vz = 0; n = 2; }
  }
  return null;
}
function valueOut(x, y, z, vx, vy, vz, tc) {
  var g, i, val;
  if (vy > 60) {
    g = lineCross(x, y, z, vx * 0.985, vy * 0.985, vz, 5130);
    if (g !== null) {
      var ax = g[1] < 0 ? -g[1] : g[1];
      var mx = (850 - ax) / (120 + 90 * g[0]), mz = (570 - g[2]) / 90;
      if (mx > 1) mx = 1; if (mz > 1) mz = 1;
      if (mx > 0 && mz > 0) {
        val = 3.2 - 0.45 * g[0];
        var sv = 1, T = g[0];
        for (i = 0; i < opps.length; i++) {
          var o = opps[i]; if (o.demo) continue;
          var best = 1e9;
          for (var s = 0.34; s < 1.1; s += 0.33) {
            var qx = x + (g[1] - x) * s - o.x - o.vx * 0.3, qy = y + (5130 - y) * s - o.y - o.vy * 0.3, qd = sqrt(qx * qx + qy * qy) - 160 - 1500 * (s * T + tc * 0.7);
            if (qd < best) best = qd;
          }
          if (best < 0) sv *= best < -600 ? 0.6 : 0.8;
        }
        mx *= mz;
        return mx * val * (0.35 + 0.65 * sv) + (1 - mx) * (1.0 - 0.2 * g[0]) - tcst(tc);
      }
      if (ax < 1100 && g[2] < 800) return 1.0 - 0.2 * g[0] - tcst(tc); // near miss: still dangerous
    }
  } else if (vy < -60) {
    g = lineCross(x, y, z, vx * 0.985, vy * 0.985, vz, -5130);
    if (g !== null) { var gx = g[1] < 0 ? -g[1] : g[1]; if (gx < 1000 && g[2] < 750) return -4 + 0.3 * g[0] - tcst(tc); }
  }
  // position after a while
  var X = x + vx * 1.1, Y = y + vy * 1.1;
  if (X > 4000) X = 4000 - (X - 4000) * 0.6; else if (X < -4000) X = -4000 - (X + 4000) * 0.6;
  if (Y > 5000) Y = 5000 - (Y - 5000) * 0.6; else if (Y < -5000) Y = -5000 - (Y + 5000) * 0.6;
  // who gets there first?
  var mo = 1e9, mm = 1e9, wd;
  for (i = 0; i < cars.length; i++) {
    var cc = cars[i]; if (cc.demo || cc === me) continue;
    var wx = X - cc.x - 0.6 * cc.vx, wy = Y - cc.y - 0.6 * cc.vy; wd = sqrt(wx * wx + wy * wy);
    if (cc.team === me.team) { if (wy < 0) wd += 600; if (wd < mm) mm = wd; }
    else { if (wy > 0) wd += 600; if (wd < mo) mo = wd; }
  }
  if (mo > 3000) mo = 3000; if (mm > 3000) mm = 3000;
  return pot(X, Y) + CW * (mo - mm * 0.5) / 3000 - tcst(tc);
}
function pot(X, Y) {
  var ax = X < 0 ? -X : X, c = 1 - ax / 4096, p = Y / 5120;
  if (Y > 1500) p += 0.5 * c * (Y - 1500) / 3500;
  if (Y < -1000) p -= 0.8 * c * (-Y - 1000) / 4000;
  return p;
}
// final approach optimiser: returns true when it set the controls
var PO = [0, 0, 0];
function keep() { PO = [OUT[0] | 0, OUT[1] | 0, OUT[2] | 0, RO.t * 100 | 0]; }
var OFFS = [0, -30, 30, -60, 60, -95, 95];
function refine(c, p) {
  var mt = p.i + 7, best = -50, bo = 0, bj = -1, bd = -1, bt = 0, i, j, v, bx, by, sx, sy;
  if (mt > NP - 3) mt = NP - 3; if (goalI < mt) mt = goalI;
  var full = lookup(SF, p.t), spd = 2300;
  if (p.jt > 0 || p.t > 0.4) if (full > p.E * 1.12 + 60) spd = p.E / p.t * 1.04;
  var hx = p.bx - c.x, hy = p.by - c.y, h = hyp(hx, hy) + 1e-3; sx = -hy / h; sy = hx / h; // sideways
  var hold = p.jt > 0 ? (p.bz - 62 < 57 ? clamp(Math.ceil(p.jt * 30), 1, 6) : 6) : 1;
  if (p.jt === 0) {
    for (i = 0; i < 7; i++) {
      v = rollout(c, p.bx + sx * OFFS[i], p.by + sy * OFFS[i], spd, -1, 0, -1, 0, 0, mt);
      if (v > best) { best = v; bo = OFFS[i]; bt = RO.t; keep(); }
    }
    // flips into the ball
    if (p.t < 0.75) {
      for (i = -1; i < 2; i++) for (j = 0; j < 3; j++) {
        var ja = j === 0 ? 0 : j * 3 - 1, o = bo + i * 35;
        v = rollout(c, p.bx + sx * o, p.by + sy * o, spd, ja, 1, 3, 0, 0, mt) - 0.12;
        if (v > best) { best = v; bo = o; bj = ja; bd = 3; bt = RO.t; keep(); }
      }
    }
  } else {
    var jb = Math.round((p.t - p.jt) * 30); if (jb < 0) jb = 0;
    for (i = 0; i < 5; i++) for (j = -1; j < 2; j++) {
      var jc = jb + j * 2; if (jc < 0) continue;
      var dg = Math.round(p.jt * 30) - 2; if (dg < hold + 2) dg = hold + 2;
      v = rollout(c, p.bx + sx * OFFS[i], p.by + sy * OFFS[i], spd, jc, hold, dg, 0, 0, mt);
      if (v > best) { best = v; bo = OFFS[i]; bj = jc; bd = dg; bt = RO.t; keep(); }
    }
  }
  if (best < -20) return false;
  steerTo(c, p.bx + sx * bo, p.by + sy * bo, 17, spd, true);
  label = 'ref o' + bo + ' j' + bj + ' v' + best.toFixed(2) + ' H' + (bt * 30).toFixed(0) + ' z' + (p.bz | 0) + ' P' + PO;
  if (bj === 0) { S = { mode: 'jump', t0: tick, hold: hold, nx: p.nx, ny: p.ny, dodged: 0 }; doJump(); }
  return true;
}
// in the air after a jump: choose when and where to dodge
function refineAir(c, el, hold) {
  var best = -50, bk = -1, bx = 0, by = 0, i, k, b = PA[p0 + 2], ux = b[0] - c.x, uy = b[1] - c.y, l = hyp(ux, uy) + 1e-3, v;
  ux /= l; uy /= l;
  v = rollout(c, 0, 0, 0, -2 - el, hold, -1, 0, 0, 16);
  if (v > best) { best = v; bk = -1; keep(); }
  for (k = 0; k < 9; k += k < 3 ? 1 : 2) {
    var dk = el + k; if (dk <= hold) continue;
    for (i = -2; i < 3; i++) {
      var an = i * 0.42, ca = cos(an), sa = sin(an), dx = ux * ca - uy * sa, dy = ux * sa + uy * ca;
      v = rollout(c, 0, 0, 0, -2 - el, hold, dk, dx, dy, 18) - (i === 0 ? 0 : 0.03) + (k > 0 ? -0.02 : 0);
      if (v > best) { best = v; bk = k; bx = dx; by = dy; keep(); }
    }
  }
  RO.best = best; RO.k = bk; RO.dx = bx; RO.dy = by;
  return best > -20;
}

// ---------------------------------------------------------------- low level control
function steerTo(c, tx, ty, tz, spd, useBoost) {
  var dx = tx - c.x, dy = ty - c.y, dz = tz - c.z;
  var lx = dx * c.fx + dy * c.fy + dz * c.fz, ly = dx * c.rx + dy * c.ry + dz * c.rz;
  var ang = atan2(ly, lx), D = sqrt(lx * lx + ly * ly), aa = abs(ang);
  var yr = c.wx * c.ux + c.wy * c.uy + c.wz * c.uz;
  if (spd > 100 && abs(c.vf) < 70 && D > 150) stuckN++; else if (stuckN > 0) stuckN--;
  if (stuckN > 9) { revT = tick + 16; stuckN = 0; }
  if ((tick < revT || (aa > 2.0 && c.vf < 500 && D < (c.vf < 0 ? 1100 : 750))) && spd > 0) {
    var ab = atan2(ly, -lx);
    ctl.steer = tick < revT && aa < 2.0 ? (ang > 0 ? -1 : 1) : clamp(ab * 4, -1, 1);
    ctl.throttle = -1; ctl.handbrake = false; ctl.boost = false; return;
  }
  ctl.steer = clamp(ang * 4.5 - yr * 0.12, -1, 1);
  if (aa < 0.03 && abs(yr) < 0.1) ctl.steer = ang * 3;
  ctl.handbrake = false;
  var v = c.vf;
  if (aa > 1.5 && v > 500 && c.gr && c.uz > 0.8) ctl.handbrake = true;
  // turning circle check
  var maxv = spd;
  if (aa > 0.25 && D < 1200) {
    // need radius <= D / (2 sin ang)
    var sn = aa < 1.57 ? sin(aa) : 1, rad = D / (2 * sn);
    var vr = rad > 1000 ? 2300 : rad > 727 ? 1500 : rad > 425 ? 1000 + (rad - 425) * 1.65 : rad > 251 ? 500 + (rad - 251) * 2.87 : 350;
    if (vr < maxv) maxv = vr;
  }
  if (maxv < v - 250) ctl.throttle = -1;
  else if (maxv < v - 30) ctl.throttle = maxv < v - 100 ? 0 : 0.02;
  else ctl.throttle = maxv > v + 60 || maxv > 1400 ? 1 : clamp((maxv - v) / 80 + 0.1, 0, 1);
  ctl.boost = !!useBoost && aa < 0.3 && maxv > v + 120 && v < 2280 && ctl.throttle > 0.9 && c.boost > 0;
}
function attitude(c, tfx, tfy, tfz, tux, tuy, tuz) {
  var lx = tfx * c.fx + tfy * c.fy + tfz * c.fz, ly = tfx * c.rx + tfy * c.ry + tfz * c.rz, lz = tfx * c.ux + tfy * c.uy + tfz * c.uz;
  var yawE = atan2(ly, lx), pitE = atan2(lz, sqrt(lx * lx + ly * ly));
  if (lx < 0) { // behind: pitch or yaw, take the shorter one
    if (abs(lz) > abs(ly)) { pitE = lz > 0 ? 3.14 - abs(pitE) : -3.14 + abs(pitE); yawE = 0; }
  }
  var rl = tux * c.rx + tuy * c.ry + tuz * c.rz, ru = tux * c.ux + tuy * c.uy + tuz * c.uz;
  var rolE = atan2(rl, ru);
  if (abs(yawE) + abs(pitE) > 1.6) rolE *= 0.3;
  var wp = -(c.wx * c.rx + c.wy * c.ry + c.wz * c.rz), wy = c.wx * c.ux + c.wy * c.uy + c.wz * c.uz, wr = -(c.wx * c.fx + c.wy * c.fy + c.wz * c.fz);
  ctl.pitch = clamp(3.5 * pitE - 0.85 * wp, -1, 1);
  ctl.yaw = clamp(3.5 * yawE - 1.05 * wy, -1, 1);
  ctl.roll = clamp(1.6 * rolE - 0.38 * wr, -1, 1);
}
function recover() {
  var c = me, hx = c.vx, hy = c.vy, h = hyp(hx, hy);
  if (h < 150) { hx = c.fx; hy = c.fy; h = hyp(hx, hy) + 1e-3; }
  hx /= h; hy /= h;
  // landing on a wall?
  var tl = (c.vz + sqrt(c.vz * c.vz + 1300 * (c.z > 17 ? c.z - 17 : 0))) / 650;
  var fx = c.x + c.vx * tl, fy = c.y + c.vy * tl;
  var nx = 0, ny = 0, wall = false;
  if (abs(fx) > 4070) { nx = fx > 0 ? -1 : 1; wall = true; }
  else if (abs(fy) > 5090 && abs(fx) > 900) { ny = fy > 0 ? -1 : 1; wall = true; }
  else if (abs(fx) + abs(fy) > 8040) { nx = fx > 0 ? -RT2 : RT2; ny = fy > 0 ? -RT2 : RT2; wall = true; }
  if (wall && c.z > 250) {
    var dn = hx * nx + hy * ny, gx = hx - dn * nx, gy = hy - dn * ny, gz = -0.6, gl = sqrt(gx * gx + gy * gy + gz * gz);
    attitude(c, gx / gl, gy / gl, gz / gl, nx, ny, 0);
  } else attitude(c, hx, hy, 0, 0, 0, 1);
  ctl.throttle = 1; ctl.steer = 0; ctl.boost = false; ctl.jump = false;
  ctl.handbrake = false;
}

// ---------------------------------------------------------------- strike planning
var SF;
function wantedTarget(bx, by) {
  // where we want the ball to go
  if (by < -2600 && abs(bx) < 3000) return [bx * 1.6 + (bx > 0 ? 900 : -900), by + 3200];
  var tx = clamp(bx * 0.25, -500, 500);
  return [tx, 5250];
}
function jumpTime(h) { // time for car origin to rise h
  if (h < 74 - 17) { return (-291.67 + sqrt(291.67 * 291.67 + 2 * 808 * h)) / 808; }
  var d = 453.3 * 453.3 - 1300 * (h - 57.5);
  if (d < 0) return 0.9;
  return 0.2 + (453.3 - sqrt(d)) / 650;
}
var lastPlan = null;
function planSpeed(p) {
  if (p.eco) return 1409;
  if (p.jt > 0 || p.t > 0.4) { if (lookup(SF, p.t) > p.E * 1.12 + 60) return p.E / p.t * 1.04; }
  return 2300;
}
function simPlan(c, p) {
  var mt = p.i + 12; if (mt > NP - 3) mt = NP - 3; if (goalI < mt) mt = goalI;
  var ja = -1, hold = 0, dg = -1;
  if (p.jt > 0) {
    ja = Math.round((p.t - p.jt) * 30); if (ja < 0) ja = 0;
    hold = p.bz - 62 < 57 ? clamp(Math.ceil(p.jt * 30), 1, 6) : 6;
    dg = Math.round(p.jt * 30) - 2; if (dg < hold + 2) dg = hold + 2;
  }
  p.spd = planSpeed(p);
  p.val = rollout(c, 0, 0, p.spd, ja, hold, dg, 0, 0, mt, p) - RO.used * BC;
  p.ht = RO.t;
  if (p.jt > 0 && p.val < -20) { // timing variants
    for (var q = -1; q < 2; q += 2) {
      var jb = ja + q * 3; if (jb < 0) continue;
      var w = rollout(c, 0, 0, p.spd, jb, hold, dg, 0, 0, mt, p) - RO.used * BC;
      if (w > p.val) { p.val = w; p.ht = RO.t; }
    }
  }
  if (p.spd > 1410 && c.boost > 0 && p.val > -20) {
    var u = rollout(c, 0, 0, 1409, ja, hold, dg, 0, 0, mt, p);
    if (u >= p.val) { p.val = u; p.ht = RO.t; p.eco = true; p.spd = 1409; } else p.eco = false;
  }
  return p.val;
}
function planStrike(c) {
  var v0 = c.vf > 0 ? c.vf : 0;
  SF = distTable(v0, c.boost, 75);
  var lim = goalI < NP ? goalI : NP, base = 0, i, k;
  if (!c.gr) base = (c.vz + sqrt(c.vz * c.vz + 1300 * (c.z > 17 ? c.z - 17 : 0))) / 650;
  var firstT = -1, bests = [null, null, null, null, null, null], tight = null;
  for (i = 1; i < lim; i += (i < 30 ? 2 : 3)) {
    var b = PA[p0 + i], z = b[2], t = i * DT;
    if (z > 330) continue;
    if (firstT >= 0 && t > firstT + 1.8) break;
    var bx = b[0], by = b[1], hx = bx - c.x, hy = by - c.y, D = sqrt(hx * hx + hy * hy), reach = lookup(SF, t - base);
    if (reach < D - 170) continue;
    if (D > 1) { hx /= D; hy /= D; }
    var jt = z > 140 ? jumpTime(z - 62) : 0;
    if (t < jt) continue;
    var dc = z > 140 ? 150 : 158, lm = 0.3 + (D - 150) / 1500; if (lm > 1.5) lm = 1.5; if (lm < 0.3) lm = 0.3;
    var va = D / (t > 0.05 ? t : 0.05) * 1.15; if (va > 2300) va = 2300; if (va < c.vf) va = c.vf;
    for (k = 0; k < 6; k++) {
      var gx, gy;
      if (k === 5) { gx = hx; gy = hy; } else if (k < 3) { gx = (k - 1) * 520 - bx; gy = 5250 - by; }
      else { gx = (k === 3 ? -3600 : 3600) - bx; gy = 2600; }
      var gl = sqrt(gx * gx + gy * gy); gx /= gl; gy /= gl;
      var V = 2300, nx = gx * V - b[3], ny = gy * V - b[4], nl = sqrt(nx * nx + ny * ny) + 1e-3; nx /= nl; ny /= nl;
      var cr = hx * ny - hy * nx, dt = hx * nx + hy * ny, an = atan2(cr, dt), al = an;
      if (k === 5) al = 0; else if (an > lm) al = lm; else if (an < -lm) al = -lm;
      if (al !== an) { var ca = cos(al), sa = sin(al); nx = hx * ca - hy * sa; ny = hx * sa + hy * ca; }
      var px = bx - nx * dc, py = by - ny * dc, ex = px - c.x, ey = py - c.y, E = sqrt(ex * ex + ey * ey);
      var cs = E > 40 ? (ex * c.fx + ey * c.fy) / E : 1;
      if (lookup(SF, t - base - turnLoss(1 - cs)) < E * (1 + (E > 200 ? al * al * 0.15 : 0)) - 12) continue;
      var pu = (va * hx - b[3]) * nx + (va * hy - b[4]) * ny; pu = 1.45 * (pu > 200 ? pu : 200);
      var sc = valueOut(bx, by, z, b[3] + nx * pu, b[4] + ny * pu, b[5] * 0.3 + pu * 0.22, t) - (jt > 0 ? 0.1 : 0) - 0.15 * al * al;
      if (firstT < 0) firstT = t;
      if (bests[k] === null || sc > bests[k].sc) bests[k] = { i: i, t: t, bx: bx, by: by, bz: z, nx: nx, ny: ny, px: px, py: py, jt: jt, al: al, E: E, sc: sc, tick: tick + i, k: k };
    }
  }
  var best = null, bv = -1e9, any = null;
  bests.sort(function (x, y) { return (y ? y.sc : -99) - (x ? x.sc : -99); });
  // keep the previous plan as a candidate
  if (lastPlan !== null && lastPlan.tick - tick > 1 && lastPlan.tick - tick < NP - 4 && lastPlan.at === tick - 1) {
    var q = lastPlan, li = q.tick - tick, lb = PA[p0 + li];
    if (abs(lb[0] - q.bx) + abs(lb[1] - q.by) + abs(lb[2] - q.bz) < 40 && li < lim) {
      var lp = { i: li, t: li * DT, bx: lb[0], by: lb[1], bz: lb[2], nx: q.nx, ny: q.ny, direct: q.direct, px: q.direct ? lb[0] : lb[0] - q.nx * 155, py: q.direct ? lb[1] : lb[1] - q.ny * 155, jt: lb[2] > 140 ? jumpTime(lb[2] - 62) : 0, sc: q.sc, tick: q.tick, k: q.k };
      lp.E = hyp(lp.px - c.x, lp.py - c.y); if (lp.direct) lp.E = lp.E > 130 ? lp.E - 100 : 30; lp.al = 0; lp.old = true;
      bests.unshift(lp);
    }
  }
  if (c.gr && c.uz > 0.9) {
    var n = 0;
    for (k = 0; k < bests.length && (n < 5 || bv < -20); k++) {
      if (!bests[k]) continue;
      n++;
      var vv = simPlan(c, bests[k]) + (bests[k].old ? 0.1 : 0);
      if (vv > bv) { bv = vv; best = bests[k]; }
    }
    if (bv < -1.6) { // nothing good: scan for any useful touch
      for (i = 2; i < lim && i < 60; i += (i < 20 ? 3 : 4)) {
        var e = PA[p0 + i], ez = e[2]; if (ez > 330) continue;
        var ed = hyp(e[0] - c.x, e[1] - c.y); if (ed - 200 > lookup(SF, i * DT)) continue;
        var ep = { i: i, t: i * DT, bx: e[0], by: e[1], bz: ez, nx: (e[0] - c.x) / (ed + 1), ny: (e[1] - c.y) / (ed + 1), px: e[0], py: e[1], jt: ez > 140 ? jumpTime(ez - 62) : 0, al: 0, E: ed > 130 ? ed - 100 : 30, sc: 0, tick: tick + i, k: 6, direct: true };
        if (ep.jt > ep.t) continue;
        var ev = simPlan(c, ep);
        if (ev > bv) { bv = ev; best = ep; }
      }
    }
    if (bv < -20) { lastPlan = null; return null; }
  }
  if (best === null) for (k = 0; k < bests.length; k++) if (bests[k]) { best = bests[k]; break; }
  if (best) { best.at = tick; if (best.ht === undefined) best.ht = 0; lastPlan = best; }
  return best;
}

// ---- aerial
function aerialNeed(c, px, py, pz, T, grounded) {
  // returns needed residual vector and boost
  var dx = px - (c.x + c.vx * T), dy = py - (c.y + c.vy * T), dz = pz - (c.z + c.vz * T - 325 * T * T);
  if (grounded) {
    var j = 291.67 * T + 291.67 * (T - 0.1) + (grounded > 1 ? 291.67 * (T - 0.3) : 0);
    dx -= c.ux * j; dy -= c.uy * j; dz -= c.uz * j;
  }
  var d = sqrt(dx * dx + dy * dy + dz * dz) + 1e-3;
  dx /= d; dy /= d; dz /= d;
  var cs = clamp(dx * c.fx + dy * c.fy + dz * c.fz, -1, 1), th = Math.acos(cs);
  var tt = th < 0.15 ? 0 : 1.25 * sqrt(th / 11);
  var Q = T - tt; if (Q < 0.01) Q = 0.01;
  var disc = Q * Q - 2 * d / 1090;
  return { dx: dx, dy: dy, dz: dz, d: d, tb: disc < 0 ? 99 : Q - sqrt(disc), th: th };
}
function planAerial(c, maxT) {
  if (c.boost < 15 || !c.gr || c.uz < 0.9) return null;
  var lim = goalI < NP ? goalI : NP; if (lim > maxT) lim = maxT;
  for (var i = 12; i < lim; i += 2) {
    var b = PA[p0 + i], z = b[2], T = i * DT;
    if (z < 300 || z > 1700) continue;
    var hx = b[0] - c.x, hy = b[1] - c.y, D = hyp(hx, hy);
    if (D > 2300 * T + 200) continue;
    var tg = wantedTarget(b[0], b[1]), gx = tg[0] - b[0], gy = tg[1] - b[1], gz = 300 - z, gl = sqrt(gx * gx + gy * gy + gz * gz); gx /= gl; gy /= gl; gz /= gl;
    var nx = gx * 2300 - b[3], ny = gy * 2300 - b[4], nz = gz * 2300 - b[5], nl = sqrt(nx * nx + ny * ny + nz * nz); nx /= nl; ny /= nl; nz /= nl;
    if (D > 1 && (hx * nx + hy * ny) / D < 0.1) continue;
    var A = aerialNeed(c, b[0] - nx * 130, b[1] - ny * 130, z - nz * 100 - 15, T, z > 480 ? 2 : 1);
    if (A.th > 1.9) continue;
    if (A.tb < T * 0.85 && A.tb * 33.3 < c.boost - 4) return { i: i, tick: tick + i, nx: nx, ny: ny, nz: nz, dbl: z > 480, bx: b[0], by: b[1], bz: z, t: T };
  }
  return null;
}
function doAerial() {
  var c = me, m = S, i = m.end - tick, el = tick - m.t0;
  if (i < -3 || p0 + (i > 0 ? i : 0) >= PA.length) { S = { mode: 'none' }; recover(); return; }
  var b = PA[p0 + (i > 0 ? i : 0)], T = (i > 0 ? i : 0.5) * DT;
  if (hyp(b[0] - m.bx, b[1] - m.by) + abs(b[2] - m.bz) > 250) { S = { mode: 'none' }; recover(); return; }
  var px = b[0] - m.nx * 130, py = b[1] - m.ny * 130, pz = b[2] - m.nz * 100 - 15;
  var jumping = el < (m.dbl ? 9 : 6);
  var A = aerialNeed(c, px, py, pz, T, 0);
  if (jumping) {
    // account for remaining jump impulse
    var hold = 6 - el; if (hold > 0) A = aerialNeed({ x: c.x, y: c.y, z: c.z, vx: c.vx + c.ux * hold * 48.6, vy: c.vy + c.uy * hold * 48.6, vz: c.vz + (el === 0 ? 291 : 0) + hold * 48.6 + (m.dbl ? 291 : 0), fx: c.fx, fy: c.fy, fz: c.fz }, px, py, pz, T, 0);
  }
  if (!jumping && T > 0.3 && A.tb * 33.3 > c.boost + 12 + (A.tb > 50 ? 1e5 : 0) && A.d > 250) { S = { mode: 'none' }; recover(); return; }
  var tx = A.dx, ty = A.dy, tz = A.dz;
  var small = A.d < 1058 * DT * T * 0.8 + 6;
  if (small && !jumping) { var qx = b[0] - c.x, qy = b[1] - c.y, qz = b[2] - c.z, ql = sqrt(qx * qx + qy * qy + qz * qz); tx = qx / ql; ty = qy / ql; tz = qz / ql; }
  attitude(c, tx, ty, tz, 0, 0, 1);
  ctl.throttle = 1;
  var al = c.fx * A.dx + c.fy * A.dy + c.fz * A.dz;
  ctl.boost = !small && al > 0.8 && c.boost > 0 && (el > 1);
  ctl.jump = el < 6;
  if (m.dbl) {
    if (el === 7) { ctl.jump = true; ctl.pitch = ctl.yaw = ctl.roll = 0; }
    if (el === 6 || el === 8) ctl.jump = false;
  }
  label = 'aerial ' + i + ' d' + (A.d | 0);
}

// ---- jump strike (in the air, single jump + dodge)
function doJump() {
  var c = me, m = S, el = tick - m.t0;
  if (m.dodged) {
    var ed = tick - m.dodged;
    if (ed < 2) { ctl.jump = true; ctl.pitch = m.dp; ctl.yaw = m.dy; ctl.roll = 0; ctl.throttle = 1; return; }
    if (ed > 18 || (c.gr && ed > 6)) { S = { mode: 'none' }; recover(); return; }
    ctl.pitch = m.dp; ctl.yaw = m.dy; ctl.jump = false; ctl.throttle = 1;
    if (ed > 13) recover();
    return;
  }
  if (c.gr && el > 5) { S = { mode: 'none' }; return ground(); }
  if (el > 40) { S = { mode: 'none' }; recover(); return; }
  ctl.throttle = 1;
  ctl.jump = el < m.hold;
  // keep level, heading toward the ball
  var b = PA[p0], qx = b[0] - c.x, qy = b[1] - c.y, ql = hyp(qx, qy) + 1e-3;
  attitude(c, qx / ql, qy / ql, clamp((b[2] - c.z - 40) / ql, -0.2, 0.35), 0, 0, 1);
  if (c.flip && el < 38 && el >= m.hold) {
    if (refineAir(c, el, m.hold)) {
      label = 'jair ' + el + ' k' + RO.k + ' v' + RO.best.toFixed(2) + ' P' + PO;
      if (RO.k === 0) {
        var hl0 = hyp(c.fx, c.fy) + 1e-3, hx0 = c.fx / hl0, hy0 = c.fy / hl0, lf0 = RO.dx * hx0 + RO.dy * hy0, lr0 = -RO.dx * hy0 + RO.dy * hx0;
        m.dp = clamp(-lf0, -1, 1); m.dy = clamp(lr0, -1, 1); m.dodged = tick; ctl.jump = true; ctl.pitch = m.dp; ctl.yaw = m.dy; ctl.roll = 0;
      }
    }
    return;
  }
  if (el > m.hold) {
    // contact look-ahead
    var b2 = PA[p0 + 2], fx = c.x + c.vx * 2 * DT + 13.9 * c.fx, fy = c.y + c.vy * 2 * DT + 13.9 * c.fy, fz = c.z + c.vz * 2 * DT + 20;
    var rx = b2[0] - fx, ry = b2[1] - fy, rz = b2[2] - fz, d = sqrt(rx * rx + ry * ry + rz * rz);
    var closing = -(rx * (b2[3] - c.vx) + ry * (b2[4] - c.vy)) / (d + 1e-3);
    if (d < 172 && c.flip && el < 38) {
      // dodge toward the ball, biased to the wanted direction
      var ux = rx, uy = ry, ul = hyp(ux, uy) + 1e-3; ux = ux / ul + m.nx * 0.6; uy = uy / ul + m.ny * 0.6;
      var hl = hyp(c.fx, c.fy) + 1e-3, hx = c.fx / hl, hy = c.fy / hl, lf = ux * hx + uy * hy, lr = -(ux * hy - uy * hx);
      // right vector on the ground: use c.r
      lr = ux * c.rx + uy * c.ry; var nn = hyp(lf, lr) + 1e-3;
      m.dp = -lf / nn; m.dy = lr / nn; m.dodged = tick; ctl.jump = true; ctl.pitch = m.dp; ctl.yaw = m.dy; ctl.roll = 0;
    } else if (closing < -200 && el > 12 && d < 400) { S = { mode: 'none' }; }
  }
  label = 'jump ' + el;
}
// speed flip: params [pre-steer ticks, pre-steer, jump tick, side component, cancel end]
var KD = [609, 510, 792], kty = 0;
var KP = [[9, 0.35066, 9, 0.51553, 17, -27], [14, 0.1915, 7, 0.6431, 10, 0], [7, 0.6532, 15, 0.3221, 12, 0]], ksd = 1;
function doSpeedFlip() {
  var m = S, el = tick - m.t0, c = me;
  ctl.throttle = 1; ctl.steer = 0; ctl.boost = c.boost > 0; ctl.jump = false;
  var d = m.sd;
  if (el === 0) ctl.jump = true;
  else if (el === 1) { ctl.pitch = -1; ctl.yaw = 0; }
  else if (el === 2) { ctl.jump = true; ctl.pitch = -1; ctl.yaw = d * m.sp; }
  else if (el < m.ce) { ctl.pitch = 1; ctl.roll = d; ctl.yaw = d * 0.6; }
  else {
    var tx = KP[kty][5] * ksd - c.x, ty = -c.y, h = hyp(tx, ty) + 1;
    attitude(c, tx / h, ty / h, 0, 0, 0, 1);
    ctl.boost = c.boost > 0 && (c.fx * tx + c.fy * ty) / h > 0.8;
  }
  label = 'sflip ' + el;
  if (el > 8 && c.gr) { S = { mode: 'kick', kr: 0, t0: tick - 100, done: true }; kickoff(); }
}
function startFlip(dirp, diry) { S = { mode: 'flip', t0: tick, dp: dirp, dy: diry }; doFlip(); }
function doFlip() {
  var m = S, el = tick - m.t0, c = me;
  ctl.throttle = 1; ctl.steer = 0; ctl.boost = false;
  if (el < 2) { ctl.jump = true; return; }
  if (el === 2) { ctl.jump = false; ctl.pitch = m.dp; ctl.yaw = m.dy; return; }
  if (el < 5) { ctl.jump = true; ctl.pitch = m.dp; ctl.yaw = m.dy; return; }
  if (el < 20 && !c.gr) { ctl.pitch = m.dp; ctl.yaw = m.dy; return; }
  if (c.gr || el > 45) { S = { mode: 'none' }; if (c.gr) return ground(); }
  recover();
}

// ---------------------------------------------------------------- attacker
function attack() {
  var c = me, p, lpn = lastPlan;
  if (lpn !== null && (tick & 1) && lpn.at === tick - 1 && lpn.full === tick - 1 && lpn.tick - tick > 32 && lpn.ht - DT > 0.95 && !newPath && c.gr) {
    p = lpn; p.i--; p.t -= DT; p.ht -= DT; p.at = tick; p.E = hyp(p.px - c.x, p.py - c.y); if (p.direct) p.E = p.E > 130 ? p.E - 100 : 30;
    SF = distTable(c.vf > 0 ? c.vf : 0, c.boost, 75);
    drivePlan(c, p); return;
  }
  p = planStrike(c); if (p) p.full = tick;
  var maxA = p ? p.i - 6 : 75; if (maxA > 54 && goalS >= 0) maxA = 54;
  if (maxA > 12) {
    var a = planAerial(c, maxA);
    if (a) { S = { mode: 'aerial', t0: tick, end: a.tick, nx: a.nx, ny: a.ny, nz: a.nz, dbl: a.dbl, bx: a.bx, by: a.by, bz: a.bz }; doAerial(); return; }
  }
  if (!p) {
    // nothing reachable: head for the slice that is missed by the least
    var k = goalI < NP ? goalI - 1 : NP - 1, bi = k > 0 ? k : 0, bm = -1e9;
    for (var i = 0; i <= k; i += 3) {
      var q = PA[p0 + i]; if (q[2] > 300) continue;
      var dx = q[0] - c.x, dy = q[1] - c.y, dd = hyp(dx, dy), cs = dd > 1 ? (dx * c.fx + dy * c.fy) / dd : 1;
      var sl = lookup(SF, i * DT - turnLoss(1 - cs)) - dd; if (sl > 0) sl = 0; sl -= i * 2;
      if (sl > bm) { bm = sl; bi = i; }
    }
    var b = PA[p0 + bi];
    steerTo(c, b[0], clamp(b[1], -5050, 5000), 17, 2300, true);
    label = 'chase ' + bi; return;
  }
  drivePlan(c, p);
}
function drivePlan(c, p) {
  var E = p.E;
  if (c.gr && c.uz > 0.95 && p.t < 0.9 && c.vf > -50 && refine(c, p)) return;
  aimPoint(c, p); var tx = AX, ty = AY;
  var need = E / (p.t > 0.02 ? p.t : 0.02);
  var spd = planSpeed(p);
  steerTo(c, tx, ty, 17, spd, true);
  label = 'strike t' + p.t.toFixed(2) + ' z' + (p.bz | 0) + ' k' + p.k + ' v' + (p.val === undefined ? 0 : p.val).toFixed(2) + ' H' + (p.ht === undefined ? 0 : p.ht * 30).toFixed(0) + (p.old ? ' old' : '');
  if (!c.gr) { recover(); return; }
  var hd = (p.bx - c.x) * c.fx + (p.by - c.y) * c.fy, sd = abs((p.bx - c.x) * c.rx + (p.by - c.y) * c.ry);
  if (p.jt > 0) {
    if (p.t <= p.jt + 0.05 && c.uz > 0.9 && hd > 0) {
      var h = p.bz - 62, hold = h < 57 ? Math.ceil(p.jt * 30) : 6; if (hold < 1) hold = 1;
      S = { mode: 'jump', t0: tick, hold: hold, nx: p.nx, ny: p.ny, dodged: 0 }; doJump();
    }
  } else if (c.uz > 0.9 && p.t < 0.26 && p.t > 0.16 && c.vf < 1900 && c.vf > 500 && hd > 150 && sd < 60) {
    S = { mode: 'jump', t0: tick, hold: 1, nx: p.nx, ny: p.ny, dodged: 0 }; doJump();
  }
}

// ---------------------------------------------------------------- positioning
function pickBoost(c, dx, dy, maxDet, maxY) {
  var best = null, bs = 0, need = 100 - c.boost;
  if (need < 12) return null;
  var base = hyp(dx - c.x, dy - c.y);
  for (var i = 0; i < pads.length; i++) {
    var p = pads[i], px = sgn * p.pos[0], py = sgn * p.pos[1];
    var d1 = hyp(px - c.x, py - c.y);
    if (!p.is_active && p.cooldown > d1 / 1500) continue;
    if (py > maxY) continue;
    var det = d1 + hyp(px - dx, py - dy) - base;
    var cs = d1 > 1 ? ((px - c.x) * c.fx + (py - c.y) * c.fy) / d1 : 1;
    det += (1 - cs) * 350;
    var md = maxDet * (p.is_big ? 1 : 0.35);
    if (det > md) continue;
    var gain = p.is_big ? need : (need < 12 ? need : 12);
    var sc = gain * 14 - det * (p.is_big ? 0.5 : 0.6);
    if (sc > bs) { bs = sc; best = [px, py, p.is_big]; }
  }
  return best;
}
function support(role) {
  var c = me, b = PA[p0], bf = PA[p0 + 20], tx, ty;
  var bx = bf[0], by = clamp(bf[1], -5000, 5000);
  if (role === 2) {
    ty = by - 1900; tx = bx * 0.45;
    if (by < -1500) { ty = by - 1300; tx = bx * 0.3; }
    if (ty < -4500) ty = -4500;
    if (ty > 2800) ty = 2800;
  } else {
    ty = by - 4300; tx = -clamp(bx * 0.3, -700, 700);
    if (ty < -4600) ty = -4600;
    if (ty > -300) ty = -300;
  }
  var danger = by < -1500 && b[1] < 0;
  // keep away from the ball
  var ddx = tx - b[0], ddy = ty - b[1], dd = hyp(ddx, ddy);
  if (dd < 1000) { tx = b[0] + ddx / (dd + 1) * 1000; ty = b[1] - abs(ddy) / (dd + 1) * 1000; if (ty < -4900) ty = -4900; }
  var bp = null;
  if (c.boost < 88) bp = pickBoost(c, tx, ty, danger ? (role === 3 ? 500 : 900) : (c.boost < 40 ? 3000 : 1500), role === 3 ? (b[1] - 1500 > -2400 ? b[1] - 1500 : -2400) : b[1] + 300);
  if (bp && hyp(bp[0] - b[0], bp[1] - b[1]) < 900) bp = null;
  var gx = bp ? bp[0] : tx, gy = bp ? bp[1] : ty, D = hyp(gx - c.x, gy - c.y);
  var spd = bp ? 2300 : D > 2500 ? 2300 : D > 300 ? 500 + D * 0.6 : D > 120 ? 400 : 0;
  if (!bp && D < 350) {
    // face the ball while waiting
    steerTo(c, b[0], b[1], 17, D < 200 ? 0 : 350, false);
    if (abs(c.vf) < 120) { ctl.throttle = 0.25; }
  } else steerTo(c, gx, gy, 17, spd, bp ? bp[2] && D > 800 : D > 1500 && (c.boost > 50 || (danger && c.y > b[1] - 500)));
  label = (role === 2 ? 'second' : 'third') + (bp ? ' boost' : '');
}

// ---------------------------------------------------------------- kickoff
function kickoff() {
  var c = me, d = hyp(c.x, c.y), i, first = true, rank = 0;
  for (i = 0; i < mates.length; i++) {
    var m = mates[i], md = hyp(m.x, m.y);
    if (m.id === c.id) continue;
    if (md < d - 60 || (abs(md - d) <= 60 && m.x < c.x)) { rank++; }
  }
  if (S.kr === undefined || S.mode !== 'kick') S = { mode: 'kick', kr: rank, t0: tick };
  if (S.kr === 0 && lead >= 4) { steerTo(c, 0, 0, 17, 1400, false); label = 'kick calm'; }
  else if (S.kr === 0) {
    steerTo(c, d > 260 ? KP[kty][5] * ksd : 0, 0, 17, 2300, true);
    if (d > 2300 && c.x * c.x > 200 * 200 && abs(c.x) < 1000) steerTo(c, 0, -2700, 17, 2300, true);
    if (!S.done) {
      if (S.go === undefined && c.vf > 5) S.go = tick;
      var kt = S.go === undefined ? 0 : tick - S.go, ty = abs(c.x) > 1000 ? 0 : abs(c.x) > 100 ? 1 : 2;
      if (S.ty === undefined) { S.ty = ty; kty = ty; ksd = c.x > 0 ? 1 : -1; S.sd = c.x > 0 ? 1 : -1; }
      var P = KP[S.ty];
      if (kt < P[0]) { ctl.steer = -S.sd * P[1]; ctl.boost = c.boost > 0; ctl.throttle = 1; }
      if (kt >= P[2] && c.gr) { S = { mode: 'sflip', t0: tick, sd: S.sd, sp: P[3], ce: P[4] }; doSpeedFlip(); return; }
    }
    if (d < KD[kty] && c.gr) { S = { mode: 'jump', t0: tick, hold: 1, nx: 0, ny: 1, dodged: 0 }; doJump(); }
    label = 'kick';
  } else if (S.kr === 1) {
    steerTo(c, clamp(c.x, -300, 300), -1700, 17, d > 2600 ? 1700 : 500, false); label = 'kick2';
  } else {
    var bp = pickBoost(c, 0, -4600, 5000, 0);
    if (bp) steerTo(c, bp[0], bp[1], 17, 2300, true); else support(3);
    label = 'kick3';
  }
}

// ---------------------------------------------------------------- team roles (identical in every sandbox)
function thirdKey(c) { return c.y + 0.6 * c.vy + (c.gr ? 0 : 600) + (c.id === team.third ? -300 : 0) + (c.demo ? 3000 : 0); }
function assignRoles(force) {
  var i, c, best = null, bs = 1e9;
  if (!force && (tick % 3) !== 0 && team.att >= 0) { oppEta -= DT; return; }
  for (i = 0; i < cars.length; i++) computeEta(cars[i]);
  for (i = 0; i < mates.length; i++) {
    c = mates[i];
    var b = PA[p0 + (c.etaI < NP ? c.etaI : NP - 1)];
    var e = c.eta, dy = b[1] - c.y, dx = b[0] - c.x, d = sqrt(dx * dx + dy * dy) + 1;
    if (dy < 0) e += 0.8 * (-dy / d) + 0.1;            // wrong side of the ball
    if (!c.gr && c.z > 150) e += 0.15;
    if (c.id === team.att) e -= 0.25;
    c.adj = e;
    if (e < bs) { bs = e; best = c; }
  }
  team.att = best.id;
  oppEta = 9;
  for (i = 0; i < opps.length; i++) if (opps[i].eta < oppEta) oppEta = opps[i].eta;
  var o = [];
  for (i = 0; i < mates.length; i++) if (mates[i].id !== best.id) o.push(mates[i]);
  if (o.length === 2) {
    var bb = PA[p0 + 15];
    var ka = o[0].y + (o[0].id === team.third ? -500 : 0) + (o[0].demo ? 3000 : 0), kb = o[1].y + (o[1].id === team.third ? -500 : 0) + (o[1].demo ? 3000 : 0);
    team.third = ka <= kb ? o[0].id : o[1].id;
  } else team.third = o.length ? o[0].id : -1;
}

function ground() {
  var c = me;
  if (!c.gr) { recover(); return; }
  if (team.att === c.id || (goalS < 0 && goalI < 100 && team.third === c.id)) attack();
  else support(team.third === c.id ? 3 : 2);
}

function think(obs) {
  sgn = obs.my_team === 'blue' ? 1 : -1;
  lead = sgn * (obs.score_blue - obs.score_orange);
  var bl = obs.ball, i;
  ball = [sgn * bl.pos[0], sgn * bl.pos[1], bl.pos[2], sgn * bl.vel[0], sgn * bl.vel[1], bl.vel[2], sgn * bl.ang_vel[0], sgn * bl.ang_vel[1], bl.ang_vel[2]];
  updatePath(ball);
  cars = []; mates = []; opps = []; me = null; pads = obs.pads;
  for (i = 0; i < obs.cars.length; i++) {
    var c = view(obs.cars[i], sgn); cars.push(c);
    if (c.team === obs.my_team) mates.push(c); else opps.push(c);
    if (c.id === obs.my_car_id) me = c;
  }
  var kick = obs.is_kickoff_pause || (abs(ball[0]) < 1 && abs(ball[1]) < 1 && abs(ball[3]) + abs(ball[4]) < 1 && ball[2] < 200);
  if (me.demo) { S = { mode: 'none' }; assignRoles(); return; }
  assignRoles();
  if (kick && mates.length > 1) { if (S.mode === 'sflip') { doSpeedFlip(); return; } if (S.mode === 'jump' || S.mode === 'flip') { } else { kickoff(); return; } }
  else if (S.mode === 'kick' || S.mode === 'sflip') S = { mode: 'none' };
  if (S.mode === 'aerial') doAerial();
  else if (S.mode === 'jump') doJump();
  else if (S.mode === 'flip') doFlip();
  else ground();
}
var DEBUG = false;
return {
  bot: {
    reset: function (meta) { resetAll(); },
    step: function (obs) {
      tick++;
      ctl = { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
      label = '';
      if (DEBUG) think(obs);
      else try { think(obs); } catch (e) { label = 'err ' + e; ctl.throttle = 1; S = { mode: 'none' }; }
      var k, ks = ['throttle', 'steer', 'pitch', 'yaw', 'roll'];
      for (k = 0; k < 5; k++) if (!(ctl[ks[k]] >= -1 && ctl[ks[k]] <= 1)) ctl[ks[k]] = 0;
      return { controls: ctl, intent: { role: team.att === obs.my_car_id ? 'attack' : 'support', label: label } };
    }
  }
};
})();
