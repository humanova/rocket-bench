#!/usr/bin/env python3
"""Draw docs/media/leagues.svg, the chart of both leagues in the README.

  python3 scripts/league-chart.py

Reads web/public/results/leagues.json, so run scripts/export-leagues.py first after a new season.
"""
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[1]
WIDTH, PANEL, ROW, TOP = 1120, 560, 42, 92
LABEL, RIGHT = 170, 80  # Space for the names on the left and the Elo on the right of a panel.
SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif'


def readable(name: str) -> str:
    """claude-opus-5-6 -> Claude Opus 5.6, as in web/src/names.ts."""
    name = re.sub(r"^claude-([a-z]+)-(\d+)-(\d+)$", lambda m: f"Claude {m[1].capitalize()} {m[2]}.{m[3]}", name)
    return re.sub(r"^gemini-(\d+)-neon$", r"Gemini \1 Neon", name)


def panel(league: dict, left: int, rows: int) -> list[str]:
    entrants = sorted(league["entrants"], key=lambda e: -e["elo"])
    elos = [b["elo"] for e in entrants for b in e["bots"]]
    low, high = min(elos) // 200 * 200, -(-max(elos) // 200) * 200
    x0, x1, bottom = left + LABEL, left + PANEL - RIGHT, TOP + rows * ROW
    x = lambda elo: x0 + (elo - low) / (high - low) * (x1 - x0)
    unit = "matches" if league["id"] == "soccer" else "rallies"
    out = [
        f'<text x="{left + 28}" y="40" class="title">{league["name"]}</text>',
        f'<text x="{left + 28}" y="60" class="sub">Elo from {league["games"]:,} {unit}, everyone against everyone</text>',
    ]
    for tick in range(low, high + 1, 200):
        out += [
            f'<line x1="{x(tick):.1f}" y1="{TOP - 8}" x2="{x(tick):.1f}" y2="{bottom}" class="grid"/>',
            f'<text x="{x(tick):.1f}" y="{bottom + 18}" text-anchor="middle" class="sub">{tick}</text>',
        ]
    for i, e in enumerate(entrants):
        y = TOP + ROW * i + ROW / 2
        kind = "anchor" if e["anchor"] else "model"
        out.append(f'<text x="{x0 - 16}" y="{y + 4.5}" text-anchor="end" class="{kind}">{readable(e["name"])}</text>')
        if not e["anchor"]:
            ends = [x(b["elo"]) for b in e["bots"]]
            out.append(f'<line x1="{min(ends):.1f}" y1="{y}" x2="{max(ends):.1f}" y2="{y}" class="range"/>')
        out += [f'<circle cx="{x(b["elo"]):.1f}" cy="{y}" r="5.5" class="{kind}-dot"/>' for b in e["bots"]]
        out.append(f'<text x="{x1 + 52}" y="{y + 4.5}" text-anchor="end" class="{kind}">{e["elo"]}</text>')
    return out


def main() -> None:
    leagues = json.loads((ROOT / "web/public/results/leagues.json").read_text())
    rows = max(len(league["entrants"]) for league in leagues)
    height = TOP + rows * ROW + 72
    foot = height - 22
    summary = "; ".join(
        f'{league["name"]}: ' + ", ".join(f'{readable(e["name"])} {e["elo"]}' for e in sorted(league["entrants"], key=lambda e: -e["elo"]))
        for league in leagues
    )
    body = [line for i, league in enumerate(leagues) for line in panel(league, i * PANEL, rows)]
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{height}" viewBox="0 0 {WIDTH} {height}" role="img" aria-label="Elo in both leagues. {summary}">
<style>
text {{ font-family: {SANS}; font-size: 13px; fill: #0f172a; }}
.title {{ font-size: 17px; font-weight: 700; }}
.sub {{ font-size: 12px; fill: #64748b; }}
.model {{ font-weight: 650; }}
.anchor {{ fill: #64748b; }}
.grid {{ stroke: #e8edf3; }}
.range {{ stroke: #93b4f5; stroke-width: 2; }}
.model-dot {{ fill: #2563eb; stroke: #fff; stroke-width: 2; }}
.anchor-dot {{ fill: #fff; stroke: #64748b; stroke-width: 2; }}
</style>
<rect x="0.75" y="0.75" width="{WIDTH - 1.5}" height="{height - 1.5}" rx="12" fill="#fff" stroke="#e2e8f0" stroke-width="1.5"/>
<line x1="{PANEL}" y1="24" x2="{PANEL}" y2="{foot - 26}" stroke="#e2e8f0"/>
{chr(10).join(body)}
<circle cx="34" cy="{foot - 4}" r="5.5" class="model-dot"/><text x="46" y="{foot}" class="sub">One bot of that model; the number is the mean of its three</text>
<circle cx="394" cy="{foot - 4}" r="5.5" class="anchor-dot"/><text x="406" y="{foot}" class="sub">Fixed opponent. The two leagues have separate Elo scales.</text>
</svg>
"""
    (ROOT / "docs/media/leagues.svg").write_text(svg)


if __name__ == "__main__":
    main()
