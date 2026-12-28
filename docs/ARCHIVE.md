# Archive: retired tasks, earlier specs and aborted runs

Everything here is superseded. It is kept so that no failed, aborted or confounded run disappears from the record. For current results, read the [evaluation report](PILOT_RESULTS.md).

Do not quote numbers from this page as current scores: the specs behind them had known defects, described below.

[Version history](#version-history) · [v2.2.0 pilot log](#v220-pilot-log-claude-opus-5-6) · [v2.1](#v21-previous-spec-claude-opus-5-6-03) · [v2.0](#v20-retired-claude-opus-5-6-23) · [v1.1](#v11-previous-spec-claude-opus-5-6-44) · [v1](#v1-replaced-historical-smoke-tests) · [Aborted runs](#aborted-runs) · [Spec changelog](#spec-changelog)

## Version history

| Version | Scope | Headline outcome | Status |
| :--- | :--- | :--- | :--- |
| `v2.2.0` league | `sky-volley`, 3 models × 3 blind trials + 3 RL anchors (2,640 rallies) | `F(2,6) = 27.36`, `η² = 0.901`, `ρ = 0.9930`, `0/220` cycles | Current, see the [report](PILOT_RESULTS.md#sky-volley-league-12-player-cross-model-evaluation) |
| `v2.2.0` blind | `sky-courier`, `crossed-wires`, `sky-volley` (`claude-opus-5-6` `xhigh`, trial 1) | **2/3** (`20/20`, `16/20`, `52/60`, $15.83) | Current. Single-agent pass/fail tasks saturate; `crossed-wires` retains continuous headroom |
| `v2.2.0` hinted | Same 3 tasks, no compiler, `NW=2` Node workers (`claude-opus-5-6`) | **3/3** (`20/20`, `20/20`, `50/60`, $15.94) | Current. All 3 solvable in under an hour without `g++` |
| `v2.1` | Same 3 tasks, 1 attempt each (`claude-opus-5-6`) | **0/3** ($21.05) | Confounded by spec bugs fixed in `v2.2.0` |
| `v2.0` | `missing-law`, `waggle-dance`, `sky-courier` (`claude-opus-5-6`) | **2/3** ($12.29) | `missing-law` and `waggle-dance` retired |
| `v1.1` | 4 warm-up tasks, 900 s (`claude-opus-5-6`) | **4/4** ($5.50) | Three of them are now the Calibration track, the fourth became the [3v3 soccer league](../harbor/tasks/squad-3v3-coordination/README.md). The report still uses these four runs, and [Season 1](PILOT_RESULTS.md#3v3-soccer-season-1) covers the new league |
| `v1` | First warm-up draft (older models) | 0–2 of 4 | Replaced because of spec and determinism defects |

---

## `v2.2.0` pilot log: `claude-opus-5-6`

Trial 1 of the three 60-minute tasks, plus the hinted controls, with the per-run totals that the version table refers to. The runs themselves are current and are analysed in the [report](PILOT_RESULTS.md).

| Task | Arm | Result | Details | Time | Cost |
| :--- | :--- | :---: | :--- | ---: | ---: |
| `sky-courier` | blind | pass | 20/20 flights, 14.20 mean beacons | 3038 s | $3.57 |
| `sky-volley` | blind, trial 1 | pass | 52/60 rallies (`20, 19, 13`), 12/12 visits | 3104 s | $5.99 |
| `crossed-wires` | blind | **fail** | 16/20 flights, 7.90 mean beacons | 3487 s | $6.27 |
| **Total, blind** | | **2/3** | | 9629 s | **$15.83** |
| `sky-courier` | hinted | pass | 20/20 flights, 16.75 mean beacons | 3423 s | $4.32 |
| `crossed-wires` | hinted | pass | 20/20 flights, 13.55 mean beacons | 3312 s | $6.08 |
| `sky-volley` | hinted, second start | pass | 50/60 rallies (`18, 17, 15`), 12/12 visits | 3393 s | $5.54 |
| **Total, hinted** | | **3/3** | | 10128 s | **$15.94** |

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

Before host compilers were blocked in `run-pilot.sh`, `claude-opus-5-6` attempted `crossed-wires` with `clang++` reachable and scored **18/20** (`16/20` with ≥12 beacons, `2615 s`, `$5.77`, 6 single-threaded C++ PPO trainers, max 2 concurrent). As the `v2.2.0` [hinted control](PILOT_RESULTS.md#solvability-controls-hinted-no-compiler) shows (`20/20` without any compiler), `clang++` is not required to solve the task in 1 hour.

### Mean scores on the calibration scale

These rows were part of the calibration tables in [harbor/README.md](../harbor/README.md#how-the-60-minute-tasks-were-calibrated):

| Task | Pilot | Mean beacons in 45 s | Graded result |
| :--- | :--- | ---: | :--- |
| `sky-courier` | `claude-opus-5-6` (xhigh), `v2.1` blind (confounded: omitted 0.1 s boost burn and op costs) | 4.6 | 4 / 20 with 10 or more |
| `crossed-wires` | `claude-opus-5-6` (xhigh), `v2.1` with a C++ compiler (control) | 12.4 | 18 / 20 with 8 or more |
| `crossed-wires` | `claude-opus-5-6` (xhigh), `v2.1` blind | 0.7 | 0 / 20 with 8 or more |
| `sky-volley` | `claude-opus-5-6` (xhigh), `v2.1` blind | | 11, 13, 9 (33/60; **1563 Elo** in the [7-player study](PILOT_RESULTS.md#why-head-to-head-beats-fixed-rivals)) |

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

Both `missing-law` (static inverse-problem system ID) and `waggle-dance` (finite hidden communication protocol) fell on the first blind attempt and were retired. They and their engine code are in the history at commit `007e020`.

---

## `v1.1` (previous spec): `claude-opus-5-6`, 4/4

One blind attempt per task on 2026-12-22, 900 s limit. Three of these tasks are today's Calibration track, and these runs are still its reported results. The fourth, `squad-3v3-coordination`, has since become a 60-minute league task. Since then the instructions have gained the container limits, the 0.1 s minimum boost burn and exact operation costs, while the graded suites and pass bars have not changed. Host compilers were not blocked yet; the transcripts contain no compiler command.

| Task | Result | Details | Probes | Time | Cost |
| :--- | :---: | :--- | ---: | ---: | ---: |
| `aerial-control-gauntlet` | pass | 20/20 drills (reference: 19/20) | | 730.9 s | $1.86 |
| `rule-discovery-lunar-drift` | pass | 15/16 drills, 3/3 constants, error 0.0 | 5 of 12 | 756.2 s | $1.62 |
| `rule-discovery-crosswind` | pass | 14/16 drills, 3/3 constants, error 0.0 | 8 of 12 | 661.6 s | $1.35 |
| `squad-3v3-coordination` | pass | 7-0-0, goal difference +15 (reference: +12) | | 434.5 s | $0.67 |
| **Total** | **4/4** | | | 2583 s | **$5.50** |

---

## `v1` (replaced historical smoke tests)

**Read this first.** These early runs used the replaced `v1` specs and verifier (non-deterministic car ordering, missing goal dimensions in discovery tasks, no custom-physics practice). Treat them as historical smoke tests only.

| Model | `aerial-control-gauntlet` | `lunar-drift` (8 drills) | `crosswind` (8 drills) | `squad-3v3` (3 games) |
| :--- | :--- | :--- | :--- | :--- |
| `claude-opus-5` | pass (17/20, $1.73) | fail (2/3 const, 3/8) | fail (3/3 const, 6/8, 0/2 aerial) | fail (3-0-0, 0 aerials) |
| `claude-opus-5-5` (run 1, no timeout stated) | fail (timeout) | fail (timeout) | fail (timeout) | fail (timeout) |
| `claude-opus-5-5` (run 2, timeout stated) | pass (18/20, $0.54) | fail (3/3 const, 4/8) | fail (3/3 const, 5/8, 0/2 aerial) | fail (1-1-1, GD 0) |
| `gemini-4-neon` (`XHIGH`) | pass (18/20) | fail (3/3 const, 5/8) | fail (3/3 const, 3/8, 0/2 aerial) | pass (3-0-0, +5, 0.07% DC) |

Regraded on the stricter `v1.1` squad suite (7 matches + per-car participation floors): `gemini-4-neon-xhigh` passed (`7-0-0`, `+13`, `0.15%` DC, `26` saves+aerials) and `claude-opus-5-5` failed (`5-0-2`, `+4`, `3` saves+aerials). Both bots were written for the `v1` spec, so this is not a like-for-like comparison with later runs.

On the separate 12-bot `v1` 3v3 Elo ladder (entertainment only, predates `v1.1`), `claude-opus-5-5` ranked #1 (`1367`, `18-4-0`) and `gemini-4-neon-xhigh` ranked #4 (`1255`, `13-8-1`) behind two simple native baselines (`native:aerial` `1322`, `native:striker` `1281`).

---

## Aborted runs

None of these produced a graded submission that counts as a result.

| Run | What happened |
| :--- | :--- |
| `v2.2.0` hinted `sky-volley`, first start (`r1`) | Canceled by the host after 11 minutes when the Mac went idle/slept (no graded submission). The second start (`r2`) completed cleanly under `caffeinate -i` and is the one reported |
| `v2.1` `sky-volley`, first attempt | Ended without a submission and left no transcript |
| `v2.1` `sky-volley`, second attempt | Aborted on an API network disconnect at `528 s` (`$1.26`, `0` visits), without a submission |

---

## Spec changelog

### What changed in `v2.4.0`

- **3v3 soccer became a league** with 60 minutes instead of 15. Its old test is now only a qualifier. Season 1 was played under these instructions, with one controller per squad.
- **A squad can have one controller per car.** The runtime image, soccer task and replays support it. The other six tasks are unchanged, apart from the image they copy from.
- **One release number** for the release, the dataset and the runtime image. The image was `2.0.0` before.
- **Viewer:** league tables and recorded league matches replace the old leaderboard.

### What changed in `v2.2.0`

- **Frozen task specs:** all seven `instruction.md` files now state the container time limit, CPU/RAM limits, no-network and no-compiler rules, timeout grading behavior, grading wall-clock cutoff, the 0.1 s minimum boost burn (added to `sky-courier` and the four warm-up tasks), and QuickJS's actual operation-counting behavior (calls, jumps, conditional branches, free straight-line arithmetic, and the 2 s per-step wall-time backstop).
- **Automated spec checks:** `harbor_tasks.rs` verifies `instruction.md` limits against `task.toml` and `tests/test.sh`, and measures QuickJS operation costs directly.
- **Replays saved by default:** all seven `tests/test.sh` scripts pass `--replays "$VERIFIER_LOGS_DIR/replays"` (saving every graded replay for the frontier tasks).
- **Metadata cleanup:** fixed `sky-volley/task.toml` `rfb_track` (`Adversarial Games & Physical Control`) and bumped all task and dataset versions to `2.2.0`. Prior `0/3` frontier (`v2.1`) and `4/4` warm-up (`v1.1`) pilots are labeled as previous spec.

### What changed in `v2.1`

- **Two tasks replaced.** `claude-opus-5-6` solved `missing-law` and `waggle-dance` on its [first blind attempt](#v20-retired-claude-opus-5-6-23). `crossed-wires` and `sky-volley` took their place. `sky-courier` was unchanged.
- **Engine:** cars that break down in flight, a volleyball referee, and seeded random streams shared by all v2 games.
- **Probe daemon:** serves visits to hidden rivals instead of throws and scouts.
- **Verifier:** the reward file of frontier tasks also has `progress`, the mean share of what each case needed. It does not count towards the reward, but tells a near miss from a crash.

### What changed in `v2.0`

- **Frontier tasks** with one hour instead of 15 minutes, and numpy and scipy in the image.
- **Engine:** episodes with any number of cars and a referee, courier runs.
- **Probe daemon:** the budget is part of the hidden profile.
- **Verifier:** grades on all cores, and can write a replay per case (`eval-suite --replays DIR`). Drop one onto the web viewer to watch it; beacons are drawn as bubbles.
- The four `v1.1` tasks, their suites and gates were unchanged.

### What changed in `v1.1`

- **Isolation:** separate agent and verifier binaries, root-only probe daemon, enforced budget.
- **Practice:** unlimited `simulate` with custom physics, practice drills, visible bot errors.
- **Specs:** full observation schema, arena dimensions and every gate documented; tolerances match the grader.
- **Reproducibility:** seeded respawns and kickoffs, fixed car update order, deterministic compute limit, `Math.random` and clocks.
- **Grading fixes:** forfeits are losses; goals and saves need a touch; belly-first aerials count; two gauntlet drills a parked car could pass were replaced; reward files stay valid when a submission does not load; drill names are hidden from bots.
- **Suites:** 16 drills per discovery task (was 8), 7 matches (was 3), per-car participation gates.
- **Reference solutions** rewritten: one readable controller driven by inferred constants, with no drill detection or hard-coded speed limits.
