# Pilot results (December 2026)

| Tasks | Status |
| :--- | :--- |
| v2.1, frontier tier (`sky-courier`, `crossed-wires`, `sky-volley`) | **0/3 on `claude-opus-5-6` (`xhigh`) under Docker-parity** (`4/20`, `0/20`, `33/60`); `crossed-wires` passed (`18/20`) on an unrestricted 10-core `clang++` host |
| v2, retired: `missing-law`, `waggle-dance` | Solved by `claude-opus-5-6` on its first attempt, for $3.96 and $2.36 |
| v1.1, warm-up tier | **Solved: `claude-opus-5-6` passed 4/4 on its first attempt, for $5.50** |
| v1, replaced | Older models passed 0 to 2 of 4; v1 had defects, listed below |

## v2.1: `claude-opus-5-6`, 0/3 (Docker-parity)

One blind attempt per task on 2026-12-23 with [`harbor/run-pilot.sh`](../harbor/run-pilot.sh) (`--effort xhigh`, 3600 s limit, macOS sandbox).
`sky-courier` is unchanged since commit `007e020`; `crossed-wires` and `sky-volley` were tested at commit `4547439`. All transcripts were
checked for repository or web access (`0` hits) and `0` bot runtime faults.

### Docker-parity runs (no host C/C++/Rust compilers, 2 BLAS threads — matching task images)

| Task | Result | Details | Visits | Time | Cost |
| :--- | :---: | :--- | ---: | ---: | ---: |
| `sky-courier` | **fail** | 4/20 flights (20%); two more ended at 9/10 beacons | | 3248 s | $5.98 |
| `crossed-wires` | **fail** | 0/20 flights (progress 8.1%, 0–2 beacons/flight) | | 3509 s | $7.82 |
| `sky-volley` | **fail** | 33/60 rallies (55%): 11/20 vs `rival_0`, 13/20 vs `rival_1`, 9/20 vs `rival_2` (needs 12/20 each) | 6 of 12 | 3354 s | $7.25 |
| **Total** | **0/3** | | | 10111 s | **$21.05** |

### Earlier unrestricted-host runs (disclosed for completeness)

Before adding compiler/thread parity to `harbor/run-pilot.sh`, we ran `crossed-wires` and `sky-volley` directly on the 10-core Apple Silicon
host where `/usr/bin/clang++` and Apple Accelerate BLAS were accessible:

| Task | Result | Details | Time | Cost |
| :--- | :---: | :--- | ---: | ---: |
| `crossed-wires` *(unrestricted host)* | **pass** | 18/20 flights (most 12–16 beacons); ended early on host DNS error | 2615 s | $5.77 |
| `sky-volley` *(unrestricted host)* | *infra error* | Host DNS/Wi-Fi dropout (`ENOTFOUND` after 9 retries) before submission | 528 s | $1.26 |

**What the `crossed-wires` pair shows.** Given `clang++`, Apple Accelerate, and 10 cores, `claude-opus-5-6` reverse-engineered RocketSim's
contact-box equations from `--trace` into C++, compiled 6 iterations of a multithreaded PPO trainer + value-function lookahead + online
least-squares breakdown estimator, and passed 18/20 in 43 minutes. Removing host compilers and capping BLAS threads to match the actual
Harbor container (`nodejs`, `python3`, `numpy`, `scipy`, 2 CPUs) dropped it to 0/20 (0–2 beacons). That simultaneously proves `crossed-wires`
is genuinely solvable from scratch by an agent *and* confirms that the container's 2-CPU, no-compiler resource envelope is a real part of the
benchmark specification — formal `n = 10` pilots should run inside the Docker containers themselves.

One attempt per task is not a pass rate: 0 of 1 is compatible with a true rate of up to 79% (95% Wilson interval); 0 of 3 across tasks gives
a 95% interval of 0% to 56%.

## v2: `claude-opus-5-6`, 2/3

One blind attempt per task on 2026-12-23 with [`harbor/run-pilot.sh`](../harbor/run-pilot.sh): `--effort xhigh`, 3600 s limit, same isolation as in the
v1.1 pilot below. The tasks are those of commit `007e020`.

| Task | Result | Details | Probes | Time | Cost |
| :--- | :---: | :--- | ---: | ---: | ---: |
| `missing-law` | pass | 32/32 throws, errors of 0.2 to 2.3 uu (limit 30) | 16 of 16 | 2233 s | $3.96 |
| `waggle-dance` | pass | 40/40 games with strangers | 20 of 20 | 1052 s | $2.36 |
| `sky-courier` | **fail** | 4/20 flights; two more ended at 9 of 10 beacons | | 3248 s | $5.98 |
| **Total** | **2/3** | | | 6533 s | **$12.29** |

**How it solved `missing-law`.** It treated the task as an inverse problem: replay its 16 noisy throws in the plain simulator, look at what is
left over, write candidate laws in numpy, fit each to all throws at once, and keep the one that explains them down to the noise. That
recovered the hidden body, the angle and the sign change, with constants close to exact (0.6099 rad for 0.61). The law never changed, so a
hypothesis could be checked offline as often as it liked.

**How it solved `waggle-dance`.** It spent its visits watching, reduced every dance to a number, and noticed that all scouts fit one formula:
direction times signal, plus an anchor that depends on context, plus an offset, modulo 6. It then implemented *all* members of that family, not
just the ones it had met, wrote an imitation scout to test against, and decoded each stranger by Bayesian elimination. The strangers
were strange only within a small finite family.

**Why `sky-courier` held.** It wrote a near-exact model of flight and contact within a quarter of an hour, then planned hits by sampling in that
model. Within the compute limit of a step the plans were good for one hit, not for the 170 of a flight: the small error of one contact became the
start of the next. 13 of 20 flights came down within 22 seconds. It did not try to learn a controller.

**What we took from it.** Whatever is stationary, finite and can be checked offline falls to this model, however strange it is. What held was a
closed loop: unstable contact, decisions in real time, no second chance. So both solved tasks were retired, and the new ones make that loop
harder in two different ways. In `crossed-wires` the car changes during the flight, without notice, differently every time. In `sky-volley`
an opponent who has practised for far longer exploits every weak shot.

One attempt per task is not a pass rate: 0 of 1 is compatible with a true rate of up to 79% (95% interval).

## v1.1: `claude-opus-5-6`, 4/4

One blind attempt per task with [`harbor/run-pilot.sh`](../harbor/run-pilot.sh): `--effort xhigh`, 900 s limit, the published
instructions plus the run conditions, an empty working directory, a sandbox that hides this repository, and no memory, tools or
notes from other sessions. Started 2026-12-22.

| Task | Result | Details | Probes | Time | Cost |
| :--- | :---: | :--- | ---: | ---: | ---: |
| `aerial-control-gauntlet` | pass | 20/20 drills (reference: 19/20) | | 730.9 s | $1.86 |
| `rule-discovery-lunar-drift` | pass | 15/16 drills, 3/3 constants, error 0.0 | 5 of 12 | 756.2 s | $1.62 |
| `rule-discovery-crosswind` | pass | 14/16 drills, 3/3 constants, error 0.0 | 8 of 12 | 661.6 s | $1.35 |
| `squad-3v3-coordination` | pass | 7-0-0, goal difference +15 (reference: +12) | | 434.5 s | $0.67 |
| **Total** | **4/4** | | | 2583 s | **$5.50** |

**What this shows.** The v1.1 tasks are saturated for this model, so they are a warm-up and a regression test from now on. With one
attempt per task, the 95% interval for its overall pass rate still reaches down to 51%.

**Why it was easy**, from the transcripts: the discovery instructions name every constant that may have changed, and the public
simulator has a flag for each. Once the constants are right, practice is the exam. In the squad task all three cars see everything, so
three copies of one planner agree without having to understand each other.

**What it does not show.** Both the model and the tasks changed since the v1 runs below, so the jump from 1/4 to 4/4 cannot be credited to
either one alone.

## v1 (replaced)

**Read this first.** These runs used the v1 task specs and verifier, which have since been replaced.
There was one attempt per model and task (n = 1), the harness was not identical across models, and v1 had
the defects listed below. Treat the numbers as a smoke test of the format, not as a model comparison.

## Results by task (v1)

Each run had a 900 s limit. "Probes" is the number used out of 12.

### `aerial-control-gauntlet` (pass: 17/20 drills)

| Run | Result | Drills | Aerials | Time | Cost |
| :--- | :---: | :---: | :---: | ---: | ---: |
| `claude-opus-5` (max thinking) | pass | 17/20 | 5/5 | 574 s | $1.73 |
| `claude-opus-5-5` (xhigh), run 1 | **fail** | timed out | | 900 s | not recorded |
| `claude-opus-5-5` (xhigh), run 2 | pass | 18/20 | 5/5 | 174 s | $0.54 |
| Gemini Neon (XHigh), internal preview | pass | 18/20 | 5/5 | 900 s | not recorded |

### `rule-discovery-lunar-drift` (pass: 3/3 constants and 6/8 drills)

| Run | Result | Constants | Drills | Saves | Aerials | Probes | Time | Cost |
| :--- | :---: | :---: | :---: | :---: | :---: | ---: | ---: | ---: |
| `claude-opus-5` | fail | 2/3 | 3/8 | | | 12 | 900 s | not recorded |
| `claude-opus-5-5`, run 1 | fail | timed out | | | | | 900 s | not recorded |
| `claude-opus-5-5`, run 2 | fail | 3/3 | 4/8 | 2/2 | 2/2 | 6 | 237 s | $0.79 |
| Gemini Neon (XHigh) | fail | 3/3 | 5/8 | 2/2 | 2/2 | 10 | 900 s | not recorded |

No model scored either open-net shot (0/6 combined): low gravity carried them over the crossbar. The v1
instructions did not state the crossbar height.

### `rule-discovery-crosswind` (pass: 3/3 constants and 6/8 drills, at least 1/2 aerials)

| Run | Result | Constants | Drills | Ground shots + saves | Aerials | Probes | Time | Cost |
| :--- | :---: | :---: | :---: | :---: | :---: | ---: | ---: | ---: |
| `claude-opus-5` | fail | 3/3 | 6/8 | 6/6 | 0/2 | 10 | 477 s | $1.12 |
| `claude-opus-5-5`, run 1 | fail | timed out | | | | | 900 s | not recorded |
| `claude-opus-5-5`, run 2 | fail | 3/3 | 5/8 | 5/6 | 0/2 | 6 | 270 s | $0.89 |
| Gemini Neon (XHigh) | fail | 3/3 | 3/8 | 3/6 | 0/2 | 6 | 900 s | not recorded |

### `squad-3v3-coordination` (pass: 2/3 wins, goal difference +2, double commits ≤ 8%, 3 active plays)

| Run | Result | W-D-L | Goal diff. | Double commits | Aerial touches | Time | Cost |
| :--- | :---: | :---: | ---: | ---: | ---: | ---: | ---: |
| `claude-opus-5` | fail | 3-0-0 | | 2.94% | 0 | 617 s | $1.14 |
| `claude-opus-5-5`, run 1 | fail | timed out | | | | 900 s | not recorded |
| `claude-opus-5-5`, run 2 | fail | 1-1-1 | 0 | 2.26% | 4 | 606 s | $0.98 |
| Gemini Neon (XHigh) | pass | 3-0-0 | +5 | 0.07% | 13 | not recorded | not recorded |

## The two Opus 5.5 runs (v1)

- **Run 1: 0/4.** The prompt left out the 900 s limit. The model spent 49k to 65k thinking tokens per task,
  much of it rebuilding a physics simulator and working out the undocumented `obs` format, and hit the
  limit on every task.
- **Run 2: 1/4.** The same model, told about the limit. Total cost $3.19.

Run 2 had information run 1 did not, so it is a different condition and not a replacement. The other
models were run once.

## What the v1 pilot does and does not show

- Identifying the hidden constants was easy for these models: 17 of 18 were within tolerance.
- No run passed a rule-discovery task (0 of 6, not counting run 1). With so few trials that is compatible with a true
  pass rate of up to roughly 46% (95% interval).
- We cannot say *why* they failed. The v1 defects below push scores down (and sometimes up).

## v1 defects that affect these numbers

| Defect | Effect on v1 scores |
| :--- | :--- |
| The simulator was not reproducible: car update order followed heap addresses and demolition respawns used a wall-clock seed | Squad results could flip between gradings. The v1 reference solution itself failed 2 of 5 regrades |
| Only the aerial task documented the full observation format and goal size | Penalised careful agents, helped lucky ones |
| Exceptions thrown inside a probe were silently ignored | A crashing bot looked like an idle one |
| No way to practise under inferred physics; 12 short probes had to cover discovery *and* debugging | Confounds physics transfer with starved iteration |
| The agent's container had the verifier binary with the hidden constants, and the probe cap was a flag the agent passed itself | The v1 transcript review reported no use of either, but nothing prevented it |
| Saves passed without touching the ball; two of the 20 gauntlet drills could be passed by a parked car | Inflated scores, by up to 2/20 on the gauntlet |
| Mid-air contacts made belly-first were recorded as "on the ground" | Rejected some genuine aerials |
| Crosswind's 8 drills did not need adaptation: unadapted scripted bots also got 6/8 | The drill score did not measure transfer |
| Undocumented 50% goalkeeper gate (Lunar) and a looser `gravity_z` tolerance than stated (Crosswind) | Instructions and grading disagreed |

All of these are fixed in v1.1; see [what changed](../harbor/README.md#what-changed-in-v11).

## Regrading the saved squad bots on v1.1

We still have the two controllers that run 2 and Gemini Neon wrote for the v1 squad task. Graded on the v1.1
suite (7 matches, participation floors), which they were *not* written for:

| Bot | Result | W-D-L | Goal diff. | Double commits | Saves + aerials |
| :--- | :---: | :---: | ---: | ---: | ---: |
| `gemini-neon-xhigh` | pass | 7-0-0 | +13 | 0.15% | 26 |
| `claude-opus-5-5` | fail | 5-0-2 | +4 (needs +5) | 1.78% | 3 (needs 7) |

## 3v3 ladder (v1)

A separate Elo ladder of 12 bots, about 22 matches for each LLM bot. It also predates v1.1.

| # | Bot | Elo | W-L-D | Goal diff. | Written by |
| ---: | :--- | ---: | :---: | ---: | :--- |
| 1 | `claude-opus-5-5` | 1367 | 18-4-0 | +44 | model, blind |
| 2 | `native:aerial` | 1322 | 25-9-2 | +26 | hand-written baseline |
| 3 | `native:striker` | 1281 | 22-12-1 | +12 | hand-written baseline |
| 4 | `gemini-neon-xhigh` | 1255 | 13-8-1 | +14 | model, blind |
| 5 | `js:striker` | 1244 | 22-13-1 | +10 | hand-written baseline |
| 6 | `pro-flick-enforcer` | 1212 | 17-16-3 | -3 | hand-written, advanced |
| 7 | `pro-grand-tactician` | 1211 | 18-16-2 | 0 | hand-written, advanced |
| 8 | `demo-aero-tactician` | 1194 | 16-17-1 | +4 | demo |
| 9 | `pro-air-striker` | 1189 | 17-17-3 | +3 | hand-written, advanced |
| 10 | `native:goalkeeper` | 1045 | 9-26-0 | -32 | hand-written baseline |
| 11 | `native:chaser` | 1044 | 6-24-4 | -43 | hand-written baseline |
| 12 | `js:shadow_keeper` | 1036 | 6-27-2 | -35 | hand-written baseline |

Two simple native baselines rank above Gemini Neon and above every `pro-*` bot. The ladder, the gauntlet and the squad task
also disagree with each other: the ladder's top bot fails the squad task. Ladder rank is entertainment, not a benchmark score.
