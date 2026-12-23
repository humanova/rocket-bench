# Kaggle Benchmark Fund proposal: `rocket-bench`

**Real-time control through contact: alone, in a machine that breaks, and against an opponent. Graded by a physics simulator**

- **Track:** Kaggle Benchmarks, Partnerships Track
- **Format:** Harbor 0.30 tasks (`schema_version = "1.4"`), separate verifier container, no network, non-root agent
- **License:** MIT for the engine and public tasks. Third-party licenses are in [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES)
- **Status:** 7 working tasks (v2.1). **All 7 tasks** (4 warm-up + 3 frontier) pass everything in containers on `linux/amd64` (CI run `51352894481`, commit `4547439`): image builds, non-root isolation, refused extra probes/visits, oracle `1.0`, no-op `0.0`. Blind `claude-opus-5-6` (`xhigh`) stress tests pass **4/4** on v1.1 and **0/3** on v2.1 under Docker-parity (section 4). Formal `n = 10` multi-vendor container pilots are the Milestone 1 deliverable (section 5)
- **Request:** **$53,440** over 16 weeks at 20 hours per week, paid in three milestones (section 8)
- **Legal owner / contracting party:** Individual — Emir Erbasan (`humanova`), Istanbul, Türkiye (full street address and signatory documentation provided upon award)
- **Maintainer and contact:** Emir Erbasan (`humanova`), creator & lead maintainer, `emir@erbasan.me`

---

## 1. Why this, why now

Opus 5.6 solved our first version for $5.50, and we published that. So we built three harder tasks, gave it an hour for each, and it solved two of
them on its first blind attempt: finding an unknown law of nature from noisy experiments, and understanding strangers who speak by driving. We
published that too, and retired both.

The transcripts show a pattern. Whatever stands still, has finitely many possibilities and can be checked offline, this model finds: it collects data,
fits, checks, repeats. The task that held had no offline shortcut. It asks for a closed loop: balance a ball on a flying car for 45 seconds, where
every touch disturbs the next. The best attempt managed 4 flights of the 18 it needed.

The frontier tier is now built on that loop, in three settings:

1. **Alone.** Keep it going for 45 seconds.
2. **In a machine that breaks.** The controls are scrambled, delayed and bent in mid-flight, without notice, differently every time.
3. **Against an opponent** who learned the game by self-play and exploits every weak shot.

The simulator grades everything. There is no LLM or human judge, grading needs only CPUs and takes from seconds to a few minutes, and
every run can be watched in a browser.

We do not claim that scores predict performance on real robots, or in real science or teamwork. We have no evidence for that.

## 2. The frontier tier (v2): three proof-of-concept tasks

| Task | The agent submits | Pass condition | Reference | No-op | Strongest ablation |
| :--- | :--- | :--- | :---: | :---: | :--- |
| `sky-courier` | a pilot | 18/20 flights with 10 beacons or more | 1.0 (20/20) | 0.0 | 0.0 (0/20): predictive control, tuned feedback, or learning in a homemade simulator |
| `crossed-wires` | a pilot that notices what broke | 17/20 flights with 8 beacons or more | 1.0 (19/20) | 0.0 | 0.0 (8/20): the reference without its model of the delay. An expert pilot of healthy cars, given our damage estimator: 0/20 |
| `sky-volley` | a player | 12/20 rallies against each of three hidden rivals | 1.0 (19, 18, 18) | 0.0 | 0.0 (16, 11, 1): the second-best rival itself. A copy of the best one: 8, 4, 4 |

**Controls.** Twenty ablations each lack something the task is about, and all of them score 0. Among them is the bot that
Opus 5.6 itself submitted for `sky-courier`, also with our own damage estimator attached. On cases drawn at random after the suites were fixed, the
references solve 447/450 flights of `sky-courier`, 1936/2000 of `crossed-wires`, and 98%, 98% and 89% of 1000 rallies against each rival. Details, including what is hidden: [harbor/README.md](README.md#how-the-frontier-tasks-were-calibrated).

**Fairness.** Everything an agent needs is in the instructions or can be found out with the budget it has: every gate, how
the car can break, the observation format, the probe budget. Practice is unlimited and uses the grader's own simulation code. What the instructions hold back, they say so.

**First blind stress tests (n = 1, Docker-parity).** On blind 3600 s runs of `claude-opus-5-6` (`xhigh`) matching the container's toolset (no C/C++/Rust compilers, 2 BLAS threads), it scored **0/3**: `4/20` on `sky-courier`, `0/20` (progress `8.1%`) on `crossed-wires`, and `33/60` (`11/20`, `13/20`, `9/20`) on `sky-volley`. Tellingly, on an earlier unrestricted 10-core Apple Silicon host with `clang++` + Accelerate, the same model compiled a custom C++ PPO trainer from scratch and passed `crossed-wires` (`18/20`) — proving the task is genuinely solvable by an agent while showing that the container's 2-CPU, no-compiler budget is an active part of the task. Section 5 lays out the full `n = 10` container acceptance bar.

## 3. The warm-up tier (v1.1): four public tasks

| Task | Submission | Pass condition | Reference | Parked car | Unadapted `pro-*` bots | `claude-opus-5-6` |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| `aerial-control-gauntlet` | controller | 17/20 drills, 4/5 in open net, saves and aerials | 1.0 (19/20) | 0.0 | 1.0 (18/20) | 1.0 (20/20) |
| `rule-discovery-lunar-drift` | constants + controller | 3 constants, 12/16 drills, half of each category | 1.0 (16/16) | 0.0 | 0.0 (3 to 4 of 16) | 1.0 (15/16) |
| `rule-discovery-crosswind` | constants + controller | same | 1.0 (16/16) | 0.0 | 0.0 (6 of 16) | 1.0 (14/16) |
| `squad-3v3-coordination` | controller | 5/7 wins, goal difference +5, coordination and participation gates | 1.0 (7-0-0, +12) | 0.0 | 1 of 3 passes | 1.0 (7-0-0, +15) |

These tasks are finished, documented and **not part of the request**. They are a free on-ramp: they show newcomers the format, give smaller models
something to pass, and catch regressions in the engine.

An adversarial review of v1 found that the agent could read the answers, that the experiment limit was not enforced, and that several
grading rules could be gamed. All of it is fixed and covered by automated tests, and v2 is built on the result:

| v1 problem | v1.1 |
| :--- | :--- |
| The agent's container shipped the verifier, including hidden constants and the grading command | The agent gets a separate binary with neither. The image build fails if verifier content is found in it |
| The 12-experiment cap was a flag the agent passed itself | A root-only daemon holds the world and the counter. Experiment 13 is refused, also after a restart |
| No way to test code except by spending experiments | `simulate`: unlimited practice under whatever physics the agent believes in |
| Goal size, observation format and one gate were undocumented; one tolerance was wrong | Fully documented; a test compares the text with the grader |
| Crashing while ahead locked in a win | A forfeit is a 0-3 loss |
| Saves counted without touching the ball; two drills could be passed by a parked car | Goals and saves need a touch; both drills replaced; every graded drill is tested against a parked car |
| One attacker plus two parked cars satisfied the "coordination" gates | Each car must touch the ball, move and cover ground. That cheat still wins 6 of 7 matches, and now fails |
| A submission with a syntax error looked like an infrastructure failure | Graded 0 with a diagnostic |
| Same seed, different match: update order depended on memory addresses, respawns on the clock | Matches replay bit for bit on the same build |
| Reference solutions passed at the threshold and one detected drills by type | Rewritten; margins above |

## 4. Pilot evidence

**v1.1, `claude-opus-5-6` (xhigh), one blind attempt per task, 900 s: 4/4 for $5.50.**

| Task | Result | Probes | Time | Cost |
| :--- | :--- | ---: | ---: | ---: |
| `aerial-control-gauntlet` | 1.0 (20/20) | | 731 s | $1.86 |
| `rule-discovery-lunar-drift` | 1.0 (15/16, constants exact) | 5 of 12 | 756 s | $1.62 |
| `rule-discovery-crosswind` | 1.0 (14/16, constants exact) | 8 of 12 | 662 s | $1.35 |
| `squad-3v3-coordination` | 1.0 (7-0-0) | | 434 s | $0.67 |

One attempt per task leaves room for luck: the 95% interval for the overall pass rate is 51% to 100%. It is enough to say that this tier does not
separate frontier models.

**v2.1, `claude-opus-5-6` (xhigh), one blind attempt per task, 3600 s, Docker-parity (no host compilers, 2 threads): 0/3 for $21.05.**

| Task | Result | Time | Cost | Notes |
| :--- | :--- | ---: | ---: | :--- |
| `sky-courier` | **0.0** (4/20 flights; two more at 9/10 beacons) | 3248 s | $5.98 | unchanged from v2.0 |
| `crossed-wires` | **0.0** (0/20 flights; progress 8.1%, 0–2 beacons) | 3509 s | $7.82 | passed `18/20` ($5.77) on an unrestricted 10-core `clang++` host |
| `sky-volley` | **0.0** (33/60 rallies: 11/20, 13/20, 9/20 vs rivals 0–2) | 3354 s | $7.25 | 6 of 12 visits used; earlier host run hit DNS dropout at 528 s ($1.26) |

**v2.0 retired tasks, `claude-opus-5-6` (xhigh), one blind attempt per task, 3600 s: 2/2 solved and retired.**

| Task | Result | Time | Cost | Since then |
| :--- | :--- | ---: | ---: | :--- |
| `missing-law` | 1.0 (32/32 throws) | 2233 s | $3.96 | retired (kept at commit `007e020`) |
| `waggle-dance` | 1.0 (40/40 games) | 1052 s | $2.36 | retired (kept at commit `007e020`) |

**v1** (replaced; one attempt per cell, different harnesses, known defects; not a model comparison):

| Task | `claude-opus-5` (max) | `claude-opus-5-5` (xhigh), run 1 | `claude-opus-5-5` (xhigh), run 2 | Gemini Neon (XHigh) † |
| :--- | :---: | :---: | :---: | :---: |
| `aerial-control-gauntlet` | 1.0 (17/20) | 0.0 (timeout) | 1.0 (18/20) | 1.0 (18/20) |
| `rule-discovery-lunar-drift` | 0.0 (2/3 constants, 3/8) | 0.0 (timeout) | 0.0 (3/3, 4/8) | 0.0 (3/3, 5/8) |
| `rule-discovery-crosswind` | 0.0 (3/3, 6/8, aerials 0/2) | 0.0 (timeout) | 0.0 (3/3, 5/8, aerials 0/2) | 0.0 (3/3, 3/8, aerials 0/2) |
| `squad-3v3-coordination` | 0.0 (3-0-0, no aerials) | 0.0 (timeout) | 0.0 (1-1-1) | 1.0 (3-0-0) |
| **Passed** | **1/4** | **0/4** | **1/4** | **2/4** |

† **Internal preview name.** "Gemini Neon (XHigh)" is a preview checkpoint label. The final submission will replace it with the exact public API
model ID and access date, or drop the column. The Claude columns use the API IDs, accessed December 2026. Run 1 of Opus 5.5 was not told about
the 900 s limit and timed out on every task; run 2 was told, and is therefore a different condition.

Models and tasks both changed between the two tables, so the jump to 4/4 cannot be credited to either one. All numbers, transcript findings
and the v1 defects: [docs/PILOT_RESULTS.md](../docs/PILOT_RESULTS.md).

## 5. How a frontier task earns its place

The v2 tasks were designed and written largely with `claude-opus-5-6`, one of the models they are meant to test. That model's opinion of what it
would fail is weak evidence, and so is ours. A task counts as frontier only if it survives this, with one harness, identical prompts and every run
published:

| Test | Threshold |
| :--- | :--- |
| Strongest available model, 10 trials at 3600 s | passes at most 3 |
| Reference on fresh cases | solves at least 95% of random suites |
| A strong model from a second vendor, 10 trials | also passes at most 3 |
| **Control:** the same model, given what an hour cannot buy (a trained policy to start from, a working damage estimator, unlimited visits) | passes |

The last row is what separates "hard for the reason we claim" from "broken". A task that fails any row is sharpened, retired, or moved to
the public warm-up tier with its result. All of v1.1 and two of the first three v2 tasks have already failed the first row.

**Known limitations today**

- **Sample size is n = 1 on v2.1, run via macOS Docker-parity sandbox.** Formal `n = 10` multi-vendor trials inside the `linux/amd64` Docker containers themselves (where the 2-CPU cgroup and network isolation are kernel-enforced) are part of Milestone 1.
- **Published worlds are burned.** Rivals, seeds and solutions of the public tasks are in the repository. The hidden split uses new ones.
- **The frontier tier rewards compute.** As our `crossed-wires` host-vs-parity pair demonstrated (`18/20` with 10-core `clang++`/Accelerate vs `0/20` under Docker-parity), the two-core, no-compiler, one-hour container limit is an active part of the tasks.
- **It is narrow.** All three tasks need the same basic skill, on purpose: that is where the strongest model we tried fails. A model that gets
  good at it may pass all three.
- **Reproducibility is per build.** Results repeat exactly on one build. Between CPU architectures they can differ slightly; margins absorb that, and
  all 7 references pass on both `arm64` macOS and `linux/amd64` Docker CI.

## 6. Full benchmark: 24 frontier tasks in three families

| Family | Public | Hidden | What varies between tasks |
| :--- | ---: | ---: | :--- |
| A. Alone | 2 | 5 | What is carried and how: moving targets, other loads, handing over between cars |
| B. In a machine that breaks | 3 | 5 | What can fail and how fast: sensors, weight, wind, slow wear instead of sudden damage |
| C. Against others | 3 | 6 | The game, how strong the rivals are and how they play, rivals that adapt, two against two |
| **Total** | **8** | **16** | |

The three existing tasks are the first public task of each family. We are asking for **calibrated families, not for sixty handmade levels**: each comes with a
generator, a reference, ablations and an acceptance test, so that a burned or saturated task can be replaced by a fresh one. Hidden worlds, rivals and
seeds are never committed to the public repository. The four warm-up tasks come on top.

The browser viewer (WebAssembly, no server) can play any graded run, so a leaderboard entry can be inspected by anyone.

## 7. Origin of the physics and trademarks

The simulator is [RocketSim](https://github.com/ZealanL/RocketSim) (MIT), a community project that **reverse-engineers the car-and-ball physics of the video
game Rocket League**. We use it unmodified through `rocketsim_rs` (MIT) with Bullet3 (zlib). We ship no game code, no game assets and no
collision meshes extracted from the game: the arena is procedurally generated from published dimensions, and all models and sounds are our own.

We are not affiliated with, endorsed by or sponsored by Psyonix LLC or Epic Games, Inc. "Rocket League" appears here only to describe where the physics
model comes from. Two points for legal review before launch: use of a reverse-engineered physics model in a funded benchmark, and the word "rocket" in the
name. We are willing to rename the benchmark.

## 8. Plan and budget

One maintainer, 20 hours a week for 16 weeks: **320 hours**. Two outsiders check the work.

| Milestone | Weeks | Lead hours | Paid when | Amount |
| :--- | :--- | ---: | :--- | ---: |
| 1. Public tier | 1-5 | 100 | The 8 public tasks meet section 5; oracle 1.0 and no-op 0.0 in CI on linux/amd64; all runs published | $16,460 |
| 2. Hidden tier | 6-13 | 160 | The 16 hidden tasks meet section 5 and have passed the external red team | $26,420 |
| 3. Launch | 14-16 | 60 | Leaderboard live, technical report and dataset card published; covers 12 months of maintenance | $10,560 |
| **Total** | **16** | **320** | | **$53,440** |

Where the lead hours go:

| Work | M1 | M2 | M3 | Hours |
| :--- | ---: | ---: | ---: | ---: |
| Engine, verifier, containers on Kaggle | 50 | 20 | 10 | 80 |
| Three families: generators, references, ablations | 45 | 90 | | 135 |
| 24 instances: calibration and acceptance, 2 h each | | 48 | | 48 |
| Launch: leaderboard, report, dataset card | | | 40 | 40 |
| Contingency | 5 | 2 | 10 | 17 |
| **Total** | **100** | **160** | **60** | **320** |

Where the money goes:

| Item | Basis | M1 | M2 | M3 | Total |
| :--- | :--- | ---: | ---: | ---: | ---: |
| Lead engineering | 320 h × $110 | $11,000 | $17,600 | $6,600 | $35,200 |
| External red team | 40 h × $110 | | $4,400 | | $4,400 |
| Reference solutions by human experts | 40 h × $100 | $1,500 | $2,500 | | $4,000 |
| Legal review (section 7) | fixed scope, estimate | $3,000 | | | $3,000 |
| Model runs | 24 tasks × 10 trials × 2 models × about $6 | $960 | $1,920 | | $2,880 |
| Maintenance after launch | 36 h × $110, 3 h a month for 12 months | | | $3,960 | $3,960 |
| **Total** | | **$16,460** | **$26,420** | **$10,560** | **$53,440** |

- **~$6–$7 per run** is calibrated from observed `claude-opus-5-6` (`xhigh`) runs: v1.1 900 s runs cost $0.67–$1.86, and full 3600 s v2.1 frontier runs cost $5.98–$7.82. If Kaggle provides inference, this line falls away.
- **Human experts** solve tasks without being told what is hidden. Today's references are privileged, so this is what tells us whether a skilled
  person could pass.
- **Beyond money** we would need engineering contact for hosting the hidden split.
- If milestone 1 shows that a family is not hard, its hours go to a replacement, and we say so. Milestone 2 is not due before the public tasks hold.

**Track record:** `soldat-bench` / `soldat.live` (a visual game-agent benchmark and live arena) and this repository: a Rust simulator host, two bot sandboxes, a
multi-provider evaluation harness, a browser viewer and seven Harbor tasks.
