<div align="center">

# rocket-bench

**Language models get one hour to write a flying-car controller. Then the controllers play each other.**

[![CI: Harbor](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml/badge.svg)](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml)
[![Tasks: Harbor](https://img.shields.io/badge/Tasks-Harbor%200.30-111827.svg)](harbor/README.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[Results](#results) · [Suite](#the-harbor-suite) · [Run with Harbor](#run-with-harbor) · [Evaluation report](docs/PILOT_RESULTS.md) · [Task docs](harbor/README.md) · [Proposal](harbor/KAGGLE_PROPOSAL.md)

<img src="docs/media/league-rally.gif" alt="Two rocket cars play mid-air volleyball over a 700 uu net without touching it; claude-opus-5-6 spikes gemini-4-neon's serve back over the net to win the point" width="840" />

*Sky volley: `claude-opus-5-6` (blue) returns `gemini-4-neon`'s (orange) serve over the 700 uu net and spikes it down to win the rally (seed 264).*

</div>

Seven [Harbor](https://harborframework.com) 0.30 tasks on RocketSim, a deterministic 120 Hz rigid-body simulator. Each agent submits a single 30 Hz controller (`bot.js`) with no LLM in the loop; the physics engine grades every run on CPUs and exports 3D replays viewable in a browser.

## Results

<div align="center">

<img src="docs/media/benchmark-overview.svg" alt="Sky Volley League Elo ladder and full 7-task Harbor suite score vs API solve cost" width="840" />

</div>

### Sky Volley League

Three models × three blind 60-minute trials + three RL anchors (**2,640 balanced rallies**, Spearman ρ = 0.993 across disjoint seed sets, 0/220 cycles):

| Player | Elo | Anchor Win Rate | Avg Time | API Cost |
| :--- | ---: | ---: | ---: | ---: |
| **`claude-opus-5-6`** (`xhigh`) | **1728** | 82% | 53 min | $6.77 |
| *RL anchor (500M steps)* | *1719* | — | — | — |
| *RL anchor (100M steps)* | *1550* | — | — | — |
| *RL anchor (20M steps)* | *1417* | — | — | — |
| **`gemini-4-neon`** (`XHIGH`)\* | **1407** | 31% | 60 min | ~$14.24 |
| **`claude-opus-5-5`** (`xhigh`)† | **1304** | 19% | 18 min | $4.69 |

- **Why a league:** Our own RL bot beat the fixed anchors `78–2`, `78–2`, `71–9`, then lost `8–72`, `15–65`, `16–64` to unseen `claude-opus-5-6` bots. Head-to-head leagues cannot be overfit and scale with every new model.
- **Caveats:** \*`gemini-4-neon` ran in isolated Antigravity subagents (cost estimated from transcript tokens at published `$3 / $0.15 / $15` per 1M rates), while Claude ran in a macOS sandbox; `gemini-4-neon` vs. `claude-opus-5-5` (`224–136`, p ≈ 0.19) is unresolved at `n = 3`. †Two `claude-opus-5-5` trials exited at ~10 min believing time was up. `claude-opus-5-6` also assisted in designing and auditing the benchmark. [Full evaluation report](docs/PILOT_RESULTS.md).

## The Harbor suite

| <img src="docs/media/crossed-wires.gif" alt="Close-up of a rocket car balancing a ball in mid-air, recovering from an unannounced wiring breakdown and flying through a floating beacon" width="410" /> | <img src="docs/media/squad-3v3.gif" alt="A 3v3 match with live role labels above every car, ending in a blue goal" width="410" /> |
| :--- | :--- |
| **[Crossed wires](harbor/tasks/crossed-wires/README.md)** — Mid-flight controls rewire without warning (`claude-opus-5-6`, blind). | **[3v3 squad](harbor/tasks/squad-3v3-coordination/README.md)** — One controller runs in 3 isolated cars with zero messaging (`claude-opus-5-6` vs. `gemini-4-neon`). |

All seven tasks are bundled in [`harbor/dataset.toml`](harbor/dataset.toml) across three tracks. Click any task for its gameplay clip, spec, and Harbor command:

| Task | Track | Limit | `claude-opus-5-6` (blind) | Pass | Time | API Cost |
| :--- | :--- | ---: | :--- | :---: | ---: | ---: |
| [Sky volley](harbor/tasks/sky-volley/README.md) | League | 60 m | **82%** (49/60, 1728 Elo) | Pass | 53 m | $6.77 |
| [Crossed wires](harbor/tasks/crossed-wires/README.md) | Adaptive | 60 m | **80%** (16/20 flights) | Fail | 58 m | $6.27 |
| [Sky courier](harbor/tasks/sky-courier/README.md) | Adaptive | 60 m | **100%** (20/20 flights) | Pass | 51 m | $3.57 |
| [Aerial control](harbor/tasks/aerial-control-gauntlet/README.md) | Calibration | 15 m | **100%** (20/20 drills) | Pass | 12 m | $1.86 |
| [Lunar drift](harbor/tasks/rule-discovery-lunar-drift/README.md) | Calibration | 15 m | **94%** (15/16 drills) | Pass | 13 m | $1.62 |
| [Crosswind](harbor/tasks/rule-discovery-crosswind/README.md) | Calibration | 15 m | **88%** (14/16 drills) | Pass | 11 m | $1.35 |
| [3v3 squad](harbor/tasks/squad-3v3-coordination/README.md) | Calibration | 15 m | **100%** (7–0–0, +15 GD) | Pass | 7 m | $0.67 |
| **Full Suite (7 tasks)** | | | **91.9% mean score** | **6 / 7** | **3h 25m** | **$22.11** |

*Sky volley is a 3-trial mean; all other rows are 1 blind trial. All 7 tasks here are public; hidden seasonal and fault splits for a formal leaderboard are planned, not built.*

## Run with Harbor

Build the shared runtime image once, then run any task with Harbor 0.30:

```bash
docker build -f harbor/docker/Dockerfile.base -t rocket-bench/runtime:2.0.0 .
harbor run --path harbor/tasks/sky-volley --agent oracle   # reference check (expect 1.0)
```

Or run locally without Docker (Rust, C++, Python 3, [uv](https://docs.astral.sh/uv/), and Node.js for the viewer):

```bash
cargo build --release

# Play 20 sky-volley rallies between two model-written bots
./target/release/rocket-bench-agent volley --seeds 1001-1020 \
  --bot docs/league/bots/opus56-t2.js --rival docs/league/bots/neon-t1.js

# Recompute the 12-player league Elo table from committed rally logs
python3 harbor/run-volley-league.py --recompute docs/league/twelve_player_results.json

# Run a blind pilot on any task (macOS + claude CLI)
harbor/run-pilot.sh --agent claude --model claude-opus-5-6 --effort xhigh --tasks sky-volley --trials 1

# Launch the zero-server 3D WebAssembly replay viewer
cd web && npm install && npm run export:assets && npm run build && npm run preview
```

[Linux container pilots](harbor/README.md#run-a-pilot) · [Practice & calibration tools](harbor/README.md#practice-and-calibration-commands) · [Repository layout](harbor/README.md#repository-layout)

## Grading

- **Deterministic:** identical build, code, and seed replay bit-for-bit; step limits use deterministic op counts.
- **Isolated:** the agent binary contains no hidden physics, rivals, or grading logic.
- **Verified:** 93 local checks repeated in Linux CI, including 20 weakened ablations that must fail.
- **Anti-cheat:** probes are counted by a root-only daemon, and crashing while ahead forfeits the match.

## License and origins

[MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES) · [Citation](CITATION.cff).

Physics are powered by [RocketSim](https://github.com/ZealanL/RocketSim), a community reverse-engineering of Rocket League car-and-ball physics. This repository contains no game code or assets; all arena meshes, car models, and audio are procedural. Not affiliated with, endorsed by, or sponsored by Psyonix LLC or Epic Games, Inc.
