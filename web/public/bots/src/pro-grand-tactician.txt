import { ARENA, BotObservation, BotStepOutput, RocketBot, Vec3 } from "../../sdk/ts/src/types";
import { buildArcPath, clamp, dist2D, norm2D, sub } from "../../sdk/ts/src/math";
import {
  ProRocketBot,
  chooseOpenGoalCorner,
  computeSquadRole,
  driveGround,
  predictBallDetailed,
} from "../../sdk/ts/src/pro_mechanics";

/**
 * pro-grand-tactician — Grandmaster 3v3 Speedflip, Infield Passing & Aerial-Save Controller.
 *
 * Signature mechanics:
 * - Diagonal speedflip kickoffs with flip-cancel & boost conservation
 * - Wing-to-slot 3v3 infield passing when pinned in the attacking corner
 * - Fast-aerial top-corner saves & clean 3-man rotation (zero double-commit)
 * - Precision open-corner power-shots, cancel half-flips, and wavedash landings
 */
class ProGrandTacticianBot implements RocketBot {
  name = "pro-grand-tactician";
  private core = new ProRocketBot("pro-grand-tactician", {
    airRollStyle: 0.5,
    aerialAggression: 1.0,
    dribblePreference: 0.45,
    demoAggression: 0.55,
    speedflipKickoff: true,
    aerialMinZ: 265,
    aerialMaxZ: 1550,
  });

  reset(): void {
    this.core.reset();
  }

  step(obs: BotObservation): BotStepOutput {
    const me = obs.cars.find((c) => c.id === obs.my_car_id);
    if (me && !me.is_demoed && me.on_ground) {
      const ySign = obs.my_team === "blue" ? 1 : -1;
      const { rank, teamSize } = computeSquadRole(obs, me, ySign);
      const ball = obs.ball.pos;

      // 3v3 Infield Center Pass: when 1st man owns a low ball deep in the attacking corner
      // and a teammate is open in the midfield slot, whip a clean pass across the goal mouth!
      if (
        teamSize >= 3 &&
        rank === 0 &&
        ball[1] * ySign > 3200 &&
        Math.abs(ball[0]) > 2100 &&
        ball[2] < 210 &&
        dist2D(me.pos, ball) < 900 &&
        (me.pos[1] - ball[1]) * ySign < 150
      ) {
        const teammateInSlot = obs.cars.find(
          (c) =>
            c.team === obs.my_team &&
            c.id !== me.id &&
            !c.is_demoed &&
            Math.abs(c.pos[0]) < 1500 &&
            c.pos[1] * ySign > 1600
        );
        if (teammateInSlot) {
          const passTarget: Vec3 = [
            clamp(teammateInSlot.pos[0] * 0.4, -750, 750),
            ySign * (ARENA.HALF_LENGTH - 1150),
            160,
          ];
          const toPass = norm2D(sub(passTarget, ball));
          const approach: Vec3 = [
            clamp(ball[0] - toPass[0] * 110, -ARENA.HALF_WIDTH + 160, ARENA.HALF_WIDTH - 160),
            clamp(ball[1] - toPass[1] * 110, -ARENA.HALF_LENGTH + 140, ARENA.HALF_LENGTH - 140),
            ball[2],
          ];
          const pred = predictBallDetailed(ball, obs.ball.vel, 1.5, 1 / 30);
          const c = driveGround(me, approach, 2200, me.boost > 15);
          if (dist2D(me.pos, ball) < 260) {
            c.boost = true;
          }
          return {
            controls: c,
            intent: {
              role: "pass",
              label: "1st · Infield center pass!",
              target_pos: approach,
              aim_point: passTarget,
              planned_path: buildArcPath(me.pos, ball, approach),
              predicted_ball: pred.filter((_, i) => i % 3 === 0).map((s) => s.pos),
            },
          };
        }
      }
    }

    return this.core.step(obs);
  }
}

export const bot = new ProGrandTacticianBot();
