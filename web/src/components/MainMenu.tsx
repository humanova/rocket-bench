import React, { useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Film,
  Play,
  Swords,
  Target,
  X,
} from "lucide-react";
import { BotCatalogItem, League, LeaguePair, PhysicsProfile } from "../types";
import { botName } from "../names";
import type { MenuView } from "../navigation";
import { SOLO_TASK_BOT, SOLO_TASKS, SoloTaskId } from "../soloTasks";
import { LeagueBoard } from "./LeagueBoard";
import aerialControlIcon from "../icons/aerial-control.svg";
import crossedWiresIcon from "../icons/crossed-wires.svg";
import crosswindIcon from "../icons/crosswind.svg";
import lunarDriftIcon from "../icons/lunar-drift.svg";
import skyCourierIcon from "../icons/sky-courier.svg";

interface MainMenuProps {
  catalog: BotCatalogItem[];
  wasmReady: boolean;
  leagues: League[];
  /** The open tab: a league id, or SOLO_TAB. */
  tab: string;
  entrantId: string | null;
  view: MenuView;
  onOpenView: (view: MenuView) => void;
  onOpenTab: (tab: string, entrantId: string | null) => void;
  onWatchPair: (pair: LeaguePair) => void;
  assetUrl: (p: string) => string;
  /** Closed, it stays mounted so that it opens where it was left. */
  open: boolean;
  /** What runs behind the menu. */
  playing: { kind: string; title: string };
  onClose: () => void;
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

export const SOLO_TAB = "solo";

const TASK_ICONS: Record<SoloTaskId, string> = {
  "sky-courier": skyCourierIcon,
  "crossed-wires": crossedWiresIcon,
  "aerial-control": aerialControlIcon,
  "lunar-drift": lunarDriftIcon,
  crosswind: crosswindIcon,
};

const REPO_URL = "https://github.com/humanova/rocket-bench";

const byLlm = (b: BotCatalogItem) => b.bot_id.startsWith("gemini-") || b.bot_id.startsWith("claude-");

const BotSelect: React.FC<{
  id: string;
  bots: BotCatalogItem[];
  value: string;
  onChange: (id: string) => void;
}> = ({ id, bots, value, onChange }) => (
  <select id={id} className="form-select" value={value} onChange={(e) => onChange(e.target.value)}>
    {[
      { label: "Written by LLMs", list: bots.filter(byLlm) },
      { label: "Scripts", list: bots.filter((b) => !byLlm(b)) },
    ].map((g) => (
      <optgroup key={g.label} label={g.label}>
        {g.list.map((b) => (
          <option key={b.bot_id} value={b.bot_id}>
            {botName(b.bot_id)}
          </option>
        ))}
      </optgroup>
    ))}
  </select>
);

export const MainMenu: React.FC<MainMenuProps> = React.memo(({
  catalog,
  wasmReady,
  leagues,
  tab,
  entrantId,
  view,
  onOpenView,
  onOpenTab,
  onWatchPair,
  assetUrl,
  open,
  playing,
  onClose,
  onStartCustomMatch,
  onStartGauntlet,
  onStartTask,
  onOpenReplays,
}) => {
  const runnable = catalog.filter((b) => b.runnable_in_browser);
  const defaultBlue = runnable[0]?.bot_id ?? "pro-air-striker";
  const defaultOrange = runnable[1]?.bot_id ?? runnable[0]?.bot_id ?? "pro-grand-tactician";

  const [blueBot, setBlueBot] = useState<string | null>(null);
  const [orangeBot, setOrangeBot] = useState<string | null>(null);
  const [teamSize, setTeamSize] = useState<number>(3);
  const [durationSecs, setDurationSecs] = useState<number>(90);
  const [physicsProfile, setPhysicsProfile] = useState<PhysicsProfile>("standard");

  const [gauntletBot, setGauntletBot] = useState<string | null>(null);
  const [gauntletStart, setGauntletStart] = useState<number>(0);

  // The catalog arrives after the first render, so its first bots are the choice until the user makes one
  const effectiveBlue = blueBot ?? defaultBlue;
  const effectiveOrange = orangeBot ?? defaultOrange;
  const effectiveGauntlet = gauntletBot ?? defaultBlue;

  const solo = tab === SOLO_TAB;
  const league = solo ? undefined : (leagues.find((l) => l.id === tab) ?? leagues[0]);
  const [first, second] = league?.entrants.filter((e) => !e.anchor) ?? [];
  const top = league?.pairs.find((p) => p.a === first?.id && p.b === second?.id);

  const close = (
    <button className="btn menu-close" onClick={onClose} title="Close the menu (Esc)" aria-label="Close the menu">
      <X size={16} />
    </button>
  );

  const repo = (
    <a
      className="btn menu-repo"
      href={REPO_URL}
      target="_blank"
      rel="noopener"
      title="Source code on GitHub"
      aria-label="Source code on GitHub"
    >
      <svg width={18} height={18} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
      </svg>
    </a>
  );

  return (
    <div className="menu-overlay" hidden={!open}>
      <div className={`surface menu-card ${view === "home" ? "menu-home" : ""}`}>
        {view === "home" && (
          <>
            <div className="menu-brand">
              <h1 className="menu-logo">rocket-bench</h1>
              {repo}
              {close}
              <p className="menu-tagline">AI agents write bots that compete in rocket soccer and volleyball.</p>
            </div>

            <div className="league-switch seg-group">
              {[...leagues, { id: SOLO_TAB, name: "Solo tasks" }].map((t) => {
                const active = t.id === (league?.id ?? tab);
                return (
                  <button
                    key={t.id}
                    className={`btn ${active ? "active" : ""}`}
                    aria-pressed={active}
                    onClick={() => onOpenTab(t.id, null)}
                  >
                    {t.name}
                  </button>
                );
              })}
            </div>

            {league && (
              <div className="league-body">
                {!entrantId && (
                  <p className="league-about">
                    {league.about} {league.games.toLocaleString("en-US")} {league.id === "volley" ? "rallies" : "matches"},
                    everyone against everyone. Pick a row for its results and code.
                  </p>
                )}
                <LeagueBoard
                  league={league}
                  selectedId={entrantId}
                  onSelect={(id) => onOpenTab(league.id, id)}
                  onWatch={onWatchPair}
                  assetUrl={assetUrl}
                />
              </div>
            )}

            {solo && (
              <div className="league-body">
                <p className="league-about">
                  One car, no opponent. Pick a task to watch {botName(SOLO_TASK_BOT)}&rsquo;s bot do it live in your browser.
                </p>
                <div className="task-list">
                  {SOLO_TASKS.map((t) => (
                    <button key={t.id} className="league-row task-row" onClick={() => onStartTask(t.id)}>
                      <img className="task-icon" src={TASK_ICONS[t.id]} alt="" width={40} height={40} />
                      <span className="task-copy">
                        <span className="league-name">{t.name}</span>
                        <span className="task-about">{t.about}</span>
                      </span>
                      <span className="num league-elo">{t.score}</span>
                      <Play size={13} />
                    </button>
                  ))}
                </div>
                <p className="league-note">
                  Scores are from the real test, one attempt each. The live runs use other courses and drills, except in
                  Aerial control.
                </p>
              </div>
            )}

            <div className="menu-actions">
              {top && !entrantId && (
                <button className="menu-btn primary" onClick={() => onWatchPair(top)}>
                  <span className="menu-btn-icon">
                    <Play size={16} />
                  </span>
                  <span className="menu-btn-copy">
                    <span className="menu-btn-title">Watch the top two</span>
                    <span className="menu-btn-sub">
                      {first.name} vs {second.name}
                    </span>
                  </span>
                </button>
              )}
              <div className="menu-more">
                {league?.id === "soccer" && (
                  <button className="btn pill-outline" onClick={() => onOpenView("matchup")} disabled={runnable.length === 0}>
                    <Swords size={13} /> Set up a match
                  </button>
                )}
                {solo && (
                  <button className="btn pill-outline" onClick={() => onOpenView("gauntlet")} disabled={runnable.length === 0}>
                    <Target size={13} /> Try another bot
                  </button>
                )}
                <button className="btn pill-outline" onClick={onOpenReplays}>
                  <Film size={13} /> All replays
                </button>
              </div>
              <button className="menu-now" onClick={onClose} disabled={!wasmReady && playing.kind === "Live"}>
                <span className="sb-live-dot" />
                <span className="menu-now-copy">
                  <span className="menu-now-kind">Now playing, {playing.kind.toLowerCase()}</span>
                  <span className="menu-now-title">{playing.title}</span>
                </span>
                <span className="menu-now-go">Watch</span>
              </button>
            </div>

            <p className="menu-footer menu-disclaimer">MIT Open Source · Not affiliated with Psyonix or Epic Games.</p>
          </>
        )}

        {view === "matchup" && (
          <>
            <div className="menu-subhead">
              <button className="btn pill-outline" onClick={() => onOpenView("home")}>
                <ArrowLeft size={13} /> Back
              </button>
              <span className="menu-subhead-title">Set up a match</span>
              {close}
            </div>

            <div className="menu-form">
              <div className="form-field">
                <label className="form-label" htmlFor="blue-team">
                  <span className="swatch blue" /> Blue team
                </label>
                <BotSelect id="blue-team" bots={runnable} value={effectiveBlue} onChange={setBlueBot} />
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
                  <ArrowLeftRight size={12} /> Swap sides
                </button>
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="orange-team">
                  <span className="swatch orange" /> Orange team
                </label>
                <BotSelect id="orange-team" bots={runnable} value={effectiveOrange} onChange={setOrangeBot} />
              </div>

              <div className="form-row-2">
                <div className="form-field">
                  <label className="form-label">Players</label>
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
                <label className="form-label">World</label>
                <div className="seg-group" style={{ width: "100%", justifyContent: "space-between" }}>
                  {(
                    [
                      { id: "standard", label: "Normal", tip: "Standard gravity (−650 uu/s²)" },
                      { id: "lunar_drift", label: "Low gravity", tip: "Low gravity (−240 uu/s², 0.37× standard), slippery turf, lively 0.88 bounce" },
                      { id: "crosswind_gale", label: "Crosswind", tip: "Sideways wind (+290 uu/s² along X), heavy gravity (−780 uu/s², 1.2× standard), high drag" },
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
                <Play size={14} /> Start the match
              </button>
            </div>
          </>
        )}

        {view === "gauntlet" && (
          <>
            <div className="menu-subhead">
              <button className="btn pill-outline" onClick={() => onOpenView("home")}>
                <ArrowLeft size={13} /> Back
              </button>
              <span className="menu-subhead-title">Aerial control</span>
              {close}
            </div>

            <div className="menu-form">
              <p className="menu-tagline" style={{ marginTop: 0 }}>
                Watch any bot try the 20 drills: open goals, moving balls, saves and aerials.
              </p>

              <div className="form-field">
                <label className="form-label" htmlFor="drill-bot">
                  Bot
                </label>
                <BotSelect id="drill-bot" bots={runnable} value={effectiveGauntlet} onChange={setGauntletBot} />
              </div>

              <div className="form-field">
                <label className="form-label">Start with</label>
                <div className="gauntlet-cat-grid">
                  {[
                    { label: "Open goals", idx: 0 },
                    { label: "Moving balls", idx: 5 },
                    { label: "Saves", idx: 10 },
                    { label: "Aerials", idx: 15 },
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
