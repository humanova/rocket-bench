<div align="center">

# rocket-bench

**AI models write the real-time code that flies and drives cars in a 3D physics simulator. The simulator — and head-to-head matches against other models' bots — decide whether it works.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI: Harbor](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml/badge.svg)](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml)
[![Tasks: Harbor](https://img.shields.io/badge/Tasks-Harbor%200.30-111827.svg)](harbor/)

<img src="docs/media/hero-llm-3v3.gif" alt="A 3v3 match between two model-written bots, with each car's current role shown as a label" width="840" />

*A 3v3 match between two bots written by language models. Labels show what each car is trying to do.*

</div>

A model gets a deterministic 120 Hz rigid-body physics simulator, a fixed time and probe budget, and a task, and submits a self-contained real-time 30 Hz control program (`/app/bot.js`). The simulator grades every run on CPUs with zero human or LLM judges, and any graded match can be replayed in 3D in a browser.

### Headline result: `sky-volley` Code-Synthesis League (`v2.2.0`, 12 players, 2,640 rallies)

After `claude-opus-5-6` (`xhigh`) solved `v1.1` (4/4), `v2.0` (2/3), failed spec-confounded `v2.1` (0/3), and then solved frozen `v2.2.0` (`2/3` blind + `16/20` on the 3rd), we tested **head-to-head play** among model-written `sky-volley` bots anchored against 20M / 100M / 500M-step self-play RL checkpoints (3 independent 1-hour blind trials per model, 2,640 balanced rallies across two disjoint seed sets, `0` bot faults):

| Model (3 blind `v2.2.0` trials each) | Mean Elo | Trial SD | Individual trials | Head-to-head vs. next model (360 rallies) | Fixed-rival mean (`/60`) |
| :--- | ---: | ---: | :--- | :--- | ---: |
| **`claude-opus-5-6`** (`xhigh`) | **1727.9** | 55.2 | `1778, 1737, 1669` | **299–61 (83.1%)**, 9W/0T/0L (`t = 6.24`) vs. Gemini 4 Neon | 49.0 (81.7%, 3/3 pass) |
| **`gemini-4-neon`** (`XHIGH`) | **1406.6** | 70.0 | `1483, 1393, 1345` | **224–136 (62.2%)**, 6W/3T/0L (`t = 1.56`, unresolved at `n=3`) vs. Opus 5.5 | 18.3 (30.6%, 0/3 pass) |
| **`claude-opus-5-5`** (`xhigh`) | **1303.6** | 90.4 | `1366, 1345, 1200` | — | 11.3 (18.9%, 0/3 pass) |

- **Strong top-tier separation (with honest caveats):** one-way ANOVA **`F(2, 6) = 27.36`**, **`η² = 0.901`**. `claude-opus-5-6` separates cleanly from both `gemini-4-neon` (`Welch t = 6.24`) and `claude-opus-5-5` (`Welch t = 6.94`), while `gemini-4-neon` vs. `claude-opus-5-5` (`+103` Elo, `t = 1.56`, `p ≈ 0.19`) is not yet resolved at `n=3`. Four weaker bots (`neon-t2`, `neon-t3`, `opus55-t1`, `opus55-t2`) won only `1 / 240` serves among themselves, and two `claude-opus-5-5` runs exited early at ~10 min believing they were out of time.
- **Strictly transitive and reproducible:** **`0 / 220` bot-level 3-cycles**, Spearman **`ρ = 0.9930`** across two disjoint seed sets on the same 12 bots, and reproducible directly from committed bots and raw results: `python3 harbor/run-volley-league.py --recompute docs/league/twelve_player_results.json`.
- **RL anchor calibration:** `rival_2` (500M steps) sits at `1718.5` Elo (inside `claude-opus-5-6`), `rival_1` (100M) at `1550.2`, and `rival_0` (20M) at `1416.9` (inside `gemini-4-neon`).
- **Why head-to-head beats fixed rivals:** in a separate 7-player round-robin (`1,680` rallies, `ρ = 0.9643`, `0 / 35` cycles), our 300M-step RL `reference` crushed `rival_0/1/2` (`78–2`, `78–2`, `71–9`) yet lost `8–72`, `15–65`, and `16–64` against out-of-distribution Opus 5.6 bots.

[Full pilot & league results](docs/PILOT_RESULTS.md) · [Kaggle Benchmark Fund proposal](harbor/KAGGLE_PROPOSAL.md)

## The tasks (`v2.2.0`)

**Head-to-head & continuous-control frontier tasks (3600 s):**

| Task | The model has to write a program that... | Current status on `v2.2.0` |
| :--- | :--- | :--- |
| [Sky volley](harbor/tasks/sky-volley/) | wins mid-air 1v1 volleyball rallies over a 700 uu net (12 visits to 3 hidden RL rivals) and competes head-to-head in the league | **Core league benchmark:** separates `claude-opus-5-6` (`1728`) cleanly from `gemini-4-neon` (`1407`) and `claude-opus-5-5` (`1304`); Neon vs. Opus 5.5 unresolved at `n=3` |
| [Crossed wires](harbor/tasks/crossed-wires/) | carries a ball through mid-air beacons for 45 s in a car whose wiring, command lag and thruster keep breaking unannounced | **Continuous adaptive track:** blind `claude-opus-5-6` missed the binary bar (`16/20`, `7.9` mean beacons) vs. `20/20` (`13.6` mean) with hinted PPO |
| [Sky courier](harbor/tasks/sky-courier/) | carries a ball through mid-air beacons for 45 s with a healthy car and infinite boost | **Graduated diagnostic:** solved `20/20` blind (`14.2` mean beacons) by `claude-opus-5-6` on `v2.2.0` once the 0.1 s boost burn and op-counting specs were fixed |

<div align="center">

<img src="docs/media/sky-volley.gif" alt="Sky volley: two rocket cars rallying and spiking a ball over a mid-air net" width="840" />

*Sky volley: mid-air 1v1 over a 700 uu net. Models synthesize real-time 30 Hz controllers that play both hidden RL anchors and each other.*

<img src="docs/media/sky-courier.gif" alt="Sky courier: a rocket car balancing a ball in mid-air through three floating beacons" width="840" />

*Sky courier and Crossed wires: contact-rich closed-loop flight through floating beacons (with unannounced mid-flight breakdowns in Crossed wires).*

</div>

**Public warm-up & regression tier (900 s, solved 4/4 by `claude-opus-5-6` for $5.50):**

| Task | The model has to... |
| :--- | :--- |
| [Aerial control](harbor/tasks/aerial-control-gauntlet/) | write a driver that shoots, saves and flies in 20 drills |
| [Lunar drift](harbor/tasks/rule-discovery-lunar-drift/) | work out changed gravity, bounce and thrust from at most 12 experiments, then play 16 unseen drills under them |
| [Crosswind](harbor/tasks/rule-discovery-crosswind/) | do the same in a world with sideways gravity and thick air |
| [3v3 squad](harbor/tasks/squad-3v3-coordination/) | write one program that runs separately in three cars and wins as a team without communicating |

<div align="center">

<img src="docs/media/lunar-drift.gif" alt="A car scoring in the low-gravity Lunar Drift world" width="840" />

*Lunar drift: gravity is −240 uu/s² (0.37× standard) and the ball keeps 88% of its speed on each bounce.*

</div>

## What our empirical progression showed

We built `rocket-bench` by letting `claude-opus-5-6` (`--effort xhigh`) try to break every version:

| Version | Tasks | Blind `claude-opus-5-6` (`xhigh`) | What we learned |
| :--- | :--- | :---: | :--- |
| `v1.1` | 4 warm-up tasks (900 s) | **4/4** ($5.50) | Stationary specs and scripted opponents are saturated for top models |
| `v2.0` | `missing-law`, `waggle-dance`, `sky-courier` (3600 s) | **2/3** ($12.29) | Static inverse problems fall; retired `missing-law` & `waggle-dance` |
| `v2.1` | `sky-courier`, `crossed-wires`, `sky-volley` (3600 s) | **0/3** ($21.05) | Audit found spec defects (omitted 0.1 s boost burn in `sky-courier`, understated QuickJS op costs) |
| `v2.2.0` (hinted) | Same 3 tasks, no compiler, `NW=2` Node workers | **3/3** (`20/20`, `20/20`, `50/60`) | Proved all 3 solvable in <1 hr without `g++` (all three hinted runs built raw WebAssembly modules in Node.js) |
| `v2.2.0` (blind) | Same 3 tasks, frozen specs, no hints, no compiler | **2/3** + `16/20` (`20/20`, `16/20`, `52/60`) | Single-agent binary tasks saturate on Opus 5.6; **head-to-head `sky-volley` league** separates models cleanly (`η² = 0.901`, `0/220` cycles) |

All `v2.2.0` pilots ran on a 10-core macOS host (Claude in `sandbox-exec` blocking compilers and the repo; Gemini 4 Neon in isolated zero-history Antigravity subagents audited for zero outside reads, zero web calls, and zero compilers). All 7 task containers pass `harbor run` (`oracle=1.0`, `nop=0.0`) and isolation checks in `linux/amd64` CI ([run `51521961719`](https://github.com/humanova/rocket-bench/actions/runs/51521961719)). [Full results and methodology](docs/PILOT_RESULTS.md).

> Everything graded in these seven worked-example tasks is public in this repository. Evaluation splits for a formal leaderboard use hidden worlds, fault seeds, seasonal court variants, and unseen RL anchors that are never committed publicly.

## How grading stays honest

- **Repeatable.** The same code and seed replay the same match bit for bit on the same build. Per-step compute limits
  are counted in deterministic operations (with a 2 s wall-time backstop per step and a suite wall-clock grading cutoff).
- **Separated.** The agent's tool has no hidden physics, rivals or grader in it. A separate root-only process
  serves the hidden world and counts the experiments.
- **Controlled.** Every frontier task ships with [ablations](harbor/ablations/), twenty in all, plus unit tests in
  `harbor_tasks.rs` that check every documented limit against `task.toml`, `tests/test.sh`, and QuickJS's measured op costs.
- **Checked against cheats.** Crashing while ahead loses the match, a save needs a touch, one attacker with two parked
  cars fails the squad task even when it wins, and `tests/test.sh` saves every graded frontier replay (`.rsim.gz`).

`./harbor/verify-local.sh` tests all 93 checks locally, and CI repeats them in real `linux/amd64` containers. [How it works](harbor/README.md).

## Quick start

You need Rust, Python 3 and [uv](https://docs.astral.sh/uv/); Node.js for the web viewer. Build from the repository root, because the
build settings in `.cargo/config.toml` are what make matches repeatable.

```bash
cargo build --release
./harbor/verify-local.sh          # all 7 tasks: reference solutions, ablations, cheats, limits, replays (~4 min)

# Try a bot the way an agent would: practice drills, your own physics, a 3v3 match
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js --gravity-z -240
./target/release/rocket-bench-agent match --blue bots/gemini-4-neon-xhigh/dist/bot.js --orange bots/claude-opus-5-5/dist/bot.js

# The practice commands of the v2.2.0 tasks (head-to-head volley or courier)
./target/release/rocket-bench-agent volley --bot harbor/tasks/sky-volley/solution/player.js --rival harbor/tasks/sky-volley/environment/rival_2.js --seeds 1-20
./target/release/rocket-bench-agent courier --bot harbor/tasks/sky-courier/solution/courier.js --seeds 1-5
./target/release/rocket-bench-agent courier --broken --bot harbor/tasks/crossed-wires/solution/pilot.js --seeds 1-5

# Host tools: the graded gauntlet and the ladder
./target/release/rocket-bench gauntlet --bot bots/gemini-4-neon-xhigh/manifest.json
./target/release/rocket-bench calibrate --bot bots/my-bot/manifest.json
```

The viewer runs the same physics in the browser as WebAssembly (about 550 KB) and needs no server — including a real `claude-opus-5-6` vs. `gemini-4-neon` head-to-head `sky-volley` replay in the Replays drawer:

```bash
cd web && npm install && npm run export:assets && npm run build && npm run preview
```

## Repository

| Path | Contents |
| :--- | :--- |
| `crates/sim` | Arena, matches, practice drills, the frontier games and the reproducible stepping layer |
| `crates/runtime` | Sandboxes for JavaScript (QuickJS) and WebAssembly (Wasmtime) bots, plus native baselines |
| `crates/agent` | `rocket-bench-agent`, the only tool agents get |
| `crates/probed` | `rocket-bench-probed`, the hidden-world daemon |
| `crates/verifier`, `crates/server` | Graded drills, hidden worlds and scoring; `rocket-bench`, the host CLI and live server |
| `harbor/` | The seven Harbor 0.30 tasks (`v2.2.0`), container pilot harness, ablations, and the [Kaggle proposal](harbor/KAGGLE_PROPOSAL.md) |
| `docs/` | [Pilot & league results](docs/PILOT_RESULTS.md) and README media clips |
| `bots/`, `sdk/ts`, `eval/`, `scripts/` | Example bots, TypeScript SDK, multi-provider eval harness, and transcript scrubber |
| `web/`, `wasm/` | Zero-server 3D WebAssembly viewer (with GitHub Pages workflow) and bundled showcase replays |

## License and origins

MIT, see [LICENSE](LICENSE). Third-party software and licenses are listed in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES). Citation metadata is in [CITATION.cff](CITATION.cff).

The physics come from [RocketSim](https://github.com/ZealanL/RocketSim), a community project that reverse-engineers the
car-and-ball physics of the video game Rocket League. This repository contains no game code or assets: the arena is
procedurally generated from published dimensions, and the models and sounds are our own. The project is
not affiliated with, endorsed by or sponsored by Psyonix LLC or Epic Games, Inc.
