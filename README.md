<div align="center">

# rocket-bench

**AI models write code that drives cars in a 3D soccer simulator, sometimes under physics they have to figure out.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tasks: Harbor](https://img.shields.io/badge/Tasks-Harbor%200.30-111827.svg)](harbor/)

<img src="docs/media/hero-llm-3v3.gif" alt="A 3v3 match between two model-written bots, with each car's current role shown as a label" width="840" />

*A 3v3 match between two bots written by language models. Labels show what each car is trying to do.*

</div>

## What it tests

A model gets a simulator, a time limit and a task. It has to submit working code, and the code is graded
by playing: no human or model judges the result.

| Task | The model has to... |
| :--- | :--- |
| [Aerial control](harbor/tasks/aerial-control-gauntlet/) | write a driver that shoots, saves and flies in 20 drills |
| [Lunar drift](harbor/tasks/rule-discovery-lunar-drift/) | work out changed gravity, bounce and thrust from at most 12 experiments, then play 16 unseen drills under them |
| [Crosswind](harbor/tasks/rule-discovery-crosswind/) | do the same in a world with sideways gravity and thick air |
| [3v3 squad](harbor/tasks/squad-3v3-coordination/) | write one program that runs separately in three cars and wins as a team without communicating |

<div align="center">

<img src="docs/media/lunar-drift.gif" alt="A car scoring in the low-gravity Lunar Drift world" width="840" />

*Lunar Drift: gravity is −240 uu/s² (0.37× standard) and the ball keeps 88% of its speed on each bounce.*

</div>

## Pilot results

| Task | `claude-opus-5` | `claude-opus-5-5` run 1 | `claude-opus-5-5` run 2 | Gemini Neon (XHigh)* |
| :--- | :---: | :---: | :---: | :---: |
| Aerial control | pass | fail | pass | pass |
| Lunar drift | fail | fail | fail | fail |
| Crosswind | fail | fail | fail | fail |
| 3v3 squad | fail | fail | fail | pass |
| **Total** | **1/4** | **0/4** | **1/4** | **2/4** |

<sub>* An internal preview checkpoint, not a public model name. Opus 5.5 run 1 was not told about the 15-minute limit; run 2 was.</sub>

**This is one attempt per cell on an older version (v1) of the tasks**, so do not read it as a ranking. The
tasks have since been hardened (v1.1) and will be rerun with at least five attempts per cell. In v1, models
identified 17 of 18 hidden constants but never passed a discovery task; known defects in v1 mean we cannot
yet say why. [Full numbers, both runs, and what was wrong with v1](docs/PILOT_RESULTS.md).

On the separate 3v3 ladder, the Opus 5.5 bot ranks first, but two simple hand-written baselines
(`native:aerial` and `native:striker`) rank second and third, ahead of Gemini Neon and all of our advanced `pro-*` bots.

> The constants of Lunar Drift and Crosswind are published in this repository, so both are worked examples and
> no longer secret. Hidden evaluation suites use new worlds that have never been public.

## How grading stays honest

- **Repeatable.** The same code and seed replay the same match bit for bit on the same build. Compute limits
  are counted in operations, not milliseconds.
- **Separated.** The agent's tool has no hidden physics and no grader in it. A separate root-only process
  serves the hidden world and counts the experiments.
- **Checked against cheats.** Crashing while ahead loses the match, a save needs a touch, and one attacker
  with two parked cars fails the squad task even when it wins.

`./harbor/verify-local.sh` tests all of this. [How it works](harbor/README.md).

## Quick start

You need Rust, Python 3 and [uv](https://docs.astral.sh/uv/); Node.js for the web viewer. Build from the repository root, because the
build settings in `.cargo/config.toml` are what make matches repeatable.

```bash
cargo build --release
./harbor/verify-local.sh          # all tasks: reference solutions, cheats, experiment limit (about 2 min)

# Try a bot the way an agent would: practice drills, your own physics, a 3v3 match
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js --gravity-z -240
./target/release/rocket-bench-agent match --blue bots/gemini-neon-xhigh/dist/bot.js --orange bots/claude-opus-5-5/dist/bot.js

# Host tools: the graded gauntlet and the ladder
./target/release/rocket-bench gauntlet --bot bots/gemini-neon-xhigh/manifest.json
./target/release/rocket-bench calibrate --bot bots/my-bot/manifest.json
```

The viewer runs the same physics in the browser as WebAssembly (about 550 KB) and needs no server:

```bash
cd web && npm install && npm run export:assets && npm run build && npm run preview
```

## Repository

| Path | Contents |
| :--- | :--- |
| `crates/sim` | Arena, matches, practice drills and the reproducible stepping layer |
| `crates/runtime` | Sandboxes for JavaScript (QuickJS) and WebAssembly (Wasmtime) bots, plus native baselines |
| `crates/agent` | `rocket-bench-agent`, the only tool agents get |
| `crates/probed` | `rocket-bench-probed`, the hidden-world daemon |
| `crates/verifier`, `crates/server` | Graded drills, hidden worlds and scoring; `rocket-bench`, the host CLI and live server |
| `harbor/` | The four tasks, their images and reference solutions |
| `bots/`, `sdk/ts`, `eval/` | Example bots, the TypeScript SDK and a multi-provider eval harness |
| `web/`, `wasm/` | Browser viewer and the WebAssembly build of the physics |

## License and origins

MIT, see [LICENSE](LICENSE). Third-party software and licenses are listed in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).

The physics come from [RocketSim](https://github.com/ZealanL/RocketSim), a community project that reverse-engineers the
car-and-ball physics of the video game Rocket League. This repository contains no game code or assets: the arena is
procedurally generated from published dimensions, and the models and sounds are our own. The project is
not affiliated with, endorsed by or sponsored by Psyonix LLC or Epic Games, Inc.
