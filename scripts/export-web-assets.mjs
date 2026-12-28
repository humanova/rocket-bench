#!/usr/bin/env node
/**
 * Exports all browser-runnable bot bundles and source files into `web/public/` so `rocket-bench` runs 100% standalone in any browser / static host
 * (GitHub Pages, Cloudflare Pages, Vercel, or `vite preview`) with ZERO backend server!
 * League tables and replays come from scripts/export-leagues.py.
 */
import fs from "node:fs";
import path from "node:path";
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

const PUB_DIR = path.join(REPO_ROOT, "web/public");
const PUB_BOTS_DIR = path.join(PUB_DIR, "bots");
const PUB_BOT_SRC_DIR = path.join(PUB_DIR, "bots/src");

fs.mkdirSync(PUB_BOTS_DIR, { recursive: true });
fs.mkdirSync(PUB_BOT_SRC_DIR, { recursive: true });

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
  if (b.bot_id === "claude-opus-5-6") return 0;
  if (b.bot_id === "gemini-4-neon-xhigh") return 1;
  if (b.bot_id === "claude-opus-5-5") return 2;
  if (b.bot_id === "pro-air-striker") return 3;
  if (b.bot_id === "pro-grand-tactician") return 4;
  if (b.bot_id === "pro-flick-enforcer") return 5;
  if (b.runnable_in_browser && b.tier === "eval") return 6;
  if (b.runnable_in_browser) return 7;
  return 8;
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

console.log(`Exported ${catalog.filter((c) => c.runnable_in_browser).length} browser-runnable bots -> web/public/`);
