#!/usr/bin/env python3
"""Can one car's contribution to a squad be measured?

Three controllers, A (claude-opus-5-6), N (gemini-4-neon) and C (claude-opus-5-5), form ten different squads of three. All ten
play each other on 16 seeds. If a squad were nothing but the sum of its cars, three numbers would explain all ten ratings.

  python3 docs/league/soccer_pilot/mixed_squads.py            # from the saved matches
  python3 docs/league/soccer_pilot/mixed_squads.py --play     # play all 1,440 again, about 15 min on 10 cores
"""
import importlib.util
import itertools
import json
import pathlib
import sys
from concurrent.futures import ThreadPoolExecutor

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
spec = importlib.util.spec_from_file_location("league", ROOT / "harbor/run-league.py")
league = importlib.util.module_from_spec(spec)
spec.loader.exec_module(league)

CARS = {
    "A": "bots/claude-opus-5-6/dist/bot.js",
    "N": "bots/gemini-4-neon-xhigh/dist/bot.js",
    "C": "bots/claude-opus-5-5/dist/bot.js",
}
SQUADS = ["".join(t) for t in itertools.combinations_with_replacement("ANC", 3)]
SAVED = HERE / "mixed_results.json"


def play(seeds) -> list:
    orders = {s: sorted({"".join(p) for p in itertools.permutations(s)}) for s in SQUADS}
    with ThreadPoolExecutor(8) as ex:
        # The cars change places from seed to seed, so no controller profits from its spot at kickoff.
        squad = lambda s, seed: (s, ",".join(str(ROOT / CARS[k]) for k in orders[s][seed % len(orders[s])]))
        agent = str(ROOT / "target/release/rocket-bench-agent")
        jobs = [
            ex.submit(league.play_soccer, agent, "A", seed, squad(a, seed), squad(b, seed), first)
            for seed in seeds for a, b in itertools.combinations(SQUADS, 2) for first in (1, 2)
        ]
        return [m for j in jobs for m in j.result()]


def car_values(elo: dict) -> tuple:
    """Least squares for squad Elo = sum of three car values. Returns the values and the Elo they predict."""
    x = {s: [s.count(k) for k in CARS] for s in SQUADS}
    m = [[sum(x[s][i] * x[s][j] for s in SQUADS) for j in range(3)] + [sum(x[s][i] * elo[s] for s in SQUADS)] for i in range(3)]
    for i in range(3):
        m[i] = [v / m[i][i] for v in m[i]]
        for k in range(3):
            if k != i:
                m[k] = [a - m[k][i] * b for a, b in zip(m[k], m[i])]
    value = {k: m[i][3] for i, k in enumerate(CARS)}
    return value, {s: sum(value[k] for k in s) for s in SQUADS}


def report(matches: list) -> None:
    elo = league.fit_bt_elo(SQUADS, league.tally(matches))[0]
    draws = league.bootstrap(SQUADS, matches)
    value, summed = car_values(elo)
    fits = [car_values(d) for d in draws]
    span = lambda v: "{:+.0f} to {:+.0f}".format(*league.middle95(v))

    print(f"{len(matches)} matches, {sum(m.winner == 0 for m in matches)} draws, {sum(m.faults for m in matches)} bot faults")
    print("squad   Elo  sum of cars  teamwork (95% interval)")
    for s in sorted(SQUADS, key=elo.get, reverse=True):
        print(f"  {s}  {elo[s]:4.0f}  {summed[s]:11.0f}  {elo[s] - summed[s]:+4.0f} ({span([d[s] - f[1][s] for d, f in zip(draws, fits)])})")
    mean = sum(elo.values()) / len(elo)
    left = sum((elo[s] - summed[s]) ** 2 for s in SQUADS) / sum((elo[s] - mean) ** 2 for s in SQUADS)
    print(f"the sum of the cars explains {100 * (1 - left):.1f}% of the variance between squads")
    for out, into in (("N", "A"), ("C", "N")):
        print(f"one {out} car replaced by {into}: {value[into] - value[out]:+.0f} Elo ({span([f[0][into] - f[0][out] for f in fits])})")


if __name__ == "__main__":
    if "--play" in sys.argv:
        rows = ",\n".join("  " + json.dumps(m) for m in play(range(7001, 7017)))
        SAVED.write_text(f'{{\n "game": "soccer",\n "matches": [\n{rows}\n ]\n}}\n')
    report([league.Match(*m) for m in json.loads(SAVED.read_text())["matches"]])
