import React, { useEffect, useState } from "react";
import { ArrowLeft, Check, ChevronRight, Copy, Play } from "lucide-react";
import { League, LeagueEntrant, LeaguePair } from "../types";

/** What the season says about an entrant: its trials if there are several, else the interval of its only one. */
function span(e: LeagueEntrant): [number, number] {
  if (e.interval) return e.interval;
  const elos = e.bots.map((b) => b.elo);
  return [Math.min(...elos), Math.max(...elos)];
}

function spanText(e: LeagueEntrant): string {
  if (e.interval) return `95% interval ${e.interval[0]} to ${e.interval[1]}`;
  if (e.bots.length > 1) return `Bots: ${e.bots.map((b) => b.elo).sort((a, b) => b - a).join(", ")}`;
  return `Elo ${e.elo}`;
}

/** The pairs of an entrant, seen from its side. */
function recordOf(league: League, id: string) {
  return league.pairs
    .filter((p) => p.a === id || p.b === id)
    .map((pair) => {
      const isA = pair.a === id;
      const opponent = league.entrants.find((e) => e.id === (isA ? pair.b : pair.a))!;
      return {
        pair,
        opponent,
        won: isA ? pair.won : pair.games - pair.won,
        score: isA ? pair.score : ([pair.score[1], pair.score[0]] as [number, number]),
      };
    });
}

function winRate(league: League, id: string): string {
  const rows = recordOf(league, id);
  const rate = (100 * rows.reduce((n, r) => n + r.won, 0)) / rows.reduce((n, r) => n + r.pair.games, 0);
  return rate > 99 && rate < 100 ? ">99%" : `${rate.toFixed(0)}%`;
}

const EloScale: React.FC<{ entrant: LeagueEntrant; lo: number; hi: number }> = ({ entrant, lo, hi }) => {
  const at = (elo: number) => `${((elo - lo) / (hi - lo)) * 100}%`;
  const [from, to] = span(entrant);
  return (
    <span className={`elo-scale ${entrant.anchor ? "anchor" : ""}`} data-tip={spanText(entrant)}>
      {ticks(lo, hi).map((t) => (
        <i key={t} className="elo-grid" style={{ left: at(t) }} />
      ))}
      <i className="elo-span" style={{ left: at(from), right: `calc(100% - ${at(to)})` }} />
      {entrant.bots.map((b) => (
        <i key={b.id} className="elo-dot" style={{ left: at(b.elo) }} />
      ))}
    </span>
  );
};

function ticks(lo: number, hi: number): number[] {
  const step = hi - lo > 1000 ? 500 : 200; // The column has room for about five numbers.
  const out = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push(t);
  return out;
}

const Standings: React.FC<{ league: League; onSelect: (id: string) => void }> = ({ league, onSelect }) => {
  const spans = league.entrants.map(span);
  const lo = Math.min(...spans.map((s) => s[0])) - 40;
  const hi = Math.max(...spans.map((s) => s[1])) + 40;
  const single = league.entrants.some((e) => !e.anchor && e.interval);
  let rank = 0;
  return (
    <>
      <div className="league-table" role="table" aria-label={`${league.name} standings`}>
        <div className="league-row league-head" role="row">
          <span role="columnheader">#</span>
          <span role="columnheader">Written by</span>
          <span role="columnheader" className="elo-axis" aria-label="Elo scale">
            {ticks(lo, hi).map((t) => (
              <i key={t} style={{ left: `${((t - lo) / (hi - lo)) * 100}%` }}>
                {t}
              </i>
            ))}
          </span>
          <span role="columnheader" className="num">Elo</span>
          <span role="columnheader" className="num">Wins</span>
          <span />
        </div>
        {league.entrants.map((e) => (
          <button
            key={e.id}
            className={`league-row ${e.anchor ? "anchor" : ""}`}
            role="row"
            onClick={() => onSelect(e.id)}
            aria-label={`${e.name}, Elo ${e.elo}. ${spanText(e)}. Show results`}
          >
            <span className="league-rank">{e.anchor ? "" : ++rank}</span>
            <span className="league-name">{e.name}</span>
            <EloScale entrant={e} lo={lo} hi={hi} />
            <span className="num league-elo">{e.elo}</span>
            <span className="num">{winRate(league, e.id)}</span>
            <ChevronRight size={13} />
          </button>
        ))}
      </div>
      <div className="league-legend">
        <span><i className="elo-dot" /> {single ? "Its squad, with 95% interval" : "One bot of that model; Elo is their mean"}</span>
        <span className="anchor"><i className="elo-dot" /> Fixed opponent, not ranked</span>
      </div>
      <p className="league-note">{league.note}</p>
    </>
  );
};

const Source: React.FC<{ entrant: LeagueEntrant; assetUrl: (p: string) => string }> = ({ entrant, assetUrl }) => {
  const bots = entrant.bots.filter((b) => b.source);
  const [open, setOpen] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const url = bots.find((b) => b.id === open)?.source;

  useEffect(() => {
    if (!url) return;
    let stale = false;
    setCode(null);
    setCopied(false);
    fetch(assetUrl(url))
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(String(res.status)))))
      .catch(() => "// The code could not be loaded.")
      .then((text) => !stale && setCode(text));
    return () => {
      stale = true;
    };
  }, [url, assetUrl]);

  if (bots.length === 0) return null;
  return (
    <div className="league-source">
      <div className="league-source-bar">
        <span>Read the code</span>
        {bots.map((b, i) => (
          <button
            key={b.id}
            className={`btn pill-outline ${open === b.id ? "active" : ""}`}
            onClick={() => setOpen(open === b.id ? null : b.id)}
            aria-expanded={open === b.id}
          >
            {bots.length > 1 ? `Bot ${i + 1} · ${b.elo}` : "Show"}
          </button>
        ))}
        {url && code && (
          <button
            className="btn pill-outline league-copy"
            onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true))}
          >
            {copied ? <Check size={11} /> : <Copy size={11} />} {copied ? "Copied" : "Copy"}
          </button>
        )}
      </div>
      {url && (
        <pre className="code-viewer" ref={(el) => el?.scrollIntoView({ block: "nearest" })}>
          <code>{code ?? "Loading…"}</code>
        </pre>
      )}
    </div>
  );
};

interface LeagueBoardProps {
  league: League;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onWatch: (pair: LeaguePair) => void;
  assetUrl: (p: string) => string;
}

export const LeagueBoard: React.FC<LeagueBoardProps> = ({ league, selectedId, onSelect, onWatch, assetUrl }) => {
  const entrant = league.entrants.find((e) => e.id === selectedId);
  if (!entrant) return <Standings league={league} onSelect={onSelect} />;

  return (
    <div className="league-detail">
      <div className="league-detail-head">
        <button className="btn pill-outline" onClick={() => onSelect(null)}>
          <ArrowLeft size={13} /> Back
        </button>
        <span className="league-detail-name">{entrant.name}</span>
        <span className="num league-elo">{entrant.elo}</span>
      </div>
      {span(entrant)[0] < span(entrant)[1] && <p className="league-note">{spanText(entrant)}</p>}
      <div className="league-table">
        <div className="league-row league-head versus">
          <span>Against</span>
          <span className="versus-bar-head" />
          <span className="num">Won</span>
          <span className="num">Replay</span>
        </div>
        {recordOf(league, entrant.id).map(({ pair, opponent, won, score }) => (
          <div key={opponent.id} className={`league-row versus ${opponent.anchor ? "anchor" : ""}`}>
            <span className="league-name">{opponent.name}</span>
            <span className="versus-bar" aria-hidden="true">
              <i style={{ width: `${(100 * won) / pair.games}%` }} />
            </span>
            <span className="num">
              {won} of {pair.games}
            </span>
            <button
              className="btn pill-outline"
              onClick={() => onWatch(pair)}
              aria-label={`Watch ${entrant.name} against ${opponent.name}, ${score[0]} to ${score[1]}`}
            >
              <Play size={11} /> {score[0]}–{score[1]}
            </button>
          </div>
        ))}
      </div>
      <p className="league-note">
        Points won, a draw counts half. Replays show the start of the season, not a highlight.
      </p>
      <Source key={entrant.id} entrant={entrant} assetUrl={assetUrl} />
    </div>
  );
};
