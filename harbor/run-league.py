#!/usr/bin/env python3
"""Run a season of a rocket-bench league and rate the entrants.

Every entrant plays every other entrant on the same seeds. Neither side is favoured: in soccer each seed is played twice
with the colours swapped, in volleyball the entrants serve in turn. Ratings are Bradley-Terry Elo with mean 1500.

  # Rate a saved season again
  python3 harbor/run-league.py --recompute docs/league/twelve_player_results.json

  # Play a season, after `cargo build --release`
  python3 harbor/run-league.py --manifest docs/league/soccer_season1/manifest.json --out /tmp/season.json

A manifest names the game ("soccer" or "volley"), the players as [name, group, bot] and the seed sets as [name, "FIRST-LAST"].
A bot is a file, relative to the manifest, or a built-in one such as native:aerial. In soccer it can also be a folder with one
controller per car (car1.js to car3.js, or bot.js for the cars without a file of their own), or a list of three bots, one per car.
The trials of one model share a group. Groups that end in "anchor" are fixed reference players and are left out of the comparison
of models.
"""

from __future__ import annotations

import argparse
import collections
import concurrent.futures
import itertools
import json
import math
import os
import pathlib
import random
import statistics
import subprocess
import sys
import time


def fit_bt_elo(names: list[str], rows: list[dict]) -> tuple[dict[str, float], dict[str, float], dict, dict]:
    wins = {a: {b: 0.0 for b in names} for a in names}
    games = {a: {b: 0.0 for b in names} for a in names}
    for r in rows:
        a, b = r["p1"], r["p2"]
        if a not in wins or b not in wins:
            continue
        wins[a][b] += r["w1"] + 0.5 * r.get("draws", 0)
        wins[b][a] += r["w2"] + 0.5 * r.get("draws", 0)
        games[a][b] += r["n"]
        games[b][a] += r["n"]
    p = {a: 1.0 for a in names}
    for _ in range(600):
        new_p = {}
        for a in names:
            w_tot = sum(wins[a][b] for b in names if b != a) + 0.05
            denom = sum((games[a][b] + 0.1) / (p[a] + p[b]) for b in names if b != a)
            new_p[a] = w_tot / denom
        gm = math.exp(sum(math.log(v) for v in new_p.values()) / len(new_p))
        new_p = {a: v / gm for a, v in new_p.items()}
        moved = max(abs(math.log(new_p[a] / p[a])) for a in names)
        p = new_p
        if moved < 1e-9:
            break
    elo = {a: 1500.0 + 400.0 * math.log10(p[a]) for a in names}
    wp = {a: sum(wins[a].values()) / max(1.0, sum(games[a].values())) * 100.0 for a in names}
    return elo, wp, wins, games


def count_3cycles(items: list[str], beats_fn) -> list[tuple[str, str, str]]:
    cycles = []
    for a, b, c in itertools.combinations(items, 3):
        if beats_fn(a, b) and beats_fn(b, c) and beats_fn(c, a):
            cycles.append((a, b, c))
        elif beats_fn(a, c) and beats_fn(c, b) and beats_fn(b, a):
            cycles.append((a, c, b))
    return cycles


# One match: set, player 1, player 2, seed, who was blue or served (1 or 2), who won (0 for a draw), score of each, bot faults.
Match = collections.namedtuple("Match", "set p1 p2 seed first winner s1 s2 faults")


def tally(matches: list[Match]) -> list[dict]:
    """One row per pair and seed set."""
    rows: dict[tuple, dict] = {}
    for m in matches:
        r = rows.setdefault((m.set, m.p1, m.p2), {
            "set": m.set, "p1": m.p1, "p2": m.p2, "w1": 0, "w2": 0, "draws": 0, "n": 0, "srv_wins": 0, "srv_dec": 0, "err": 0,
        })
        r["n"] += 1
        r[("draws", "w1", "w2")[m.winner]] += 1
        r["srv_wins"] += m.winner == m.first
        r["srv_dec"] += m.winner != 0
        r["err"] += m.faults
    return list(rows.values())


def bootstrap(names: list[str], matches: list[Match], reps: int = 200) -> list[dict[str, float]]:
    """Ratings from resampled seasons. Whole seeds are drawn, because matches on one seed share their kickoffs or serves."""
    by_seed = collections.defaultdict(list)
    for m in matches:
        by_seed[m.set, m.seed].append(m)
    seeds, rng = sorted(by_seed), random.Random(0)
    return [
        fit_bt_elo(names, tally([m for s in rng.choices(seeds, k=len(seeds)) for m in by_seed[s]]))[0] for _ in range(reps)
    ]


def middle95(values: list[float]) -> tuple[float, float]:
    values, cut = sorted(values), round(0.025 * len(values))
    return values[cut], values[-cut - 1]


def summarize(players: list[list[str]], results: list[dict], game: str = "volley", matches: list[Match] | None = None) -> None:
    names = [p[0] for p in players]
    group_of = {p[0]: p[1] for p in players}
    sets = sorted({r["set"] for r in results})

    elo_all, wp_all, wins_all, _ = fit_bt_elo(names, results)
    order = sorted(names, key=lambda x: elo_all[x], reverse=True)

    set_elos = {}
    set_ranks = {}
    for s in sets:
        ea, _, _, _ = fit_bt_elo(names, [r for r in results if r["set"] == s])
        set_elos[s] = ea
        set_ranks[s] = {n: i + 1 for i, n in enumerate(sorted(names, key=lambda x: ea[x], reverse=True))}

    print(f"=== {len(names)}-PLAYER LEAGUE ({sum(r['n'] for r in results)} {UNIT[game]}) ===")
    hdr = f"{'#':>2s} {'Bot':20s} {'Group':16s} {'All Elo':>8s} {'All W%':>7s}"
    draws = bootstrap(names, matches) if matches else []
    ci = {x: middle95([d[x] for d in draws]) for x in names} if draws else {}
    if ci:
        hdr += f" {'95% interval':>13s}"
    for s in sets:
        hdr += f" | {'Set ' + s + ' (#)':>12s}"
    print(hdr)
    for idx, x in enumerate(order, 1):
        row = f"{idx:2d} {x:20s} {group_of[x]:16s} {elo_all[x]:8.1f} {wp_all[x]:6.1f}%"
        if ci:
            row += f" {ci[x][0]:6.0f}-{ci[x][1]:<6.0f}"
        for s in sets:
            row += f" | {set_elos[s][x]:7.1f} (#{set_ranks[s][x]:2d})"
        print(row)

    if len(sets) >= 2:
        s0, s1 = sets[0], sets[1]
        n = len(names)
        rho = 1.0 - 6.0 * sum((set_ranks[s0][x] - set_ranks[s1][x]) ** 2 for x in names) / (n * (n * n - 1))
        print(f"\nSpearman rank correlation (Set {s0} vs Set {s1}): rho = {rho:.4f}")

    # Model-level stats for groups with >= 2 trials (anchors are no contestants)
    models = [g for g in dict.fromkeys(group_of.values()) if not g.endswith("anchor") and sum(1 for x in names if group_of[x] == g) >= 2]
    if len(models) >= 2:
        print("\n=== MODEL-LEVEL SUMMARY ===")
        m_elos = {m: [elo_all[b] for b in names if group_of[b] == m] for m in models}
        for m in models:
            xs = m_elos[m]
            print(f"  {m:18s}: mean={statistics.mean(xs):7.1f}  sd={statistics.stdev(xs):5.1f}  trials={[round(v, 1) for v in xs]}")
        grand = statistics.mean(v for xs in m_elos.values() for v in xs)
        ss_b = sum(len(xs) * (statistics.mean(xs) - grand) ** 2 for xs in m_elos.values())
        ss_w = sum((v - statistics.mean(xs)) ** 2 for xs in m_elos.values() for v in xs)
        df_b = len(models) - 1
        df_w = sum(len(xs) for xs in m_elos.values()) - len(models)
        f_stat = (ss_b / df_b) / max(1e-9, ss_w / df_w)
        eta2 = ss_b / max(1e-9, ss_b + ss_w)
        print(f"\nOne-way ANOVA: F({df_b}, {df_w}) = {f_stat:.2f}, eta^2 = {eta2:.3f}")

        print("\n=== HEAD-TO-HEAD MODEL VS MODEL ===")
        for m1, m2 in itertools.combinations(models, 2):
            b1s = [b for b in names if group_of[b] == m1]
            b2s = [b for b in names if group_of[b] == m2]
            w1 = sum(wins_all[a][b] for a in b1s for b in b2s)
            w2 = sum(wins_all[b][a] for a in b1s for b in b2s)
            tot = w1 + w2
            pw = sum(1 for a in b1s for b in b2s if wins_all[a][b] > wins_all[b][a])
            pt = sum(1 for a in b1s for b in b2s if wins_all[a][b] == wins_all[b][a])
            x1, x2 = m_elos[m1], m_elos[m2]
            se = math.sqrt(statistics.variance(x1) / len(x1) + statistics.variance(x2) / len(x2))
            t_val = (statistics.mean(x1) - statistics.mean(x2)) / max(1e-9, se)
            print(f"  {m1:16s} vs {m2:16s}: {w1:5.1f}-{w2:5.1f} ({w1/tot*100:5.1f}%) | pairings W/T/L={pw}/{pt}/{len(b1s)*len(b2s)-pw-pt} | Welch t={t_val:.2f}")
        print("\nTwo models count as different only if their trials do not overlap:")
        for m1, m2 in itertools.combinations(sorted(models, key=lambda m: -statistics.mean(m_elos[m])), 2):
            apart = min(m_elos[m1]) > max(m_elos[m2])
            print(f"  {m1} {'is ahead of' if apart else 'is not separated from'} {m2}")

    b_cycles = count_3cycles(names, lambda a, b: wins_all[a][b] > wins_all[b][a])
    tot_triples = math.comb(len(names), 3)
    tot_srv = sum(r.get("srv_wins", 0) for r in results)
    tot_dec = sum(r.get("srv_dec", r.get("srv_decided", 0)) for r in results)
    tot_err = sum(r.get("err", r.get("b1_err", 0) + r.get("b2_err", 0)) for r in results)
    print(f"\nBot-level 3-cycles: {len(b_cycles)} / {tot_triples} triples")
    print(f"{FIRST[game]} win rate: {tot_srv}/{tot_dec} ({tot_srv/max(1,tot_dec)*100:.1f}%) | total bot faults: {tot_err}")


UNIT = {"volley": "rallies", "soccer": "matches"}
FIRST = {"volley": "Overall serve", "soccer": "Blue"}


def seed_range(spec: str) -> range:
    first, _, last = spec.partition("-")
    return range(int(first), int(last or first) + 1)


def bot_spec(name: str, bot: str | list[str], base: pathlib.Path, game: str) -> str:
    """What the command line calls a bot of a manifest in the folder `base`."""
    if isinstance(bot, list):
        if game != "soccer":
            raise SystemExit(f"{name}: only soccer has one controller per car")
        return ",".join(bot_spec(name, b, base, "one car") for b in bot)
    if bot.startswith("native:"):
        return bot
    path = (base / bot).resolve()
    if not (path.is_file() or game == "soccer" and path.is_dir()):
        raise SystemExit(f"{name}: no such bot: {path}")
    return str(path)


def agent_json(cmd: list[str]):
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise SystemExit(f"FAILED: {' '.join(cmd)}\n{(res.stderr or res.stdout).strip()[-800:]}")
    return json.loads(res.stdout)


def play_volley(agent: str, sname: str, seeds: str, a: tuple, b: tuple) -> list[Match]:
    rallies = agent_json([agent, "volley", "--bot", a[1], "--rival", b[1], "--seeds", seeds, "--json"])
    rows = []
    for r in rallies:
        w = {"you": 1, "rival": 2, None: 0}[r["winner"]]
        faults = sum(r.get(k, {}).get("fault_count", 0) for k in ("bot_errors", "rival_errors"))
        rows.append(Match(sname, a[0], b[0], r["seed"], 1 if r["seed"] % 2 else 2, w, int(w == 1), int(w == 2), faults))
    return rows


def play_soccer(agent: str, sname: str, seed: int, a: tuple, b: tuple, first: int) -> list[Match]:
    blue, orange = (a, b) if first == 1 else (b, a)
    r = agent_json([agent, "match", "--blue", blue[1], "--orange", orange[1], "--seed", str(seed), "--report-json"])
    # `winner` accounts for forfeits, the score does not.
    w = {"blue": first, "orange": 3 - first, None: 0}[r["winner"]]
    score = (r["score_blue"], r["score_orange"])[:: 1 if first == 1 else -1]
    faults = sum(r["stats"][c]["bot_faults"] for c in ("blue", "orange"))
    return [Match(sname, a[0], b[0], seed, first, w, *score, faults)]


def run_league(manifest_path: pathlib.Path, agent: str, workers: int, out_path: pathlib.Path) -> None:
    manifest = json.loads(manifest_path.read_text())
    game, players, sets = manifest.get("game", "volley"), manifest["players"], manifest["sets"]
    if game not in UNIT:
        raise SystemExit(f"unknown game {game!r}, expected one of {', '.join(UNIT)}")
    if len({p[0] for p in players}) != len(players):
        raise SystemExit("two players share a name")
    played = [(name, s) for name, spec in sets for s in seed_range(spec)]
    if len({s for _, s in played}) != len(played):
        raise SystemExit("two seed sets overlap")

    entrants = [(name, bot_spec(name, bot, manifest_path.parent, game)) for name, _, bot in players]
    # A bot that does not load should stop the season before it starts, not in the middle.
    for _, bot in entrants:
        if game == "soccer":
            agent_json([agent, "match", "--blue", bot, "--orange", bot, "--duration", "1", "--report-json"])
        else:
            agent_json([agent, "volley", "--bot", bot, "--rival", bot, "--seeds", "1", "--json"])

    pairs = list(itertools.combinations(entrants, 2))
    if game == "soccer":
        jobs = [(play_soccer, agent, n, s, a, b, first) for n, s in played for a, b in pairs for first in (1, 2)]
    else:
        jobs = [(play_volley, agent, n, spec, a, b) for n, spec in sets for a, b in pairs]
    t0, matches = time.perf_counter(), []
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        futures = [ex.submit(*job) for job in jobs]
        try:
            for done, f in enumerate(futures, 1):
                matches += f.result()
                if done % max(1, len(jobs) // 10) == 0:
                    print(f"  {done}/{len(jobs)} jobs, {time.perf_counter() - t0:.0f} s", file=sys.stderr, flush=True)
        except BaseException:
            ex.shutdown(cancel_futures=True)
            raise

    head = {"game": game, "elapsed_s": round(time.perf_counter() - t0, 1), "players": players, "sets": sets}
    rows = ",\n".join("  " + json.dumps(m) for m in matches)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(head, indent=1)[:-2] + f',\n "matches": [\n{rows}\n ]\n}}\n')
    summarize(players, tally(matches), game, matches)
    print(f"\nSaved every match -> {out_path}")


def main() -> int:
    ap = argparse.ArgumentParser(description="Run or rate a rocket-bench league season")
    what = ap.add_mutually_exclusive_group(required=True)
    what.add_argument("--recompute", type=pathlib.Path, metavar="RESULTS", help="rate a saved season again")
    what.add_argument("--manifest", type=pathlib.Path, help="play the season described by this file")
    ap.add_argument("--bin", default="./target/release/rocket-bench-agent", help="path to rocket-bench-agent")
    ap.add_argument("--workers", type=int, default=max(1, min(8, (os.cpu_count() or 2) - 2)), help="matches at a time")
    ap.add_argument("--out", type=pathlib.Path, default=pathlib.Path("/tmp/rocket-bench-season.json"))
    args = ap.parse_args()

    if args.manifest:
        run_league(args.manifest, args.bin, args.workers, args.out)
        return 0
    data = json.loads(args.recompute.read_text())
    # The two volleyball seasons of December 2026 were saved as one row per pair instead of one per match.
    matches = [Match(*m) for m in data.get("matches", [])]
    summarize(data["players"], tally(matches) if matches else data["results"], data.get("game", "volley"), matches)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
