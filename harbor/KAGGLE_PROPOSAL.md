# Kaggle Benchmark Fund proposal: `rocket-bench`

**System identification, 3D control and multi-agent coordination, graded by a physics simulator**

- **Track:** Kaggle Benchmarks, Partnerships Track
- **Format:** Harbor 0.30 tasks (`schema_version = "1.4"`), separate verifier container, no network, non-root agent
- **License:** MIT for the engine and public tasks. Third-party licenses are in [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES)
- **Status:** 4 working proof-of-concept tasks (v1.1). Lint clean; reference solutions score 1.0 and a parked car 0.0 in the
  Docker-free verification. Container runs and the v1.1 model rerun are still to do (section 5)
- **Legal owner / contracting party:** Individual — Emir Erbasan (`humanova`), Istanbul, Türkiye (full street address and signatory documentation provided upon award)
- **Maintainer and contact:** Emir Erbasan (`humanova`), creator & lead maintainer, `emir@erbasan.me`, 20 hrs/week during the 12-week build (plus ongoing post-launch maintenance)

---

## 1. What it measures

Models are good at writing code and at reasoning about physics on paper. `rocket-bench` asks for both in a closed loop: run
experiments in an unfamiliar world, infer its laws, and write a controller that works under them on situations it has
not seen. The simulator grades the result, so there is no LLM or human judge.

We pitch this as **system identification plus closed-loop code synthesis**. We do not claim that scores predict
performance on real robots or vehicles; we have no evidence for that.

It addresses three areas of the Request for Benchmarks:

1. **Games and 3D, interactive rule discovery.** The agent gets at most 12 experiments in a world with changed physics, then is graded on
   16 unseen drills there.
2. **Physical engineering, simulation.** Shooting, saving and aerial control in a 120 Hz rigid-body simulation.
3. **Agentic behaviour, multi-agent coordination.** One program runs in three isolated sandboxes and has to coordinate from
   observations alone.

## 2. The four tasks

| Task | Submission | Pass condition | Reference | Parked car | Unadapted `pro-*` bots |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `aerial-control-gauntlet` | controller | 17/20 drills, 4/5 in open net, saves and aerials | 1.0 (19/20) | 0.0 | 1.0 (18/20) |
| `rule-discovery-lunar-drift` | constants + controller | 3 constants, 12/16 drills, half of each category | 1.0 (16/16) | 0.0 | 0.0 (3 to 4 of 16) |
| `rule-discovery-crosswind` | constants + controller | same | 1.0 (16/16) | 0.0 | 0.0 (6 of 16) |
| `squad-3v3-coordination` | controller | 5/7 wins, goal difference +5, coordination and participation gates | 1.0 (7-0-0, +12) | 0.0 | 1 of 3 passes |

The unadapted bots were given the correct constants on the discovery tasks, so only the drills failed them. The reference solutions use
5 of the 12 experiments, fit the constants by matching the public simulator to the recorded trajectories, and pass them to one
readable controller.

On 240 further random drills per world, the reference scores 94% (Lunar) and 96% (Crosswind). The same controller with *standard* constants
scores 51% and 80%, which is our evidence that identifying the physics matters, and that it matters more in Lunar than in Crosswind.
Details: [harbor/README.md](README.md#calibration-of-the-discovery-drills).

## 3. What changed in v1.1

An adversarial review of v1 found that the agent could read the answers, that the experiment limit was not enforced, and that several
grading rules could be gamed. All findings below are fixed and covered by automated tests.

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

## 4. Pilot evidence so far (v1)

One attempt per model and task, 900 s each, on the **v1** tasks. This shows that the format works and is not saturated. It is **not** a model
comparison: n = 1, harnesses differed, and v1 had the problems above.

| Task | `claude-opus-5` (max) | `claude-opus-5-5` (xhigh), run 1 | `claude-opus-5-5` (xhigh), run 2 | Gemini Neon (XHigh) † |
| :--- | :---: | :---: | :---: | :---: |
| `aerial-control-gauntlet` | 1.0 (17/20) | 0.0 (timeout) | 1.0 (18/20) | 1.0 (18/20) |
| `rule-discovery-lunar-drift` | 0.0 (2/3 constants, 3/8) | 0.0 (timeout) | 0.0 (3/3, 4/8) | 0.0 (3/3, 5/8) |
| `rule-discovery-crosswind` | 0.0 (3/3, 6/8, aerials 0/2) | 0.0 (timeout) | 0.0 (3/3, 5/8, aerials 0/2) | 0.0 (3/3, 3/8, aerials 0/2) |
| `squad-3v3-coordination` | 0.0 (3-0-0, no aerials) | 0.0 (timeout) | 0.0 (1-1-1) | 1.0 (3-0-0) |
| **Passed** | **1/4** | **0/4** | **1/4** | **2/4** |

† **Internal preview name.** "Gemini Neon (XHigh)" is a preview checkpoint label. The final submission will replace it with the exact public API
model ID and access date, or drop the column. The Claude columns use the API IDs `claude-opus-5` and `claude-opus-5-5`, accessed December 2026.

- **Both Opus 5.5 runs are reported.** Run 1 was not told about the 900 s limit and timed out on every task. Run 2 was told, and is therefore a
  different condition.
- **Identification was easy, transfer was not observed.** Models got 17 of 18 constants within tolerance and passed 0 of 6 discovery tasks (run 1
  excluded). With so few trials, a true pass rate of up to about 46% is still compatible with that, and v1 withheld information (such as the
  crossbar height) that the controllers needed. We therefore draw no conclusion about *why* they failed.
- **Crosswind ground shots and saves** came to 6/6 for Opus 5, 5/6 for Opus 5.5 and 3/6 for Gemini Neon. All three missed both aerials.
- **Cost:** run 2 of Opus 5.5 cost $3.19 for all four tasks. Gemini's cost was not recorded.
- **Ladder:** in our 12-bot 3v3 ladder the Opus 5.5 bot is first and the Gemini bot fourth, behind the simple baselines `native:aerial` and `native:striker`.
  Ladder rank does not agree with task results, and we do not propose it as a metric.

Full tables: [docs/PILOT_RESULTS.md](../docs/PILOT_RESULTS.md).

**Commitment:** before final submission we will rerun every model on v1.1 with one harness, identical prompts and **at least 5 trials per cell**, and
publish all runs, transcripts, costs and confidence intervals, whatever they show. We will add a scripted control baseline as a ceiling.

## 5. Known limitations

- **Containers not yet exercised.** v1.1 is verified natively with the same binaries. Building the images and running the oracle and no-op agents under
  Docker on linux/amd64 is the first milestone.
- **One platform measured.** Results repeat exactly on one build. Agreement between CPU architectures is untested; margins are sized for small differences.
- **The public worlds are burned.** The constants of Lunar Drift and Crosswind are in this repository. They are worked examples only; the hidden split uses
  new worlds.
- **The discovery is parametric.** We name the constants to find, and models found them easily. Crosswind is a tilted gravity vector plus drag, not true wind.
  The full benchmark adds unnamed, structural rules (section 6).
- **One squad opponent.** `native:chaser` is one of the weaker ladder bots. Stronger and varied opponents come with the full benchmark.

## 6. Full benchmark: 60 tasks

| Family | Public | Hidden | Content |
| :--- | ---: | ---: | :--- |
| A. 3D control | 4 | 10 | Aerials, wall and backboard play, saves, recoveries with little boost |
| B. Rule discovery | 5 | 15 | New worlds, including rules that are not named in the task: position-dependent fields, delays, conditional effects |
| C. 3v3 coordination | 4 | 12 | Longer series, stronger and changing opponents, asymmetric roles |
| D. Adaptation | 2 | 8 | Study a lost match against an unknown opponent, then patch the bot |
| **Total** | **15** | **45** | |

Hidden suites are drawn with fresh seeds and accepted by the rule in [harbor/README.md](README.md#calibration-of-the-discovery-drills). Hidden worlds, seeds
and drills are never committed to the public repository.

A browser viewer (WebAssembly, no server) can show any submitted bot playing, which makes results easy to inspect on a public leaderboard.

## 7. Origin of the physics and trademarks

The simulator is [RocketSim](https://github.com/ZealanL/RocketSim) (MIT), a community project that **reverse-engineers the car-and-ball physics of the video
game Rocket League**. We use it unmodified through `rocketsim_rs` (MIT) with Bullet3 (zlib). We ship no game code, no game assets and no
collision meshes extracted from the game: the arena is procedurally generated from published dimensions, and all models and sounds are our own.

We are not affiliated with, endorsed by or sponsored by Psyonix LLC or Epic Games, Inc. "Rocket League" appears here only to describe where the physics
model comes from. Two points for legal review before launch: use of a reverse-engineered physics model in a funded benchmark, and the word "rocket" in the
name. We are willing to rename the benchmark.

## 8. Plan and budget

| Weeks | Milestone | Done when |
| :--- | :--- | :--- |
| 1-3 | Containers on Kaggle, v1.1 rerun, 15 public tasks | Oracle 1.0 and no-op 0.0 in CI on linux/amd64; at least 5 trials per cell published |
| 4-8 | 45 hidden tasks, structural rules, stronger opponents | Every task calibrated by the acceptance rule; external red-team pass |
| 9-12 | Launch | Leaderboard live, technical report and dataset card published |

**Requested support: $40,000 to $75,000**, plus Kaggle compute and model inference for baselines, and engineering contact for hidden-split hosting. The range
is about $670 to $1,250 per task.

> **Draft allocation (calibrated around 20 hrs/week lead engineering plus external audit/legal quotes; exact final milestone split to be confirmed with Kaggle).**

| Item | Low | High | Basis |
| :--- | ---: | ---: | :--- |
| Task authoring and calibration (56 new tasks) | $20,000 | $36,000 | 200–300 hrs × $100–$120/hr (~3.5–5.5 hrs/task incl. oracle & ablations) |
| Engine, verifier and container engineering | $8,000 | $14,000 | 80–115 hrs × $100–$120/hr (structural rules, stronger opponents, Harbor CI) |
| Independent red-team and reproducibility review | $4,000 | $8,000 | 40–65 hrs × $100–$125/hr (external security/benchmark contractor quote) |
| Legal review (section 7) | $2,000 | $5,000 | 4–10 hrs × $500/hr (IP & trademark counsel fixed-scope estimate) |
| Baseline runs not covered by Kaggle inference | $2,000 | $4,000 | 4 models × 60 tasks × 5 trials × ~$1.70–$3.30/run |
| 12 months of maintenance after launch | $4,000 | $8,000 | 40–65 hrs × $100–$120/hr (~3–5 hrs/month post-launch) |
| **Total** | **$40,000** | **$75,000** | |

**Track record:** `soldat-bench` / `soldat.live` (a visual game-agent benchmark and live arena) and this repository: a Rust simulator host, two bot sandboxes, a
multi-provider evaluation harness, a browser viewer and four Harbor tasks.
