# Harbor tasks

Seven [Harbor](https://harborframework.com) 0.30 tasks (`schema_version = "1.4"`). The reference solution of each must
score 1.0, and a submission that does nothing must score 0.0.

**Frontier tier (v2)**, 3600 s:

| Task | Submission | Pass condition | Reference solution |
| :--- | :--- | :--- | :--- |
| [`missing-law`](tasks/missing-law/) | `law.js` | 28/32 unseen throws within 30 uu RMS, 6/8 of every kind | 32/32, worst error 5 uu, 14 of 16 probes |
| [`waggle-dance`](tasks/waggle-dance/) | `bot.js` | 36/40 games with strangers, a game being 8/12 rounds | 40/40, 10 of 20 visits |
| [`sky-courier`](tasks/sky-courier/) | `bot.js` | 18/20 flights of 45 s with at least 10 beacons | 20/20, worst flight 14 beacons |

**Warm-up tier (v1.1)**, 900 s:

| Task | Submission | Pass condition | Reference solution |
| :--- | :--- | :--- | :--- |
| [`aerial-control-gauntlet`](tasks/aerial-control-gauntlet/) | `bot.js` | 17/20 drills, 4/5 in open net, saves and aerials | 19/20 |
| [`rule-discovery-lunar-drift`](tasks/rule-discovery-lunar-drift/) | `bot.js`, `physics_report.json` | 3 constants, 12/16 unseen drills, half of every category | 16/16, 5 of 12 probes |
| [`rule-discovery-crosswind`](tasks/rule-discovery-crosswind/) | `bot.js`, `physics_report.json` | same | 16/16, 5 of 12 probes |
| [`squad-3v3-coordination`](tasks/squad-3v3-coordination/) | `bot.js` | 5/7 wins, goal difference +5, coordination and per-car participation gates | 7-0-0, +12 |

Every gate and tolerance is stated in the task's `instruction.md`; a test fails if the text and `suite.json` disagree.

## Who can see what

| Binary | Where | Contents |
| :--- | :--- | :--- |
| `rocket-bench-agent` | agent container, as `rocket-bench` | Simulator, practice drills, sparring, the v2 games, probe client. No hidden physics, partners, graded cases or scoring |
| `rocket-bench-probed` | agent container, root only (0700) | Reads the hidden world from `/etc/rocket-bench` (`profile.json` and, in v2, `law.js` or `scout.js`, all 0600), answers on a Unix socket, counts probes in `/var/lib/rocket-bench` (0700). No compiled-in worlds or drills |
| `rocket-bench` | verifier container only | Everything |

- **`simulate`**, **`match`**, **`throw`**, **`forage`** and **`courier`** are unlimited and run under physics, laws and partners the caller
  chooses. **`probe`** runs in the hidden world, 12 to 20 times depending on the task. A request cannot name a world, change the
  limit or pass a file path, and a probe is recorded on disk before it runs.
- **Hidden laws and scouts are scripts, not Rust.** They are loaded at run time by the daemon and the verifier, so they cannot leak
  through a binary. Their identifiers carry the prefixes `ml_` and `wd_`, and builds fail if either shows up in an agent-side binary.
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
restart), and that these fail: broken submissions, everything in [`ablations/`](ablations/), the unadapted `pro-*` bots on both v1.1
discovery tasks (even when handed the correct constants), and a squad with [one attacker and two parked cars](ablations/parked_cars.js),
which wins 6 of 7 matches and passes every gate except participation. `verify-local.sh sky-courier` checks a single task.

[`harbor-ci.yml`](../.github/workflows/harbor-ci.yml) repeats this on linux/amd64 and adds what needs containers: it builds every image,
checks that the `agent` user can read neither the hidden world nor the counter, and grades oracle and nop with `harbor run`.

| Tier | Native checks | Containers on linux/amd64 |
| :--- | :--- | :--- |
| v1.1 | pass (arm64 macOS and linux/amd64) | **pass**: four images, isolation, refused 13th probe, oracle 1.0, nop 0.0 (December 2026, commit `f099955`) |
| v2 | pass (arm64 macOS) | **not run yet**: the workflow covers these tasks, and has to be green for both tiers before v2 is published |

By hand:

```bash
docker build -f harbor/docker/Dockerfile.base -t rocket-bench/runtime:2.0.0 .
for t in harbor/tasks/*/; do
  harbor run --path "$t" --agent oracle     # expect 1.0
  harbor run --path "$t" --agent nop        # expect 0.0
done
```

The base image build itself fails if an agent-side binary contains verifier strings or the compiler did not pick up the
reproducibility settings. To publish, push the runtime image and replace `rocket-bench/runtime:2.0.0` in the task Dockerfiles with its digest.

## Run a pilot

```bash
harbor/run-pilot.sh --agent oracle --trials 1                      # check the harness: 7/7
harbor/run-pilot.sh --agent claude --model claude-opus-5-6 --effort xhigh --tier v2 --trials 3
```

[`run-pilot.sh`](run-pilot.sh) gives every model the same prompt, limit and agent binary, with a new probe daemon and budget per
trial, grades with each task's `test.sh`, and reports pass rates with 95% Wilson intervals and cost. Other CLIs plug in through
`--agent cmd`. The time limit is the one in `task.toml` unless `--timeout` says otherwise. It needs no Docker, but uses a macOS sandbox
to hide the repository from the model; see `--help`. The network stays open there, unlike in the containers, so read the transcript of a
v2 pass before quoting it.

## How the frontier tasks were calibrated

**Spoilers.** This section says what is hidden. Do not show it to a model you want to test.

A frontier task is accepted only if the reference passes with a margin on cases that were *not* selected, and if submissions that lack
one essential idea fail. "Fresh" cases below were drawn at random after the suites were fixed.

### `missing-law`: discovery without a named hypothesis

An unseen body on a spring attracts the ball at an angle and is pulled back by it. The force changes sign whenever the ball
bounces off the **floor**, but not off walls. Spin curves the flight. The state of the hidden body can only be inferred from what the ball
does. The reference knows this form and fits twelve constants to its probes.

| Submission | Graded throws | Fresh throws |
| :--- | ---: | ---: |
| Reference | 32 / 32 | 198 / 200 |
| Sign flips on every bounce | 21 / 32, walls 0 / 8 | 110 / 200 |
| Sign never flips | 13 / 32 | 62 / 200 |
| Spin ignored | 11 / 32 | 59 / 200 |
| Hidden body does not recoil | 0 / 32 | 11 / 200 |
| Hidden body fixed in place | 0 / 32 | 4 / 200 |
| Force is purely central | 0 / 32 | 1 / 200 |
| The plain simulator | 0 / 32 | 0 / 200 |

Every ablation is fitted to the same probes as the reference.

### `waggle-dance`: understanding strangers

A scout knows where the nectar is and dances a number from 0 to 5: by driving off in a direction, by turning to face one, by rocking
back and forth that many times, or by how long it waits between two hops. What the number counts from depends on the scout: an absolute direction, the way the
*forager* happens to face, the last flower with nectar, the round, or how often the forager has been wrong. Direction and offset are
personal too. The ten scouts one can visit show 10 of the 20 combinations of dance and frame; grading uses all 20.

| Forager | Games won |
| :--- | ---: |
| Reference | 40 / 40 graded, 238 / 240 fresh |
| Knows every dance, but only four of the five frames | 32 / 40, whichever frame is missing |
| Assumes a fixed meaning per number, learned during the game | 10 / 40 |
| Knows only the ten scouts it could visit | 5 / 40 |
| Takes dances literally | 3 / 40 |
| Ignores the scout | 0 / 40 |

### `sky-courier`: control through contact

Nothing is hidden except the seeds. The car has to stay under a ball it can only push, with a thruster it can only point by turning the whole car.
The reference is a small neural network trained with reinforcement learning (PPO) on about 160 million steps in the real engine.

| Pilot | Mean beacons in 45 s | Runs with 10 or more |
| :--- | ---: | ---: |
| Reference | 15.8 | 20 / 20 graded, 447 / 450 fresh |
| Same network and training in a simulator written from the published constants (it scores 12.5 in there) | 2.0 | 3 / 60 |
| Predictive control (MPPI) with a hand-derived model of flight and contact | 0.6 | 0 / 40 |
| Thrust-vector feedback, 22 gains tuned over 1,440 evaluations | 0.02 | 0 / 60 |

Free flight is easy to model exactly; contact is not, and a policy that is good at an approximate contact falls off the real one. On two
cores `courier` delivers roughly 8 million simulation steps per hour, when the bot costs nothing. Our own trainer, which needs no such detour,
reached a median of 6 beacons after 5 million steps and 11 after 14 million. We do not claim that no other approach works.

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
above are meant to absorb that. All v1.1 references also pass on linux/amd64.

## What changed in v2

- **Three frontier tasks**, with one hour instead of 15 minutes, and numpy and scipy in the image.
- **Engine:** episodes with any number of cars and a referee, laws of nature written in JavaScript, noisy sensors, foraging games, courier runs.
- **Probe daemon:** also serves throws and visits; the budget is part of the hidden profile.
- **Verifier:** grades laws as well as bots, on all cores, and can write a replay per case (`eval-suite --replays DIR`). Drop one onto the web viewer to
  watch it; beacons, flowers, predictions and hidden bodies are drawn as bubbles.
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
