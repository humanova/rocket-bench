<div align="center">

# rocket-bench

**AI models write the code that flies and drives cars in a 3D soccer simulator. The simulator decides whether it works.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI: Harbor](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml/badge.svg)](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml)
[![Tasks: Harbor](https://img.shields.io/badge/Tasks-Harbor%200.30-111827.svg)](harbor/)

<img src="docs/media/hero-llm-3v3.gif" alt="A 3v3 match between two model-written bots, with each car's current role shown as a label" width="840" />

*A 3v3 match between two bots written by language models. Labels show what each car is trying to do.*

</div>

A model gets a simulator, a time limit and a task, and submits a program. The program is graded by playing: no human or model judges the
result, and grading needs only CPUs.

| Tier | Tasks | Time per task | `claude-opus-5-6` (xhigh), one blind attempt per task (previous spec: v2.1 / v1.1) |
| :--- | :--- | :--- | :--- |
| **Frontier (v2.2.0)** | 3 | 1 hour | **0 of 3** *(on v2.1)* |
| **Warm-up (v2.2.0)** | 4 | 15 minutes | **4 of 4**, for $5.50 *(on v1.1)* |

These are single attempts on the previous spec, a first look and not a pass rate (`v2.2.0` adds container limits,
accurate operation-counting rules, `sky-courier`'s 0.1 s minimum boost burn, and replay saving to the task specs).
[Results so far](#results-so-far) has the details, including one frontier task that the same model did solve when it
could use a C++ compiler.

## The tasks

**Frontier tier.** One skill, keeping a ball in the air with a flying car, tested in three settings:

| Task | The model has to write a pilot that... | What makes it hard |
| :--- | :--- | :--- |
| [Sky courier](harbor/tasks/sky-courier/) | carries the ball through a chain of beacons in mid-air for 45 seconds without anything coming down | every touch disturbs the next one, and a flight takes about 170 of them |
| [Crossed wires](harbor/tasks/crossed-wires/) | does that in a car that keeps breaking: steering gets scrambled, commands arrive late, the thruster is bent | nobody tells the pilot what broke, and the ball does not wait until they have found out |
| [Sky volley](harbor/tasks/sky-volley/) | wins volleyball rallies in mid-air against three hidden rivals that learned the game by self-play | the other side of the net punishes every weak shot, and the model may visit the rivals only 12 times |

<div align="center">

<img src="docs/media/sky-courier.gif" alt="Sky courier: a rocket car balancing a ball in mid-air through three floating beacons" width="840" />

*Sky courier, flown by the reference solution. The green beacon is next, the white one comes after it.*

<img src="docs/media/sky-volley.gif" alt="Sky volley: two rocket cars rallying and spiking a ball over a mid-air net" width="840" />

*Sky volley: mid-air 1v1 over a 700 uu net. The rival learned the game in 500 million steps of self-play.*

</div>

**Warm-up tier.** Fully specified, and solved by the strongest model we tried:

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

## Results so far

All attempts are blind, one per task, by `claude-opus-5-6` at `--effort xhigh`.

**v1.1 is solved.** It passed all four warm-up tasks, which is why the frontier tier exists.

| Warm-up task (v1.1, 900 s) | Result | Time | Cost |
| :--- | :--- | ---: | ---: |
| Aerial control | pass, 20/20 drills | 731 s | $1.86 |
| Lunar drift | pass, 15/16 drills, all constants exact, 5 of 12 experiments | 756 s | $1.62 |
| Crosswind | pass, 14/16 drills, all constants exact, 8 of 12 experiments | 662 s | $1.35 |
| 3v3 squad | pass, 7 wins of 7 | 434 s | $0.67 |

**The frontier tier has been rebuilt once.** Version 2.0 had two other tasks next to Sky courier: finding an unknown law of nature from 16 noisy
throws, and understanding strangers who speak by driving. The model solved both, so we retired them. What held was control through contact, and
the two new tasks of v2.1 build on it.

| Frontier task (3600 s) | Version | Result | Time | Cost |
| :--- | :--- | :--- | ---: | ---: |
| Missing law | v2.0, retired | pass, 32/32 throws | 2233 s | $3.96 |
| Waggle dance | v2.0, retired | pass, 40/40 games | 1052 s | $2.36 |
| Sky courier | v2.0 and v2.1 | **fail**, 4/20 flights (needs 18); two more at 9 of 10 beacons | 3248 s | $5.98 |
| Crossed wires | v2.1 | **fail**, 0/20 flights (needs 17); 0 to 2 beacons each | 3509 s | $7.82 |
| Sky volley | v2.1 | **fail**, 11, 13 and 9 of 20 rallies against the three rivals (needs 12 each) | 3354 s | $7.25 |

**With a C++ compiler, the model solved Crossed wires.** In an earlier attempt our pilot sandbox still let it use the Mac's `clang++`, which the task's
container does not have. It wrote a fast simulator, trained a network in it and flew 18/20 (2615 s, $5.77). So the task can be solved within the hour by an
agent with a compiler. No agent has yet solved any of the three with only the tools of the container. The pilots ran on a Mac in a sandbox
that imitates the container, not in the container itself. [Full results and transcript findings](docs/PILOT_RESULTS.md).

**What we have measured ourselves** is that the three tasks can be solved and that shortcuts fail:

| Frontier task | Needed to pass | Reference | Best shortcut |
| :--- | :---: | :---: | :--- |
| Sky courier | 18 / 20 flights | 20 / 20 | 0 / 20: tuned feedback, predictive control, or learning in a homemade simulator |
| Crossed wires | 17 / 20 flights | 19 / 20 | 8 / 20: the reference without its model of the delay |
| Sky volley | 12 / 20 rallies against each rival | 19, 18 and 18 | 16, 11 and 1: rival 1 itself |

The references are privileged: they were trained with far more simulation than the tools of a task can deliver in an hour. They show that
a task is solvable, not that it is solvable in an hour.

> Everything graded here is in this repository, including the hidden worlds and the reference solutions. These seven tasks
> are worked examples. A hidden evaluation split has to use new worlds, faults, rivals and seeds that have never been public.

## How grading stays honest

- **Repeatable.** The same code and seed replay the same match bit for bit on the same build. Per-step compute limits
  are counted in deterministic operations (with a 2 s wall-time backstop per step and a suite wall-clock grading cutoff).
- **Separated.** The agent's tool has no hidden physics, rivals or grader in it. A separate root-only process
  serves the hidden world and counts the experiments.
- **Controlled.** Every frontier task ships with [ablations](harbor/ablations/), twenty in all: plausible submissions that lack something the
  task is about and have to fail. Among them is the bot that `claude-opus-5-6` submitted for Sky courier.
- **Checked against cheats.** Crashing while ahead loses the match, a save needs a touch, and one attacker
  with two parked cars fails the squad task even when it wins.

`./harbor/verify-local.sh` tests all of this, and CI repeats it in the real containers on linux/amd64. [How it works](harbor/README.md).

## Quick start

You need Rust, Python 3 and [uv](https://docs.astral.sh/uv/); Node.js for the web viewer. Build from the repository root, because the
build settings in `.cargo/config.toml` are what make matches repeatable.

```bash
cargo build --release
./harbor/verify-local.sh          # all tasks: reference solutions, ablations, cheats, limits (about 5 min)

# Try a bot the way an agent would: practice drills, your own physics, a 3v3 match
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js --gravity-z -240
./target/release/rocket-bench-agent match --blue bots/gemini-preview-xhigh/dist/bot.js --orange bots/claude-opus-5-5/dist/bot.js

# The practice commands of the frontier tasks
./target/release/rocket-bench-agent courier --bot harbor/tasks/sky-courier/solution/courier.js --seeds 1-5
./target/release/rocket-bench-agent courier --broken --bot harbor/tasks/crossed-wires/solution/pilot.js --seeds 1-5
./target/release/rocket-bench-agent volley --bot harbor/tasks/sky-volley/solution/player.js --seeds 1-5   # against itself

# Host tools: the graded gauntlet and the ladder
./target/release/rocket-bench gauntlet --bot bots/gemini-preview-xhigh/manifest.json
./target/release/rocket-bench calibrate --bot bots/my-bot/manifest.json
```

The viewer runs the same physics in the browser as WebAssembly (about 550 KB) and needs no server:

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
| `harbor/` | The seven tasks, their images, reference solutions and ablations; the [benchmark proposal](harbor/KAGGLE_PROPOSAL.md) |
| `docs/` | [Pilot results](docs/PILOT_RESULTS.md) and the clips on this page |
| `bots/`, `sdk/ts`, `eval/` | Example bots, the TypeScript SDK and a multi-provider eval harness |
| `web/`, `wasm/` | Browser viewer and the WebAssembly build of the physics |

## License and origins

MIT, see [LICENSE](LICENSE). Third-party software and licenses are listed in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).

The physics come from [RocketSim](https://github.com/ZealanL/RocketSim), a community project that reverse-engineers the
car-and-ball physics of the video game Rocket League. This repository contains no game code or assets: the arena is
procedurally generated from published dimensions, and the models and sounds are our own. The project is
not affiliated with, endorsed by or sponsored by Psyonix LLC or Epic Games, Inc.
