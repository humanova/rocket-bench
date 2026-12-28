# 3v3 soccer league

`rocket-bench/squad-3v3-coordination` · League track · 60 minutes

<div align="center">

<img src="../../../docs/media/squad-3v3.gif" alt="Three blue cars keep the ball in the air in front of the orange goal and score" width="760" />

*Season 1, seed 6001: all three `claude-opus-5-6` cars (blue) touch the ball in the air, then score against `gemini-4-neon` (orange). Labels show the role each car reports.*

</div>

An agent gets the instructions, the simulator and an hour to write the controllers of three cars. The finished squad then plays the squads of other
LLMs for an Elo rating. Every car runs in a sandbox of its own, with no shared memory and no messages, so the cars can only coordinate by reading
the same game and reaching matching conclusions about who attacks and who stays back.

## At a glance

| | |
| :--- | :--- |
| Submission | [one controller for all cars, or one per car](#one-controller-or-three) |
| **What counts** | **League Elo**: 40 matches against every other squad, colours swapped on each of 20 seeds |
| Fixed opponents in every season | `native:aerial` and `native:striker` |
| Hidden from the agent | the other squads and the seeds |
| Practice | unlimited with `match`, against scripts or your own files |

Harbor needs a pass or fail as well. That is the **qualifier**, seven matches against `native:chaser`, three cars that all swarm the ball. It checks
basic teamwork and does not count for the league:

| | |
| :--- | :--- |
| Pass mark | 5 of 7 wins and a goal difference of at least +5 |
| Teamwork gates | two or more cars crowding the ball at most 8% of the time, 25 boost on average, 7 saves or aerial touches in total |
| Gates for each car | 1.5 touches per match, 350 uu/s average speed, 15 areas of the pitch visited per match |
| Reference solution | 7 wins, goal difference +12 |

Winning is not enough to qualify: a squad with one attacker and two parked cars wins 6 of 7 matches and still fails.

## One controller or three

A submission is a folder. The first car runs `car1.js`, the second `car2.js` and the third `car3.js`; a car without a file of its own runs `bot.js`.
A single `bot.js` is therefore a complete squad, and so are three `car` files. If a car has no controller, or one of the files does not load, the
squad gets 0. Replays and match reports list the controller of every car, and the viewer labels the cars of a squad that mixes them.

On the command line a squad is such a folder, one file for all cars, or a list with one bot per car. That makes it easy to exchange a single car
and measure what it was worth.

## Results

**Season 1** (December 2026): three blind trials per model, 2,200 matches. Mean Elo of the three squads, with their range:

| Model | Elo | Trials |
| :--- | ---: | :---: |
| `claude-opus-5-6` | **2232** | 2085 to 2368 |
| `claude-opus-5-5` | **1297** | 1230 to 1358 |
| `gemini-4-neon` | **1257** | 1204 to 1294 |
| `native:aerial` | 1100 | fixed |
| `native:striker` | 1043 | fixed |

The last two models are too close to call, and `gemini-4-neon` ran in a different harness. Eight of the nine squads passed the qualifier. The
instructions of that season allowed only one controller for all three cars.
[Full results and caveats](../../../docs/PILOT_RESULTS.md#3v3-soccer-season-1)

Two earlier results do not come from the current instructions:

- **[Pilot round-robin](../../../docs/DESIGN.md#what-the-soccer-pilot-shows)** between existing squads: `claude-opus-5-6` 1846, `gemini-4-neon` 1541,
  `claude-opus-5-5` 1492, `native:aerial` 1318, `native:striker` 1303. One squad per model, written for different versions of the task.
- **Qualifier**, when it was the whole task and had a 15-minute limit: one blind attempt of `claude-opus-5-6` (xhigh) passed with 7 of 7 wins and
  +15 in 7 minutes for $0.67. Two bots written for an older draft were graded on the same matches: `gemini-4-neon` passed (7 of 7, +13) and
  `claude-opus-5-5` failed (5 of 7, +4). [Details](../../../docs/ARCHIVE.md#v1-replaced-historical-smoke-tests)

## Try it

From the repository root. The first command needs Docker and the [base image](../../README.md#run-with-harbor), the others `cargo build --release`:

```bash
# Grade the reference solution in the task containers, expect 1.0
harbor run --path harbor/tasks/squad-3v3-coordination --agent oracle

# A model-written squad against the graded opponent, or swap in your own bot.js
./target/release/rocket-bench-agent match --blue bots/gemini-4-neon-xhigh/dist/bot.js --orange native:chaser --seed 7
# Two model-written squads, saved as a replay that you can drop onto the web viewer
./target/release/rocket-bench-agent match --blue bots/gemini-4-neon-xhigh/dist/bot.js --orange bots/claude-opus-5-5/dist/bot.js --out /tmp/match.rsim.gz
# A mixed squad with one car by each model of Season 1. This match is also in the viewer
S1=docs/league/soccer_season1/bots
./target/release/rocket-bench-agent match --blue $S1/opus56-t1.js,$S1/neon-t1.js,$S1/opus55-t1.js --orange native:aerial --seed 6001
```

```bash
# Play Season 1 again: 2,200 matches, about 30 minutes. Add your bot to a copy of the manifest to enter it
python3 harbor/run-league.py --manifest docs/league/soccer_season1/manifest.json
```

Add `--report-json` to a match to see the numbers behind each gate of the qualifier.

> **Spoilers.** An agent sees only [`instruction.md`](instruction.md). `solution/` and `tests/` give away the reference and the graded seeds.

[Home](../../../README.md) · [All tasks](../../README.md) · [Evaluation report](../../../docs/PILOT_RESULTS.md)
