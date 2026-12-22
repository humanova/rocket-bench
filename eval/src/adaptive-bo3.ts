import fs from "node:fs";
import path from "node:path";
import { buildPatchPrompt } from "./prompt";
import { ProviderKind, callModelTurn } from "./providers";
import {
  REPLAYS_DIR,
  createWorkspace,
  runSparMatchJson,
  writeAndCompileBot,
} from "./tools";

function parseArgs(argv: string[]) {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      out[argv[i].slice(2)] = argv[i + 1] ?? "true";
      i++;
    }
  }
  return out;
}

/**
 * Adaptive Best-of-3 Series:
 * After each 3v3 game, each bot's backing LLM reads the exact MatchDiagnostics JSON
 * (goals conceded, double-commit %, boost economy) and gets 1 patch turn before the next game!
 */
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const blueId = args.blue || "ts-striker";
  const orangeId = args.orange || "ts-shadow-keeper";
  const blueSrc = args["blue-src"] || path.resolve(import.meta.dirname, "../../sdk/ts/src/bots/striker.ts");
  const orangeSrc =
    args["orange-src"] || path.resolve(import.meta.dirname, "../../sdk/ts/src/bots/shadow_keeper.ts");
  const provider = (args.provider || "demo") as ProviderKind;
  const model = args.model || "demo-patcher";

  const wsBlue = createWorkspace(`${blueId}-bo3`);
  const wsOrange = createWorkspace(`${orangeId}-bo3`);

  const normalizeSdkImports = (src: string) =>
    src
      .replaceAll('from "../types"', 'from "../../sdk/ts/src/types"')
      .replaceAll('from "../math"', 'from "../../sdk/ts/src/math"');

  let blueCode = normalizeSdkImports(fs.readFileSync(blueSrc, "utf8"));
  let orangeCode = normalizeSdkImports(fs.readFileSync(orangeSrc, "utf8"));
  await writeAndCompileBot(wsBlue, blueCode);
  await writeAndCompileBot(wsOrange, orangeCode);

  let winsBlue = 0;
  let winsOrange = 0;
  const games: unknown[] = [];

  console.log(`\n=== Adaptive Best-of-3 Series: ${blueId} vs ${orangeId} ===`);

  for (let game = 1; game <= 3; game++) {
    const outFile = path.join(REPLAYS_DIR, `bo3_g${game}_${blueId}_vs_${orangeId}.rsim.gz`);
    const diag = runSparMatchJson(wsBlue.bundlePath, wsOrange.bundlePath, 900 + game, 90, outFile) as {
      score_blue: number;
      score_orange: number;
      winner?: string;
    };
    if (diag.winner === "blue") winsBlue++;
    else if (diag.winner === "orange") winsOrange++;

    console.log(
      `Game ${game}: ${blueId} ${diag.score_blue} - ${diag.score_orange} ${orangeId} (Series ${winsBlue}-${winsOrange})`
    );
    games.push({ game, replay: path.basename(outFile), diagnostics: diag });

    if (winsBlue >= 2 || winsOrange >= 2 || game === 3) break;

    // 1 Post-Mortem Patch Turn for the losing (or both) bots before the next game
    if (provider !== "demo") {
      for (const [label, oppLabel, ws, code] of [
        [blueId, orangeId, wsBlue, blueCode],
        [orangeId, blueId, wsOrange, orangeCode],
      ] as const) {
        const prompt = buildPatchPrompt(oppLabel, JSON.stringify(diag, null, 2), code);
        const turn = await callModelTurn(
          provider,
          model,
          [{ role: "user", content: prompt }],
          game
        );
        const writeCall = turn.toolCalls.find((tc) => tc.name === "write_bot");
        if (writeCall && typeof writeCall.args.code === "string") {
          const compiled = await writeAndCompileBot(ws, writeCall.args.code);
          if (compiled.ok) {
            if (ws === wsBlue) blueCode = writeCall.args.code;
            else orangeCode = writeCall.args.code;
            console.log(`  [Patch] ${label} patched bot.ts (${compiled.bundleBytes} bytes)`);
          }
        }
      }
    }
  }

  const summaryPath = path.join(REPLAYS_DIR, `bo3_${blueId}_vs_${orangeId}_summary.json`);
  fs.writeFileSync(
    summaryPath,
    JSON.stringify({ blueId, orangeId, winsBlue, winsOrange, games }, null, 2),
    "utf8"
  );
  console.log(`Series complete (${winsBlue}-${winsOrange}). Summary -> ${summaryPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
