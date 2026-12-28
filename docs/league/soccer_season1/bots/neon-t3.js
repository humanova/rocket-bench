// 3v3 Vehicular Soccer Controller (v10)
// Self-contained QuickJS-safe bot for RocketSim 3v3 league & qualifier.

var RocketBotModule = (function () {
  "use strict";

  // Arena & physics constants
  var FIELD_X = 4096.0;
  var FIELD_Y = 5120.0;
  var CEIL_Z = 2044.0;
  var GOAL_HALF_W = 892.755;
  var GOAL_H = 642.775;
  var BALL_R = 91.25;
  var BALL_GROUND_Z = 93.15;
  var GRAV = -650.0;
  var BALL_DRAG = 0.03;
  var BALL_REST = 0.60;
  var BALL_FRIC = 0.35;
  var BOOST_AIR = 1058.3334;
  var BOOST_RATE = 33.333332;
  var DT = 1.0 / 30.0;
  var SUB_DT = 1.0 / 60.0;
  var SUB_DRAG = Math.pow(1.0 - BALL_DRAG, SUB_DT);
  var SQRT2 = 1.41421356237;
  var INV_SQRT2 = 0.70710678118;
  var CORNER_LIM = 8064.0 - BALL_R * SQRT2;

  // Preallocated ball prediction buffers (96 ticks = 3.2s)
  var PRED_N = 96;
  var bpX = new Float64Array(PRED_N + 1);
  var bpY = new Float64Array(PRED_N + 1);
  var bpZ = new Float64Array(PRED_N + 1);
  var bvX = new Float64Array(PRED_N + 1);
  var bvY = new Float64Array(PRED_N + 1);
  var bvZ = new Float64Array(PRED_N + 1);

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function safeNum(v) {
    return (v === v && v > -1e9 && v < 1e9) ? v : 0.0;
  }

  // Spin-aware rigid-body 3D ball trajectory predictor in canonical frame
  function predictBall(bx, by, bz, vx, vy, vz, wx, wy, wz) {
    var x = bx, y = by, z = bz;
    var bvx = vx, bvy = vy, bvz = vz;
    var bwx = wx, bwy = wy, bwz = wz;

    bpX[0] = x; bpY[0] = y; bpZ[0] = z;
    bvX[0] = bvx; bvY[0] = bvy; bvZ[0] = bvz;

    var ourGoalTick = -1;
    var oppGoalTick = -1;
    var threatTick = -1;

    var isRest = (z <= BALL_GROUND_Z + 1.0) && (bvx * bvx + bvy * bvy + bvz * bvz < 1.0);
    if (isRest) {
      for (var k0 = 1; k0 <= PRED_N; k0++) {
        bpX[k0] = x; bpY[k0] = y; bpZ[k0] = z;
        bvX[k0] = 0; bvY[k0] = 0; bvZ[k0] = 0;
      }
      return { ourGoalTick: -1, oppGoalTick: -1, threatTick: -1 };
    }

    var R = BALL_R;
    var e = BALL_REST;
    var mu = BALL_FRIC;
    var wallX = FIELD_X - R;
    var wallY = FIELD_Y - R;
    var ceilLim = CEIL_Z - R;
    var goalWCheck = GOAL_HALF_W - R * 0.45;
    var goalHCheck = GOAL_H - R * 0.45;

    for (var k = 1; k <= PRED_N; k++) {
      for (var s = 0; s < 2; s++) {
        bvz += GRAV * SUB_DT;
        bvx *= SUB_DRAG;
        bvy *= SUB_DRAG;
        bvz *= SUB_DRAG;
        var sp2 = bvx * bvx + bvy * bvy + bvz * bvz;
        if (sp2 > 36000000.0) {
          var sc = 6000.0 / Math.sqrt(sp2);
          bvx *= sc; bvy *= sc; bvz *= sc;
        }
        var w2 = bwx * bwx + bwy * bwy + bwz * bwz;
        if (w2 > 36.0) {
          var wsc = 6.0 / Math.sqrt(w2);
          bwx *= wsc; bwy *= wsc; bwz *= wsc;
        }
        x += bvx * SUB_DT;
        y += bvy * SUB_DT;
        z += bvz * SUB_DT;

        // Ground collision
        if (z < BALL_GROUND_Z) {
          z = BALL_GROUND_Z;
          if (bvz < 0.0) {
            var jn = -(bvz > -30.0 ? 1.0 : (1.0 + e)) * bvz;
            bvz += jn;
            var vtx = bvx - R * bwy;
            var vty = bvy + R * bwx;
            var vt = Math.sqrt(vtx * vtx + vty * vty);
            if (vt > 1e-4) {
              var jt = 0.2857142857 * vt;
              var jc = mu * jn;
              if (jc < jt) jt = jc;
              var invVt = jt / vt;
              var tx = vtx * invVt;
              var ty = vty * invVt;
              bvx -= tx;
              bvy -= ty;
              var wk = 2.5 / R;
              bwx += wk * (-ty);
              bwy += wk * tx;
            }
          }
        }
        // Ceiling
        if (z > ceilLim) {
          z = ceilLim;
          if (bvz > 0.0) {
            var jnc = (1.0 + e) * bvz;
            bvz -= jnc;
            var vtxc = bvx + R * bwy;
            var vtyc = bvy - R * bwx;
            var vtc = Math.sqrt(vtxc * vtxc + vtyc * vtyc);
            if (vtc > 1e-4) {
              var jtc = 0.2857142857 * vtc;
              var jcc = mu * jnc;
              if (jcc < jtc) jtc = jcc;
              var invVtc = jtc / vtc;
              bvx -= vtxc * invVtc;
              bvy -= vtyc * invVtc;
            }
          }
        }
        // Side walls
        if (x > wallX || x < -wallX) {
          var nx = x > 0.0 ? -1.0 : 1.0;
          x = x > 0.0 ? wallX : -wallX;
          var vn = bvx * nx;
          if (vn < 0.0) {
            var jnx = -(1.0 + e) * vn;
            bvx += jnx * nx;
            var vtyx = bvy - R * (bwz * nx);
            var vtzx = bvz + R * (bwy * nx);
            var vtxm = Math.sqrt(vtyx * vtyx + vtzx * vtzx);
            if (vtxm > 1e-4) {
              var jtx = 0.2857142857 * vtxm;
              var jcx = mu * jnx;
              if (jcx < jtx) jtx = jcx;
              var inv = jtx / vtxm;
              var dyi = vtyx * inv;
              var dzi = vtzx * inv;
              bvy -= dyi;
              bvz -= dzi;
              var wkx = 2.5 / R;
              bwy += wkx * (-nx * dzi);
              bwz += wkx * (nx * dyi);
            }
          }
        }
        // Back walls
        var inGoalMouth = (x > -goalWCheck && x < goalWCheck && z < goalHCheck);
        if (!inGoalMouth) {
          if (y > wallY || y < -wallY) {
            var ny = y > 0.0 ? -1.0 : 1.0;
            y = y > 0.0 ? wallY : -wallY;
            var vny = bvy * ny;
            if (vny < 0.0) {
              var jny = -(1.0 + e) * vny;
              bvy += jny * ny;
              var vtxy = bvx + R * (bwz * ny);
              var vtzy = bvz - R * (bwx * ny);
              var vtym = Math.sqrt(vtxy * vtxy + vtzy * vtzy);
              if (vtym > 1e-4) {
                var jty = 0.2857142857 * vtym;
                var jcy = mu * jny;
                if (jcy < jty) jty = jcy;
                var invy = jty / vtym;
                var dxi = vtxy * invy;
                var dziy = vtzy * invy;
                bvx -= dxi;
                bvz -= dziy;
                var wky = 2.5 / R;
                bwx += wky * (ny * dziy);
                bwz += wky * (-ny * dxi);
              }
            }
          }
        }
        // 45-degree corners
        var ax = x < 0.0 ? -x : x;
        var ay = y < 0.0 ? -y : y;
        if (ax + ay > CORNER_LIM) {
          var sx = x >= 0.0 ? 1.0 : -1.0;
          var sy = y >= 0.0 ? 1.0 : -1.0;
          var cnx = -sx * INV_SQRT2;
          var cny = -sy * INV_SQRT2;
          var pen = (ax + ay - CORNER_LIM) * INV_SQRT2;
          x += cnx * pen;
          y += cny * pen;
          var cvn = bvx * cnx + bvy * cny;
          if (cvn < 0.0) {
            var cjn = -(1.0 + e) * cvn;
            bvx += cjn * cnx;
            bvy += cjn * cny;
            var ctx = -cny, cty = cnx;
            var cvt = bvx * ctx + bvy * cty;
            bvx -= 0.14 * cvt * ctx;
            bvy -= 0.14 * cvt * cty;
            bvz *= 0.90;
          }
        }
      }

      bpX[k] = x; bpY[k] = y; bpZ[k] = z;
      bvX[k] = bvx; bvY[k] = bvy; bvZ[k] = bvz;

      if (ourGoalTick < 0 && y < -FIELD_Y + 140.0 && x > -GOAL_HALF_W - 170.0 && x < GOAL_HALF_W + 170.0 && z < GOAL_H + 120.0 && bvy < -60.0) {
        ourGoalTick = k;
      }
      if (threatTick < 0 && y < -4450.0 && x > -1350.0 && x < 1350.0 && z < 800.0 && bvy < -160.0) {
        threatTick = k;
      }
      if (oppGoalTick < 0 && y > FIELD_Y - 20.0 && x > -GOAL_HALF_W + 65.0 && x < GOAL_HALF_W - 65.0 && z < GOAL_H - 55.0) {
        oppGoalTick = k;
      }
    }

    if (ourGoalTick >= 0 && (threatTick < 0 || ourGoalTick < threatTick)) {
      threatTick = ourGoalTick;
    }

    return {
      ourGoalTick: ourGoalTick,
      oppGoalTick: oppGoalTick,
      threatTick: threatTick
    };
  }

  // Transform raw obs into canonical frame (our team attacks +Y, defends -Y)
  function buildState(obs) {
    var S = obs.my_team === "blue" ? 1.0 : -1.0;
    var b = obs.ball;
    var ball = {
      x: S * b.pos[0], y: S * b.pos[1], z: b.pos[2],
      vx: S * b.vel[0], vy: S * b.vel[1], vz: b.vel[2],
      wx: S * b.ang_vel[0], wy: S * b.ang_vel[1], wz: b.ang_vel[2]
    };

    var mates = [];
    var opps = [];
    var me = null;
    var cars = obs.cars;
    for (var i = 0; i < cars.length; i++) {
      var c = cars[i];
      var obj = {
        id: c.id,
        isMine: c.team === obs.my_team,
        isMe: c.id === obs.my_car_id,
        x: S * c.pos[0], y: S * c.pos[1], z: c.pos[2],
        vx: S * c.vel[0], vy: S * c.vel[1], vz: c.vel[2],
        wx: S * c.ang_vel[0], wy: S * c.ang_vel[1], wz: c.ang_vel[2],
        fx: S * c.forward[0], fy: S * c.forward[1], fz: c.forward[2],
        rx: S * c.right[0], ry: S * c.right[1], rz: c.right[2],
        ux: S * c.up[0], uy: S * c.up[1], uz: c.up[2],
        boost: c.boost,
        onGround: c.on_ground,
        hasFlip: c.has_flip,
        isSupersonic: c.is_supersonic,
        isDemoed: c.is_demoed,
        demoTimer: c.demo_timer
      };
      obj.speed2D = Math.sqrt(obj.vx * obj.vx + obj.vy * obj.vy);
      obj.speed3D = Math.sqrt(obj.vx * obj.vx + obj.vy * obj.vy + obj.vz * obj.vz);
      if (obj.isMine) mates.push(obj);
      else opps.push(obj);
      if (obj.isMe) me = obj;
    }

    mates.sort(function (a, b2) { return a.id - b2.id; });
    opps.sort(function (a, b2) { return a.id - b2.id; });

    var pads = [];
    var rawPads = obs.pads || [];
    for (var p = 0; p < rawPads.length; p++) {
      var rp = rawPads[p];
      pads.push({
        id: rp.id,
        x: S * rp.pos[0], y: S * rp.pos[1], z: rp.pos[2],
        isBig: rp.is_big,
        isActive: rp.is_active,
        cooldown: rp.cooldown
      });
    }

    return {
      tick: obs.tick,
      timeRem: obs.time_remaining,
      isOT: obs.is_overtime,
      isKickoffPause: obs.is_kickoff_pause,
      myScore: S > 0 ? obs.score_blue : obs.score_orange,
      oppScore: S > 0 ? obs.score_orange : obs.score_blue,
      ball: ball,
      me: me,
      mates: mates,
      opps: opps,
      pads: pads
    };
  }

  // Estimate ground travel time from car to (tx, ty)
  function estimateGroundTime(car, tx, ty, useBoost) {
    var dx = tx - car.x;
    var dy = ty - car.y;
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 1.0) return 0.0;

    var invD = 1.0 / dist;
    var dirX = dx * invD;
    var dirY = dy * invD;

    var fLen = Math.sqrt(car.fx * car.fx + car.fy * car.fy);
    var cfx = fLen > 0.01 ? car.fx / fLen : 0.0;
    var cfy = fLen > 0.01 ? car.fy / fLen : 1.0;
    var dotF = clamp(cfx * dirX + cfy * dirY, -1.0, 1.0);
    var angle = Math.acos(dotF);

    var turnTime = angle / 2.2;
    if (angle > 1.35) turnTime += 0.14;

    var vToward = car.vx * dirX + car.vy * dirY;
    if (vToward < 0.0) vToward = 0.0;
    var vEff = vToward * Math.max(0.25, dotF);

    var boostSec = useBoost ? (car.boost / BOOST_RATE) : 0.0;
    var maxSpd = boostSec > 0.12 ? Math.min(2260.0, 1410.0 + boostSec * 650.0) : 1410.0;
    var accel = boostSec > 0.12 ? 1750.0 : 980.0;

    var tAccel = (maxSpd - vEff) / accel;
    if (tAccel < 0.0) tAccel = 0.0;
    var dAccel = vEff * tAccel + 0.5 * accel * tAccel * tAccel;
    var moveTime;
    if (dist <= dAccel) {
      var disc = vEff * vEff + 2.0 * accel * dist;
      moveTime = (-vEff + Math.sqrt(disc)) / accel;
    } else {
      moveTime = tAccel + (dist - dAccel) / maxSpd;
    }

    var airPen = 0.0;
    if (!car.onGround) {
      airPen = car.z > 60.0 ? (0.22 + Math.min(0.65, car.z / 700.0)) : 0.10;
    }
    return turnTime + moveTime + airPen;
  }

  // Earliest intercept ETA for ANY car
  function findCarIntercept(car) {
    if (car.isDemoed) return { t: 99.0, k: 90, isAerial: false };

    for (var k = 2; k <= 86; k += 2) {
      var bz = bpZ[k];
      var zLim = Math.abs(bpX[k]) > 3750.0 ? 325.0 : 275.0;
      var t = k * DT;
      if (bz <= zLim) {
        var eta = estimateGroundTime(car, bpX[k], bpY[k], true);
        if (eta <= t + 0.05) {
          return { t: t, k: k, isAerial: false };
        }
      } else if (bz <= 1250.0 && k >= 10 && k <= 52 && car.boost >= 30.0) {
        var dvz = car.onGround ? 775.0 : 0.0;
        var pzFree = car.z + (car.vz + dvz) * t + 0.5 * GRAV * t * t;
        var ex = bpX[k] - (car.x + car.vx * t);
        var ey = bpY[k] - (car.y + car.vy * t);
        var ez = bz - pzFree;
        var reqA = 2.0 * Math.sqrt(ex * ex + ey * ey + ez * ez) / (t * t);
        var needB = reqA < 130.0 ? 0.0 : ((reqA * t / BOOST_AIR) * BOOST_RATE + 15.0);
        if (reqA < 765.0 && car.boost >= needB) {
          var dx = bpX[k] - car.x, dy = bpY[k] - car.y;
          var d2 = Math.sqrt(dx * dx + dy * dy);
          if (d2 < 2300.0 && (d2 < 100.0 || (car.fx * dx + car.fy * dy) / d2 > 0.78)) {
            return { t: t, k: k, isAerial: true };
          }
        }
      }
    }
    return { t: estimateGroundTime(car, bpX[45], bpY[45], true), k: 45, isAerial: false };
  }

  // Deterministic tactical score for teammate 1st-man selection
  function findCarBallScore(car, mates, predInfo) {
    if (car.isDemoed) return { score: 999.0, interceptTick: 90, isAerial: false, rawT: 99.0 };

    var inter = findCarIntercept(car);
    var bestT = inter.t;
    var bestK = inter.k;
    var score = bestT;
    var by = bpY[bestK];

    var mateGoalSide = false;
    for (var mi = 0; mi < mates.length; mi++) {
      var m = mates[mi];
      if (m.id !== car.id && !m.isDemoed && m.y < by - 100.0) {
        mateGoalSide = true;
        break;
      }
    }

    // 1. STRONG wrong-side rotation penalty
    var ahead = car.y - by;
    if (ahead > 70.0) {
      var pen = (mateGoalSide ? 1.15 : 0.45) + Math.min(1.10, (ahead - 70.0) / 750.0);
      score += pen;
    }

    // 2. Shot on our goal -> assign best goal-side saver!
    if (predInfo.ourGoalTick > 0 && predInfo.ourGoalTick < 96) {
      var tk = Math.min(predInfo.ourGoalTick, 92);
      var saveEta = estimateGroundTime(car, bpX[tk], Math.max(-5000.0, bpY[tk]), true);
      if (car.y < bpY[Math.max(1, tk - 4)] + 220.0) {
        score = saveEta - 0.65;
      } else {
        score += 1.60;
      }
    } else if (predInfo.threatTick > 0 && predInfo.threatTick < 68) {
      var tk2 = Math.min(predInfo.threatTick, 64);
      var saveEta2 = estimateGroundTime(car, bpX[tk2], Math.max(-4950.0, bpY[tk2]), true);
      if (car.y < bpY[tk2] + 180.0) {
        score = saveEta2 - 0.35;
      } else {
        score += 1.10;
      }
    }

    // 3. Continuity bonus if already close & goal-side
    var curDist = Math.sqrt((bpX[0] - car.x) * (bpX[0] - car.x) + (bpY[0] - car.y) * (bpY[0] - car.y));
    if (curDist < 600.0 && ahead < 60.0) {
      score -= 0.22;
    }

    // 4. Continuity bonus if actively aerialing toward high ball
    if (!car.onGround && car.z > 130.0 && bpZ[0] > 240.0) {
      var bk = Math.min(bestK, 30);
      var bdx = bpX[bk] - car.x, bdy = bpY[bk] - car.y, bdz = bpZ[bk] - car.z;
      var bdist = Math.sqrt(bdx * bdx + bdy * bdy + bdz * bdz);
      if (bdist > 1.0 && bdist < 1800.0) {
        var vAlign = (car.vx * bdx + car.vy * bdy + car.vz * bdz) / (bdist * Math.max(200.0, car.speed3D));
        if (vAlign > 0.55) {
          score -= 0.45;
        }
      }
    }

    // 5. Mild boost-aware handoff when far from ball
    if (curDist > 1050.0 && car.boost < 18.0) {
      score += 0.28;
    }

    return { score: score, interceptTick: bestK, isAerial: inter.isAerial, rawT: bestT };
  }

  // Unified deterministic role assignment (100% pure function of obs!)
  function assignRoles(st, predInfo) {
    var mates = st.mates;
    var n = mates.length;
    var roles = {};

    var b = st.ball;
    var ballAtCenter = (b.x * b.x + b.y * b.y < 1600.0) && (b.vx * b.vx + b.vy * b.vy < 400.0) && (b.z < 130.0);
    var isKickoff = st.isKickoffPause || ballAtCenter;

    if (n === 1) {
      var s0 = findCarBallScore(mates[0], mates, predInfo);
      roles[mates[0].id] = isKickoff ? "ko_first" : "first";
      return { roles: roles, firstCar: mates[0], thirdCar: null, firstInfo: s0, isKickoff: isKickoff };
    }

    if (isKickoff) {
      var koList = [];
      for (var i = 0; i < n; i++) {
        var m = mates[i];
        var d = Math.sqrt(m.x * m.x + m.y * m.y);
        koList.push({ car: m, d: Math.round(d / 15.0) * 15.0 });
      }
      koList.sort(function (a, b2) {
        if (a.d !== b2.d) return a.d - b2.d;
        if (Math.abs(a.car.x - b2.car.x) > 50.0) return b2.car.x - a.car.x;
        return a.car.id - b2.car.id;
      });

      roles[koList[0].car.id] = "ko_first";
      if (n === 2) {
        roles[koList[1].car.id] = "ko_guard";
        return { roles: roles, firstCar: koList[0].car, thirdCar: koList[1].car, firstInfo: { rawT: 2.0 }, isKickoff: true };
      } else {
        var c1 = koList[1].car;
        var c2 = koList[2].car;
        var guardCar, otherCar;
        if (c2.y < c1.y - 100.0) { guardCar = c2; otherCar = c1; }
        else if (c1.y < c2.y - 100.0) { guardCar = c1; otherCar = c2; }
        else { guardCar = c2; otherCar = c1; }

        roles[guardCar.id] = "ko_guard";
        if (Math.abs(otherCar.x) > 1000.0) {
          roles[otherCar.id] = "ko_boost";
        } else {
          roles[otherCar.id] = "ko_cheat";
        }
        return { roles: roles, firstCar: koList[0].car, thirdCar: guardCar, firstInfo: { rawT: 2.0 }, isKickoff: true };
      }
    }

    var scored = [];
    for (var j = 0; j < n; j++) {
      var info = findCarBallScore(mates[j], mates, predInfo);
      scored.push({ car: mates[j], score: info.score, info: info });
    }
    scored.sort(function (a, b2) {
      if (Math.abs(a.score - b2.score) > 0.02) return a.score - b2.score;
      return a.car.id - b2.car.id;
    });

    roles[scored[0].car.id] = "first";
    var thirdCar = null;
    if (n === 2) {
      roles[scored[1].car.id] = "third";
      thirdCar = scored[1].car;
    } else {
      var r1 = scored[1].car;
      var r2 = scored[2].car;
      var dg1 = r1.isDemoed ? 99999.0 : (r1.y + Math.abs(r1.x) * 0.28 - r1.boost * 4.0);
      var dg2 = r2.isDemoed ? 99999.0 : (r2.y + Math.abs(r2.x) * 0.28 - r2.boost * 4.0);
      if (dg1 <= dg2) {
        roles[r1.id] = "third";
        roles[r2.id] = "second";
        thirdCar = r1;
      } else {
        roles[r2.id] = "third";
        roles[r1.id] = "second";
        thirdCar = r2;
      }
    }

    return {
      roles: roles,
      firstCar: scored[0].car,
      thirdCar: thirdCar,
      firstInfo: scored[0].info,
      isKickoff: false
    };
  }

  // Exact earliest opponent ETA to the actual intercept point (ix, iy) AND current ball!
  function getMinOppEtaAt(opps, ix, iy) {
    var best = 99.0;
    for (var i = 0; i < opps.length; i++) {
      var o = opps[i];
      if (o.isDemoed) continue;
      var e0 = estimateGroundTime(o, bpX[0], bpY[0], true);
      var e1 = estimateGroundTime(o, ix, iy, true);
      var e = e0 < e1 ? e0 : e1;
      if (e < best) best = e;
    }
    return best;
  }

  // Time-optimal 3-axis air orientation controller (sign-verified)
  function orientAir(car, tFx, tFy, tFz, tUx, tUy, tUz) {
    var fLen = Math.sqrt(tFx * tFx + tFy * tFy + tFz * tFz);
    if (fLen < 1e-5) { tFx = 0; tFy = 1; tFz = 0; }
    else { tFx /= fLen; tFy /= fLen; tFz /= fLen; }

    var wF = car.wx * car.fx + car.wy * car.fy + car.wz * car.fz;
    var wR = car.wx * car.rx + car.wy * car.ry + car.wz * car.rz;
    var wU = car.wx * car.ux + car.wy * car.uy + car.wz * car.uz;

    var lf = tFx * car.fx + tFy * car.fy + tFz * car.fz;
    var lr = tFx * car.rx + tFy * car.ry + tFz * car.rz;
    var lu = tFx * car.ux + tFy * car.uy + tFz * car.uz;

    var pitchErr = Math.atan2(lu, lf);
    var yawErr = Math.atan2(lr, lf);

    if (tUx === undefined) { tUx = 0; tUy = 0; tUz = 1; }
    var uDotF = tUx * car.fx + tUy * car.fy + tUz * car.fz;
    var pUx = tUx - uDotF * car.fx;
    var pUy = tUy - uDotF * car.fy;
    var pUz = tUz - uDotF * car.fz;
    var pULen = Math.sqrt(pUx * pUx + pUy * pUy + pUz * pUz);
    var rollErr = 0.0;
    if (pULen > 0.15) {
      var uR = (pUx * car.rx + pUy * car.ry + pUz * car.rz) / pULen;
      var uU = (pUx * car.ux + pUy * car.uy + pUz * car.uz) / pULen;
      rollErr = Math.atan2(uR, uU);
    }

    var stopP = pitchErr + (wR * Math.abs(wR)) / 22.0 + 0.08 * wR;
    var stopY = yawErr - (wU * Math.abs(wU)) / 16.5 - 0.09 * wU;
    var stopR = rollErr + (wF * Math.abs(wF)) / 65.0 + 0.04 * wF;

    var rollGain = lf > -0.2 ? 5.5 : 1.5;

    return {
      pitch: clamp(stopP * 5.0, -1.0, 1.0),
      yaw: clamp(stopY * 5.0, -1.0, 1.0),
      roll: clamp(stopR * rollGain, -1.0, 1.0),
      dotF: lf
    };
  }

  // Ground navigation with bulletproof goalpost exit, anti-wall-climb, & boost-smart cap
  function driveTo(car, tx, ty, desiredSpeed, allowBoost, boostMinReserve, boostMaxAng) {
    var ctrl = {
      throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0,
      jump: false, boost: false, handbrake: false
    };

    if (!car.onGround) {
      var aimX = tx - car.x;
      var aimY = ty - car.y;
      if (car.speed2D > 350.0) { aimX = car.vx; aimY = car.vy; }
      var ori = orientAir(car, aimX, aimY, 0.0, 0.0, 0.0, 1.0);
      ctrl.pitch = ori.pitch;
      ctrl.yaw = ori.yaw;
      ctrl.roll = ori.roll;
      ctrl.throttle = 1.0;
      return ctrl;
    }

    // Instant jump-off wall recovery if car climbed onto a wall unintentionally
    if (car.z > 130.0 && car.uz < 0.65) {
      if (car.z > 200.0 && car.hasFlip) {
        ctrl.jump = true;
        ctrl.throttle = 0.0;
        return ctrl;
      }
      var dWx = tx - car.x, dWy = ty - car.y, dWz = 17.0 - car.z;
      var lfw = dWx * car.fx + dWy * car.fy + dWz * car.fz;
      var lrw = dWx * car.rx + dWy * car.ry + dWz * car.rz;
      ctrl.steer = clamp(Math.atan2(lrw, lfw) * 2.5, -1.0, 1.0);
      ctrl.throttle = 1.0;
      return ctrl;
    }

    // Goalpost exit & stuck-on-post escape
    var inOurGoal = car.y < -FIELD_Y + 40.0;
    var inOppGoal = car.y > FIELD_Y - 40.0;
    if ((inOurGoal || inOppGoal) && Math.abs(car.x) > 660.0 && car.speed2D < 200.0) {
      var centerY = inOurGoal ? -FIELD_Y + 480.0 : FIELD_Y - 480.0;
      var dcx = -car.x, dcy = centerY - car.y;
      var cf = dcx * car.fx + dcy * car.fy;
      var cr = dcx * car.rx + dcy * car.ry;
      if (cf < 0.0) {
        ctrl.throttle = -1.0;
        ctrl.steer = cr > 0.0 ? -1.0 : 1.0;
        return ctrl;
      }
    }

    if (inOurGoal && ty > -FIELD_Y + 80.0) {
      if (Math.abs(car.x) > 520.0 || Math.abs(tx) > 600.0) {
        tx = clamp(tx, -350.0, 350.0);
        ty = -FIELD_Y + 450.0;
      }
    } else if (inOppGoal && ty < FIELD_Y - 80.0) {
      if (Math.abs(car.x) > 520.0 || Math.abs(tx) > 600.0) {
        tx = clamp(tx, -350.0, 350.0);
        ty = FIELD_Y - 450.0;
      }
    } else if (!inOurGoal && ty < -FIELD_Y + 80.0 && Math.abs(car.x) > 700.0) {
      tx = clamp(car.x * 0.4, -420.0, 420.0);
      ty = -FIELD_Y + 340.0;
    }

    tx = clamp(tx, -FIELD_X + 140.0, FIELD_X - 140.0);
    if (Math.abs(tx) > GOAL_HALF_W - 180.0) {
      ty = clamp(ty, -FIELD_Y + 180.0, FIELD_Y - 180.0);
    } else {
      ty = clamp(ty, -FIELD_Y - 100.0, FIELD_Y + 100.0);
    }

    var dx = tx - car.x;
    var dy = ty - car.y;
    var dist = Math.sqrt(dx * dx + dy * dy);
    var localF = dx * car.fx + dy * car.fy;
    var localR = dx * car.rx + dy * car.ry;
    var angle = Math.atan2(localR, localF);
    var absAng = Math.abs(angle);
    var fwdSpd = car.vx * car.fx + car.vy * car.fy;

    if (dist < 460.0 && absAng > 2.35 && fwdSpd < 320.0 && desiredSpeed < 950.0) {
      ctrl.throttle = -1.0;
      ctrl.steer = angle > 0.0 ? -1.0 : 1.0;
      return ctrl;
    }

    ctrl.steer = clamp(angle * 3.2, -1.0, 1.0);

    if (absAng > 1.02 && fwdSpd > 300.0) {
      ctrl.handbrake = true;
      ctrl.steer = angle > 0.0 ? 1.0 : -1.0;
    } else if (absAng > 0.78 && fwdSpd > 1150.0) {
      ctrl.handbrake = true;
    }

    var speedDiff = desiredSpeed - fwdSpd;
    if (absAng > 1.35 && fwdSpd > 850.0) {
      ctrl.throttle = 0.2;
    } else if (speedDiff > 70.0) {
      ctrl.throttle = 1.0;
    } else if (speedDiff > -140.0) {
      ctrl.throttle = clamp(0.15 + speedDiff / 200.0, 0.0, 1.0);
    } else {
      ctrl.throttle = clamp(speedDiff / 360.0, -1.0, 0.0);
    }

    var reserve = boostMinReserve !== undefined ? boostMinReserve : 0.0;
    var maxAng = boostMaxAng !== undefined ? boostMaxAng : 0.28;
    if (allowBoost && !car.isSupersonic && car.boost > reserve && absAng < maxAng &&
        fwdSpd < Math.min(2180.0, desiredSpeed - 70.0) && !ctrl.handbrake) {
      ctrl.boost = true;
      ctrl.throttle = 1.0;
    }

    return ctrl;
  }

  // Pick a boost pad along our route within maxDetour
  function findConvenientPad(car, pads, tx, ty, wantBig, maxDetour, maxY, minBallDist, ball, maxAbsX) {
    var baseDist = Math.sqrt((tx - car.x) * (tx - car.x) + (ty - car.y) * (ty - car.y));
    var best = null;
    var bestScore = 1e9;

    for (var i = 0; i < pads.length; i++) {
      var p = pads[i];
      if (!p.isActive && p.cooldown > 1.2) continue;
      if (wantBig && !p.isBig) continue;
      if (maxY !== undefined && p.y > maxY) continue;
      if (maxAbsX !== undefined && Math.abs(p.x) > maxAbsX) continue;

      var bd = Math.sqrt((p.x - ball.x) * (p.x - ball.x) + (p.y - ball.y) * (p.y - ball.y));
      if (bd < minBallDist) continue;

      var d1 = Math.sqrt((p.x - car.x) * (p.x - car.x) + (p.y - car.y) * (p.y - car.y));
      if (d1 < 130.0) continue;
      var d2 = Math.sqrt((tx - p.x) * (tx - p.x) + (ty - p.y) * (ty - p.y));
      var detour = (d1 + d2) - baseDist;
      if (detour > maxDetour) continue;

      var sc = detour + d1 * 0.20 - (p.isBig ? 440.0 : 0.0);
      if (sc < bestScore) {
        bestScore = sc;
        best = p;
      }
    }
    return best;
  }

  // Dedicated big-pad refuel finder
  function findRefuelBigPad(car, pads, maxDist, maxY, minBallDist, ball) {
    var best = null;
    var bestD = maxDist;
    for (var i = 0; i < pads.length; i++) {
      var p = pads[i];
      if (!p.isBig) continue;
      if (!p.isActive && p.cooldown > 1.4) continue;
      if (p.y > maxY) continue;
      var bd = Math.sqrt((p.x - ball.x) * (p.x - ball.x) + (p.y - ball.y) * (p.y - ball.y));
      if (bd < minBallDist) continue;
      var d = Math.sqrt((p.x - car.x) * (p.x - car.x) + (p.y - car.y) * (p.y - car.y));
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  // Choose optimal target x in opponent goal away from moving defenders (safe inside posts!)
  function chooseGoalTargetX(bx, by, opps) {
    var cands = [-560.0, -280.0, 0.0, 280.0, 560.0];
    var bestX = 0.0;
    var bestScore = -1e9;
    var dy = FIELD_Y - by;
    if (dy < 200.0) dy = 200.0;

    for (var i = 0; i < 5; i++) {
      var gx = cands[i];
      var dx = gx - bx;
      var len = Math.sqrt(dx * dx + dy * dy);
      var ux = dx / len, uy = dy / len;

      var sc = -Math.abs(gx) * 0.13;
      for (var j = 0; j < opps.length; j++) {
        var o = opps[j];
        if (o.isDemoed || o.y < by - 150.0) continue;
        var ox = (o.x + o.vx * 0.28) - bx;
        var oy = (o.y + o.vy * 0.28) - by;
        var proj = ox * ux + oy * uy;
        if (proj > 0.0 && proj < len + 350.0) {
          var perp = Math.abs(ox * uy - oy * ux);
          if (perp < 940.0) {
            sc -= (940.0 - perp) * 0.92;
          }
        }
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestX = gx;
      }
    }
    return bestX;
  }

  // Minimal per-car maneuver execution state (NEVER influences role assignment!)
  var botState = {
    mode: "normal",
    maneuverTick: 0,
    dodgePitch: -1.0,
    dodgeYaw: 0.0,
    dodgeJumpHold: 1,
    dodgeBoostPre: false,
    jumpHitFlipped: false,
    jumpHitDouble: false,
    aerialUseDouble: true,
    koFlipped: false,
    lastTick: -10
  };

  function resetManeuver() {
    botState.mode = "normal";
    botState.maneuverTick = 0;
    botState.jumpHitFlipped = false;
    botState.jumpHitDouble = false;
  }

  function startDodge(pitch, yaw, jumpHold, boostPre) {
    botState.mode = "dodge";
    botState.maneuverTick = 0;
    botState.dodgePitch = clamp(pitch, -1.0, 1.0);
    botState.dodgeYaw = clamp(yaw, -1.0, 1.0);
    botState.dodgeJumpHold = jumpHold || 1;
    botState.dodgeBoostPre = !!boostPre;
  }

  function stepDodge(car) {
    var t = botState.maneuverTick++;
    var hold = botState.dodgeJumpHold;
    var ctrl = {
      throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0,
      jump: false, boost: false, handbrake: false
    };

    if (t < hold) {
      ctrl.jump = true;
      ctrl.boost = botState.dodgeBoostPre && !car.isSupersonic && car.boost > 0;
    } else if (t === hold) {
      ctrl.jump = false;
      ctrl.boost = botState.dodgeBoostPre && !car.isSupersonic && car.boost > 0;
    } else if (t === hold + 1 || t === hold + 2) {
      ctrl.jump = true;
      ctrl.pitch = botState.dodgePitch;
      ctrl.yaw = botState.dodgeYaw;
    } else if (t < hold + 15) {
      if (t >= hold + 10 && !car.onGround) {
        var ori = orientAir(car, car.vx, car.vy, 0.0, 0.0, 0.0, 1.0);
        ctrl.pitch = ori.pitch;
        ctrl.yaw = ori.yaw;
        ctrl.roll = ori.roll;
      }
      if (car.onGround && t > hold + 5) {
        resetManeuver();
      }
    } else {
      resetManeuver();
    }
    return ctrl;
  }

  // Level-height jump / double-jump strike for medium bouncing balls (z = 178..285)
  function stepJumpHit(car, st) {
    var t = botState.maneuverTick++;
    var b = st.ball;
    if ((t > 6 && car.onGround) || t > 30) {
      resetManeuver();
      return null;
    }

    var ctrl = {
      throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0,
      jump: false, boost: false, handbrake: false
    };

    var bx = bpX[2], by = bpY[2], bz = bpZ[2];
    var dx = bx - car.x, dy = by - car.y, dz = bz - car.z;
    var dist2D = Math.sqrt(dx * dx + dy * dy);
    var closing = dist2D > 1.0 ? ((car.vx - b.vx) * dx + (car.vy - b.vy) * dy) / dist2D : 0.0;
    var ttc = (dist2D - 125.0) / Math.max(300.0, closing);

    if (t < 5 && car.z < bz - 20.0) {
      ctrl.jump = true;
      var ori0 = orientAir(car, dx, dy, 0.0, 0.0, 0.0, 1.0);
      ctrl.pitch = clamp(ori0.pitch, -0.25, 0.20);
      ctrl.yaw = ori0.yaw;
      ctrl.roll = ori0.roll;
      return ctrl;
    }

    if (botState.jumpHitDouble) {
      if (t === 5) {
        ctrl.jump = false;
        return ctrl;
      }
      if (t === 6 && car.hasFlip && car.z < bz - 35.0) {
        ctrl.jump = true;
        ctrl.pitch = 0.0; ctrl.yaw = 0.0; ctrl.roll = 0.0;
        botState.jumpHitFlipped = true;
        return ctrl;
      }
    } else if (!botState.jumpHitFlipped && car.hasFlip && t >= 5 &&
               (ttc < 0.12 || dist2D < 270.0) && car.z > bz - 95.0) {
      if (t === 5) { return ctrl; }
      var lF = (b.x - car.x) * car.fx + (b.y - car.y) * car.fy;
      var lR = (b.x - car.x) * car.rx + (b.y - car.y) * car.ry;
      var len = Math.sqrt(lF * lF + lR * lR) || 1.0;
      if (lF > 0.0) {
        botState.jumpHitFlipped = true;
        ctrl.jump = true;
        ctrl.pitch = -lF / len;
        ctrl.yaw = lR / len;
        return ctrl;
      }
    }

    var fDot = (b.x - car.x) * car.fx + (b.y - car.y) * car.fy;
    if (t > 8 && fDot < -120.0) {
      resetManeuver();
      return null;
    }

    var ori = orientAir(car, dx, dy, clamp(dz * 0.4, -120.0, 40.0), 0.0, 0.0, 1.0);
    ctrl.pitch = ori.pitch;
    ctrl.yaw = ori.yaw;
    ctrl.roll = ori.roll;
    return ctrl;
  }

  // Surgical High-Value 3D Aerial Solver
  function findAerialSolution(car, st, isSave) {
    var minK = car.onGround ? 10 : 4;
    var maxK = car.onGround ? 56 : 62;
    var gx = chooseGoalTargetX(st.ball.x, st.ball.y, st.opps);
    var isDrillOr1v0 = (st.mates.length === 1);

    for (var k = minK; k <= maxK; k += 2) {
      var bx = bpX[k], by = bpY[k], bz = bpZ[k];
      var bvz = bvZ[k];
      var minZ = isSave ? 225.0 : (isDrillOr1v0 ? 310.0 : (car.onGround ? 345.0 : 225.0));
      if (bz < minZ || bz > 1620.0) continue;

      if (!isSave && !isDrillOr1v0 && car.onGround && bz < 520.0 && bvz < -170.0) continue;

      var t = k * DT;
      var aimX = (isSave || by < -2200.0) ? (bx >= 0.0 ? 3200.0 : -3200.0) : gx;
      var aimY = (isSave || by < -2200.0) ? 1400.0 : (FIELD_Y + 120.0);
      var sdx = aimX - bx, sdy = aimY - by;
      var slen = Math.sqrt(sdx * sdx + sdy * sdy) || 1.0;
      var offX = -(sdx / slen) * 62.0;
      var offY = -(sdy / slen) * 62.0;

      var tx = bx + offX;
      var ty = by + offY;
      var tz = bz + ((by > 2600.0 && bz > 460.0 && !isSave) ? 0.0 : -10.0);

      var dvzJump = car.onGround ? 775.0 : 0.0;
      var ex = tx - (car.x + car.vx * t);
      var ey = ty - (car.y + car.vy * t);
      var ez = tz - (car.z + (car.vz + dvzJump) * t + 0.5 * GRAV * t * t);

      var reqAx = 2.0 * ex / (t * t);
      var reqAy = 2.0 * ey / (t * t);
      var reqAz = 2.0 * ez / (t * t);
      var reqA = Math.sqrt(reqAx * reqAx + reqAy * reqAy + reqAz * reqAz);

      var maxA = car.onGround ? 820.0 : 980.0;
      if (reqA > maxA) continue;

      var isFreeDouble = (reqA < 135.0 && bz <= 475.0);
      var boostNeed = isFreeDouble ? 0.0 : ((reqA * t / BOOST_AIR) * BOOST_RATE + (car.onGround ? 12.0 : 3.0));
      if (car.boost < boostNeed) continue;

      if (car.onGround) {
        var hdx = tx - car.x, hdy = ty - car.y;
        var hdist = Math.sqrt(hdx * hdx + hdy * hdy);
        if (hdist > 2500.0) continue;
        if (hdist > 150.0) {
          var dotH = (car.fx * hdx + car.fy * hdy) / hdist;
          if (dotH < 0.80) continue;
        }
        if (!isSave && !isDrillOr1v0) {
          if (car.y > by + 110.0) continue;
          if (car.fy < 0.28 && by > -2000.0 && !isFreeDouble) continue;
          if (!isFreeDouble && car.boost - boostNeed < 12.0 && by < 1800.0) continue;
          if (Math.abs(bx) > 3000.0 && by > 1800.0 && bz < 620.0) continue;
        }
      }

      return {
        k: k, t: t, tx: tx, ty: ty, tz: tz,
        reqAx: reqAx, reqAy: reqAy, reqAz: reqAz, reqA: reqA,
        useDouble: (tz > 275.0 || reqAz > 140.0)
      };
    }
    return null;
  }

  function stepAerial(car, st, isSave) {
    var tSince = botState.maneuverTick++;
    var ctrl = {
      throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0,
      jump: false, boost: false, handbrake: false
    };

    if (tSince > 10 && car.onGround) { resetManeuver(); return null; }
    if (tSince > 86) { resetManeuver(); return null; }

    var sol = null;
    var bestErr = 1e9;
    var gx = chooseGoalTargetX(st.ball.x, st.ball.y, st.opps);

    for (var k = 2; k <= 60; k++) {
      var t = k * DT;
      var bx = bpX[k], by = bpY[k], bz = bpZ[k];
      if (bz < 150.0 && tSince > 8) continue;

      var aimX = (isSave || by < -2200.0) ? (bx >= 0.0 ? 3200.0 : -3200.0) : gx;
      var aimY = (isSave || by < -2200.0) ? 1400.0 : (FIELD_Y + 120.0);
      var sdx = aimX - bx, sdy = aimY - by;
      var slen = Math.sqrt(sdx * sdx + sdy * sdy) || 1.0;
      var offScale = k < 8 ? 32.0 : 58.0;
      var tx = bx - (sdx / slen) * offScale;
      var ty = by - (sdy / slen) * offScale;
      var tz = bz + ((by > 2600.0 && bz > 460.0 && !isSave) ? 0.0 : -10.0);

      var remJumpVz = 0.0;
      if (tSince < 6 && botState.aerialUseDouble) {
        remJumpVz = (6 - tSince) * 48.0 + 290.0;
      } else if (tSince === 6 && botState.aerialUseDouble && car.hasFlip) {
        remJumpVz = 290.0;
      }

      var ex = tx - (car.x + car.vx * t);
      var ey = ty - (car.y + car.vy * t);
      var ez = tz - (car.z + (car.vz + remJumpVz) * t + 0.5 * GRAV * t * t);
      var reqAx = 2.0 * ex / (t * t);
      var reqAy = 2.0 * ey / (t * t);
      var reqAz = 2.0 * ez / (t * t);
      var reqA = Math.sqrt(reqAx * reqAx + reqAy * reqAy + reqAz * reqAz);

      if (reqA < 1090.0) {
        var score = t + reqA * 0.00035;
        if (score < bestErr) {
          bestErr = score;
          sol = { k: k, t: t, tx: tx, ty: ty, tz: tz, reqAx: reqAx, reqAy: reqAy, reqAz: reqAz, reqA: reqA };
        }
      }
    }

    var bdistNow = Math.sqrt((st.ball.x - car.x) * (st.ball.x - car.x) +
                             (st.ball.y - car.y) * (st.ball.y - car.y) +
                             (st.ball.z - car.z) * (st.ball.z - car.z));
    if (!sol) {
      if (bdistNow > 460.0 && tSince > 12) { resetManeuver(); return null; }
      var oriF = orientAir(car, st.ball.x - car.x, st.ball.y - car.y, st.ball.z - car.z, 0.0, 0.0, 1.0);
      ctrl.pitch = oriF.pitch; ctrl.yaw = oriF.yaw; ctrl.roll = oriF.roll;
      ctrl.boost = oriF.dotF > 0.72 && car.boost > 0;
      return ctrl;
    }

    if (tSince < 5) {
      ctrl.jump = true;
      var ori0 = orientAir(car, sol.reqAx, sol.reqAy, Math.max(sol.reqAz, 350.0), 0.0, 0.0, 1.0);
      ctrl.pitch = clamp(ori0.pitch, 0.25, 1.0);
      ctrl.yaw = ori0.yaw;
      ctrl.roll = ori0.roll;
      ctrl.boost = (sol.reqA > 150.0 && ori0.dotF > 0.45 && car.boost > 0);
      return ctrl;
    }
    if (tSince === 5 && botState.aerialUseDouble && car.hasFlip) {
      ctrl.jump = false;
      ctrl.boost = (sol.reqA > 180.0 && car.boost > 0);
      return ctrl;
    }
    if (tSince === 6 && botState.aerialUseDouble && car.hasFlip) {
      ctrl.jump = true;
      ctrl.boost = (sol.reqA > 180.0 && car.boost > 0);
      return ctrl;
    }

    var aimDirX = sol.reqAx, aimDirY = sol.reqAy, aimDirZ = sol.reqAz;
    if (sol.reqA < 90.0) {
      aimDirX = sol.tx - car.x;
      aimDirY = sol.ty - car.y;
      aimDirZ = sol.tz - car.z;
    }
    var ori = orientAir(car, aimDirX, aimDirY, aimDirZ, 0.0, 0.0, 1.0);
    ctrl.pitch = ori.pitch;
    ctrl.yaw = ori.yaw;
    ctrl.roll = ori.roll;

    var dotThresh = sol.reqA > 450.0 ? 0.55 : 0.76;
    if (sol.reqA > 100.0 && ori.dotF > dotThresh && car.boost > 0) {
      ctrl.boost = true;
    }
    return ctrl;
  }

  // Zero-Whiff Fast Kickoff Specialist
  function execKickoffFirst(car, st) {
    var b = st.ball;
    if (st.isKickoffPause) {
      botState.koFlipped = false;
      return {
        throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0,
        jump: false, boost: true, handbrake: false
      };
    }

    var dx = b.x - car.x;
    var dy = b.y - car.y;
    var dist = Math.sqrt(dx * dx + dy * dy);
    var dirX = dist > 1.0 ? dx / dist : 0.0;
    var dirY = dist > 1.0 ? dy / dist : 1.0;

    var tx = b.x;
    var ty = b.y - 30.0;
    if (Math.abs(car.x) < 420.0 && car.y < -2860.0) {
      tx = 0.0;
      ty = -2816.0;
    } else if (Math.abs(car.x) > 1350.0 && car.y < -2260.0) {
      tx = car.x > 0.0 ? 1788.0 : -1788.0;
      ty = -2300.0;
    }

    var blF = dx * car.fx + dy * car.fy;
    var blR = dx * car.rx + dy * car.ry;
    var bang = Math.abs(Math.atan2(blR, blF));
    var latVel = Math.abs(car.vx * dirY - car.vy * dirX);
    var pastPad = (Math.abs(car.x) > 1000.0) ? (dist < 2850.0) : (car.y > -2800.0);

    if (!botState.koFlipped && pastPad && car.onGround && car.hasFlip &&
        dist > 1350.0 && car.speed2D > 1520.0 && bang < 0.065 && latVel < 55.0) {
      botState.koFlipped = true;
      startDodge(-1.0, 0.0, 1, true);
      return stepDodge(car);
    }

    if (car.onGround && car.hasFlip && dist < 410.0 && bang < 0.45) {
      var bLen = Math.sqrt(blF * blF + blR * blR) || 1.0;
      startDodge(-blF / bLen, blR / bLen, 1, true);
      return stepDodge(car);
    }

    return driveTo(car, tx, ty, 2300.0, true, 0.0, 0.38);
  }

  function execKickoffBoost(car, st) {
    if (st.isKickoffPause) {
      return { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: false, handbrake: false };
    }
    var padX = car.x >= 0.0 ? 3072.0 : -3072.0;
    var padY = -4096.0;
    if (car.boost > 85.0) {
      return driveTo(car, padX * 0.35, -2200.0, 1900.0, false, 70.0);
    }
    return driveTo(car, padX, padY, 2250.0, car.boost > 8.0, 6.0, 0.35);
  }

  function execKickoffCheat(car, st) {
    if (st.isKickoffPause) {
      return { throttle: 1.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: false, handbrake: false };
    }
    var tx = 0.0;
    var ty = car.y < -2860.0 ? -2816.0 : -1480.0;
    var dist = Math.sqrt((tx - car.x) * (tx - car.x) + (ty - car.y) * (ty - car.y));
    var spd = dist > 650.0 ? 1320.0 : 520.0;
    return driveTo(car, tx, ty, spd, false, 100.0);
  }

  function execKickoffGuard(car, st) {
    if (st.isKickoffPause) {
      return { throttle: 0.0, steer: 0.0, pitch: 0.0, yaw: 0.0, roll: 0.0, jump: false, boost: false, handbrake: false };
    }
    if (car.y < -4280.0) {
      return driveTo(car, 0.0, -4240.0, 1150.0, false, 100.0);
    }
    var c = driveTo(car, 0.0, 0.0, 200.0, false, 100.0);
    c.throttle = car.y > -4150.0 ? -0.35 : (car.speed2D > 120.0 ? -0.4 : 0.0);
    return c;
  }

  // Goalkeeper / Emergency Save execution
  function execSave(car, st, predInfo) {
    var limitK = predInfo.ourGoalTick > 0 ? Math.min(predInfo.ourGoalTick, 94) : 72;
    var bestK = -1;
    var bestX = bpX[1], bestY = bpY[1], bestZ = bpZ[1];

    for (var k = 2; k <= limitK; k++) {
      var t = k * DT;
      var bx = bpX[k], by = bpY[k], bz = bpZ[k];
      if (by < -FIELD_Y + 35.0) break;
      if (bz <= 255.0) {
        var eta = estimateGroundTime(car, bx, by, true);
        if (eta <= t + 0.09) {
          bestK = k;
          bestX = bx; bestY = by; bestZ = bz;
          break;
        }
      }
    }

    if (bestK < 0 || bestZ > 245.0) {
      var aer = findAerialSolution(car, st, true);
      if (aer && aer.k <= limitK + 3) {
        botState.mode = "aerial";
        botState.maneuverTick = 0;
        botState.aerialUseDouble = aer.useDouble;
        return stepAerial(car, st, true);
      }
    }

    if (bestK < 0) {
      var gk = Math.max(1, limitK - 1);
      bestK = gk;
      bestX = clamp(bpX[gk], -GOAL_HALF_W + 100.0, GOAL_HALF_W - 100.0);
      bestY = Math.max(-FIELD_Y + 115.0, bpY[gk]);
      bestZ = bpZ[gk];
    }

    if (car.y > bestY + 120.0 && Math.abs(car.x - bestX) < 260.0) {
      var outSign = (car.x >= bestX) ? 1.0 : -1.0;
      return driveTo(car, bestX + outSign * 340.0, Math.max(-FIELD_Y + 120.0, bestY - 400.0), 2300.0, true, 0.0, 0.42);
    }

    var clearX = bestX >= 0.0 ? 3500.0 : -3500.0;
    var clearY = -600.0;
    var sdx = clearX - bestX, sdy = clearY - bestY;
    var slen = Math.sqrt(sdx * sdx + sdy * sdy) || 1.0;
    var ux = sdx / slen, uy = sdy / slen;

    var tx = bestX - ux * 55.0;
    var ty = Math.max(-FIELD_Y + 105.0, bestY - uy * 55.0);

    var ctrl = driveTo(car, tx, ty, 2300.0, true, 0.0, 0.42);

    var rdx = st.ball.x - car.x, rdy = st.ball.y - car.y;
    var distB = Math.sqrt(rdx * rdx + rdy * rdy);
    var closing = distB > 1.0 ? -((st.ball.vx - car.vx) * rdx + (st.ball.vy - car.vy) * rdy) / distB : 0.0;
    var ttc = (distB - 130.0) / Math.max(300.0, closing);

    if (car.onGround && car.hasFlip && distB < 460.0 && ((ttc < 0.16 && ttc > -0.02) || distB < 235.0)) {
      var predK = clamp(Math.round(Math.max(0.0, ttc) * 30.0), 0, 10);
      var cbz = bpZ[predK];
      var lF = rdx * car.fx + rdy * car.fy;
      var lR = rdx * car.rx + rdy * car.ry;
      var lLen = Math.sqrt(lF * lF + lR * lR) || 1.0;
      var hitDirY = (lF * car.fy + lR * car.ry) / lLen;
      if (hitDirY > -0.10 || Math.abs(st.ball.x) > 1050.0) {
        if (cbz <= 178.0) {
          startDodge(-lF / lLen, lR / lLen, cbz > 138.0 ? 2 : 1, false);
          return stepDodge(car);
        } else if (cbz <= 285.0 && ttc < 0.36) {
          botState.mode = "jump_hit";
          botState.maneuverTick = 0;
          botState.jumpHitFlipped = false;
          botState.jumpHitDouble = (cbz > 205.0);
          return stepJumpHit(car, st);
        }
      }
    }

    return ctrl;
  }

  // Primary 1st-Man Striker / Challenger / Aerialist
  function execFirstMan(car, st, predInfo) {
    // 1. Emergency Save
    if (predInfo.ourGoalTick > 0 && predInfo.ourGoalTick < 96) {
      return execSave(car, st, predInfo);
    }
    if (predInfo.threatTick > 0 && predInfo.threatTick < 62 && st.ball.y < -1800.0 && st.ball.vy < -320.0) {
      return execSave(car, st, predInfo);
    }

    // 2. Don't ruin a shot already rolling into opponent's empty net
    if (predInfo.oppGoalTick > 0 && predInfo.oppGoalTick < 34 && st.ball.y > 2600.0) {
      var oppNear = false;
      for (var oi = 0; oi < st.opps.length; oi++) {
        var o = st.opps[oi];
        if (!o.isDemoed && o.y > st.ball.y - 450.0 && Math.abs(o.x - st.ball.x) < 1150.0) {
          oppNear = true; break;
        }
      }
      if (!oppNear) {
        return driveTo(car, st.ball.x * 0.4, st.ball.y - 900.0, 1100.0, false, 30.0);
      }
    }

    // 3. Surgical High-Value 3D Aerial
    if (car.onGround && st.ball.z > 225.0) {
      var aer = findAerialSolution(car, st, false);
      if (aer) {
        botState.mode = "aerial";
        botState.maneuverTick = 0;
        botState.aerialUseDouble = aer.useDouble;
        return stepAerial(car, st, false);
      }
    } else if (!car.onGround && car.z > 125.0 && st.ball.z > 245.0 && car.boost > 14.0) {
      var aerMid = findAerialSolution(car, st, false);
      if (aerMid && aerMid.k < 34) {
        botState.mode = "aerial";
        botState.maneuverTick = 0;
        botState.aerialUseDouble = false;
        return stepAerial(car, st, false);
      }
    }

    // 4. Find earliest feasible ground / ramp / jump-hit intercept
    var bestK = 90;
    var found = false;
    for (var k = 1; k <= 88; k++) {
      var bz = bpZ[k];
      var zLim = Math.abs(bpX[k]) > 3750.0 ? 325.0 : 280.0;
      if (bz > zLim) continue;
      var t = k * DT;
      var eta = estimateGroundTime(car, bpX[k], bpY[k], true);
      if (eta <= t + 0.05) {
        bestK = k;
        found = true;
        break;
      }
    }
    if (!found) {
      for (var k2 = 1; k2 <= PRED_N; k2++) {
        if (bpZ[k2] <= 280.0) { bestK = k2; break; }
      }
    }

    var ix = bpX[bestK];
    var iy = bpY[bestK];
    var ibvx = bvX[bestK];
    var ibvy = bvY[bestK];
    var it = bestK * DT;

    // 5. ANTI-OWN-GOAL BYPASS!
    if (car.y > iy + 40.0 && iy < 1800.0) {
      var dxB = car.x - ix;
      var dyB = car.y - iy;
      var distBNow = Math.sqrt(dxB * dxB + dyB * dyB);
      if (Math.abs(dxB) < 420.0 && distBNow < 1600.0) {
        var passSide;
        if (Math.abs(dxB) > 60.0) passSide = dxB > 0.0 ? 1.0 : -1.0;
        else passSide = ix >= 0.0 ? -1.0 : 1.0;
        var bypassX = clamp(ix + passSide * 380.0, -FIELD_X + 200.0, FIELD_X - 200.0);
        var bypassY = Math.max(-FIELD_Y + 250.0, iy - 420.0);
        return driveTo(car, bypassX, bypassY, 2250.0, car.boost > 18.0, 15.0, 0.35);
      }
    }

    // 6. EXACT opponent challenge pressure at the actual intercept point (ix, iy)!
    var oppEta = getMinOppEtaAt(st.opps, ix, iy);
    var contested = (st.opps.length > 0 && (oppEta - it) < 0.55);

    // 7. Shot / Clear / Corner-Cross Target
    var targetX, targetY;
    var defending = (iy < -1600.0);
    var closeFinish = (!defending && iy > 3600.0 && Math.abs(ix) < 1350.0);

    if (defending) {
      if (car.y < iy - 90.0) {
        targetX = chooseGoalTargetX(ix, iy, st.opps);
        targetY = FIELD_Y + 200.0;
      } else {
        targetX = (ix >= 0.0 ? 3800.0 : -3800.0);
        targetY = Math.max(iy + 1200.0, -1400.0);
      }
    } else {
      targetX = chooseGoalTargetX(ix, iy, st.opps);
      targetY = FIELD_Y + 120.0;
      if (iy > 3450.0 && Math.abs(ix) > 1900.0) {
        targetX = ix >= 0.0 ? -300.0 : 300.0;
        targetY = 4650.0;
      }
    }

    var sdx = targetX - ix;
    var sdy = targetY - iy;
    var slen = Math.sqrt(sdx * sdx + sdy * sdy) || 1.0;
    var ux = sdx / slen;
    var uy = sdy / slen;

    // Velocity-compensated aiming
    var bCross = ibvx * uy - ibvy * ux;
    var comp = clamp(-bCross / 2400.0, -0.32, 0.32);
    var cux = ux + comp * uy;
    var cuy = uy - comp * ux;
    var clen = Math.sqrt(cux * cux + cuy * cuy) || 1.0;
    ux = cux / clen;
    uy = cuy / clen;

    var contactOff = (!defending && Math.abs(ix) > 1200.0) ? 98.0 : 88.0;
    var contactX = ix - ux * contactOff;
    var contactY = iy - uy * contactOff;

    var toCarX = car.x - ix;
    var toCarY = car.y - iy;
    var distToBall = Math.sqrt(toCarX * toCarX + toCarY * toCarY);
    var behindDist = -(toCarX * ux + toCarY * uy);
    var sideDist = Math.abs(toCarX * uy - toCarY * ux);

    var extraBack = 0.0;
    if (closeFinish) {
      extraBack = behindDist < 0.0 ? clamp(160.0 + sideDist * 0.25, 80.0, 260.0) : clamp(sideDist * 0.22, 0.0, 160.0);
    } else if (contested) {
      if (behindDist < 0.0) {
        extraBack = clamp(180.0 + sideDist * 0.25, 100.0, Math.min(distToBall * 0.42, 340.0));
      } else if (distToBall > 350.0) {
        extraBack = clamp(sideDist * 0.24, 0.0, Math.min(distToBall * 0.28, 220.0));
      }
    } else {
      if (behindDist < 40.0) {
        extraBack = clamp(240.0 + sideDist * 0.42, 160.0, Math.min(distToBall * 0.48, 480.0));
      } else if (distToBall > 300.0) {
        extraBack = clamp(sideDist * 0.48, 0.0, Math.min(distToBall * 0.44, 500.0));
      }
    }

    var driveX = contactX - ux * extraBack;
    var driveY = contactY - uy * extraBack;

    // Zero-detour small-pad pickup on uncontested 1st-man approaches (+12 free boost!)
    if (!contested && distToBall > 1350.0 && car.boost < 72.0 && st.mates.length > 1) {
      var freePad = findConvenientPad(car, st.pads, driveX, driveY, false, 220.0, 4400.0, 450.0, st.ball);
      if (freePad) { driveX = freePad.x; driveY = freePad.y; }
    }

    var driveDist = Math.sqrt((driveX - car.x) * (driveX - car.x) + (driveY - car.y) * (driveY - car.y));
    var desiredSpeed = 2300.0;
    var waitingBounce = (st.ball.z > 280.0 && bestK > 7);
    if (waitingBounce) {
      var reqSpd = driveDist / Math.max(0.10, it - 0.04);
      desiredSpeed = clamp(reqSpd, 120.0, 2300.0);
    } else if (behindDist < -30.0 && distToBall < 600.0) {
      desiredSpeed = 1250.0;
    }

    var boostRes = (contested || closeFinish) ? 0.0 : (distToBall > 1700.0 && st.mates.length > 1 ? 18.0 : 0.0);
    var boostAng = (contested || closeFinish) ? 0.38 : 0.28;
    var ctrl = driveTo(car, driveX, driveY, desiredSpeed, true, boostRes, boostAng);

    // Travel front-flip ONLY when far (>2550 uu) and low boost (<32)
    var lF = (driveX - car.x) * car.fx + (driveY - car.y) * car.fy;
    var lR = (driveX - car.x) * car.rx + (driveY - car.y) * car.ry;
    var driveAng = Math.abs(Math.atan2(lR, lF));
    if (car.onGround && car.hasFlip && distToBall > 2550.0 && driveAng < 0.10 &&
        car.speed2D > 1050.0 && car.speed2D < 1850.0 && car.boost < 32.0 &&
        Math.abs(car.x) < 3300.0 && Math.abs(car.y) < 4300.0) {
      startDodge(-1.0, 0.0, 1, false);
      return stepDodge(car);
    }

    // Precision Time-To-Contact (TTC) Strike + Close/Carry-Chase Power Dodge!
    var rdx = st.ball.x - car.x;
    var rdy = st.ball.y - car.y;
    var curBallDist = Math.sqrt(rdx * rdx + rdy * rdy);
    var rvx = car.vx - st.ball.vx;
    var rvy = car.vy - st.ball.vy;
    var closing = curBallDist > 1.0 ? (rvx * rdx + rvy * rdy) / curBallDist : 0.0;
    var ttc = (curBallDist - 125.0) / Math.max(350.0, closing);

    var dotShot = car.fx * ux + car.fy * uy;
    var blF = rdx * car.fx + rdy * car.fy;
    var blR = rdx * car.rx + rdy * car.ry;
    var bAng = Math.abs(Math.atan2(blR, blF));
    var predK = clamp(Math.round(Math.max(0.0, ttc) * 30.0), 0, 18);
    var contactBz = bpZ[predK];
    var missLat = Math.abs(rdx * rvy - rdy * rvx) / Math.max(350.0, Math.sqrt(rvx * rvx + rvy * rvy));

    var maxBAng = (closeFinish || contested) ? 0.66 : 0.50;
    var safeDir = (car.y < st.ball.y + 40.0 || Math.abs(st.ball.x) > 1400.0);

    if (car.onGround && car.hasFlip && safeDir) {
      // CASE A: High-speed TTC power-shot dodge or level jump-hit!
      if (closing > 380.0 && bAng < maxBAng && (dotShot > 0.45 || contested || closeFinish)) {
        if (contactBz <= 178.0) {
          var jHold = contactBz > 138.0 ? 2 : 1;
          var maxTtc = (car.speed2D > 1650.0 && st.ball.y < 3200.0) ? 0.165 : (jHold === 2 ? 0.17 : 0.145);
          if (ttc <= maxTtc && ttc >= 0.02 && (missLat < 155.0 || curBallDist < 260.0)) {
            var bLen = Math.sqrt(blF * blF + blR * blR) || 1.0;
            startDodge(-blF / bLen, blR / bLen, jHold, false);
            return stepDodge(car);
          }
        } else if (contactBz <= 280.0 && ttc <= 0.44 && ttc >= 0.12 && missLat < 185.0 && bAng < 0.35) {
          botState.mode = "jump_hit";
          botState.maneuverTick = 0;
          botState.jumpHitFlipped = false;
          botState.jumpHitDouble = (contactBz > 205.0);
          return stepJumpHit(car, st);
        }
      }
      // CASE B: Tight Offensive Close-Range / Carry-Chase Power Dodge!
      // Only fires when truly close (<215 uu) & closing (>40 uu/s) so it NEVER whiffs in defense!
      if (curBallDist < 215.0 && blF > 65.0 && closing > 40.0 && st.ball.z <= 165.0 &&
          bAng < 0.44 && (dotShot > 0.60 || closeFinish)) {
        var bLen2 = Math.sqrt(blF * blF + blR * blR) || 1.0;
        startDodge(-blF / bLen2, blR / bLen2, st.ball.z > 138.0 ? 2 : 1, false);
        return stepDodge(car);
      }
    }

    return ctrl;
  }

  // 2nd Man: Sweet-Spot High-Boost Support + Clinical Striker Slot
  function execSecondMan(car, st, predInfo, roleInfo) {
    var b = st.ball;
    var pbx = bpX[22], pby = bpY[22];

    // Safe big-boost refuel ONLY in midfield (-1200 < b.y < 2450) when 3rd man is solidly deep!
    var thirdBack = roleInfo.thirdCar && !roleInfo.thirdCar.isDemoed && (roleInfo.thirdCar.y < -1900.0);
    if (car.boost < 30.0 && predInfo.ourGoalTick < 0 && b.y > -1200.0 && b.y < 2450.0 && thirdBack) {
      var refuelPad = findRefuelBigPad(car, st.pads, 2550.0, 3600.0, 1100.0, b);
      if (refuelPad) {
        var rDist = Math.sqrt((refuelPad.x - car.x) * (refuelPad.x - car.x) + (refuelPad.y - car.y) * (refuelPad.y - car.y));
        var rSpd = (Math.abs(refuelPad.x) > 3400.0 && rDist < 420.0) ? 1350.0 : 2050.0;
        var rCtrl = driveTo(car, refuelPad.x, refuelPad.y, rSpd, false, 100.0);
        var rlF = (refuelPad.x - car.x) * car.fx + (refuelPad.y - car.y) * car.fy;
        var rlR = (refuelPad.x - car.x) * car.rx + (refuelPad.y - car.y) * car.ry;
        if (b.y > 100.0 && car.onGround && car.hasFlip && rDist > 1500.0 && Math.abs(Math.atan2(rlR, rlF)) < 0.11 &&
            car.speed2D > 880.0 && car.speed2D < 1850.0 && Math.abs(car.x) < 3100.0 && Math.abs(car.y) < 4200.0) {
          startDodge(-1.0, 0.0, 1, false);
          return stepDodge(car);
        }
        return rCtrl;
      }
    }

    var tx, ty;
    if (pby > 1800.0) {
      tx = clamp(-0.44 * pbx, -1200.0, 1200.0);
      ty = clamp(pby - 1220.0, 700.0, 3550.0);
    } else if (pby > -100.0 && b.vy > -250.0) {
      tx = clamp(-0.42 * pbx, -1500.0, 1500.0);
      ty = clamp(pby - 1320.0, -1250.0, 1950.0);
    } else {
      tx = clamp(-0.40 * pbx, -1550.0, 1550.0);
      ty = clamp(pby - 1520.0, -3700.0, -250.0);
    }

    // Strict anti-double-commit buffer (>= 1080 uu from live ball)
    var dBall = Math.sqrt((tx - b.x) * (tx - b.x) + (ty - b.y) * (ty - b.y));
    if (dBall < 1080.0) {
      var awayX = tx - b.x, awayY = ty - b.y;
      var aLen = Math.sqrt(awayX * awayX + awayY * awayY);
      if (aLen < 1.0) { awayX = 0.0; awayY = -1.0; aLen = 1.0; }
      tx = b.x + (awayX / aLen) * 1140.0;
      ty = Math.min(ty, b.y - 950.0);
    }

    if (car.boost < 50.0 && b.y > -1000.0 && b.y < 2500.0 && b.vy > -500.0) {
      var bigPad = findConvenientPad(car, st.pads, tx, ty, true, 1080.0, 3400.0, 1050.0, b);
      if (bigPad) { tx = bigPad.x; ty = bigPad.y; }
      else {
        var smPad0 = findConvenientPad(car, st.pads, tx, ty, false, 580.0, 3500.0, 980.0, b);
        if (smPad0) { tx = smPad0.x; ty = smPad0.y; }
      }
    } else if (car.boost < 90.0) {
      var smPad = findConvenientPad(car, st.pads, tx, ty, false, 540.0, 3600.0, 980.0, b);
      if (smPad) { tx = smPad.x; ty = smPad.y; }
    }

    var curBallDist = Math.sqrt((car.x - b.x) * (car.x - b.x) + (car.y - b.y) * (car.y - b.y));
    if (curBallDist < 840.0) {
      tx = clamp(-0.5 * b.x, -1600.0, 1600.0);
      ty = Math.min(car.y - 1100.0, b.y - 1300.0);
    }

    var dist = Math.sqrt((tx - car.x) * (tx - car.x) + (ty - car.y) * (ty - car.y));
    var needFastBack = (b.vy < -550.0 && car.y > b.y);
    var wantSpeed = needFastBack ? 2250.0 : (dist > 950.0 ? 1900.0 : (dist > 320.0 ? 1320.0 : 520.0));
    var allowBoost = needFastBack ? (car.boost > 30.0) : (dist > 1750.0 && car.boost > 74.0);
    var ctrl = driveTo(car, tx, ty, wantSpeed, allowBoost, needFastBack ? 26.0 : 68.0);

    var lF = (tx - car.x) * car.fx + (ty - car.y) * car.fy;
    var lR = (tx - car.x) * car.rx + (ty - car.y) * car.ry;
    var ang = Math.abs(Math.atan2(lR, lF));
    if (car.onGround && car.hasFlip && dist > 1520.0 && ang < 0.11 &&
        car.boost < 62.0 && b.y > -1200.0 &&
        car.speed2D > 880.0 && car.speed2D < 1850.0 &&
        Math.abs(car.x) < 3200.0 && Math.abs(car.y) < 4200.0) {
      startDodge(-1.0, 0.0, 1, false);
      return stepDodge(car);
    }

    if (dist < 300.0 && car.speed2D < 450.0) {
      var faceCtrl = driveTo(car, b.x, b.y, 480.0, false, 100.0);
      faceCtrl.throttle = 0.34;
      return faceCtrl;
    }
    return ctrl;
  }

  // 3rd Man: IRONCLAD ON-THE-WHEELS ANCHOR (defY = min(b.y, pby))
  function execThirdMan(car, st, predInfo) {
    var b = st.ball;
    var pbx = bpX[22], pby = bpY[22];
    var defY = b.y < pby ? b.y : pby;

    var oppInOurHalf = false;
    for (var oi = 0; oi < st.opps.length; oi++) {
      var o = st.opps[oi];
      if (!o.isDemoed && o.y < 500.0) { oppInOurHalf = true; break; }
    }

    // Safe back-corner 100 refuel ONLY when ball is safely deep in opp half (defY > 1800, moving away, no opp in our half)
    if (car.boost < 28.0 && defY > 1800.0 && b.vy > -150.0 && !oppInOurHalf && predInfo.ourGoalTick < 0) {
      var backPad = findRefuelBigPad(car, st.pads, 2400.0, -3500.0, 1800.0, b);
      if (backPad) {
        return driveTo(car, backPad.x, backPad.y, 2000.0, false, 100.0);
      }
    }

    var tx, ty;
    if (defY > 1800.0) {
      tx = clamp(pbx * 0.22, -820.0, 820.0);
      ty = clamp(defY - 4800.0, -3400.0, -1850.0);
    } else if (defY > -800.0) {
      tx = clamp(pbx * 0.24, -600.0, 600.0);
      ty = clamp(defY - 3100.0, -4550.0, -2950.0);
    } else {
      tx = pbx >= 0.0 ? -420.0 : 420.0;
      ty = -4640.0;
    }

    // Central small-pad weave along defensive spine
    if (car.boost < 90.0 && defY > -2000.0 && predInfo.ourGoalTick < 0) {
      var sm1 = findConvenientPad(car, st.pads, tx, ty, false, 540.0, -1550.0, 1050.0, b, 1900.0);
      if (sm1) { tx = sm1.x; ty = sm1.y; }
    }

    var curBallDist = Math.sqrt((car.x - b.x) * (car.x - b.x) + (car.y - b.y) * (car.y - b.y));
    if (curBallDist < 880.0 && b.y > -3800.0) {
      tx = pbx >= 0.0 ? -440.0 : 440.0;
      ty = -4640.0;
    }

    var dist = Math.sqrt((tx - car.x) * (tx - car.x) + (ty - car.y) * (ty - car.y));
    var urgentBack = (car.y > b.y + 300.0 || (defY < -1000.0 && car.y > ty + 1000.0));
    var wantSpeed = urgentBack ? 2260.0 : (dist > 850.0 ? 1740.0 : (dist > 300.0 ? 1150.0 : 450.0));
    var allowBoost = urgentBack ? (car.boost > 30.0) : (dist > 1750.0 && car.boost > 72.0);
    var ctrl = driveTo(car, tx, ty, wantSpeed, allowBoost, urgentBack ? 26.0 : 66.0);

    var lF = (tx - car.x) * car.fx + (ty - car.y) * car.fy;
    var lR = (tx - car.x) * car.rx + (ty - car.y) * car.ry;
    var ang = Math.abs(Math.atan2(lR, lF));
    if (car.onGround && car.hasFlip && dist > 1900.0 && ang < 0.10 &&
        defY > 1200.0 && car.boost < 46.0 && car.y > -2200.0 &&
        car.speed2D > 940.0 && car.speed2D < 1820.0 &&
        Math.abs(car.x) < 3200.0 && Math.abs(car.y) < 4200.0) {
      startDodge(-1.0, 0.0, 1, false);
      return stepDodge(car);
    }

    if (dist < 300.0 && car.speed2D < 420.0) {
      var faceCtrl = driveTo(car, b.x, Math.max(b.y, -2800.0), 420.0, false, 100.0);
      faceCtrl.throttle = 0.25;
      return faceCtrl;
    }
    return ctrl;
  }

  function sanitizeControls(c) {
    return {
      throttle: clamp(safeNum(c.throttle), -1.0, 1.0),
      steer: clamp(safeNum(c.steer), -1.0, 1.0),
      pitch: clamp(safeNum(c.pitch), -1.0, 1.0),
      yaw: clamp(safeNum(c.yaw), -1.0, 1.0),
      roll: clamp(safeNum(c.roll), -1.0, 1.0),
      jump: !!c.jump,
      boost: !!c.boost,
      handbrake: !!c.handbrake
    };
  }

  return {
    bot: {
      reset: function (meta) {
        resetManeuver();
        botState.koFlipped = false;
        botState.lastTick = -10;
      },

      step: function (obs) {
        var st = buildState(obs);
        var me = st.me;
        if (!me || me.isDemoed) {
          resetManeuver();
          return {
            controls: { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false },
            intent: { role: "recover", label: "demoed" }
          };
        }

        if (st.isKickoffPause || obs.tick < botState.lastTick || obs.tick > botState.lastTick + 5) {
          resetManeuver();
          botState.koFlipped = false;
        }
        botState.lastTick = obs.tick;

        var b = st.ball;
        var predInfo = predictBall(b.x, b.y, b.z, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz);
        var roleInfo = assignRoles(st, predInfo);
        var myRole = roleInfo.roles[me.id] || "first";

        var ctrl = null;
        var intentRole = "attack";
        var label = myRole;

        if (botState.mode === "dodge") {
          ctrl = stepDodge(me);
          label = myRole + ":dodge";
        } else if (botState.mode === "jump_hit") {
          ctrl = stepJumpHit(me, st);
          label = myRole + ":jumphit";
        } else if (botState.mode === "aerial") {
          if (myRole !== "first" && Math.sqrt((b.x - me.x) * (b.x - me.x) + (b.y - me.y) * (b.y - me.y)) > 900.0) {
            resetManeuver();
          } else {
            var isSaveAer = (predInfo.ourGoalTick > 0 && predInfo.ourGoalTick < 96);
            ctrl = stepAerial(me, st, isSaveAer);
            intentRole = isSaveAer ? "defend" : "attack";
            label = myRole + ":aerial";
          }
        }

        if (!ctrl) {
          if (myRole === "ko_first") {
            ctrl = execKickoffFirst(me, st);
            intentRole = "attack";
          } else if (myRole === "ko_boost") {
            ctrl = execKickoffBoost(me, st);
            intentRole = "rotate";
          } else if (myRole === "ko_cheat") {
            ctrl = execKickoffCheat(me, st);
            intentRole = "rotate";
          } else if (myRole === "ko_guard") {
            ctrl = execKickoffGuard(me, st);
            intentRole = "defend";
          } else if (myRole === "first") {
            ctrl = execFirstMan(me, st, predInfo);
            intentRole = (predInfo.ourGoalTick > 0 && predInfo.ourGoalTick < 96) ? "defend" : "attack";
          } else if (myRole === "second") {
            ctrl = execSecondMan(me, st, predInfo, roleInfo);
            intentRole = "rotate";
          } else {
            ctrl = execThirdMan(me, st, predInfo);
            intentRole = "shadow";
          }
        }

        return {
          controls: sanitizeControls(ctrl),
          intent: { role: intentRole, label: label }
        };
      }
    }
  };
})();
