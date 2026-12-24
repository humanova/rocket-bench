# Kaggle Benchmark Fund proposal: `rocket-bench`

**Real-time control through contact: alone, in a machine that breaks, and against an opponent. Graded by a physics simulator.**

| At a glance | |
| :--- | :--- |
| **Track** | Kaggle Benchmarks, Partnerships Track |
| **Request** | **$53,440** over 16 weeks at 20 hours per week, paid in three milestones ([section 9](#9-plan-and-budget)) |
| **Deliverable** | 24 calibrated frontier tasks in three families: 8 public, 16 hidden, with a leaderboard, a technical report and 12 months of maintenance |
| **Exists today** | 7 working Harbor 0.30 tasks (v2.2.0): 3 frontier and 4 warm-up. All of them pass every container check on `linux/amd64` ([section 4](#4-what-protects-the-score)) |
| **Evidence today** | `claude-opus-5-6` (`xhigh`), one blind attempt per task on previous spec (v1.1 / v2.1): **4/4** on the warm-up tier, **0/3** on the frontier tier ([section 5](#5-pilot-evidence)) |
| **Not shown yet** | Pass rates. Ten trials per task with models from two vendors, inside the containers, are part of milestones 1 and 2 ([section 6](#6-how-a-frontier-task-earns-its-place)) |
| **License** | MIT for the engine and public tasks. Third-party licenses are in [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES) |
| **Contracting party** | Individual: Emir Erbasan (`humanova`), Istanbul, Türkiye. Full street address and signatory documentation provided upon award |
| **Maintainer and contact** | Emir Erbasan (`humanova`), creator and lead maintainer, `emir@erbasan.me` |

---

## 1. Why this, why now

We built this benchmark by letting a strong model break it:

| Version | Tasks | Blind result of `claude-opus-5-6` | Cost | What we did |
| :--- | :--- | :---: | ---: | :--- |
| v1.1 | four tasks, 15 minutes each | **4/4** | $5.50 | Made them the warm-up tier |
| v2.0 | `missing-law`, `waggle-dance`, `sky-courier`, one hour each | **2/3** | $12.29 | Retired the two it solved |
| v2.1 | `sky-courier`, `crossed-wires`, `sky-volley`, one hour each | **0/3** | $21.05 | Frozen as `v2.2.0` after spec fixes (container trials next) |

The one run of `sky-courier`, which has not changed since v2.0, counts in both rows.

The transcripts show a pattern. Whatever stands still, has finitely many possibilities and can be checked offline, this model finds: it collects data,
fits, checks, repeats. That is how it found an unknown law of nature from noisy experiments (`missing-law`) and understood strangers who speak by
driving (`waggle-dance`). The task that held had no such shortcut. It asks for a closed loop: balance a ball on a flying car for 45 seconds, where
every touch disturbs the next. The model managed 4 flights of the 18 it needed.

The frontier tier is now built on that loop, in three settings:

1. **Alone.** Keep it going for 45 seconds.
2. **In a machine that breaks.** The controls are scrambled, delayed and bent in mid-flight, without notice, differently every time.
3. **Against an opponent** who learned the game by self-play and exploits every weak shot.

The simulator grades everything. There is no LLM or human judge, grading needs only CPUs and takes from seconds to a few minutes, and
every run can be watched in a browser.

We do not claim that scores predict performance on real robots, or in real science or teamwork. We have no evidence for that.

## 2. The frontier tier (v2.2.0): three proof-of-concept tasks

| Task | The agent submits | Pass condition | Reference | No-op | Strongest ablation |
| :--- | :--- | :--- | :--- | :---: | :--- |
| [`sky-courier`](tasks/sky-courier/) | a pilot | 18/20 flights with 10 beacons or more | 1.0 (20/20) | 0.0 | 0.0 (0/20): predictive control, tuned feedback, or learning in a homemade simulator |
| [`crossed-wires`](tasks/crossed-wires/) | a pilot that notices what broke | 17/20 flights with 8 beacons or more | 1.0 (19/20) | 0.0 | 0.0 (8/20): the reference without its model of the delay |
| [`sky-volley`](tasks/sky-volley/) | a player | 12/20 rallies against each of three hidden rivals | 1.0 (19, 18, 18) | 0.0 | 0.0 (16, 11, 1): the second-best rival itself |

**The references pass with a margin.** On cases drawn at random after the suites were fixed, they solve 447/450 flights of `sky-courier`, 1936/2000 of
`crossed-wires`, and 98%, 98% and 89% of 1000 rallies against each rival.

**Shortcuts fail.** Twenty ablations each lack something the task is about, and all of them score 0. The bot that `claude-opus-5-6` submitted for
`sky-courier` is among them: it fails both newer tasks, `crossed-wires` even with our own damage estimator attached. An expert pilot of healthy cars with that
estimator gets 0/20. A copy of the best rival, trained on the rallies one can watch, wins 8, 4 and 4.

**The agent is told the rules.** Every gate, how the car can break, the observation format, the container limits, the operation-counting
rules, and the probe budget are in `instruction.md` and checked against `task.toml`, `tests/test.sh`, and QuickJS by automated tests. What
the instructions hold back, they say so. Practice is unlimited and uses the grader's own simulation code.

Calibration details, with spoilers: [harbor/README.md](README.md#how-the-frontier-tasks-were-calibrated).

## 3. The warm-up tier (v1.1): four public tasks

| Task | Submission | Pass condition | Reference | Parked car | Unadapted `pro-*` bots | `claude-opus-5-6` |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| `aerial-control-gauntlet` | controller | 17/20 drills, 4/5 in open net, saves and aerials | 1.0 (19/20) | 0.0 | 1.0 (18/20) | 1.0 (20/20) |
| `rule-discovery-lunar-drift` | constants + controller | 3 constants, 12/16 drills, half of each category | 1.0 (16/16) | 0.0 | 0.0 (3 to 4 of 16) | 1.0 (15/16) |
| `rule-discovery-crosswind` | constants + controller | same | 1.0 (16/16) | 0.0 | 0.0 (6 of 16) | 1.0 (14/16) |
| `squad-3v3-coordination` | controller | 5/7 wins, goal difference +5, coordination and participation gates | 1.0 (7-0-0, +12) | 0.0 | 1 of 3 passes | 1.0 (7-0-0, +15) |

These tasks are finished, documented and **not part of the request**. They are a free on-ramp: they show newcomers the format, give smaller models
something to pass, and catch regressions in the engine.

## 4. What protects the score

An adversarial review of v1 found that the agent could read the answers, that the experiment limit was not enforced, and that several
grading rules could be gamed. All of it is fixed and covered by automated tests, and the frontier tier is built on the result:

| Hole in v1 | Now | How it is checked |
| :--- | :--- | :--- |
| The agent's container shipped the verifier with the hidden constants | The agent gets a separate binary without hidden worlds, rivals, graded cases or scoring | The image build fails if verifier content is found in it |
| The 12-experiment cap was a flag the agent passed itself | A root-only daemon holds the hidden world and the counter | In the container, the `agent` user can read neither, and experiment 13 is refused, also after a restart |
| Same seed, different match | Matches replay bit for bit on the same build; per-step compute is capped in deterministic operations (with a 2 s wall-time backstop per step and a 10-minute total grading cutoff for frontier suites) | The build fails if the reproducibility settings are missing; unit tests measure QuickJS operation costs |
| Goal size, observation format and one gate were undocumented; one tolerance was wrong | All documented | A test compares the gates in the text with the grader |
| Saves counted without a touch; a parked car could pass two drills; crashing while ahead locked in a win | Saves and goals need a touch; both drills replaced; a forfeit is a 0-3 loss | Every graded drill is tested against a parked car |
| One attacker plus two parked cars satisfied the "coordination" gates | Each car must touch the ball, move and cover ground | That cheat still wins 6 of 7 matches, and now fails |
| A submission with a syntax error looked like an infrastructure failure | Graded 0 with a diagnostic | Broken submissions are part of the test suite |

**All of this runs on the target platform.** CI run [`51521961719`](https://github.com/humanova/rocket-bench/actions/runs/51521961719) (tag `v2.2.0`, commit `1b18b0a`)
built all 7 task images on `linux/amd64`, passed the isolation and budget checks, and graded every task with `harbor run`: oracle 1.0, no-op 0.0, 7 of 7. The tasks use
a separate verifier container, a non-root agent and no network.

No outsider has attacked it yet. That is the job of the external red team in milestone 2.

## 5. Pilot evidence

All runs are blind single attempts by `claude-opus-5-6` (`xhigh`), in a macOS sandbox that imitates the containers. Older runs, transcript findings and
the raw v1 numbers are in [docs/PILOT_RESULTS.md](../docs/PILOT_RESULTS.md).

**Frontier tier, 3600 s (previous spec v2.1): 0/3 for $21.05.** The two retired tasks are listed for comparison.

| Task | Version | Result | Time | Cost |
| :--- | :--- | :--- | ---: | ---: |
| `sky-courier` | v2.0 and v2.1 | **0.0** (4/20 flights; two more at 9 of 10 beacons) | 3248 s | $5.98 |
| `crossed-wires` | v2.1 | **0.0** (0/20 flights; 0 to 2 beacons each) | 3509 s | $7.82 |
| `sky-volley` | v2.1 | **0.0** (33/60 rallies: 11, 13 and 9 of 20) | 3354 s | $7.25 |
| `missing-law` | v2.0, retired | 1.0 (32/32 throws) | 2233 s | $3.96 |
| `waggle-dance` | v2.0, retired | 1.0 (40/40 games) | 1052 s | $2.36 |

**Control: `crossed-wires` with a C++ compiler, 18/20 (2615 s, $5.77).** The task images have never contained a compiler, but our sandbox at first let the model use
the one of the Mac. It wrote a fast simulator in C++, trained a network in it and cleared the bar. We then blocked compilers and limited BLAS to two threads ("Docker
parity") and ran `crossed-wires` again and `sky-volley`; those are the results above. The `sky-courier` run is older and contains no compiler call.

The control shows that an agent can solve the task from scratch within an hour if it has a compiler. It does not show that the container's tools are enough, and one run
on each side does not measure what the compiler is worth.

**Warm-up tier, 900 s: 4/4 for $5.50.** The scores are in [section 3](#3-the-warm-up-tier-v11-four-public-tasks). The runs took 434 to 756 s and cost $0.67 to $1.86 each.

**What single attempts can say.** The 95% Wilson interval for the overall pass rate is 51% to 100% on the warm-up tier and 0% to 56% on the frontier tier. That is enough to
retire a task the model solves, and not enough to certify one it fails.

## 6. How a frontier task earns its place

A task counts as frontier only if it survives this, with one harness, identical prompts and every run published:

| Test | Threshold |
| :--- | :--- |
| Strongest available model, 10 trials at 3600 s | passes at most 3 |
| Reference on fresh cases | solves at least 95% of random suites |
| A strong model from a second vendor, 10 trials | also passes at most 3 |
| **Control:** the same model, given what an hour cannot buy (a trained policy to start from, a working damage estimator, unlimited visits) | passes |

The last row is what separates "hard for the reason we claim" from "broken". A task that fails any row is sharpened, retired, or moved to
the public warm-up tier with its result. For v1.1 and two of the three v2.0 tasks we did not wait for ten trials: one blind pass was enough to take them out. **The three
current tasks have not been through this test yet.**

**Who wrote the tasks.** The frontier tasks were designed and written largely with `claude-opus-5-6`, one of the models they are meant to test, and the same model
edited this proposal. Its opinion of what it would fail is weak evidence, and so is ours. That is why the bar is measured.

**Known limitations today**

- **One attempt per task, one model, no container.** The formal trials run inside the `linux/amd64` containers, where the two CPUs and the missing network are
  enforced and not only asked for.
- **Not yet solved with the container's tools.** The references had far more simulation than an hour allows, and the control had a compiler. The control row above and the
  human experts in the budget are there to answer this.
- **`sky-volley` was close.** The model missed the bar by one rally against rival 0 and by three against rival 2, on a machine that was busy with other work. Repeated trials
  may include passes.
- **The resource limit is part of the task.** Two CPUs, one hour and no compiler are deliberate. A model that trains well with Node.js and numpy alone may pass.
- **The `v2.1` `sky-courier` run was confounded, and all `0/3` runs predate `v2.2.0`.** `v2.1` `instruction.md` described the operation counter
  too generously (omitting branch costs and the 2 s backstop), omitted container/time limits from `instruction.md`, and left the 0.1 s minimum
  boost burn out of `sky-courier` ([details](../docs/PILOT_RESULTS.md#instruction-gaps-fixed-in-v220)). All three are fixed and tested in `v2.2.0`,
  so the `v2.1` runs are treated as previous-spec evidence until re-run on `v2.2.0`.
- **It is narrow.** All three tasks need the same basic skill, on purpose: that is where the strongest model we tried fails. A model that gets
  good at it may pass all three.
- **Published worlds are burned.** Rivals, seeds and solutions of the public tasks are in the repository. The hidden split uses new ones.
- **Reproducibility is per build.** Results repeat exactly on one build. Between CPU architectures they can differ slightly; margins absorb that, and
  all 7 references pass on both `arm64` macOS and `linux/amd64`.

## 7. Full benchmark: 24 frontier tasks in three families

| Family | Public | Hidden | What varies between tasks |
| :--- | ---: | ---: | :--- |
| A. Alone | 2 | 5 | What is carried and how: moving targets, other loads, handing over between cars |
| B. In a machine that breaks | 3 | 5 | What can fail and how fast: sensors, weight, wind, slow wear instead of sudden damage |
| C. Against others | 3 | 6 | The game, how strong the rivals are and how they play, rivals that adapt, two against two |
| **Total** | **8** | **16** | |

The three existing tasks are the first public task of each family, so 5 public and 16 hidden tasks are new. The four warm-up tasks come on top.

We are asking for **calibrated families, not for a pile of handmade levels**: each comes with a generator, a reference, ablations and an acceptance test, so that a burned
or saturated task can be replaced by a fresh one. Hidden worlds, rivals and seeds are never committed to the public repository.

The browser viewer (WebAssembly, no server) can play any graded run, so a leaderboard entry can be inspected by anyone.

## 8. Origin of the physics and trademarks

The simulator is [RocketSim](https://github.com/ZealanL/RocketSim) (MIT), a community project that **reverse-engineers the car-and-ball physics of the video
game Rocket League**. We use it unmodified through `rocketsim_rs` (MIT) with Bullet3 (zlib). We ship no game code, no game assets and no
collision meshes extracted from the game: the arena is procedurally generated from published dimensions, and all models and sounds are our own.

We are not affiliated with, endorsed by or sponsored by Psyonix LLC or Epic Games, Inc. "Rocket League" appears here only to describe where the physics
model comes from. Two points for legal review before launch: use of a reverse-engineered physics model in a funded benchmark, and the word "rocket" in the
name. We are willing to rename the benchmark.

## 9. Plan and budget

One maintainer, 20 hours a week for 16 weeks: **320 hours**. Two outside checks: a red team attacks the benchmark, and human experts try the tasks.

| Milestone | Weeks | Lead hours | Paid when | Amount |
| :--- | :--- | ---: | :--- | ---: |
| 1. Public tier | 1-5 | 100 | The 8 public tasks meet section 6; oracle 1.0 and no-op 0.0 in CI on `linux/amd64`; all runs published | $16,460 |
| 2. Hidden tier | 6-13 | 160 | The 16 hidden tasks meet section 6 and have passed the external red team | $26,420 |
| 3. Launch | 14-16 | 60 | Leaderboard live, technical report and dataset card published; covers 12 months of maintenance | $10,560 |
| **Total** | **16** | **320** | | **$53,440** |

If milestone 1 shows that a family is not hard, its hours go to a replacement, and we say so. Milestone 2 is not due before the public tasks hold.

**Where the money goes**

| Item | Basis | M1 | M2 | M3 | Total |
| :--- | :--- | ---: | ---: | ---: | ---: |
| Lead engineering | 320 h × $110 | $11,000 | $17,600 | $6,600 | $35,200 |
| External red team | 40 h × $110 | | $4,400 | | $4,400 |
| Reference solutions by human experts | 40 h × $100 | $1,500 | $2,500 | | $4,000 |
| Legal review (section 8) | fixed scope, estimate | $3,000 | | | $3,000 |
| Model runs | 24 tasks × 10 trials × 2 models × about $6 | $960 | $1,920 | | $2,880 |
| Maintenance after launch | 36 h × $110, 3 h a month for 12 months | | | $3,960 | $3,960 |
| **Total** | | **$16,460** | **$26,420** | **$10,560** | **$53,440** |

- **Model runs** are an estimate. The three v2.1 runs cost $5.98 to $7.82, $7.02 on average; at that average the line would be about $3,370 instead of $2,880. We have no
  cost data for a second vendor yet. If Kaggle provides inference, the line falls away.
- **Human experts** solve tasks without being told what is hidden. Today's references are privileged, so this is what tells us whether a skilled
  person could pass.
- **Beyond money** we would need engineering contact for hosting the hidden split.

**Where the lead hours go**

| Work | M1 | M2 | M3 | Hours |
| :--- | ---: | ---: | ---: | ---: |
| Engine, verifier, containers on Kaggle | 50 | 20 | 10 | 80 |
| Three families: generators, references, ablations | 45 | 90 | | 135 |
| 24 instances: calibration and acceptance, 2 h each | | 48 | | 48 |
| Launch: leaderboard, report, dataset card | | | 40 | 40 |
| Contingency | 5 | 2 | 10 | 17 |
| **Total** | **100** | **160** | **60** | **320** |

**Track record:** `soldat-bench` / `soldat.live` (a visual game-agent benchmark and live arena) and this repository: a Rust simulator host, two bot sandboxes, a
multi-provider evaluation harness, a browser viewer and seven Harbor tasks.
