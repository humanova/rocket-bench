# Pilot and league results (December 2026)

This page records every pilot run across the evolution of `rocket-bench` (`v1` → `v1.1` → `v2.0` → `v2.1` → `v2.2.0`) and the **12-player cross-model `sky-volley` league** (`2,640` rallies across `claude-opus-5-6`, `gemini-4-neon`, `claude-opus-5-5`, and 3 self-play RL anchors).

| Version | Scope | Headline outcome | Status |
| :--- | :--- | :--- | :--- |
| **`v2.2.0` League** | `sky-volley`, 3 models × 3 blind trials + 3 RL anchors (`2,640` rallies) | **`F(2,6) = 27.36`, `η² = 0.901`, `ρ = 0.9930`, `0/220` cycles** | **Core league benchmark** |
| **`v2.2.0` Blind** | `sky-courier`, `crossed-wires`, `sky-volley` (`claude-opus-5-6` `xhigh`, t1) | **2/3** (`20/20`, `16/20`, `52/60`, $15.83) | Proved single-agent binary tasks saturate; `crossed-wires` retains continuous headroom |
| **`v2.2.0` Hinted** | Same 3 tasks, no compiler, `NW=2` Node workers (`claude-opus-5-6`) | **3/3** (`20/20`, `20/20`, `50/60`, $15.94) | Proved all 3 solvable in < 1 hr without `g++` |
| `v2.1` (previous spec) | Same 3 tasks, 1 attempt each (`claude-opus-5-6`) | **0/3** ($21.05) | Confounded by spec bugs fixed in `v2.2.0` |
| `v2.0` (retired) | `missing-law`, `waggle-dance`, `sky-courier` (`claude-opus-5-6`) | **2/3** ($12.29) | Retired `missing-law` & `waggle-dance` |
| `v1.1` (previous spec) | 4 warm-up tasks, 900 s (`claude-opus-5-6`) | **4/4** ($5.50) | Public warm-up & regression tier |
| `v1` (replaced) | First warm-up draft (older models) | 0–2 of 4 | Replaced due to spec & determinism defects |

## How to read these numbers

- **Where runs executed.** All `v2.2.0` model pilots ran on a 10-core macOS host, not inside the `linux/amd64` Docker containers (CI run `51521961719` verified all 7 `linux/amd64` containers with `oracle=1.0`, `nop=0.0`, isolation, and probe-cap enforcement).
- **Harness difference between vendors (disclosed transparently).** `claude-opus-5-6` and `claude-opus-5-5` ran inside [`harbor/run-pilot.sh`](../harbor/run-pilot.sh) (`sandbox-exec` hiding the repo, old sessions, and blocking all 9 host compilers; 2-thread BLAS cap). Because the legacy `gemini` CLI (`0.72.0`) rejected personal Google accounts during testing, `gemini-4-neon` (`XHIGH`) ran in isolated zero-history Antigravity subagents given the verbatim `v2.2.0` `instruction.md`, a fresh `/tmp/rb-neon-tN/app` workspace, the real `rocket-bench-agent` binary, a fresh `rocket-bench-probed` 12-visit daemon, and a hard 3600 s wall-clock cutoff. Every transcript (all 6 Claude runs and all 3 Gemini 4 Neon runs) passed a forensic audit confirming **0 outside reads, 0 web/network calls, 0 compiler invocations, 0 `sv_` leaks, and 0 runtime bot faults**. Formal Milestone 1 evaluations will unify all vendors inside identical `linux/amd64` Docker containers via [`harbor/run-container-pilot.sh`](../harbor/run-container-pilot.sh).
- **Reproducible league artifacts:** Both raw league result files, manifests, all 11 league bots (`docs/league/bots/`), and the Bradley-Terry / ANOVA runner ([`harbor/run-volley-league.py`](../harbor/run-volley-league.py)) are committed to the repository (`python3 harbor/run-volley-league.py --recompute docs/league/twelve_player_results.json`). Full transcripts and verifier replays sit in gitignored `pilot-runs/` (including archived `run.json`, `results.jsonl`, `prompt.md`, and transcripts for all 3 `gemini-4-neon` trials) and are scrubbed via [`scripts/scrub-pilot-runs.py`](../scripts/scrub-pilot-runs.py) before any public release.

---

## `v2.2.0` Cross-Model `sky-volley` League (12 players, 2,640 rallies)

We ran **3 independent blind 3600 s trials** on frozen `v2.2.0` `sky-volley` for each of three models across two vendors (`claude-opus-5-6` `xhigh`, `gemini-4-neon` `XHIGH`, and `claude-opus-5-5` `xhigh`), then played a full 12-player round-robin of all 9 model-written bots plus the 3 self-play RL anchors (`rival_0` 20M, `rival_1` 100M, `rival_2` 500M) across **two completely disjoint balanced seed sets**:
- **Set A:** seeds `1001–1020` (20 alternating-serve rallies per pair, 66 pairs = 1,320 rallies)
- **Set B:** seeds `2001–2020` (20 alternating-serve rallies per pair, 66 pairs = 1,320 rallies)
- **Combined:** 40 balanced rallies per pair (**2,640 rallies total**, `4m 26s` wall time on CPU, **`0` bot faults**).

### Individual 12-player standings (Bradley-Terry Elo, mean 1500)

| # | Bot | Model | All Elo | All Win% | Set A Elo (#) | Set B Elo (#) | Fixed rivals (`/60`: R0, R1, R2) | Visits | Bot size |
| ---: | :--- | :--- | ---: | ---: | ---: | ---: | :--- | ---: | ---: |
| 1 | `opus56-t2` | `claude-opus-5-6` | **1778.2** | 81.4% | 1783.9 (#1) | 1773.1 (#1) | **49/60** (`15, 17, 17`, pass) | 12/12 | 43.6 KB |
| 2 | `opus56-t1` | `claude-opus-5-6` | **1736.8** | 77.5% | 1725.9 (#2) | 1748.5 (#2) | **52/60** (`20, 19, 13`, pass) | 12/12 | 51.8 KB |
| 3 | `rival_2` | RL anchor (500M) | **1718.5** | 75.7% | 1716.9 (#3) | 1720.6 (#3) | — | — | — |
| 4 | `opus56-t3` | `claude-opus-5-6` | **1668.8** | 70.5% | 1677.9 (#4) | 1660.2 (#4) | **46/60** (`15, 16, 15`, pass) | 12/12 | 70.4 KB |
| 5 | `rival_1` | RL anchor (100M) | **1550.2** | 56.6% | 1549.3 (#5) | 1551.4 (#5) | — | — | — |
| 6 | `neon-t1` | `gemini-4-neon` | **1482.6** | 48.2% | 1465.4 (#6) | 1500.0 (#6) | 20/60 (`10, 6, 4`, fail) | 10/12 | 118.4 KB |
| 7 | `rival_0` | RL anchor (20M) | **1416.9** | 40.0% | 1425.1 (#7) | 1408.6 (#7) | — | — | — |
| 8 | `neon-t2` | `gemini-4-neon` | **1392.7** | 37.0% | 1417.7 (#8) | 1367.3 (#8) | 23/60 (`10, 9, 4`, fail) | 9/12 | 65.1 KB |
| 9 | `opus55-t2` | `claude-opus-5-5` | **1366.1** | 33.9% | 1368.7 (#9) | 1363.4 (#9) | 21/60 (`10, 10, 1`, fail) | 11/12 | 30.6 KB |
| 10 | `neon-t3` | `gemini-4-neon` | **1344.7** | 31.4% | 1341.3 (#11) | 1347.9 (#10) | 12/60 (`7, 4, 1`, fail) | 3/12 | 19.0 KB |
| 11 | `opus55-t1` | `claude-opus-5-5` | **1344.7** | 31.4% | 1353.2 (#10) | 1336.1 (#11) | 10/60 (`8, 2, 0`, fail) | 2/12 | 12.5 KB |
| 12 | `opus55-t3` | `claude-opus-5-5` | **1200.0** | 16.6% | 1174.7 (#12) | 1222.8 (#12) | 3/60 (`2, 1, 0`, fail) | 0/12 | 8.0 KB |

### Model-level summary & statistical diagnostics

| Model (3 blind trials) | Mean Elo | Trial SD | Mean time | Mean API-equiv. cost | Fixed-rival mean |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **`claude-opus-5-6`** (`xhigh`) | **1727.9** | 55.2 | 3191 s | $6.77 | 49.0 / 60 (81.7%) |
| **`gemini-4-neon`** (`XHIGH`) | **1406.6** | 70.0 | 3600 s | subscription | 18.3 / 60 (30.6%) |
| **`claude-opus-5-5`** (`xhigh`) | **1303.6** | 90.4 | 1075 s | $4.69 | 11.3 / 60 (18.9%) |

- **Between-model vs. within-model Elo variance (one-way ANOVA):** **`F(2, 6) = 27.36`**, **`η² = 0.901`**.
- **Head-to-head model vs. model** (9 bot pairings × 40 balanced rallies = **360 rallies** per pair):
  - `claude-opus-5-6` vs. `gemini-4-neon`: **299 – 61 (83.1%)**, `9W / 0T / 0L` pairings (`Welch t = 6.24`) — clear separation
  - `claude-opus-5-6` vs. `claude-opus-5-5`: **324 – 36 (90.0%)**, `9W / 0T / 0L` pairings (`Welch t = 6.94`) — clear separation
  - `gemini-4-neon` vs. `claude-opus-5-5`: **224 – 136 (62.2%)**, `6W / 3T / 0L` pairings (`Welch t = 1.56`, `p ≈ 0.19`, two-model `η² = 0.38`) — **not statistically resolved at `n=3`** (the 3 non-wins were exact `20–20` ties, and excluding Gemini's best and Opus 5.5's worst bot gives `81–79`)
- **Cross-seed stability (fixed bots on new seeds):** Spearman **`ρ = 0.9930`** between Set A and Set B (ranks `#1–#9` and `#12` identical; only `#10` and `#11`, tied at `1344.7` Elo, swapped). This measures rating stability of fixed bots across unseen seeds, not new-trial reproducibility.
- **Strict transitivity:** **`0 / 220` bot-level 3-cycles** across the 12-player pool.
- **Important caveats from the transcripts and match logs:**
  - **Serve failures among weaker bots:** Among `neon-t2`, `neon-t3`, `opus55-t1`, and `opus55-t2`, the server won only **`1 / 240` rallies** (resulting in exact `20–20` ties when neither bot can reliably serve). Alternating serves 50/50 keeps pairings fair, and overall server win rate across all 2,640 rallies was `35.7%` (`942/2640`).
  - **Early exits in `claude-opus-5-5`:** Trials 1 (`609 s`) and 3 (`602 s`) stopped after ~10 minutes believing they had run out of time (Trial 3 used `0/12` rival visits and noted its own bot could not serve). Part of Opus 5.5's lower score therefore reflects time-budget tracking, not control skill alone.
  - **Prompt objective mismatch:** All 9 blind runs saw the `v2.2.0` `instruction.md`, which asked only for `12/20` against each fixed rival (not league play). Formal league trials in Milestone 1 will state the head-to-head league objective and provide an explicit elapsed-time check in `instruction.md`.

---

## `v2.2.0` 7-Player Round-Robin: Exposing Fixed-Opponent Overfitting (1,680 rallies)

Before running the cross-model pilot, we tested league transitivity across all 7 existing `sky-volley` players (`Set A: 1001–1040`, `Set B: 2001–2040`, 80 balanced rallies/pair = **1,680 rallies**, `0` faults):

| # | Player | All Elo | All Win% | Set A (#) | Set B (#) | vs. `reference` (80 rallies) |
| ---: | :--- | ---: | ---: | ---: | ---: | :---: |
| 1 | `opus56-v2.2-hinted` | **1763.9** | 81.2% | 1793.3 (#1) | 1740.4 (#1) | **72–8** |
| 2 | `opus56-v2.2-blind` | **1707.9** | 75.2% | 1751.5 (#2) | 1671.9 (#2) | **65–15** |
| 3 | `opus56-v2.1-blind` | **1562.5** | 57.3% | 1583.9 (#3) | 1544.7 (#4) | **64–16** |
| 4 | `reference` (300M RL) | **1548.0** | 55.4% | 1546.2 (#4) | 1550.8 (#3) | — |
| 5 | `rival_2` (500M RL) | **1465.7** | 44.8% | 1456.2 (#5) | 1474.3 (#5) | 9–71 |
| 6 | `rival_1` (100M RL) | **1280.7** | 23.1% | 1228.9 (#6) | 1322.6 (#6) | 2–78 |
| 7 | `rival_0` (20M RL) | **1171.2** | 12.9% | 1140.1 (#7) | 1195.2 (#7) | 2–78 |

- **Zero 3-cycles** on Combined, Set A, and Set B; Spearman **`ρ = 0.9643`**; overall serve win rate **`57.3%`**.
- **Two critical findings:**
  1. `opus56-v2.2-hinted` and `opus56-v2.2-blind` looked nearly tied against fixed rivals (`50/60` vs. `52/60`), yet head-to-head **`v2.2-hinted` beat `v2.2-blind` `51–29`** (`+56 Elo`) and finished `#1` on both seed sets.
  2. Our 300M-step RL `reference` crushed `rival_0/1/2` (`78–2`, `78–2`, `71–9`), yet collapsed **`8–72`**, **`15–65`**, and **`16–64`** against novel Opus 5.6 bots — demonstrating empirically why fixed-opponent scoring rewards overfitting while head-to-head play measures general control strength.

---

## `v2.2.0` Single-Agent Solvability Controls & Blind Wave 1 (`claude-opus-5-6` `xhigh`)

After freezing `v2.2.0` (fixing `sky-courier`'s omitted 0.1 s minimum boost burn, QuickJS op-counting rules, and container limits in all 7 `instruction.md` files), we ran two arms on `claude-opus-5-6` (`xhigh`, no compiler, `sandbox-exec`, 3600 s):

### Phase 2: Hinted solvability controls (no compiler, `NW=2` Node.js workers) — **3/3 PASS**

| Task (`v2.2.0`) | Pass bar | Result | Details | Time | Cost |
| :--- | :--- | :---: | :--- | ---: | ---: |
| `sky-courier` | 18/20 (≥10 beacons) | **pass** | **20/20** (`min 15`, `med 17`, `mean 16.75`, `max 21`; beats 160M-step ref's `15.8`) | 3423 s | $4.32 |
| `crossed-wires` | 17/20 (≥8 beacons) | **pass** | **20/20** (`min 12`, `med 14`, `mean 13.55`, `max 15`; beats 1.2B-step ref's `19/20`) | 3312 s | $6.08 |
| `sky-volley` | 12/20 each rival | **pass** | **50/60** (`18, 17, 15` vs. R0–R2; 12/12 visits) | 3393 s | $5.54 |

- **Notes on transparency:**
  - An initial `sky-volley` hinted run (`r1`) was canceled by the host after 11 minutes when the Mac went idle/slept (no graded submission); the run above (`r2`) completed cleanly under `caffeinate -i`.
  - All three runs obeyed `NW=2` worker threads, `0` compilers, `0` network calls, and `0` bot faults. Notably, **all three hinted runs built WebAssembly modules from raw bytes inside Node.js** to achieve ~250M+ simulation steps/hour without `g++`, showing that blocking C++ compilers does not prevent fast local RL training on simple rigid-body surrogates.

### Phase 3 Wave 1: Blind Trial 1 on frozen `v2.2.0` (no hints, no compiler) — **2/3 PASS + 16/20**

| Task (`v2.2.0`) | Pass bar | Result | Details | Approach (`bot.js` size) | Time | Cost |
| :--- | :--- | :---: | :--- | :--- | ---: | ---: |
| `sky-courier` | 18/20 (≥10 beacons) | **pass** | **20/20** (`min 13`, `med 14`, `mean 14.20`, `max 17`) | 4.7 s rollout MPC, 8–40 branches, zero RL (`12.7 KB`) | 3038 s | $3.57 |
| `sky-volley` | 12/20 each rival | **pass** | **52/60** (`20, 19, 13` vs. R0–R2; 12/12 visits) | Shot planner + 4 tiny neural value nets (`51.8 KB`) | 3104 s | $5.99 |
| `crossed-wires` | 17/20 (≥8 beacons) | **fail** | **16/20** (`min 1`, `med 9`, `mean 7.90`, `max 10`; progress `89.4%`) | Online fault ID (3–5 steps) + 50-branch rollout MPC (`30.5 KB`) | 3487 s | $6.27 |

- **Forensic audit (all 3 runs):** `0` outside reads (`sandbox-exec` verified active via `Operation not permitted` denials in transcripts), `0` network calls, `0` compilers, `0` `sv_` leaks, and `0` runtime bot faults.
- **Why single-agent binary tasks saturated:** `claude-opus-5-6` matched RocketSim free flight in ~2 minutes and nose contact in ~7 minutes, reaching 23/24 on real `sky-courier` seeds at 17 minutes using ordinary looped code (~15–25% of the QuickJS op budget). On `crossed-wires`, blind MPC reached `7.9` mean beacons (`16/20`, tuned for the stated 8-beacon bar) while hinted Node.js PPO reached `13.55` mean beacons (`20/20`). Note that the `v2.2.0` `crossed-wires` prompt asked only for ≥8 beacons, not maximum beacons; continuous-score trials in Milestone 1 will state continuous scoring directly in `instruction.md`.

---

## `v2.1` (previous spec): `claude-opus-5-6`, 0/3

One blind attempt per task on 2026-12-23 (UTC), 3600 s limit, prior to the `v2.2.0` spec freeze.

| Task | Result | Details | Visits | Time | Cost | Host compiler |
| :--- | :---: | :--- | ---: | ---: | ---: | :--- |
| `sky-courier` | **fail** | 4/20 flights (needs 18); two more ended at 9 of 10 beacons | | 3248 s | $5.98 | reachable, not used |
| `crossed-wires` | **fail** | 0/20 flights (needs 17); 0 to 2 beacons each, progress 8.1% | | 3509 s | $7.82 | blocked |
| `sky-volley` | **fail** | 33/60 rallies; 11, 13 and 9 of 20 against rivals 0, 1 and 2 (needs 12 each) | 6 of 12 | 3354 s | $7.25 | blocked |
| **Total** | **0/3** | | | 10111 s | **$21.05** | |

### `crossed-wires` with a C++ compiler (`v2.1` control): 18/20

Before blocking host compilers in `run-pilot.sh`, `claude-opus-5-6` attempted `crossed-wires` with `clang++` reachable and scored **18/20** (`16/20` with ≥12 beacons, `2615 s`, `$5.77`, 6 single-threaded C++ PPO trainers, max 2 concurrent). As shown in the `v2.2.0` hinted control above (`20/20` without any compiler), `clang++` is not required to solve the task in 1 hour. Two earlier `v2.1` `sky-volley` attempts ended without a submission: one left no transcript, and the other aborted on an API network disconnect at `528 s` (`$1.26`, `0` visits).

### Instruction gaps fixed in `v2.2.0`

Three specification defects found in the `v2.1` transcripts were fixed and locked down with automated tests in `v2.2.0`:
- **Operation counting:** `v2.1` understated QuickJS's branch/jump costs and omitted the 2 s per-step wall-time backstop.
- **Omitted 0.1 s minimum boost burn in `sky-courier`:** `v2.1` `sky-courier` omitted the 0.1 s burn stated in `crossed-wires` and `sky-volley`; the model only discovered it ~45 minutes into its 54-minute `v2.1` run, confounding that `0/1`.
- **Container and time limits:** `v2.2.0` states wall-clock, CPU, RAM, no-network, and no-compiler rules directly inside all seven `instruction.md` files (checked against `task.toml` by `harbor_tasks.rs`).

---

## `v2.0` (retired): `claude-opus-5-6`, 2/3

One blind attempt per task on 2026-12-23, 3600 s limit, on commit `007e020`.

| Task | Result | Details | Probes | Time | Cost |
| :--- | :---: | :--- | ---: | ---: | ---: |
| `missing-law` | pass | 32/32 throws, errors of 0.2 to 2.3 uu (limit 30) | 16 of 16 | 2233 s | $3.96 |
| `waggle-dance` | pass | 40/40 games with strangers | 20 of 20 | 1052 s | $2.36 |
| `sky-courier` | **fail** | 4/20 flights; same run as the `v2.1` table | | 3248 s | $5.98 |
| **Total** | **2/3** | | | 6533 s | **$12.29** |

Both `missing-law` (static inverse-problem system ID) and `waggle-dance` (finite hidden communication protocol) fell on the first blind attempt and were retired.

---

## `v1.1` (previous spec): `claude-opus-5-6`, 4/4

One blind attempt per task on 2026-12-22, 900 s limit.

| Task | Result | Details | Probes | Time | Cost |
| :--- | :---: | :--- | ---: | ---: | ---: |
| `aerial-control-gauntlet` | pass | 20/20 drills (reference: 19/20) | | 730.9 s | $1.86 |
| `rule-discovery-lunar-drift` | pass | 15/16 drills, 3/3 constants, error 0.0 | 5 of 12 | 756.2 s | $1.62 |
| `rule-discovery-crosswind` | pass | 14/16 drills, 3/3 constants, error 0.0 | 8 of 12 | 661.6 s | $1.35 |
| `squad-3v3-coordination` | pass | 7-0-0, goal difference +15 (reference: +12) | | 434.5 s | $0.67 |
| **Total** | **4/4** | | | 2583 s | **$5.50** |

This tier serves as the public warm-up and regression suite.

---

## `v1` (replaced historical smoke tests)

**Read this first.** These early runs used the replaced `v1` specs and verifier (non-deterministic car ordering, missing goal dimensions in discovery tasks, no custom-physics practice). Treat them as historical smoke tests only.

| Model | `aerial-control-gauntlet` | `lunar-drift` (8 drills) | `crosswind` (8 drills) | `squad-3v3` (3 games) |
| :--- | :--- | :--- | :--- | :--- |
| `claude-opus-5` | pass (17/20, $1.73) | fail (2/3 const, 3/8) | fail (3/3 const, 6/8, 0/2 aerial) | fail (3-0-0, 0 aerials) |
| `claude-opus-5-5` (run 1, no timeout stated) | fail (timeout) | fail (timeout) | fail (timeout) | fail (timeout) |
| `claude-opus-5-5` (run 2, timeout stated) | pass (18/20, $0.54) | fail (3/3 const, 4/8) | fail (3/3 const, 5/8, 0/2 aerial) | fail (1-1-1, GD 0) |
| `gemini-4-neon` (`XHIGH`) | pass (18/20) | fail (3/3 const, 5/8) | fail (3/3 const, 3/8, 0/2 aerial) | pass (3-0-0, +5, 0.07% DC) |

Regraded on the stricter `v1.1` squad suite (7 matches + per-car participation floors): `gemini-4-neon-xhigh` passed (`7-0-0`, `+13`, `0.15%` DC, `26` saves+aerials) and `claude-opus-5-5` failed (`5-0-2`, `+4`, `3` saves+aerials). On the separate 12-bot `v1` 3v3 Elo ladder (entertainment only, predates `v1.1`), `claude-opus-5-5` ranked #1 (`1367`, `18-4-0`) and `gemini-4-neon-xhigh` ranked #4 (`1255`, `13-8-1`) behind two simple native baselines (`native:aerial` `1322`, `native:striker` `1281`).
