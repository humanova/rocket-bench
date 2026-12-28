// 3v3 squad controller. Deterministic role assignment from shared observation.
var RocketBotModule = (function () {
  var R = 92.75;
  var GRAV = -650;
  var GOAL_Y = 5120;
  var PRED_N = 240; // 4 s at 60 Hz
  var PDT = 1 / 60;
  var px = new Float64Array(PRED_N + 1), py = new Float64Array(PRED_N + 1), pz = new Float64Array(PRED_N + 1);
  var pvx = new Float64Array(PRED_N + 1), pvy = new Float64Array(PRED_N + 1), pvz = new Float64Array(PRED_N + 1);

  var S = null;
  var KOFFY = 4000, KMAXY = -2600, SOFF = 2100;
  var SUPB = 70, SUPD = 1400, KPB = 60, KPD = 1200, CONT = 0.4, ATKP = 0, SWF = 0.10;
  var AIMV = 0;
  var KDD = 700; // kickoff dodge distance
  var KOFF = 0; // kickoff aim x offset

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function sgn(v) { return v < 0 ? -1 : 1; }

  function newState() {
    return { swT: 0, swN: 0, seq: null, seqI: 0, lastRoles: null, kickoff: false, prevTick: -1, airT: 0, lastBallTouchT: 0 };
  }

  function mir(v, s) { return [v[0] * s, v[1] * s, v[2]]; }

  function predictBall(b) {
    var x = b.pos[0], y = b.pos[1], z = b.pos[2];
    var vx = b.vel[0], vy = b.vel[1], vz = b.vel[2];
    var drag = Math.pow(1 - 0.03, PDT);
    px[0] = x; py[0] = y; pz[0] = z; pvx[0] = vx; pvy[0] = vy; pvz[0] = vz;
    var rr = 91.25;
    for (var i = 1; i <= PRED_N; i++) {
      vz += GRAV * PDT;
      vx *= drag; vy *= drag; vz *= drag;
      x += vx * PDT; y += vy * PDT; z += vz * PDT;
      if (z < rr) {
        z = rr;
        if (vz < 0) {
          vz = -vz * 0.6; if (vz < 40) vz = 0;
          vx *= 0.82; vy *= 0.82;
        }
      } else if (z > 2044 - rr) { z = 2044 - rr; if (vz > 0) vz = -vz * 0.6; }
      if (x > 4096 - rr) { x = 4096 - rr; if (vx > 0) vx = -vx * 0.6; }
      else if (x < -4096 + rr) { x = -4096 + rr; if (vx < 0) vx = -vx * 0.6; }
      if (y > 5120 - rr) {
        if (Math.abs(x) > 892 - rr || z > 642 - rr) { y = 5120 - rr; if (vy > 0) vy = -vy * 0.6; }
      } else if (y < -5120 + rr) {
        if (Math.abs(x) > 892 - rr || z > 642 - rr) { y = -5120 + rr; if (vy < 0) vy = -vy * 0.6; }
      }
      // corners (45 deg)
      var ax = x < 0 ? -x : x, ay = y < 0 ? -y : y;
      if (ax + ay > 8064 - rr * 1.414) {
        var over = ax + ay - (8064 - rr * 1.414);
        var nx = (x < 0 ? -1 : 1) * 0.7071, ny = (y < 0 ? -1 : 1) * 0.7071;
        x -= nx * over * 0.7071; y -= ny * over * 0.7071;
        var vn = vx * nx + vy * ny;
        if (vn > 0) { vx -= 1.6 * vn * nx; vy -= 1.6 * vn * ny; }
      }
      px[i] = x; py[i] = y; pz[i] = z; pvx[i] = vx; pvy[i] = vy; pvz[i] = vz;
    }
  }

  // time to cover dist starting at speed v0 (toward target), with/without boost
  function reachTime(dist, v0, boost) {
    if (v0 < 0) v0 = 0;
    var a = boost > 5 ? 1500 : 700;
    var vmax = boost > 5 ? 2250 : 1400;
    if (v0 > vmax) vmax = v0;
    var tacc = (vmax - v0) / a;
    var dacc = (v0 + vmax) * 0.5 * tacc;
    if (dist <= dacc) {
      return (-v0 + Math.sqrt(v0 * v0 + 2 * a * dist)) / a;
    }
    return tacc + (dist - dacc) / vmax;
  }

  function carEta(c, tx, ty) {
    var dx = tx - c.pos[0], dy = ty - c.pos[1];
    var d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
    var fx = c.forward[0], fy = c.forward[1];
    var fl = Math.sqrt(fx * fx + fy * fy) + 1e-6;
    var cosA = (dx * fx + dy * fy) / (d * fl);
    var ang = Math.acos(clamp(cosA, -1, 1));
    var vtow = (c.vel[0] * dx + c.vel[1] * dy) / d;
    var t = reachTime(Math.max(0, d - 120), vtow, c.boost) + ang * 0.32;
    if (!c.on_ground) t += 0.3;
    return t;
  }

  // drive toward target point (mirrored frame)
  function driveTo(me, tx, ty, ctl, wantSpeed, allowBoost) {
    var dx = tx - me.pos[0], dy = ty - me.pos[1];
    var f = me.forward, r = me.right;
    var lx = dx * f[0] + dy * f[1];
    var ly = dx * r[0] + dy * r[1];
    var ang = Math.atan2(ly, lx);
    var dist = Math.sqrt(dx * dx + dy * dy);
    var spd = me.vel[0] * f[0] + me.vel[1] * f[1] + me.vel[2] * f[2];
    var aa = Math.abs(ang);
    ctl.steer = clamp(ang * 3.2, -1, 1);
    if (wantSpeed === undefined) wantSpeed = 2300;
    // reverse-ish: big angle and close -> handbrake turn
    if (aa > 1.7 && dist < 900 && spd < 600) {
      // backwards approach: just turn hard
      ctl.throttle = 1; ctl.handbrake = spd > 300;
    } else {
      ctl.handbrake = aa > 1.35 && spd > 500 && me.on_ground;
      if (spd < wantSpeed - 60) ctl.throttle = 1;
      else if (spd > wantSpeed + 150) ctl.throttle = -1;
      else ctl.throttle = 0.05;
    }
    ctl.boost = !!(allowBoost && aa < 0.3 && spd < wantSpeed - 100 && spd < 2250 && me.on_ground && me.boost > 0);
    return { ang: ang, dist: dist, spd: spd };
  }

  function airRecover(me, ctl) {
    var f = me.forward, r = me.right, u = me.up;
    // keep nose level-ish and wheels down
    var w = me.ang_vel;
    var wr = w[0] * f[0] + w[1] * f[1] + w[2] * f[2];
    var wp = w[0] * r[0] + w[1] * r[1] + w[2] * r[2];
    ctl.roll = clamp(r[2] * 3 + (u[2] < 0 ? 1 : 0) - 0.0 * wr, -1, 1);
    ctl.pitch = clamp(-f[2] * 3 - 0.0 * wp, -1, 1);
    ctl.yaw = 0;
    ctl.throttle = 1;
  }

  function step(obs) {
    if (!S) S = newState();
    var ctl = { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
    var s = obs.my_team === "blue" ? 1 : -1;
    var i, j, c;
    // build mirrored cars
    var cars = [];
    var me = null, mates = [], opps = [];
    for (i = 0; i < obs.cars.length; i++) {
      var oc = obs.cars[i];
      c = {
        id: oc.id, team: oc.team,
        pos: mir(oc.pos, s), vel: mir(oc.vel, s), ang_vel: mir(oc.ang_vel, s),
        forward: mir(oc.forward, s), right: mir(oc.right, s), up: mir(oc.up, s),
        boost: oc.boost, on_ground: oc.on_ground, has_flip: oc.has_flip, is_demoed: oc.is_demoed,
      };
      cars.push(c);
      if (oc.team === obs.my_team) { mates.push(c); if (oc.id === obs.my_car_id) me = c; }
      else opps.push(c);
    }
    var ball = { pos: mir(obs.ball.pos, s), vel: mir(obs.ball.vel, s) };
    if (!me) return { controls: ctl };
    if (obs.is_kickoff_pause) {
      S.seq = null;
      S.kickoff = true;
      return { controls: ctl, intent: { role: "kickoff", label: "wait" } };
    }
    var isKick = Math.abs(ball.pos[0]) < 1 && Math.abs(ball.pos[1]) < 1 &&
      Math.abs(ball.vel[0]) + Math.abs(ball.vel[1]) + Math.abs(ball.vel[2]) < 1;

    predictBall(ball);
    if (!isKick) {
      var nOpp = 0;
      for (i = 0; i < opps.length; i++) { if (!opps[i].is_demoed && dist2(opps[i].pos[0], opps[i].pos[1], ball.pos[0], ball.pos[1]) < 650 * 650) nOpp++; }
      S.swN++; if (nOpp >= 2) S.swT++;
    }
    S.swarm = S.swN > 150 && S.swT > SWF * S.swN;

    // ---- role assignment (identical across teammates) ----
    mates.sort(function (a, b) { return a.id - b.id; });
    var costs = [];
    for (i = 0; i < mates.length; i++) {
      c = mates[i];
      if (c.is_demoed) { costs.push(1e9); continue; }
      var bx = ball.pos[0], by = ball.pos[1];
      // use ball position ~0.5s ahead for cost
      var k = 30;
      bx = px[k]; by = py[k];
      var t = carEta(c, bx, by);
      // penalty for being on wrong side (ahead of ball toward opponent goal)
      var ahead = c.pos[1] - by;
      if (ahead > 0) t += Math.min(ahead, 2500) / 1200;
      if (!isKick && S.lastRoles && S.lastRoles[0] === c.id) t -= 0.25;
      costs.push(t);
    }
    var order = [];
    for (i = 0; i < mates.length; i++) order.push(i);
    order.sort(function (a, b) { var d = costs[a] - costs[b]; if (Math.abs(d) < 1e-6) return mates[a].id - mates[b].id; return d; });
    // among remaining, defender = farthest back (lowest y), support = other
    var attacker = mates[order[0]];
    var rest = [];
    for (i = 1; i < order.length; i++) rest.push(mates[order[i]]);
    var support = null, keeper = null;
    if (rest.length === 2) {
      // keeper: the one closer to own goal
      var g0 = dist2(rest[0].pos[0], rest[0].pos[1], 0, -GOAL_Y);
      var g1 = dist2(rest[1].pos[0], rest[1].pos[1], 0, -GOAL_Y);
      if (S.lastRoles && S.lastRoles[2] === rest[0].id) g0 -= 400 * 400;
      if (S.lastRoles && S.lastRoles[2] === rest[1].id) g1 -= 400 * 400;
      if (g0 < g1 || (g0 === g1 && rest[0].id < rest[1].id)) { keeper = rest[0]; support = rest[1]; }
      else { keeper = rest[1]; support = rest[0]; }
    } else if (rest.length === 1) { keeper = rest[0]; }
    S.lastRoles = [attacker.id, support ? support.id : -1, keeper ? keeper.id : -1];

    var role = me === attacker ? "attack" : (me === support ? "support" : "keeper");

    // ---- sequences (jumps/dodges) ----
    if (S.seq) {
      var sc = S.seq[S.seqI];
      S.seqI++;
      if (S.seqI >= S.seq.length) S.seq = null;
      for (var key in sc) ctl[key] = sc[key];
      if (sc.recover) { airRecover(me, ctl); }
      return { controls: ctl, intent: { role: role, label: "seq" } };
    }

    if (!me.on_ground) {
      airRecover(me, ctl);
      return { controls: ctl, intent: { role: role, label: "air" } };
    }

    if (role === "attack") doAttack(me, ball, ctl, isKick, opps, obs);
    else if (role === "support") doSupport(me, ball, ctl, obs, attacker, keeper);
    else doKeeper(me, ball, ctl, obs, attacker);
    return { controls: ctl, intent: { role: role } };
  }

  function dist2(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }

  function startDodge(dirPitch, dirYaw) {
    S.seq = [
      { jump: true, throttle: 1 },
      { jump: true, throttle: 1 },
      { jump: false, throttle: 1 },
      { jump: true, pitch: dirPitch, yaw: dirYaw, throttle: 1 },
      { jump: false, pitch: dirPitch, yaw: dirYaw, throttle: 1 },
      { jump: false, pitch: dirPitch, yaw: dirYaw, throttle: 1 },
      { jump: false, pitch: dirPitch, yaw: dirYaw, throttle: 1 },
      { jump: false, pitch: 0, throttle: 1 },
    ];
    S.seqI = 0;
  }

  function startJumpHit(holdTicks, dbl) {
    var q = [];
    for (var i = 0; i < holdTicks; i++) q.push({ jump: true, throttle: 1, boost: false });
    if (dbl) {
      q.push({ jump: false, throttle: 1 });
      q.push({ jump: true, throttle: 1 });
      q.push({ jump: false, throttle: 1 });
    } else {
      q.push({ jump: false, throttle: 1 });
    }
    for (var k = 0; k < 8; k++) q.push({ jump: false, throttle: 1 });
    S.seq = q; S.seqI = 0;
  }

  function doAttack(me, ball, ctl, isKick, opps, obs) {
    var mx = me.pos[0], my = me.pos[1];
    if (isKick) {
      var kox = KOFF * (mx > 0 ? 1 : (mx < 0 ? -1 : 0));
      var r = driveTo(me, kox, -60, ctl, 2300, true);
      ctl.boost = me.boost > 0 && Math.abs(r.ang) < 0.5;
      var d = Math.sqrt(dist2(mx, my, 0, 0));
      if (d < KDD && r.spd > 1000) startDodge(-1, 0);
      return;
    }
    // find intercept
    var bestI = PRED_N, found = false;
    var tgtx = 0, tgty = GOAL_Y;
    for (var i = 2; i <= PRED_N; i += 2) {
      var bz = pz[i];
      if (bz > 260) continue;
      var t = i * PDT;
      var eta = carEta(me, px[i], py[i] - 0);
      if (eta <= t) { bestI = i; found = true; break; }
    }
    if (!found) {
      // fallback: earliest time ball is low
      for (i = 2; i <= PRED_N; i += 2) { if (pz[i] < 260) { bestI = i; break; } }
    }
    var bx = px[bestI], by = py[bestI], bz2 = pz[bestI];
    var tAt = bestI * PDT;
    // shot direction
    var gx = clamp(bx * 0.5, -500, 500), gy = GOAL_Y + 200;
    var dxg = gx - bx, dyg = gy - by;
    var dl = Math.sqrt(dxg * dxg + dyg * dyg) + 1e-6;
    var sdx = dxg / dl, sdy = dyg / dl;
    // defensive blend: if ball deep in own half, hit away from own goal
    if (by < -2500) {
      var ox = bx - 0, oy = by - (-GOAL_Y - 400);
      var ol = Math.sqrt(ox * ox + oy * oy) + 1e-6;
      var w = clamp((-2500 - by) / 2000, 0, 1);
      sdx = sdx * (1 - w) + (ox / ol) * w; sdy = sdy * (1 - w) + (oy / ol) * w;
      var sl = Math.sqrt(sdx * sdx + sdy * sdy) + 1e-6; sdx /= sl; sdy /= sl;
    }
    if (AIMV > 0) {
      var ax2 = sdx * AIMV - pvx[bestI], ay2 = sdy * AIMV - pvy[bestI];
      var al2 = Math.sqrt(ax2 * ax2 + ay2 * ay2) + 1e-6;
      sdx = ax2 / al2; sdy = ay2 / al2;
    }
    var cbx = bx - mx, cby = by - my;
    var cbd = Math.sqrt(cbx * cbx + cby * cby) + 1e-6;
    var align = (cbx * sdx + cby * sdy) / cbd; // 1 = car directly behind ball wrt shot
    var off = clamp(cbd * 0.45, 0, 900) * clamp((1 - align), 0, 1.3) + 110;
    var tx = bx - sdx * off, ty = by - sdy * off;
    // if car is ahead of ball (wrong side) and ball in our half: retreat past ball side
    if (my > by + 200 && by < 1000) {
      var side = mx > bx ? 1 : -1;
      if (Math.abs(mx - bx) < 400) {
        tx = bx + side * 900; ty = by - 900;
      }
    }
    tx = clamp(tx, -3950, 3950); ty = clamp(ty, -5050, 5050);
    // speed control: arrive in time
    var dd = Math.sqrt(dist2(mx, my, tx, ty));
    var want = 2300;
    if (found && tAt > 0.3) {
      var oppEta = 99;
      for (var oi = 0; oi < opps.length; oi++) { if (opps[oi].is_demoed) continue; var oe = carEta(opps[oi], bx, by); if (oe < oppEta) oppEta = oe; }
      if (oppEta > tAt + CONT || S.swarm) {
        want = clamp(dd / Math.max(tAt, 0.05) * 1.15, 700, 2300);
        if (ATKP > 0 && tAt > 1.0 && me.boost < ATKP && oppEta > tAt + 0.8) {
          var pp = pickPad(me, obs, obs.my_team === "blue" ? 1 : -1, tx, ty, 350);
          if (pp) { tx = pp[0]; ty = pp[1]; }
        }
      }
    }
    var r2 = driveTo(me, tx, ty, ctl, want, true);
    // jump hits
    var bd3 = Math.sqrt(dist2(mx, my, ball.pos[0], ball.pos[1]));
    var bzn = ball.pos[2];
    var relSpd = r2.spd;
    // aerial/jump touch: ball moderately high and close in front
    for (var k = 2; k <= 45; k += 1) {
      var hx = px[k] - mx, hy = py[k] - my, hz = pz[k];
      var hd = Math.sqrt(hx * hx + hy * hy);
      var tt = k * PDT;
      // assume we keep speed
      var reachD = Math.max(r2.spd, 300) * tt + 120;
      if (hz > 200 && hz < 470 && hd < reachD && hd > reachD - 260 && Math.abs(r2.ang) < 0.35 && Math.abs(Math.atan2(hx * me.right[0] + hy * me.right[1], hx * me.forward[0] + hy * me.forward[1])) < 0.3) {
        // time to reach height hz-? with single held jump approx
        var needH = hz - 60;
        var jt = needH < 150 ? 0.2 : (needH < 230 ? 0.33 : 0.5);
        if (Math.abs(tt - jt) < 0.05 && me.pos[1] < py[k] + 50) {
          startJumpHit(6, needH > 230);
          return;
        }
      }
    }
    if (bd3 < 170 + Math.max(r2.spd, 0) * 0.13 && bzn < 170 && Math.abs(r2.ang) < 0.25 && r2.spd > 700 && me.pos[1] < ball.pos[1] + 30) {
      var lat = (ball.pos[0] - mx) * me.right[0] + (ball.pos[1] - my) * me.right[1];
      startDodge(-1, clamp(lat / 120, -0.6, 0.6));
    }
  }

  function pickPad(me, obs, s, gx, gy, maxDetour) {
    var best = null, bc = 1e18;
    for (var i = 0; i < obs.pads.length; i++) {
      var p = obs.pads[i];
      if (!p.is_active) continue;
      var x = p.pos[0] * s, y = p.pos[1] * s;
      var d1 = Math.sqrt(dist2(me.pos[0], me.pos[1], x, y));
      var d2 = Math.sqrt(dist2(x, y, gx, gy));
      var d0 = Math.sqrt(dist2(me.pos[0], me.pos[1], gx, gy));
      var detour = d1 + d2 - d0;
      var val = p.is_big ? 100 : 12;
      var cst = detour - val * 6;
      if (detour < maxDetour * (p.is_big ? 1.6 : 0.5) && cst < bc) { bc = cst; best = [x, y]; }
    }
    return best;
  }

  function avoidBall(me, ball, tx, ty, rad) {
    // keep target outside rad of ball (ground)
    var bx = ball.pos[0], by = ball.pos[1];
    var dx = tx - bx, dy = ty - by;
    var d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
    if (d < rad) { tx = bx + dx / d * rad; ty = by + dy / d * rad; }
    return [tx, ty];
  }

  function doSupport(me, ball, ctl, obs, attacker, keeper) {
    var s = obs.my_team === "blue" ? 1 : -1;
    var bx = px[20], by = py[20];
    var sideX = bx > 0 ? -1 : 1;
    var tx = clamp(bx * 0.4 + sideX * 900, -3200, 3200);
    var ty = clamp(by - SOFF, -4300, 2500);
    if (ball.pos[1] > 2500) ty = clamp(by - 1800, -4300, 3000);
    var t2 = avoidBall(me, ball, tx, ty, 1300);
    tx = t2[0]; ty = t2[1];
    var d = Math.sqrt(dist2(me.pos[0], me.pos[1], tx, ty));
    if (me.boost < SUPB) {
      var p = pickPad(me, obs, s, tx, ty, SUPD);
      if (p) { var pd = avoidBall(me, ball, p[0], p[1], 1100); tx = pd[0]; ty = pd[1]; }
    }
    var want = clamp(d * 1.4, 400, 2300);
    var r = driveTo(me, tx, ty, ctl, want, d > 2500 && me.boost > 40);
    keepAway(me, ball, ctl, r);
  }

  function keepAway(me, ball, ctl, r) {
    // if too close to ball, steer away
    var dx = me.pos[0] - ball.pos[0], dy = me.pos[1] - ball.pos[1];
    var d = Math.sqrt(dx * dx + dy * dy);
    if (d < 950) {
      var ax = me.pos[0] + dx / d * 800, ay = me.pos[1] + dy / d * 800;
      if (dy > 0) { ay = me.pos[1] - 600; }
      driveTo(me, ax, ay, ctl, 2300, false);
    }
  }

  function doKeeper(me, ball, ctl, obs, attacker) {
    var s = obs.my_team === "blue" ? 1 : -1;
    var bx = ball.pos[0], by = ball.pos[1];
    var tx = clamp(bx * 0.35, -650, 650);
    var ty = -GOAL_Y + 450;
    if (by > 0) { ty = clamp(by - KOFFY, -4700, KMAXY); tx = clamp(bx * 0.5, -1500, 1500); }
    var t2 = avoidBall(me, ball, tx, ty, 1200);
    tx = t2[0]; ty = t2[1];
    var d = Math.sqrt(dist2(me.pos[0], me.pos[1], tx, ty));
    if (me.boost < KPB && by > -1500) {
      var p = pickPad(me, obs, s, tx, ty, KPD);
      if (p) { tx = p[0]; ty = p[1]; }
    }
    var want = clamp(d * 1.3, 0, 2300);
    if (d < 150) {
      // face the ball
      var r0 = driveTo(me, bx, by, ctl, 0, false);
      ctl.throttle = Math.abs(r0.ang) > 0.5 ? 0.3 : 0; ctl.handbrake = false; ctl.boost = false;
      return;
    }
    var r = driveTo(me, tx, ty, ctl, want, d > 2000 && me.boost > 30);
    keepAway(me, ball, ctl, r);
  }

  return {
    bot: {
      reset: function (meta) { S = newState(); },
      step: function (obs) {
        try {
          var out = step(obs);
          var c = out.controls;
          var keys = ["throttle", "steer", "pitch", "yaw", "roll"];
          for (var i = 0; i < 5; i++) {
            var v = +c[keys[i]];
            if (!(v === v)) v = 0;
            c[keys[i]] = v > 1 ? 1 : (v < -1 ? -1 : v);
          }
          c.jump = !!c.jump; c.boost = !!c.boost; c.handbrake = !!c.handbrake;
          for (var k in c) { if (keys.indexOf(k) < 0 && k !== "jump" && k !== "boost" && k !== "handbrake") delete c[k]; }
          return out;
        } catch (e) {
          return { controls: { throttle: 1, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false } };
        }
      },
    },
  };
})();
