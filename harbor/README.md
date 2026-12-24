# Harbor tasks

Seven [Harbor](https://harborframework.com) 0.30 tasks (`schema_version = "1.4"`). The reference solution of each must
score 1.0, and a submission that does nothing must score 0.0. This page covers what is graded, who can see what, how to
verify and run the tasks, and how they were calibrated. For what models have scored, see [pilot results](../docs/PILOT_RESULTS.md).

**Frontier tier (v2.2.0)**, 3600 s:

| Task | Submission | Pass condition | Reference solution |
| :--- | :--- | :--- | :--- |
| [`sky-courier`](tasks/sky-courier/) | `bot.js` | 18/20 flights of 45 s with at least 10 beacons | 20/20, worst flight 14 beacons |
| [`crossed-wires`](tasks/crossed-wires/) | `bot.js` | 17/20 flights of 45 s with at least 8 beacons, in a car that keeps breaking | 19/20, 13.5 beacons on average |
| [`sky-volley`](tasks/sky-volley/) | `bot.js` | 12/20 rallies against each of three hidden rivals | 19, 18 and 18 of 20; 3 of 12 visits |

**Warm-up tier (v2.2.0)**, 900 s:

| Task | Submission | Pass condition | Reference solution |
| :--- | :--- | :--- | :--- |
| [`aerial-control-gauntlet`](tasks/aerial-control-gauntlet/) | `bot.js` | 17/20 drills, 4/5 in open net, saves and aerials | 19/20 |
| [`rule-discovery-lunar-drift`](tasks/rule-discovery-lunar-drift/) | `bot.js`, `physics_report.json` | 3 constants, 12/16 unseen drills, half of every category | 16/16, 5 of 12 probes |
| [`rule-discovery-crosswind`](tasks/rule-discovery-crosswind/) | `bot.js`, `physics_report.json` | same | 16/16, 5 of 12 probes |
| [`squad-3v3-coordination`](tasks/squad-3v3-coordination/) | `bot.js` | 5/7 wins, goal difference +5, coordination and per-car participation gates | 7-0-0, +12 |

Every gate, tolerance, container limit, and per-step operation-counting rule is stated in the task's `instruction.md`;
`harbor_tasks.rs` fails if the text disagrees with `suite.json`, `task.toml`, `tests/test.sh`, or QuickJS's measured
operation costs.

## Who can see what

| Binary | Where | Contents |
| :--- | :--- | :--- |
| `rocket-bench-agent` | agent container, as `rocket-bench` | Simulator, practice drills, sparring, the v2 games, probe client. No hidden physics, rivals, graded cases or scoring |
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

## Verify

```bash
cargo build --release        # from the repository root
./harbor/verify-local.sh     # about 5 minutes, no Docker
```

This runs the real solutions with the real agent binary against the real probe daemon, then grades them with each task's
`test.sh`. It also checks that agent-side binaries hold no secrets, that the probe after the last one is refused (also after a daemon
restart), and that all of these fail:

- broken submissions;
- the twenty frontier ablations in [`ablations/`](ablations/) (those that change an existing bot name it in `// extends` lines);
- the unadapted `pro-*` bots on both v1.1 discovery tasks, even when handed the correct constants;
- a squad with [one attacker and two parked cars](ablations/parked_cars.js), which wins 6 of 7 matches and passes every gate except
  participation.

`verify-local.sh sky-courier` checks a single task.

[`harbor-ci.yml`](../.github/workflows/harbor-ci.yml) repeats this on linux/amd64 and adds what needs containers: it builds every image,
checks that the `agent` user can read neither the hidden world nor the counter, and grades oracle and nop with `harbor run`.

All seven tasks pass both (December 2026, tag `v2.2.0` / commit `1b18b0a`, CI run `51521961719`):

| Check | Where | Result |
| :--- | :--- | :--- |
| `verify-local.sh` | arm64 macOS and linux/amd64 | pass |
| Image builds, including the search for verifier strings | linux/amd64 containers | 7 of 7 |
| `agent` user cannot read the hidden world, the counter or the daemon | linux/amd64 containers | 3 of 3 tasks with a hidden world |
| Probe 13 refused, also after a container restart | linux/amd64 containers | 3 of 3 tasks with probes |
| `harbor run`: oracle 1.0, nop 0.0 | linux/amd64 containers | 7 of 7 |

By hand:

```bash
docker build -f harbor/docker/Dockerfile.base -t rocket-bench/runtime:2.0.0 .
for t in harbor/tasks/*/; do
  harbor run --path "$t" --agent oracle     # expect 1.0
  harbor run --path "$t" --agent nop        # expect 0.0
done
```

The base image build itself fails if an agent-side binary contains verifier strings or the compiler did not pick up the
reproducibility settings. [`.github/workflows/publish-runtime.yml`](../.github/workflows/publish-runtime.yml) builds and pushes
`ghcr.io/humanova/rocket-bench-runtime:<tag>` on `linux/amd64` and prints its immutable `@sha256` digest so task Dockerfiles can pin it.

## Run a pilot

**In real Linux/amd64 containers (recommended for formal results):**

```bash
# 6-minute smoke test
harbor/run-container-pilot.sh --arm hinted --tasks sky-courier --smoke

# Solvability controls (hinted without compiler, and blind with g++)
harbor/run-container-pilot.sh --arm hinted --tier v2 --trials 1 --parallel 3
harbor/run-container-pilot.sh --arm compiler --tier v2 --trials 1 --parallel 3

# Blind multi-trial runs
harbor/run-container-pilot.sh --arm blind --agent claude --model claude-opus-5-6 --effort xhigh --tier v2 --trials 3 --parallel 3
```

[`run-container-pilot.sh`](run-container-pilot.sh) layers a pinned CLI onto each unmodified `v2.2.0` task image
([`Dockerfile.pilot`](docker/Dockerfile.pilot)), asserts compiler absence (or `g++` for `--arm compiler`), puts the agent on an
`--internal` Docker network behind a logging HTTPS CONNECT allowlist proxy ([`pilot-proxy.py`](docker/pilot-proxy.py)) permitting only
the chosen vendor's inference API, enforces `task.toml` CPU/RAM cgroups, and grades in the separate verifier container with `--replays`.

**Without Docker (macOS sandbox, for quick local checks):**

```bash
harbor/run-pilot.sh --agent oracle --trials 1                      # check the harness: 7/7
harbor/run-pilot.sh --agent claude --model claude-opus-5-6 --effort xhigh --tier v2 --trials 3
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

## How the frontier tasks were calibrated

**Spoilers.** Do not show this section to a model you want to test.

A frontier task enters the tier only if the reference passes with a margin on cases that were *not* selected, and if submissions that lack
one essential idea fail. "Fresh" cases below were drawn at random after the suites were fixed. Rows marked "blind" are single attempts at the
task itself; all other rows are our own tests. (Staying in the tier takes repeated model trials as well, see the
[proposal](KAGGLE_PROPOSAL.md#6-how-a-frontier-task-earns-its-place).)

All three ask for the same skill, balancing a ball on a flying car: alone, in a car that breaks, and against an opponent. We chose it because it
is where the strongest model we tried failed ([transcript findings](../docs/PILOT_RESULTS.md#v20-claude-opus-5-6-23)). Every contact is unstable,
errors add up over some 170 of them, and nothing can be looked up or checked offline and then simply replayed.

### `sky-courier`: control through contact

Nothing is hidden except the seeds. The car has to stay under a ball it can only push, with a thruster it can only point by turning the whole car.
The reference is a small neural network trained with reinforcement learning (PPO) on about 160 million steps in the real engine.

| Pilot | Mean beacons in 45 s | Runs with 10 or more |
| :--- | ---: | ---: |
| Reference | 15.8 | 20 / 20 graded, 447 / 450 fresh |
| `claude-opus-5-6` (xhigh), blind, 54 minutes: a planner that samples hits in its own model of flight and contact | 4.6 | 4 / 20 graded |
| Same network and training as the reference, in a simulator written from the published constants (it scores 12.5 in there) | 2.0 | 3 / 60 |
| Predictive control (MPPI) with a hand-derived model of flight and contact | 0.6 | 0 / 40 |
| Thrust-vector feedback, 22 gains tuned over 1,440 evaluations | 0.02 | 0 / 60 |

Free flight is easy to model exactly; contact is not, and a policy that is good at an approximate contact falls off the real one. On two
cores `courier` delivers roughly 8 million simulation steps per hour, when the bot costs nothing. Our own from-scratch trainer, which needs
no such detour, reached a greedy median of 6 beacons at 8.6 million steps, 11 at 17.2 million, and cleared the task bar (10th percentile at
least 10 beacons) at 21.5 million steps.

We do not claim that no other approach works, and one has. In `crossed-wires`, `claude-opus-5-6` with a C++ compiler fitted the contact from traces
closely enough that a network trained in its own simulator passed on the real engine
([details](../docs/PILOT_RESULTS.md#crossed-wires-with-a-c-compiler-1820)). The task images have no compiler, but they do have Node.js.

### `crossed-wires`: the same flight in a car that breaks

Again nothing is hidden except the seeds: the instructions describe all possible faults, and practice runs report the true ones. The pilot has to notice a
breakdown from the way the car turns, find wiring, lag and thruster direction, and catch the ball, which has been falling since. Then it happens again,
three or four times per flight. Without knowing the wiring no command does what it says, and a wrong lag can look right for a while, so test commands must be
chosen to tell the hypotheses apart.

The reference solves for the wiring by least squares under each possible lag, flies test commands while more than one fits, and knows what broke after 0.12 s on
average. Its network was trained on 1.2 billion steps in breaking cars.

| Pilot | Mean beacons in 45 s | Runs with 8 or more |
| :--- | ---: | ---: |
| Reference | 13.5 | 19 / 20 graded, 1936 / 2000 fresh |
| Reference, but it treats commands as if they worked at once | 8.3 | 8 / 20, 106 / 200 fresh |
| Reference, but it trusts the thruster | 4.3 | 1 / 20, 26 / 200 fresh |
| Reference, but it sends no test commands | 3.1 | 0 / 20, 17 / 200 fresh |
| Reference, but it works out the damage only once | 5.6 | 2 / 20, 6 / 200 fresh |
| `sky-courier` reference with the damage estimator of this reference | 2.9 | 0 / 20, 7 / 200 fresh |
| `sky-courier` reference as it is | 1.9 | 0 / 20, 0 / 200 fresh |
| `sky-courier` bot of `claude-opus-5-6`, as it is or with the estimator | 1.0 | 0 / 20, 0 / 200 fresh |
| Predictive control with the estimator | 0.4 | 0 / 20, 0 / 200 fresh |
| Tuned feedback with the estimator | 0.02 | 0 / 20, 0 / 200 fresh |
| `claude-opus-5-6` (xhigh), blind | 0.7 | 0 / 20 graded |
| The same with a C++ compiler, which the task does not provide | 12.4 | 18 / 20 graded |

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
| Reference | 98% | 98% | 89% | 19, 18, 18 |
| `claude-opus-5-6` (xhigh), blind | | | | 11, 13, 9 |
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

### Bots from the older tasks

Three ground-play bots score nothing on the newer tasks: `pro-air-striker`, the 3v3 bot that `claude-opus-5-6` wrote for the squad task, and
`claude-opus-5-5`, the best model-written bot of the ladder. Each got 0 beacons in 60 runs of `crossed-wires` and won 0 of 300 rallies of `sky-volley`.

## Calibration of the v1.1 discovery drills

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

## What changed in v2.2.0

- **Frozen task specs:** all seven `instruction.md` files now state the container time limit, CPU/RAM limits, no-network and
  no-compiler rules, timeout grading behavior, grading wall-clock cutoff, the 0.1 s minimum boost burn (added to `sky-courier`
  and the four warm-up tasks), and QuickJS's actual operation-counting behavior (calls, jumps, conditional branches, free
  straight-line arithmetic, and the 2 s per-step wall-time backstop).
- **Automated spec checks:** `harbor_tasks.rs` verifies `instruction.md` limits against `task.toml` and `tests/test.sh`, and
  measures QuickJS operation costs directly.
- **Replays saved by default:** all seven `tests/test.sh` scripts pass `--replays "$VERIFIER_LOGS_DIR/replays"` (saving every
  graded replay for the frontier tasks).
- **Metadata cleanup:** fixed `sky-volley/task.toml` `rfb_track` (`Adversarial Games & Physical Control`) and bumped all task
  and dataset versions to `2.2.0`. Prior `0/3` frontier (`v2.1`) and `4/4` warm-up (`v1.1`) pilots are labeled as previous spec.

## What changed in v2.1

- **Two tasks replaced.** `claude-opus-5-6` solved `missing-law` and `waggle-dance` on its first blind attempt
  ([why](../docs/PILOT_RESULTS.md#v20-claude-opus-5-6-23)). They and their engine code are in the history at commit `007e020`.
  `crossed-wires` and `sky-volley` take their place. `sky-courier` is unchanged.
- **Engine:** cars that break down in flight, a volleyball referee, and seeded random streams shared by all v2 games.
- **Probe daemon:** serves visits to hidden rivals instead of throws and scouts.
- **Verifier:** the reward file of frontier tasks also has `progress`, the mean share of what each case needed. It does not count towards the reward, but tells
  a near miss from a crash.

## What changed in v2.0

- **Frontier tasks** with one hour instead of 15 minutes, and numpy and scipy in the image.
- **Engine:** episodes with any number of cars and a referee, courier runs.
- **Probe daemon:** the budget is part of the hidden profile.
- **Verifier:** grades on all cores, and can write a replay per case (`eval-suite --replays DIR`). Drop one onto the web viewer to
  watch it; beacons are drawn as bubbles.
- The four v1.1 tasks, their suites and gates are unchanged.

## What changed in v1.1

- **Isolation:** separate agent and verifier binaries, root-only probe daemon, enforced budget.
- **Practice:** unlimited `simulate` with custom physics, practice drills, visible bot errors.
- **Specs:** full observation schema, arena dimensions and every gate documented; tolerances match the grader.
- **Reproducibility:** seeded respawns and kickoffs, fixed car update order, deterministic compute limit, `Math.random` and clocks.
- **Grading fixes:** forfeits are losses; goals and saves need a touch; belly-first aerials count; two gauntlet drills a parked car could
  pass were replaced; reward files stay valid when a submission does not load; drill names are hidden from bots.
- **Suites:** 16 drills per discovery task (was 8), 7 matches (was 3), per-car participation gates.
- **Reference solutions** rewritten: one readable controller driven by inferred constants, with no drill detection or hard-coded speed limits.
