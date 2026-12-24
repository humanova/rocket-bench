import React, { useEffect, useState } from "react";
import { ArrowLeft, Check, ChevronRight, Code2, Copy } from "lucide-react";
import { BotCatalogItem, BotSourceResponse, LeaderboardEntry } from "../types";

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  catalog: BotCatalogItem[];
  selectedBotId: string | null;
  onSelectBot: (botId: string | null) => void;
  onWatchBotGauntlet?: (botId: string) => void;
}

function gauntletTone(score: number): string {
  if (score >= 70) return "heat-high";
  if (score >= 45) return "heat-mid";
  if (score >= 25) return "heat-low";
  return "heat-poor";
}

function dcTone(dc: number): string {
  if (dc <= 5) return "dc-good";
  if (dc <= 15) return "dc-warn";
  return "dc-bad";
}

function formatCost(usd?: number): string {
  if (usd == null) return "—";
  if (usd === 0) return "$0.00";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

function runtimeShort(rt: string): string {
  if (rt === "quickjs") return "TS/JS";
  if (rt === "wasm") return "WASM";
  return "NATIVE";
}

export const LeaderboardPanel: React.FC<LeaderboardPanelProps> = ({
  entries,
  catalog,
  selectedBotId,
  onSelectBot,
  onWatchBotGauntlet,
}) => {
  const selected = selectedBotId ? entries.find((e) => e.bot_id === selectedBotId) ?? null : null;
  const catalogEntry = selectedBotId ? catalog.find((c) => c.bot_id === selectedBotId) ?? null : null;
  const [sourceData, setSourceData] = useState<BotSourceResponse | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!selectedBotId) {
      setSourceData(null);
      return;
    }
    let cancelled = false;
    setLoadingSource(true);
    setSourceData(null);
    setCopied(false);

    const load = async () => {
      // Prefer static exported source file so 100% client-side / static deploys work without a server
      if (catalogEntry?.source_url) {
        try {
          const srcUrl = catalogEntry.source_url.startsWith("http")
            ? catalogEntry.source_url
            : `${import.meta.env.BASE_URL}${catalogEntry.source_url.replace(/^\/+/, "")}`;
          const res = await fetch(srcUrl);
          if (res.ok) {
            const text = await res.text();
            if (!cancelled) {
              setSourceData({
                bot_id: selectedBotId,
                runtime: catalogEntry.runtime,
                language: catalogEntry.language,
                source: text,
                manifest: catalogEntry.manifest ?? undefined,
              });
              setLoadingSource(false);
            }
            return;
          }
        } catch {
          // fall through to API fallback
        }
      }

      try {
        const res = await fetch(`/api/bots/${encodeURIComponent(selectedBotId)}/source`);
        const data = res.ok ? ((await res.json()) as BotSourceResponse) : null;
        if (!cancelled) {
          setSourceData(data);
          setLoadingSource(false);
        }
      } catch {
        if (!cancelled) setLoadingSource(false);
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [selectedBotId, catalogEntry]);

  const handleCopy = () => {
    if (!sourceData?.source) return;
    navigator.clipboard?.writeText(sourceData.source).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  if (selected) {
    const cats = selected.gauntlet_categories ?? sourceData?.manifest?.gauntlet_categories;
    const summary = selected.summary ?? sourceData?.manifest?.summary;
    const authorModel = selected.author_model ?? sourceData?.manifest?.author_model;
    const evalTurns = selected.eval_turns ?? sourceData?.manifest?.eval_turns;
    const costUsd = selected.estimated_cost_usd ?? sourceData?.manifest?.estimated_cost_usd;
    const gf = selected.goals_for;
    const ga = selected.goals_against;
    const gd = gf - ga;

    const categoryRows: Array<{ label: string; value: number }> = cats
      ? [
          { label: "Open-Net Shots", value: cats.open_net },
          { label: "Moving Intercept", value: cats.moving_intercept },
          { label: "Goalkeeper Saves", value: cats.goalkeeper },
          { label: "Aerial Intercepts", value: cats.aerial },
        ]
      : [];

    return (
      <div className="bot-detail">
        <div className="bot-detail-nav">
          <button className="btn pill-outline" onClick={() => onSelectBot(null)}>
            <ArrowLeft size={13} /> All Bots
          </button>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {catalogEntry?.runnable_in_browser && onWatchBotGauntlet && (
              <button
                className="btn active-blue"
                style={{ fontSize: 11, padding: "4px 9px" }}
                onClick={() => onWatchBotGauntlet(selected.bot_id)}
              >
                Watch Live Gauntlet
              </button>
            )}
            <span className="rt-badge">{runtimeShort(selected.runtime)}</span>
          </div>
        </div>

        <div className="bot-detail-head">
          <div className="bot-detail-title">{selected.bot_id}</div>
          {authorModel && (
            <div className="bot-detail-meta">
              <span>{authorModel}</span>
              {evalTurns != null && <span>· {evalTurns} turns</span>}
              {costUsd != null && <span>· {formatCost(costUsd)}</span>}
            </div>
          )}
          {summary && <p className="bot-detail-summary">{summary}</p>}
        </div>

        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">3v3 Elo</div>
            <div className="kpi-val">{selected.elo.toFixed(0)}</div>
            <div className="kpi-sub">
              {selected.wins}W–{selected.losses}L{selected.draws > 0 ? `–${selected.draws}D` : ""}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Goal Diff</div>
            <div className={`kpi-val ${gd > 0 ? "pos" : gd < 0 ? "neg" : ""}`}>
              {gd > 0 ? `+${gd}` : gd}
            </div>
            <div className="kpi-sub">
              {gf} GF · {ga} GA
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Double-Commit</div>
            <div className="kpi-val">
              {selected.avg_double_commit_pct != null
                ? `${selected.avg_double_commit_pct.toFixed(1)}%`
                : "—"}
            </div>
            <div className="kpi-sub">3v3 spacing</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Step Time</div>
            <div className="kpi-val">
              {selected.avg_step_us != null ? `${selected.avg_step_us.toFixed(0)}µs` : "—"}
            </div>
            <div className="kpi-sub">500k ops cap</div>
          </div>
        </div>

        <div className="detail-section">
          <div className="detail-section-head">
            <span>Solo Gauntlet (20 Drills)</span>
            <span className="detail-section-score">
              {selected.gauntlet_score != null ? `${selected.gauntlet_score.toFixed(0)} / 100` : "—"}
            </span>
          </div>
          {categoryRows.length > 0 ? (
            <div className="gauntlet-bars">
              {categoryRows.map((row) => (
                <div key={row.label} className="g-bar-row">
                  <div className="g-bar-meta">
                    <span>{row.label}</span>
                    <span className="g-bar-pct">{row.value.toFixed(0)}%</span>
                  </div>
                  <div className="g-bar-track">
                    <div
                      className={`g-bar-fill ${gauntletTone(row.value)}`}
                      style={{ width: `${Math.max(0, Math.min(100, row.value))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="detail-empty">Run tournament or calibrate to compute category splits.</div>
          )}
        </div>

        <div className="detail-section">
          <div className="detail-section-head">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Code2 size={13} /> Bot Source
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {sourceData?.language && (
                <span className="rt-badge">.{sourceData.language}</span>
              )}
              {sourceData?.source && (
                <button className="btn pill-outline code-copy-btn" onClick={handleCopy}>
                  {copied ? <Check size={11} /> : <Copy size={11} />}
                  {copied ? "Copied" : "Copy"}
                </button>
              )}
            </div>
          </div>

          <div className="code-viewer">
            {loadingSource ? (
              <div className="detail-empty">Loading bot source…</div>
            ) : sourceData?.source ? (
              <pre>
                <code>{sourceData.source}</code>
              </pre>
            ) : (
              <div className="detail-empty">Source unavailable for this bot.</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="lb-wrap">
      <div className="lb-subtitle">
        <span>3v3 Elo Ladder · {entries.length} bots</span>
        <span className="lb-hint">Click row for breakdown & code</span>
      </div>

      <table className="lb-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Bot</th>
            <th>Elo</th>
            <th>W–L</th>
            <th title="3v3 double-commit rate (lower is cleaner rotation)">DC%</th>
            <th>Gauntlet</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {entries.map((row, idx) => (
            <tr
              key={row.bot_id}
              className="lb-row-clickable"
              onClick={() => onSelectBot(row.bot_id)}
            >
              <td className="mono-muted">{idx + 1}</td>
              <td>
                <div className="lb-bot-cell">
                  <span className="lb-bot-name">{row.bot_id}</span>
                  <div className="lb-bot-sub">
                    <span className="rt-badge">{runtimeShort(row.runtime)}</span>
                    {row.author_model && (
                      <span className="lb-model-tag">
                        {row.author_model}
                        {row.estimated_cost_usd != null ? ` · ${formatCost(row.estimated_cost_usd)}` : ""}
                      </span>
                    )}
                  </div>
                </div>
              </td>
              <td className="mono-bold">{row.elo.toFixed(0)}</td>
              <td className="mono-cell">
                {row.wins}–{row.losses}
              </td>
              <td>
                {row.avg_double_commit_pct != null ? (
                  <span className={`dc-pill ${dcTone(row.avg_double_commit_pct)}`}>
                    {row.avg_double_commit_pct.toFixed(0)}%
                  </span>
                ) : (
                  <span className="mono-muted">—</span>
                )}
              </td>
              <td>
                {row.gauntlet_score != null ? (
                  <span className={`gauntlet-cell ${gauntletTone(row.gauntlet_score)}`}>
                    {row.gauntlet_score.toFixed(0)}%
                  </span>
                ) : (
                  <span className="mono-muted">—</span>
                )}
              </td>
              <td className="lb-chevron">
                <ChevronRight size={14} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
