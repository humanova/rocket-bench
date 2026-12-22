import { ARENA, BotObservation, BotStepOutput, CarControls, CarSnapshot, RocketBot, Vec3, neutralControls } from "../../sdk/ts/src/types";
import { attackGoalPos, buildArcPath, clamp, dist2D, dot, len2D, norm2D, ownGoalPos, predictBall, scale, steerAngleTo, sub, worldToLocal } from "../../sdk/ts/src/math";

function clampField(p: Vec3): Vec3 {
  return [
    clamp(p[0], -ARENA.HALF_WIDTH + 170, ARENA.HALF_WIDTH - 170),
    clamp(p[1], -ARENA.HALF_LENGTH + 130, ARENA.HALF_LENGTH - 130),
    clamp(p[2], 20, ARENA.HEIGHT - 120),
  ];
}

function squadRank(obs: BotObservation, me: CarSnapshot, ySign: number): [number, number] {
  const alive = obs.cars
    .filter((c) => c.team === obs.my_team && !c.is_demoed)
    .map((c) => {
      const wrong = (c.pos[1] - obs.ball.pos[1]) * ySign > 220 ? 1100 : 0;
      const speedBonus = -Math.min(300, len2D(c.vel) * 0.12);
      return { id: c.id, score: dist2D(c.pos, obs.ball.pos) + wrong + speedBonus };
    })
    .sort((a, b) => a.score - b.score || a.id - b.id);
  const idx = alive.findIndex((m) => m.id === me.id);
  return [idx >= 0 ? idx : 0, alive.length];
}

function driveTo(me: CarSnapshot, target: Vec3, allowBoost: boolean, hold: boolean, lookAt: Vec3): CarControls {
  const c = neutralControls();
  const d = dist2D(me.pos, target);
  const ang = steerAngleTo(me, target);
  c.steer = clamp(ang * 2.6, -1, 1);
  c.handbrake = Math.abs(ang) > 1.3 && len2D(me.vel) > 520;
  if (hold && d < 260) {
    const ba = steerAngleTo(me, lookAt);
    c.steer = clamp(ba * 2.1, -1, 1);
    c.throttle = clamp((d - 110) / 210, -0.35, 0.45);
  } else {
    c.throttle = Math.abs(ang) > 2.25 ? -0.65 : 1.0;
    c.boost = allowBoost && me.on_ground && Math.abs(ang) < 0.24 && !me.is_supersonic;
  }
  if (!me.on_ground) {
    c.roll = clamp(-me.right[2] * 3.0, -1, 1);
    c.pitch = clamp(me.forward[2] * 2.5, -1, 1);
    c.yaw = clamp(ang * 1.6, -1, 1);
  }
  return c;
}

/**
 * Reference Eval Agent Bot: 3v3 rotation + ballistic aerial intercept + lob-save jump + front-flip power shots.
 */
class AeroTacticianBot implements RocketBot {
  name = "aero-tactician";
  private flipTicks = 0;

  reset(): void {
    this.flipTicks = 0;
  }

  step(obs: BotObservation): BotStepOutput {
    const me = obs.cars.find((c) => c.id === obs.my_car_id);
    if (!me || me.is_demoed) {
      return { controls: neutralControls(), intent: { role: "recover", label: "Respawning" } };
    }

    const ySign = obs.my_team === "blue" ? 1 : -1;
    const oppGoal = attackGoalPos(obs.my_team);
    const myGoal = ownGoalPos(obs.my_team);
    const pred = predictBall(obs.ball.pos, obs.ball.vel, 22, 0.08);
    const isKickoff = obs.is_kickoff_pause || (len2D(obs.ball.pos) < 40 && len2D(obs.ball.vel) < 20);
    const [rank, teamSize] = squadRank(obs, me, ySign);

    // Threat detection for goal-line saves (1v0 Gauntlet + 3v3 3rd-man)
    let threat: Vec3 | null = null;
    for (const p of pred) {
      if (p[1] * ySign < -ARENA.HALF_LENGTH + 980 && Math.abs(p[0]) < ARENA.GOAL_HALF_WIDTH + 340) {
        threat = p;
        break;
      }
    }

    // 3v3 2nd & 3rd Man disciplined rotation
    if (teamSize >= 2 && rank >= 1) {
      if (isKickoff) {
        if (rank === 1) {
          const t = clampField([obs.ball.pos[0] * 0.15, -ySign * 1400, 20]);
          return {
            controls: driveTo(me, t, false, true, obs.ball.pos),
            intent: { role: "rotate", label: "2nd · Kickoff cheat", target_pos: t, planned_path: [me.pos, t] },
          };
        }
        const pad = obs.pads.find((p) => p.is_big && p.is_active && p.pos[1] * ySign < -2500);
        const t = pad ? pad.pos : myGoal;
        return {
          controls: driveTo(me, t, true, !pad, obs.ball.pos),
          intent: { role: pad ? "boost" : "defend", label: pad ? "3rd · Corner boost" : "3rd · Anchor net", target_pos: t, planned_path: [me.pos, t] },
        };
      }

      if (rank >= 2) {
        if (threat) {
          const t = clampField([clamp(threat[0], -ARENA.GOAL_HALF_WIDTH, ARENA.GOAL_HALF_WIDTH), threat[1] - ySign * 75, 20]);
          const c = driveTo(me, t, true, false, obs.ball.pos);
          if (me.on_ground && dist2D(me.pos, obs.ball.pos) < 350 && obs.ball.pos[2] > 140) c.jump = true;
          return {
            controls: c,
            intent: { role: "defend", label: "3rd · Clutch save!", target_pos: t, planned_path: [me.pos, t], predicted_ball: pred },
          };
        }
        const bpX = obs.ball.pos[0] >= 0 ? -540 : 540;
        const t = clampField([bpX * 0.7 + obs.ball.pos[0] * 0.2, myGoal[1] + (obs.ball.pos[1] - myGoal[1]) * 0.26, 20]);
        return {
          controls: driveTo(me, t, dist2D(me.pos, t) > 1200 && me.boost > 40, true, obs.ball.pos),
          intent: { role: "shadow", label: "3rd · Backpost sweep", target_pos: t, planned_path: [me.pos, t] },
        };
      }

      // 2nd man: opposite wing pass receiver / boost refill
      if (me.boost < 28) {
        const pad = obs.pads
          .filter((p) => p.is_big && p.is_active)
          .sort((a, b) => dist2D(me.pos, a.pos) - dist2D(me.pos, b.pos))[0];
        if (pad && dist2D(me.pos, pad.pos) < 1850) {
          return {
            controls: driveTo(me, pad.pos, false, false, obs.ball.pos),
            intent: { role: "boost", label: "2nd · Boost refill", target_pos: pad.pos, planned_path: [me.pos, pad.pos] },
          };
        }
      }
      const wingX = obs.ball.pos[0] >= 0 ? clamp(obs.ball.pos[0] - 1600, -2300, 800) : clamp(obs.ball.pos[0] + 1600, -800, 2300);
      const t = clampField([wingX, obs.ball.pos[1] - ySign * 1700, 20]);
      return {
        controls: driveTo(me, t, dist2D(me.pos, t) > 1400 && me.boost > 35, true, obs.ball.pos),
        intent: {
          role: "rotate",
          label: obs.ball.pos[1] * ySign > 200 ? "2nd · Center pass lane" : "2nd · Midfield cover",
          target_pos: t,
          planned_path: [me.pos, t],
        },
      };
    }

    // 1st Man (or Solo Gauntlet): Urgent goal-line save check
    if (threat && obs.ball.vel[1] * ySign < -250) {
      const t = clampField([clamp(threat[0], -ARENA.GOAL_HALF_WIDTH, ARENA.GOAL_HALF_WIDTH), threat[1] - ySign * 70, 20]);
      const c = driveTo(me, t, true, false, obs.ball.pos);
      if (me.on_ground && dist2D(me.pos, obs.ball.pos) < 420 && obs.ball.pos[2] > 160) {
        c.jump = true;
        c.pitch = 0.6;
        c.boost = true;
      }
      return {
        controls: c,
        intent: { role: "defend", label: "1st · Emergency save!", target_pos: t, planned_path: [me.pos, t], predicted_ball: pred },
      };
    }

    // Predictive 3D intercept search (supports both ground strikes and aerials!)
    const speedEst = Math.max(1050, len2D(me.vel));
    let intercept: Vec3 = obs.ball.pos;
    let interceptT = 0;
    for (let i = 0; i < pred.length; i++) {
      const t = (i + 1) * 0.08;
      const p = pred[i];
      if (p[2] <= 980 && dist2D(me.pos, p) <= speedEst * t + 240) {
        intercept = p;
        interceptT = t;
        break;
      }
    }

    const prefix = teamSize >= 2 ? "1st · " : "";
    const wrongSide = (me.pos[1] - obs.ball.pos[1]) * ySign > 210;

    // 3D Aerial Boost Intercept Controller
    const aerialCandidate =
      !isKickoff &&
      !wrongSide &&
      me.boost > 25 &&
      intercept[2] > 270 &&
      dist2D(me.pos, intercept) < 2200;

    if (aerialCandidate) {
      const ang = steerAngleTo(me, intercept);
      const c = neutralControls();
      if (me.on_ground) {
        c.throttle = 1;
        c.steer = clamp(ang * 2.5, -1, 1);
        c.boost = Math.abs(ang) < 0.3;
        if (Math.abs(ang) < 0.25 && dist2D(me.pos, intercept) < 1550) {
          c.jump = true;
          c.pitch = 1.0;
          c.boost = true;
        }
      } else {
        const local = worldToLocal(me, intercept);
        const horiz = Math.max(1, Math.hypot(local[0], local[1]));
        const yawErr = Math.atan2(local[1], Math.max(1, local[0]));
        const pitchErr = Math.atan2(local[2], horiz);
        c.yaw = clamp(yawErr * 3.4, -1, 1);
        c.pitch = clamp(-pitchErr * 3.6, -1, 1);
        c.roll = clamp(-me.right[2] * 2.2, -1, 1);
        c.boost = local[0] > 0 && Math.abs(yawErr) < 0.5 && Math.abs(pitchErr) < 0.55;
        c.jump = me.pos[2] < 220 && me.vel[2] < 460;
      }
      return {
        controls: c,
        intent: {
          role: "attack",
          label: `${prefix}Aerial z=${Math.round(intercept[2])}`,
          target_pos: intercept,
          aim_point: oppGoal,
          planned_path: [me.pos, intercept],
          predicted_ball: pred,
        },
      };
    }

    // Ground predictive strike lined up behind ball toward opponent net
    const toGoal = norm2D(sub(oppGoal, intercept));
    const behind = isKickoff ? 12 : clamp(dist2D(me.pos, intercept) * 0.24, 90, 460);
    let target = clampField(sub(intercept, scale(toGoal, behind)));
    let via: Vec3 | undefined;
    let role: "kickoff" | "attack" | "defend" = "attack";
    let label = `${prefix}Strike @ ${interceptT.toFixed(1)}s`;

    if (isKickoff) {
      role = "kickoff";
      label = `${prefix}Fast kickoff`;
      target = [obs.ball.pos[0], obs.ball.pos[1] - ySign * 42, 20];
    } else if (wrongSide) {
      role = "defend";
      label = `${prefix}Wide shadow rotate`;
      const side = me.pos[0] >= obs.ball.pos[0] ? 1 : -1;
      via = clampField([obs.ball.pos[0] + side * 740, obs.ball.pos[1] - ySign * 650, 20]);
      target = clampField([myGoal[0], myGoal[1] + ySign * 480, 20]);
    }

    const c = driveTo(me, via ?? target, true, false, obs.ball.pos);
    const ang = steerAngleTo(me, via ?? target);

    if (this.flipTicks > 0) {
      this.flipTicks--;
      c.pitch = -1;
      c.jump = this.flipTicks === 4 || this.flipTicks === 1;
      c.boost = false;
    } else if (
      me.on_ground &&
      role === "attack" &&
      !wrongSide &&
      dist2D(me.pos, obs.ball.pos) < 350 &&
      obs.ball.pos[2] < 185 &&
      Math.abs(ang) < 0.2 &&
      len2D(me.vel) > 780
    ) {
      this.flipTicks = 5;
      c.jump = true;
      c.pitch = -1;
      label = `${prefix}Power flip strike!`;
    }

    return {
      controls: c,
      intent: {
        role,
        label,
        target_pos: target,
        aim_point: oppGoal,
        planned_path: buildArcPath(me.pos, target, via),
        predicted_ball: pred,
      },
    };
  }
}

export const bot = new AeroTacticianBot();
