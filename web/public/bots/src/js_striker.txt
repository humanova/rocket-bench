import {
  ARENA,
  BotObservation,
  BotStepOutput,
  CarControls,
  CarSnapshot,
  RocketBot,
  Vec3,
  neutralControls,
} from "../types";
import {
  add,
  attackGoalPos,
  buildArcPath,
  clamp,
  dist2D,
  len2D,
  norm2D,
  ownGoalPos,
  predictBall,
  scale,
  steerAngleTo,
  sub,
} from "../math";

function getTeammateRank(obs: BotObservation, me: CarSnapshot, ySign: number): [number, number] {
  const mates = obs.cars
    .filter((c) => c.team === obs.my_team && !c.is_demoed)
    .map((c) => {
      const wrong = (c.pos[1] - obs.ball.pos[1]) * ySign > 240 ? 950 : 0;
      return { id: c.id, score: dist2D(c.pos, obs.ball.pos) + wrong };
    })
    .sort((a, b) => a.score - b.score || a.id - b.id);
  const rank = mates.findIndex((m) => m.id === me.id);
  return [rank >= 0 ? rank : 0, mates.length];
}

function clampArena(p: Vec3): Vec3 {
  return [
    clamp(p[0], -ARENA.HALF_WIDTH + 200, ARENA.HALF_WIDTH - 200),
    clamp(p[1], -ARENA.HALF_LENGTH + 160, ARENA.HALF_LENGTH - 160),
    clamp(p[2], 20, ARENA.HEIGHT - 120),
  ];
}

function driveSimple(
  me: CarSnapshot,
  target: Vec3,
  allowBoost: boolean,
  holdClose: boolean,
  lookAt: Vec3
): CarControls {
  const controls = neutralControls();
  const d = dist2D(me.pos, target);
  const angle = steerAngleTo(me, target);
  controls.steer = clamp(angle * 2.5, -1, 1);
  controls.handbrake = Math.abs(angle) > 1.35 && len2D(me.vel) > 550;

  if (holdClose && d < 280) {
    const ba = steerAngleTo(me, lookAt);
    controls.steer = clamp(ba * 2.0, -1, 1);
    controls.throttle = clamp((d - 120) / 220, -0.3, 0.4);
  } else {
    controls.throttle = Math.abs(angle) > 2.25 ? -0.6 : 1.0;
    controls.boost = allowBoost && me.on_ground && Math.abs(angle) < 0.25 && !me.is_supersonic;
  }
  if (!me.on_ground) {
    controls.roll = clamp(-me.right[2] * 3.0, -1, 1);
    controls.pitch = clamp(me.forward[2] * 2.5, -1, 1);
    controls.yaw = clamp(angle * 1.5, -1, 1);
  }
  return controls;
}

/**
 * Sample TypeScript Bot #1: 3v3-aware Predictive Striker (1st/2nd/3rd man rotation).
 */
class TsStrikerBot implements RocketBot {
  name = "ts-striker";
  private flipTicks = 0;

  reset(): void {
    this.flipTicks = 0;
  }

  step(obs: BotObservation): BotStepOutput {
    const me = obs.cars.find((c) => c.id === obs.my_car_id);
    if (!me || me.is_demoed) {
      return {
        controls: neutralControls(),
        intent: { role: "recover", label: "Respawning" },
      };
    }

    const oppGoal = attackGoalPos(obs.my_team);
    const myGoal = ownGoalPos(obs.my_team);
    const ySign = obs.my_team === "blue" ? 1 : -1;
    const predicted = predictBall(obs.ball.pos, obs.ball.vel, 18, 0.1);
    const isKickoff =
      obs.is_kickoff_pause || (Math.hypot(obs.ball.pos[0], obs.ball.pos[1]) < 40 && len2D(obs.ball.vel) < 20);
    const [rank, teamSize] = getTeammateRank(obs, me, ySign);

    // 3v3 rotation for 2nd & 3rd man
    if (teamSize >= 2 && rank >= 1) {
      if (isKickoff) {
        if (rank === 1) {
          const t = clampArena([obs.ball.pos[0] * 0.2, -ySign * 1350, 20]);
          return {
            controls: driveSimple(me, t, false, true, obs.ball.pos),
            intent: { role: "rotate", label: "2nd · Cheating up", target_pos: t, planned_path: [me.pos, t] },
          };
        }
        const corner = obs.pads.find((p) => p.is_big && p.is_active && p.pos[1] * ySign < -2500);
        const t = corner ? corner.pos : myGoal;
        return {
          controls: driveSimple(me, t, true, !corner, obs.ball.pos),
          intent: {
            role: corner ? "boost" : "defend",
            label: corner ? "3rd · Corner boost" : "3rd · Holding net",
            target_pos: t,
            planned_path: [me.pos, t],
          },
        };
      }

      if (rank >= 2) {
        const threat = predicted.find(
          (p) => p[1] * ySign < -ARENA.HALF_LENGTH + 1100 && Math.abs(p[0]) < ARENA.GOAL_HALF_WIDTH + 450
        );
        if (threat) {
          const t = clampArena([
            clamp(threat[0], -ARENA.GOAL_HALF_WIDTH, ARENA.GOAL_HALF_WIDTH),
            threat[1] - ySign * 85,
            20,
          ]);
          return {
            controls: driveSimple(me, t, true, false, obs.ball.pos),
            intent: {
              role: "defend",
              label: "3rd · Goal-line save!",
              target_pos: t,
              planned_path: [me.pos, t],
              predicted_ball: predicted,
            },
          };
        }
        const bpX = obs.ball.pos[0] >= 0 ? -480 : 480;
        const t = clampArena([
          bpX * 0.65 + obs.ball.pos[0] * 0.25,
          myGoal[1] + (obs.ball.pos[1] - myGoal[1]) * 0.28,
          20,
        ]);
        return {
          controls: driveSimple(me, t, dist2D(me.pos, t) > 1200 && me.boost > 40, true, obs.ball.pos),
          intent: { role: "shadow", label: "3rd · Backpost guard", target_pos: t, planned_path: [me.pos, t] },
        };
      }

      // 2nd man midfield support / pass receiver
      const supX = obs.ball.pos[0] >= 0 ? clamp(obs.ball.pos[0] - 1500, -2200, 900) : clamp(obs.ball.pos[0] + 1500, -900, 2200);
      const t = clampArena([supX, obs.ball.pos[1] - ySign * 1600, 20]);
      return {
        controls: driveSimple(me, t, dist2D(me.pos, t) > 1300 && me.boost > 35, true, obs.ball.pos),
        intent: {
          role: "rotate",
          label: obs.ball.pos[1] * ySign > 300 ? "2nd · Ready for pass" : "2nd · Midfield support",
          target_pos: t,
          planned_path: [me.pos, t],
        },
      };
    }

    // 1st man striker
    const carSpeed = Math.max(850, len2D(me.vel));
    let intercept: Vec3 = obs.ball.pos;
    let interceptTime = 0;
    for (let i = 0; i < predicted.length; i++) {
      const t = (i + 1) * 0.1;
      const p = predicted[i];
      if (p[2] < 240 && dist2D(me.pos, p) <= carSpeed * t + 180) {
        intercept = p;
        interceptTime = t;
        break;
      }
    }

    const goalDir = norm2D(sub(oppGoal, intercept));
    const behindOffset = isKickoff ? 10 : clamp(dist2D(me.pos, intercept) * 0.28, 95, 520);
    let target: Vec3 = clampArena(sub(intercept, scale(goalDir, behindOffset)));
    const wrongSide = (me.pos[1] - obs.ball.pos[1]) * ySign > 180;
    const prefix = teamSize >= 2 ? "1st · " : "";

    let role: "kickoff" | "attack" | "defend" | "boost" | "recover" = "attack";
    let label = `${prefix}Strike @ ${interceptTime.toFixed(1)}s`;
    let via: Vec3 | undefined;

    if (isKickoff) {
      role = "kickoff";
      label = `${prefix}Kickoff rush`;
      target = [obs.ball.pos[0], obs.ball.pos[1] - ySign * 45, 20];
    } else if (wrongSide) {
      role = "defend";
      label = `${prefix}Rotate goal-side`;
      const sideSign = me.pos[0] >= obs.ball.pos[0] ? 1 : -1;
      via = clampArena([obs.ball.pos[0] + sideSign * 700, obs.ball.pos[1] - ySign * 650, 20]);
      target = clampArena(add(myGoal, [0, ySign * 450, 0]));
    } else if (me.boost < 18 && dist2D(me.pos, obs.ball.pos) > 1800) {
      let bestPad: Vec3 | null = null;
      let bestDist = 1450;
      for (const pad of obs.pads) {
        if (pad.is_big && pad.is_active) {
          const d = dist2D(me.pos, pad.pos);
          if (d < bestDist) {
            bestDist = d;
            bestPad = pad.pos;
          }
        }
      }
      if (bestPad) {
        role = "boost";
        label = `${prefix}Big boost`;
        target = bestPad;
      }
    }

    const angle = steerAngleTo(me, via ?? target);
    const absAngle = Math.abs(angle);
    const controls: CarControls = neutralControls();
    controls.steer = clamp(angle * 2.6, -1, 1);
    controls.throttle = absAngle > 2.2 ? -0.6 : 1.0;
    controls.handbrake = absAngle > 1.35 && len2D(me.vel) > 550;
    controls.boost =
      me.on_ground &&
      absAngle < 0.24 &&
      !me.is_supersonic &&
      (isKickoff || role === "attack" || role === "defend");

    const ballDist = dist2D(me.pos, obs.ball.pos);
    if (this.flipTicks > 0) {
      this.flipTicks--;
      controls.pitch = -1;
      controls.jump = this.flipTicks === 4 || this.flipTicks === 1;
      controls.boost = false;
    } else if (
      me.on_ground &&
      role === "attack" &&
      !wrongSide &&
      ballDist < 360 &&
      obs.ball.pos[2] < 190 &&
      absAngle < 0.22 &&
      len2D(me.vel) > 750
    ) {
      this.flipTicks = 5;
      controls.jump = true;
      controls.pitch = -1;
      label = `${prefix}Power flip shot!`;
    }

    if (!me.on_ground && this.flipTicks === 0) {
      role = "recover";
      label = `${prefix}Air recovery`;
      controls.roll = clamp(-me.right[2] * 3.0, -1, 1);
      controls.pitch = clamp(me.forward[2] * 2.5, -1, 1);
      controls.yaw = clamp(angle * 1.5, -1, 1);
    }

    return {
      controls,
      intent: {
        role,
        label,
        target_pos: target,
        aim_point: oppGoal,
        planned_path: buildArcPath(me.pos, target, via),
        predicted_ball: predicted,
      },
    };
  }
}

export const bot = new TsStrikerBot();
