# Pilot results (v1 tasks, December 2026)

**Read this first.** These runs used the v1 task specs and verifier, which have since been replaced.
There was one attempt per model and task (n = 1), the harness was not identical across models, and v1 had
the defects listed below. Treat the numbers as a smoke test of the format, not as a model comparison.
We will rerun everything on v1.1 with one harness, identical prompts and at least 5 trials per cell.

## Results by task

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

## The two Opus 5.5 runs

- **Run 1: 0/4.** The prompt left out the 900 s limit. The model spent 49k to 65k thinking tokens per task,
  much of it rebuilding a physics simulator and working out the undocumented `obs` format, and hit the
  limit on every task.
- **Run 2: 1/4.** The same model, told about the limit. Total cost $3.19.

Run 2 had information run 1 did not, so it is a different condition and not a replacement. The other
models were run once.

## What the pilot does and does not show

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
