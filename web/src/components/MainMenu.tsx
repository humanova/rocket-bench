import React, { useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Cpu,
  Film,
  Play,
  Radio,
  Swords,
  Target,
} from "lucide-react";
import { BotCatalogItem, League, LeaguePair, PhysicsProfile } from "../types";
import { SOLO_TASK_BOT, SOLO_TASKS, SoloTaskId } from "../soloTasks";
import { LeagueBoard } from "./LeagueBoard";

interface MainMenuProps {
  catalog: BotCatalogItem[];
  wasmReady: boolean;
  leagues: League[];
  leagueId: string;
  entrantId: string | null;
  onOpenLeague: (leagueId: string, entrantId: string | null) => void;
  onWatchPair: (pair: LeaguePair) => void;
  assetUrl: (p: string) => string;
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
  onStartTask: (task: SoloTaskId) => void;
  onOpenReplays: () => void;
}

type MenuView = "home" | "matchup" | "tasks" | "gauntlet";

function tierTag(b: BotCatalogItem): string {
  if (b.bot_id.startsWith("gemini-") || b.bot_id.startsWith("claude-")) return "LLM";
  if (b.tier === "pro") return "PRO";
  if (b.tier === "eval") return "EVAL";
  return "BASE";
}

export const MainMenu: React.FC<MainMenuProps> = React.memo(({
  catalog,
  wasmReady,
  leagues,
  leagueId,
  entrantId,
  onOpenLeague,
  onWatchPair,
  assetUrl,
  liveBlue,
  liveOrange,
  onWatchShowcase,
  onStartCustomMatch,
  onStartGauntlet,
  onStartTask,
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

  const league = leagues.find((l) => l.id === leagueId) ?? leagues[0];
  const [first, second] = league?.entrants.filter((e) => !e.anchor) ?? [];
  const top = league?.pairs.find((p) => p.a === first?.id && p.b === second?.id);

  return (
    <div className="menu-overlay">
      <div className={`surface menu-card ${view === "home" ? "menu-home" : ""}`}>
        {view === "home" && (
          <>
            <div className="menu-brand">
              <h1 className="menu-logo">rocket-bench</h1>
              <p className="menu-tagline">AI agents write bots that compete in rocket soccer and volleyball.</p>
            </div>

            <div className="league-switch seg-group">
              {leagues.map((l) => (
                <button
                  key={l.id}
                  className={`btn ${l === league ? "active" : ""}`}
                  aria-pressed={l === league}
                  onClick={() => onOpenLeague(l.id, null)}
                >
                  {l.name}
                </button>
              ))}
            </div>

            {league && (
              <div className="league-body">
                {!entrantId && (
                  <p className="league-about">
                    {league.about} {league.games.toLocaleString("en-US")} {league.id === "volley" ? "rallies" : "matches"},
                    everyone against everyone.
                  </p>
                )}
                <LeagueBoard
                  league={league}
                  selectedId={entrantId}
                  onSelect={(id) => onOpenLeague(league.id, id)}
                  onWatch={onWatchPair}
                  assetUrl={assetUrl}
                />
              </div>
            )}

            <div className="menu-actions">
              {top && !entrantId && (
                <button className="menu-btn primary" onClick={() => onWatchPair(top)}>
                  <span className="menu-btn-icon">
                    <Play size={16} />
                  </span>
                  <span className="menu-btn-copy">
                    <span className="menu-btn-title">Watch first against second</span>
                    <span className="menu-btn-sub">
                      {first.name} vs {second.name}
                    </span>
                  </span>
                </button>
              )}
              <div className="menu-more">
                <button className="btn pill-outline" onClick={onWatchShowcase} title={`${liveBlue} vs ${liveOrange}, simulated in this browser`}>
                  <Radio size={13} /> Live match
                </button>
                <button className="btn pill-outline" onClick={() => setView("matchup")} disabled={runnable.length === 0}>
                  <Swords size={13} /> Your matchup
                </button>
                <button className="btn pill-outline" onClick={() => setView("tasks")}>
                  <Target size={13} /> Solo tasks
                </button>
                <button className="btn pill-outline" onClick={onOpenReplays}>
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

        {view === "tasks" && (
          <>
            <div className="menu-subhead">
              <button className="btn pill-outline" onClick={() => setView("home")}>
                <ArrowLeft size={13} /> Back
              </button>
              <span className="menu-subhead-title">Solo tasks</span>
            </div>
            <p className="menu-tagline">
              One car, no opponent. Pick a task to watch the bot of {SOLO_TASK_BOT} do it live in your browser.
            </p>
            <div className="task-list">
              {SOLO_TASKS.map((t) => (
                <button key={t.id} className="league-row task-row" onClick={() => onStartTask(t.id)}>
                  <Play size={13} />
                  <span className="task-copy">
                    <span className="league-name">{t.name}</span>
                    <span className="task-about">{t.about}</span>
                  </span>
                  <span className="num league-elo">{t.score}</span>
                </button>
              ))}
            </div>
            <p className="league-note">
              Scores are from the real test, one attempt each. The live runs use other courses and drills, except in
              Aerial control.
            </p>
            <button className="btn pill-outline" onClick={() => setView("gauntlet")} disabled={runnable.length === 0}>
              <Target size={13} /> Run the Aerial control drills with another bot
            </button>
          </>
        )}

        {view === "gauntlet" && (
          <>
            <div className="menu-subhead">
              <button className="btn pill-outline" onClick={() => setView("tasks")}>
                <ArrowLeft size={13} /> Back
              </button>
              <span className="menu-subhead-title">Aerial control</span>
            </div>

            <div className="menu-form">
              <p className="menu-tagline" style={{ marginTop: 0 }}>
                Watch any bot try the 20 drills: open goals, moving balls, saves and aerials.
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
                <Target size={14} /> Start the drills
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
});
