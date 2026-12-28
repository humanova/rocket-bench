#!/usr/bin/env python3
"""Export the league tables and one replay per pairing for the web viewer.

  cargo build --release && python3 scripts/export-leagues.py

Ratings come from the saved seasons in docs/league. The replays are played again here, from the first seeds of the season: that
is a fixed rule, so nobody picks highlights. A soccer match that does not end as it did in the season stops the export.
"""
from __future__ import annotations

import gzip
import importlib.util
import itertools
import json
import os
import pathlib
import statistics
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

ROOT = pathlib.Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "web/public"
spec = importlib.util.spec_from_file_location("league", ROOT / "harbor/run-league.py")
league = importlib.util.module_from_spec(spec)
spec.loader.exec_module(league)

AGENT, HOST = (str(ROOT / "target/release" / name) for name in ("rocket-bench-agent", "rocket-bench"))
RALLIES = 6  # A rally lasts a few seconds, so a volleyball replay shows several.
HOLD = 20  # Frames to rest on the end of a rally.

LEAGUES = [
    {
        "id": "soccer",
        "name": "3v3 soccer",
        "results": "docs/league/soccer_season1/results.json",
        "about": "One program drives three cars that cannot talk to each other.",
        "note": "Season 1. Three squads per model, each written from scratch in an hour. claude-opus-5-6 also helped design the benchmark, and gemini-4-neon ran in a different setup.",
        "anchors": {"native:aerial": "Aerial script", "native:striker": "Striker script"},
    },
    {
        "id": "volley",
        "name": "Sky volleyball",
        "results": "docs/league/twelve_player_results.json",
        "about": "One on one in mid-air. Whoever lets the ball come down loses the rally.",
        "note": "Three bots per model, each written from scratch. claude-opus-5-6 also helped design the benchmark, and gemini-4-neon ran in a different setup.",
        "anchors": {"rival_2": "RL bot, 500M steps", "rival_1": "RL bot, 100M steps", "rival_0": "RL bot, 20M steps"},
    },
]


def write_gzip(path: pathlib.Path, replay: dict) -> None:
    # No timestamps or timings, so that exporting twice gives the same bytes.
    replay["header"]["created_at"] = ""
    if stats := replay.get("stats"):
        stats["sim_wall_ms"] = 0
        for team in ("blue", "orange"):
            stats[team]["avg_step_us"] = 0
    path.write_bytes(gzip.compress(json.dumps(replay, separators=(",", ":")).encode(), 9, mtime=0))


def read_gzip(path: pathlib.Path) -> dict:
    return json.loads(gzip.decompress(path.read_bytes()))


def soccer_replay(a: dict, b: dict, season: dict, tmp: pathlib.Path) -> dict:
    seed = league.seed_range(season["sets"][0][1])[0]
    out = tmp / f"{a['id']}-{b['id']}.rsim.gz".replace(":", "_")
    cmd = [AGENT, "match", "--blue", a["bot"], "--orange", b["bot"], "--seed", str(seed), "--out", str(out), "--report-json"]
    subprocess.run(cmd, check=True, capture_output=True)
    replay = read_gzip(out)
    h = replay["header"]
    played = next(m for m in map(league.Match._make, season["matches"]) if m[1:5] == (a["id"], b["id"], seed, 1))
    if (h["final_score_blue"], h["final_score_orange"]) != (played.s1, played.s2):
        raise SystemExit(f"{a['id']} vs {b['id']}, seed {seed}: the replay does not match the season")
    return replay


def volley_replay(a: dict, b: dict, season: dict, tmp: pathlib.Path) -> dict:
    """The first rallies of the season in one replay, with the score added up."""
    seeds = list(league.seed_range(season["sets"][0][1]))[:RALLIES]
    box = tmp / f"{a['id']}-{b['id']}"
    box.mkdir()
    (box / "rival.js").write_text(pathlib.Path(b["bot"]).read_text())
    suite = {"suite_id": "replay", "profile": "standard", "frontier": {"kind": "volley", "rival_files": ["rival.js"], "seeds": seeds}}
    (box / "suite.json").write_text(json.dumps(suite))
    cmd = [HOST, "eval-suite", "--suite", str(box / "suite.json"), "--bot", a["bot"], "--replays", str(box / "out")]
    subprocess.run(cmd, check=True, capture_output=True)

    whole, score, tick = None, [0, 0], 0
    for seed in seeds:
        (path,) = (box / "out").glob(f"*_{seed}.rsim.gz")
        rally = read_gzip(path)
        whole = whole or {**rally, "frames": [], "events": []}
        won = rally["header"]["final_score_blue"] == 1
        frames = rally["frames"] + [rally["frames"][-1]] * HOLD
        for f in frames:
            whole["frames"].append({**f, "tick": tick, "score_blue": score[0], "score_orange": score[1]})
            tick += 1
        score[0 if won else 1] += 1
        for f in whole["frames"][-HOLD:]:
            f["score_blue"], f["score_orange"] = score
        at = tick - HOLD
        whole["events"].append({"tick": at, "time": at / 30, "kind": "goal", "team": "blue" if won else "orange", "detail": "Point"})
    h = whole["header"]
    h["final_score_blue"], h["final_score_orange"] = score
    h["winner"] = None if score[0] == score[1] else "blue" if score[0] > score[1] else "orange"
    h["duration_secs"] = round(tick / 30, 2)
    return whole


def code_of(bot: str | list[str], base: pathlib.Path) -> str:
    """The code of a bot. A squad with several controllers becomes one text that says which car runs which part."""
    path = None if isinstance(bot, list) else base / bot
    if path and path.is_file():
        return path.read_text()
    if path:
        own = [path / f"car{k}.js" for k in (1, 2, 3)]
        cars = [str(p if p.exists() else path / "bot.js") for p in own]
    else:
        cars = [b if b.startswith("native:") else str(base / b) for b in bot]
    parts = []
    for car in dict.fromkeys(cars):
        drives = " and ".join(str(k) for k, c in enumerate(cars, 1) if c == car)
        native = car.startswith("native:")
        title = f"// ===== {'Cars' if 'and' in drives else 'Car'} {drives}: {car if native else pathlib.Path(car).name} =====\n"
        parts.append(title + ("// One of the scripted bots.\n" if native else pathlib.Path(car).read_text()))
    return "\n".join(parts)


def export(cfg: dict, pool: ThreadPoolExecutor, tmp: pathlib.Path) -> dict:
    path = ROOT / cfg["results"]
    season = json.loads(path.read_text())
    names = [p[0] for p in season["players"]]
    matches = [league.Match(*m) for m in season.get("matches", [])]
    rows = league.tally(matches) if matches else season["results"]
    elo, _, wins, games = league.fit_bt_elo(names, rows)
    draws = league.bootstrap(names, matches) if matches else []

    # Trials of one model make one entrant; every anchor stands for itself.
    entrants: dict[str, dict] = {}
    for name, group, bot in season["players"]:
        anchor = group.endswith("anchor")
        key = name if anchor else group
        e = entrants.setdefault(key, {"name": cfg["anchors"].get(name, key), "anchor": anchor, "bots": []})
        e["bots"].append({"id": name, "elo": round(elo[name]), "bot": league.bot_spec(name, bot, path.parent, season.get("game", "volley"))})
    for e in entrants.values():
        e["elo"] = round(statistics.mean(elo[b["id"]] for b in e["bots"]))
        if draws and len(e["bots"]) == 1:
            e["interval"] = [round(v) for v in league.middle95([d[e["bots"][0]["id"]] for d in draws])]

    jobs, pairs = [], []
    for (ka, a), (kb, b) in itertools.combinations(entrants.items(), 2):
        won = sum(wins[x["id"]][y["id"]] for x in a["bots"] for y in b["bots"])
        n = sum(games[x["id"]][y["id"]] for x in a["bots"] for y in b["bots"])
        file = f"{cfg['id']}_{ka}_vs_{kb}.rsim.gz".replace(":", "-")
        make = soccer_replay if cfg["id"] == "soccer" else volley_replay
        jobs.append((file, a, b, pool.submit(make, a["bots"][0], b["bots"][0], season, tmp)))
        pairs.append({"a": ka, "b": kb, "won": won, "games": int(n), "replay": file})
    for (file, a, b, job), pair in zip(jobs, pairs):
        replay = job.result()
        h = replay["header"]
        h["blue_bot"], h["orange_bot"] = a["name"], b["name"]
        write_gzip(PUBLIC / "replays" / file, replay)
        pair["score"] = [h["final_score_blue"], h["final_score_orange"]]

    # The code of every bot can be read in the viewer, except the volleyball anchors: they are the hidden rivals of a task.
    folder = PUBLIC / "bots/league"
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob(f"{cfg['id']}-*.txt"):
        old.unlink()
    for b in (b for e in entrants.values() for b in e["bots"]):
        del b["bot"]
        _, group, bot = next(p for p in season["players"] if p[0] == b["id"])
        if isinstance(bot, str) and bot.startswith("native:"):
            b["source"] = "/bots/src/native_bots.txt"
        elif not group.endswith("anchor"):
            file = f"{cfg['id']}-{b['id']}.txt"  # Both leagues have a neon-t1.
            (folder / file).write_text(code_of(bot, path.parent))
            b["source"] = f"/bots/league/{file}"
    table = sorted(({"id": k, **e} for k, e in entrants.items()), key=lambda e: -e["elo"])
    return {
        **{k: cfg[k] for k in ("id", "name", "about", "note")},
        "games": sum(r["n"] for r in rows),
        "entrants": table,
        "pairs": pairs,
    }


def main() -> None:
    (PUBLIC / "replays").mkdir(parents=True, exist_ok=True)
    (PUBLIC / "results").mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(max(1, min(8, (os.cpu_count() or 2) - 2))) as pool:
        leagues = []
        for cfg in LEAGUES:
            box = pathlib.Path(tmp) / cfg["id"]
            box.mkdir()
            leagues.append(export(cfg, pool, box))
    kept = {p["replay"] for lg in leagues for p in lg["pairs"]}
    for lg in LEAGUES:
        for old in (PUBLIC / "replays").glob(f"{lg['id']}_*.rsim.gz"):
            if old.name not in kept:
                old.unlink()
    (PUBLIC / "results/leagues.json").write_text(json.dumps(leagues, indent=1) + "\n")
    size = sum((PUBLIC / "replays" / f).stat().st_size for f in kept)
    print(f"{len(leagues)} leagues, {len(kept)} replays ({size / 1e6:.1f} MB) -> web/public")


if __name__ == "__main__":
    main()
