// Decentralized 3v3 squad controller. Each instance computes identical role
// assignments from the shared observation (deterministic, id tie-break).
var S = { flip: 0, flipDir: 0, jumpT: 0, aer: 0, aerT: 0, lastTick: -1 };

function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function len(a) { return Math.sqrt(dot(a, a)); }
function len2(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1]); }
function dist2(a, b) { var dx = a[0] - b[0], dy = a[1] - b[1]; return Math.sqrt(dx * dx + dy * dy); }
function norm2(a) { var l = len2(a) || 1; return [a[0] / l, a[1] / l, 0]; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

var GOAL_Y = 5120;
var OPP_GOAL = [0, 5200, 0];
var OWN_GOAL = [0, -5200, 0];

// Simple ball prediction (gravity + floor/wall bounces)
function predictBall(ball, steps, dt) {
  var p = ball.pos.slice(), v = ball.vel.slice();
  var out = [];
  for (var i = 0; i < steps; i++) {
    v[2] -= 650 * dt;
    var drag = 1 - 0.03 * dt;
    v[0] *= drag; v[1] *= drag; v[2] *= drag;
    p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
    if (p[2] < 93) { p[2] = 93; if (v[2] < 0) { v[2] = -v[2] * 0.6; if (v[2] < 30) v[2] = 0; v[0] *= 0.95; v[1] *= 0.95; } }
    if (p[2] > 1950) { p[2] = 1950; if (v[2] > 0) v[2] = -v[2] * 0.6; }
    if (Math.abs(p[0]) > 4000) { p[0] = 4000 * Math.sign(p[0]); v[0] = -v[0] * 0.6; }
    if (Math.abs(p[1]) > 5030 && Math.abs(p[0]) > 900) { p[1] = 5030 * Math.sign(p[1]); v[1] = -v[1] * 0.6; }
    out.push([p[0], p[1], p[2]]);
  }
  return out;
}

function carEta(car, target) {
  var d = sub(target, car.pos);
  var dd = len2(d);
  var fwd = car.forward;
  var ang = Math.acos(clamp((d[0] * fwd[0] + d[1] * fwd[1]) / (dd || 1), -1, 1));
  var sp = len2(car.vel);
  var vmax = car.boost > 10 ? 2000 : 1400;
  var avg = Math.max(900, (sp + vmax) / 2);
  return dd / avg + ang * 0.35;
}

function teamSign(team) { return team === "blue" ? 1 : -1; }

// Role score: lower = better candidate for 1st man.
function challengeScore(car, ball, sgn) {
  if (car.is_demoed) return 1e9;
  var eta = carEta(car, ball.pos);
  // penalty if car is upfield of the ball (wrong side)
  var ahead = (car.pos[1] - ball.pos[1]) * sgn;
  if (ahead > 0) eta += ahead / 1200;
  return eta;
}

function assignRoles(obs, sgn) {
  var mates = obs.cars.filter(function (c) { return c.team === obs.my_team; });
  mates.sort(function (a, b) { return a.id - b.id; });
  var ball = obs.ball;
  var scored = mates.map(function (c) { return { c: c, s: challengeScore(c, ball, sgn) }; });
  scored.sort(function (a, b) { return (a.s - b.s) || (a.c.id - b.c.id); });
  var roles = {};
  if (scored.length === 0) return roles;
  roles[scored[0].c.id] = 1;
  var rest = scored.slice(1);
  // most-defensive remaining car becomes 3rd (keeper)
  rest.sort(function (a, b) { return (a.c.pos[1] * sgn - b.c.pos[1] * sgn) || (a.c.id - b.c.id); });
  if (rest.length === 1) { roles[rest[0].c.id] = 3; }
  else if (rest.length >= 2) { roles[rest[0].c.id] = 3; roles[rest[1].c.id] = 2; for (var i = 2; i < rest.length; i++) roles[rest[i].c.id] = 2; }
  return roles;
}

function steerTo(car, target, ctl, opts) {
  opts = opts || {};
  var d = sub(target, car.pos);
  var lf = d[0] * car.forward[0] + d[1] * car.forward[1];
  var lr = d[0] * car.right[0] + d[1] * car.right[1];
  var ang = Math.atan2(lr, lf);
  var dd = len2(d);
  var sp = len2(car.vel);
  var fsp = dot(car.vel, car.forward);
  ctl.steer = clamp(ang * 3.0, -1, 1);
  ctl.throttle = 1;
  var desired = opts.speed !== undefined ? opts.speed : 2300;
  if (fsp > desired + 100) ctl.throttle = desired < 100 ? -1 : 0;
  if (fsp > desired + 400) ctl.throttle = -1;
  if (Math.abs(ang) > 1.7 && sp > 500 && car.on_ground && dd < 2500) ctl.handbrake = true;
  if (opts.boost && Math.abs(ang) < 0.25 && car.on_ground && fsp < Math.min(desired, 2250) - 150 && car.boost > (opts.minBoost || 0)) ctl.boost = true;
  return ang;
}

function blank() {
  return { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
}

function nearestPad(obs, car, sgn, maxY, wantBig) {
  var best = null, bd = 1e9;
  for (var i = 0; i < obs.pads.length; i++) {
    var p = obs.pads[i];
    if (!p.is_active) continue;
    if (wantBig && !p.is_big) continue;
    if (p.pos[1] * sgn > maxY) continue;
    var d = dist2(p.pos, car.pos);
    if (!p.is_big) d += 300;
    if (d < bd) { bd = d; best = p; }
  }
  return best ? { pad: best, d: bd } : null;
}

// Air recovery: keep wheels down
function airControl(car, ctl) {
  ctl.pitch = clamp(-car.forward[2] * 2 + 0, -1, 1);
  ctl.roll = clamp(car.right[2] * 2, -1, 1);
  ctl.throttle = 1;
}

function doFlip(ctl, car) {
  // S.flip state machine: counts ticks
  S.flip++;
  if (S.flip <= 2) { ctl.jump = true; ctl.pitch = 0; }
  else if (S.flip === 3) { ctl.jump = false; }
  else if (S.flip <= 5) { ctl.jump = true; ctl.pitch = -1; ctl.yaw = S.flipDir; }
  else if (S.flip <= 18) { ctl.jump = false; ctl.pitch = -1; ctl.yaw = S.flipDir; ctl.throttle = 1; }
  else { S.flip = 0; }
  ctl.boost = false;
  return ctl;
}

function step(obs) {
  var me = null;
  for (var i = 0; i < obs.cars.length; i++) if (obs.cars[i].id === obs.my_car_id) me = obs.cars[i];
  var ctl = blank();
  if (!me) return { controls: ctl, intent: { role: "idle", label: "no car" } };
  var sgn = teamSign(obs.my_team);
  // convert to team-relative helpers
  var oppGoal = [0, 5200 * sgn, 0];
  var ownGoal = [0, -5200 * sgn, 0];
  var ball = obs.ball;
  var roles = assignRoles(obs, sgn);
  var role = roles[me.id] || 2;
  var label = "";

  // ongoing flip
  if (S.flip > 0) { doFlip(ctl, me); return { controls: ctl, intent: { role: role === 1 ? "attack" : role === 2 ? "rotate" : "shadow", label: "flip" } }; }
  if (S.aer > 0) {
    S.aer++;
    var predA = predictBall(ball, 60, 1 / 30);
    var kk = clamp(Math.round((S.aerT - S.aer / 30) * 30), 0, 59);
    var tgA = predA[kk];
    var dA = sub(tgA, me.pos);
    var lfA = dot(dA, me.forward), lrA = dot(dA, me.right), luA = dot(dA, me.up);
    ctl.jump = S.aer <= 6;
    ctl.pitch = clamp(Math.atan2(luA, lfA) * 3, -1, 1);
    ctl.yaw = clamp(Math.atan2(lrA, lfA) * 3, -1, 1);
    ctl.roll = clamp(me.right[2] * 2, -1, 1);
    ctl.boost = lfA / (len(dA) || 1) > 0.7;
    ctl.throttle = 1;
    if (S.aer > 8 && me.on_ground) S.aer = 0;
    if (S.aer / 30 > S.aerT + 0.4) S.aer = 0;
    return { controls: ctl, intent: { role: "attack", label: "1st · aerial" } };
  }
  if (S.jumpT > 0) {
    S.jumpT++;
    ctl.jump = S.jumpT <= 7;
    ctl.throttle = 1;
    airControl(me, ctl);
    if (S.jumpT > 30 || (me.on_ground && S.jumpT > 8)) S.jumpT = 0;
    return { controls: ctl, intent: { role: "attack", label: "jump hit" } };
  }

  if (!me.on_ground) {
    airControl(me, ctl);
    return { controls: ctl, intent: { role: role === 1 ? "attack" : role === 2 ? "rotate" : "shadow", label: "air recover" } };
  }

  // opportunistic jump-touch on a high ball passing close (any role)
  if (!(Math.abs(ball.pos[0]) < 5 && Math.abs(ball.pos[1]) < 5)) {
    var predO = predictBall(ball, 14, 1 / 30);
    for (var qo = 3; qo < 14; qo++) {
      var po = predO[qo];
      var carP = add(me.pos, mul(me.vel, (qo + 1) / 30));
      if (po[2] > 190 && po[2] < 380 && dist2(po, carP) < 140 && (role === 1 || dist2(me.pos, ball.pos) < 700)) {
        S.jumpT = 1; ctl.jump = true; ctl.throttle = 1;
        return { controls: ctl, intent: { role: role === 1 ? "attack" : role === 2 ? "rotate" : "shadow", label: "jump touch" } };
      }
    }
  }
  var ballY = ball.pos[1] * sgn; // team-relative y of ball
  var myY = me.pos[1] * sgn;

  // Kickoff
  var isKick = Math.abs(ball.pos[0]) < 5 && Math.abs(ball.pos[1]) < 5 && len(ball.vel) < 5;
  if (isKick) {
    if (role === 1) {
      var dball = dist2(me.pos, ball.pos);
      var tgt = [ball.pos[0], ball.pos[1] - sgn * 60, 0];
      steerTo(me, tgt, ctl, { boost: true });
      ctl.boost = true;
      if (dball < 650 && len2(me.vel) > 1000) { S.flip = 1; S.flipDir = 0; doFlip(ctl, me); }
      return { controls: ctl, intent: { role: "attack", label: "1st · kickoff" } };
    } else if (role === 2) {
      var np = nearestPad(obs, me, sgn, -500, true);
      var t2 = np && np.d < 2500 ? np.pad.pos : [me.pos[0], -2500 * sgn, 0];
      steerTo(me, t2, ctl, { boost: false });
      return { controls: ctl, intent: { role: "rotate", label: "2nd · kickoff boost" } };
    } else {
      steerTo(me, [0, -4900 * sgn, 0], ctl, { speed: 1400 });
      return { controls: ctl, intent: { role: "shadow", label: "3rd · kickoff goal" } };
    }
  }

  if (role === 1) {
    // find intercept
    var pred = predictBall(ball, 120, 1 / 30);
    var P = pred[pred.length - 1], tI = 4;
    for (var k = 0; k < pred.length; k++) {
      var t = (k + 1) / 30;
      if (pred[k][2] > 300) continue;
      if (carEta(me, pred[k]) <= t) { P = pred[k]; tI = t; break; }
    }
    var pY = P[1] * sgn;
    // shot direction: offensive -> opp goal; defensive -> away from own goal
    var aim;
    if (pY > -1500) {
      aim = norm2(sub([clamp(P[0], -600, 600) * 0, oppGoal[1], 0], P));
    } else {
      aim = norm2(sub(P, [0, ownGoal[1] - 800 * sgn, 0]));
    }
    var carToBall = sub(P, me.pos);
    var dB = len2(carToBall);
    var cdir = norm2(carToBall);
    var align = cdir[0] * aim[0] + cdir[1] * aim[1];
    var offset = clamp(dB * 0.3, 90, 600) * (align < 0.3 ? 1.4 : 1.0);
    var target = [P[0] - aim[0] * offset, P[1] - aim[1] * offset, 0];
    if (dB < 450 && align > 0.2) target = [P[0] - aim[0] * 60, P[1] - aim[1] * 60, 0];
    // keep target in field
    target[0] = clamp(target[0], -3900, 3900);
    target[1] = clamp(target[1], -5000, 5000);
    // wrong side: car upfield of ball and ball not near own goal -> go around
    var desiredSpeed = 2300;
    if (false) desiredSpeed = Math.max(900, dB / tI + 300);
    var ang = steerTo(me, target, ctl, { boost: true, speed: desiredSpeed, minBoost: 0 });
    // save boost: don't boost when far ahead & ball slow
    if ((me.boost < 35 && dB > 1500) || (me.boost < 15)) ctl.boost = false;
    var realD = dist2(me.pos, ball.pos);
    var bz = ball.pos[2];
    // jump hit for balls in the air near us (time jump so car rises to meet ball)
    var spdNow = Math.max(400, dot(me.vel, norm2(sub(ball.pos, me.pos))));
    var tArr = Math.max(0, realD - 120) / spdNow;
    var predJ = predictBall(ball, 12, 1 / 30);
    var kj = clamp(Math.round(tArr * 30) - 1, 0, 11);
    var zj = predJ[kj][2];
    var bAng = Math.atan2(dot(sub(ball.pos, me.pos), me.right), dot(sub(ball.pos, me.pos), me.forward));
    if (tArr < 0.45 && tArr > 0.1 && zj > 140 && zj < 420 && Math.abs(bAng) < 0.5) {
      S.jumpT = 1; ctl.jump = true;
      return { controls: ctl, intent: { role: "attack", label: "1st · jump hit" } };
    }
    // aerial trigger
    if (me.boost > 20 && me.on_ground) {
      var fspA = dot(me.vel, me.forward);
      for (var q = 8; q < 60; q++) {
        var tq = (q + 1) / 30, pq = pred[q];
        if (pq[2] < 200 || pq[2] > 950) continue;
        var hz = dist2(pq, me.pos);
        var need = hz / tq;
        var dq = sub(pq, me.pos);
        var aq = Math.atan2(dot(dq, me.right), dot(dq, me.forward));
        if (Math.abs(aq) < 0.4 && need < fspA + 700 && need > fspA * 0.3 && tq > pq[2] / 650 && pq[1] * sgn > -4000) {
          S.aer = 1; S.aerT = tq; ctl.jump = true;
          return { controls: ctl, intent: { role: "attack", label: "1st · aerial start" } };
        }
        break;
      }
    }
    // flip into ball when close & aligned
    if (realD < 140 + spdNow * 0.12 && bz < 160 && Math.abs(bAng) < 0.3 && len2(me.vel) > 700 && align > 0.5) {
      S.flip = 1; S.flipDir = clamp(ang * 2, -1, 1) * 0.0; doFlip(ctl, me);
      return { controls: ctl, intent: { role: "attack", label: "1st · flip shot" } };
    }
    label = "1st · Strike @ " + tI.toFixed(1) + "s";
    return { controls: ctl, intent: { role: "attack", label: label } };
  }

  if (role === 2) {
    // support: stay ~2000 behind ball, offset toward middle
    var sy = clamp(ballY - 2200, -4300, 2800);
    var sx = clamp(ball.pos[0] * 0.4, -2500, 2500);
    var st = [sx, sy * sgn, 0];
    var dToBall = dist2(me.pos, ball.pos);
    if (me.boost < 85) {
      var np2 = nearestPad(obs, me, sgn, ballY - 300, false);
      if (np2 && dist2(np2.pad.pos, st) < 2200 + (np2.pad.is_big ? 800 : 0)) st = np2.pad.pos;
    }
    var spd = 2300;
    var dd2 = dist2(me.pos, st);
    if (dd2 < 600) spd = dd2;
    if (dToBall < 1300) { // back off from ball to avoid double commit
      var away = norm2(sub(me.pos, ball.pos));
      st = [me.pos[0] + away[0] * 600, me.pos[1] - sgn * 700, 0];
    }
    steerTo(me, st, ctl, { boost: me.boost > 50 && dd2 > 3000, speed: spd });
    return { controls: ctl, intent: { role: "rotate", label: "2nd · Support" } };
  }

  // role 3: keeper
  var ky = -4950;
  var kx = clamp(ball.pos[0] * 0.35, -700, 700);
  if (ballY > 0) { ky = -3800; kx = clamp(ball.pos[0] * 0.3, -1200, 1200); }
  var kt = [kx, ky * sgn, 0];
  var dBallK = dist2(me.pos, ball.pos);
  // Emergency save: ball near goal and heading in
  var predK = predictBall(ball, 60, 1 / 30);
  var threat = false, tp = null;
  for (var j = 0; j < predK.length; j++) {
    if (predK[j][1] * sgn < -5000 && Math.abs(predK[j][0]) < 950) { threat = true; tp = predK[j]; break; }
  }
  if (me.boost < 70 && ballY > 0) {
    var np3 = nearestPad(obs, me, sgn, -2000, false);
    if (np3 && np3.d < 1500) kt = np3.pad.pos;
  }
  if (threat) {
    // go to ball-ish point between ball and goal
    var bp = ball.pos;
    var tgtK = [bp[0], bp[1] - sgn * 80, 0];
    var a3 = steerTo(me, tgtK, ctl, { boost: true });
    var bz3 = bp[2];
    if (dBallK < 300 + bz3 * 0.3 && bz3 > 150 && bz3 < 450) { S.jumpT = 1; ctl.jump = true; }
    return { controls: ctl, intent: { role: "shadow", label: "3rd · Save" } };
  }
  var dk = dist2(me.pos, kt);
  var ks = dk < 800 ? dk * 1.2 : 2300;
  var a = steerTo(me, kt, ctl, { boost: dk > 2500 && me.boost > 40, speed: ks });
  if (dk < 150) {
    // face the ball while waiting
    ctl.throttle = 0;
    var bd = sub(ball.pos, me.pos);
    var lr = bd[0] * me.right[0] + bd[1] * me.right[1];
    ctl.steer = 0;
  }
  return { controls: ctl, intent: { role: "shadow", label: "3rd · Backpost guard" } };
}

var RocketBotModule = {
  bot: {
    reset: function (meta) { S = { flip: 0, flipDir: 0, jumpT: 0, aer: 0, aerT: 0, lastTick: -1 }; },
    step: function (obs) {
      try { return step(obs); }
      catch (e) { return { controls: blank(), intent: { role: "idle", label: "err" } }; }
    }
  }
};
