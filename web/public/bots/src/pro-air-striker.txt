import { ARENA, BotObservation, BotStepOutput, RocketBot, Vec3, neutralControls } from "../../sdk/ts/src/types";
import { dist, dot, len, norm, scale, sub } from "../../sdk/ts/src/math";
import {
  ProRocketBot,
  alignCar3D,
  chooseOpenGoalCorner,
  predictBallDetailed,
} from "../../sdk/ts/src/pro_mechanics";

/**
 * pro-air-striker — Directional Air-Roll, Fast-Aerial & Double-Tap Specialist.
 *
 * Signature mechanics:
 * - Double-jump fast aerials with continuous Directional Air-Roll (DAR) mid-flight
 * - Early backboard & ceiling-drop rebound reads
 * - Mid-air double-tap / air-dribble continuation when airborne with boost in the attacking box
 * - Diagonal speedflip kickoffs, cancel half-flips, and wavedash recoveries
 */
class ProAirStrikerBot implements RocketBot {
  name = "pro-air-striker";
  private core = new ProRocketBot("pro-air-striker", {
    airRollStyle: 1.0,
    aerialAggression: 1.3,
    dribblePreference: 0.2,
    demoAggression: 0.25,
    speedflipKickoff: true,
    aerialMinZ: 240,
    aerialMaxZ: 1700,
  });
  private spinSign = 1;

  reset(): void {
    this.core.reset();
    this.spinSign = 1;
  }

  step(obs: BotObservation): BotStepOutput {
    const me = obs.cars.find((c) => c.id === obs.my_car_id);
    if (me && !me.is_demoed && !me.on_ground && me.pos[2] > 280 && me.boost > 22) {
      // Mid-air Double-Tap / Air-Dribble continuation when already flying near an elevated attacking ball!
      const ySign = obs.my_team === "blue" ? 1 : -1;
      const ball = obs.ball.pos;
      const oppGoal = chooseOpenGoalCorner(obs, ySign);
      const dBall = dist(me.pos, ball);
      const inAttackZone = ball[1] * ySign > 900 && ball[2] > 320;
      const towardBall = dot(me.vel, norm(sub(ball, me.pos))) > 150;

      if (inAttackZone && dBall < 920 && dBall > 140 && towardBall) {
        const pred = predictBallDetailed(ball, obs.ball.vel, 1.4, 1 / 30);
        const leadIdx = Math.min(pred.length - 1, Math.max(3, Math.floor((dBall / 1350) * 30)));
        const futureBall = pred[leadIdx].pos;
        const lowGoal: Vec3 = [oppGoal[0], oppGoal[1], 140];
        const toGoal = norm(sub(lowGoal, futureBall));
        const tapTarget: Vec3 = [
          futureBall[0] - toGoal[0] * 52,
          futureBall[1] - toGoal[1] * 52,
          Math.min(ARENA.HEIGHT - 90, futureBall[2] - toGoal[2] * 60),
        ];

        const tRem = Math.max(0.14, pred[leadIdx].t);
        const ballistic: Vec3 = [
          me.pos[0] + me.vel[0] * tRem,
          me.pos[1] + me.vel[1] * tRem,
          me.pos[2] + me.vel[2] * tRem + 0.5 * ARENA.GRAVITY_Z * tRem * tRem,
        ];
        const aReq = scale(sub(tapTarget, ballistic), 2 / (tRem * tRem));
        const aimDir = len(aReq) > 100 ? norm(aReq) : norm(sub(tapTarget, me.pos));

        // Continuous air-roll while aligning for the double-tap dunk!
        const rollRate = dBall > 260 ? this.spinSign * 0.95 : 0;
        const targetUp: Vec3 = futureBall[2] > 500 && dBall < 340 ? [0, 0, -1] : [0, 0, 1];
        const orient = alignCar3D(me, aimDir, targetUp, rollRate);

        const c = neutralControls();
        c.throttle = 1;
        c.pitch = orient.pitch;
        c.yaw = orient.yaw;
        c.roll = orient.roll;
        c.boost = orient.noseErrRad < 0.45 && me.boost > 0;

        return {
          controls: c,
          intent: {
            role: "aerial",
            label: dBall < 320 ? "Air-roll double-tap!" : "Air-dribble follow-up",
            target_pos: tapTarget,
            aim_point: oppGoal,
            planned_path: [me.pos, tapTarget, oppGoal],
            predicted_ball: pred.filter((_, i) => i % 3 === 0).map((s) => s.pos),
          },
        };
      }
    }

    return this.core.step(obs);
  }
}

export const bot = new ProAirStrikerBot();
