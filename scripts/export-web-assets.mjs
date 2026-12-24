#!/usr/bin/env node
/**
 * Exports all browser-runnable bot bundles, source files, leaderboard JSON, and sample replays
 * into `web/public/` so `rocket-bench` runs 100% standalone in any browser / static host
 * (GitHub Pages, Cloudflare Pages, Vercel, or `vite preview`) with ZERO backend server!
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ESBUILD_BIN = path.join(REPO_ROOT, "web/node_modules/.bin/esbuild");

function writeBotBundle(srcPath, destPath) {
  if (fs.existsSync(ESBUILD_BIN)) {
    // Minify exported browser bot bundle (preserves global `var RocketBotModule = ...`)
    execFileSync(ESBUILD_BIN, [srcPath, "--minify", "--target=es2020", `--outfile=${destPath}`], {
      stdio: "pipe",
    });
  } else {
    fs.copyFileSync(srcPath, destPath);
  }
}
const BOTS_DIR = path.join(REPO_ROOT, "bots");
const SDK_DIST_DIR = path.join(REPO_ROOT, "sdk/ts/dist");
const SDK_SRC_DIR = path.join(REPO_ROOT, "sdk/ts/src/bots");
const REPLAYS_DIR = path.join(REPO_ROOT, "replays");

const PUB_DIR = path.join(REPO_ROOT, "web/public");
const PUB_BOTS_DIR = path.join(PUB_DIR, "bots");
const PUB_BOT_SRC_DIR = path.join(PUB_DIR, "bots/src");
const PUB_DATA_DIR = path.join(PUB_DIR, "data");
const PUB_REPLAYS_DIR = path.join(PUB_DIR, "replays");

fs.mkdirSync(PUB_BOTS_DIR, { recursive: true });
fs.mkdirSync(PUB_BOT_SRC_DIR, { recursive: true });
fs.mkdirSync(PUB_DATA_DIR, { recursive: true });
fs.mkdirSync(PUB_REPLAYS_DIR, { recursive: true });

const safeSlug = (id) => id.replace(/[^a-zA-Z0-9._-]/g, "_");

const catalog = [];

// 1. Export all registered bots from `bots/*/manifest.json`
if (fs.existsSync(BOTS_DIR)) {
  for (const entry of fs.readdirSync(BOTS_DIR).sort()) {
    const dir = path.join(BOTS_DIR, entry);
    const manifestPath = path.join(dir, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const bundleSrc = path.join(dir, manifest.entry_path || "dist/bot.js");
    if (!fs.existsSync(bundleSrc)) continue;

    const slug = safeSlug(manifest.bot_id);
    writeBotBundle(bundleSrc, path.join(PUB_BOTS_DIR, `${slug}.js`));

    let sourceUrl = null;
    let language = "ts";
    if (manifest.source_path) {
      const sp = path.join(dir, manifest.source_path);
      if (fs.existsSync(sp)) {
        language = path.extname(sp).replace(/^\./, "") || "ts";
        fs.copyFileSync(sp, path.join(PUB_BOT_SRC_DIR, `${slug}.txt`));
        sourceUrl = `/bots/src/${slug}.txt`;
      }
    }

    catalog.push({
      bot_id: manifest.bot_id,
      display_name: manifest.display_name || manifest.bot_id,
      runtime: manifest.runtime || "quickjs",
      bundle_url: `/bots/${slug}.js`,
      source_url: sourceUrl,
      language,
      runnable_in_browser: true,
      tier: manifest.bot_id.startsWith("pro-") ? "pro" : "eval",
      author_model: manifest.author_model || null,
      summary: manifest.summary || "",
      manifest,
    });
  }
}

// 2. Export SDK sample JS bots (`js:striker`, `js:shadow_keeper`)
const sdkBuiltins = [
  {
    bot_id: "js:striker",
    bundle: path.join(SDK_DIST_DIR, "striker.js"),
    source: path.join(SDK_SRC_DIR, "striker.ts"),
    summary: "3v3-aware predictive TypeScript striker baseline with 1st/2nd/3rd-man rotation.",
  },
  {
    bot_id: "js:shadow_keeper",
    bundle: path.join(SDK_DIST_DIR, "shadow_keeper.js"),
    source: path.join(SDK_SRC_DIR, "shadow_keeper.ts"),
    summary: "Defensive shadow-keeping TypeScript baseline prioritizing backpost protection and clears.",
  },
];

for (const b of sdkBuiltins) {
  if (!fs.existsSync(b.bundle)) continue;
  const slug = safeSlug(b.bot_id);
  writeBotBundle(b.bundle, path.join(PUB_BOTS_DIR, `${slug}.js`));
  let sourceUrl = null;
  if (fs.existsSync(b.source)) {
    fs.copyFileSync(b.source, path.join(PUB_BOT_SRC_DIR, `${slug}.txt`));
    sourceUrl = `/bots/src/${slug}.txt`;
  }
  catalog.push({
    bot_id: b.bot_id,
    display_name: b.bot_id,
    runtime: "quickjs",
    bundle_url: `/bots/${slug}.js`,
    source_url: sourceUrl,
    language: "ts",
    runnable_in_browser: true,
    tier: "baseline",
    author_model: null,
    summary: b.summary,
    manifest: null,
  });
}

// 3. Export native Rust source file so Bot Inspector can inspect `native:*` entries purely statically!
const nativeSrcPath = path.join(REPO_ROOT, "crates/runtime/src/native_bots.rs");
if (fs.existsSync(nativeSrcPath)) {
  fs.copyFileSync(nativeSrcPath, path.join(PUB_BOT_SRC_DIR, "native_bots.txt"));
}
for (const nativeId of ["native:aerial", "native:striker", "native:goalkeeper", "native:chaser"]) {
  catalog.push({
    bot_id: nativeId,
    display_name: nativeId,
    runtime: "native",
    bundle_url: null,
    source_url: "/bots/src/native_bots.txt",
    language: "rs",
    runnable_in_browser: false,
    tier: "native",
    author_model: null,
    summary: "Native Rust benchmark baseline (evaluated in tournament replays).",
    manifest: null,
  });
}

// Put flagship frontier LLM bots + pro bots first for default showcase & dropdown order
const orderScore = (b) => {
  if (b.bot_id === "gemini-preview-xhigh") return 0;
  if (b.bot_id === "claude-opus-5-5") return 1;
  if (b.bot_id === "pro-air-striker") return 2;
  if (b.bot_id === "pro-grand-tactician") return 3;
  if (b.bot_id === "pro-flick-enforcer") return 4;
  if (b.runnable_in_browser && b.tier === "eval") return 5;
  if (b.runnable_in_browser) return 6;
  return 7;
};
catalog.sort((a, b) => orderScore(a) - orderScore(b) || a.bot_id.localeCompare(b.bot_id));

fs.writeFileSync(path.join(PUB_BOTS_DIR, "catalog.json"), JSON.stringify(catalog, null, 2));

// Remove bundles and sources of bots that were renamed or deleted since the last export.
const live = new Set(catalog.flatMap((c) => [c.bundle_url, c.source_url]).filter(Boolean));
for (const [dir, url, ext] of [
  [PUB_BOTS_DIR, "/bots/", ".js"],
  [PUB_BOT_SRC_DIR, "/bots/src/", ".txt"],
]) {
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith(ext) && !live.has(url + f)) fs.unlinkSync(path.join(dir, f));
  }
}

// 4. Export leaderboard JSON
const lbPath = path.join(REPLAYS_DIR, "leaderboard.json");
if (fs.existsSync(lbPath)) {
  fs.copyFileSync(lbPath, path.join(PUB_DATA_DIR, "leaderboard.json"));
}

// 5. Export top 12 recent replays (with pro matchups prioritized) for static browser playback
const replaySummaries = [];
const knownBots = new Set(catalog.map((c) => c.bot_id));
if (fs.existsSync(REPLAYS_DIR)) {
  const files = fs
    .readdirSync(REPLAYS_DIR)
    .filter((f) => f.endsWith(".rsim.gz"))
    .map((f) => {
      const full = path.join(REPLAYS_DIR, f);
      return { f, full, mtime: fs.statSync(full).mtimeMs, size: fs.statSync(full).size };
    })
    .sort((a, b) => {
      const aFlag = a.f.includes("gemini-preview") || a.f.includes("claude-opus") ? 2 : a.f.includes("pro-") ? 1 : 0;
      const bFlag = b.f.includes("gemini-preview") || b.f.includes("claude-opus") ? 2 : b.f.includes("pro-") ? 1 : 0;
      return bFlag - aFlag || b.mtime - a.mtime;
    });

  // Clean stale non-frontier copies in web/public/replays (preserve curated frontier_*.rsim.gz)
  for (const old of fs.readdirSync(PUB_REPLAYS_DIR)) {
    if (old.endsWith(".rsim.gz") && !old.startsWith("frontier_")) {
      fs.unlinkSync(path.join(PUB_REPLAYS_DIR, old));
    }
  }

  // Keep curated frontier showcase replays at the top of replays.json
  for (const f of fs.readdirSync(PUB_REPLAYS_DIR).filter((x) => x.startsWith("frontier_") && x.endsWith(".rsim.gz")).sort()) {
    try {
      const full = path.join(PUB_REPLAYS_DIR, f);
      const rep = JSON.parse(zlib.gunzipSync(fs.readFileSync(full)).toString("utf8"));
      replaySummaries.push({
        match_id: rep.header.match_id,
        created_at: rep.header.created_at,
        blue_bot: rep.header.blue_bot,
        orange_bot: rep.header.orange_bot,
        score_blue: rep.header.final_score_blue,
        score_orange: rep.header.final_score_orange,
        winner: rep.header.winner,
        duration_secs: rep.header.duration_secs,
        file_name: f,
        size_bytes: fs.statSync(full).size,
      });
    } catch {
      // skip corrupt
    }
  }
  const frontierCount = replaySummaries.length;

  for (const item of files) {
    if (replaySummaries.length >= frontierCount + 12) break;
    try {
      const raw = zlib.gunzipSync(fs.readFileSync(item.full));
      const rep = JSON.parse(raw.toString("utf8"));
      if (!knownBots.has(rep.header.blue_bot) || !knownBots.has(rep.header.orange_bot)) continue;
      fs.copyFileSync(item.full, path.join(PUB_REPLAYS_DIR, item.f));
      replaySummaries.push({
        match_id: rep.header.match_id,
        created_at: rep.header.created_at,
        blue_bot: rep.header.blue_bot,
        orange_bot: rep.header.orange_bot,
        score_blue: rep.header.final_score_blue,
        score_orange: rep.header.final_score_orange,
        winner: rep.header.winner,
        duration_secs: rep.header.duration_secs,
        file_name: item.f,
        size_bytes: item.size,
      });
    } catch {
      // skip corrupt
    }
  }
  if (replaySummaries.length > 0) {
    fs.writeFileSync(path.join(PUB_DATA_DIR, "replays.json"), JSON.stringify(replaySummaries, null, 2));
  }
}

console.log(
  `Exported ${catalog.filter((c) => c.runnable_in_browser).length} browser-runnable bots` +
    (replaySummaries.length > 0 ? `, ${replaySummaries.length} static replays, and leaderboard.json` : "") +
    ` -> web/public/`
);
