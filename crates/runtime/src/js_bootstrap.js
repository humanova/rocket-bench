// Runs after the bot source: resolves the exported bot and installs the JSON call bridge.
(() => {
  "use strict";
  const env = globalThis.__rb_env;
  delete globalThis.__rb_env;
  const mod = typeof RocketBotModule !== "undefined" ? RocketBotModule : globalThis;
  const bot = mod && (mod.bot || mod.default || mod);
  if (!bot || typeof bot.step !== "function") {
    throw new Error("missing export: bot.js must define `RocketBotModule.bot.step(obs)` (or a global `step(obs)`)");
  }
  globalThis.__rb_reset = (metaJson, seedLo, seedHi) => {
    env.setNow(0);
    env.seed(seedLo, seedHi);
    if (typeof bot.reset === "function") bot.reset(JSON.parse(metaJson));
  };
  globalThis.__rb_step = (obsJson, nowMs) => {
    env.setNow(nowMs);
    return JSON.stringify(bot.step(JSON.parse(obsJson)) || {});
  };
})();
