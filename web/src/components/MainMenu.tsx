import React, { useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Cpu,
  Film,
  Play,
  Swords,
  Target,
  Trophy,
} from "lucide-react";
import { BotCatalogItem, PhysicsProfile } from "../types";

interface MainMenuProps {
  catalog: BotCatalogItem[];
  wasmReady: boolean;
  liveBlue: string;
  liveOrange: string;
  onWatchShowcase: () => void;
  onStartCustomMatch: (
    blueId: string,
    orangeId: string,
    teamSize: number,
    durationSecs: number,
    physicsProfile: PhysicsProfile
  ) => void;
  onStartGauntlet: (botId: string, startIndex: number) => void;
  onOpenLeaderboard: () => void;
  onOpenReplays: () => void;
}

type MenuView = "home" | "matchup" | "gauntlet";

function tierTag(b: BotCatalogItem): string {
  if (b.bot_id.startsWith("gemini-") || b.bot_id.startsWith("claude-")) return "LLM";
  if (b.tier === "pro") return "PRO";
  if (b.tier === "eval") return "EVAL";
  return "BASE";
}

export const MainMenu: React.FC<MainMenuProps> = React.memo(({
  catalog,
  wasmReady,
  liveBlue,
  liveOrange,
  onWatchShowcase,
  onStartCustomMatch,
  onStartGauntlet,
  onOpenLeaderboard,
  onOpenReplays,
}) => {
  const runnable = catalog.filter((b) => b.runnable_in_browser);
  const defaultBlue = runnable[0]?.bot_id ?? "pro-air-striker";
  const defaultOrange = runnable[1]?.bot_id ?? runnable[0]?.bot_id ?? "pro-grand-tactician";

  const [view, setView] = useState<MenuView>("home");
  const [blueBot, setBlueBot] = useState<string>(defaultBlue);
  const [orangeBot, setOrangeBot] = useState<string>(defaultOrange);
  const [teamSize, setTeamSize] = useState<number>(3);
  const [durationSecs, setDurationSecs] = useState<number>(90);
  const [physicsProfile, setPhysicsProfile] = useState<PhysicsProfile>("standard");

  const [gauntletBot, setGauntletBot] = useState<string>(defaultBlue);
  const [gauntletStart, setGauntletStart] = useState<number>(0);

  // Sync defaults once catalog arrives
  const effectiveBlue = runnable.some((b) => b.bot_id === blueBot) ? blueBot : defaultBlue;
  const effectiveOrange = runnable.some((b) => b.bot_id === orangeBot) ? orangeBot : defaultOrange;
  const effectiveGauntlet = runnable.some((b) => b.bot_id === gauntletBot) ? gauntletBot : defaultBlue;

  return (
    <div className="menu-overlay">
      <div className="surface menu-card">
        {view === "home" && (
          <>
            <div className="menu-brand">
              <div className="menu-brand-row">
                <h1 className="menu-logo">rocket-bench</h1>
                <span className="menu-badge">3V3 · WASM</span>
              </div>
              <p className="menu-tagline">
                Open-source 3D vehicular soccer AI benchmark running live 120 Hz RocketSim physics
                directly in your browser.
              </p>
            </div>

            <div className="menu-actions">
              <button className="menu-btn primary" onClick={onWatchShowcase}>
                <span className="menu-btn-icon">
                  <Play size={16} />
                </span>
                <span className="menu-btn-copy">
                  <span className="menu-btn-title">Watch Live Arena</span>
                  <span className="menu-btn-sub">
                    {liveBlue} vs {liveOrange}
                  </span>
                </span>
              </button>

              <button
                className="menu-btn"
                onClick={() => setView("matchup")}
                disabled={runnable.length === 0}
              >
                <span className="menu-btn-icon">
                  <Swords size={16} />
                </span>
                <span className="menu-btn-copy">
                  <span className="menu-btn-title">Custom Matchup</span>
                  <span className="menu-btn-sub">1v1–3v3 · Standard, Lunar or Crosswind</span>
                </span>
              </button>

              <button
                className="menu-btn"
                onClick={() => setView("gauntlet")}
                disabled={runnable.length === 0}
              >
                <span className="menu-btn-icon">
                  <Target size={16} />
                </span>
                <span className="menu-btn-copy">
                  <span className="menu-btn-title">Live Solo Gauntlet</span>
                  <span className="menu-btn-sub">Watch all 20 shooting, save & aerial drills in 3D</span>
                </span>
              </button>

              <div className="menu-secondary-row">
                <button className="btn pill-outline menu-half-btn" onClick={onOpenLeaderboard}>
                  <Trophy size={13} /> Leaderboard
                </button>
                <button className="btn pill-outline menu-half-btn" onClick={onOpenReplays}>
                  <Film size={13} /> Replays
                </button>
              </div>
            </div>

            <div className="menu-footer">
              <span className="menu-engine-status">
                <Cpu size={12} />
                {wasmReady
                  ? "RocketSim WASM 120Hz · Local Browser Worker"
                  : "Initializing RocketSim WASM…"}
              </span>
              <span className="menu-disclaimer">
                MIT Open Source · Not affiliated with Psyonix or Epic Games.
              </span>
            </div>
          </>
        )}

        {view === "matchup" && (
          <>
            <div className="menu-subhead">
              <button className="btn pill-outline" onClick={() => setView("home")}>
                <ArrowLeft size={13} /> Back
              </button>
              <span className="menu-subhead-title">Custom Matchup</span>
            </div>

            <div className="menu-form">
              <div className="form-field">
                <label className="form-label">
                  <span className="swatch blue" /> Blue Squad
                </label>
                <select
                  className="form-select"
                  value={effectiveBlue}
                  onChange={(e) => setBlueBot(e.target.value)}
                >
                  {runnable.map((b) => (
                    <option key={b.bot_id} value={b.bot_id}>
                      [{tierTag(b)}] {b.bot_id}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: "flex", justifyContent: "center" }}>
                <button
                  className="btn pill-outline"
                  style={{ fontSize: 11, padding: "3px 10px" }}
                  onClick={() => {
                    setBlueBot(effectiveOrange);
                    setOrangeBot(effectiveBlue);
                  }}
                >
                  <ArrowLeftRight size={12} /> Swap Sides
                </button>
              </div>

              <div className="form-field">
                <label className="form-label">
                  <span className="swatch orange" /> Orange Squad
                </label>
                <select
                  className="form-select"
                  value={effectiveOrange}
                  onChange={(e) => setOrangeBot(e.target.value)}
                >
                  {runnable.map((b) => (
                    <option key={b.bot_id} value={b.bot_id}>
                      [{tierTag(b)}] {b.bot_id}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-row-2">
                <div className="form-field">
                  <label className="form-label">Format</label>
                  <div className="seg-group" style={{ width: "100%", justifyContent: "space-between" }}>
                    {[1, 2, 3].map((n) => (
                      <button
                        key={n}
                        className={`btn ${teamSize === n ? "active" : ""}`}
                        style={{ flex: 1, justifyContent: "center" }}
                        onClick={() => setTeamSize(n)}
                      >
                        {n}v{n}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-field">
                  <label className="form-label">Length</label>
                  <div className="seg-group" style={{ width: "100%", justifyContent: "space-between" }}>
                    {[60, 90, 150].map((s) => (
                      <button
                        key={s}
                        className={`btn ${durationSecs === s ? "active" : ""}`}
                        style={{ flex: 1, justifyContent: "center" }}
                        onClick={() => setDurationSecs(s)}
                      >
                        {s}s
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="form-field">
                <label className="form-label">Physics Mode</label>
                <div className="seg-group" style={{ width: "100%", justifyContent: "space-between" }}>
                  {(
                    [
                      { id: "standard", label: "Standard", tip: "Standard gravity (−650 uu/s²)" },
                      { id: "lunar_drift", label: "Lunar Drift", tip: "Low gravity (−240 uu/s², 0.37× standard), slippery turf, lively 0.88 bounce" },
                      { id: "crosswind_gale", label: "3D Crosswind", tip: "Sideways wind (+290 uu/s² along X), heavy gravity (−780 uu/s², 1.2× standard), high drag" },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      className={`btn ${physicsProfile === p.id ? "active" : ""}`}
                      style={{ flex: 1, justifyContent: "center", fontSize: 11.5 }}
                      onClick={() => setPhysicsProfile(p.id)}
                      title={p.tip}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                className="btn active-blue menu-launch-btn"
                onClick={() =>
                  onStartCustomMatch(effectiveBlue, effectiveOrange, teamSize, durationSecs, physicsProfile)
                }
              >
                <Play size={14} /> Launch {teamSize}v{teamSize}
                {physicsProfile === "lunar_drift"
                  ? " · Lunar Drift"
                  : physicsProfile === "crosswind_gale"
                    ? " · 3D Crosswind"
                    : " Match"}
              </button>
            </div>
          </>
        )}

        {view === "gauntlet" && (
          <>
            <div className="menu-subhead">
              <button className="btn pill-outline" onClick={() => setView("home")}>
                <ArrowLeft size={13} /> Back
              </button>
              <span className="menu-subhead-title">Live Solo Gauntlet</span>
            </div>

            <div className="menu-form">
              <p className="menu-tagline" style={{ marginTop: 0 }}>
                Watch any bot attempt all 20 deterministic physics drills live in 3D — Open-Net,
                Moving Intercepts, Goalkeeper Saves, and Aerial Intercepts.
              </p>

              <div className="form-field">
                <label className="form-label">Bot to Test</label>
                <select
                  className="form-select"
                  value={effectiveGauntlet}
                  onChange={(e) => setGauntletBot(e.target.value)}
                >
                  {runnable.map((b) => (
                    <option key={b.bot_id} value={b.bot_id}>
                      [{tierTag(b)}] {b.bot_id}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label className="form-label">Starting Category</label>
                <div className="gauntlet-cat-grid">
                  {[
                    { label: "Open-Net (#1)", idx: 0 },
                    { label: "Moving (#6)", idx: 5 },
                    { label: "Saves (#11)", idx: 10 },
                    { label: "Aerials (#16)", idx: 15 },
                  ].map((c) => (
                    <button
                      key={c.idx}
                      className={`btn pill-outline ${gauntletStart === c.idx ? "active-blue" : ""}`}
                      style={{ justifyContent: "center", fontSize: 11.5 }}
                      onClick={() => setGauntletStart(c.idx)}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                className="btn active-blue menu-launch-btn"
                onClick={() => onStartGauntlet(effectiveGauntlet, gauntletStart)}
              >
                <Target size={14} /> Run Live Gauntlet
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
});
