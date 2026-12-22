import fs from "node:fs";
import { buildEvalSystemPrompt } from "./prompt";
import { AgentMessage, ProviderKind, callModelTurn, estimateCostUsd } from "./providers";
import {
  createWorkspace,
  notifyServerReload,
  readSdkDocs,
  runCalibrate,
  runGauntletJson,
  runSparMatchJson,
  writeAndCompileBot,
} from "./tools";

function parseArgs(argv: string[]) {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        out[k] = next;
        i++;
      } else {
        out[k] = "true";
      }
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const provider = (args.provider || "demo") as ProviderKind;
  const model = args.model || (provider === "demo" ? "demo-agent-v2" : "gpt-4o");
  const botName = args.name || `${provider}-${model.split("/").pop()}`;
  const maxTurns = Number(args.turns || 12);
  const skipCalibrate = args["no-calibrate"] === "true";

  const ws = createWorkspace(botName);
  const startedAt = Date.now();
  let totalIn = 0;
  let totalOut = 0;
  let submittedSummary = "";
  let turnsUsed = 0;
  const trace: unknown[] = [];

  const messages: AgentMessage[] = [
    { role: "system", content: buildEvalSystemPrompt(maxTurns) },
    {
      role: "user",
      content: `Build and optimize a 3v3 rocket-bench bot named "${ws.botId}". You have ${maxTurns} turns. Start by reading the SDK, iteratively testing on the Solo Gauntlet and 3v3 sparring matches, and finish with submit_bot.`,
    },
  ];

  console.log(`\n=== rocket-bench LLM Eval ===`);
  console.log(`Bot ID:   ${ws.botId}`);
  console.log(`Provider: ${provider} | Model: ${model} | Max turns: ${maxTurns}\n`);

  for (let turn = 0; turn < maxTurns; turn++) {
    turnsUsed = turn + 1;
    const res = await callModelTurn(provider, model, messages, turn);
    totalIn += res.inputTokens;
    totalOut += res.outputTokens;

    console.log(`[Turn ${turnsUsed}/${maxTurns}] ${res.text.slice(0, 140)}`);
    messages.push({ role: "assistant", content: res.text, toolCalls: res.toolCalls });

    if (res.toolCalls.length === 0) {
      messages.push({
        role: "user",
        content: "Use your tools (`write_bot`, `run_gauntlet`, `spar_match`, or `submit_bot`) to proceed.",
      });
      continue;
    }

    let submitted = false;
    for (const tc of res.toolCalls) {
      let toolResult: unknown;
      if (tc.name === "read_sdk") {
        toolResult = readSdkDocs();
      } else if (tc.name === "write_bot") {
        const code = String(tc.args.code ?? "");
        toolResult = await writeAndCompileBot(ws, code);
        console.log(`  -> write_bot: ${JSON.stringify(toolResult)}`);
      } else if (tc.name === "run_gauntlet") {
        toolResult = runGauntletJson(ws.bundlePath);
        const g = toolResult as { total_score?: number; categories?: Record<string, number> };
        console.log(
          `  -> run_gauntlet: ${g.total_score ?? "?"}/100 (${JSON.stringify(g.categories ?? {})})`
        );
      } else if (tc.name === "spar_match") {
        const opp = String(tc.args.opponent || "native:striker");
        const seed = Number(tc.args.seed || 42);
        toolResult = runSparMatchJson(ws.bundlePath, opp, seed, 60);
        const d = toolResult as {
          score_blue?: number;
          score_orange?: number;
          stats?: { blue?: { double_commit_pct?: number; avg_boost?: number } };
        };
        console.log(
          `  -> spar_match vs ${opp}: ${d.score_blue}-${d.score_orange} (DC ${d.stats?.blue?.double_commit_pct?.toFixed(1)}%, boost ${d.stats?.blue?.avg_boost?.toFixed(0)})`
        );
      } else if (tc.name === "submit_bot") {
        submittedSummary = String(tc.args.summary || "Submitted bot");
        toolResult = { submitted: true, bot_id: ws.botId };
        submitted = true;
        console.log(`  -> submit_bot: "${submittedSummary}"`);
      } else {
        toolResult = { error: `Unknown tool: ${tc.name}` };
      }

      const serialized =
        typeof toolResult === "string" ? toolResult : JSON.stringify(toolResult, null, 2);
      trace.push({ turn: turnsUsed, tool: tc.name, args: tc.name === "write_bot" ? "<code omitted>" : tc.args, result: toolResult });
      messages.push({
        role: "tool",
        toolCallId: tc.id,
        toolName: tc.name,
        content: serialized.slice(0, 14000),
      });
    }

    if (submitted) break;
  }

  if (!fs.existsSync(ws.bundlePath)) {
    throw new Error("Eval ended without producing a compiled bot bundle.");
  }

  // Final authoritative Solo Gauntlet run
  const finalGauntlet = runGauntletJson(ws.bundlePath) as {
    total_score: number;
    categories: Record<string, number>;
    avg_step_us: number;
  };
  const costUsd = estimateCostUsd(model, totalIn, totalOut);

  const manifest = {
    bot_id: ws.botId,
    display_name: ws.botId,
    runtime: "quickjs",
    entry_path: "dist/bot.js",
    source_path: "bot.ts",
    author_model: model,
    provider,
    created_at: new Date().toISOString(),
    eval_turns: turnsUsed,
    input_tokens: totalIn,
    output_tokens: totalOut,
    estimated_cost_usd: Number(costUsd.toFixed(4)),
    summary: submittedSummary || `Evaluated ${model} bot`,
    gauntlet_score: finalGauntlet.total_score,
    gauntlet_categories: finalGauntlet.categories,
  };

  fs.writeFileSync(ws.manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  fs.writeFileSync(
    ws.tracePath,
    JSON.stringify(
      {
        manifest,
        wall_secs: Number(((Date.now() - startedAt) / 1000).toFixed(2)),
        trace,
      },
      null,
      2
    ),
    "utf8"
  );

  console.log(`\nSaved bot manifest -> ${ws.manifestPath}`);
  console.log(
    `Final Gauntlet: ${finalGauntlet.total_score.toFixed(1)}/100 | Tokens: ${totalIn} in / ${totalOut} out | Est. Cost: $${costUsd.toFixed(4)}`
  );

  if (!skipCalibrate) {
    console.log("\nRunning 3v3 Elo Calibration against Arena ladder...");
    const calOut = runCalibrate(ws.manifestPath, 90);
    console.log(calOut.trim());
    const reloaded = await notifyServerReload();
    if (reloaded) {
      console.log("Hot-reloaded live arena server (http://127.0.0.1:8080/api/reload)!");
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
