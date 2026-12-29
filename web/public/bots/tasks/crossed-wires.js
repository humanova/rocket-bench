var RocketBotModule = (function () {
"use strict";
var CFG = {"N":50,"HOR":42,"vmax":365.06,"kp":7.3073,"kd":2.1297,"alim":1482.2,"kf":0.076448,"kfb":-0.10272,"dith":0.15,"zlo":0.4,"zmin":950,"sparse":0.5,"NL":14,"cb":0.32636,"kby":1.6286,"gate":0.46873,"vb":25.024,"khz":1.6738,"G":467.7,"ka":9.2866,"kb":1.7756,"kr":0.15,"kro":0.6105,"wbel":8,"kzp":2.5661,"kv":0.00043712,"sig":0.32181,"wv":0.73567,"wz":1.1177,"wrel":0.47147,"wterm":6.2256,"wh":0.32747,"ww":0.073976,"wgap":0.22732,"tt":0.40134,"wtt":3.4354,"wtw":0.071193,"wtilt":0.20805,"zoff":16.25,"tau":1.229,"kdt":0.9};
var TS = 2 * Math.PI / 65536 * 1000, TP = 130 * TS, TY = 95 * TS, TR = 400 * TS, DP = 30 * TS, DY = 20 * TS, DR = 50 * TS;
var HX = 60.2535, HY = 43.3497, HZ = 19.32955, OX = 13.8757, OZ = 20.755, RB = 91.25;
var I1 = (4 * HY * HY + 4 * HZ * HZ) / 12, I2 = (4 * HX * HX + 4 * HZ * HZ) / 12, I3 = (4 * HX * HX + 4 * HY * HY) / 12;
var MC = 180, MB = 30, J1 = 1 / (I1 * MC), J2 = 1 / (I2 * MC), J3 = 1 / (I3 * MC), IMB = 1 / MC + 1 / MB, AB = 1058.3334, AT = 66.667, GR = 650;
var sqrt = Math.sqrt, abs = Math.abs, random = Math.random;
var NK = 5, NP = 3 * NK, KDT = 0.24;
// ---- shared "registers"
var X = new Float64Array(24);     // state now (after lag): P v w f u B V bw(3), n
var th = new Float64Array(NP), best = new Float64Array(NP), tphase = 0;
var out = new Float64Array(8);    // first command: pitch yaw roll boost
var WI = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]); // inverse wiring
var D = new Float64Array([1, 0, 0]);                 // thrust direction in body frame
var BC = new Float64Array(6);
function curve(x) { return x < 500 ? 0.65 : x < 2300 ? 0.65 - 0.1 * (x - 500) / 1800 : 0.55 - 0.25 * (x - 2300) / 2300; }

// closed loop rollout; returns cost. rec: store first command in out
function rollout(hor, rec, lim) {
  var px = X[0], py = X[1], pz = X[2], vx = X[3], vy = X[4], vz = X[5], wx = X[6], wy = X[7], wz = X[8],
    fx = X[9], fy = X[10], fz = X[11], ux = X[12], uy = X[13], uz = X[14],
    bx = X[15], by = X[16], bz = X[17], bvx = X[18], bvy = X[19], bvz = X[20], sx = X[21], sy = X[22], sz = X[23], bn = X[24];
  var W0 = WI[0], W1 = WI[1], W2 = WI[2], W3 = WI[3], W4 = WI[4], W5 = WI[5], W6 = WI[6], W7 = WI[7], W8 = WI[8];
  var d0 = D[0], d1 = D[1], d2 = D[2];
  var tx = BC[0], ty = BC[1], tz = BC[2], stage = 0;
  var kp = CFG.kp, kd = CFG.kd, G = CFG.G, ka = CFG.ka, kb = CFG.kb, kr = CFG.kr, kro = CFG.kro, wbel = CFG.wbel, kzp = CFG.kzp, kv = CFG.kv, alim = CFG.alim, kf = CFG.kf, kfb = CFG.kfb, kby = CFG.kby, gate = CFG.gate, vb = CFG.vb, khz = CFG.khz, vmax = CFG.vmax,
    wv = CFG.wv / 90000, wzz = CFG.wz / 90000, wrel = CFG.wrel / 10000, wtilt = CFG.wtilt, wh = CFG.wh, ww = CFG.ww * 0.1, wgap = CFG.wgap * 0.0001, zoff = CFG.zoff, zmin = CFG.zmin, zlo = CFG.zlo, cb = CFG.cb, itau = 1 / CFG.tau;
  var cost = 0, k, i, hit = -X[25], tk = 0;
  for (k = 0; k < hor; k++) {
    var rx = uy * fz - uz * fy, ry = uz * fx - ux * fz, rz = ux * fy - uy * fx;
    // ball velocity target
    var gx = tx - bx, gy = ty - by, gz = tz - bz, gd = sqrt(gx * gx + gy * gy + gz * gz);
    if (gd < 270) {
      cost -= 2.5 * (1 - 0.5 * k / hor) * (stage === 0 ? 1 : 0.7);
      stage++; 
      if (stage === 1) { tx = BC[3]; ty = BC[4]; tz = BC[5]; } 
      gx = tx - bx; gy = ty - by; gz = tz - bz;
    }
    var gh = sqrt(gx * gx + gy * gy) + 1e-3, tze = tz;
    if (tz < zmin) { var fz_ = zlo + (gh - 200) * 0.0016 * (1 - zlo); if (fz_ > 1) fz_ = 1; else if (fz_ < zlo) fz_ = zlo; tze = tz + (zmin - tz) * fz_; }
    gz = tze - bz; var sp = gh * itau; if (sp > vmax) sp = vmax; sp /= gh;
    var tvx = gx * sp, tvy = gy * sp, tvz = gz * 1.0; if (tvz > 250) tvz = 250; else if (tvz < -250) tvz = -250;
    var evx = tvx - bvx, evy = tvy - bvy, evz = tvz - bvz;
    // plan parameters (piecewise linear)
    var kt = (k * 0.0333333 + tphase) / KDT, ki = kt | 0; if (ki > NK - 2) { ki = NK - 2; } kt -= ki; if (kt > 1) kt = 1;
    ki *= 3; var k1 = 1 - kt;
    var q0 = th[ki] * k1 + th[ki + 3] * kt, q1 = th[ki + 1] * k1 + th[ki + 4] * kt, q2 = th[ki + 2] * k1 + th[ki + 5] * kt;
    // desired contact normal
    var nx = kv * evx + kfb * (fx - d0 * fx - d1 * rx - d2 * ux), ny = kv * evy + kfb * (fy - d0 * fy - d1 * ry - d2 * uy), nl = 165.4 / sqrt(1 + nx * nx + ny * ny);
    var ex = bx - px - nx * nl - 20.755 * ux, ey = by - py - ny * nl - 20.755 * uy, ez = bz - pz - nl - 20.755 * uz;
    var rvx = bvx - vx, rvy = bvy - vy, rvz = bvz - vz;
    // desired thrust direction
    var ax = kp * ex + kd * rvx + kf * evx + q0 * 600, ay = kp * ey + kd * rvy + kf * evy + q1 * 600, al = sqrt(ax * ax + ay * ay);
    if (al > alim) { al = alim / al; ax *= al; ay *= al; }
    var az = G;
    al = 1 / sqrt(ax * ax + ay * ay + az * az); ax *= al; ay *= al; az *= al;
        // body frame of desired direction
    var a0 = ax * fx + ay * fy + az * fz, a1 = ax * rx + ay * ry + az * rz, a2 = ax * ux + ay * uy + az * uz;
    // rotation taking D to a: phi = D x a (coords f,r,u with r = u x f => f x r = u)
    // cross in basis (f,r,u): right handed since f x r = u
    var ph1 = d2 * a0 - d0 * a2, ph2 = d0 * a1 - d1 * a0, c0 = d0 * a0 + d1 * a1 + d2 * a2;
    if (c0 < 0.2) { var ss = 1 / sqrt(ph1 * ph1 + ph2 * ph2 + 0.01); ph1 *= ss; ph2 *= ss; }
    var want = c0 > gate && ez * kzp + rvz + vb + q2 * 400 + khz * evz > 0 ? 1 : 0;
    var wp = -(wx * rx + wy * ry + wz * rz), wya = wx * ux + wy * uy + wz * uz, wr = -(wx * fx + wy * fy + wz * fz);
    var cp = -ka * ph1 * 1 - kb * wp, cy = ka * ph2 - kby * wya, cr = -kr * wr;
    var rlx = bx - px, rly = by - py, rlz = bz - pz, sy_ = rlx * rx + rly * ry + rlz * rz, sz_ = rlx * ux + rly * uy + rlz * uz;
    if (sz_ < 0) sy_ = sy_ > 0 ? sy_ - sz_ : sy_ + sz_; sy_ *= 0.01 * kro; if (sy_ > 0.6) sy_ = 0.6; else if (sy_ < -0.6) sy_ = -0.6; cr += sy_;
    var m = abs(cp); i = abs(cy); if (i > m) m = i; if (m > 1) { cp /= m; cy /= m; } if (cr > 0.5) cr = 0.5; else if (cr < -0.5) cr = -0.5;
    var e0 = W0 * cp + W1 * cy + W2 * cr, e1 = W3 * cp + W4 * cy + W5 * cr, e2 = W6 * cp + W7 * cy + W8 * cr;
    m = abs(e0); i = abs(e1); if (i > m) m = i; i = abs(e2); if (i > m) m = i;
    if (m > 1) { m = 1 / m; cp *= m; cy *= m; cr *= m; e0 *= m; e1 *= m; e2 *= m; }
    if (rec && k === 0) { out[0] = e0; out[1] = e1; out[2] = e2; out[3] = want; }
    var on = want || (bn > 0 && bn < 3); bn = on ? bn + 1 : 0;
    var T0 = (on ? AB * d0 : 0) + AT, T1 = on ? AB * d1 : 0, T2 = on ? AB * d2 : 0;
    // ---- physics
    var relx = bx - px, rely = by - py, relz = bz - pz;
    var dist2 = relx * relx + rely * rely + relz * relz;
    var n = 1, h = 1 / 30, c1 = 0.625, c2 = 0.375;
    if (dist2 < 44100) {
      var lx = relx * fx + rely * fy + relz * fz - OX, ly = relx * rx + rely * ry + relz * rz, lz = relx * ux + rely * uy + relz * uz - OZ;
      if (lz < -45) {
        var ex_ = lx > 44 ? lx - 44 : lx < -54 ? lx + 54 : 0, ey_ = ly > 35 ? ly - 35 : ly < -35 ? ly + 35 : 0, ez_ = lz + 49; if (ez_ > 0) ez_ = 0;
        ex_ = ex_ * ex_ + ey_ * ey_ + ez_ * ez_; if (ex_ < 12500) { cost += ex_ < 9200 ? wbel : wbel * 0.25; }
      }
      var qx = lx > HX ? HX : lx < -HX ? -HX : lx, qy = ly > HY ? HY : ly < -HY ? -HY : ly, qz = lz > HZ ? HZ : lz < -HZ ? -HZ : lz;
      lx -= qx; ly -= qy; lz -= qz; var gap = sqrt(lx * lx + ly * ly + lz * lz) - RB;
      if (gap < 8 || gap < 4 + 0.036 * (sqrt(rvx * rvx + rvy * rvy + rvz * rvz) + 100)) { n = 4; h = 1 / 120; c1 = 1; c2 = 0; }
    }
    for (i = 0; i < n; i++) {
      var jx = 0, jy = 0, jz = 0, tq0 = 0, tq1 = 0, tq2 = 0, xx = 0, xy = 0, xz = 0, ct = false;
      if (i > 0) {
        rx = uy * fz - uz * fy; ry = uz * fx - ux * fz; rz = ux * fy - uy * fx;
        wp = -(wx * rx + wy * ry + wz * rz); wya = wx * ux + wy * uy + wz * uz; wr = -(wx * fx + wy * fy + wz * fz);
      }
      // body rates: aP about -r, aY about u, aR about -f
      var aP = cp * TP - wp * DP * (1 - abs(cp)), aY = cy * TY - wya * DY * (1 - abs(cy)), aR = cr * TR - wr * DR;
      var wxo = wx, wyo = wy, wzo = wz;
      wx += h * (-rx * aP + ux * aY - fx * aR); wy += h * (-ry * aP + uy * aY - fy * aR); wz += h * (-rz * aP + uz * aY - fz * aR);
      var mx = wxo + c1 * (wx - wxo), my = wyo + c1 * (wy - wyo), mz = wzo + c1 * (wz - wzo);
      if (n === 1) {
        var p2 = (mx * mx + my * my + mz * mz) * h * h, s1 = (1 - p2 / 6) * h, s2 = (0.5 - p2 / 24) * h * h;
        var kx = my * fz - mz * fy, ky = mz * fx - mx * fz, kz = mx * fy - my * fx;
        var ofx = fx, ofy = fy, ofz = fz;
        fx += s1 * kx + s2 * (my * kz - mz * ky); fy += s1 * ky + s2 * (mz * kx - mx * kz); fz += s1 * kz + s2 * (mx * ky - my * kx);
        kx = my * uz - mz * uy; ky = mz * ux - mx * uz; kz = mx * uy - my * ux;
        var oux = ux, ouy = uy, ouz = uz;
        ux += s1 * kx + s2 * (my * kz - mz * ky); uy += s1 * ky + s2 * (mz * kx - mx * kz); uz += s1 * kz + s2 * (mx * ky - my * kx);
        // thrust
        var Tx = T0 * (ofx + c2 * (fx - ofx)) + T1 * rx + T2 * (oux + c2 * (ux - oux)), Ty = T0 * (ofy + c2 * (fy - ofy)) + T1 * ry + T2 * (ouy + c2 * (uy - ouy)), Tz = T0 * (ofz + c2 * (fz - ofz)) + T1 * rz + T2 * (ouz + c2 * (uz - ouz)) - GR;
        px += h * (vx + Tx * h * 0.625); py += h * (vy + Ty * h * 0.625); pz += h * (vz + Tz * h * 0.625);
        vx += h * Tx; vy += h * Ty; vz += h * Tz;
        bx += h * bvx; by += h * bvy; bz += h * (bvz - GR * h * 0.625);
        bvx *= 0.998985; bvy *= 0.998985; bvz = bvz * 0.998985 - GR * h;
      } else {
        var ovx = vx, ovy = vy, ovz = vz;
        vx += h * (T0 * fx + T1 * rx + T2 * ux); vy += h * (T0 * fy + T1 * ry + T2 * uy); vz += h * (T0 * fz + T1 * rz + T2 * uz - GR);
        var obx = bvx, oby = bvy, obz = bvz;
        bvx *= 0.9997462; bvy *= 0.9997462; bvz = bvz * 0.9997462 - GR * h;
        // contact check
        relx = bx - px; rely = by - py; relz = bz - pz;
        lx = relx * fx + rely * fy + relz * fz - OX; ly = relx * rx + rely * ry + relz * rz; lz = relx * ux + rely * uy + relz * uz - OZ;
        qx = lx > HX ? HX : lx < -HX ? -HX : lx; qy = ly > HY ? HY : ly < -HY ? -HY : ly; qz = lz > HZ ? HZ : lz < -HZ ? -HZ : lz;
        lx -= qx; ly -= qy; lz -= qz; var ds = sqrt(lx * lx + ly * ly + lz * lz); gap = ds - RB;
        if (gap < 1.3 && ds > 1) {
          // body-frame normal n, car lever (qx+OX,qy,qz+OZ), ball lever -RB n
          var il = 1 / ds, n0 = lx * il, n1 = ly * il, n2 = lz * il; qx += OX; qz += OZ;
          // relative velocity in body frame
          var w0 = wx * fx + wy * fy + wz * fz, w1 = wx * rx + wy * ry + wz * rz, w2 = wx * ux + wy * uy + wz * uz;
          var s0 = sx * fx + sy * fy + sz * fz, s1_ = sx * rx + sy * ry + sz * rz, s2_ = sx * ux + sy * uy + sz * uz;
          var gxr = bvx - vx, gyr = bvy - vy, gzr = bvz - vz;
          var g0 = gxr * fx + gyr * fy + gzr * fz - (w1 * qz - w2 * qy) - RB * (s1_ * n2 - s2_ * n1),
            g1 = gxr * rx + gyr * ry + gzr * rz - (w2 * qx - w0 * qz) - RB * (s2_ * n0 - s0 * n2),
            g2 = gxr * ux + gyr * uy + gzr * uz - (w0 * qy - w1 * qx) - RB * (s0 * n1 - s1_ * n0);
          var vn = g0 * n0 + g1 * n1 + g2 * n2;
          if (vn < 0) {
            var t0 = g0 - vn * n0, t1 = g1 - vn * n1, t2 = g2 - vn * n2, vt = sqrt(t0 * t0 + t1 * t1 + t2 * t2), it = vt > 1e-6 ? 1 / vt : 0;
            t0 *= it; t1 *= it; t2 *= it;
            // lever cross products (car)
            var a0_ = qy * n2 - qz * n1, a1_ = qz * n0 - qx * n2, a2_ = qx * n1 - qy * n0, b0_ = qy * t2 - qz * t1, b1_ = qz * t0 - qx * t2, b2_ = qx * t1 - qy * t0;
            var Kn = IMB + a0_ * a0_ * J1 + a1_ * a1_ * J2 + a2_ * a2_ * J3, Kt = IMB + 2.5 / MB + b0_ * b0_ * J1 + b1_ * b1_ * J2 + b2_ * b2_ * J3, Kx = a0_ * b0_ * J1 + a1_ * b1_ * J2 + a2_ * b2_ * J3;
            var dt = 1 / (Kn * Kt - Kx * Kx), jn = (-vn * Kt + vt * Kx) * dt, jt = (-vt * Kn + vn * Kx) * dt;
            if (jt < -2 * jn || jn < 0) { jn = -vn / (Kn - 2 * Kx > 0.005 ? Kn - 2 * Kx : 0.005); jt = -2 * jn; }
            var j0 = jn * n0 + jt * t0, j1 = jn * n1 + jt * t1, j2 = jn * n2 + jt * t2;
            jx = fx * j0 + rx * j1 + ux * j2; jy = fy * j0 + ry * j1 + uy * j2; jz = fz * j0 + rz * j1 + uz * j2;
            bvx += jx / MB; bvy += jy / MB; bvz += jz / MB; vx -= jx / MC; vy -= jy / MC; vz -= jz / MC;
            tq0 = -(qy * j2 - qz * j1) * J1; tq1 = -(qz * j0 - qx * j2) * J2; tq2 = -(qx * j1 - qy * j0) * J3;
            wx += fx * tq0 + rx * tq1 + ux * tq2; wy += fy * tq0 + ry * tq1 + uy * tq2; wz += fz * tq0 + rz * tq1 + uz * tq2;
            var bi = -RB * 2.5 / (MB * RB * RB); tq0 = bi * (n1 * j2 - n2 * j1); tq1 = bi * (n2 * j0 - n0 * j2); tq2 = bi * (n0 * j1 - n1 * j0);
            sx += fx * tq0 + rx * tq1 + ux * tq2; sy += fy * tq0 + ry * tq1 + uy * tq2; sz += fz * tq0 + rz * tq1 + uz * tq2;
          }
          if (tk > hit + 1) {
            hit = tk; var ox = obx - ovx, oy = oby - ovy, oz = obz - ovz, rs = sqrt(ox * ox + oy * oy + oz * oz);
            var hx = relx, hy = rely, hz = relz * 0.35, hl = 1 / sqrt(hx * hx + hy * hy + hz * hz); hx *= hl; hy *= hl; hz *= hl;
            hl = 0.35 * (hx * fx + hy * fy + hz * fz); hx -= hl * fx; hy -= hl * fy; hz -= hl * fz;
            hl = rs * curve(rs) / sqrt(hx * hx + hy * hy + hz * hz); xx = hx * hl; xy = hy * hl; xz = hz * hl; ct = true;
          }
        }
        // integrate
        p2 = (wx * wx + wy * wy + wz * wz) * h * h; s1 = h; s2 = 0.5 * h * h;
        kx = wy * fz - wz * fy; ky = wz * fx - wx * fz; kz = wx * fy - wy * fx;
        fx += s1 * kx + s2 * (wy * kz - wz * ky); fy += s1 * ky + s2 * (wz * kx - wx * kz); fz += s1 * kz + s2 * (wx * ky - wy * kx);
        kx = wy * uz - wz * uy; ky = wz * ux - wx * uz; kz = wx * uy - wy * ux;
        ux += s1 * kx + s2 * (wy * kz - wz * ky); uy += s1 * ky + s2 * (wz * kx - wx * kz); uz += s1 * kz + s2 * (wx * ky - wy * kx);
        px += h * vx; py += h * vy; pz += h * vz; bx += h * bvx; by += h * bvy; bz += h * bvz;
        if (ct) { bvx += xx; bvy += xy; bvz += xz; }
        tk++;
      }
    }
    if (n === 1) tk += 4;
    m = wx * wx + wy * wy + wz * wz; if (m > 30.25) { m = 5.5 / sqrt(m); wx *= m; wy *= m; wz *= m; }
    // ---- running cost
    evx = tvx - bvx; evy = tvy - bvy; evz = tvz - bvz;
    rx = uy * fz - uz * fy; ry = uz * fx - ux * fz; rz = ux * fy - uy * fx;
    var tdx = d0 * fx + d1 * rx + d2 * ux, tdy = d0 * fy + d1 * ry + d2 * uy, tdz = d0 * fz + d1 * rz + d2 * uz;
    ex = bx - px - 165 * (fx + cb * (tdx - fx)) - 20.755 * ux; ey = by - py - 165 * (fy + cb * (tdy - fy)) - 20.755 * uy; ez = bz - pz - 165;
    var hz = (tze - bz - bvz * abs(bvz) * 0.00077 + zoff) * 0.0033; if (hz > 1) hz = 2 * hz - 1; else hz = hz * hz;
    m = ex * ex + ey * ey;
    cost += (evx * evx + evy * evy) * wv + evz * evz * wzz + hz * wh + m * wrel + wtilt * (1 - tdz) * 4 + ww * (wx * wx + wy * wy);
    if (ez > 60) cost += (ez - 60) * (ez - 60) * wgap; else if (ez < -40) cost += (ez + 40) * (ez + 40) * wrel;
    if (pz < 330) cost += 1 + (330 - pz) * 0.02; if (bz > 1700) cost += 1 + (bz - 1700) * 0.02;
    if (cost > lim) return 1e9;
    if (px > 3200 || px < -3200 || py > 4200 || py < -4200) cost += 3;
  }
  // terminal: relative lateral state extrapolated
  rvx = bvx - vx; rvy = bvy - vy; rvz = bvz - vz;
  ex += CFG.tt * rvx; ey += CFG.tt * rvy; m = ex * ex + ey * ey;
  cost += CFG.wterm * 0.0001 * m;
  cost += CFG.wtt * (1 - tdz) * 10 + CFG.wtw * (wx * wx + wy * wy);
  if (ez > 250) cost += (ez - 250) * (ez - 250) * 0.0002; if (ez < -20) cost += (ez + 20) * (ez + 20) * 0.001;
  if (rvz < -500) cost += (rvz + 500) * (rvz + 500) * 0.0001;
  return cost / 1;
}
var info = {};
function gauss() { return (random() + random() + random() - 1.5) * 2; }
function plan(N) {
  var i, j, c, bc, s;
  for (i = 0; i < NP; i++) th[i] = best[i];
  bc = rollout(CFG.HOR, true, 1e9); var b0 = out[0], b1 = out[1], b2 = out[2], b3 = out[3];
  for (j = 0; j < N; j++) {
    if (j === 0) for (i = 0; i < NP; i++) th[i] = 0;
    else { s = CFG.sig * (j % 3 === 0 ? 1 : j % 3 === 1 ? 0.35 : 0.1);
      if (random() < CFG.sparse) { for (i = 0; i < NP; i++) th[i] = best[i]; i = 3 * (random() * 4 | 0); s *= 1.5; th[i] += s * gauss(); th[i + 1] += s * gauss(); th[i + 2] += s * gauss(); }
      else for (i = 0; i < NP; i += 3) { th[i] = best[i] + s * gauss(); th[i + 1] = best[i + 1] + s * gauss(); th[i + 2] = best[i + 2] + s * gauss(); } }
    c = rollout(CFG.HOR, true, bc + 3);
    if (c < bc) { bc = c; for (i = 0; i < NP; i++) best[i] = th[i]; b0 = out[0]; b1 = out[1]; b2 = out[2]; b3 = out[3]; }
  }
  out[0] = b0; out[1] = b1; out[2] = b2; out[3] = b3; info.cost = bc;
}
// ---------------------------------------------------------------- exact 4 tick step on a state array
// S: 0 P, 3 v, 6 w, 9 f, 12 u, 15 B, 18 V, 21 bw, 24 burn steps, 25 ticks since last hit
var H = 1 / 120;
function clip(x) { return x > 1 ? 1 : x < -1 ? -1 : x; }
function step4(S, cp, cy, cr, boost, ball) {
  var on = boost || (S[24] > 0 && S[24] < 3), t, i; S[24] = on ? S[24] + 1 : 0;
  var T0 = AT + (on ? AB * D[0] : 0), T1 = on ? AB * D[1] : 0, T2 = on ? AB * D[2] : 0;
  for (t = 0; t < 4; t++) {
    var fx = S[9], fy = S[10], fz = S[11], ux = S[12], uy = S[13], uz = S[14], wx = S[6], wy = S[7], wz = S[8];
    var rx = uy * fz - uz * fy, ry = uz * fx - ux * fz, rz = ux * fy - uy * fx;
    var wp = -(wx * rx + wy * ry + wz * rz), wya = wx * ux + wy * uy + wz * uz, wr = -(wx * fx + wy * fy + wz * fz);
    var aP = cp * TP - wp * DP * (1 - abs(cp)), aY = cy * TY - wya * DY * (1 - abs(cy)), aR = cr * TR - wr * DR;
    wx += H * (-rx * aP + ux * aY - fx * aR); wy += H * (-ry * aP + uy * aY - fy * aR); wz += H * (-rz * aP + uz * aY - fz * aR);
    var ovx = S[3], ovy = S[4], ovz = S[5], vx = ovx + H * (T0 * fx + T1 * rx + T2 * ux), vy = ovy + H * (T0 * fy + T1 * ry + T2 * uy), vz = ovz + H * (T0 * fz + T1 * rz + T2 * uz - GR);
    var ox = S[18], oy = S[19], oz = S[20], bvx = ox * DG, bvy = oy * DG, bvz = oz * DG - GR * H, xx = 0, xy = 0, xz = 0;
    var relx = S[15] - S[0], rely = S[16] - S[1], relz = S[17] - S[2];
    S[25]++;
    if (ball && relx * relx + rely * rely + relz * relz < 44100) {
      var lx = relx * fx + rely * fy + relz * fz - OX, ly = relx * rx + rely * ry + relz * rz, lz = relx * ux + rely * uy + relz * uz - OZ;
      var qx = lx > HX ? HX : lx < -HX ? -HX : lx, qy = ly > HY ? HY : ly < -HY ? -HY : ly, qz = lz > HZ ? HZ : lz < -HZ ? -HZ : lz;
      lx -= qx; ly -= qy; lz -= qz; var ds = sqrt(lx * lx + ly * ly + lz * lz);
      if (ds < RB + 1.3 && ds > 1) {
        var n0 = lx / ds, n1 = ly / ds, n2 = lz / ds; qx += OX; qz += OZ;
        var w0 = wx * fx + wy * fy + wz * fz, w1 = wx * rx + wy * ry + wz * rz, w2 = wx * ux + wy * uy + wz * uz, sx = S[21], sy = S[22], sz = S[23];
        var s0 = sx * fx + sy * fy + sz * fz, s1 = sx * rx + sy * ry + sz * rz, s2 = sx * ux + sy * uy + sz * uz, ax = bvx - vx, ay = bvy - vy, az = bvz - vz;
        var g0 = ax * fx + ay * fy + az * fz - (w1 * qz - w2 * qy) - RB * (s1 * n2 - s2 * n1), g1 = ax * rx + ay * ry + az * rz - (w2 * qx - w0 * qz) - RB * (s2 * n0 - s0 * n2),
          g2 = ax * ux + ay * uy + az * uz - (w0 * qy - w1 * qx) - RB * (s0 * n1 - s1 * n0), vn = g0 * n0 + g1 * n1 + g2 * n2;
        if (vn < 0) {
          var t0 = g0 - vn * n0, t1 = g1 - vn * n1, t2 = g2 - vn * n2, vt = sqrt(t0 * t0 + t1 * t1 + t2 * t2), it = vt > 1e-6 ? 1 / vt : 0; t0 *= it; t1 *= it; t2 *= it;
          var a0 = qy * n2 - qz * n1, a1 = qz * n0 - qx * n2, a2 = qx * n1 - qy * n0, b0 = qy * t2 - qz * t1, b1 = qz * t0 - qx * t2, b2 = qx * t1 - qy * t0;
          var Kn = IMB + a0 * a0 * J1 + a1 * a1 * J2 + a2 * a2 * J3, Kt = IMB + 2.5 / MB + b0 * b0 * J1 + b1 * b1 * J2 + b2 * b2 * J3, Kx = a0 * b0 * J1 + a1 * b1 * J2 + a2 * b2 * J3;
          var dt = 1 / (Kn * Kt - Kx * Kx), jn = (-vn * Kt + vt * Kx) * dt, jt = (-vt * Kn + vn * Kx) * dt;
          if (jt < -2 * jn || jn < 0) { jn = -vn / (Kn - 2 * Kx > 0.005 ? Kn - 2 * Kx : 0.005); jt = -2 * jn; }
          var j0 = jn * n0 + jt * t0, j1 = jn * n1 + jt * t1, j2 = jn * n2 + jt * t2;
          var jx = fx * j0 + rx * j1 + ux * j2, jy = fy * j0 + ry * j1 + uy * j2, jz = fz * j0 + rz * j1 + uz * j2;
          bvx += jx / MB; bvy += jy / MB; bvz += jz / MB; vx -= jx / MC; vy -= jy / MC; vz -= jz / MC;
          var q0 = -(qy * j2 - qz * j1) * J1, q1 = -(qz * j0 - qx * j2) * J2, q2 = -(qx * j1 - qy * j0) * J3;
          wx += fx * q0 + rx * q1 + ux * q2; wy += fy * q0 + ry * q1 + uy * q2; wz += fz * q0 + rz * q1 + uz * q2;
          var bi = -2.5 / (MB * RB); q0 = bi * (n1 * j2 - n2 * j1); q1 = bi * (n2 * j0 - n0 * j2); q2 = bi * (n0 * j1 - n1 * j0);
          S[21] += fx * q0 + rx * q1 + ux * q2; S[22] += fy * q0 + ry * q1 + uy * q2; S[23] += fz * q0 + rz * q1 + uz * q2;
        }
        if (S[25] > 1) {
          S[25] = 0; ox -= ovx; oy -= ovy; oz -= ovz; var rs = sqrt(ox * ox + oy * oy + oz * oz), hx = relx, hy = rely, hz = relz * 0.35, hl = 1 / sqrt(hx * hx + hy * hy + hz * hz);
          hx *= hl; hy *= hl; hz *= hl; hl = 0.35 * (hx * fx + hy * fy + hz * fz); hx -= hl * fx; hy -= hl * fy; hz -= hl * fz;
          hl = rs * curve(rs) / sqrt(hx * hx + hy * hy + hz * hz); xx = hx * hl; xy = hy * hl; xz = hz * hl;
        }
      }
    }
    var wl = sqrt(wx * wx + wy * wy + wz * wz), an = wl * H, sn = wl > 1e-9 ? Math.sin(an) / wl : H, cs = wl > 1e-9 ? (1 - Math.cos(an)) / (wl * wl) : 0;
    var kx = wy * fz - wz * fy, ky = wz * fx - wx * fz, kz = wx * fy - wy * fx;
    S[9] = fx + sn * kx + cs * (wy * kz - wz * ky); S[10] = fy + sn * ky + cs * (wz * kx - wx * kz); S[11] = fz + sn * kz + cs * (wx * ky - wy * kx);
    kx = wy * uz - wz * uy; ky = wz * ux - wx * uz; kz = wx * uy - wy * ux;
    S[12] = ux + sn * kx + cs * (wy * kz - wz * ky); S[13] = uy + sn * ky + cs * (wz * kx - wx * kz); S[14] = uz + sn * kz + cs * (wx * ky - wy * kx);
    S[0] += H * vx; S[1] += H * vy; S[2] += H * vz; S[15] += H * bvx; S[16] += H * bvy; S[17] += H * bvz;
    if (wl > 5.5) { wl = 5.5 / wl; wx *= wl; wy *= wl; wz *= wl; }
    S[3] = vx; S[4] = vy; S[5] = vz; S[6] = wx; S[7] = wy; S[8] = wz; S[18] = bvx + xx; S[19] = bvy + xy; S[20] = bvz + xz;
  }
}
var DG = Math.pow(0.97, 1 / 120);
// ---------------------------------------------------------------- identification
var W = [1, 0, 0, 0, 1, 0, 0, 0, 1], L = 0, hist = [], smp = [], nstep = 0, sure = 9;
var P0 = new Float64Array(26), Q = new Float64Array(26), burn = 0, hitAge = 99, haveP = false, lastC = null;
function inv3(m) {
  var a = m[4] * m[8] - m[5] * m[7], b = m[5] * m[6] - m[3] * m[8], c = m[3] * m[7] - m[4] * m[6], d = 1 / (m[0] * a + m[1] * b + m[2] * c);
  return [a * d, (m[2] * m[7] - m[1] * m[8]) * d, (m[1] * m[5] - m[2] * m[4]) * d, b * d, (m[0] * m[8] - m[2] * m[6]) * d, (m[2] * m[3] - m[0] * m[5]) * d, c * d, (m[1] * m[6] - m[0] * m[7]) * d, (m[0] * m[4] - m[1] * m[3]) * d];
}
function cmdAt(j) { return j >= 0 && j < hist.length ? hist[j] : [0, 0, 0, 0]; }
function pred(w, c, r) { return clip(w[3 * r] * c[0] + w[3 * r + 1] * c[1] + w[3 * r + 2] * c[2]); }
// ridge fit of W for lag l; returns {w, e}
function fit(l) {
  var w = [], e = 0, r, i, j, k, lam = 1e-6;
  for (r = 0; r < 3; r++) {
    var A = [lam, 0, 0, 0, lam, 0, 0, 0, lam], b = [0, 0, 0];
    for (i = 0; i < smp.length; i++) { var y = smp[i].u[r], c = cmdAt(smp[i].k - l); if (abs(y) > 0.9995) continue;
      for (j = 0; j < 3; j++) { b[j] += c[j] * y; for (k = 0; k < 3; k++) A[3 * j + k] += c[j] * c[k]; } }
    var q = inv3(A); for (j = 0; j < 3; j++) w.push(q[3 * j] * b[0] + q[3 * j + 1] * b[1] + q[3 * j + 2] * b[2]);
  }
  for (i = 0; i < smp.length; i++) { var c2 = cmdAt(smp[i].k - l); for (r = 0; r < 3; r++) { var d = pred(w, c2, r) - smp[i].u[r]; e += d * d; }
    if (smp[i].on >= 0) { var bc = c2[3]; if (bc && !smp[i].on) e += 0.3; if (!bc && smp[i].on && smp[i].nb >= 3) e += 0.3; } }
  // structure: columns orthogonal, norms .7 to 1
  var sp = 0; for (i = 0; i < 3; i++) for (j = i; j < 3; j++) { var g = w[i] * w[j] + w[3 + i] * w[3 + j] + w[6 + i] * w[6 + j]; if (i !== j) sp += g * g; else if (g > 1.0) sp += (g - 1) * (g - 1) * 4; else if (g < 0.49) sp += (g - 0.49) * (g - 0.49); }
  return { w: w, e: e, s: e + 0.02 * sp, sp: sp };
}
function refit() {
  var bst = null, l, f; for (l = 0; l < 3; l++) { f = fit(l); f.l = l; if (!bst || f.s < bst.s) bst = f; } return bst;
}
function setW(f) {
  var i, g = 0; W = f.w; L = f.l; var m = W.slice();
  // regularise when nearly singular: blend towards something invertible
  for (var it = 0; it < 6; it++) { var d = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    if (abs(d) > 0.15) break; m = complete(m); }
  var q = inv3(m); for (i = 0; i < 9; i++) WI[i] = q[i];
}
// nearest-ish rotation completion: push singular directions out by Newton polar with a small random kick
function complete(m) {
  var a = m.slice(), i, k; for (i = 0; i < 9; i++) a[i] += 0.02 * (random() - 0.5) + (i % 4 === 0 ? 0.01 : 0);
  for (k = 0; k < 12; k++) { var q = inv3(a); for (i = 0; i < 9; i++) { var t = q[3 * (i % 3) + (i / 3 | 0)]; a[i] = 0.5 * (a[i] + (t > 1e6 ? 1e6 : t < -1e6 ? -1e6 : t)); } }
  for (i = 0; i < 9; i++) a[i] *= 0.85;
  return a;
}
function identify(S) { // S: current true state, P0: previous true state, step index of the action: nstep-1
  var i, it, k = nstep - 1, ex, ey, ez;
  var c = cmdAt(k - L), u = [pred(W, c, 0), pred(W, c, 1), pred(W, c, 2)];
  // ball ballistic?
  var bx = P0[18] * DG4 - S[18], by = P0[19] * DG4 - S[19], bz = P0[20] * DG4 - GR * H * (1 + DG + DG * DG + DG * DG * DG) - S[20];
  var touched = bx * bx + by * by + bz * bz > 0.01;
  var fmx = 0.5 * (P0[9] + S[9]), fmy = 0.5 * (P0[10] + S[10]), fmz = 0.5 * (P0[11] + S[11]), umx = 0.5 * (P0[12] + S[12]), umy = 0.5 * (P0[13] + S[13]), umz = 0.5 * (P0[14] + S[14]);
  var rmx = umy * fmz - umz * fmy, rmy = umz * fmx - umx * fmz, rmz = umx * fmy - umy * fmx;
  if (!touched) touched = belly(P0) || belly(S);
  if (touched || nstep < 2) {
    for (i = 0; i < 26; i++) Q[i] = P0[i]; Q[24] = burn; Q[25] = hitAge; step4(Q, u[0], u[1], u[2], c[3], true); burn = Q[24]; hitAge = Q[25] > 50 ? 3 : Q[25]; info.pe = abs(Q[18] - S[18]) + abs(Q[19] - S[19]) + abs(Q[20] - S[20]); return;
  }
  hitAge += 4;
  // thrust
  ex = S[3] - P0[3] - AT / 30 * fmx; ey = S[4] - P0[4] - AT / 30 * fmy; ez = S[5] - P0[5] + GR / 30 - AT / 30 * fmz;
  var a = sqrt(ex * ex + ey * ey + ez * ez), on = a > 17 ? 1 : 0, nb = burn;
  burn = on ? burn + 1 : 0;
  var fast = S[6] * S[6] + S[7] * S[7] + S[8] * S[8] > 30.2;
  if (on || !fast) for (it = 0; it < 4; it++) {
    for (i = 0; i < 26; i++) Q[i] = P0[i]; Q[24] = on ? 5 : 0; step4(Q, u[0], u[1], u[2], on, false);
    if (on) { ex = S[3] - Q[3]; ey = S[4] - Q[4]; ez = S[5] - Q[5]; var kq = 30 / AB;
      D[0] += kq * (ex * fmx + ey * fmy + ez * fmz); D[1] += kq * (ex * rmx + ey * rmy + ez * rmz); D[2] += kq * (ex * umx + ey * umy + ez * umz); }
    if (!fast) { ex = S[6] - Q[6]; ey = S[7] - Q[7]; ez = S[8] - Q[8];
      if (it === 0) info.id = sqrt(ex * ex + ey * ey + ez * ez);
      u[0] -= 30 * (ex * rmx + ey * rmy + ez * rmz) / TP; u[1] += 30 * (ex * umx + ey * umy + ez * umz) / TY; u[2] -= 30 * (ex * fmx + ey * fmy + ez * fmz) / TR; }
  }
  if (on) { a = 1 / sqrt(D[0] * D[0] + D[1] * D[1] + D[2] * D[2]); D[0] *= a; D[1] *= a; D[2] *= a; }
  if (fast) return;
  var sm = { k: k, u: u, on: on, nb: nb }; info.u = u;
  var bad = 0; for (i = 0; i < 3; i++) { var p = pred(W, c, i) - u[i]; bad += p * p; }
  smp.push(sm); if (smp.length > 10) smp.shift();
  if (bad > 1e-4 || sure < 4) {
    var f = refit();
    if (f.e > 2e-4 * smp.length) { smp = [sm]; sure = 0; f = refit(); info.brk = nstep; }
    sure++; setW(f); info.fit = f;
  }
}
function belly(S) {
  var rx = S[13] * S[11] - S[14] * S[10], ry = S[14] * S[9] - S[12] * S[11], rz = S[12] * S[10] - S[13] * S[9], a = S[15] - S[0], b = S[16] - S[1], c = S[17] - S[2];
  var x = a * S[9] + b * S[10] + c * S[11], y = a * rx + b * ry + c * rz, z = a * S[12] + b * S[13] + c * S[14]; if (z > -20) return false;
  x = x > 58 ? x - 58 : x < -40 ? x + 40 : 0; y = y > 35 ? y - 35 : y < -35 ? y + 35 : 0; z = z + 28; if (z > 0) z = 0;
  return x * x + y * y + z * z < 9600;
}
var visits = 0, lastKey = 0;
var DG4 = DG * DG * DG * DG;
return { cfg: CFG, info: info, dbg: function () { return { W: W, L: L, D: D, sure: sure }; }, bot: {
  reset: function (meta) {
    var i; for (i = 0; i < NP; i++) best[i] = 0; tphase = 0; X = new Float64Array(26); W = [1, 0, 0, 0, 1, 0, 0, 0, 1]; for (i = 0; i < 9; i++) WI[i] = W[i];
    D[0] = 1; D[1] = 0; D[2] = 0; L = 0; hist = []; smp = []; nstep = 0; sure = 9; burn = 0; hitAge = 99; visits = 0;
  },
  step: function (o) {
    var c = o.cars[0], b = o.ball, i, j;
    for (i = 0; i < 3; i++) { X[i] = c.pos[i]; X[3 + i] = c.vel[i]; X[6 + i] = c.ang_vel[i]; X[9 + i] = c.forward[i]; X[12 + i] = c.up[i]; X[15 + i] = b.pos[i]; X[18 + i] = b.vel[i]; X[21 + i] = b.ang_vel[i];
      BC[i] = o.beacons[0][i]; BC[3 + i] = o.beacons.length > 1 ? o.beacons[1][i] : o.beacons[0][i]; }
    if (nstep > 0) identify(X);
    for (i = 0; i < 24; i++) P0[i] = X[i];
    X[24] = burn; X[25] = hitAge;
    for (j = nstep - L; j < nstep; j++) { var h = cmdAt(j); step4(X, pred(W, h, 0), pred(W, h, 1), pred(W, h, 2), h[3], true); }
    tphase += 1 / 30;
    if (tphase >= KDT) { tphase -= KDT; for (i = 0; i < NP - 3; i++) best[i] = best[i + 3]; for (; i < NP; i++) best[i] *= 0.5; }
    var key = o.beacons[0][0] * 7 + o.beacons[0][1]; if (nstep > 0 && key !== lastKey) visits++; lastKey = key;
    if (nstep === 0) { CFG.sig0 = CFG.sig0 || CFG.sig; CFG.vm0 = CFG.vm0 || CFG.vmax; CFG.zm0 = CFG.zm0 || CFG.zmin; CFG.zl0 = CFG.zl0 || CFG.zlo; } var op = nstep < 50; CFG.sig = op ? CFG.sig0 * 1.8 : CFG.sig0; CFG.vmax = op ? 120 : CFG.vm0; CFG.zmin = op ? 1200 : CFG.zm0; CFG.zlo = op ? 1 : CFG.zl0; plan(visits >= 8 ? CFG.NL : nstep < 60 ? 80 : CFG.N);
    var bo = out[3] > 0 ? 1 : 0, p = out[0], y = out[1], r = out[2];
    if (sure < 4) { // keep commands short and independent while learning the wires
      var m = sqrt(p * p + y * y + r * r); if (m > 0.85) { m = 0.85 / m; p *= m; y *= m; r *= m; }
      i = nstep % 3; var dd = CFG.dith; if (i === 0) p += p > 0 ? -dd : dd; else if (i === 1) y += y > 0 ? -dd : dd; else r += r > 0 ? -dd : dd;
    }
    hist.push([p, y, r, bo]); nstep++;
    return { controls: { throttle: 1, steer: 0, pitch: p, yaw: y, roll: r, jump: false, boost: bo === 1, handbrake: false }, intent: { role: "attack", label: "" } };
  } } };
})();
