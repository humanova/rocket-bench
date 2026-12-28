// 3v3 squad controller. Every car runs this same file; roles are derived only
// from the shared observation so the three cars agree without messaging.
var RocketBotModule = (function () {
  var GOAL_Y = 5120, GOAL_HW = 892.755, BR = 92.75, G = -650;
  var MAXV = 2300;
  var KO_X = 0, KO_Y = 40, KO_D = 820, KO_D2 = 600;

  var S = {
    attacker: -1, team: 'blue', koStart: 0, myId: 0, sgn: 1,
    jumpT: -1, jumpKind: 0, lastTick: -1, kickoffId: -1, kickoffT: 0,
    pred: null, predTick: -1, lastBallVel: null
  };

  var JS = [], JD = [];
  (function () {
    var dt = 1 / 120;
    for (var kind = 0; kind < 2; kind++) {
      var z = 0, v = 291.67, tab = kind === 0 ? JS : JD;
      for (var i = 1; i <= 150; i++) {
        var t = i * dt;
        var a = -650;
        if (t <= 0.2) a += 1458.33;
        if (kind === 1 && i === 28) v += 291.67;
        v += a * dt; z += v * dt;
        if (i % 4 === 0) tab.push(z);
      }
    }
  })();

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function d2(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); }

  function tf(v, s) { return [v[0] * s, v[1] * s, v[2]]; }

  function conv(obs) {
    var s = obs.my_team === 'orange' ? -1 : 1;
    var b = obs.ball;
    var ball = { p: tf(b.pos, s), v: tf(b.vel, s) };
    var cars = [];
    for (var i = 0; i < obs.cars.length; i++) {
      var c = obs.cars[i];
      cars.push({
        id: c.id, mine: c.team === obs.my_team,
        p: tf(c.pos, s), v: tf(c.vel, s), w: tf(c.ang_vel, s),
        f: tf(c.forward, s), r: tf(c.right, s), u: tf(c.up, s),
        boost: c.boost, ground: c.on_ground, flip: c.has_flip, demo: c.is_demoed,
        speed: Math.sqrt(c.vel[0] * c.vel[0] + c.vel[1] * c.vel[1] + c.vel[2] * c.vel[2])
      });
    }
    var pads = [];
    for (var j = 0; j < obs.pads.length; j++) {
      var pd = obs.pads[j];
      pads.push({ p: tf(pd.pos, s), big: pd.is_big, act: pd.is_active, cd: pd.cooldown });
    }
    return { s: s, ball: ball, cars: cars, pads: pads };
  }

  // ---------- ball prediction (60 Hz substeps, store 30 Hz samples) ----------
  function predict(ball, n) {
    var px = ball.p[0], py = ball.p[1], pz = ball.p[2];
    var vx = ball.v[0], vy = ball.v[1], vz = ball.v[2];
    var out = [];
    var dt = 1 / 60;
    var drag = Math.pow(1 - 0.03, dt);
    var R = 91.25;
    for (var i = 0; i < n; i++) {
      for (var k = 0; k < 2; k++) {
        vz += G * dt;
        vx *= drag; vy *= drag; vz *= drag;
        px += vx * dt; py += vy * dt; pz += vz * dt;
        if (pz < R) {
          pz = R;
          if (vz < 0) {
            if (vz > -60) { vz = 0; vx *= 0.9985; vy *= 0.9985; }
            else { vz = -vz * 0.6; vx *= 0.8; vy *= 0.8; }
          }
        }
        if (pz > 2044 - R && vz > 0) { pz = 2044 - R; vz = -vz * 0.6; }
        if (px > 4096 - R && vx > 0) { px = 4096 - R; vx = -vx * 0.6; }
        if (px < -4096 + R && vx < 0) { px = -4096 + R; vx = -vx * 0.6; }
        var inGoal = Math.abs(px) < GOAL_HW - R && pz < 642 - R;
        if (!inGoal) {
          if (py > 5120 - R && vy > 0) { py = 5120 - R; vy = -vy * 0.6; }
          if (py < -5120 + R && vy < 0) { py = -5120 + R; vy = -vy * 0.6; }
        }
        var ax = Math.abs(px), ay = Math.abs(py);
        if (ax + ay > 8064 - R * 1.414) {
          var nx = px > 0 ? -0.7071 : 0.7071, ny = py > 0 ? -0.7071 : 0.7071;
          var vn = vx * nx + vy * ny;
          if (vn < 0) { vx -= 1.6 * vn * nx; vy -= 1.6 * vn * ny; }
        }
      }
      out.push([px, py, pz, vx, vy, vz]);
    }
    return out;
  }

  // time for car to cover distance d (straight line) starting with forward speed v0
  function reachTime(d, v0, boost) {
    var v = v0 < 0 ? 0 : v0;
    if (d <= 0) return 0;
    var a, vmax, tb;
    if (boost > 1) { a = 1550; vmax = MAXV; tb = boost / 33.3; }
    else { a = 900; vmax = 1410; tb = 99; }
    if (v >= vmax) return d / v;
    var t1 = (vmax - v) / a;
    if (t1 > tb) t1 = tb;
    var d1 = v * t1 + 0.5 * a * t1 * t1;
    if (d <= d1) return (-v + Math.sqrt(v * v + 2 * a * d)) / a;
    var v1 = v + a * t1;
    if (v1 < 1410 && boost > 1) {
      // boost ran out below max throttle speed; finish accelerating without boost
      var t2 = (1410 - v1) / 900, d2v = v1 * t2 + 450 * t2 * t2;
      if (d - d1 <= d2v) return t1 + (-v1 + Math.sqrt(v1 * v1 + 1800 * (d - d1))) / 900;
      return t1 + t2 + (d - d1 - d2v) / 1410;
    }
    return t1 + (d - d1) / v1;
  }

  function carETA(car, tx, ty) {
    var dx = tx - car.p[0], dy = ty - car.p[1];
    var dist = Math.sqrt(dx * dx + dy * dy);
    var fl = Math.sqrt(car.f[0] * car.f[0] + car.f[1] * car.f[1]) || 1;
    var cosA = dist > 1 ? (dx * car.f[0] + dy * car.f[1]) / (dist * fl) : 1;
    var ang = Math.acos(clamp(cosA, -1, 1));
    var vf = car.v[0] * car.f[0] + car.v[1] * car.f[1];
    var turn = ang * 0.35;
    return turn + reachTime(Math.max(0, dist - 120), vf * Math.max(0, cosA), car.boost);
  }

  // earliest intercept along predicted path
  function intercept(car, pred, zmax) {
    zmax = zmax || 170;
    for (var i = 1; i < pred.length; i++) {
      var b = pred[i];
      var t = i / 30;
      if (b[2] > zmax) continue;
      var eta = carETA(car, b[0], b[1]);
      if (eta <= t) return { t: t, x: b[0], y: b[1], z: b[2], i: i };
    }
    var l = pred[pred.length - 1];
    return { t: 4 + carETA(car, l[0], l[1]), x: l[0], y: l[1], z: l[2], i: pred.length - 1 };
  }

  // ---------- low-level control ----------
  function local(car, tx, ty, tz) {
    var dx = tx - car.p[0], dy = ty - car.p[1], dz = tz - car.p[2];
    return [dx * car.f[0] + dy * car.f[1] + dz * car.f[2],
            dx * car.r[0] + dy * car.r[1] + dz * car.r[2],
            dx * car.u[0] + dy * car.u[1] + dz * car.u[2]];
  }

  function newCtl() {
    return { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
  }

  // drive to (tx,ty) arriving with speed tv
  function driveTo(car, ctl, tx, ty, tv, allowBoost) {
    var l = local(car, tx, ty, 17);
    var ang = Math.atan2(l[1], l[0]);
    var dist = Math.sqrt(l[0] * l[0] + l[1] * l[1]);
    var vf = car.v[0] * car.f[0] + car.v[1] * car.f[1] + car.v[2] * car.f[2];
    // reverse if target is behind and close
    if (Math.abs(ang) > 2.2 && dist < 700 && vf < 300) {
      ctl.throttle = -1;
      var rang = ang > 0 ? Math.PI - ang : -Math.PI - ang;
      ctl.steer = clamp(-rang * 3, -1, 1);
      return;
    }
    var wu = car.w[0] * car.u[0] + car.w[1] * car.u[1] + car.w[2] * car.u[2];
    ctl.steer = clamp(ang * 3.2 - wu * 0.15 + (ang > 0 ? 0.05 : -0.05), -1, 1);
    if (Math.abs(ang) > 1.6 && car.speed > 600 && dist < 1500) ctl.handbrake = true;
    if (Math.abs(ang) > 1.1 && car.speed > 400 && Math.abs(ang) < 1.6) ctl.handbrake = car.speed > 1100;
    var spd = vf;
    if (tv > spd + 50) {
      ctl.throttle = 1;
      if (allowBoost && Math.abs(ang) < 0.3 && car.ground && tv > 1450 && spd < 2250 && car.boost > 0) ctl.boost = true;
    } else if (tv < spd - 250) {
      ctl.throttle = -1;
    } else {
      ctl.throttle = tv > 50 ? 0.03 + tv / MAXV : 0;
    }
    if (Math.abs(ang) > 0.8 && ctl.throttle > 0) ctl.throttle = Math.max(ctl.throttle, 0.6);
  }

  function airRecover(car, ctl, faceX, faceY) {
    // keep wheels down and nose toward desired direction
    var wl = [car.w[0] * car.f[0] + car.w[1] * car.f[1] + car.w[2] * car.f[2],
              car.w[0] * car.r[0] + car.w[1] * car.r[1] + car.w[2] * car.r[2],
              car.w[0] * car.u[0] + car.w[1] * car.u[1] + car.w[2] * car.u[2]];
    var l = local(car, faceX, faceY, car.p[2]);
    var yawErr = Math.atan2(l[1], l[0]);
    ctl.roll = clamp(2.2 * Math.atan2(car.r[2], car.u[2]) + 0.35 * wl[0], -1, 1);
    ctl.pitch = clamp(-3 * Math.atan2(car.f[2], Math.max(0.2, car.u[2])) + 0.35 * wl[1], -1, 1);
    ctl.yaw = clamp(yawErr * 2.5 - wl[2] * 0.5, -1, 1);
    if (car.u[2] < 0.3) ctl.yaw = 0;
    ctl.throttle = 1;
  }

  // ---------- roles ----------
  function teamCars(W) {
    var mine = [], opp = [];
    for (var i = 0; i < W.cars.length; i++) (W.cars[i].mine ? mine : opp).push(W.cars[i]);
    return { mine: mine, opp: opp };
  }

  function attackScore(car, W, pred) {
    if (car.demo) return 1e9;
    var ic = intercept(car, pred);
    var sc = ic.t;
    // being on the wrong side of the ball (goal-side is good)
    var b = W.ball.p;
    if (car.p[1] > ic.y + 100) sc += 0.4 + (car.p[1] - ic.y) / 2500;
    if (!car.ground && car.p[2] > 300) sc += 0.3;
    return sc;
  }

  function step(obs) {
    var ctl = newCtl();
    var W = conv(obs);
    var T = teamCars(W);
    var me = null;
    for (var i = 0; i < T.mine.length; i++) if (T.mine[i].id === obs.my_car_id) me = T.mine[i];
    if (!me) return { controls: ctl };
    var ball = W.ball;
    var pred = predict(ball, 120);
    S.lead = obs.my_team === 'orange' ? obs.score_orange - obs.score_blue : obs.score_blue - obs.score_orange;
    S.trem = obs.time_remaining; S.ot = !!obs.is_overtime;
    S.pred = pred;

    if (obs.is_kickoff_pause || (Math.abs(ball.p[0]) < 1 && Math.abs(ball.p[1]) < 1 && ball.v[0] === 0 && ball.v[1] === 0)) {
      return kickoff(obs, W, T, me, ctl);
    }
    S.kickoffId = -1;

    // ----- role assignment (deterministic from observation) -----
    var scores = [];
    for (var a = 0; a < T.mine.length; a++) {
      scores.push({ car: T.mine[a], sc: attackScore(T.mine[a], W, pred) });
    }
    var best = null;
    for (var q = 0; q < scores.length; q++) {
      var e = scores[q];
      var sc = e.sc - (e.car.id === S.attacker ? 0.25 : 0);
      if (!best || sc < best.adj || (sc === best.adj && e.car.id < best.car.id)) best = { car: e.car, adj: sc, raw: e.sc };
    }
    S.attacker = best.car.id;
    // others: the one closer to own goal is last man
    var rest = [];
    for (var r = 0; r < T.mine.length; r++) if (T.mine[r].id !== S.attacker && !T.mine[r].demo) rest.push(T.mine[r]);
    var role;
    if (me.id === S.attacker) role = 'attack';
    else if (rest.length === 1) role = 'back';
    else {
      var other = rest[0].id === me.id ? rest[1] : rest[0];
      var myD = d2(me.p[0], me.p[1], 0, -GOAL_Y), oD = d2(other.p[0], other.p[1], 0, -GOAL_Y);
      role = (myD < oD || (myD === oD && me.id < other.id)) ? 'back' : 'support';
    }

    var label = role;
    if (role === 'attack') label = attack(W, T, me, ctl, pred);
    else if (role === 'support') label = support(W, T, me, ctl, pred);
    else label = goalie(W, T, me, ctl, pred);
    if (role !== 'attack' && S.jumpT < 0 && me.ground) {
      // opportunistic aerial touch when no teammate is near the ball
      var near = false;
      for (var m = 0; m < T.mine.length; m++) {
        var tm = T.mine[m];
        if (tm.id !== me.id && d2(tm.p[0], tm.p[1], ball.p[0], ball.p[1]) < 900) near = true;
      }
      if (!near && (ball.p[1] < 0 || me.v[1] > 200)) {
        var jo = planJump(me, pred);
        if (jo) { startJump(null, jo); label = 'opp jump'; }
      }
    }

    handleJump(obs, me, ctl);
    return { controls: ctl, intent: { role: role, label: label } };
  }

  // ---------- kickoff ----------
  function kickoff(obs, W, T, me, ctl) {
    var best = null;
    for (var i = 0; i < T.mine.length; i++) {
      var c = T.mine[i];
      var d = Math.round(d2(c.p[0], c.p[1], 0, 0) / 10);
      var key = d * 10 + (c.p[0] < 0 ? 0 : 1);
      if (!best || key < best.k) best = { k: key, c: c };
    }
    var role;
    if (best.c.id === me.id) role = 'kick';
    else {
      var far = null;
      for (var j = 0; j < T.mine.length; j++) {
        var cc = T.mine[j];
        if (cc.id === best.c.id) continue;
        var dd = d2(cc.p[0], cc.p[1], 0, -GOAL_Y);
        if (!far || dd < far.d || (dd === far.d && cc.id < far.c.id)) far = { d: dd, c: cc };
      }
      role = far.c.id === me.id ? 'back' : 'boost';
    }
    var label = 'kickoff ' + role;
    if (obs.is_kickoff_pause) S.koStart = d2(best.c.p[0], best.c.p[1], 0, 0);
    if (role === 'kick') {
      var dist = d2(me.p[0], me.p[1], 0, 0);
      var tx = KO_X * (me.p[0] >= 0 ? 1 : -1), ty = -KO_Y;
      if (dist > 1600 && Math.abs(me.p[0]) > 500) ty = -250;
      driveTo(me, ctl, tx, ty, 2300, true);
      ctl.boost = me.boost > 0 && me.ground;
      ctl.handbrake = false;
      if (dist < (S.koStart > 3500 ? KO_D2 : KO_D) && me.ground && S.jumpT < 0) startJump(obs, 2);
    } else if (role === 'back') {
      goalie(W, T, me, ctl, S.pred);
    } else {
      // move to a support spot slightly behind midfield on own side
      var sx = me.p[0] > 0 ? 1 : -1;
      driveTo(me, ctl, sx * 1800, -1800, 1400, false);
    }
    handleJump(obs, me, ctl);
    return { controls: ctl, intent: { role: role, label: label } };
  }

  // ---------- jumps / dodges ----------
  // kind 1: single jump (aerial touch), 2: front flip dodge, 3: double jump
  function startJump(obs, kind) { S.jumpT = 0; S.jumpKind = kind; }

  function handleJump(obs, me, ctl) {
    if (S.jumpT < 0) {
      if (!me.ground) airRecover(me, ctl, S.pred ? S.pred[0][0] : 0, S.pred ? S.pred[0][1] : 0);
      return;
    }
    var t = S.jumpT;
    S.jumpT++;
    ctl.pitch = 0; ctl.yaw = 0; ctl.roll = 0;
    if (S.jumpKind === 2) {
      // dodge forward: jump 2 ticks, release 1, dodge
      if (t < 2) ctl.jump = true;
      else if (t === 2) ctl.jump = false;
      else if (t === 3) { ctl.jump = true; ctl.pitch = -1; }
      else if (t < 20) { ctl.jump = false; ctl.pitch = -1; }
      else { S.jumpT = -1; }
      ctl.boost = false;
    } else if (S.jumpKind === 1) {
      if (t < 6) { ctl.jump = true; ctl.pitch = 0.2; }
      else if (t < 25) { ctl.jump = false; airRecover(me, ctl, S.pred[0][0], S.pred[0][1]); ctl.roll = 0; }
      else S.jumpT = -1;
      if (me.ground && t > 8) S.jumpT = -1;
    } else if (S.jumpKind === 3) {
      if (t < 6) { ctl.jump = true; }
      else if (t === 6) ctl.jump = false;
      else if (t === 7) ctl.jump = true;
      else if (t < 30) { ctl.jump = false; }
      else S.jumpT = -1;
      if (t > 7 && me.ground) S.jumpT = -1;
    }
  }

  // ---------- attacker ----------
  function airIntercept(car, pred, tmax) {
    if (!car.ground) return null;
    for (var i = 8; i < pred.length && i < tmax * 30; i++) {
      var b = pred[i];
      if (b[2] < 350 || b[2] > 560) continue;
      var t = i / 30;
      var need = b[2] - car.p[2] - 95;
      // time for double jump to reach the needed height
      var tj = 0.9;
      for (var k = 0; k < JD.length; k++) if (JD[k] >= need) { tj = (k + 1) / 30; break; }
      var eta = carETA(car, b[0], b[1]);
      if (eta + 0.05 <= t) return { t: t, x: b[0], y: b[1], z: b[2], i: i, tj: tj };
    }
    return null;
  }

  function attack(W, T, me, ctl, pred) {
    var ic = intercept(me, pred);
    var air = airIntercept(me, pred, Math.min(2.5, ic.t + 0.1));
    var airOk = false;
    if (air) {
      var la = local(me, air.x, air.y, 17);
      airOk = la[0] > 0 && Math.abs(Math.atan2(la[1], la[0])) < 0.7 && me.p[1] < air.y + 50 &&
        (air.y > -3300 || W.ball.v[1] > -200);
    }
    if (airOk) {
      var gdx = 0 - air.x, gdy = GOAL_Y - air.y, gl = Math.sqrt(gdx * gdx + gdy * gdy) || 1;
      var txa = air.x - gdx / gl * 70, tya = air.y - gdy / gl * 70;
      var da = d2(me.p[0], me.p[1], txa, tya);
      driveTo(me, ctl, txa, tya, clamp(da / Math.max(0.1, air.t) , 0, 2300), me.boost > 20);
      if (S.jumpT < 0) { var jk0 = planJump(me, pred); if (jk0) { startJump(null, jk0); return 'jump touch'; } }
      return 'air setup';
    }
    var bx = ic.x, by = ic.y;
    // aim point inside opponent goal
    var aimX = clamp(bx * 0.3, -500, 500), aimY = GOAL_Y + 300;
    var ax = aimX - bx, ay = aimY - by;
    var al = Math.sqrt(ax * ax + ay * ay) || 1;
    ax /= al; ay /= al;
    // when deep in own half, prefer clearing to the side/upfield
    if (by < -2500) {
      // clear away from goal: direction from own goal through ball
      var cx = bx - 0, cy = by - (-GOAL_Y - 600);
      var cl = Math.sqrt(cx * cx + cy * cy) || 1;
      ax = cx / cl; ay = cy / cl;
    }
    var dist = d2(me.p[0], me.p[1], bx, by);
    var cbx = bx - me.p[0], cby = by - me.p[1];
    var cbl = Math.sqrt(cbx * cbx + cby * cby) || 1;
    var mis = 1 - (cbx * ax + cby * ay) / cbl; // 0 aligned .. 2 opposite
    var off = clamp(dist * (0.45 + 0.4 * mis), 0, 1500);
    var defend = W.ball.p[1] < 1500 && W.ball.v[1] < -400 && me.p[1] < W.ball.p[1] - 100;
    if (defend) off = 0;
    var tx = bx - ax * (off + 150), ty = by - ay * (off + 150);
    var rpx = me.p[0] - bx, rpy = me.p[1] - by;
    var proj = rpx * ax + rpy * ay, lat = rpx * ay - rpy * ax;
    if (proj < -60 && Math.abs(lat) < -proj * 0.6 + 40 && dist < 1000) {
      tx = bx - ax * 155; ty = by - ay * 155;
    }
    // wrong side: car ahead of ball (closer to opponent goal) -> go around, back toward own goal
    var label = 'attack';
    if (!defend && me.p[1] > by + 150 && dist > 400) {
      var side = me.p[0] > bx ? 1 : -1;
      tx = bx + side * 500; ty = by - 700;
      label = 'rotate around';
    }
    tx = clamp(tx, -3950, 3950); ty = clamp(ty, -5050, 5050);
    var tv = 2300;
    var timeLeft = ic.t;
    var dd = d2(me.p[0], me.p[1], tx, ty);
    if (ic.z > 180 && ic.t > 0.2 && ic.t < 4) tv = clamp(dd / Math.max(0.05, ic.t) + 200, 900, 2300);
    else if (ic.t > 0.3 && ic.t < 4 && !defend) {
      var bouncing = false;
      for (var bi = 0; bi < ic.i; bi += 2) if (pred[bi][2] > 200) { bouncing = true; break; }
      if (bouncing) tv = clamp(dd / ic.t + 150, 600, 2300);
    }
    var fcos = me.f[0] * ax + me.f[1] * ay;
    if (dist < 1300 && fcos < 0.88 && label === 'attack' && by > -3000) tv = Math.min(tv, 1250 + 900 * Math.max(0, fcos));
    if (dist < 1100 && dist > 250 && label === 'attack' && by > -3000 && Math.abs(lat) > 25 + 0.05 * dist) tv = Math.min(tv, 1350);
    driveTo(me, ctl, tx, ty, tv, me.boost > 8);

    // close-range actions
    var b0 = pred[0];
    var l = local(me, b0[0], b0[1], b0[2]);
    var bd = Math.sqrt(l[0] * l[0] + l[1] * l[1]);
    if (me.ground && S.jumpT < 0) {
      var jk = planJump(me, pred);
      if (jk) { startJump(null, jk); label = 'jump touch'; }
      // shot dodge
      if (S.jumpT < 0 && bd < 330 && b0[2] < 170 && l[0] > 120 && Math.abs(l[1]) < 90 && me.speed > 900) {
        var bdirx = b0[0] - me.p[0], bdiry = b0[1] - me.p[1];
        var bl = Math.sqrt(bdirx * bdirx + bdiry * bdiry) || 1;
        var gdx = aimX - b0[0], gdy = aimY - b0[1];
        var gl = Math.sqrt(gdx * gdx + gdy * gdy) || 1;
        var align = (bdirx * gdx + bdiry * gdy) / (bl * gl);
        var onTarget = false;
        var hd = hitDir(me, b0);
        if (hd[1] > 0.05) { var xg = b0[0] + hd[0] / hd[1] * (GOAL_Y - b0[1]); onTarget = Math.abs(xg) < GOAL_HW - 130; }
        bdirx = hd[0]; bdiry = hd[1]; bl = 1;
        if (onTarget || (b0[1] < 0 && bdiry > 0.3 * bl)) { startJump(null, 2); label = 'shoot'; }
      }
    }
    return label;
  }

  // predicted outgoing ball direction if the car keeps its current travel line
  function hitDir(me, b) {
    var ux = me.v[0], uy = me.v[1];
    var ul = Math.sqrt(ux * ux + uy * uy);
    if (ul < 300) { ux = me.f[0]; uy = me.f[1]; ul = Math.sqrt(ux * ux + uy * uy) || 1; }
    ux /= ul; uy /= ul;
    var rx = b[0] - me.p[0], ry = b[1] - me.p[1];
    var a = rx * ux + ry * uy, c = rx * uy - ry * ux;
    var R = 160;
    if (Math.abs(c) >= R) return [0, 0];
    var k = a - Math.sqrt(R * R - c * c);
    var cx = me.p[0] + ux * k, cy = me.p[1] + uy * k;
    var dx = b[0] - cx, dy = b[1] - cy, dl = Math.sqrt(dx * dx + dy * dy) || 1;
    // blend in car velocity direction (momentum transfer)
    dx = dx / dl + ux * 0.6; dy = dy / dl + uy * 0.6;
    dl = Math.sqrt(dx * dx + dy * dy) || 1;
    return [dx / dl, dy / dl];
  }

  // returns jump kind (1 single, 3 double) if jumping now meets the ball above z=320
  function planJump(me, pred) {
    if (!me.ground || me.u[2] < 0.9) return 0;
    var vx = me.v[0], vy = me.v[1];
    for (var i = 4; i < 25; i++) {
      var p = pred[i];
      if (p[2] < 330 || p[2] > 640) continue;
      var t = i / 30;
      var cx = me.p[0] + vx * t + me.f[0] * 40, cy = me.p[1] + vy * t + me.f[1] * 40;
      var dx = p[0] - cx, dy = p[1] - cy;
      if (dx * dx + dy * dy > 120 * 120) continue;
      var need = p[2] - me.p[2] - 95;
      var hs = JS[i - 1], hd = JD[i - 1];
      if (hs >= need - 35 && hs <= need + 60) return 1;
      if (i > 8 && hd >= need - 35 && hd <= need + 60) return 3;
    }
    return 0;
  }

  // ---------- support (second man) ----------
  function support(W, T, me, ctl, pred) {
    var b = W.ball.p;
    var tx = clamp(b[0] * 0.5 + (me.p[0] > b[0] ? 900 : -900), -3000, 3000);
    var ty = clamp(b[1] - 2200, -4300, 2500);
    var label = 'support';
    if (S.lead > 0 && S.trem < 25 && !S.ot) { ty = clamp(b[1] - 3000, -4500, -1500); tx = clamp(b[0] * 0.4 + (me.p[0] > b[0] ? 700 : -700), -2500, 2500); label = 'support hold'; }
    // boost collection
    var target = pickPad(W, me, tx, ty, me.boost < 40 ? 1800 : (me.boost < 75 ? 700 : 0));
    if (target) { tx = target.p[0]; ty = target.p[1]; label = 'support boost'; }
    tx = avoidBall(me, W, tx, ty);
    var d = d2(me.p[0], me.p[1], tx, ty);
    driveTo(me, ctl, tx, ty, clamp(d * 1.5, 0, target ? 2300 : 1700), target ? false : d > 3000);
    if (d < 200 && !target) { faceBall(me, ctl, W); label = 'support wait'; }
    return label;
  }

  // ---------- back man / goalie ----------
  function goalie(W, T, me, ctl, pred) {
    var b = W.ball.p;
    var label = 'goalie';
    var threatT = -1, tpx = 0;
    for (var i = 0; i < pred.length; i += 2) {
      var p = pred[i];
      if (p[1] < -4950 && Math.abs(p[0]) < 1000 && p[2] < 750) { threatT = i / 30; tpx = p[0]; break; }
    }
    var tx, ty;
    if (threatT >= 0) {
      tx = clamp(tpx * 0.8, -700, 700); ty = -GOAL_Y + 200;
      label = 'goalie threat';
    } else if (b[1] < -1500) {
      var gx = b[0], gy = b[1] + GOAL_Y, gl = Math.sqrt(gx * gx + gy * gy) || 1;
      var out = clamp(gl * 0.25, 300, 900);
      tx = clamp(gx / gl * out, -800, 800); ty = -GOAL_Y + 80 + gy / gl * out;
    } else {
      ty = clamp(b[1] * 0.4 - 3900, -4800, -3000);
      tx = clamp(b[0] * 0.35, -1200, 1200);
    }
    var target = (threatT < 0 && b[1] > -1500 && me.boost < 50) ? pickPad(W, me, tx, ty, 900) : null;
    if (target) { tx = target.p[0]; ty = target.p[1]; label = 'goalie boost'; }
    if (threatT < 0) tx = avoidBall(me, W, tx, ty);
    var d = d2(me.p[0], me.p[1], tx, ty);
    var urgent = threatT >= 0 && d > 1000;
    driveTo(me, ctl, tx, ty, urgent ? 2300 : clamp(d * 1.6, 0, 2300), urgent && me.boost > 0);
    if (d < 200 && !target) { faceBall(me, ctl, W); label = threatT >= 0 ? 'goalie set' : 'goalie wait'; }
    if (threatT >= 0 && threatT < 1.3 && S.jumpT < 0 && me.ground) {
      var jk = planJump(me, pred);
      if (jk) { startJump(null, jk); label = 'goalie jump'; }
    }
    return label;
  }

  function faceBall(me, ctl, W) {
    var l = local(me, W.ball.p[0], W.ball.p[1], 17);
    var ang = Math.atan2(l[1], l[0]);
    if (Math.abs(ang) > 0.5) {
      ctl.throttle = 0.4; ctl.steer = clamp(ang * 3, -1, 1);
    } else { ctl.throttle = 0; ctl.steer = 0; }
    ctl.boost = false; ctl.handbrake = false;
  }

  function avoidBall(me, W, tx, ty) {
    var b = W.ball.p;
    if (d2(me.p[0], me.p[1], b[0], b[1]) < 900) {
      return tx + (me.p[0] > b[0] ? 600 : -600);
    }
    return tx;
  }

  function pickPad(W, me, tx, ty, maxDetour) {
    if (maxDetour <= 0) return null;
    var best = null;
    var base = d2(me.p[0], me.p[1], tx, ty);
    for (var i = 0; i < W.pads.length; i++) {
      var pd = W.pads[i];
      if (!pd.act) continue;
      var det = d2(me.p[0], me.p[1], pd.p[0], pd.p[1]) + d2(pd.p[0], pd.p[1], tx, ty) - base;
      var lim = pd.big ? maxDetour : maxDetour * 0.35;
      if (det > lim) continue;
      var sc = det - (pd.big ? 600 : 0);
      if (!best || sc < best.sc) best = { sc: sc, p: pd.p };
    }
    return best;
  }

  var neutral = { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };

  return {
    bot: {
      reset: function (meta) {
        S.attacker = -1; S.jumpT = -1; S.myId = meta && meta.car_id;
      },
      step: function (obs) {
        try {
          var r = step(obs);
          var c = r.controls;
          c.throttle = clamp(+c.throttle || 0, -1, 1); c.steer = clamp(+c.steer || 0, -1, 1);
          c.pitch = clamp(+c.pitch || 0, -1, 1); c.yaw = clamp(+c.yaw || 0, -1, 1); c.roll = clamp(+c.roll || 0, -1, 1);
          c.jump = !!c.jump; c.boost = !!c.boost; c.handbrake = !!c.handbrake;
          return r;
        } catch (e) {
          S.jumpT = -1;
          return { controls: { throttle: 0.5, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false }, intent: { role: 'err', label: String(e && e.message).slice(0, 60) } };
        }
      }
    }
  };
})();
