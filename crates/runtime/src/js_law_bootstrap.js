// Runs after law.js: finds the exported law and installs the JSON call bridge.
(() => {
  "use strict";
  const env = globalThis.__rb_env;
  delete globalThis.__rb_env;
  const law = typeof globalThis.law !== "undefined" ? globalThis.law : globalThis;
  if (!law || typeof law.step !== "function") {
    throw new Error("missing export: law.js must define `var law = { step(s) { return { ball: [ax, ay, az] }; } }`");
  }
  globalThis.__rb_law_reset = () => {
    env.setNow(0);
    env.seed(0, 0);
    if (typeof law.reset === "function") law.reset();
  };
  globalThis.__rb_law_step = (json) => JSON.stringify(law.step(JSON.parse(json)) || {});
})();
