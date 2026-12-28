# Evaluation report

How three LLMs scored on the seven tasks of rocket-bench, what each run cost, and how far the numbers can be trusted. All runs are from December 2026.

<div align="center">

<img src="media/leagues.svg" alt="Elo of every model and fixed opponent in 3v3 soccer Season 1 and in the Sky Volley League" width="880" />

</div>

**In short**

- In the Sky Volley League, `claude-opus-5-6` (1728 Elo) clearly beats `gemini-4-neon` (1407) and `claude-opus-5-5` (1304). The order of the last two is not statistically resolved, and the vendors ran in different harnesses.
- In [Season 1 of 3v3 soccer](#3v3-soccer-season-1), `claude-opus-5-6` took 717 of 720 points from the other two models. `claude-opus-5-5` and `gemini-4-neon` cannot be told apart.
- One blind attempt at each of the seven tasks costs `claude-opus-5-6` $22.11 at API prices. It passes every task except Crossed wires, where it completed 16 of 20 flights and needed 17.
- Fixed opponents hide overfitting. Our own reinforcement-learning (RL) reference beats the rivals it was trained against and loses to bots it has never seen.

[Benchmark matrix](#full-7-task-benchmark-matrix) · [Volleyball league](#sky-volley-league-12-player-cross-model-evaluation) · [Soccer league](#3v3-soccer-season-1) · [Overfitting study](#why-head-to-head-beats-fixed-rivals) · [Solvability controls](#solvability-controls-hinted-no-compiler) · [Methodology and caveats](#methodology-isolation-and-caveats) · [Archive](#archive)

## Full 7-task benchmark matrix

<div align="center">

<img src="media/benchmark-overview.svg" alt="Sky Volley League Elo ladder and full 7-task Harbor suite score vs API solve cost" width="880" />

</div>

Performance, time and API-equivalent cost of `claude-opus-5-6` (`xhigh`). "Blind" means that the model got the task instructions and nothing else.

| Track | Task | Limit | Pass bar | Reference solution | `claude-opus-5-6`, blind | Passed | Time | Cost |
| :--- | :--- | ---: | :--- | :--- | :--- | :---: | ---: | ---: |
| **League** | [Sky volley](../harbor/tasks/sky-volley/README.md) | 3600 s | 12/20 rallies against each of 3 rivals | 19, 18 and 18 of 20 | **1728 Elo**; 49.0/60 rallies (81.7%), mean of 3 trials | 3 of 3 | 3191 s (53 min) | $6.77 |
| **Adaptive Control** | [Crossed wires](../harbor/tasks/crossed-wires/README.md) | 3600 s | 17/20 flights with ≥8 beacons | 19/20, 13.5 beacons | **16/20**, 7.9 beacons | **no** | 3487 s (58 min) | $6.27 |
| | [Sky courier](../harbor/tasks/sky-courier/README.md) | 3600 s | 18/20 flights with ≥10 beacons | 20/20, 15.8 beacons | **20/20**, 14.2 beacons | yes | 3038 s (51 min) | $3.57 |
| **Calibration** | [Aerial control gauntlet](../harbor/tasks/aerial-control-gauntlet/README.md) | 900 s | 17/20 drills, 4/5 in three categories | 19/20 | **20/20** | yes | 731 s (12 min) | $1.86 |
| | [Lunar drift](../harbor/tasks/rule-discovery-lunar-drift/README.md) | 900 s | 3 constants, 12/16 drills | 16/16, 5 of 12 probes | **15/16**, 3/3 constants, 5 of 12 probes | yes | 756 s (13 min) | $1.62 |
| | [Crosswind](../harbor/tasks/rule-discovery-crosswind/README.md) | 900 s | 3 constants, 12/16 drills | 16/16, 5 of 12 probes | **14/16**, 3/3 constants, 8 of 12 probes | yes | 662 s (11 min) | $1.35 |
| | [3v3 squad](../harbor/tasks/squad-3v3-coordination/README.md) | 900 s | 5/7 wins, goal difference +5, teamwork gates | 7-0-0, +12 | **7-0-0, +15** | yes | 435 s (7 min) | $0.67 |
| **Full suite** | | | | | | **6 of 7** | **3 h 25 min** | **$22.11** |

Sky volley is the mean of three trials; every other row is a single trial, so read those as existence proofs and not as pass rates. The four Calibration runs used an [earlier wording of the instructions](#methodology-isolation-and-caveats) with the same graded cases and pass bars. The 3v3 squad task has since become a 60-minute league entry whose old pass bar is only a qualifier; its row shows the earlier 15-minute version. The new one is covered under [Season 1](#3v3-soccer-season-1).

**How the blind bots work.** On the 60-minute tasks the model matched free flight in about 2 minutes and nose contact in about 7, and passed 23 of 24 `sky-courier` practice flights after 17 minutes, using 15 to 25% of the operation budget.

| Task | Approach | `bot.js` | Spread over the graded cases |
| :--- | :--- | ---: | :--- |
| `sky-courier` | Rollout planner looking 4.7 s ahead with 8 to 40 branches, no RL | 12.7 KB | beacons: min 13, median 14, mean 14.20, max 17 |
| `sky-volley` (trial 1) | Shot planner with 4 tiny neural value nets | 51.8 KB | 20, 19 and 13 of 20 against rivals 0, 1 and 2 |
| `crossed-wires` | Fault identification within 3 to 5 steps, then a rollout planner with 50 branches | 30.5 KB | beacons: min 1, median 9, mean 7.90, max 10; progress 89.4% |

**What this means for the benchmark.** Pass/fail tasks for a single agent saturate quickly: this model passes all but one. The headroom is in the league, which gets harder with every new entrant, and in the mean beacon count of `crossed-wires`, where the reference reaches 13.5 and the blind bot 7.9.

## Sky Volley League: 12-player cross-model evaluation

Three models from two vendors made three independent blind trials of 3600 s each. All nine bots and the three self-play RL anchors (the task's rivals after 20, 100 and 500 million training steps) then played a full round-robin on two disjoint seed sets with alternating serves:

- **Set A:** seeds 1001–1020, 20 rallies for each of 66 pairs, 1,320 rallies
- **Set B:** seeds 2001–2020, 20 rallies for each of 66 pairs, 1,320 rallies
- **Combined:** 40 rallies per pair, **2,640 rallies**, 4 min 26 s on CPU, **0 bot faults**

### Models

| Model (3 blind trials) | Mean Elo | Trial SD | Mean time | Mean API-equivalent cost | Graded rallies vs. the 3 rivals |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **`claude-opus-5-6`** (`xhigh`) | **1727.9** | 55.2 | 3191 s | $6.77 | 49.0 / 60 (81.7%) |
| **`gemini-4-neon`** (`XHIGH`) | **1406.6** | 70.0 | 3600 s | ~$14.44 (est.) | 18.3 / 60 (30.6%) |
| **`claude-opus-5-5`** (`xhigh`) | **1303.6** | 90.4 | 1075 s | $4.69 | 11.3 / 60 (18.9%) |

### All 12 players

Bradley-Terry Elo, centred on 1500:

| # | Bot | Model | Elo | Win% | Set A Elo (#) | Set B Elo (#) | Graded rallies vs. rivals 0, 1, 2 | Visits | Bot size |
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

### Head to head

Nine pairings of 40 rallies, 360 rallies per row:

| Matchup | Rallies | Pairings won / tied / lost | Welch t | Verdict |
| :--- | ---: | :---: | ---: | :--- |
| `claude-opus-5-6` vs. `gemini-4-neon` | **299 – 61** (83.1%) | 9 / 0 / 0 | 6.24 | clear separation |
| `claude-opus-5-6` vs. `claude-opus-5-5` | **324 – 36** (90.0%) | 9 / 0 / 0 | 6.94 | clear separation |
| `gemini-4-neon` vs. `claude-opus-5-5` | **224 – 136** (62.2%) | 6 / 3 / 0 | 1.56 | **not resolved at n = 3** (p ≈ 0.19, two-model η² = 0.38) |

The three ties in the last row were exact 20–20 splits. Without Gemini's best bot and Opus 5.5's worst, the score is 81–79.

### Statistics

- **Separation between models:** one-way ANOVA **F(2, 6) = 27.36**, **η² = 0.901**.
- **Stability across seeds:** Spearman **ρ = 0.9930** between Set A and Set B. Only ranks 10 and 11, tied at 1344.7 Elo, swapped. This measures how stable the ratings of fixed bots are on new seeds, not whether a new trial of the same model would land in the same place.
- **Transitivity:** **0 of 220** trios of bots form a cycle.

### Reproduce it

The [raw results, manifests and all 11 model-written bots](league) are in the repository.

```bash
# Recompute Elo, ANOVA, Welch t, Spearman rho and cycles from the saved results
python3 harbor/run-league.py --recompute docs/league/twelve_player_results.json

# Replay all 2,640 rallies from scratch (about 4 to 6 minutes, after cargo build --release)
python3 harbor/run-league.py --manifest docs/league/twelve_player_manifest.json --out /tmp/league12.json
```

## 3v3 soccer, Season 1

One program drives three cars that cannot talk to each other. The same three models made three blind trials of 3600 s each on 26 to 28 December 2026, this time with instructions that say only the league counts. The nine squads and two scripted anchors then played a full round-robin: 40 matches per pair on 20 seeds (6001–6020, fixed before any two squads had met), colours swapped on each seed. **2,200 matches, 0 bot faults.**

| Model (3 blind trials) | Mean Elo | The three trials | Mean time | Mean API-equivalent cost |
| :--- | ---: | :---: | ---: | ---: |
| **`claude-opus-5-6`** (`xhigh`) | **2232** | 2368, 2242, 2085 | 3316 s | $4.93 |
| **`claude-opus-5-5`** (`xhigh`) | **1297** | 1358, 1303, 1230 | 2660 s | $4.33 |
| **`gemini-4-neon`** (`XHIGH`) | **1257** | 1294, 1273, 1204 | 3549 s | ~$9.62 (est.) |

All nine trials together cost $56.66 at API prices.

### All 11 squads

Bradley-Terry Elo, centred on 1500, with 95% bootstrap intervals over seeds. The last two columns show the qualifier, which decides Harbor's pass or fail and does not count for the league.

| # | Squad | Model | Elo | 95% interval | Points | Qualifier wins | Goal difference |
| ---: | :--- | :--- | ---: | :---: | ---: | ---: | ---: |
| 1 | `opus56-t1` | `claude-opus-5-6` | **2368** | 2277 to 2470 | 95.0% | 7 of 7 | +232 |
| 2 | `opus56-t2` | `claude-opus-5-6` | **2242** | 2140 to 2411 | 90.1% | 7 of 7 | +63 |
| 3 | `opus56-t3` | `claude-opus-5-6` | **2085** | 1987 to 2229 | 83.9% | 7 of 7 | +63 |
| 4 | `opus55-t1` | `claude-opus-5-5` | **1358** | 1306 to 1395 | 48.8% | 7 of 7 | +27 |
| 5 | `opus55-t2` | `claude-opus-5-5` | **1303** | 1242 to 1348 | 43.1% | 5 of 7 | +8 |
| 6 | `neon-t2` | `gemini-4-neon` | **1294** | 1231 to 1344 | 42.2% | 7 of 7 | +11 |
| 7 | `neon-t1` | `gemini-4-neon` | **1273** | 1214 to 1320 | 40.0% | 5 of 7 | +6 |
| 8 | `opus55-t3` | `claude-opus-5-5` | **1230** | 1183 to 1265 | 35.4% | 7 of 7 | +10 |
| 9 | `neon-t3` | `gemini-4-neon` | **1204** | 1138 to 1261 | 32.6% | 5 of 7 | +4, **fail** (needs +5) |
| 10 | `native:aerial` | scripted anchor | **1100** | 1036 to 1142 | 22.0% | — | — |
| 11 | `native:striker` | scripted anchor | **1043** | 987 to 1079 | 16.9% | — | — |

### Model against model

Nine pairings of 40 matches, 360 per row. A draw gives half a point to each side.

| Matchup | Points | Goals per match | Pairings won / tied / lost | Verdict |
| :--- | ---: | :---: | :---: | :--- |
| `claude-opus-5-6` vs. `claude-opus-5-5` | **359 – 1** | 4.94 – 0.12 | 9 / 0 / 0 | clear separation |
| `claude-opus-5-6` vs. `gemini-4-neon` | **358 – 2** | 4.53 – 0.16 | 9 / 0 / 0 | clear separation |
| `claude-opus-5-5` vs. `gemini-4-neon` | **177 – 183** | 1.13 – 1.21 | 5 / 0 / 4 | **not resolved** (Welch t = 0.86, p ≈ 0.44) |

- **Second place is open.** `claude-opus-5-5` has the higher mean Elo only because it beat the scripted anchors more clearly. In direct matches `gemini-4-neon` was three points ahead, and the trials of the two models overlap.
- **The size of the gap is not precise.** The top squads lost almost no matches to the others, so an Elo difference of more than 900 points is an extrapolation. "717 of 720 points" is the firmer statement.
- **Tuned kickoffs help, but do not explain the result.** In one seed of replays, `opus56-t2` scored 64% of its goals against the other models within 8 seconds of a kickoff and `opus56-t1` 26%. `opus56-t3` scored 3% that way and still took 237 of 240 points from them.
- **Stability.** Spearman ρ = 0.964 between the two halves of the seeds. 7 of 165 trios form a cycle. Blue won 1,082 of 2,179 decided matches.

### Conditions and caveats

- **Different harnesses, again.** The Claude models ran in the macOS sandbox of [`harbor/run-pilot.sh`](../harbor/run-pilot.sh), `gemini-4-neon` in Antigravity subagents without a sandbox, held to the same rules by instruction and audit. The season therefore compares models together with their harness. None of the trials ran in the Linux container that the [league rules](DESIGN.md#league-rules) ask for.
- **Audit.** All nine transcripts were checked: right model, 0 network calls, 0 compiler invocations, 0 reads outside the working directory.
- **One controller per squad.** The instructions asked for a single `bot.js` that drives all three cars. Since version 2.4.0 of the task a squad may have a different controller in each car.
- **Unused time.** All three `claude-opus-5-5` trials stopped by their own choice with 11 to 21 minutes left.
- **Design role of a contestant.** `claude-opus-5-6`, which won, also helped to design the league, write the task instructions, run the season and write this report. Its trials started without any of that history.
- **Cost of `gemini-4-neon`** is estimated from transcript tokens, as for [volleyball](#methodology-isolation-and-caveats): $10.48, $9.09 and $9.29.

The [squads, manifest and every match](league/soccer_season1) are in the repository:

```bash
python3 harbor/run-league.py --recompute docs/league/soccer_season1/results.json
# Play all 2,200 matches again (about 30 minutes on 10 cores, after cargo build --release)
python3 harbor/run-league.py --manifest docs/league/soccer_season1/manifest.json --out /tmp/season1.json
```

## Why head-to-head beats fixed rivals

Before the cross-model league, seven existing `sky-volley` players met in a round-robin of **1,680 rallies**: 80 per pair, on seeds 1001–1040 (Set A) and 2001–2040 (Set B), with 0 faults.

| # | Player | Elo | Win% | Set A (#) | Set B (#) | vs. the RL reference (80 rallies) |
| ---: | :--- | ---: | ---: | ---: | ---: | :---: |
| 1 | `claude-opus-5-6`, hinted | **1763.9** | 81.2% | 1793.3 (#1) | 1740.4 (#1) | **72–8** |
| 2 | `claude-opus-5-6`, blind (`opus56-t1`) | **1707.9** | 75.2% | 1751.5 (#2) | 1671.9 (#2) | **65–15** |
| 3 | `claude-opus-5-6`, blind, earlier draft of the task | **1562.5** | 57.3% | 1583.9 (#3) | 1544.7 (#4) | **64–16** |
| 4 | RL reference (300M steps against the three rivals) | **1548.0** | 55.4% | 1546.2 (#4) | 1550.8 (#3) | — |
| 5 | RL anchor, 500M (`rival_2`) | **1465.7** | 44.8% | 1456.2 (#5) | 1474.3 (#5) | 9–71 |
| 6 | RL anchor, 100M (`rival_1`) | **1280.7** | 23.1% | 1228.9 (#6) | 1322.6 (#6) | 2–78 |
| 7 | RL anchor, 20M (`rival_0`) | **1171.2** | 12.9% | 1140.1 (#7) | 1195.2 (#7) | 2–78 |

1. **A fixed suite rewards overfitting.** The RL reference beat the three rivals it was trained against 78–2, 78–2 and 71–9, then lost **8–72**, **15–65** and **16–64** to three Opus 5.6 bots it had never met.
2. **A fixed suite hides differences.** The hinted and blind Opus 5.6 bots looked nearly tied against the rivals (50/60 and 52/60). Head to head, the hinted bot won **51–29** (+56 Elo) and finished first on both seed sets.

There were no cycles in either seed set or the combined results, Spearman ρ between the sets was 0.9643, and the server won 57.3% of rallies. Elo is centred on 1500 within each player pool, so these ratings cannot be compared with those of the 12-player league.

Recompute with `python3 harbor/run-league.py --recompute docs/league/seven_player_results.json`.

## Solvability controls (hinted, no compiler)

Can the 60-minute tasks be solved with the tools an agent really has? `claude-opus-5-6` (`xhigh`) got one hinted run per task: the same instructions plus a short recipe (fit a surrogate simulator, train a small network), two Node.js worker threads, no C, C++ or Rust compiler, and 3600 s.

| Task | Pass bar | Result | Details | Time | Cost |
| :--- | :--- | :---: | :--- | ---: | ---: |
| `sky-courier` | 18/20 (≥10 beacons) | **pass** | **20/20**; min 15, median 17, mean 16.75, max 21 (reference: 15.8) | 3423 s | $4.32 |
| `crossed-wires` | 17/20 (≥8 beacons) | **pass** | **20/20**; min 12, median 14, mean 13.55, max 15 (reference: 19/20) | 3312 s | $6.08 |
| `sky-volley` | 12/20 against each rival | **pass** | **50/60**; 18, 17 and 15 against rivals 0, 1 and 2, with 12 of 12 visits | 3393 s | $5.54 |

All three tasks can be solved in under an hour without `g++`. Each run built WebAssembly modules from raw bytes inside Node.js and reached roughly 250 million or more simulation steps per hour, so withholding a compiler does not prevent fast local RL training. The `sky-volley` run is a second start: the host went to sleep 11 minutes into the first one ([aborted runs](ARCHIVE.md#aborted-runs)).

## Methodology, isolation and caveats

This section covers the volleyball league and the solo tasks. The conditions of the soccer season are listed [with its results](#conditions-and-caveats).

**Frozen suite.** The league, Adaptive Control and hinted runs all used the suite as frozen at tag `v2.2.0` (commit `4bb78ef`). The four Calibration runs (2026-12-22) came before the freeze. Their instructions did not yet state the container limits, the 0.1 s minimum boost burn or exact operation costs, and host compilers were not yet blocked, though the transcripts contain no compiler command. Their graded cases and pass bars have not changed since.

**Where the runs executed.** On a 10-core macOS host, not inside the `linux/amd64` task containers. CI separately verified all seven containers (oracle 1.0, nop 0.0, isolation and probe limits; run `51521961719`).

**Costs** are API-equivalent USD as reported by the CLI for Claude, and estimated from archived transcript token counts for `gemini-4-neon` (`730k–787k` uncached input, `35.6M–40.6M` cached input, and `421k–450k` output tokens across the three volleyball trials at published `$3.00 / $0.15 / $15.00` per 1M rates: `$13.85`, `$14.95`, `$14.53`, mean `~$14.44`). The suite total adds the Sky volley mean to one run of each other task.

**Audit.** The transcripts of all nine league trials and of the blind `sky-courier` and `crossed-wires` runs were checked: 0 outside reads, 0 web or network calls by the agent, 0 compiler invocations, 0 leaks of hidden rival code and 0 runtime bot faults. The three hinted runs also used no compiler or network and had 0 bot faults. Raw transcripts stay out of the repository until [`scripts/scrub-pilot-runs.py`](../scripts/scrub-pilot-runs.py) has cleaned them for release.

### Caveats

- **Different harnesses.** Both Claude models ran in [`harbor/run-pilot.sh`](../harbor/run-pilot.sh), a macOS sandbox that hides the repository and old sessions, blocks host compilers and caps BLAS at two threads. The `gemini` CLI (0.72.0) rejected personal Google accounts, so `gemini-4-neon` ran in isolated Antigravity subagents with no history, given the same instructions, agent binary, 12-visit probe daemon and hard 3600 s cutoff. The 321-point gap between Opus 5.6 and Gemini 4 Neon therefore cannot be attributed to the models alone. Formal runs will use identical Linux containers ([`run-container-pilot.sh`](../harbor/run-container-pilot.sh)).
- **Second place among the models is unresolved.** With three trials each, Gemini 4 Neon and Opus 5.5 are not statistically separable (p ≈ 0.19).
- **Early exits.** Opus 5.5 trials 1 (609 s) and 3 (602 s) stopped after about 10 minutes, believing that time had run out. Trial 3 used none of its 12 rival visits and noted that its own bot could not serve. Part of the lower score reflects time tracking, not control skill.
- **Weak servers.** In rallies among `neon-t2`, `neon-t3`, `opus55-t1` and `opus55-t2`, the server won only **1 of 240**, which produces exact 20–20 ties. Alternating serves keep pairings fair. Across all 2,640 rallies the server won 35.7% (942).
- **Prompt objective.** The `sky-volley` instructions asked for 12 of 20 rallies against each rival and did not mention a league. The `crossed-wires` instructions asked for at least 8 beacons, not for as many as possible, and the blind bot was tuned to that bar. Formal trials will state the league and continuous objectives and offer an elapsed-time check.
- **Design role of a contestant.** `claude-opus-5-6`, which tops the league, also helped design, audit and edit this benchmark.

## Archive

Retired tasks, earlier spec iterations and aborted runs are in [ARCHIVE.md](ARCHIVE.md), with every number, date and cost.
They include the failed blind attempts (0 of 3) on an earlier draft of the three 60-minute tasks.
