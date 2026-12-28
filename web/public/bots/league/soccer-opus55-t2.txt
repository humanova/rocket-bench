var RocketBotModule = (function () {
  var R = 92.75, GRAV = 650, DT = 1 / 30, NPRED = 120;
  var GOAL_Y = 5120, GOAL_HW = 892.755;
  var S = { attacker: -1, defender: -1, seq: null, seqI: 0, lastTick: -1, kickT: 0 };
  var pred = new Float64Array(NPRED * 6 + 6);

  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function sgn(x) { return x < 0 ? -1 : 1; }

  function predictBall(ball) {
    var px = ball.pos[0], py = ball.pos[1], pz = ball.pos[2];
    var vx = ball.vel[0], vy = ball.vel[1], vz = ball.vel[2];
    var drag = Math.pow(0.97, DT);
    var lim = 4096 - R, limy = 5120 - R, top = 2044 - R;
    pred[0] = px; pred[1] = py; pred[2] = pz; pred[3] = vx; pred[4] = vy; pred[5] = vz;
    for (var i = 1; i <= NPRED; i++) {
      vz -= GRAV * DT;
      vx *= drag; vy *= drag; vz *= drag;
      px += vx * DT; py += vy * DT; pz += (vz + 0.5 * GRAV * DT) * DT;
      if (pz < 93.15) {
        pz = 93.15;
        if (vz < -150) { vz = -vz * 0.6; vx *= 0.71; vy *= 0.71; }
          else { vz = 0; var hs = Math.sqrt(vx * vx + vy * vy); if (hs > 1) { var nf = Math.max(0, hs - 230 * DT) / hs; vx *= nf; vy *= nf; } }
      }
      if (pz > top) { pz = top; if (vz > 0) vz = -vz * 0.6; }
      if (px > lim) { px = lim; vx = -vx * 0.6; } else if (px < -lim) { px = -lim; vx = -vx * 0.6; }
      if (py > limy || py < -limy) {
        if (Math.abs(px) > GOAL_HW - R || pz > 642 - R) {
          py = py > 0 ? limy : -limy; vy = -vy * 0.6;
        }
      }
      // corners
      var ax = Math.abs(px), ay = Math.abs(py);
      if (ax + ay > 8064 - R * 1.41) {
        var nx = -sgn(px) * 0.7071, ny = -sgn(py) * 0.7071;
        var vn = vx * nx + vy * ny;
        if (vn < 0) { vx -= 1.6 * vn * nx; vy -= 1.6 * vn * ny; }
        var over = (ax + ay - (8064 - R * 1.41)) * 0.5;
        px += nx * over; py += ny * over;
      }
      var k = i * 6;
      pred[k] = px; pred[k + 1] = py; pred[k + 2] = pz; pred[k + 3] = vx; pred[k + 4] = vy; pred[k + 5] = vz;
    }
  }

  // time for car to reach (tx,ty) on ground
  function ttr(car, tx, ty, useBoost) {
    var dx = tx - car.pos[0], dy = ty - car.pos[1];
    var d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
    var fx = car.forward[0], fy = car.forward[1];
    var fl = Math.sqrt(fx * fx + fy * fy) + 1e-6;
    var c = (dx * fx + dy * fy) / (d * fl);
    c = clamp(c, -1, 1);
    var ang = Math.acos(c);
    var v = car.vel[0] * fx / fl + car.vel[1] * fy / fl;
    var vf = Math.max(0, v * c);
    var turnT = ang * 0.33 + (ang > 1.5 ? 0.15 : 0);
    var boosty = useBoost && car.boost > 12;
    var a = boosty ? 1500 : 800, vmax = boosty ? 2250 : 1400;
    var t;
    if (vf >= vmax) t = d / vf;
    else {
      var t1 = (vmax - vf) / a, d1 = (vf + vmax) * 0.5 * t1;
      if (d <= d1) t = (-vf + Math.sqrt(vf * vf + 2 * a * d)) / a;
      else t = t1 + (d - d1) / vmax;
    }
    if (!car.on_ground) t += 0.25;
    return turnT + t;
  }

  // earliest predicted index the car can reach ball (ground-reachable)
  function interceptIdx(car, maxZ) {
    for (var i = 2; i <= NPRED; i += 2) {
      var k = i * 6;
      if (pred[k + 2] > maxZ) continue;
      var t = i * DT;
      var tt = ttr(car, pred[k], pred[k + 1], true);
      // contact offset
      tt -= 140 / 1400;
      if (tt <= t) return i;
    }
    return NPRED;
  }

  // jump height tables (car centre rise vs time, 30Hz samples)
  var JH1 = [], JH2 = [], JMAX1 = 0, JMAX2 = 0;
  (function () {
    var z = 0, v = 291.67, t = 0, dt = 1 / 120, z2 = 0, v2 = 291.67, d2 = false;
    for (var n = 0; n <= 240; n++) {
      if (n % 4 === 0) { JH1.push(z); JH2.push(z2); if (z > JMAX1) JMAX1 = z; if (z2 > JMAX2) JMAX2 = z2; }
      var a = (t < 0.2 ? 1458.33 : 0) - 650;
      v += a * dt; z += v * dt;
      if (!d2 && t >= 0.233) { v2 += 291.67; d2 = true; }
      v2 += a * dt; z2 += v2 * dt;
      t += dt;
    }
  })();
  function jumpTime(h) {
    var T = h > JMAX1 - 15 ? JH2 : JH1;
    for (var i = 1; i < T.length; i++) { if (T[i] >= h) return i * DT; if (T[i] < T[i - 1]) break; }
    return 99;
  }
  var IT = { i: 0, air: false, mode: 0, sx: 0, sy: 1 };
  // shot direction + mode for a ball position; mode 0 shoot, 1 clear, 2 around
  function shotFor(car, px, py, s) {
    var aimX = clamp(px * 0.4, -550, 550), aimY = GOAL_Y * s;
    var ax = aimX - px, ay = aimY - py, al = Math.sqrt(ax * ax + ay * ay) + 1e-6; ax /= al; ay /= al;
    var cdx = px - car.pos[0], cdy = py - car.pos[1], cl = Math.sqrt(cdx * cdx + cdy * cdy) + 1e-6;
    var alA = (cdx * ax + cdy * ay) / cl;
    if (alA > 0.1 || (alA > -0.35 && s * py > 0)) { IT.sx = ax; IT.sy = ay; IT.mode = 0; return alA; }
    var gx = px, gy = py - (-GOAL_Y * s - s * 1200), gl = Math.sqrt(gx * gx + gy * gy) + 1e-6; gx /= gl; gy /= gl;
    var alB = (cdx * gx + cdy * gy) / cl;
    if (alB > -0.1) { IT.sx = gx; IT.sy = gy; IT.mode = 1; return alB; }
    IT.sx = ax; IT.sy = ay; IT.mode = 2; return alA;
  }
  function findIntercept(car, s, allowAir) {
    var res = { i: NPRED, air: false, mode: 0, sx: 0, sy: 1 };
    for (var i = 2; i <= NPRED; i += 2) {
      var k = i * 6, pz = pred[k + 2];
      if (pz > (allowAir ? 560 : 170)) continue;
      var t = i * DT;
      var px = pred[k], py = pred[k + 1];
      var al = shotFor(car, px, py, s);
      var cx = px - IT.sx * 150, cy = py - IT.sy * 150;
      var tt = ttr(car, cx, cy, true) + (1 - al) * 0.25;
      if (IT.mode === 2) tt += 0.6;
      var air = pz > 170;
      if (air) {
        if (!car.on_ground || IT.mode === 2 || al < 0.3) continue;
        var tj = jumpTime(pz - 75);
        if (tj > t || tj > 1.6) continue;
      }
      if (tt <= t) { res.i = i; res.air = air; res.mode = IT.mode; res.sx = IT.sx; res.sy = IT.sy; return res; }
    }
    var k2 = NPRED * 6;
    shotFor(car, pred[k2], pred[k2 + 1], s);
    res.mode = IT.mode; res.sx = IT.sx; res.sy = IT.sy;
    return res;
  }

  function toLocal(car, dx, dy, dz) {
    var f = car.forward, r = car.right, u = car.up;
    return [dx * f[0] + dy * f[1] + dz * f[2], dx * r[0] + dy * r[1] + dz * r[2], dx * u[0] + dy * u[1] + dz * u[2]];
  }

  function ctrlBase() {
    return { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
  }

  function recover(car, c) {
    var f = car.forward, r = car.right, u = car.up, w = car.ang_vel;
    var ep = Math.atan2(f[2], u[2]), er = Math.atan2(r[2], u[2]);
    var wp = w[0] * r[0] + w[1] * r[1] + w[2] * r[2];
    var wr = w[0] * f[0] + w[1] * f[1] + w[2] * f[2];
    var wy = w[0] * u[0] + w[1] * u[1] + w[2] * u[2];
    c.pitch = clamp(-2.2 * ep - 0.35 * wp, -1, 1);
    c.roll = clamp(2.2 * er - 0.35 * wr, -1, 1);
    c.yaw = clamp(0.25 * wy, -1, 1);
    c.throttle = 1;
    return c;
  }

  function driveTo(car, tx, ty, speed, c, allowBoost) {
    var dx = tx - car.pos[0], dy = ty - car.pos[1];
    var loc = toLocal(car, dx, dy, 0);
    var ang = Math.atan2(loc[1], loc[0]);
    var d = Math.sqrt(dx * dx + dy * dy);
    var v = car.vel[0] * car.forward[0] + car.vel[1] * car.forward[1] + car.vel[2] * car.forward[2];
    c.steer = clamp(ang * 3.0, -1, 1);
    var aang = Math.abs(ang);
    if (v < speed - 50) c.throttle = 1;
    else if (v > speed + 200) c.throttle = -0.6;
    else c.throttle = 0.05;
    if (aang > 1.9 && v > 400 && d < 2500) c.handbrake = true;
    if (aang > 2.4 && d < 600 && v < 300 && speed < 600) { c.throttle = -1; c.steer = -c.steer; }
    if (allowBoost && aang < 0.3 && v < speed - 100 && speed > 1400 && car.on_ground && car.boost > 0 && v < 2250) c.boost = true;
    return d;
  }

  function startSeq(seq) { S.seq = seq; S.seqI = 0; }

  function dodgeSeq(dirx, diry) {
    var p = -dirx, y = diry;
    var q = [
      { jump: true, pitch: 0, yaw: 0, throttle: 1 },
      { jump: true, pitch: 0, yaw: 0, throttle: 1 },
      { jump: false, pitch: 0, yaw: 0, throttle: 1 },
      { jump: true, pitch: p, yaw: y, throttle: 1 },
      { jump: false, pitch: p, yaw: y, throttle: 1 },
      { jump: false, pitch: p, yaw: y, throttle: 1 }
    ];
    for (var n = 0; n < 13; n++) q.push({ jump: false, pitch: 0, yaw: 0, throttle: 1 });
    return q;
  }

  function jumpSeq(holdTicks, dbl) {
    var s = [];
    for (var i = 0; i < holdTicks; i++) s.push({ jump: true, pitch: 0, throttle: 1 });
    if (dbl) { s.push({ jump: false, pitch: 0, throttle: 1 }); s.push({ jump: true, pitch: 0, throttle: 1 }); s.push({ jump: false, pitch: 0, throttle: 1 }); }
    for (var j = 0; j < 6; j++) s.push({ jump: false, pitch: 0, throttle: 1 });
    return s;
  }

  function nearestPad(obs, car, tx, ty, maxDetour, preferBig) {
    var best = null, bestCost = 1e9;
    var dct = Math.sqrt((tx - car.pos[0]) * (tx - car.pos[0]) + (ty - car.pos[1]) * (ty - car.pos[1]));
    for (var i = 0; i < obs.pads.length; i++) {
      var p = obs.pads[i];
      if (!p.is_active) continue;
      var a = Math.sqrt((p.pos[0] - car.pos[0]) * (p.pos[0] - car.pos[0]) + (p.pos[1] - car.pos[1]) * (p.pos[1] - car.pos[1]));
      var b = Math.sqrt((p.pos[0] - tx) * (p.pos[0] - tx) + (p.pos[1] - ty) * (p.pos[1] - ty));
      var cost = a + b - dct;
      if (p.is_big) cost -= preferBig ? 900 : 300;
      if (cost < maxDetour && cost < bestCost) { bestCost = cost; best = p; }
    }
    return best;
  }

  function step(obs) {
    var c = ctrlBase();
    var me = null, mates = [], opps = [];
    var i;
    for (i = 0; i < obs.cars.length; i++) {
      var cc = obs.cars[i];
      if (cc.id === obs.my_car_id) me = cc;
      if (cc.team === obs.my_team) mates.push(cc); else opps.push(cc);
    }
    if (!me) return { controls: c };
    var s = obs.my_team === "blue" ? 1 : -1;
    var ball = obs.ball;
    predictBall(ball);

    var kickoff = Math.abs(ball.pos[0]) < 1 && Math.abs(ball.pos[1]) < 1 && Math.abs(ball.vel[0]) + Math.abs(ball.vel[1]) + Math.abs(ball.vel[2]) < 1;

    // ---------- role assignment (identical for all teammates) ----------
    var scores = {}, idxs = {};
    var bestId = -1, bestSc = 1e9;
    for (i = 0; i < mates.length; i++) {
      var m = mates[i];
      if (m.is_demoed) { scores[m.id] = 1e9; continue; }
      var itm = findIntercept(m, s, false);
      var ii = itm.i;
      var k = ii * 6;
      var sc = ii * DT;
      if (itm.mode === 2) sc += 0.3;
      var ahead = s * (m.pos[1] - pred[k + 1]);
      if (ahead > 0) sc += clamp(ahead / 1500, 0, 1.2) + 0.2;
      if (!m.on_ground) sc += 0.15;
      scores[m.id] = sc; idxs[m.id] = ii;
      if (sc < bestSc - 1e-6 || (Math.abs(sc - bestSc) < 1e-6 && m.id < bestId)) { bestSc = sc; bestId = m.id; }
    }
    if (kickoff) {
      // closest to ball, tie lower id
      bestId = -1; var bd = 1e9;
      for (i = 0; i < mates.length; i++) {
        var mm = mates[i];
        var dd = Math.round(Math.sqrt(mm.pos[0] * mm.pos[0] + mm.pos[1] * mm.pos[1]) / 50);
        if (dd < bd || (dd === bd && mm.id < bestId)) { bd = dd; bestId = mm.id; }
      }
      S.attacker = bestId;
    } else {
      if (S.attacker >= 0 && scores[S.attacker] !== undefined && scores[S.attacker] < 1e8) {
        if (bestSc < scores[S.attacker] - 0.5) S.attacker = bestId;
      } else S.attacker = bestId;
    }
    // defender: among non-attackers, closest to own goal (hysteresis)
    var others = [];
    for (i = 0; i < mates.length; i++) if (mates[i].id !== S.attacker && !mates[i].is_demoed) others.push(mates[i]);
    if (others.length === 2) {
      var g0 = s * others[0].pos[1], g1 = s * others[1].pos[1];
      var dId = g0 < g1 ? others[0].id : others[1].id;
      if (S.defender === others[0].id || S.defender === others[1].id) {
        var cur = S.defender === others[0].id ? g0 : g1, oth = S.defender === others[0].id ? g1 : g0;
        if (oth < cur - 600) S.defender = dId;
      } else S.defender = dId;
    } else if (others.length === 1) S.defender = others[0].id;
    else S.defender = -1;

    var role = me.id === S.attacker ? "attack" : (me.id === S.defender ? "defend" : "support");
    var label = "";

    // ---------- sequences (dodges / jumps) ----------
    if (S.seq) {
      var q = S.seq[S.seqI++];
      if (S.seqI >= S.seq.length) S.seq = null;
      if (q) {
        c.jump = q.jump; c.pitch = q.pitch || 0; c.yaw = q.yaw || 0; c.throttle = q.throttle; c.boost = !!q.boost;
        if (!me.on_ground && S.seqI > 4 && q.recover) recover(me, c);
        return { controls: c, intent: { role: role, label: "seq" } };
      }
    }

    if (!me.on_ground) {
      recover(me, c);
      return { controls: c, intent: { role: role, label: "recover" } };
    }

    var oppGoalY = GOAL_Y * s, ownGoalY = -GOAL_Y * s;
    var bx = ball.pos[0], by = ball.pos[1];
    var dBall = Math.sqrt((bx - me.pos[0]) * (bx - me.pos[0]) + (by - me.pos[1]) * (by - me.pos[1]));
    var mySpeed = Math.sqrt(me.vel[0] * me.vel[0] + me.vel[1] * me.vel[1]);

    if (kickoff) {
      if (role === "attack") {
        var tyk = -s * 60;
        driveTo(me, 0, tyk, 2300, c, true);
        c.boost = me.boost > 0;
        c.throttle = 1;
        if (dBall < 750 && mySpeed > 1100) {
          var lk = toLocal(me, bx - me.pos[0], by - me.pos[1], 0);
          var ln = Math.sqrt(lk[0] * lk[0] + lk[1] * lk[1]);
          startSeq(dodgeSeq(lk[0] / ln, lk[1] / ln));
        }
        return { controls: c, intent: { role: "kickoff", label: "kickoff" } };
      } else if (role === "defend") {
        driveTo(me, 0, ownGoalY + s * 250, 1400, c, false);
        return { controls: c, intent: { role: role, label: "kickoff-def" } };
      } else {
        var padk = nearestPad(obs, me, me.pos[0] * 0.5, -s * 2500, 3000, true);
        if (padk && me.boost < 90) driveTo(me, padk.pos[0], padk.pos[1], 2300, c, false);
        else driveTo(me, me.pos[0] * 0.5, -s * 2500, 1400, c, false);
        return { controls: c, intent: { role: role, label: "kickoff-sup" } };
      }
    }

    if (role === "attack") {
      var it = findIntercept(me, s, true);
      var k2 = it.i * 6;
      var px = pred[k2], py = pred[k2 + 1], pz = pred[k2 + 2];
      var tInt = it.i * DT;
      var sdx = it.sx, sdy = it.sy;
      var tx, ty;
      var cdx = px - me.pos[0], cdy = py - me.pos[1], cl = Math.sqrt(cdx * cdx + cdy * cdy) + 1e-6;
      var align = (cdx * sdx + cdy * sdy) / cl;
      var cx = px - sdx * 150, cy = py - sdy * 150;
      if (it.mode !== 2) {
        var off = clamp(cl * 0.4, 0, 900) * (1.0 - align);
        off = Math.min(off, cl * 0.5);
        tx = cx - sdx * off; ty = cy - sdy * off;
        label = it.mode === 1 ? "clear" : "shoot";
        if (it.air) label += "-air";
      } else {
        // wrong side: get goal-side of the ball on our side, heading back toward own goal
        var sideX = me.pos[0] >= px ? 1 : -1;
        if (Math.abs(px) > 2800) sideX = -sgn(px);
        tx = px + sideX * 900; ty = py - s * 1100;
        if (s * ty < -4900) { ty = -s * 4900; tx = sideX * 700; }
        label = "around";
      }
      tx = clamp(tx, -3950, 3950); ty = clamp(ty, -5050, 5050);
      var dT = Math.sqrt((tx - me.pos[0]) * (tx - me.pos[0]) + (ty - me.pos[1]) * (ty - me.pos[1]));
      var want = 2300;
      var curZ = ball.pos[2];
      if (it.air || (curZ > 200 && tInt > 0.25)) want = clamp(dT / Math.max(tInt, 0.05) * 1.05, 250, 2300);
      driveTo(me, tx, ty, want, c, true);
      var lb = toLocal(me, bx - me.pos[0], by - me.pos[1], 0);
      var lbn = Math.sqrt(lb[0] * lb[0] + lb[1] * lb[1]) + 1e-6;
      var angB = Math.atan2(lb[1], lb[0]);
      var vfwd = me.vel[0] * me.forward[0] + me.vel[1] * me.forward[1];
      if (it.air) {
        // jump timing
        var lc = toLocal(me, cx - me.pos[0], cy - me.pos[1], 0);
        var angC = Math.atan2(lc[1], lc[0]);
        var dC = Math.sqrt(lc[0] * lc[0] + lc[1] * lc[1]);
        var h = pz - 75;
        var dbl = h > JMAX1;
        var tj = jumpTime(h);
        if (tInt <= tj + 0.04 && Math.abs(angC) < 0.35 && Math.abs(dC - Math.max(vfwd, 0) * tInt) < 160 + 0.1 * dC) {
          startSeq(jumpSeq(6, dbl));
          label = "jump";
        }
      } else if (dBall < 240 + mySpeed * 0.12 && ball.pos[2] < 170 && Math.abs(angB) < 0.5 && mySpeed > 500 && me.has_flip && align > 0.4) {
        startSeq(dodgeSeq(lb[0] / lbn, lb[1] / lbn));
        label = "dodge";
      } else if (dBall > 2500 && mySpeed > 1100 && mySpeed < 1900 && Math.abs(angB) < 0.1 && me.boost < 10 && me.has_flip) {
        startSeq(dodgeSeq(1, 0));
      }
      return { controls: c, intent: { role: role, label: label } };
    }

    var tx2, ty2, spd = 1400, allowB = false;
    if (role === "defend") {
      // shadow between ball and own goal
      var gx = 0, gy = ownGoalY;
      var vx = bx - gx, vy = by - gy, vl = Math.sqrt(vx * vx + vy * vy) + 1e-6;
      var dist = clamp(vl * 0.3, 250, 1800);
      tx2 = gx + vx / vl * dist; ty2 = gy + vy / vl * dist;
      tx2 = clamp(tx2, -1200, 1200);
      var danger = s * by < -1500;
      spd = danger ? 2300 : 1400;
      allowB = danger;
      label = "shadow";
      // get boost if safe
      if (!danger && me.boost < 50) {
        var pd = nearestPad(obs, me, tx2, ty2, 1200, true);
        if (pd) { tx2 = pd.pos[0]; ty2 = pd.pos[1]; label = "pad"; }
      }
    } else {
      // support: midfield behind ball, offset laterally
      var lat = bx > 0 ? -1 : 1;
      tx2 = clamp(bx * 0.5 + lat * 1200, -3000, 3000);
      ty2 = by - s * 2200;
      ty2 = s > 0 ? clamp(ty2, -4000, 3000) : clamp(ty2, -3000, 4000);
      spd = 1800; allowB = false;
      label = "support";
      if (me.boost < 60) {
        var pd2 = nearestPad(obs, me, tx2, ty2, 1500, true);
        if (pd2) { tx2 = pd2.pos[0]; ty2 = pd2.pos[1]; label = "pad"; spd = 2300; }
      }
    }
    // keep away from ball (avoid double commit)
    var rx = me.pos[0] - bx, ry = me.pos[1] - by, rl = Math.sqrt(rx * rx + ry * ry) + 1e-6;
    var ddx = tx2 - me.pos[0], ddy = ty2 - me.pos[1], dl = Math.sqrt(ddx * ddx + ddy * ddy) + 1e-6;
    var w = clamp((1300 - rl) / 400, 0, 3);
    var tdx = ball.pos[0] - tx2, tdy = ball.pos[1] - ty2;
    if (Math.sqrt(tdx * tdx + tdy * tdy) < 900) {
      // target too close to ball; push target away
      var tl = Math.sqrt(tdx * tdx + tdy * tdy) + 1e-6;
      tx2 = bx - tdx / tl * 950; ty2 = by - tdy / tl * 950;
      ddx = tx2 - me.pos[0]; ddy = ty2 - me.pos[1]; dl = Math.sqrt(ddx * ddx + ddy * ddy) + 1e-6;
    }
    if (w > 0) {
      var nx = ddx / dl + rx / rl * w, ny = ddy / dl + ry / rl * w;
      var nl = Math.sqrt(nx * nx + ny * ny) + 1e-6;
      tx2 = me.pos[0] + nx / nl * 600; ty2 = me.pos[1] + ny / nl * 600;
      spd = 2000;
    }
    tx2 = clamp(tx2, -3950, 3950); ty2 = clamp(ty2, -5000, 5000);
    var dd2 = Math.sqrt((tx2 - me.pos[0]) * (tx2 - me.pos[0]) + (ty2 - me.pos[1]) * (ty2 - me.pos[1]));
    if (dd2 < 150 && w === 0) {
      // arrived: face ball slowly
      var lb2 = toLocal(me, bx - me.pos[0], by - me.pos[1], 0);
      var ab = Math.atan2(lb2[1], lb2[0]);
      c.steer = clamp(ab * 2, -1, 1);
      c.throttle = Math.abs(ab) > 0.3 ? 0.3 : 0;
    } else {
      if (dd2 < 800) spd = Math.min(spd, dd2 * 1.5 + 100);
      driveTo(me, tx2, ty2, spd, c, allowB);
    }
    return { controls: c, intent: { role: role, label: label } };
  }

  return {
    bot: {
      reset: function (meta) { S = { attacker: -1, defender: -1, seq: null, seqI: 0, lastTick: -1 }; },
      step: step
    }
  };
})();
