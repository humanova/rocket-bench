import { TOOL_SCHEMAS } from "./tools";

export type ProviderKind = "openai" | "openrouter" | "anthropic" | "gemini" | "demo";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AgentMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
}

export interface ModelTurnResult {
  text: string;
  toolCalls: ToolCall[];
  inputTokens: number;
  outputTokens: number;
}

/**
 * Rough per-1M token cost estimates for transparent benchmark reporting.
 */
export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const m = model.toLowerCase();
  let inRate = 2.0;
  let outRate = 8.0;
  if (m.includes("opus")) {
    inRate = 15.0;
    outRate = 75.0;
  } else if (m.includes("sonnet")) {
    inRate = 3.0;
    outRate = 15.0;
  } else if (m.includes("haiku") || m.includes("mini") || m.includes("flash")) {
    inRate = 0.4;
    outRate = 1.6;
  } else if (m.includes("deepseek")) {
    inRate = 0.3;
    outRate = 1.1;
  } else if (m.includes("demo")) {
    return 0;
  }
  return (inputTokens / 1_000_000) * inRate + (outputTokens / 1_000_000) * outRate;
}

// Built-in zero-cost demo agent bot that solves Open-Net, Moving Intercepts, Saves, AND Aerials + 3v3 rotation!
const DEMO_BOT_V1 = `import { ARENA, BotObservation, BotStepOutput, RocketBot, Vec3, neutralControls } from "../../sdk/ts/src/types";
import { attackGoalPos, clamp, dist2D, len2D, norm2D, ownGoalPos, predictBall, scale, steerAngleTo, sub } from "../../sdk/ts/src/math";

class DemoV1 implements RocketBot {
  name = "demo-v1";
  step(obs: BotObservation): BotStepOutput {
    const me = obs.cars.find((c) => c.id === obs.my_car_id);
    if (!me || me.is_demoed) return { controls: neutralControls(), intent: { role: "recover", label: "Respawning" } };
    const oppGoal = attackGoalPos(obs.my_team);
    const pred = predictBall(obs.ball.pos, obs.ball.vel, 18, 0.1);
    const dir = norm2D(sub(oppGoal, obs.ball.pos));
    const target: Vec3 = sub(obs.ball.pos, scale(dir, 140));
    const ang = steerAngleTo(me, target);
    const controls = neutralControls();
    controls.throttle = 1;
    controls.steer = clamp(ang * 2.5, -1, 1);
    controls.boost = me.on_ground && Math.abs(ang) < 0.25;
    return {
      controls,
      intent: { role: "attack", label: "Basic strike", target_pos: target, aim_point: oppGoal, planned_path: [me.pos, target], predicted_ball: pred }
    };
  }
}
export const bot = new DemoV1();
`;

const DEMO_BOT_V2 = `import { ARENA, BotObservation, BotStepOutput, CarControls, CarSnapshot, RocketBot, Vec3, neutralControls } from "../../sdk/ts/src/types";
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
          label: \`\${prefix}Aerial z=\${Math.round(intercept[2])}\`,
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
    let label = \`\${prefix}Strike @ \${interceptT.toFixed(1)}s\`;

    if (isKickoff) {
      role = "kickoff";
      label = \`\${prefix}Fast kickoff\`;
      target = [obs.ball.pos[0], obs.ball.pos[1] - ySign * 42, 20];
    } else if (wrongSide) {
      role = "defend";
      label = \`\${prefix}Wide shadow rotate\`;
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
      label = \`\${prefix}Power flip strike!\`;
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
`;

export async function callModelTurn(
  provider: ProviderKind,
  model: string,
  messages: AgentMessage[],
  turnIndex: number
): Promise<ModelTurnResult> {
  if (provider === "demo") {
    // Deterministic 5-turn scripted demo showcasing the full eval tool loop at $0 cost
    if (turnIndex === 0) {
      return {
        text: "Let me inspect the TypeScript SDK and math helpers first.",
        toolCalls: [{ id: "tc-0", name: "read_sdk", args: {} }],
        inputTokens: 900,
        outputTokens: 60,
      };
    }
    if (turnIndex === 1) {
      return {
        text: "Writing v1 baseline striker to get initial Gauntlet & 3v3 diagnostics.",
        toolCalls: [{ id: "tc-1", name: "write_bot", args: { code: DEMO_BOT_V1 } }],
        inputTokens: 2100,
        outputTokens: 480,
      };
    }
    if (turnIndex === 2) {
      return {
        text: "Evaluating v1 on Solo Gauntlet and sparring 3v3 against native:striker.",
        toolCalls: [
          { id: "tc-2a", name: "run_gauntlet", args: {} },
          { id: "tc-2b", name: "spar_match", args: { opponent: "native:striker", seed: 42 } },
        ],
        inputTokens: 2600,
        outputTokens: 90,
      };
    }
    if (turnIndex === 3) {
      return {
        text: "v1 double-commits in 3v3 and misses aerials/lobs. Upgrading to 3-man rotation (1st/2nd/3rd man) + 3D aerial boost intercept + emergency lob saves.",
        toolCalls: [{ id: "tc-3", name: "write_bot", args: { code: DEMO_BOT_V2 } }],
        inputTokens: 3800,
        outputTokens: 1650,
      };
    }
    if (turnIndex === 4) {
      return {
        text: "Verifying v2 on Solo Gauntlet and sparring against native:aerial.",
        toolCalls: [
          { id: "tc-4a", name: "run_gauntlet", args: {} },
          { id: "tc-4b", name: "spar_match", args: { opponent: "native:aerial", seed: 77 } },
        ],
        inputTokens: 5400,
        outputTokens: 95,
      };
    }
    return {
      text: "Submitting v2 aero-tactician bot to the 3v3 Arena calibration ladder.",
      toolCalls: [
        {
          id: "tc-5",
          name: "submit_bot",
          args: {
            summary:
              "3v3 rotation (1st striker, 2nd opposite-wing pass support, 3rd backpost keeper) with predictive 3D aerial boost intercepts and flip power shots.",
          },
        },
      ],
      inputTokens: 6100,
      outputTokens: 110,
    };
  }

  if (provider === "openai" || provider === "openrouter") {
    const apiKey =
      provider === "openrouter" ? process.env.OPENROUTER_API_KEY : process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error(
        `Missing API key env var: ${provider === "openrouter" ? "OPENROUTER_API_KEY" : "OPENAI_API_KEY"}`
      );
    }
    const baseUrl =
      provider === "openrouter"
        ? "https://openrouter.ai/api/v1/chat/completions"
        : `${process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"}/chat/completions`;

    const formatted = messages.map((m) => {
      if (m.role === "assistant" && m.toolCalls?.length) {
        return {
          role: "assistant",
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: { name: tc.name, arguments: JSON.stringify(tc.args) },
          })),
        };
      }
      if (m.role === "tool") {
        return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
      }
      return { role: m.role, content: m.content };
    });

    const res = await fetch(baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: formatted,
        tools: TOOL_SCHEMAS.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.parameters },
        })),
        temperature: 0.2,
      }),
    });
    if (!res.ok) {
      throw new Error(`${provider} API error ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices: Array<{
        message: {
          content?: string;
          tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const msg = data.choices[0]?.message ?? {};
    const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      args: JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>,
    }));
    return {
      text: msg.content ?? "",
      toolCalls,
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    };
  }

  if (provider === "anthropic") {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("Missing ANTHROPIC_API_KEY");
    const system = messages.find((m) => m.role === "system")?.content ?? "";
    const conv: Array<{ role: string; content: unknown }> = [];
    for (const m of messages) {
      if (m.role === "system") continue;
      if (m.role === "assistant") {
        const blocks: unknown[] = [];
        if (m.content) blocks.push({ type: "text", text: m.content });
        for (const tc of m.toolCalls ?? []) {
          blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.args });
        }
        conv.push({ role: "assistant", content: blocks });
      } else if (m.role === "tool") {
        conv.push({
          role: "user",
          content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }],
        });
      } else {
        conv.push({ role: "user", content: m.content });
      }
    }

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 8192,
        system,
        messages: conv,
        tools: TOOL_SCHEMAS.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters,
        })),
      }),
    });
    if (!res.ok) throw new Error(`Anthropic API error ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as {
      content: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = data.content
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("\n");
    const toolCalls: ToolCall[] = data.content
      .filter((b) => b.type === "tool_use")
      .map((b) => ({ id: b.id!, name: b.name!, args: b.input ?? {} }));
    return {
      text,
      toolCalls,
      inputTokens: data.usage?.input_tokens ?? 0,
      outputTokens: data.usage?.output_tokens ?? 0,
    };
  }

  // Gemini native API
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY");
  const system = messages.find((m) => m.role === "system")?.content ?? "";
  const contents: Array<{ role: string; parts: unknown[] }> = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "assistant") {
      const parts: unknown[] = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls ?? []) {
        parts.push({ functionCall: { name: tc.name, args: tc.args } });
      }
      contents.push({ role: "model", parts });
    } else if (m.role === "tool") {
      contents.push({
        role: "user",
        parts: [{ functionResponse: { name: m.toolName, response: { result: m.content } } }],
      });
    } else {
      contents.push({ role: "user", parts: [{ text: m.content }] });
    }
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      tools: [
        {
          functionDeclarations: TOOL_SCHEMAS.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Gemini API error ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; functionCall?: { name: string; args?: Record<string, unknown> } }> };
    }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((p) => typeof p.text === "string")
    .map((p) => p.text!)
    .join("\n");
  const toolCalls: ToolCall[] = parts
    .filter((p) => p.functionCall)
    .map((p, idx) => ({
      id: `gem-${turnIndex}-${idx}`,
      name: p.functionCall!.name,
      args: p.functionCall!.args ?? {},
    }));
  return {
    text,
    toolCalls,
    inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
  };
}
