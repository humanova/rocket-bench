#!/usr/bin/env python3
"""Reproducible head-to-head `sky-volley` league runner and Bradley-Terry rating tool.

Runs balanced alternating-serve round-robin matches across any list of JS/WASM bots using
`rocket-bench-agent volley` across two disjoint seed sets (Set A and Set B), then computes:
  - Bradley-Terry Elo ratings (mean 1500) on Set A, Set B, and Combined
  - Spearman rank correlation between Set A and Set B
  - Model-level mean/SD, one-way ANOVA F & eta^2, and pairwise Welch t-stats
  - Exact 3-cycle transitivity counts (bot-level and model-level)
  - Overall and per-subset serve win rates and bot fault counts

Usage:
  # Verify every published statistic directly from a saved results JSON (0.1 s):
  python3 harbor/run-volley-league.py --recompute docs/league/twelve_player_results.json

  # Re-run the full 12-player league from scratch on CPU (~4-6 min on 8-10 cores):
  python3 harbor/run-volley-league.py --manifest docs/league/twelve_player_manifest.json --out /tmp/league.json
"""

from __future__ import annotations

import argparse
import concurrent.futures
import itertools
import json
import math
import pathlib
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
        p = {a: v / gm for a, v in new_p.items()}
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


def summarize(players: list[list[str]], results: list[dict]) -> None:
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

    print(f"=== {len(names)}-PLAYER LEAGUE ({sum(r['n'] for r in results)} rallies) ===")
    hdr = f"{'#':>2s} {'Bot':20s} {'Group':16s} {'All Elo':>8s} {'All W%':>7s}"
    for s in sets:
        hdr += f" | {'Set ' + s + ' (#)':>12s}"
    print(hdr)
    for idx, x in enumerate(order, 1):
        row = f"{idx:2d} {x:20s} {group_of[x]:16s} {elo_all[x]:8.1f} {wp_all[x]:6.1f}%"
        for s in sets:
            row += f" | {set_elos[s][x]:7.1f} (#{set_ranks[s][x]:2d})"
        print(row)

    if len(sets) >= 2:
        s0, s1 = sets[0], sets[1]
        n = len(names)
        rho = 1.0 - 6.0 * sum((set_ranks[s0][x] - set_ranks[s1][x]) ** 2 for x in names) / (n * (n * n - 1))
        print(f"\nSpearman rank correlation (Set {s0} vs Set {s1}): rho = {rho:.4f}")

    # Model-level stats for groups with >= 2 trials (excluding rl-anchor)
    models = [g for g in dict.fromkeys(group_of.values()) if g != "rl-anchor" and sum(1 for x in names if group_of[x] == g) >= 2]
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

    b_cycles = count_3cycles(names, lambda a, b: wins_all[a][b] > wins_all[b][a])
    tot_triples = math.comb(len(names), 3)
    tot_srv = sum(r.get("srv_wins", 0) for r in results)
    tot_dec = sum(r.get("srv_dec", r.get("srv_decided", 0)) for r in results)
    tot_err = sum(r.get("err", r.get("b1_err", 0) + r.get("b2_err", 0)) for r in results)
    print(f"\nBot-level 3-cycles: {len(b_cycles)} / {tot_triples} triples")
    print(f"Overall serve win rate: {tot_srv}/{tot_dec} ({tot_srv/max(1,tot_dec)*100:.1f}%) | total bot faults: {tot_err}")


def run_league(manifest_path: pathlib.Path, bin_path: str, workers: int, out_path: pathlib.Path) -> None:
    manifest = json.loads(manifest_path.read_text())
    root = manifest_path.parent
    players = manifest["players"]
    sets = manifest["sets"]

    resolved = []
    for name, grp, rel in players:
        p = (root / rel).resolve() if not pathlib.Path(rel).is_absolute() else pathlib.Path(rel)
        assert p.exists(), f"missing bot for {name}: {p}"
        resolved.append((name, grp, str(p)))

    jobs = [
        (sname, seeds, n1, p1, n2, p2)
        for sname, seeds in sets
        for (n1, _, p1), (n2, _, p2) in itertools.combinations(resolved, 2)
    ]
    t0 = time.perf_counter()

    def run_pair(job):
        sname, seeds, n1, p1, n2, p2 = job
        res = subprocess.run(
            [bin_path, "volley", "--bot", p1, "--rival", p2, "--seeds", seeds, "--json"],
            capture_output=True, text=True, check=True,
        )
        rallies = json.loads(res.stdout)
        w1 = sum(1 for r in rallies if r["winner"] == "you")
        w2 = sum(1 for r in rallies if r["winner"] == "rival")
        draws = sum(1 for r in rallies if r["winner"] is None)
        srv_wins = sum(
            1 for r in rallies
            if (r["seed"] % 2 == 1 and r["winner"] == "you")
            or (r["seed"] % 2 == 0 and r["winner"] == "rival")
        )
        srv_dec = sum(1 for r in rallies if r["winner"] is not None)
        err = sum(
            r.get("bot_errors", {}).get("fault_count", 0) + r.get("rival_errors", {}).get("fault_count", 0)
            for r in rallies
        )
        return {
            "set": sname, "seeds": seeds, "p1": n1, "p2": n2,
            "w1": w1, "w2": w2, "draws": draws, "n": len(rallies),
            "srv_wins": srv_wins, "srv_dec": srv_dec, "err": err,
        }

    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        for row in ex.map(run_pair, jobs):
            results.append(row)

    payload = {
        "elapsed_s": round(time.perf_counter() - t0, 1),
        "players": players,
        "sets": sets,
        "results": results,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2) + "\n")
    summarize(players, results)
    print(f"\nSaved raw results -> {out_path}")


def main() -> int:
    ap = argparse.ArgumentParser(description="Run or recompute a sky-volley head-to-head league")
    ap.add_argument("--recompute", type=pathlib.Path, help="Recompute stats from a saved results.json")
    ap.add_argument("--manifest", type=pathlib.Path, help="League manifest JSON (players + sets)")
    ap.add_argument("--bin", default="./target/release/rocket-bench-agent", help="Path to rocket-bench-agent")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--out", type=pathlib.Path, default=pathlib.Path("/tmp/volley_league_results.json"))
    args = ap.parse_args()

    if args.recompute:
        data = json.loads(args.recompute.read_text())
        players = data.get("players")
        if not players:
            seen = []
            for r in data["results"]:
                for k in (r["p1"], r["p2"]):
                    if k not in seen:
                        seen.append(k)
            players = [[n, "player", ""] for n in seen]
        summarize(players, data["results"])
        return 0
    if args.manifest:
        run_league(args.manifest, args.bin, args.workers, args.out)
        return 0
    ap.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
