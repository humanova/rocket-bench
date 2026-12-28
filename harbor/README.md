# Harbor tasks

Seven [Harbor](https://harborframework.com) 0.30 tasks (`schema_version = "1.4"`) in three tracks. The reference solution of each must
score 1.0, and a submission that does nothing must score 0.0. This page covers what is graded, how to run the tasks, who can see
what, and how the tasks were calibrated. For what models have scored, see the [evaluation report](../docs/PILOT_RESULTS.md).
Each task also has a page of its own with a clip, the pass mark, pilot results and commands to try it.

[Home](../README.md) · [Run with Harbor](#run-with-harbor) · [Who can see what](#who-can-see-what) ·
[Practice commands](#practice-and-calibration-commands) · [Verify](#verify) · [Run a pilot](#run-a-pilot) · [Run a league](#run-a-league) ·
[Repository layout](#repository-layout) · [Calibration (spoilers)](#how-the-60-minute-tasks-were-calibrated)

**League**: bots play each other, 60 minutes

| Task | Submission | What counts | Reference solution |
| :--- | :--- | :--- | :--- |
| [`squad-3v3-coordination`](tasks/squad-3v3-coordination/README.md) | `bot.js` for all cars, or `car1.js` to `car3.js` | **League Elo** in 3v3 soccer against other squads and two scripted ones. Pass mark (qualifier): 5/7 wins, goal difference +5, coordination and per-car participation gates | 7-0-0, +12 in the qualifier |
| [`sky-volley`](tasks/sky-volley/README.md) | `bot.js` | **League Elo** from head-to-head play against other bots and RL anchors. Pass mark: 12/20 rallies against each of 3 hidden rivals | 19, 18 and 18 of 20 with 3 of 12 visits, but it overfits the fixed rivals and loses to unfamiliar bots |

**Adaptive Control**: keep a ball in the air while flying, 60 minutes

| Task | Submission | What counts | Reference solution |
| :--- | :--- | :--- | :--- |
| [`crossed-wires`](tasks/crossed-wires/README.md) | `bot.js` | **Mean beacons per flight** under unannounced breakdowns. Pass mark: 17/20 flights of 45 s with ≥8 beacons | 19/20, 13.5 beacons on average |
| [`sky-courier`](tasks/sky-courier/README.md) | `bot.js` | Pass mark: 18/20 flights of 45 s with ≥10 beacons. Solved blind, so it serves as the healthy-car baseline | 20/20, worst flight 14 beacons |

**Calibration**: shorter tasks for onboarding, smaller models and regression checks, 15 minutes

| Task | Submission | Pass mark | Reference solution |
| :--- | :--- | :--- | :--- |
| [`aerial-control-gauntlet`](tasks/aerial-control-gauntlet/README.md) | `bot.js` | 17/20 drills, 4/5 in open net, saves and aerials | 19/20 |
| [`rule-discovery-lunar-drift`](tasks/rule-discovery-lunar-drift/README.md) | `bot.js`, `physics_report.json` | 3 constants, 12/16 unseen drills, half of every category | 16/16, 5 of 12 probes |
| [`rule-discovery-crosswind`](tasks/rule-discovery-crosswind/README.md) | `bot.js`, `physics_report.json` | same | 16/16, 5 of 12 probes |

Harbor's reward is pass or fail against the pass mark. League Elo is computed [separately](#run-a-league) from the finished bots.
Every gate, tolerance, container limit, and per-step operation-counting rule is stated in the task's `instruction.md`;
`harbor_tasks.rs` fails if the text disagrees with `suite.json`, `task.toml`, `tests/test.sh`, or QuickJS's measured
operation costs.

## Run with Harbor

You need Docker and Harbor 0.30. All task images copy their binaries from one base image, so build that first. The release, the dataset and
this image share one version. A task keeps its own version until it changes, so most tasks are still at 2.2.0:

```bash
docker build -f harbor/docker/Dockerfile.base -t rocket-bench/runtime:2.4.0 .

# One task
harbor run --path harbor/tasks/sky-volley --agent oracle

# All seven, with the reference solution and with an empty submission
for t in harbor/tasks/*/; do
  harbor run --path "$t" --agent oracle     # expect 1.0
  harbor run --path "$t" --agent nop        # expect 0.0
done
```

The base image build itself fails if an agent-side binary contains verifier strings or the compiler did not pick up the
reproducibility settings. [`.github/workflows/publish-runtime.yml`](../.github/workflows/publish-runtime.yml) builds and pushes
`ghcr.io/humanova/rocket-bench-runtime:<tag>` on `linux/amd64` and prints its immutable `@sha256` digest so task Dockerfiles can pin it.

## Who can see what

| Binary | Where | Contents |
| :--- | :--- | :--- |
| `rocket-bench-agent` | agent container, as `rocket-bench` | Simulator, practice drills, sparring, courier flights, volleyball, probe client. No hidden physics, rivals, graded cases or scoring |
| `rocket-bench-probed` | agent container, root only (0700) | Reads the hidden world from `/etc/rocket-bench` (`profile.json` and, for `sky-volley`, the three rivals, all 0600), answers on a Unix socket, counts probes in `/var/lib/rocket-bench` (0700). No compiled-in worlds or drills |
| `rocket-bench` | verifier container only | Everything |

- **`simulate`**, **`match`**, **`courier`** and **`volley`** are unlimited and run under physics and against opponents the caller chooses.
  **`probe`** runs in the hidden world, 12 times per task. A request cannot name a world, change the limit or pass a file path, and a
  probe is recorded on disk before it runs.
- **Hidden rivals are scripts, not Rust.** They are loaded at run time by the daemon and the verifier, so they cannot leak through a
  binary. Their identifiers carry the prefix `sv_`, and builds fail if it shows up in an agent-side binary.
- **Nothing is hidden in `sky-courier` and `crossed-wires` except the graded seeds.** Bots are not told the seed of their run, and the
  graded seeds of `crossed-wires` have 16 digits, so that nobody can guess the coming breakdowns from the start of a run.
- The daemon starts from the image entrypoint, and the task's health check starts it again if a provider skips entrypoints.
  Agent commands run as the unprivileged user `agent`.
- `tests/test.sh` records a zero before it starts. Syntax errors, missing exports, crashes and slow bots are graded 0 with an
  explanation in `diagnostics.json`; a non-zero exit means the verifier itself is broken.
- The three flying tasks (`sky-courier`, `crossed-wires`, `sky-volley`) save their graded replays with the verifier logs. Their reward file also
  has `progress`, the mean share of what each case needed. It does not count towards the reward, but tells a near miss from a crash.

## Practice and calibration commands

Run these from the repository root after `cargo build --release`. The build settings in `.cargo/config.toml` are what make matches
repeatable, so do not build from a subdirectory. Swap in your own `bot.js` anywhere.

**What an agent can do.** Inside a task container this binary is called `rocket-bench`:

```bash
# The 12 practice drills, under standard physics and under physics of your own
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js --gravity-z -400

# A 3v3 match between two model-written squads, saved as a replay
./target/release/rocket-bench-agent match --blue bots/gemini-4-neon-xhigh/dist/bot.js \
  --orange bots/claude-opus-5-5/dist/bot.js --out /tmp/match.rsim.gz

# Beacon flights, in a healthy car and in one that keeps breaking
./target/release/rocket-bench-agent courier --bot harbor/tasks/sky-courier/solution/courier.js --seeds 1-5
./target/release/rocket-bench-agent courier --broken --bot harbor/tasks/crossed-wires/solution/pilot.js --seeds 1-5

# Volleyball: the reference against the strongest rival
./target/release/rocket-bench-agent volley --bot harbor/tasks/sky-volley/solution/player.js \
  --rival harbor/tasks/sky-volley/environment/rival_2.js --seeds 1-20
```

**Host tools.** These know the graded cases, so never give this binary to an agent:

```bash
# A 20-drill gauntlet with a score per category
./target/release/rocket-bench gauntlet --bot bots/gemini-4-neon-xhigh/manifest.json

# Rate a bot of your own on the 3v3 ladder (gauntlet plus matches; updates replays/leaderboard.json)
./target/release/rocket-bench calibrate --bot bots/my-bot/manifest.json

# Grade a bot on a task's graded suite and save one replay per flight
./target/release/rocket-bench eval-suite --suite harbor/tasks/sky-courier/tests/suite.json \
  --bot harbor/tasks/sky-courier/solution/courier.js --replays /tmp/replays --max-wall-secs 600
```

**Watch a replay.** The viewer runs the same physics in the browser as WebAssembly and needs no server. Drop any `.rsim.gz` file onto
the page, or pick a match from a league table or the Replays drawer:

```bash
cd web && npm install && npm run export:assets && npm run build && npm run preview
```

The tables, matches and bot code on the page come from the results in [`docs/league`](../docs/league). After a new season, build
them again with `npm run export:leagues`. It replays each match shown and stops if a score differs from the recorded season.

## Verify

```bash
cargo build --release        # from the repository root
./harbor/verify-local.sh     # about 5 minutes, no Docker
```

This runs the real solutions with the real agent binary against the real probe daemon, then grades them with each task's
`test.sh`. It also checks that agent-side binaries hold no secrets, that the probe after the last one is refused (also after a daemon
restart), and that all of these fail:

- broken submissions;
- the twenty [ablations](ablations/) of the three flying tasks (those that change an existing bot name it in `// extends` lines);
- the unadapted `pro-*` bots on both discovery tasks, even when handed the correct constants;
- a squad with [one attacker and two parked cars](ablations/parked_cars.js), which wins 6 of 7 matches and passes every gate except
  participation.

`verify-local.sh sky-courier` checks a single task.

[`harbor-ci.yml`](../.github/workflows/harbor-ci.yml) repeats this on linux/amd64 and adds what needs containers: it builds every image,
checks that the `agent` user can read neither the hidden world nor the counter, and grades oracle and nop with `harbor run`.

At tag `v2.2.0` all seven tasks passed both (December 2026, commit `4bb78ef`, CI run `51521961719`). The runtime image and the soccer task have
changed since: its instructions, time limit, Python packages and submission format are new, its graded matches are not.

| Check | Where | Result |
| :--- | :--- | :--- |
| `verify-local.sh` | arm64 macOS and linux/amd64 | pass |
| Image builds, including the search for verifier strings | linux/amd64 containers | 7 of 7 |
| `agent` user cannot read the hidden world, the counter or the daemon | linux/amd64 containers | 3 of 3 tasks with a hidden world |
| Probe 13 refused, also after a container restart | linux/amd64 containers | 3 of 3 tasks with probes |
| `harbor run`: oracle 1.0, nop 0.0 | linux/amd64 containers | 7 of 7 |

## Run a pilot

**In real Linux/amd64 containers (recommended for formal results).** Without `--tasks`, this runs the four 60-minute tasks:

```bash
# 6-minute smoke test
harbor/run-container-pilot.sh --arm hinted --tasks sky-courier --smoke

# Solvability controls (hinted without compiler, and blind with g++)
harbor/run-container-pilot.sh --arm hinted --trials 1 --parallel 3
harbor/run-container-pilot.sh --arm compiler --trials 1 --parallel 3

# Blind multi-trial runs
harbor/run-container-pilot.sh --arm blind --agent claude --model claude-opus-5-6 --effort xhigh --trials 3 --parallel 3
```

[`run-container-pilot.sh`](run-container-pilot.sh) layers a pinned CLI onto each unmodified task image
([`Dockerfile.pilot`](docker/Dockerfile.pilot)), asserts compiler absence (or `g++` for `--arm compiler`), puts the agent on an
`--internal` Docker network behind a logging HTTPS CONNECT allowlist proxy ([`pilot-proxy.py`](docker/pilot-proxy.py)) permitting only
the chosen vendor's inference API, enforces `task.toml` CPU/RAM cgroups, and grades in the separate verifier container with `--replays`.
It is built and unit-tested, but has not yet been run end to end
on a cloud x86-64 host: every pilot so far used the macOS setups described in the
[evaluation report](../docs/PILOT_RESULTS.md#methodology-isolation-and-caveats).

**Without Docker (macOS sandbox, for quick local checks):**

```bash
harbor/run-pilot.sh --agent oracle --trials 1                      # check the harness: 7/7
harbor/run-pilot.sh --agent claude --model claude-opus-5-6 --effort xhigh --tasks sky-volley,crossed-wires --trials 3
```

[`run-pilot.sh`](run-pilot.sh) gives every model the same prompt, limit and agent binary, with a new probe daemon and budget per
trial, grades with each task's `test.sh`, and reports pass rates with 95% Wilson intervals and cost. Other CLIs plug in through
`--agent cmd`. The time limit is the one in `task.toml` unless `--timeout` says otherwise. See `--help` for the rest.

It needs no Docker and uses a macOS sandbox instead. That sandbox is close to the containers, not equal to them:

| | `run-pilot.sh` sandbox | Task container |
| :--- | :--- | :--- |
| Repository, hidden world, earlier results | unreadable | not in the image, or readable by root only |
| C, C++, Rust and Go compilers | blocked (since commit `505bf93`) | not installed |
| CPU | BLAS limited to two threads; the prompt asks for at most two busy processes | 2 CPUs, enforced |
| Network | **open**, because model CLIs need it | none |

So read the transcript of a pass before quoting it.

## Run a league

[`run-league.py`](run-league.py) plays a full round-robin between finished bots and rates them. It handles both league games. In soccer every
seed is played twice with the colours swapped, in volleyball the bots serve in turn.

```bash
# Rate the saved seasons again, no build needed
python3 harbor/run-league.py --recompute docs/league/twelve_player_results.json          # volleyball, 12 bots
python3 harbor/run-league.py --recompute docs/league/seven_player_results.json           # volleyball, overfitting study
python3 harbor/run-league.py --recompute docs/league/soccer_season1/results.json         # soccer Season 1, 11 squads
python3 harbor/run-league.py --recompute docs/league/soccer_pilot/results.json           # soccer pilot, 5 squads

# Play them again from scratch, after cargo build --release (4 to 6 minutes each, Season 1 about 30)
python3 harbor/run-league.py --manifest docs/league/twelve_player_manifest.json --out /tmp/volley.json
python3 harbor/run-league.py --manifest docs/league/soccer_season1/manifest.json --out /tmp/season1.json
python3 harbor/run-league.py --manifest docs/league/soccer_pilot/manifest.json --out /tmp/soccer.json
```

To enter a bot, add `[name, group, path]` to a manifest. Trials of one model share a group, and the report then compares models by the mean of
their trials. It calls two models different only if no trial of one overlaps with a trial of the other. Built-in bots such as `native:aerial`
can stand in place of a path. A soccer squad with [several controllers](tasks/squad-3v3-coordination/README.md#one-controller-or-three) is entered as
a folder or as a list of three paths. The rules of a season are in the [design](../docs/DESIGN.md#league-rules).

## Repository layout

| Path | Contents |
| :--- | :--- |
| [`crates/sim`](../crates/sim) | Arena, matches, practice drills, courier flights, volleyball and the reproducible stepping layer |
| [`crates/runtime`](../crates/runtime) | Sandboxes for JavaScript (QuickJS) and WebAssembly (Wasmtime) bots, plus native baselines |
| [`crates/protocol`](../crates/protocol) | Types shared by all crates: observations, controls, replays and reports |
| [`crates/agent`](../crates/agent) | `rocket-bench-agent`, the only tool agents get |
| [`crates/probed`](../crates/probed) | `rocket-bench-probed`, the hidden-world daemon |
| [`crates/verifier`](../crates/verifier), [`crates/server`](../crates/server) | Graded drills, hidden worlds and scoring; `rocket-bench`, the host CLI and live server |
| `harbor/` | The seven tasks, [ablations](ablations/), pilot scripts and the league runner |
| [`docs/`](../docs) | [Evaluation report](../docs/PILOT_RESULTS.md), [league bots and raw results](../docs/league), README clips and the [archive](../docs/ARCHIVE.md) of retired tasks and earlier specs |
| [`bots/`](../bots), [`sdk/ts`](../sdk/ts) | Example bots and the TypeScript SDK |
| [`eval/`](../eval), [`scripts/`](../scripts) | An older chat-style harness that coaches the model and is not used for any result here; web asset and league export, league chart, and transcript scrubber |
| [`web/`](../web), [`wasm/`](../wasm) | 3D WebAssembly viewer and its bundled replays |

## How the 60-minute tasks were calibrated

**Spoilers.** Do not show this section to a model you want to test.

This section covers the three flying tasks. The soccer task became a 60-minute league entry later, and its
qualifier is the unchanged 15-minute test.

A flying task enters the suite only if the reference passes with a margin on cases that were *not* selected, and if submissions that lack
one essential idea fail. "Fresh" cases below were drawn at random after the suites were fixed. Rows marked "blind" or "hinted" are model attempts at the
task itself, one each unless the row says otherwise; all other rows are our own tests.

All three tasks share the same core skill, balancing a ball on a flying car: alone (`sky-courier`), in a car that breaks (`crossed-wires`), and
against an opponent (`sky-volley`). We chose this domain after `claude-opus-5-6` solved two earlier prototypes on its first blind attempt
([archive](../docs/ARCHIVE.md#v20-retired-claude-opus-5-6-23)). It has since passed `sky-courier` (20/20) and `sky-volley` (3 of 3 trials against
the fixed rivals) blind as well. That is why `sky-volley` is rated by head-to-head Elo and `crossed-wires` by mean beacons.
Model attempts on earlier drafts of these tasks are in the [archive](../docs/ARCHIVE.md#mean-scores-on-the-calibration-scale).

### `sky-courier`: control through contact

Nothing is hidden except the seeds. The car has to stay under a ball it can only push, with a thruster it can only point by turning the whole car.
The reference is a small neural network trained with reinforcement learning (PPO) on about 160 million steps in the real engine.

| Pilot | Mean beacons in 45 s | Runs with 10 or more |
| :--- | ---: | ---: |
| `claude-opus-5-6` (xhigh), hinted (no compiler, two-worker Node PPO) | 16.8 | 20 / 20 graded (min 15) |
| Reference (160M-step PPO in RocketSim) | 15.8 | 20 / 20 graded, 447 / 450 fresh |
| `claude-opus-5-6` (xhigh), blind (12.7 KB rollout MPC, zero RL) | 14.2 | 20 / 20 graded (min 13) |
| Naive ablation: same network trained in an unfitted homemade simulator | 2.0 | 3 / 60 |
| Naive ablation: hand-derived MPPI (`sampling_mpc.js`) | 0.6 | 0 / 40 |
| Naive ablation: 22-gain thrust-vector feedback (`tuned_feedback.js`) | 0.02 | 0 / 60 |

Free flight is easy to model exactly. Contact is harder, though `claude-opus-5-6` fitted nose contact from `--trace`
closely enough to clear `20/20` with *both* a pure-JS rollout MPC planner (blind, `14.2` mean beacons) and a Node.js PPO policy
(hinted, `16.8` mean beacons, no compiler). On two cores `courier` delivers roughly 8 million simulation steps per hour when the bot
costs nothing; our own from-scratch trainer reached a greedy median of 6 beacons at 8.6 million steps, 11 at 17.2 million, and
cleared the task bar (10th percentile at least 10 beacons) at 21.5 million steps. Because `sky-courier` has been solved `20/20` blind,
it serves as a control diagnostic and the healthy-car baseline for `crossed-wires`.

### `crossed-wires`: the same flight in a car that breaks

Again nothing is hidden except the seeds: the instructions describe all possible faults, and practice runs report the true ones. The pilot has to notice a
breakdown from the way the car turns, find wiring, lag and thruster direction, and catch the ball, which has been falling since. Then it happens again,
three or four times per flight. Without knowing the wiring no command does what it says, and a wrong lag can look right for a while, so test commands must be
chosen to tell the hypotheses apart.

The reference solves for the wiring by least squares under each possible lag, flies test commands while more than one fits, and knows what broke after 0.12 s on
average. Its network was trained on 1.2 billion steps in breaking cars.

| Pilot | Mean beacons in 45 s | Runs with 8 or more |
| :--- | ---: | ---: |
| `claude-opus-5-6` (xhigh), hinted (no compiler, two-worker Node PPO) | 13.6 | 20 / 20 graded (min 12) |
| Reference | 13.5 | 19 / 20 graded, 1936 / 2000 fresh |
| Reference, but it treats commands as if they worked at once | 8.3 | 8 / 20, 106 / 200 fresh |
| `claude-opus-5-6` (xhigh), blind (online fault ID + rollout MPC) | 7.9 | 16 / 20 graded |
| Reference, but it works out the damage only once | 5.6 | 2 / 20, 6 / 200 fresh |
| Reference, but it trusts the thruster | 4.3 | 1 / 20, 26 / 200 fresh |
| Reference, but it sends no test commands | 3.1 | 0 / 20, 17 / 200 fresh |
| `sky-courier` reference with the damage estimator of this reference | 2.9 | 0 / 20, 7 / 200 fresh |
| `sky-courier` reference as it is | 1.9 | 0 / 20, 0 / 200 fresh |
| `sky-courier` bot of `claude-opus-5-6`, as it is or with the estimator | 1.0 | 0 / 20, 0 / 200 fresh |
| Predictive control with the estimator | 0.4 | 0 / 20, 0 / 200 fresh |
| Tuned feedback with the estimator | 0.02 | 0 / 20, 0 / 200 fresh |

So a pilot needs both halves: the estimator alone does not save a good pilot of healthy cars, and the best network fails without a complete one. The pass mark is
8 beacons instead of 10, and 17 runs instead of 18, because even the reference misses the mark in 3% of its flights, nearly always by a crash within
five seconds of a breakdown.

### `sky-volley`: the same skill against an opponent

The rivals are networks like the references, taken from one run of self-play after 20, 100 and 500 million steps. That run itself continued 270 million steps of
earlier training. The reference was trained for another 300 million steps against these three.

Share of rallies won, 200 fresh ones per rival (reference: 1000):

| Player | Rival 0 | Rival 1 | Rival 2 | Graded, of 20 each |
| :--- | ---: | ---: | ---: | :--- |
| Needed | 60% | 60% | 60% | 12, 12, 12 |
| Reference (300M RL vs. rivals 0–2) | 98% | 98% | 89% | 19, 18, 18 *(loses 8–72 / 15–65 head-to-head to Opus 5.6)* |
| `claude-opus-5-6` (xhigh), blind (3 trials) | | | | 20/19/13, 15/17/17, 15/16/15 (mean 49/60; **1728 Elo**) |
| `claude-opus-5-6` (xhigh), hinted (no compiler) | | | | 18, 17, 15 (50/60; **1764 Elo** in the [7-player study](../docs/PILOT_RESULTS.md#why-head-to-head-beats-fixed-rivals), a separate scale) |
| `gemini-4-neon` (XHIGH), blind (3 trials) | | | | 10/6/4, 10/9/4, 7/4/1 (mean 18.3/60; **1407 Elo**) |
| `claude-opus-5-5` (xhigh), blind (3 trials) | | | | 8/2/0, 10/10/1, 2/1/0 (mean 11.3/60; **1304 Elo**) |
| Rival 1 itself | 84% | 47% | 14% | 16, 11, 1 |
| Network that copies rival 2 from the 120 rallies one can watch | 40% | 34% | 22% | 8, 4, 4 |
| `sky-courier` bot of `claude-opus-5-6` | 47% | 30% | 14% | 9, 4, 3 |
| Predictive control | 27% | 4% | 4% | 2 of 60 |
| `sky-courier` reference | 14% | 6% | 7% | 2 of 60 |
| Tuned feedback | 11% | 4% | 4% | 0 of 60 |
| Stays in the air, never plays the ball | 10% | 4% | 4% | 1 of 60 |

The bots from `sky-courier` aim at the far corner as if it were a beacon, and wait in mid-court otherwise. A bot that serves perfectly but cannot
receive stops at 50%. Copying needs far more rallies than a visitor gets: with ten times as many, the copy plays about as well as rival 2, which still is not
enough to beat it.

### Ground-play bots

Three bots written for play on the ground score nothing in the air: `pro-air-striker`, the 3v3 bot that `claude-opus-5-6` wrote for the squad task, and
`claude-opus-5-5`, the best model-written bot of the 3v3 ladder. Each got 0 beacons in 60 runs of `crossed-wires` and won 0 of 300 rallies of `sky-volley`.

## How the discovery drills were calibrated

Start states are sampled at random per category. A suite of 16 is accepted only if a parked car fails every drill (and concedes on
every save), the reference solves 16/16 and at least 15/16 with start states jittered by ±6 uu or its constants off by 2% (drag 10%),
and every unadapted bot fails. To check that the suites are not lucky draws, we scored 240 further random drills per world:

| Controller | Lunar | Crosswind |
| :--- | ---: | ---: |
| Reference, with the constants it inferred | 94% | 96% |
| Same controller, standard constants | 51% | 80% |
| `pro-*` bots | 23-28% | 45-47% |

So knowing the physics matters a lot in Lunar and less in Crosswind, where an adapted controller mainly gains on moving
balls (58/60 against 21/60).

Results repeat exactly on one build. Different CPU architectures use different math libraries and may diverge slightly; the margins
above are meant to absorb that. All seven references pass on arm64 macOS and on linux/amd64.
