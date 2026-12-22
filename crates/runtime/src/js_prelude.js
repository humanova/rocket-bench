// Deterministic host environment installed before any bot code runs.
//
// - Math.random  -> seeded per (match seed, car), reseeded on every reset
// - Date / performance.now -> simulated match time, never the host clock or time zone
(() => {
  "use strict";
  const EPOCH_MS = 1735689600000; // 2025-01-01T00:00:00Z, an arbitrary fixed origin
  let nowMs = 0;
  let s0 = 0x9e3779b9, s1 = 0x243f6a88, s2 = 0xb7e15162, s3 = 1;

  // sfc32: 32-bit integer ops only, so the stream is identical on every platform.
  const next32 = () => {
    const t = (((s0 + s1) | 0) + s3) | 0;
    s3 = (s3 + 1) | 0;
    s0 = s1 ^ (s1 >>> 9);
    s1 = (s2 + (s2 << 3)) | 0;
    s2 = (s2 << 21) | (s2 >>> 11);
    s2 = (s2 + t) | 0;
    return t >>> 0;
  };
  const seed = (a, b) => {
    s0 = 0x9e3779b9 ^ (a | 0);
    s1 = 0x243f6a88 ^ (b | 0);
    s2 = 0xb7e15162;
    s3 = 1;
    for (let i = 0; i < 16; i++) next32();
  };
  seed(0, 0);
  Object.defineProperty(Math, "random", {
    value: function random() { return next32() / 4294967296; },
    writable: true, configurable: true,
  });

  const RealDate = Date;
  function SimDate(...args) {
    if (!new.target) return new RealDate(EPOCH_MS + nowMs).toISOString();
    return Reflect.construct(RealDate, args.length ? args : [EPOCH_MS + nowMs], new.target);
  }
  SimDate.prototype = RealDate.prototype;
  SimDate.prototype.constructor = SimDate;
  SimDate.now = () => EPOCH_MS + nowMs;
  SimDate.UTC = RealDate.UTC;
  SimDate.parse = RealDate.parse;
  for (const f of ["Date", "Day", "FullYear", "Hours", "Milliseconds", "Minutes", "Month", "Seconds"]) {
    RealDate.prototype["get" + f] = RealDate.prototype["getUTC" + f];
  }
  RealDate.prototype.getTimezoneOffset = () => 0;
  globalThis.Date = SimDate;
  globalThis.performance = { now: () => nowMs, timeOrigin: EPOCH_MS };

  Object.defineProperty(globalThis, "__rb_env", {
    value: { seed, setNow: (ms) => { nowMs = ms; } },
    configurable: true, enumerable: false,
  });
})();
