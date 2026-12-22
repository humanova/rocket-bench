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
    clamp(p[1], -ARENA.HALF_LENGTH + 140, ARENA.HALF_LENGTH - 140),
    20,
  ];
}

/**
 * Sample TypeScript Bot #2: 3v3-aware Disciplined Shadow Defender & Counter-Attacker.
 */
class TsShadowKeeperBot implements RocketBot {
  name = "ts-shadow-keeper";

  reset(): void {}

  step(obs: BotObservation): BotStepOutput {
    const me = obs.cars.find((c) => c.id === obs.my_car_id);
    if (!me || me.is_demoed) {
      return {
        controls: neutralControls(),
        intent: { role: "recover", label: "Respawning" },
      };
    }

    const myGoal = ownGoalPos(obs.my_team);
    const oppGoal = attackGoalPos(obs.my_team);
    const ySign = obs.my_team === "blue" ? 1 : -1;
    const predicted = predictBall(obs.ball.pos, obs.ball.vel, 20, 0.1);
    const isKickoff =
      obs.is_kickoff_pause || (Math.hypot(obs.ball.pos[0], obs.ball.pos[1]) < 40 && len2D(obs.ball.vel) < 20);
    const [rank, teamSize] = getTeammateRank(obs, me, ySign);

    const threatPoint = predicted.find(
      (p) => p[1] * ySign < -ARENA.HALF_LENGTH + 1000 && Math.abs(p[0]) < ARENA.GOAL_HALF_WIDTH + 400
    );

    let role: "kickoff" | "attack" | "defend" | "shadow" | "rotate" | "boost" = "shadow";
    let label = "Shadow line";
    let target: Vec3;
    let aimPoint: Vec3 = oppGoal;

    if (teamSize >= 2 && rank === 2) {
      // Dedicated deep 3rd-man goalie
      if (threatPoint) {
        role = "defend";
        label = "3rd · Goal-line save!";
        target = clampArena([
          clamp(threatPoint[0], -ARENA.GOAL_HALF_WIDTH, ARENA.GOAL_HALF_WIDTH),
          threatPoint[1] - ySign * 80,
          20,
        ]);
      } else {
        role = "shadow";
        label = "3rd · Anchoring net";
        const bpX = obs.ball.pos[0] >= 0 ? -420 : 420;
        target = clampArena([bpX, myGoal[1] + ySign * 420, 20]);
      }
    } else if (teamSize >= 2 && rank === 1 && !isKickoff) {
      // 2nd man counter-support
      role = "rotate";
      label = "2nd · Counter support";
      const supX = obs.ball.pos[0] >= 0 ? -1200 : 1200;
      target = clampArena([supX, myGoal[1] + (obs.ball.pos[1] - myGoal[1]) * 0.62, 20]);
    } else if (isKickoff && rank === 0) {
      role = "kickoff";
      label = teamSize >= 2 ? "1st · Kickoff block" : "Kickoff block";
      target = [obs.ball.pos[0], obs.ball.pos[1] - ySign * 60, 20];
    } else if (isKickoff) {
      role = "rotate";
      label = "2nd · Mid cheat";
      target = clampArena([0, -ySign * 1650, 20]);
    } else if (threatPoint) {
      role = "defend";
      label = "1st · Save clear!";
      target = clampArena([
        clamp(threatPoint[0], -ARENA.GOAL_HALF_WIDTH, ARENA.GOAL_HALF_WIDTH),
        threatPoint[1] - ySign * 80,
        20,
      ]);
      aimPoint = [Math.sign(obs.ball.pos[0] || 1) * 2800, obs.ball.pos[1] + ySign * 2600, 120];
    } else if (obs.ball.pos[1] * ySign < 500 || dist2D(me.pos, obs.ball.pos) < 1750) {
      role = "attack";
      label = obs.ball.pos[1] * ySign < 500 ? "1st · Boom clear" : "1st · Breakaway";
      const leadBall = predicted[3] ?? obs.ball.pos;
      const toGoal = norm2D(sub(oppGoal, leadBall));
      target = clampArena(sub(leadBall, scale(toGoal, 160)));
    } else {
      role = "shadow";
      label = "1st · Shadow press";
      target = clampArena([
        clamp(obs.ball.pos[0] * 0.55, -2400, 2400),
        myGoal[1] + (obs.ball.pos[1] - myGoal[1]) * 0.48,
        20,
      ]);
    }

    const angle = steerAngleTo(me, target);
    const absAngle = Math.abs(angle);
    const dTarget = dist2D(me.pos, target);

    const controls: CarControls = neutralControls();
    controls.steer = clamp(angle * 2.5, -1, 1);
    controls.handbrake = absAngle > 1.3 && len2D(me.vel) > 500;

    if ((role === "shadow" || role === "rotate") && dTarget < 280) {
      const ballAngle = steerAngleTo(me, obs.ball.pos);
      controls.steer = clamp(ballAngle * 2.0, -1, 1);
      controls.throttle = clamp((dTarget - 140) / 220, -0.35, 0.45);
    } else {
      controls.throttle = absAngle > 2.3 ? -0.65 : 1.0;
      controls.boost =
        me.on_ground &&
        absAngle < 0.25 &&
        !me.is_supersonic &&
        (role === "defend" || role === "kickoff" || (role === "attack" && dTarget > 450));
    }

    if (
      me.on_ground &&
      role === "defend" &&
      dist2D(me.pos, obs.ball.pos) < 300 &&
      obs.ball.pos[2] > 150 &&
      obs.ball.pos[2] < 380 &&
      absAngle < 0.35
    ) {
      controls.jump = true;
    }

    if (!me.on_ground) {
      controls.roll = clamp(-me.right[2] * 3.0, -1, 1);
      controls.pitch = clamp(me.forward[2] * 2.5, -1, 1);
    }

    return {
      controls,
      intent: {
        role,
        label,
        target_pos: target,
        aim_point: aimPoint,
        planned_path: buildArcPath(me.pos, target),
        predicted_ball: rank === 0 || role === "defend" ? predicted : [],
      },
    };
  }
}

export const bot = new TsShadowKeeperBot();
