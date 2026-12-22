import { ARENA, BotObservation, BotStepOutput, RocketBot, Vec3 } from "../../sdk/ts/src/types";
import { dist2D } from "../../sdk/ts/src/math";
import {
  ProRocketBot,
  computeSquadRole,
  driveGround,
  predictBallDetailed,
} from "../../sdk/ts/src/pro_mechanics";

/**
 * pro-flick-enforcer — 45° Flick Specialist, Demo Enforcer & High-Aerial Striker.
 *
 * Signature mechanics:
 * - Ground dribble setups into explosive 45° diagonal flicks over challenging defenders
 * - Pro bump & demo disruption against opposing backpost goalkeepers on offensive rotations
 * - Full fast-aerial, directional air-roll, speedflip kickoff, half-flip & wavedash arsenal
 */
class ProFlickEnforcerBot implements RocketBot {
  name = "pro-flick-enforcer";
  private core = new ProRocketBot("pro-flick-enforcer", {
    airRollStyle: 0.75,
    aerialAggression: 0.95,
    dribblePreference: 0.95,
    demoAggression: 0.95,
    speedflipKickoff: true,
    aerialMinZ: 270,
    aerialMaxZ: 1500,
  });

  reset(): void {
    this.core.reset();
  }

  step(obs: BotObservation): BotStepOutput {
    const me = obs.cars.find((c) => c.id === obs.my_car_id);
    if (me && !me.is_demoed && me.on_ground && me.boost >= 32) {
      const ySign = obs.my_team === "blue" ? 1 : -1;
      // Aggressive Enforcer Demo Run: when 2nd man is rotating past an attacking 1st man in the box,
      // demolish the opposing goalkeeper on the way out to open an empty net!
      const { rank, teamSize, firstMan } = computeSquadRole(obs, me, ySign);
      const ball = obs.ball.pos;

      const pastBallOffensively =
        teamSize >= 3 &&
        rank === 1 &&
        ball[1] * ySign > 2200 &&
        dist2D(firstMan.pos, ball) < 1100 &&
        (me.pos[1] - ball[1]) * ySign > 180;

      if (pastBallOffensively) {
        const oppGoalie = obs.cars
          .filter((c) => c.team !== obs.my_team && !c.is_demoed)
          .filter((o) => o.pos[1] * ySign > ARENA.HALF_LENGTH - 1800 && Math.abs(o.pos[0]) < 1600)
          .sort((a, b) => dist2D(me.pos, a.pos) - dist2D(me.pos, b.pos))[0];

        if (oppGoalie && dist2D(me.pos, oppGoalie.pos) < 1900) {
          const lead: Vec3 = [
            oppGoalie.pos[0] + oppGoalie.vel[0] * 0.22,
            oppGoalie.pos[1] + oppGoalie.vel[1] * 0.22,
            25,
          ];
          const pred = predictBallDetailed(ball, obs.ball.vel, 1.2, 1 / 30);
          const c = driveGround(me, lead, 2300, true);
          return {
            controls: c,
            intent: {
              role: "demo",
              label: "Supersonic goalie demo!",
              target_pos: lead,
              aim_point: oppGoalie.pos,
              planned_path: [me.pos, lead],
              predicted_ball: pred.filter((_, i) => i % 3 === 0).map((s) => s.pos),
            },
          };
        }
      }
    }

    return this.core.step(obs);
  }
}

export const bot = new ProFlickEnforcerBot();
