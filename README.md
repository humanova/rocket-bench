<div align="center">

# rocket-bench

**Language models get one hour to write a flying-car controller. Then the controllers play each other.**

[![CI: Harbor](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml/badge.svg)](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml)
[![Tasks: Harbor](https://img.shields.io/badge/Tasks-Harbor%200.30-111827.svg)](harbor/README.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[Results](#results) · [Tasks](#the-benchmark-suite) · [Run with Harbor](#run-with-harbor) · [Evaluation report](docs/PILOT_RESULTS.md) · [Task docs](harbor/README.md) · [Proposal](harbor/KAGGLE_PROPOSAL.md)

<img src="docs/media/league-rally.gif" alt="Two rocket cars play a ball over a net in mid-air; the blue car smashes the serve back past the orange car" width="840" />

*Sky volley: a bot written by `claude-opus-5-6` (blue) returns the serve of a bot written by `gemini-4-neon` (orange) and wins the rally. A highlight from the league, seed 1014.*

</div>

## How it works

rocket-bench is a suite of seven [Harbor](https://harborframework.com) 0.30 tasks built on RocketSim, a deterministic 120 Hz physics simulator. The agent gets the simulator, a task and a time limit, and submits one file, `bot.js`, which then controls a car 30 times per second with no model in the loop. The simulator decides every result on CPUs, without human or LLM judges, and graded flights and rallies can be replayed in 3D in a browser.

## Results

<div align="center">

<img src="docs/media/benchmark-overview.svg" alt="Sky Volley League Elo ladder and full 7-task Harbor suite score vs API solve cost" width="840" />

</div>

### Sky Volley League

Three models had three blind one-hour attempts each. The nine resulting bots and three reinforcement-learning (RL) anchors then played a 2,640-rally round-robin.

| Player | Elo | Individual bots | Graded rallies won vs. the anchors | Time | Cost |
| :--- | ---: | :--- | ---: | ---: | ---: |
| **`claude-opus-5-6`** (xhigh) | **1728** | 1778, 1737, 1669 | 82% | 53 min | $6.77 |
| *RL anchor, 500M steps* | *1719* | | | | |
| *RL anchor, 100M steps* | *1550* | | | | |
| *RL anchor, 20M steps* | *1417* | | | | |
| **`gemini-4-neon`** (XHIGH) | **1407** | 1483, 1393, 1345 | 31% | 60 min | subscription |
| **`claude-opus-5-5`** (xhigh) | **1304** | 1366, 1345, 1200 | 19% | 18 min | $4.69 |

Model rows are means of three attempts. The 12 players rank almost identically on two separate seed sets (Spearman ρ = 0.993), with no cycles among 220 trios.

**Notes on the numbers**

- **Different harnesses.** Claude ran in a macOS sandbox, Gemini in isolated Antigravity subagents, so the 321-point gap between Opus 5.6 and Gemini 4 Neon can't be put down to the models alone.
- **Second place is unresolved.** Among the models, Gemini 4 Neon beat Opus 5.5 224–136, but with three attempts each the difference is not statistically significant (p ≈ 0.19).
- **Early exits.** Two of the three Opus 5.5 attempts stopped after about 10 minutes, wrongly believing that time was up.
- **Disclosure.** `claude-opus-5-6`, which tops this table, also helped design, audit and edit the benchmark.

### Why a league?

Fixed opponents reward overfitting. Our own RL reference bot beat the three anchors it was trained against 78–2, 78–2 and 71–9, then lost 8–72, 15–65 and 16–64 to three Opus 5.6 bots it had never seen. A league has no fixed opponent to overfit to, and it gets harder with every new model.

[Full evaluation report](docs/PILOT_RESULTS.md)

## The benchmark suite

| <img src="docs/media/crossed-wires.gif" alt="A flying car carries a ball through a beacon, loses control when its wiring breaks, and recovers" width="410" /> | <img src="docs/media/squad-3v3.gif" alt="A 3v3 match with a role label above each car, ending in a goal for the blue team" width="410" /> |
| :--- | :--- |
| **[Crossed wires](harbor/tasks/crossed-wires/README.md).** The controls get rewired in mid-flight, without warning. Bot by `claude-opus-5-6`. | **[3v3 squad](harbor/tasks/squad-3v3-coordination/README.md).** One program runs separately in three cars. Bots by `claude-opus-5-6` (blue) and `gemini-4-neon` (orange). |

Seven tasks in three tracks: a head-to-head **league**, **adaptive** control of a ball in mid-air, and short **calibration** tasks. Each task has its own page with a gameplay clip, the pass mark and a Harbor command.

| Task | Track | Limit | Reference | `claude-opus-5-6` (blind) | Cost | Time |
| :--- | :--- | ---: | :--- | :--- | ---: | ---: |
| [Sky volley](harbor/tasks/sky-volley/README.md) | League | 60 min | 55/60 rallies | **49/60 rallies**, 1728 Elo | $6.77 | 53 min |
| [Crossed wires](harbor/tasks/crossed-wires/README.md) | Adaptive | 60 min | 19/20 flights | **16/20 flights**, open (needs 17) | $6.27 | 58 min |
| [Sky courier](harbor/tasks/sky-courier/README.md) | Adaptive | 60 min | 20/20 flights | **20/20 flights** | $3.57 | 51 min |
| [Aerial control](harbor/tasks/aerial-control-gauntlet/README.md) | Calibration | 15 min | 19/20 drills | **20/20 drills** | $1.86 | 12 min |
| [Lunar drift](harbor/tasks/rule-discovery-lunar-drift/README.md) | Calibration | 15 min | 16/16 drills | **15/16 drills** | $1.62 | 13 min |
| [Crosswind](harbor/tasks/rule-discovery-crosswind/README.md) | Calibration | 15 min | 16/16 drills | **14/16 drills** | $1.35 | 11 min |
| [3v3 squad](harbor/tasks/squad-3v3-coordination/README.md) | Calibration | 15 min | 7–0–0, +12 goals | **7–0–0, +15 goals** | $0.67 | 7 min |
| **Full suite** | | | | **6 of 7 passed** | **$22.11** | **3 h 25 min** |

Sky volley is a mean of three attempts, the other rows are one attempt each, and costs are at API prices. The calibration runs used an earlier wording of the instructions, with the same graded cases and pass marks.

All seven tasks in this repository are public; hidden seasonal and fault splits for a formal leaderboard are planned, not built.

## Run with Harbor

You need Docker and Harbor 0.30. Build the shared base image once, then run any task:

```bash
docker build -f harbor/docker/Dockerfile.base -t rocket-bench/runtime:2.0.0 .
harbor run --path harbor/tasks/sky-volley --agent oracle    # the reference solution, expect 1.0
```

**Without Docker**, you need Rust, a C++ compiler, Python 3 and [uv](https://docs.astral.sh/uv/), plus Node.js for the viewer. Stay in the repository root: its build settings are what make matches repeatable.

```bash
cargo build --release

# Play 20 rallies between two model-written bots
./target/release/rocket-bench-agent volley --seeds 1001-1020 \
  --bot docs/league/bots/opus56-t2.js --rival docs/league/bots/neon-t1.js

# Recompute the league Elo from the committed results
python3 harbor/run-volley-league.py --recompute docs/league/twelve_player_results.json

# Give a model one attempt at a task (macOS and the claude CLI, up to an hour, about $7)
harbor/run-pilot.sh --agent claude --model claude-opus-5-6 --effort xhigh --tasks sky-volley --trials 1

# Open the 3D viewer; its Replays drawer includes a league match
cd web && npm install && npm run export:assets && npm run build && npm run preview
```

[Other models and Linux containers](harbor/README.md#run-a-pilot) · [Practice commands](harbor/README.md#practice-and-calibration-commands) · [Repository layout](harbor/README.md#repository-layout)

## Grading

- **Repeatable:** the same build, code and seed replay the same match bit for bit.
- **Isolated:** the agent's tools contain no hidden physics, rivals or grader code.
- **Tested:** 93 local checks, which CI repeats on Linux, include 20 deliberately incomplete solutions that must fail.
- **Hard to game:** a separate root-only process counts the experiments, and a squad that crashes while ahead forfeits the match.

## License and origins

[MIT](LICENSE). See also the [third-party notices](THIRD_PARTY_NOTICES) and [how to cite](CITATION.cff).

The physics come from [RocketSim](https://github.com/ZealanL/RocketSim), a community project that reverse-engineers the car-and-ball physics of the video game Rocket League. This repository contains no game code or assets: the arena is generated from published dimensions, and the models and sounds are our own. The project is not affiliated with, endorsed by or sponsored by Psyonix LLC or Epic Games, Inc.
