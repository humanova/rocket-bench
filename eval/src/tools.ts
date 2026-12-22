import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
export const BENCH_BIN = path.join(REPO_ROOT, "target/release/rocket-bench");
export const SDK_TYPES_PATH = path.join(REPO_ROOT, "sdk/ts/src/types.ts");
export const SDK_MATH_PATH = path.join(REPO_ROOT, "sdk/ts/src/math.ts");
export const BOTS_DIR = path.join(REPO_ROOT, "bots");
export const REPLAYS_DIR = path.join(REPO_ROOT, "replays");

export interface EvalWorkspace {
  botId: string;
  dir: string;
  sourcePath: string;
  bundlePath: string;
  manifestPath: string;
  tracePath: string;
}

export function createWorkspace(botId: string): EvalWorkspace {
  const safe = botId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const dir = path.join(BOTS_DIR, safe);
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
  return {
    botId: safe,
    dir,
    sourcePath: path.join(dir, "bot.ts"),
    bundlePath: path.join(dir, "dist", "bot.js"),
    manifestPath: path.join(dir, "manifest.json"),
    tracePath: path.join(dir, "eval_trace.json"),
  };
}

export function readSdkDocs(): string {
  const types = fs.readFileSync(SDK_TYPES_PATH, "utf8");
  const math = fs.readFileSync(SDK_MATH_PATH, "utf8");
  return `// === ../../sdk/ts/src/types.ts ===\n${types}\n\n// === ../../sdk/ts/src/math.ts ===\n${math}`;
}

export async function writeAndCompileBot(
  ws: EvalWorkspace,
  code: string
): Promise<{ ok: boolean; bundleBytes?: number; error?: string }> {
  fs.writeFileSync(ws.sourcePath, code, "utf8");
  try {
    await build({
      entryPoints: [ws.sourcePath],
      bundle: true,
      format: "iife",
      globalName: "RocketBotModule",
      target: "es2020",
      outfile: ws.bundlePath,
      logLevel: "silent",
    });
    const stat = fs.statSync(ws.bundlePath);
    // Quick smoke-check by running 1 gauntlet or load check? Let's verify QuickJS can load it via a 3s match check or return ok!
    return { ok: true, bundleBytes: stat.size };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

export function runGauntletJson(bundlePath: string): Record<string, unknown> {
  if (!fs.existsSync(bundlePath)) {
    return { error: "No compiled bot bundle exists yet. Call write_bot first." };
  }
  const out = execFileSync(BENCH_BIN, ["gauntlet", "--bot", bundlePath, "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(out) as Record<string, unknown>;
}

export function runSparMatchJson(
  bundlePath: string,
  opponentSpec: string,
  seed = 42,
  duration = 60,
  outReplay?: string
): Record<string, unknown> {
  if (!fs.existsSync(bundlePath)) {
    return { error: "No compiled bot bundle exists yet. Call write_bot first." };
  }
  const args = [
    "match",
    "--blue",
    bundlePath,
    "--orange",
    opponentSpec,
    "--team-size",
    "3",
    "--duration",
    String(duration),
    "--seed",
    String(seed),
    "--report-json",
  ];
  if (outReplay) {
    args.push("--out", outReplay);
  }
  const out = execFileSync(BENCH_BIN, args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(out) as Record<string, unknown>;
}

export function runCalibrate(manifestPath: string, duration = 90): string {
  return execFileSync(
    BENCH_BIN,
    [
      "calibrate",
      "--bot",
      manifestPath,
      "--bots-dir",
      BOTS_DIR,
      "--out-dir",
      REPLAYS_DIR,
      "--team-size",
      "3",
      "--duration",
      String(duration),
    ],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    }
  );
}

export async function notifyServerReload(serverUrl = "http://127.0.0.1:8080"): Promise<boolean> {
  try {
    const res = await fetch(`${serverUrl}/api/reload`, { method: "POST" });
    return res.ok;
  } catch {
    return false;
  }
}

export const TOOL_SCHEMAS = [
  {
    name: "read_sdk",
    description: "Read the RocketBench TypeScript SDK types and math helper functions.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "write_bot",
    description:
      "Write your complete TypeScript bot to bot.ts and compile/bundle it for the QuickJS sandbox.",
    parameters: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description:
            "Complete TypeScript source for bot.ts exporting `export const bot: RocketBot = ...`.",
        },
      },
      required: ["code"],
    },
  },
  {
    name: "run_gauntlet",
    description:
      "Run the deterministic 20-drill Solo Calibration Gauntlet (Open-Net, Moving, Goalkeeper, Aerial) on your compiled bot and return exact PASS/FAIL results.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    name: "spar_match",
    description:
      "Run a fast 3v3 sparring match (60s) against a baseline opponent and return structured MatchDiagnostics (score, double_commit_pct, avg_boost, pre-goal snapshots, faults).",
    parameters: {
      type: "object",
      properties: {
        opponent: {
          type: "string",
          enum: [
            "native:chaser",
            "native:striker",
            "native:goalkeeper",
            "native:aerial",
            "sdk/ts/dist/striker.js",
            "sdk/ts/dist/shadow_keeper.js",
          ],
          description: "Baseline opponent to spar against in 3v3.",
        },
        seed: {
          type: "integer",
          description: "Optional deterministic kickoff seed (default 42).",
        },
      },
      required: ["opponent"],
    },
  },
  {
    name: "submit_bot",
    description:
      "Freeze and submit your current compiled bot to the official 3v3 Arena calibration ladder.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "Concise 1-2 sentence summary of your bot's strategy and key mechanics.",
        },
      },
      required: ["summary"],
    },
  },
] as const;
