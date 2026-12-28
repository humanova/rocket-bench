var RocketBotModule = (function () {
  // ===== tunables =====
  var P = {
    hyst: 0.25, wrongSide: 0.5, d2: 2000, d3: 3700, keep: 1150, flipT: 0.3,
    airMin: 230, airMax: 1100, airBoost: 20, airCost: 0.0, boostKeep: 0, airAcc: 780,
    relaxOwn: 1.0, relaxOpp: 0.12, bigVal: 2600, smallVal: 600, atkBoostMin: 0, wAng: 0.35
  };
  /*PARAMS*/
  var R = 91.25, G = -650, N = 135, DT = 1 / 30;
  var S;
  function fresh() {
    return { first: 0, second: 0, lastTick: -1, flip: null, air: null, stuck: 0, pj: 0, prevKick: false, kickId: 0 };
  }
  S = fresh();
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function len(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); }
  function norm(a) { var l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function d2(a, b) { var x = a[0] - b[0], y = a[1] - b[1]; return Math.sqrt(x * x + y * y); }
  function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  function rot(v) { return [-v[0], -v[1], v[2]]; }

  // ===== ball prediction (30 Hz slices, 120 Hz-ish substeps only when near surfaces) =====
  function predict(ball) {
    var x = ball.pos[0], y = ball.pos[1], z = ball.pos[2];
    var vx = ball.vel[0], vy = ball.vel[1], vz = ball.vel[2];
    var wx = ball.ang_vel[0], wy = ball.ang_vel[1], wz = ball.ang_vel[2];
    var out = [[x, y, z, vx, vy, vz]], sub_ = 2, h = DT / sub_, drag = Math.pow(0.97, h), i, k;
    var RR = 256, Q = Math.SQRT1_2;
    function hit(nx, ny, nz, pen) {
      x += nx * pen; y += ny * pen; z += nz * pen;
      var vn = vx * nx + vy * ny + vz * nz;
      if (vn >= 0) return;
      // slip velocity at the contact point r = -R n : v_t + w x r
      var tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz;
      var cx = -R * (wy * nz - wz * ny), cy = -R * (wz * nx - wx * nz), cz = -R * (wx * ny - wy * nx);
      var sx = tx + cx, sy = ty + cy, sz = tz + cz, s = Math.sqrt(sx * sx + sy * sy + sz * sz);
      var e = vn < -25 ? 0.6 : 0;
      var dvn = -(1 + e) * vn;
      vx += nx * dvn; vy += ny * dvn; vz += nz * dvn;
      if (s > 1) {
        var m = Math.min(s * 2 / 7, 0.35 * dvn) / s;
        var ax = -sx * m, ay = -sy * m, az = -sz * m;
        vx += ax; vy += ay; vz += az;
        var c = 2.5 / R; // dw = (r x dv) * m / I, r = -R n, I = 0.4 m R^2
        wx += -c * (ny * az - nz * ay); wy += -c * (nz * ax - nx * az); wz += -c * (nx * ay - ny * ax);
      }
    }
    for (i = 1; i <= N; i++) {
      for (k = 0; k < sub_; k++) {
        vz += G * h; vx *= drag; vy *= drag; vz *= drag;
        x += vx * h; y += vy * h; z += vz * h;
        var axx = x < 0 ? -x : x, ay_ = y < 0 ? -y : y;
        var sgx = x < 0 ? -1 : 1, sgy = y < 0 ? -1 : 1;
        var mouth = axx < 800 && z < 560;
        var dx = 4096 - axx, dy = 5120 - ay_, dc = (8064 - axx - ay_) * Q;
        if (mouth && ay_ > 4700) {
          if (z < R) hit(0, 0, 1, R - z);
          if (ay_ > 5990 - R) { hit(0, -sgy, 0, ay_ - 5990 + R); }
          continue;
        }
        var d = dx, nx = -sgx, ny = 0;
        if (dy < d) { d = dy; nx = 0; ny = -sgy; }
        if (dc < d) { d = dc; nx = -sgx * Q; ny = -sgy * Q; }
        if (d < RR && (z < RR || z > 2048 - RR)) {
          var up = z < RR, zz = up ? z : 2048 - z, a = RR - d, b = RR - zz, rr = Math.sqrt(a * a + b * b);
          if (rr > RR - R) hit(nx * a / rr, ny * a / rr, (up ? 1 : -1) * b / rr, rr - RR + R);
        } else {
          if (d < R) hit(nx, ny, 0, R - d);
          if (z < R) hit(0, 0, 1, R - z);
          else if (z > 2048 - R) hit(0, 0, -1, z - 2048 + R);
        }
      }
      out.push([x, y, z, vx, vy, vz]);
    }
    return out;
  }

  // ===== car kinematics =====
  function driveAcc(v) { return v < 0 ? 3500 : v < 1400 ? 1600 - v * 1.0286 : v < 1410 ? 160 - (v - 1400) * 16 : 0; }
  function table(car) {
    // distance along a straight line after i slices at full throttle (+boost while it lasts)
    var v = dot(car.vel, car.forward), b = car.boost, D = [0], d = 0;
    for (var i = 1; i <= N; i++) {
      var a = driveAcc(v);
      if (b > 0 && v < 2290) { a += 991.67; b -= 33.33 * DT; }
      v = Math.min(2300, v + a * DT); d += v * DT; D.push(d);
    }
    return D;
  }
  function landing(car) {
    if (car.on_ground || car.pos[2] < 40) return { t: 0, p: car.pos };
    var z = Math.max(0, car.pos[2] - 17), vz = car.vel[2], t = (vz + Math.sqrt(vz * vz + 1300 * z)) / 650;
    return { t: t, p: [clamp(car.pos[0] + car.vel[0] * t, -4000, 4000), clamp(car.pos[1] + car.vel[1] * t, -5050, 5050), 17] };
  }
  function heading(car) {
    if (!car.on_ground && Math.abs(car.vel[0]) + Math.abs(car.vel[1]) > 300) return Math.atan2(car.vel[1], car.vel[0]);
    return Math.atan2(car.forward[1], car.forward[0]);
  }

  // desired hit direction for ball at p coming from q
  function hitDir(p, q) {
    var gx = clamp(p[0] + (p[0] - q[0]) * ((5120 - p[1]) / Math.max(200, p[1] - q[1])), -620, 620);
    if (p[1] <= q[1]) gx = 0;
    var ga = Math.atan2(5250 - p[1], gx - p[0]);
    var ca = Math.atan2(p[1] - q[1], p[0] - q[0]);
    var f = clamp((p[1] + 4500) / 6500, 0, 1);
    var relax = P.relaxOwn + (P.relaxOpp - P.relaxOwn) * f;
    var diff = wrap(ca - ga), use = clamp(diff, -relax, relax);
    return { ang: ga + use, miss: diff - use };
  }

  // earliest practical ground/jump intercept
  function intercept(car, pred) {
    var L = landing(car), D = table(car), hd = heading(car), best = null, first = -1;
    for (var i = 0; i <= N; i++) {
      var p = pred[i];
      if (p[2] > 235 || Math.abs(p[1]) > 5200) continue;
      var t = i * DT - L.t;
      if (t < 0) continue;
      var hdg = hitDir(p, L.p), dist = d2(p, L.p);
      var miss = Math.abs(hdg.miss);
      var turn = Math.abs(wrap(Math.atan2(p[1] - L.p[1], p[0] - L.p[0]) - hd));
      if (dist < 250) turn *= 0.5;
      var tt = turn < 0.12 ? 0 : 0.3 * turn + (turn > 1.8 ? 0.25 : 0);
      var k = Math.floor((t - tt) / DT);
      if (k < 0) { if (dist > 180) continue; k = 0; }
      var need = Math.max(0, dist - 140) + Math.min(miss, 2.2) * Math.min(dist, 900) * 0.45;
      if (D[k] >= need || i === N) {
        if (first < 0) first = i;
        var cost = i * DT + miss * P.wAng + (p[2] > 140 ? 0.1 : 0);
        if (!best || cost < best.cost) best = { i: i, t: i * DT, p: p, ang: hdg.ang, miss: hdg.miss, cost: cost };
        if (i - first > 25) break;
      }
    }
    if (!best) { var q = pred[N]; best = { i: N, t: N * DT, p: q, ang: Math.PI / 2, miss: 1, cost: 6 }; }
    best.first = first < 0 ? N * DT : first * DT;
    return best;
  }

  // ===== low level control =====
  function ctl() { return { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false }; }
  function drive(me, tgt, speed, c, allowBoost) {
    var rel = sub(tgt, me.pos), f = dot(rel, me.forward), r = dot(rel, me.right);
    var a = Math.atan2(r, f), v = dot(me.vel, me.forward), dist = Math.sqrt(f * f + r * r);
    c.steer = clamp(a * 3.2 - 0.12 * dot(me.ang_vel, me.up) * 0.5, -1, 1);
    // cannot turn tightly enough: slow down
    var av = Math.abs(v), k = av < 500 ? 0.0069 - av * 5.84e-6 : av < 1000 ? 0.00561 - av * 3.26e-6 : av < 1500 ? 0.0043 - av * 1.95e-6 : 0.0021 - av * 5.4e-7;
    var sinA = Math.abs(Math.sin(a)), rad = dist / Math.max(0.05, 2 * sinA);
    if (Math.abs(a) > 0.35 && rad < 0.95 / k) speed = Math.min(speed, Math.max(500, av * 0.8));
    c.handbrake = Math.abs(a) > 1.7 && av > 500 && me.on_ground && me.up[2] > 0.9;
    var e = speed - v;
    c.throttle = e > 0 ? clamp(e / 80, 0.05, 1) : e > -120 ? 0.01 : clamp(e / 250, -1, 0);
    c.boost = !!allowBoost && e > 120 && v < 2250 && Math.abs(a) < 0.3 && me.on_ground && (speed > 1420 || e > 700);
    return a;
  }
  function orient(me, f, c, up) {
    var x = dot(f, me.forward), y = dot(f, me.right), z = dot(f, me.up), w = me.ang_vel;
    var pr = -dot(w, me.right), yr = dot(w, me.up), rr = -dot(w, me.forward);
    var pe, ye;
    if (x < -0.2 && Math.abs(z) > Math.abs(y)) { pe = Math.atan2(z, x); ye = 0; }
    else { pe = Math.atan2(z, Math.max(0.05, Math.sqrt(x * x + y * y)) * (x < 0 ? 1 : 1)); ye = Math.atan2(y, x); if (x < 0) pe *= 0.5; }
    c.pitch = clamp(4 * pe - 0.85 * pr, -1, 1);
    c.yaw = clamp(4 * ye - 1.0 * yr, -1, 1);
    var u = up || [0, 0, 1];
    var re = Math.atan2(dot(u, me.right), dot(u, me.up));
    c.roll = clamp(2.2 * re - 0.4 * rr, -1, 1);
  }
  function recover(me, c) {
    var v = me.vel, h = Math.sqrt(v[0] * v[0] + v[1] * v[1]);
    var f = h > 200 ? [v[0] / h, v[1] / h, 0] : norm([me.forward[0], me.forward[1], 0]);
    orient(me, f, c);
    c.throttle = 1;
  }

  // ===== aerials =====
  function needAcc(me, tp, t, jumped) {
    // residual displacement to the target after ballistic motion (+ a jump/double-jump if still to come)
    var dx = tp[0] - me.pos[0] - me.vel[0] * t, dy = tp[1] - me.pos[1] - me.vel[1] * t;
    var dz = tp[2] - me.pos[2] - me.vel[2] * t + 325 * t * t;
    if (!jumped) {
      var th = Math.min(t, 0.2);
      dz -= 291.67 * t + 1458.33 * th * (t - th * 0.5);
      if (t > 0.3) dz -= 291.67 * (t - 0.27);
    }
    return [dx, dy, dz];
  }
  function airTarget(p, me) {
    // meet the ball on the side away from the opponent goal, slightly below
    var g = norm([clamp(p[0], -500, 500) - p[0], 5300 - p[1], 250]);
    var a = norm(sub(p, me.pos));
    var m = norm([g[0] * 0.75 + a[0] * 0.5, g[1] * 0.75 + a[1] * 0.5, g[2] * 0.4 + a[2] * 0.4]);
    return [p[0] - m[0] * 118, p[1] - m[1] * 118, p[2] - m[2] * 95 - 15];
  }
  function findAerial(me, pred, limitT) {
    if (!me.on_ground || me.up[2] < 0.95 || Math.abs(dot(me.ang_vel, me.up)) > 2.2) return null;
    var top = Math.min(N, Math.floor(limitT / DT));
    for (var i = 8; i <= top; i++) {
      var p = pred[i], t = i * DT;
      if (p[2] < P.airMin || p[2] > P.airMax || Math.abs(p[1]) > 5150) continue;
      if (p[1] < me.pos[1] + 30 && p[1] > -4300) continue;
      if (p[1] < me.pos[1] - 100) continue;
      var tp = airTarget(p, me), r = needAcc(me, tp, t, false);
      var h = Math.sqrt(r[0] * r[0] + r[1] * r[1]), z = r[2];
      var hv = Math.sqrt(me.vel[0] * me.vel[0] + me.vel[1] * me.vel[1]);
      var L = Math.sqrt(h * h + z * z);
      if (L < 45) return { i: i, t: t, dbl: true };
      if (z < -60) { // too much jump: allow single jump only
        var z1 = z + (t > 0.3 ? 291.67 * (t - 0.27) : 0);
        if (z1 > -40 && z1 < 60 && h < 60) return { i: i, t: t, dbl: false };
        if (z1 < -40) continue;
        if (me.boost < P.airBoost) continue;
      }
      if (me.boost < P.airBoost) continue;
      var fa = Math.atan2(r[1], r[0]) - Math.atan2(me.forward[1], me.forward[0]);
      var ta = 0.3 + 0.18 * Math.abs(wrap(fa)) * (h > 80 ? 1 : 0), eff = t - ta;
      if (eff <= 0.15) continue;
      var acc = 2 * L / (eff * eff), burn = 2 * L / (P.airAcc * eff) ;
      acc = L / (eff * eff * 0.5);
      if (acc < P.airAcc && L / eff / 1058 * 33.3 * 1.5 < me.boost && hv > -1) return { i: i, t: t, dbl: true };
    }
    return null;
  }
  function flyAir(me, pred, c) {
    var A = S.air, el = A.n * DT; A.n++; A.t -= DT;
    if (A.t < -0.12 || (me.on_ground && A.n > 6)) { S.air = null; return false; }
    var i = clamp(Math.round(A.t / DT), 0, N), p = pred[i], t = Math.max(A.t, 0.03);
    if (d2(p, A.p) > 350 || Math.abs(p[2] - A.p[2]) > 250) { if (A.n > 3) { S.air = null; return false; } }
    var tp = airTarget(p, me);
    var r = needAcc(me, tp, t, true);
    var jumpLeft = 0;
    if (A.n <= 6) jumpLeft = Math.max(0, 0.2 - el);
    if (jumpLeft > 0) r[2] -= 1458.33 * jumpLeft * (t - jumpLeft / 2);
    if (A.dbl && A.n <= 8 && t > 0.1) r[2] -= 291.67 * Math.max(0, t - Math.max(0, 0.27 - el));
    var L = len(r), f = L > 1 ? norm(r) : me.forward;
    if (A.n <= 6) { c.jump = true; }
    else if (A.n === 7) c.jump = false;
    else if (A.n === 8 && A.dbl) { c.jump = true; c.pitch = c.yaw = c.roll = 0; return true; }
    var toBall = norm(sub(p, me.pos));
    var aim = L > 50 && t > 0.12 ? f : toBall;
    if (aim[2] < -0.3) aim = norm([aim[0], aim[1], -0.3]);
    if (A.n > 2) orient(me, aim, c);
    if (A.n > 9 && L / t > 60 && dot(me.forward, f) > 0.85 && me.boost > 0) c.boost = true;
    c.throttle = 1;
    // late dodge into the ball
    var bn = pred[0], rel = sub(bn, me.pos);
    if (A.n > 9 && !A.dbl && me.has_flip && len(rel) < 210 && el < 1.3) {
      var ff = norm([me.forward[0], me.forward[1], 0]), rt = [-ff[1], ff[0]];
      var fx = rel[0] * ff[0] + rel[1] * ff[1], rx = rel[0] * rt[0] + rel[1] * rt[1], m = Math.sqrt(fx * fx + rx * rx) || 1;
      c.jump = true; c.pitch = -fx / m; c.yaw = rx / m; c.roll = 0; S.air = null;
    }
    return true;
  }

  // ===== dodge into ball =====
  function runFlip(me, ball, c) {
    var F = S.flip, n = F.n++;
    c.throttle = 1;
    if (n < F.hold) { c.jump = true; return true; }
    if (n < F.hold + 1) return true;
    if (n >= F.dodge) {
      if (n === F.dodge && me.has_flip && !me.on_ground) {
        var tx = F.dir ? F.dir[0] : ball.pos[0] + ball.vel[0] * 0.08 - me.pos[0], ty = F.dir ? F.dir[1] : ball.pos[1] + ball.vel[1] * 0.08 - me.pos[1];
        var h = Math.sqrt(me.forward[0] * me.forward[0] + me.forward[1] * me.forward[1]) || 1, fx = me.forward[0] / h, fy = me.forward[1] / h;
        var a = Math.atan2(-tx * fy + ty * fx, tx * fx + ty * fy);
        c.jump = true; c.pitch = -Math.cos(a); c.yaw = Math.sin(a); c.boost = false;
        return true;
      }
      if (n > F.dodge + 14 || me.on_ground) { S.flip = null; return n <= F.dodge + 14; }
      return true;
    }
    if (!F.dir) orient(me, norm(sub(ball.pos, me.pos)), c);
    if (n === F.hold) c.jump = false;
    return true;
  }

  // ===== team assignment: every sandbox runs this same deterministic state machine =====
  function assign(team, pred, kick) {
    var i, live = [], best = null;
    for (i = 0; i < team.length; i++) {
      var k = team[i];
      if (k.is_demoed) continue;
      var it = intercept(k, pred), e = it.cost;
      if (k.pos[1] > it.p[1] + 100) e += P.wrongSide + Math.min(0.8, (k.pos[1] - it.p[1]) / 2500);
      if (k.id === S.first) e -= P.hyst;
      if (kick) e = d2(k.pos, pred[0]) / 1000 + (k.pos[0] < 0 ? 0 : 0.01) + k.id * 0.0001;
      live.push({ c: k, it: it, e: e });
    }
    live.sort(function (a, b) { return a.e - b.e || a.c.id - b.c.id; });
    if (!live.length) return live;
    S.first = live[0].c.id;
    if (live.length > 2) {
      var a = live[1], b = live[2];
      var ka = a.c.pos[1] - (a.c.id === S.second ? -500 : 0), kb = b.c.pos[1] - (b.c.id === S.second ? -500 : 0);
      ka = a.c.pos[1] + (a.c.id === S.second ? 500 : 0); kb = b.c.pos[1] + (b.c.id === S.second ? 500 : 0);
      if (kb > ka) { live[1] = b; live[2] = a; }
      S.second = live[1].c.id;
    }
    return live;
  }

  function support(me, role, pred, pads, team, c, kick) {
    var b = pred[15], b1 = pred[30], own = b1[1] < -1200;
    var tgt;
    if (role === 2) {
      var dy = P.d2, sx = b[0] > 0 ? -1 : 1;
      tgt = [b[0] * 0.35 + sx * 350, b1[1] - dy, 17];
      if (tgt[1] < -4700) tgt = [sx * 1500, -4500, 17];
      if (tgt[1] > 2700) tgt[1] = 2700;
    } else {
      tgt = [b[0] * 0.2, b1[1] - P.d3, 17];
      if (tgt[1] < -4750) tgt = [clamp(b[0] * 0.25, -500, 500), -4850, 17];
      if (tgt[1] > 300) tgt[1] = 300;
    }
    var dist = d2(tgt, me.pos), i;
    var danger = b1[1] < -2200 || (pred[45][1] < -3000);
    var want = null, bs = 0;
    if (me.boost < 85) {
      for (i = 0; i < pads.length; i++) {
        var pd = pads[i], dp = d2(pd.pos, me.pos);
        if (!pd.is_active && pd.cooldown > dp / 1300) continue;
        var db = Math.min(d2(pd.pos, pred[0]), d2(pd.pos, b), d2(pd.pos, b1));
        if (db < P.keep + 100) continue;
        if (danger && role === 3 && pd.pos[1] > -3800) continue;
        if (pd.pos[1] > b1[1] - 300) continue;
        var val = (pd.is_big ? P.bigVal : P.smallVal) * (1.15 - me.boost / 100) * (danger ? 0.7 : 1);
        var ang = Math.abs(wrap(Math.atan2(pd.pos[1] - me.pos[1], pd.pos[0] - me.pos[0]) - heading(me)));
        var sc = val - (dp + d2(pd.pos, tgt) - dist) * (role === 3 ? 0.75 : 0.6) - ang * 250 - (dp < 400 ? ang * 300 : 0);
        for (var j = 0; j < team.length; j++) if (team[j].id !== me.id && team[j].id !== S.first && d2(team[j].pos, pd.pos) < dp) sc -= 600;
        if (sc > bs) { bs = sc; want = pd; }
      }
    }
    var speed = clamp(dist * 1.1, 450, 1410), go = tgt, boostOK = false;
    if (want) { go = [want.pos[0], want.pos[1], 17]; speed = 1410; }
    else if (dist > 2500 && me.boost > 50 && me.pos[1] > b[1]) { speed = 2000; boostOK = true; }
    else if (dist < 350) { go = [b[0], b[1], 17]; speed = 500; }
    // stay out of the first man's space
    var near = null, nd = 1e9;
    for (i = 0; i <= 24; i += 6) { var q = pred[i], dd = d2(q, me.pos) + i * 8; if (dd < nd) { nd = dd; near = q; } }
    if (nd < P.keep) {
      var ax = me.pos[0] - near[0], ay = me.pos[1] - near[1], al = Math.sqrt(ax * ax + ay * ay) || 1;
      ax /= al; ay /= al;
      var gx = go[0] - me.pos[0], gy = go[1] - me.pos[1], gl = Math.sqrt(gx * gx + gy * gy) || 1;
      gx /= gl; gy /= gl;
      var inward = gx * ax + gy * ay;
      if (inward < 0.3) {
        var tx = -ay, ty = ax; if (tx * gx + ty * gy < 0) { tx = -tx; ty = -ty; }
        var kk = nd < 800 ? 1.2 : 0.6;
        go = [clamp(me.pos[0] + (tx + ax * kk) * 700, -3900, 3900), clamp(me.pos[1] + (ty + ay * kk) * 700, -4950, 4950), 17];
      }
      speed = 1410;
      if (nd < 800 && me.boost > 40) { speed = 1700; boostOK = true; }
    }
    // avoid driving through own goal posts
    var a = drive(me, go, speed, c, boostOK);
    var v = dot(me.vel, me.forward), gd = d2(go, me.pos);
    if (!kick && Math.abs(a) < 0.12 && v > 950 && v < 1500 && gd > 1900 && speed >= 1400 && me.on_ground && me.up[2] > 0.98 && me.pos[2] < 25 && !c.boost)
      S.flip = { n: 0, hold: 2, dodge: 4, dir: [go[0] - me.pos[0], go[1] - me.pos[1]] };
    return want ? "pad" : "pos";
  }

  function attack(me, it, pred, ball, c, kick, opps) {
    var p = it.p, dist = d2(p, me.pos), t = Math.max(it.t, 0.02);
    var v = dot(me.vel, me.forward);
    if (kick) {
      var a0 = drive(me, [ball.pos[0] * 1, ball.pos[1] - 40, 17], 2300, c, true);
      if (d2(ball.pos, me.pos) < 760 && v > 1000 && Math.abs(a0) < 0.3 && me.on_ground) S.flip = { n: 0, hold: 2, dodge: 5, dir: null };
      return "kick";
    }
    // aerial / jump option
    var A = findAerial(me, pred, Math.min(2.2, it.cost + P.airCost));
    if (A) {
      S.air = { n: 0, t: A.t, dbl: A.dbl, p: pred[A.i] };
      if (flyAir(me, pred, c)) return "aerial";
    }
    var dir = [Math.cos(it.ang), Math.sin(it.ang)], am = Math.abs(it.miss);
    var off = 105 + Math.min(0.5 * dist, 950) * Math.min(1, am / 0.7);
    var tx = p[0] - dir[0] * off, ty = p[1] - dir[1] * off;
    if (am > 1.5) { // on the wrong side: go around the ball
      var side = it.miss > 0 ? 1 : -1;
      var px = -dir[1] * side, py = dir[0] * side; // perpendicular on our side
      var rx = me.pos[0] - p[0], ry = me.pos[1] - p[1];
      if (rx * px + ry * py < 0) { px = -px; py = -py; }
      tx += px * 330; ty += py * 330;
    }
    tx = clamp(tx, -4000, 4000);
    if (Math.abs(tx) > 850) ty = clamp(ty, -5030, 5030); else ty = clamp(ty, -5300, 5300);
    var tgt = [tx, ty, 17], dd = d2(tgt, me.pos);
    var sp = clamp((dd - 20) / Math.max(0.05, t), 300, 2300);
    if (it.first >= it.t - 0.12) sp = 2300;
    else sp = clamp(sp * 1.06, 500, 2300);
    var near = 1e9; for (var i = 0; i < opps.length; i++) near = Math.min(near, d2(opps[i].pos, p));
    var a = drive(me, tgt, sp, c, me.boost > P.boostKeep);
    // dodge when contact is imminent
    var bp = ball.pos, rel = [bp[0] - me.pos[0], bp[1] - me.pos[1]], bd = Math.sqrt(rel[0] * rel[0] + rel[1] * rel[1]);
    var cl = ((me.vel[0] - ball.vel[0]) * rel[0] + (me.vel[1] - ball.vel[1]) * rel[1]) / (bd || 1);
    var tc = cl > 50 ? (bd - 160) / cl : 9;
    if (me.on_ground && me.up[2] > 0.97 && tc < P.flipT && tc > -0.2) {
      var ti = clamp(Math.round((Math.max(tc, 0) + 0.05) / DT), 0, N), bz = pred[ti][2];
      var fa = Math.abs(wrap(Math.atan2(rel[1], rel[0]) - Math.atan2(me.forward[1], me.forward[0])));
      var good = Math.cos(wrap(Math.atan2(rel[1], rel[0]) - it.ang));
      if (fa < 0.6 && good > 0.75 && bz < 250) {
        var hold = bz > 200 ? 6 : bz > 150 ? 4 : 2;
        if (tc < 0.1 + hold * DT + 0.08) S.flip = { n: 0, hold: hold, dodge: hold + 2, dir: null };
      }
    }
    return "strike " + it.t.toFixed(1);
  }

  function flipView(o) {
    var cars = [], pads = [], i;
    for (i = 0; i < o.cars.length; i++) {
      var k = o.cars[i];
      cars.push({ id: k.id, team: k.team, pos: rot(k.pos), vel: rot(k.vel), ang_vel: rot(k.ang_vel), forward: rot(k.forward), right: rot(k.right), up: rot(k.up),
        boost: k.boost, on_ground: k.on_ground, has_flip: k.has_flip, is_demoed: k.is_demoed });
    }
    for (i = 0; i < o.pads.length; i++) { var p = o.pads[i]; pads.push({ pos: rot(p.pos), is_big: p.is_big, is_active: p.is_active, cooldown: p.cooldown }); }
    return { cars: cars, pads: pads, ball: { pos: rot(o.ball.pos), vel: rot(o.ball.vel), ang_vel: rot(o.ball.ang_vel) } };
  }

  function step(obs) {
    var c = ctl(), w = obs.my_team === "orange" ? flipView(obs) : obs;
    var ball = w.ball, team = [], opps = [], me = null, i;
    for (i = 0; i < w.cars.length; i++) {
      var k = w.cars[i];
      if (k.team === obs.my_team) team.push(k); else if (!k.is_demoed) opps.push(k);
      if (k.id === obs.my_car_id) me = k;
    }
    team.sort(function (a, b) { return a.id - b.id; });
    var kick = Math.abs(ball.pos[0]) < 5 && Math.abs(ball.pos[1]) < 5 && Math.abs(ball.vel[0]) + Math.abs(ball.vel[1]) < 5 && ball.pos[2] < 130;
    if (kick && !S.prevKick) { S.flip = null; S.air = null; }
    S.prevKick = kick;
    var pred = predict(ball);
    var order = assign(team, pred, kick), role = 0, it = null;
    for (i = 0; i < order.length; i++) if (order[i].c.id === me.id) { role = i + 1; it = order[i].it; }
    if (!role || me.is_demoed) { S.flip = null; S.air = null; return { c: c, role: "rotate", label: "demoed" }; }
    var label = "", done = false;
    if (S.air) { done = flyAir(me, pred, c); label = "aerial"; if (!done) c = ctl(); }
    if (!done && S.flip) { done = runFlip(me, ball, c); label = "flip"; if (!done) c = ctl(); }
    if (!done) {
      if (!me.on_ground) {
        recover(me, c); label = "recover";
        if (me.pos[2] < 60 && me.up[2] < 0.5 && len(me.vel) < 400) { S.stuck++; if (S.stuck % 12 > 8) { c.jump = true; } } else S.stuck = 0;
      } else if (role === 1) label = attack(me, it, pred, ball, c, kick, opps);
      else label = support(me, role, pred, w.pads, team, c, kick);
      if (S.flip && S.flip.n === 0) { runFlip(me, ball, c); c.jump = true; }
    }
    return { c: c, role: role === 1 ? "attack" : role === 2 ? "rotate" : "shadow", label: role + " " + label };
  }
  return {
    bot: {
      reset: function () { S = fresh(); },
      step: function (obs) {
        var r = step(obs), c = r.c, ks = ["throttle", "steer", "pitch", "yaw", "roll"];
        for (var i = 0; i < 5; i++) { var v = c[ks[i]]; c[ks[i]] = v === v ? clamp(v, -1, 1) : 0; }
        return { controls: c, intent: { role: r.role, label: r.label } };
      }
    }
  };
})();
