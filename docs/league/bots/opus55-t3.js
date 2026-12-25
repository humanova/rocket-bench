// Sky volley bot
var G = 650, BA = 1058.33, DT = 1 / 30, KDRAG = 0.030459, BR = 91.25;
var P = {
  hK: 0.5, alTh: 0.3,
  setTilt: 0.35, pushLow: 700, pushHigh: 350,
  look: 0.4, shotY: -1200, pushK: 0.6, latOK: 120, kp: 5, kd: 3.5, cosOK: 0.8, appW: 1.5,
  R: 160,          // car centre to ball centre at contact
  amax: 950,
  speeds: [1100, 700, 350],
  turnK: 0.18,
  minRel: 250,
  setY: -700, setZ: 1250, setTau: 1.0,
  zscale: 1.6,     // vertical exaggeration of hit direction
  boostTh: 0.5,
  netZ: 820,
  apexZ: 1780,
  Jmax: 2400,
  waitY: -1500, waitZ: 950,
};

function v3(x, y, z) { return [x, y, z]; }
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function len(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); }
function norm(a) { var l = len(a); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; }
function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }

// ball state after t seconds of free flight (linear drag + gravity)
function ballAt(p, v, t) {
  var e = Math.exp(-KDRAG * t);
  var f = (1 - e) / KDRAG;
  var gk = -G / KDRAG;
  // v(t) = (v0 - gk) e + gk  (z only gets gk)
  return [
    [p[0] + v[0] * f, p[1] + v[1] * f, p[2] + gk * t + (v[2] - gk) * f],
    [v[0] * e, v[1] * e, (v[2] - gk) * e + gk]
  ];
}

// orientation controller: point nose along D. returns {pitch,yaw,roll}
function rateCmd(err, w, alpha) {
  var ae = Math.abs(err);
  var wd = Math.min(6 * ae, Math.sqrt(1.5 * alpha * ae));
  if (err < 0) wd = -wd;
  return clamp((wd - w) / (alpha * DT), -1, 1);
}
function aim(car, D) {
  var f = car.forward, r = car.right, u = car.up, w = car.ang_vel;
  D = norm(D);
  var c = cross(f, D), s = len(c), a = dot(f, D);
  var ang = Math.atan2(s, a);
  var e;
  if (s < 1e-6) e = (a > 0) ? [0, 0, 0] : mul(r, -Math.PI); // pitch around
  else e = mul(c, ang / s);
  var pe = -dot(e, r), ye = dot(e, u);
  var pr = -dot(w, r), yr = dot(w, u), rr = -dot(w, f);
  // roll so that target lies above nose (pure pitch turn)
  var re = 0;
  if (ang > 0.25) {
    var Dp = sub(D, mul(f, a)); // component perpendicular to forward
    // angle from up to Dp about forward axis; roll rate convention: positive = right side down
    var x = dot(Dp, u), y = dot(Dp, r);
    re = Math.atan2(y, x); // need to bring up toward Dp: rotate right side down if Dp is to the right
    if (re > Math.PI / 2 && ang < 1.2) re = 0;
  }
  return {
    pitch: rateCmd(pe, pr, 12.46),
    yaw: rateCmd(ye, yr, 9.11),
    roll: re === 0 ? clamp(-rr * 0.3, -1, 1) : rateCmd(re, rr, 38.3)
  };
}

function inCourtCar(p, m) {
  return p[2] > 150 + m && p[2] < 1900 - m && p[1] < 300 - m && p[1] > -3200 + m && Math.abs(p[0]) < 2200 - m;
}

var DBG = null;
var mem = { boostLeft: 0, lastT: 0 };

// choose desired ball outgoing velocity from hit point B with incoming v
function chooseShot(B, vin, rival) {
  var rx = rival ? rival.pos[0] : 0;
  var ry = rival ? rival.pos[1] : 1600;
  var best = null, bestScore = 1e9;
  var LX = [-1700, -900, 0, 900, 1700];
  var LY = [900, 1500, 2200, 2800];
  for (var i = 0; i < LX.length; i++) {
    for (var j = 0; j < LY.length; j++) {
      var L = [LX[i], LY[j], 150];
      for (var tau = 0.6; tau <= 2.6; tau += 0.2) {
        var vo = [(L[0] - B[0]) / tau, (L[1] - B[1]) / tau, (L[2] - B[2] + 325 * tau * tau) / tau];
        if (vo[1] < 300) continue;
        var t0 = -B[1] / vo[1];
        var zn = B[2] + vo[2] * t0 - 325 * t0 * t0;
        if (zn < P.netZ) continue;
        if (vo[2] > 0 && B[2] + vo[2] * vo[2] / 1300 > P.apexZ) continue;
        var J = len(sub(vo, vin));
        if (J > P.Jmax) continue;
        // rival distance to landing path: favour far from rival, short flight
        var dx = L[0] - rx, dy = L[1] - ry;
        var dr = Math.sqrt(dx * dx + dy * dy);
        var score = tau * 1.0 - dr / 1500 + J / 3000;
        if (score < bestScore) { bestScore = score; best = vo; }
      }
    }
  }
  return best;
}

function step(obs) {
  var me = null, op = null;
  for (var i = 0; i < obs.cars.length; i++) {
    if (obs.cars[i].id === obs.my_car_id) me = obs.cars[i]; else op = obs.cars[i];
  }
  var ctl = { throttle: 1, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false };
  if (!me) return { controls: ctl };
  var bp = obs.ball.pos, bv = obs.ball.vel;
  var cp = me.pos, cv = me.vel;
  var A, label = "";
  var clock = obs.volley ? obs.volley.clock : 7;
  // time until ball reaches our reachable zone
  var mine = bp[1] < 0 || (bv[1] < 0 && bp[1] < 1500);
  if (mine) {
    // look-ahead: when will the ball be at a good height, near?
    var tau = P.look;
    var dist = len(sub(bp, cp));
    tau = clamp(dist / 1500, 0.15, 1.2);
    var bs = ballAt(bp, bv, tau);
    var B = bs[0], Bv = bs[1];
    if (B[1] > 250) { B = [B[0], 250, B[2]]; }
    if (B[2] < 300) { B = [B[0], B[1], 300]; }
    // hit direction
    var n, push;
    var vo = null;
    var shotOK = bp[1] > P.shotY && clock > 0 && B[2] > 500;
    if (shotOK) vo = chooseShot(B, Bv, op);
    if (vo) { n = norm(sub(vo, Bv)); n = norm([n[0], n[1], n[2] * P.zscale]); push = clamp(len(sub(vo, Bv)) * P.pushK, 300, 2000); label = "shot"; }
    else {
      var ty = clamp((P.setY - B[1]) / 2500, -0.15, P.setTilt);
      var tx = clamp(-B[0] / 6000, -0.15, 0.15);
      n = norm([tx, ty, 1]);
      push = B[2] < 900 ? P.pushLow : P.pushHigh;
      label = "set";
    }
    if (clock < 1.2) { // emergency: just get it over
      label += "!";
    }
    var nApp = norm(sub(B, cp));
    if (nApp[1] < -0.2) nApp = norm([nApp[0], -0.2, nApp[2]]);
    var cosn = dot(n, nApp);
    if (cosn < P.cosOK) n = norm(add(n, mul(nApp, P.appW)));
    var Cd = sub(B, mul(n, P.R));
    var rel = sub(cp, B);
    var along = dot(rel, n);
    var lat = sub(rel, mul(n, along));
    var Vt = Bv;
    if (along < -P.R * 0.5 && len(lat) < P.latOK) Vt = add(Bv, mul(n, push));
    var e = sub(Cd, cp), ev = sub(Vt, cv);
    A = [(e[0] * P.kp + ev[0] * P.kd) * P.hK, (e[1] * P.kp + ev[1] * P.kd) * P.hK, e[2] * P.kp + ev[2] * P.kd + G];
  } else {
    var target = [clamp(bp[0] * 0.4, -1500, 1500), P.waitY, P.waitZ];
    var e = sub(target, cp);
    A = [e[0] * 1.2 - cv[0] * 1.6, e[1] * 1.2 - cv[1] * 1.6, e[2] * 1.2 - cv[2] * 1.6 + G];
    label = "wait";
  }
  // --- safety: predicted position
  var Tp = 0.5;
  var pp = [cp[0] + cv[0] * Tp, cp[1] + cv[1] * Tp, cp[2] + cv[2] * Tp - 325 * Tp * Tp];
  var saf = [0, 0, 0], unsafe = false;
  if (pp[2] < 280) { saf[2] += (280 - pp[2]) * 8; unsafe = true; }
  if (pp[2] > 1780) { saf[2] -= (pp[2] - 1780) * 8; unsafe = true; }
  if (pp[1] > 200) { saf[1] -= (pp[1] - 200) * 8; unsafe = true; }
  if (pp[1] < -3000) { saf[1] += (-3000 - pp[1]) * 8; unsafe = true; }
  if (pp[0] > 2000) { saf[0] -= (pp[0] - 2000) * 8; unsafe = true; }
  if (pp[0] < -2000) { saf[0] += (-2000 - pp[0]) * 8; unsafe = true; }
  if (unsafe) { A = add(mul(A, 0.3), saf); A[2] += G * 0.7; label += " safe"; }

  DBG = [A.map(Math.round)];
  var aim_ = aim(me, A);
  ctl.pitch = aim_.pitch; ctl.yaw = aim_.yaw; ctl.roll = aim_.roll;
  var am2 = len(A);
  var al = dot(me.forward, norm(A));
  var want = al > P.alTh ? clamp(am2 * al / BA, 0, 1.2) : 0;
  mem.acc = (mem.acc || 0) + want;
  if (mem.acc > 2) mem.acc = 2;
  var forced = mem.burn > 0;
  ctl.boost = forced || mem.acc >= 0.5;
  if (ctl.boost) { if (!mem.prevB) mem.burn = 3; mem.acc -= 1; }
  if (mem.burn > 0) mem.burn--;
  mem.prevB = ctl.boost;
  ctl.throttle = al > 0 ? 1 : 0;
  return { controls: ctl, intent: { role: "attack", label: label } };
}

var RocketBotModule = {
  bot: {
    reset: function (meta) { mem = { acc: 0, burn: 0, prevB: false }; },
    step: step
  }
};
