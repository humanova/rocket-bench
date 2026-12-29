var RocketBotModule = (function () {
  var G = -240, DRAG = 0.015, REST = 0.88, MU = 0.35, R = 91.25, AIR = 1546, GB = 1280;
  function cl(x, a, b) { return x < a ? a : x > b ? b : x; }
  function add(a, b, k) { return [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function len(a) { return Math.sqrt(dot(a, a)); }
  function nrm(a) { var l = len(a) || 1e-9; return [a[0] / l, a[1] / l, a[2] / l]; }
  function bounce(s, n) {
    var vn = dot(s.v, n); if (vn >= 0) return;
    var rc = [-n[0] * R, -n[1] * R, -n[2] * R];
    var u = add(s.v, cross(s.w, rc), 1); u = add(u, n, -dot(u, n));
    var ul = len(u), k = ul > 1e-6 ? Math.min(2 / 7, MU * (1 + REST) * -vn / ul) : 0;
    var dv = [-u[0] * k, -u[1] * k, -u[2] * k];
    s.w = add(s.w, cross(rc, dv), 1 / (0.4 * R * R));
    s.v = add(add(s.v, n, -(1 + REST) * vn), dv, 1);
  }
  // 30 Hz samples of the ball trajectory
  function predict(ball, secs) {
    var s = { p: ball.pos.slice(), v: ball.vel.slice(), w: ball.ang_vel.slice() }, out = [], n = Math.round(secs * 60), dt = 1 / 60;
    var dk = Math.pow(1 - DRAG, dt), S = Math.SQRT1_2;
    if (len(s.v) < 1) { for (var j = 0; j <= n / 2; j++) out.push({ t: j / 30, p: s.p, v: [0, 0, 0] }); return out; }
    for (var i = 0; i <= n; i++) {
      if (i % 2 === 0) out.push({ t: i / 60, p: s.p.slice(), v: s.v.slice() });
      s.v[2] += G * dt; s.v[0] *= dk; s.v[1] *= dk; s.v[2] *= dk;
      s.p = add(s.p, s.v, dt);
      var p = s.p, inG = Math.abs(p[0]) < 850 && p[2] < 600;
      if (p[2] < 93) { p[2] = 93; if (s.v[2] > -12) s.v[2] = 0; else bounce(s, [0, 0, 1]); }
      if (p[2] > 2048 - R) { p[2] = 2048 - R; bounce(s, [0, 0, -1]); }
      if (p[0] > 4096 - R) { p[0] = 4096 - R; bounce(s, [-1, 0, 0]); }
      if (p[0] < -4096 + R) { p[0] = -4096 + R; bounce(s, [1, 0, 0]); }
      if (!inG) {
        if (p[1] > 5120 - R && p[1] < 5150) { p[1] = 5120 - R; bounce(s, [0, -1, 0]); }
        if (p[1] < -5120 + R && p[1] > -5150) { p[1] = -5120 + R; bounce(s, [0, 1, 0]); }
      }
      var c = Math.abs(p[0]) + Math.abs(p[1]) - (8064 - R / S);
      if (c > 0) { var nn = [p[0] > 0 ? -S : S, p[1] > 0 ? -S : S, 0]; bounce(s, nn); }
    }
    return out;
  }
  function thr(v) { return v < 0 ? 3500 : v < 1400 ? 1600 - v * 1440 / 1400 : v < 1410 ? 160 - (v - 1400) * 16 : 0; }
  // distance coverable from rest-speed v0 in time T
  function reach(v0, T, boost) {
    var v = v0, x = 0, dt = 0.05, b = boost;
    for (var t = 0; t < T; t += dt) {
      var h = Math.min(dt, T - t), a = thr(v);
      if (b > 0) { a += GB; b -= 33.3 * h; }
      v = Math.min(2300, v + a * h); if (v > 1410 && a < 1) v = v;
      x += v * h;
    }
    return x;
  }
  var CFG = { Rg: 150, Ra: 150, kAim: 0.35, amax: 1250, groundZ: 150, kz: 0.40, kh: 1.25, zmax: 440, dec: 2500, dm: 40, vhop: 400, vslow: 600, nslow: 35, nrush: 60, gza: 130, look: 0.5, hyst: 0.3, airpen: 0, ar: 1500, amin: 0 };
  var st;
  function reset() { st = { jt: -1, air: false, touched: false, mode: null, tick: 0 }; }
  reset();

  // desired unit hit direction for ball at p with velocity v
  function hitDir(p, v, mode, carSpeed) {
    var tgt, sp = Math.max(1500, carSpeed * 1.25);
    if (mode === "save") {
      var d = nrm([p[0] * 0.8, p[1] + 6500, 0]);
      return nrm([d[0], d[1], 0.05]);
    }
    tgt = [cl(p[0] * 0.3, -450, 450), 5250, 260];
    var D = Math.sqrt(Math.pow(tgt[0] - p[0], 2) + Math.pow(tgt[1] - p[1], 2)), tau = D / sp;
    var vd = [(tgt[0] - p[0]) / tau, (tgt[1] - p[1]) / tau, (tgt[2] - p[2]) / tau - 0.5 * G * tau];
    return nrm(sub(vd, v));
  }

  function orient(me, d, upRef, c) {
    var f = me.forward, r = me.right, u = me.up, w = me.ang_vel;
    var df = cross(w, f), dr = cross(w, r);
    var pr = dot(df, u), yr = dot(df, r), rr = -dot(dr, u);
    var x = dot(d, f), y = dot(d, r), z = dot(d, u), h = Math.sqrt(y * y + z * z);
    var ang = Math.atan2(h, x), pe = h > 1e-6 ? ang * z / h : 0, ye = h > 1e-6 ? ang * y / h : 0;
    c.pitch = cl(4.5 * pe - 0.85 * pr, -1, 1);
    c.yaw = cl(5.0 * ye - 1.0 * yr, -1, 1);
    var re = Math.atan2(dot(upRef, r), dot(upRef, u)); // up is to the right -> roll right
    c.roll = cl((ang < 0.7 ? 1.5 * re : 0) - 0.3 * rr, -1, 1);
    return ang;
  }

  // can we fly to c at time T by jumping now (or continuing in the air)?
  function flight(me, c, T) {
    var g = me.on_ground, vzr = (c[2] - me.pos[2] - 0.5 * G * T * T) / T, jv = g ? cl(vzr, 390, 620) : 0;
    var q = add(add(me.pos, me.vel, T), [0, 0, 1], 0.5 * G * T * T + jv * Math.max(0, T - (jv > 500 ? 0.08 : 0.02)));
    var d = sub(c, q), L = len(d), dir = nrm(d);
    var ang = Math.acos(cl(dot(dir, me.forward), -1, 1));
    var tau = Math.max(0, ang - 0.25) * 0.32 + (g ? 0.12 : 0);
    var Te = T - tau;
    var a = Te > 0.03 ? 2 * L / (Te * Te) : 1e9;
    return { vzr: vzr, a: a, d: d, L: L, dir: dir, ang: ang, Te: Te };
  }

  // fastest closing speed whose shot still passes under the crossbar, D = distance to the goal line
  function shotRel(D, vb, bz, bvz) {
    var q = cl((bz - 93) / 80, 0, 1), q2 = Math.max(0, bz - 130) / 80, kz = CFG.kz + 0.346 * q - 0.438 * q2, kh = Math.max(0.4, 1.272 - 0.58 * q - q2), add0 = 0.065 * bvz + 0.353 * Math.min(0, bvz);
    for (var rel = 2300; rel > 650; rel -= 50) {
      var vz = Math.max(kz * rel + add0, 0), vh = vb + kh * rel; if (vh < 300) continue;
      var T = D / vh, z0 = bz + 10, z, ok = true;
      for (var dT = -60; dT <= 60; dT += 60) {
        var t = Math.max(0, (D + dT) / vh), v = vz, zz = z0;
        for (var k = 0; k < 6; k++) {
          var tl = (v + Math.sqrt(v * v + 480 * Math.max(0, zz - 93))) / 240;
          if (t <= tl) break;
          t -= tl; v = Math.sqrt(v * v + 480 * Math.max(0, zz - 93)) * REST; zz = 93;
        }
        z = zz + v * t - 120 * t * t;
        if (z > CFG.zmax) ok = false;
      }
      if (ok) return rel;
    }
    return 650;
  }

  function vbn0(b, h) { return b.v[0] * h[0] + b.v[1] * h[1]; }
  function step(obs) {
    var me = null, i;
    for (i = 0; i < obs.cars.length; i++) if (obs.cars[i].id === obs.my_car_id) me = obs.cars[i];
    var c = { throttle: 1, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
    var ball = obs.ball, pred = predict(ball, 6), sp = len(me.vel), n = pred.length;
    st.tick++;
    // mode selection from the predicted ball motion
    var threat = -1, hi = 0;
    for (i = 0; i < n; i++) {
      var q = pred[i];
      if (threat < 0 && q.p[1] < -5120 && Math.abs(q.p[0]) < 900 && q.p[2] < 660) threat = i;
      if (q.t > 0.7 && q.t < 5 && q.p[2] > 690) hi++;
    }
    if (st.mode === null) st.mode = threat >= 0 ? "save" : hi > 12 ? "aerial" : "attack";
    if (st.mode === "aerial" && len(sub(ball.pos, me.pos)) < 260 && !me.on_ground && ball.pos[2] > 650) st.near = 1;
    if (st.mode === "aerial" && st.near && len(sub(ball.pos, me.pos)) > 400) st.mode = "attack";
    if (st.mode === "save" && threat < 0) st.mode = "attack2";
    if (st.mode === "attack2" && threat >= 0) st.mode = "save";
    var mode = st.mode === "attack2" ? "attack" : st.mode;

    // shot already on target: keep clear of it
    var goalIn = false;
    if (mode === "attack") for (i = 1; i < n; i++) {
      if (pred[i].t > obs.time_remaining - 0.6 || pred[i].t > 3.2) break;
      if (pred[i].p[1] > 5120) { goalIn = Math.abs(pred[i].p[0]) < 770 && pred[i].p[2] < 530; break; }
    }
    // plan an intercept
    var t0 = -1, fb = null, best = null, fwdv = dot(me.vel, me.forward);
    for (i = 1; i < n && !goalIn; i++) {
      var b = pred[i], T = b.t, p = b.p; if (t0 >= 0 && T > t0 + CFG.look) break;
      if (p[1] < -5150 || p[1] > 5150) break;
      var hd = hitDir(p, b.v, mode, Math.max(sp, 1500));
      if (mode === "aerial" && p[2] < 670) continue;
      // ground option
      var hop = false, gz = mode === "save" ? CFG.groundZ : CFG.gza;
      if (me.on_ground && p[2] >= gz && p[2] < 420) {
        var cz = p[2] - Math.max(0, hd[2]) * CFG.Ra; hop = (cz - 17 + 120 * T * T) / T < CFG.vhop;
      }
      if ((p[2] < gz || hop) && me.on_ground) {
        var h2 = nrm([hd[0], hd[1], 0]), vhit = 2300;
        if (mode !== "save") {
          var vbn = b.v[0] * h2[0] + b.v[1] * h2[1], rel = shotRel(Math.max(0, 5120 - p[1]) / Math.max(0.3, h2[1]), vbn, p[2], b.v[2]);
          vhit = cl(vbn + rel, 500, 2300);
          hd = hitDir(p, b.v, mode, vhit); h2 = nrm([hd[0], hd[1], 0]);
        }
        var tg = [p[0] - h2[0] * CFG.Rg, p[1] - h2[1] * CFG.Rg, 17];
        var dx = tg[0] - me.pos[0], dy = tg[1] - me.pos[1], D = Math.sqrt(dx * dx + dy * dy);
        var al = D > 60 ? (dx * h2[0] + dy * h2[1]) / D : 1; // alignment of approach
        var fa = D > 60 ? (dx * me.forward[0] + dy * me.forward[1]) / D : 1;
        var turn = Math.acos(cl(fa, -1, 1)), mis = Math.acos(cl(al, -1, 1));
        var pl = D * (1 + 0.25 * mis * mis) + 0;
        var Tn = T - turn * 0.35;
        if (Tn > 0 && reach(Math.max(0, fwdv), Tn, me.boost) >= pl) { var cg = { k: "ground", vh: vhit, hop: hop, b: b, h: h2, tg: tg, D: D, T: T, pl: pl, mis: mis, cost: T + (5120 - p[1]) / Math.max(400, vbn0(b, h2) * -0.25 + 1.25 * vhit) + (hop ? CFG.airpen : 0) + 0.3 * mis + (st.tc && Math.abs(obs.time_remaining - T - st.tc) < 0.07 ? -CFG.hyst : 0) };
          if (mode !== "attack") { best = cg; break; } if (!best || cg.cost < best.cost) best = cg; if (t0 < 0) t0 = T; }
      }
      // flight option
      if ((p[2] >= gz && !hop) || !me.on_ground) {
        var ta = add(p, hd, -CFG.Ra); if (ta[2] < 40) ta[2] = 40;
        var fl = flight(me, ta, T);
        var need = fl.a / AIR * Math.max(0, fl.Te) * 33.3;
        var ap = nrm(sub(ta, me.pos));
        if (mode === "save" || !me.on_ground) { var sc = fl.a + (T > 3 ? 1e6 : 0); if (!fb || sc < fb.sc) fb = { sc: sc, k: "air", b: b, h: hd, tg: ta, T: T, fl: fl }; }
        var okAng = mode !== "attack" || dot(ap, hd) > 0.35 || T < 0.4;
        if (fl.a < CFG.amax && need < me.boost + 3 && okAng && len(add(me.vel, fl.dir, fl.a * fl.Te)) < 2500) { var vc = dot(add(me.vel, fl.dir, fl.a * fl.Te), hd), ca = { k: "air", b: b, h: hd, tg: ta, T: T, fl: fl, cost: T + (5120 - p[1]) / cl(vc * 1.2, 400, 3000) + CFG.airpen + (st.tc && Math.abs(obs.time_remaining - T - st.tc) < 0.07 ? -CFG.hyst : 0) };
          if (mode !== "attack" || T < 0.25) { best = ca; break; } if (!best || ca.cost < best.cost) best = ca; if (t0 < 0) t0 = T; }
      }
    }
    st.tc = best ? obs.time_remaining - best.T : null;
    if (!best && fb && !goalIn && (mode === "save" || fb.sc < 2500)) best = fb;
    if (!me.on_ground) {
      st.airT = (st.airT || 0) + 1;
    } else st.airT = 0;
    // jump sequencing: hold for 0.2 s
    if (st.jt >= 0) { st.jt++; if (st.jt < st.jh) c.jump = true; else st.jt = -1; }

    if (me.on_ground && st.jt < 0) {
      if (best && best.k === "air") {
        st.jt = 0; st.jh = Math.round(cl((best.fl.vzr - 360) / 1458 * 30, 1, 6)); c.jump = true; c.boost = best.fl.ang < 0.5;
      } else {
        var tgt, spd = 2300;
        if (best) {
          var o = Math.min(best.D * CFG.kAim * Math.min(1, best.mis * 1.5), 900);
          tgt = [best.tg[0] - best.h[0] * o, best.tg[1] - best.h[1] * o, 17];
          if (best.D < 100) tgt = [best.b.p[0], best.b.p[1], 17];
          spd = best.pl / Math.max(0.05, best.T);
          if (mode === "attack" && len(best.b.v) >= 50) {
            var ex = best.vh * best.T - best.pl;
            spd = ex > 0 ? Math.max(-500, best.vh - Math.sqrt(2 * CFG.ar * ex)) : best.pl / Math.max(0.05, best.T);
            if (st.tick > 30 && Math.abs(fwdv) < CFG.vslow) st.slow = (st.slow || 0) + 1;
            if (st.slow > CFG.nslow) { st.slow = 0; st.rush = CFG.nrush; }
            if (st.rush > 0) { st.rush--; spd = Math.max(spd, best.vh); }
          }
          // stationary / slow ball: just go fast
          if (len(best.b.v) < 50) spd = 2300;
          // brake late so that contact happens at the planned speed
          spd = Math.min(spd, Math.sqrt(best.vh * best.vh + 2 * CFG.dec * Math.max(0, best.D - CFG.dm)));
        } else {
          var bb = pred[Math.min(n - 1, 45)], hh = hitDir(bb.p, bb.v, mode, 1500);
          tgt = [bb.p[0] - hh[0] * 500, bb.p[1] - hh[1] * 500, 17]; spd = 1800;
        }
        tgt[0] = cl(tgt[0], -3950, 3950); tgt[1] = cl(tgt[1], -5000, 4950);
        drive(me, tgt, spd, fwdv, c);
      }
    } else if (!me.on_ground) {
      if (best && best.k === "air") {
        var f = best.fl, dirv = f.dir;
        if (f.L < 40 || best.T < 0.12) dirv = nrm(sub(best.b.p, me.pos));
        var an = orient(me, dirv, [0, 0, 1], c);
        c.boost = an < 0.45 && (f.a > 500 || (f.a > 150 && st.tick % 3 === 0));
        c.throttle = f.a > 60 && an < 1 ? 1 : 0;
      } else {
        // recover: level out, nose along velocity
        var gv = [me.vel[0], me.vel[1], 0], fd = len(gv) > 200 ? nrm(gv) : nrm([me.forward[0], me.forward[1], 0]);
        var tb = nrm([ball.pos[0] - me.pos[0], ball.pos[1] - me.pos[1], 0]);
        orient(me, tb, [0, 0, 1], c);
        c.boost = false;
        if (me.pos[2] > 300 && me.up[2] < 2) { // push down with boost to land sooner
          var dn = nrm([tb[0], tb[1], -1.0]); var a2 = orient(me, dn, [0, 0, 1], c); c.boost = a2 < 0.4 && me.vel[2] > -700 && me.boost > 30;
        }
      }
    }
    if (goalIn && me.on_ground) { c.throttle = 0; c.boost = false; c.steer = 0; c.jump = false; }
    return { controls: c, intent: { role: "attack", label: mode + ":" + (best ? best.k + best.T.toFixed(2) : "none") } };
  }
  function drive(me, tgt, spd, v, c) {
    if (spd < 0) { c.throttle = v > spd ? -1 : 0; if (v < 50 && spd > -150) c.throttle = 0; return; }
    var dx = tgt[0] - me.pos[0], dy = tgt[1] - me.pos[1], d = nrm([dx, dy, 0]);
    var a = Math.atan2(dot(d, me.right), dot(d, me.forward)), D = Math.sqrt(dx * dx + dy * dy);
    c.steer = cl(a * 3.5, -1, 1);
    // cap the speed so the turn circle can reach the target
    if (Math.abs(a) > 0.15) {
      var rad = D / (2 * Math.abs(Math.sin(Math.min(Math.abs(a), 1.57))));
      var vm = rad < 251 ? 500 : rad < 425 ? 500 + (rad - 251) / 174 * 500 : rad < 727 ? 1000 + (rad - 425) / 302 * 500 : rad < 1136 ? 1500 + (rad - 727) / 409 * 800 : 2300;
      spd = Math.min(spd, vm);
    }
    if (Math.abs(a) > 1.7 && v < 900) c.handbrake = true;
    var e = spd - v;
    c.throttle = e > 0 ? cl(e / 100, 0.05, 1) : e < -150 ? cl(e / 400, -1, 0) : 0;
    c.boost = e > 120 && v < 2280 && Math.abs(a) < 0.5 && (spd > 1400 || e > 500);
  }
  return { bot: { reset: reset, step: step } };
})();
