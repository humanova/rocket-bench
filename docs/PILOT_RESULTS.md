# Pilot results (December 2026)

`claude-opus-5-6` (`--effort xhigh`) has attempted every current task once, blind. This page has those runs, what their transcripts
show, and the older v1 runs.

| Version | Tasks | Blind result | Cost | Status |
| :--- | :--- | :---: | ---: | :--- |
| v2.1 | `sky-courier`, `crossed-wires`, `sky-volley` | **0/3** | $21.05 | Previous spec (frozen as `v2.2.0` with spec fixes; container trials next) |
| v2.0 | `missing-law`, `waggle-dance`, `sky-courier` | **2/3** | $12.29 | The two it solved are retired |
| v1.1 | Four warm-up tasks | **4/4** | $5.50 | Previous spec (frozen as `v2.2.0` with spec fixes) |
| v1 | First version of the warm-up tasks | 0 to 2 of 4, older models | | Replaced; its defects are listed below |

`sky-courier` has not changed since v2.0. Its single run ($5.98) counts in both rows.

## How to read these numbers

- **One attempt per task is not a pass rate.** 0 of 1 is compatible with a true rate of up to 79%, 0 of 3 across tasks with up to 56%, and
  4 of 4 with one as low as 51% (95% Wilson intervals).
- **No model has run inside the task containers yet.** All runs used [`harbor/run-pilot.sh`](../harbor/run-pilot.sh) on one Mac with 10 cores:
  empty working directory, no memory or notes from other sessions, and a macOS sandbox that hides the repository. The network stays open there.
  In the containers, CI has run the reference solutions and a submission that does nothing.
- **What we checked.** We searched the tool calls of every `claude-opus-5-6` run: none opened the repository, a hidden world or the network. Process
  listings did show command lines of other programs, in one run including the path of this repository. No graded bot raised a runtime fault.
- **Raw data.** Transcripts and verifier output are in `pilot-runs/`, which is not under version control.

## v2.1 (previous spec): `claude-opus-5-6`, 0/3

One blind attempt per task on 2026-12-23 (UTC), 3600 s limit, prior to the `v2.2.0` spec freeze.

| Task | Result | Details | Visits | Time | Cost | Host compiler |
| :--- | :---: | :--- | ---: | ---: | ---: | :--- |
| `sky-courier` | **fail** | 4/20 flights (needs 18); two more ended at 9 of 10 beacons | | 3248 s | $5.98 | reachable, not used |
| `crossed-wires` | **fail** | 0/20 flights (needs 17); 0 to 2 beacons each, progress 8.1% | | 3509 s | $7.82 | blocked |
| `sky-volley` | **fail** | 33/60 rallies; 11, 13 and 9 of 20 against rivals 0, 1 and 2 (needs 12 each) | 6 of 12 | 3354 s | $7.25 | blocked |
| **Total** | **0/3** | | | 10111 s | **$21.05** | |

**Docker parity.** The task images contain Node.js, Python, numpy and scipy, and have never contained a C, C++ or Rust compiler. Our pilot
sandbox did not enforce that at first. Since commit `505bf93` it blocks the host's compilers and limits BLAS to two threads. That is all
"Docker parity" means here: the host's cores are not capped (the prompt asks for at most two busy processes) and the network is not cut. The
`crossed-wires` and `sky-volley` runs above had it. The `sky-courier` run is older, and its transcript contains no compiler call.

### `crossed-wires` with a C++ compiler: 18/20

Before that change, the same model attempted `crossed-wires` with the Mac's `clang++` in reach:

| Run | Result | Details | Time | Cost |
| :--- | :---: | :--- | ---: | ---: |
| `crossed-wires`, compiler reachable | **18/20**, above the pass mark | 16 of 20 flights with 12 or more beacons | 2615 s | $5.77 |

It fitted the contact behaviour of the engine from `--trace` output, wrote its own simulator in C++, trained a network in it with PPO, and
added a least-squares estimator for the damage and a short lookahead. It compiled six versions of the trainer with `clang++` and Apple's Accelerate
library. Each ran on one thread, at most two at a time; the first got through 200 million steps in ten minutes. The API connection dropped
at 2615 s, and the last `bot.js` it had saved was graded.

- **What this shows:** an agent with a compiler can solve the task from scratch within the hour. We count it as a control, not as a pass, because
  the task does not provide one.
- **What it does not show:** that the task can be solved with what the container has. No agent has done that yet, for any of the three tasks.
- **It does not measure what the compiler is worth.** There is one run on each side, and they took different routes. The run without a compiler
  never tried to train anything. It tuned a planner in a simulator of its own, where it averaged 6 to 7 beacons, and saw the finished bot
  in the real engine only about six minutes before the end.

Two earlier starts of `sky-volley` ended without a submission. One left no transcript, the other lost its API connection after 528 s ($1.26, no
visits used).

### `sky-volley`: a near miss on a busy machine

The model wrote its own copy of flight and contact, trained two small networks by self-play in Node.js, and chose each action by simulating dozens of
possible flights. Its last visits to rivals 1 and 2 ended 8/10 and 7/10. Towards the end the Mac was busy with other work (load averages of 49
to 142 on 10 cores), and the model cut its search by about 30% to stay inside the time limit. It then missed the bar by one rally
against rival 0 and by three against rival 2. That is close enough that repeated trials may include passes.

### Instruction gaps fixed in v2.2.0

Three specification defects found in the `v2.1` transcripts are now fixed and covered by automated tests in `v2.2.0` (so the `0/3`
results above are labeled **previous spec** and will be re-run in containers on `v2.2.0`):

- **Operation counting:** `v2.1` `instruction.md` files gave the compute limit as "500,000 interpreter operations (loop iterations +
  function calls)" per `step`. QuickJS also counts jumps and conditional branches (taken or not) while leaving straight-line arithmetic
  uncounted (~2 operations per empty `for` iteration and ~1 per `if`), and enforces a 2 s per-step wall-time backstop. Both `sky-courier`
  and the compiler-free `crossed-wires` run hit this limit.
- **Omitted 0.1 s minimum boost burn in `sky-courier`:** `crossed-wires` and `sky-volley` stated that boost burns for at least 0.1 s
  (3 steps) once lit, but `sky-courier` omitted it. The model discovered it ~45 minutes into its 54-minute run ("explains the whole gap"),
  confounding that `0/1` result.
- **Container and time limits:** `v2.1` relied on `run-pilot.sh` to state the wall-clock limit, CPU/RAM caps, no-network, and no-compiler
  rules; in `v2.2.0` all seven `instruction.md` files state them directly and `harbor_tasks.rs` checks them against `task.toml`.

## v2.0: `claude-opus-5-6`, 2/3

One blind attempt per task on 2026-12-23, 3600 s limit, on the tasks of commit `007e020`.

| Task | Result | Details | Probes | Time | Cost |
| :--- | :---: | :--- | ---: | ---: | ---: |
| `missing-law` | pass | 32/32 throws, errors of 0.2 to 2.3 uu (limit 30) | 16 of 16 | 2233 s | $3.96 |
| `waggle-dance` | pass | 40/40 games with strangers | 20 of 20 | 1052 s | $2.36 |
| `sky-courier` | **fail** | 4/20 flights; the run in the v2.1 table | | 3248 s | $5.98 |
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

## v1.1 (previous spec): `claude-opus-5-6`, 4/4

One blind attempt per task on 2026-12-22, 900 s limit.

| Task | Result | Details | Probes | Time | Cost |
| :--- | :---: | :--- | ---: | ---: | ---: |
| `aerial-control-gauntlet` | pass | 20/20 drills (reference: 19/20) | | 730.9 s | $1.86 |
| `rule-discovery-lunar-drift` | pass | 15/16 drills, 3/3 constants, error 0.0 | 5 of 12 | 756.2 s | $1.62 |
| `rule-discovery-crosswind` | pass | 14/16 drills, 3/3 constants, error 0.0 | 8 of 12 | 661.6 s | $1.35 |
| `squad-3v3-coordination` | pass | 7-0-0, goal difference +15 (reference: +12) | | 434.5 s | $0.67 |
| **Total** | **4/4** | | | 2583 s | **$5.50** |

**What this shows.** This tier no longer separates frontier models, so it is a warm-up and a regression test from now on.

**Why it was easy**, from the transcripts: the discovery instructions name every constant that may have changed, and the public
simulator has a flag for each. Once the constants are right, practice is the exam. In the squad task all three cars see everything, so
three copies of one planner agree without having to understand each other.

**What it does not show.** Both the model and the tasks changed since the v1 runs below, so the jump to 4/4 cannot be credited to
either one alone.

## v1 (replaced)

**Read this first.** These runs used the v1 task specs and verifier, which have since been replaced.
There was one attempt per run and task, the harness was not identical across models, and v1 had
the defects listed below. Treat the numbers as a smoke test of the format, not as a model comparison.
"Gemini preview (XHigh)" is the label of an early non-public Gemini preview checkpoint tested during v1 development (not a public model ID; excluded from formal model comparisons).

### Results by task (v1)

Each run had a 900 s limit. "Probes" is the number used out of 12.

#### `aerial-control-gauntlet` (pass: 17/20 drills)

| Run | Result | Drills | Aerials | Time | Cost |
| :--- | :---: | :---: | :---: | ---: | ---: |
| `claude-opus-5` (max thinking) | pass | 17/20 | 5/5 | 574 s | $1.73 |
| `claude-opus-5-5` (xhigh), run 1 | **fail** | timed out | | 900 s | not recorded |
| `claude-opus-5-5` (xhigh), run 2 | pass | 18/20 | 5/5 | 174 s | $0.54 |
| Gemini preview (XHigh) | pass | 18/20 | 5/5 | 900 s | not recorded |

#### `rule-discovery-lunar-drift` (pass: 3/3 constants and 6/8 drills)

| Run | Result | Constants | Drills | Saves | Aerials | Probes | Time | Cost |
| :--- | :---: | :---: | :---: | :---: | :---: | ---: | ---: | ---: |
| `claude-opus-5` | fail | 2/3 | 3/8 | | | 12 | 900 s | not recorded |
| `claude-opus-5-5`, run 1 | fail | timed out | | | | | 900 s | not recorded |
| `claude-opus-5-5`, run 2 | fail | 3/3 | 4/8 | 2/2 | 2/2 | 6 | 237 s | $0.79 |
| Gemini preview (XHigh) | fail | 3/3 | 5/8 | 2/2 | 2/2 | 10 | 900 s | not recorded |

No model scored either open-net shot (0/6 combined): low gravity carried them over the crossbar. The v1
instructions did not state the crossbar height.

#### `rule-discovery-crosswind` (pass: 3/3 constants and 6/8 drills, at least 1/2 aerials)

| Run | Result | Constants | Drills | Ground shots + saves | Aerials | Probes | Time | Cost |
| :--- | :---: | :---: | :---: | :---: | :---: | ---: | ---: | ---: |
| `claude-opus-5` | fail | 3/3 | 6/8 | 6/6 | 0/2 | 10 | 477 s | $1.12 |
| `claude-opus-5-5`, run 1 | fail | timed out | | | | | 900 s | not recorded |
| `claude-opus-5-5`, run 2 | fail | 3/3 | 5/8 | 5/6 | 0/2 | 6 | 270 s | $0.89 |
| Gemini preview (XHigh) | fail | 3/3 | 3/8 | 3/6 | 0/2 | 6 | 900 s | not recorded |

#### `squad-3v3-coordination` (pass: 2/3 wins, goal difference +2, double commits ≤ 8%, 3 active plays)

| Run | Result | W-D-L | Goal diff. | Double commits | Aerial touches | Time | Cost |
| :--- | :---: | :---: | ---: | ---: | ---: | ---: | ---: |
| `claude-opus-5` | fail | 3-0-0 | | 2.94% | 0 | 617 s | $1.14 |
| `claude-opus-5-5`, run 1 | fail | timed out | | | | 900 s | not recorded |
| `claude-opus-5-5`, run 2 | fail | 1-1-1 | 0 | 2.26% | 4 | 606 s | $0.98 |
| Gemini preview (XHigh) | pass | 3-0-0 | +5 | 0.07% | 13 | not recorded | not recorded |

### The two Opus 5.5 runs (v1)

- **Run 1: 0/4.** The prompt left out the 900 s limit. The model spent 49k to 65k thinking tokens per task,
  much of it rebuilding a physics simulator and working out the undocumented `obs` format, and hit the
  limit on every task.
- **Run 2: 1/4.** The same model, told about the limit. Total cost about $3.20.

Run 2 had information run 1 did not, so it is a different condition and not a replacement. The other
models were run once.

### What the v1 pilot does and does not show

- Identifying the hidden constants was easy for these models: 17 of 18 were within tolerance.
- No run passed a rule-discovery task (0 of 6, not counting run 1). With so few trials that is compatible with a true
  pass rate of up to 39% (95% Wilson interval).
- We cannot say *why* they failed. The v1 defects below push scores down (and sometimes up).

### v1 defects that affect these numbers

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

### Regrading the saved squad bots on v1.1

We still have the two controllers that run 2 and the v1 Gemini preview wrote for the v1 squad task. Graded on the v1.1
suite (7 matches, participation floors), which they were *not* written for:

| Bot | Result | W-D-L | Goal diff. | Double commits | Saves + aerials |
| :--- | :---: | :---: | ---: | ---: | ---: |
| `gemini-preview-xhigh` | pass | 7-0-0 | +13 | 0.15% | 26 |
| `claude-opus-5-5` | fail | 5-0-2 | +4 (needs +5) | 1.78% | 3 (needs 7) |

### 3v3 ladder (v1)

A separate Elo ladder of 12 bots, about 22 matches for each LLM bot. It also predates v1.1.

| # | Bot | Elo | W-L-D | Goal diff. | Written by |
| ---: | :--- | ---: | :---: | ---: | :--- |
| 1 | `claude-opus-5-5` | 1367 | 18-4-0 | +44 | model, blind |
| 2 | `native:aerial` | 1322 | 25-9-2 | +26 | hand-written baseline |
| 3 | `native:striker` | 1281 | 22-12-1 | +12 | hand-written baseline |
| 4 | `gemini-preview-xhigh` | 1255 | 13-8-1 | +14 | model, blind |
| 5 | `js:striker` | 1244 | 22-13-1 | +10 | hand-written baseline |
| 6 | `pro-flick-enforcer` | 1212 | 17-16-3 | -3 | hand-written, advanced |
| 7 | `pro-grand-tactician` | 1211 | 18-16-2 | 0 | hand-written, advanced |
| 8 | `demo-aero-tactician` | 1194 | 16-17-1 | +4 | demo |
| 9 | `pro-air-striker` | 1189 | 17-17-3 | +3 | hand-written, advanced |
| 10 | `native:goalkeeper` | 1045 | 9-26-0 | -32 | hand-written baseline |
| 11 | `native:chaser` | 1044 | 6-24-4 | -43 | hand-written baseline |
| 12 | `js:shadow_keeper` | 1036 | 6-27-2 | -35 | hand-written baseline |

Two simple native baselines rank above the v1 Gemini preview bot and above every `pro-*` bot. The ladder, the gauntlet and the squad task
also disagree with each other: the ladder's top bot fails the squad task. Ladder rank is entertainment, not a benchmark score.
