# Harbor tasks

Four [Harbor](https://harborframework.com) 0.30 tasks (`schema_version = "1.4"`). The reference solution of each must
score 1.0, and a car that does nothing must score 0.0.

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
| `rocket-bench-agent` | agent container, as `rocket-bench` | Simulator, practice drills, sparring, probe client. No hidden physics, graded drills or scoring |
| `rocket-bench-probed` | agent container, root only (0700) | Reads the hidden world from `/etc/rocket-bench/profile.json` (0600), answers on a Unix socket, counts probes in `/var/lib/rocket-bench` (0700). No compiled-in worlds or drills |
| `rocket-bench` | verifier container only | Everything |

- **`simulate`** and **`match`** are unlimited and run under physics the caller chooses. **`probe`** runs in the hidden
  world, at most 12 times. A request cannot name a world, change the limit or pass a file path, and a probe is recorded
  on disk before it runs.
- The daemon starts from the image entrypoint, and the task's health check starts it again if a provider skips entrypoints.
  Agent commands run as the unprivileged user `agent`.
- `tests/test.sh` records a zero before it starts. Syntax errors, missing exports, crashes and slow bots are graded 0 with an
  explanation in `diagnostics.json`; a non-zero exit means the verifier itself is broken.

## Verify

```bash
cargo build --release        # from the repository root
./harbor/verify-local.sh     # about 2 minutes, no Docker
```

This runs the real solutions with the real agent binary against the real probe daemon, then grades them with each task's
`test.sh`. It also checks that agent-side binaries hold no secrets, that probe 13 is refused (also after a daemon restart), and that
these fail: broken submissions, the unadapted `pro-*` bots on both discovery tasks (even when handed the correct constants), and
a squad with [one attacker and two parked cars](ablations/parked_cars.js), which wins 6 of 7 matches and passes every gate except participation.

**Not yet covered:** building the images and running them under Docker. File permissions, the entrypoint and
the `agent` user are only exercised there. [`harbor-ci.yml`](../.github/workflows/harbor-ci.yml) does this on linux/amd64,
along with container isolation checks, but it has not run yet; it must be green before publishing. By hand:

```bash
docker build -f harbor/docker/Dockerfile.base -t rocket-bench/runtime:1.1.0 .
for t in harbor/tasks/*/; do
  harbor run --path "$t" --agent oracle     # expect 1.0
  harbor run --path "$t" --agent nop        # expect 0.0
done
```

The base image build itself fails if an agent-side binary contains verifier strings or the compiler did not pick up the
reproducibility settings. To publish, push the runtime image and replace `rocket-bench/runtime:1.1.0` in the task Dockerfiles with its digest.

## Run a pilot

```bash
harbor/run-pilot.sh --agent claude --model claude-opus-5-5 --effort xhigh    # 5 trials per task, 900 s each
harbor/run-pilot.sh --agent oracle --trials 1                                # check the harness: 4/4
```

[`run-pilot.sh`](run-pilot.sh) gives every model the same prompt, limit and agent binary, with a new probe daemon and budget per
trial, grades with each task's `test.sh`, and reports pass rates with 95% Wilson intervals and cost. Other CLIs plug in through
`--agent cmd`. It needs no Docker, but uses a macOS sandbox to hide the repository from the model; see `--help`.

## Calibration of the discovery drills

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
above are meant to absorb that, but we have only measured on arm64 macOS so far.

## What changed in v1.1

- **Isolation:** separate agent and verifier binaries, root-only probe daemon, enforced budget.
- **Practice:** unlimited `simulate` with custom physics, practice drills, visible bot errors.
- **Specs:** full observation schema, arena dimensions and every gate documented; tolerances match the grader.
- **Reproducibility:** seeded respawns and kickoffs, fixed car update order, deterministic compute limit, `Math.random` and clocks.
- **Grading fixes:** forfeits are losses; goals and saves need a touch; belly-first aerials count; two gauntlet drills a parked car could
  pass were replaced; reward files stay valid when a submission does not load; drill names are hidden from bots.
- **Suites:** 16 drills per discovery task (was 8), 7 matches (was 3), per-car participation gates.
- **Reference solutions** rewritten: one readable controller driven by inferred constants, with no drill detection or hard-coded speed limits.
