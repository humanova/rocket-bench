# Kaggle Benchmark Fund proposal: `rocket-bench`

**Head-to-head code-synthesis leagues and continuous adaptive control in a deterministic 120 Hz 3D physics simulator.**

| At a glance | |
| :--- | :--- |
| **Track** | Kaggle Benchmarks, Partnerships Track |
| **Request** | **$51,850** over 16 weeks at 20 hours per week, paid across three milestones ([section 7](#7-plan-and-budget)) |
| **Deliverable** | **2 head-to-head code-synthesis leagues** (`sky-volley` 1v1 seasonal + `sky-volley-2v2` decentralized 2v2 seasonal) + **1 continuous adaptive fault-control track** (`crossed-wires`, 6 regimes), with escalating RL anchors, reproducible Bradley-Terry league runner, live 3D browser replays, technical report, and 12 months of maintenance *(full-pitch `arena-2v2` soccer scoped as an unfunded stretch goal)* |
| **Exists today** | 7 working Harbor 0.30 tasks (`v2.2.0`) passing every `linux/amd64` container, isolation, probe-cap, and `harbor run` check; committed league runner ([`harbor/run-volley-league.py`](run-volley-league.py)), bots, and raw match JSONs ([`docs/league/`](../docs/league/)); and a zero-server 3D WebAssembly viewer |
| **Evidence today** | **12-player cross-model `sky-volley` league** (`2,640` rallies, 3 blind trials × 3 models across 2 vendors + 3 RL anchors): **`F(2, 6) = 27.36`**, **`η² = 0.901`**, Spearman **`ρ = 0.9930`** across disjoint seed sets, **`0 / 220` bot-level 3-cycles**, **`0` faults** (`claude-opus-5-6` cleanly beats both others; `gemini-4-neon` vs. `claude-opus-5-5` unresolved at `n=3`, [section 2](#2-proof-of-concept-evidence)) |
| **Not shown yet** | Unified `linux/amd64` container multi-vendor trials (the pilot ran on macOS with two harnesses), league-aware `instruction.md` prompts, `sky-volley-2v2`, hidden seasonal variants, and external red-team audit — all funded in milestones 1 and 2 |
| **License** | MIT for engine, league runner, viewer, and public tasks. Third-party notices in [THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES) |
| **Contracting party** | Individual: Emir Erbasan (`humanova`), Istanbul, Türkiye. Full street address and signatory documentation provided upon award |
| **Maintainer and contact** | Emir Erbasan (`humanova`), creator and lead maintainer, `emir@erbasan.me` |

---

## 1. Why code-synthesis leagues, why now

We arrived at this design empirically by trying — and failing — across multiple iterations to keep fixed single-agent physics tasks unsolved by `claude-opus-5-6` (`--effort xhigh`):

| Version | Tasks | Blind `claude-opus-5-6` (`xhigh`) | Cost | What it taught us |
| :--- | :--- | :---: | ---: | :--- |
| `v1.1` | 4 warm-up tasks (900 s each) | **4/4** | $5.50 | Scripted opponents and static specs are saturated |
| `v2.0` | `missing-law`, `waggle-dance`, `sky-courier` (3600 s) | **2/3** | $12.29 | Static inverse problems and finite protocols fall on Trial 1; retired both |
| `v2.1` | `sky-courier`, `crossed-wires`, `sky-volley` (3600 s) | **0/3** | $21.05 | Audit exposed 3 spec bugs (omitted 0.1 s boost burn in `sky-courier`, understated QuickJS op costs, external limits) |
| `v2.2.0` (hinted) | Same 3 tasks, frozen spec, no compiler, `NW=2` Node workers | **3/3** (`20/20`, `20/20`, `50/60`) | $15.94 | Proved all 3 solvable in <1 hr without `g++`; all three runs built raw WebAssembly modules in Node.js |
| `v2.2.0` (blind) | Same 3 tasks, frozen spec, no hints, no compiler | **2/3** + `16/20` (`20/20`, `16/20`, `52/60`) | $15.83 | Fixed binary single-agent tasks saturate on Opus 5.6; fixed rivals hide overfitting |

Two empirical lessons shaped this proposal:

1. **Single-agent binary pass/fail physics tasks saturate quickly.** Once `v2.2.0` documented the physics and QuickJS op counter accurately, `claude-opus-5-6` reconstructed mid-air flight and nose contact from traces in ~7 minutes and cleared `sky-courier` `20/20` (12.7 KB pure-JS rollout MPC) and `sky-volley` `52/60` on Trial 1. In the hinted no-compiler controls, all three runs built raw WebAssembly modules inside Node.js to train RL at ~250M+ steps/hr without `g++`, clearing `20/20` on both `sky-courier` and `crossed-wires` and `50/60` on `sky-volley`. A grant built around binary "unsolved" single-agent gates would be fragile against the next model release.
2. **Fixed opponents reward overfitting.** In a 7-player `sky-volley` round-robin (`1,680` rallies, `ρ = 0.9643`, `0 / 35` cycles), our 300M-step RL `reference` crushed the fixed `rival_0/1/2` suite (`78–2`, `78–2`, `71–9`), yet lost **`8–72`**, **`15–65`**, and **`16–64`** against out-of-distribution Opus 5.6 bots. Meanwhile, two Opus 5.6 bots that looked tied against fixed rivals (`50/60` vs. `52/60`) separated cleanly **`51–29`** (`+56 Elo`) head-to-head.

**The solution is evergreen head-to-head code-synthesis leagues paired with continuous adaptive control.** Unlike turn-based game arenas where models pick discrete moves at inference time, each model gets one hour, a deterministic 120 Hz simulator, and strict compute/probe limits to **engineer a self-contained 30 Hz closed-loop control program** (`/app/bot.js`). The resulting programs compete directly against each other and against escalating self-play RL anchors for continuous Bradley-Terry Elo ratings. Difficulty rises automatically with every new frontier model, grading runs on CPUs with zero LLM or human judges, and every match can be replayed in 3D in a browser.

We do not claim that scores predict real-world robotics transfer; we have no evidence for that. What this benchmark measures is **agentic physical-engineering skill**: system identification, surrogate modeling, RL/MPC/control synthesis, online adaptation, and optimization under deterministic bytecode budgets.

---

## 2. Proof-of-concept evidence

### A. 12-player cross-model `sky-volley` league (`v2.2.0`, 2,640 rallies)

We ran **3 independent blind 3600 s trials** on frozen `v2.2.0` `sky-volley` for three models from two vendors (`claude-opus-5-6` `xhigh`, `gemini-4-neon` `XHIGH`, `claude-opus-5-5` `xhigh`), then ran a full 12-player round-robin of all 9 model-written bots plus the 3 self-play RL anchors (`rival_0` 20M, `rival_1` 100M, `rival_2` 500M) across **two completely disjoint balanced seed sets** (`Set A: 1001–1020`, `Set B: 2001–2020`, 40 alternating-serve rallies per pair = **2,640 rallies**, `4m 26s` on CPU, **`0` bot faults**). Every number below can be reproduced in 0.1 s via `python3 harbor/run-volley-league.py --recompute docs/league/twelve_player_results.json` (or re-simulated from scratch using the committed bots in `docs/league/bots/`):

| Model (3 blind `v2.2.0` trials) | Mean Elo | Trial SD | Individual trial Elos | Fixed-rival mean (`/60`) |
| :--- | ---: | ---: | :--- | ---: |
| **`claude-opus-5-6`** (`xhigh`) | **1727.9** | 55.2 | `1778.2, 1736.8, 1668.8` | 49.0 (81.7%, 3/3 pass) |
| **`gemini-4-neon`** (`XHIGH`) | **1406.6** | 70.0 | `1482.6, 1392.7, 1344.7` | 18.3 (30.6%, 0/3 pass) |
| **`claude-opus-5-5`** (`xhigh`) | **1303.6** | 90.4 | `1366.1, 1344.7, 1200.0` | 11.3 (18.9%, 0/3 pass) |

- **RL anchor calibration:** `rival_2` (500M RL) sits at **`1718.5`** Elo (inside `claude-opus-5-6`), `rival_1` (100M RL) at **`1550.2`**, and `rival_0` (20M RL) at **`1416.9`** (inside `gemini-4-neon`).
- **Overall and pairwise separation (`360` balanced rallies per model matchup):** one-way ANOVA **`F(2, 6) = 27.36`**, **`η² = 0.901`**.
  - `claude-opus-5-6` vs. `gemini-4-neon`: **`299 – 61` (`83.1%`)**, `9W / 0T / 0L` pairings (**`Welch t = 6.24`**) — clear separation.
  - `claude-opus-5-6` vs. `claude-opus-5-5`: **`324 – 36` (`90.0%`)**, `9W / 0T / 0L` pairings (**`Welch t = 6.94`**) — clear separation.
  - `gemini-4-neon` vs. `claude-opus-5-5`: **`224 – 136` (`62.2%`)**, `6W / 3T / 0L` pairings (**`Welch t = 1.56`**, `p ≈ 0.19`, two-model `η² = 0.38`) — **unresolved at `n=3`** (the 3 non-wins were exact `20–20` ties, and removing Gemini's best and Opus 5.5's worst bot yields `81–79`).
- **Transitivity and fixed-bot seed stability:** **`0 / 220` bot-level 3-cycles**, and Spearman **`ρ = 0.9930`** between Set A and Set B across the 12 bots (`ρ` measures ranking stability of fixed bots on unseen seeds, not new-trial reproducibility).
- **Important pilot caveats disclosed upfront:**
  1. **Serve failures among weaker bots:** Among `neon-t2`, `neon-t3`, `opus55-t1`, and `opus55-t2`, the server won only **`1 / 240` rallies** (producing `20–20` splits when neither bot could serve reliably).
  2. **Early exits in `claude-opus-5-5`:** Two of three Opus 5.5 trials exited after ~10 minutes (`609 s`, `602 s`) believing they had run out of time (Trial 3 used `0/12` visits). Part of Opus 5.5's lower Elo reflects poor wall-clock tracking rather than physics control alone.
  3. **Prompt objective:** The `v2.2.0` prompt asked only for `12/20` against fixed rivals and did not provide an elapsed-time helper or mention league play; Milestone 1 updates `instruction.md` before formal container runs.

### B. Continuous adaptive fault control (`crossed-wires`, `v2.2.0`)

On `crossed-wires` (unannounced mid-flight crossed wiring, 0–2 step command lag, and 5–15° bent thruster every 9–14 s), blind `claude-opus-5-6` missed the binary 17/20 gate (`16/20`, `7.90` mean beacons, tuned for the stated 8-beacon threshold), whereas hinted Node.js PPO scored `20/20` (`13.55` mean beacons, matching our 1.2B-step RL reference's `13.5`). Scoring continuous mean beacons and survival (and telling models upfront that higher beacon counts raise their score) eliminates brittle pass/fail cliffs.

Full per-trial breakdowns are in [docs/PILOT_RESULTS.md](../docs/PILOT_RESULTS.md); aborted runs and historical `v1`/`v1.1`/`v2.0`/`v2.1` results are in [docs/ARCHIVE.md](../docs/ARCHIVE.md).

---

## 3. Proposed benchmark suite

Rather than over-promising an under-scoped full-pitch 2v2 RL soccer stack inside 16 weeks, the funded scope focuses tightly on **two head-to-head aerial leagues** and **one continuous adaptive fault-control track**, backed by our **five completed public on-ramp tasks**:

### Funded deliverables (16 weeks)

| Track | Format | Public / Hidden splits | What it adds beyond today |
| :--- | :--- | :---: | :--- |
| **1. `sky-volley` Seasonal 1v1 League** | Mid-air 1v1 volleyball over a net, 12 probe visits to hidden RL anchors, head-to-head Bradley-Terry Elo | 1 public / 4 hidden seasonal variants | League-aware `instruction.md` + elapsed-time helper; hidden seasonal physics/court variants (gravity, ball bounce/drag, net height, court size, clock decay) preventing RocketSim memorization; escalated RL anchors up to 2B steps |
| **2. `sky-volley-2v2` Decentralized 2v2 League** | Decentralized 2v2 aerial volleyball: two isolated sandboxes per team, zero shared memory or messaging | 1 public / 4 hidden seasonal variants | Adds decentralized passing, role handoffs, and net coverage on top of adversarial contact control. **M1 gate:** because weaker 1v1 bots struggled to serve, M1 explicitly tests serve feasibility (e.g., gentler initial tosses or serve-assist start geometry) before expanding to hidden splits in M2 |
| **3. `crossed-wires` Continuous Fault Track** | Unannounced mid-flight breakdowns graded continuously on mean beacons + survival across 16-digit seeds | 1 public / 4 hidden fault regimes | Continuous-score `instruction.md` (no binary cliff); 4 hidden fault regimes (wiring/lag/thruster, progressive actuator wear, intermittent sensor noise/dropout, coupled wind/mass shifts) |

### Already finished (free public on-ramp, not part of grant ask)

Five completed Harbor 0.30 tasks (`v2.2.0`) — `aerial-control-gauntlet`, `rule-discovery-lunar-drift`, `rule-discovery-crosswind`, `squad-3v3-coordination`, and graduated `sky-courier` — serve as public onboarding, smaller/open-weights evaluation, and CI regression checks.

### Unfunded stretch goal (future phase, excluded from this budget)

A full-pitch **`arena-2v2` vehicular soccer league** (curved 256-uu wall ramps, 34 boost pads, kickoffs, supersonic demos, escalated 4-car RL anchors) is deferred to a follow-on phase so milestone 2 stays rigorously scoped and resourced.

Every funded track ships with a **generator, RL anchors, ablations, unified `linux/amd64` container harness, and acceptance script**, so hidden seasonal splits can be refreshed cleanly. Hidden variants, fault seeds, and private RL anchors are never committed publicly.

---

## 4. What protects the score

An adversarial review of `v1` exposed isolation and grading flaws; all were fixed and locked behind automated tests, and `v2.2.0` added spec-vs-code and op-cost checks:

| Defect found earlier | Current implementation (`v2.2.0`) | Automated check |
| :--- | :--- | :--- |
| Agent container shipped the verifier binary | Separate `rocket-bench-agent` binary with zero hidden worlds, rivals, graded cases, or scoring | `Dockerfile.base` and `verify-local.sh` fail if any verifier string or `sv_` symbol appears |
| Probe cap was an agent CLI flag | Root-only `rocket-bench-probed` (`0700`) with `0600` counter in `/var/lib/rocket-bench` | Container CI verifies `agent` cannot read secrets/counter and probe `N+1` is refused across restarts |
| Car order depended on heap pointers; clocks used wall time | Deterministic car ordering shim, seeded RNG/clocks, deterministic QuickJS op cap (+ 2 s step backstop and suite cutoff) | Build fails if shim missing; `harbor_tasks.rs` measures QuickJS op costs directly |
| Spec mismatches (`instruction.md` vs. `task.toml` / boost burn / gates) | All gates, tolerances, 0.1 s boost burn, container limits, and QuickJS op rules stated in every `instruction.md` | `harbor_tasks.rs` checks `instruction.md` against `suite.json`, `task.toml`, and `tests/test.sh` |
| Replays required regrading; broken submissions looked like infra errors | All 7 `tests/test.sh` pre-write `0.0`, catch load/runtime faults as `0.0` with `diagnostics.json`, and pass `--replays` | `verify-local.sh` (93 checks) verifies broken submissions score `0.0` and frontier oracles emit all replays |
| Pilot network isolation | [`harbor/run-container-pilot.sh`](run-container-pilot.sh) runs agents on an `--internal` (zero-route) Docker network behind a logging HTTPS CONNECT allowlist proxy ([`pilot-proxy.py`](docker/pilot-proxy.py)) | Proxy self-test + live preflight assert direct internet fails, non-inference HTTPS returns `403`, and `0` compilers exist |

**Verified on `linux/amd64`:** CI runs build all 7 task images on `linux/amd64`, verify isolation and probe budgets, and pass `harbor run` (`oracle = 1.0`, `nop = 0.0`, 7/7); tag `v2.2.0` (`1b18b0a`) passed green in run [`51521961719`](https://github.com/humanova/rocket-bench/actions/runs/51521961719), and CI re-runs on the HEAD commit of this proposal. External red-team testing is budgeted in milestone 2.

---

## 5. Psychometric acceptance criteria and known limitations

Every funded track is evaluated inside **identical `linux/amd64` Docker containers** (`harbor/run-container-pilot.sh`, pinned agent CLIs, zero compilers, `--internal` network + allowlist proxy) across **≥ 3 models from ≥ 2 vendors** (`5` independent blind trials/model on each public split in M1; `3` independent blind trials/model on each hidden seasonal/fault split in M2, with every transcript, bot, and replay published for public splits):

| Criterion | Acceptance bar |
| :--- | :--- |
| **Transitivity (leagues)** | `< 2%` bot-level 3-cycles across all bot triples (and `0` model-level 3-cycles once `≥ 4` models are rated) |
| **Fixed-bot seed stability** | Spearman **`ρ ≥ 0.90`** across two disjoint balanced held-out seed sets (`≥ 40` rallies/pair combined) |
| **Model-level separation** | Bootstrap 95% confidence intervals and pairwise Welch `t` / permutation tests confirm clear separation (`p < 0.05`) between at least two distinct capability tiers, reported alongside one-way ANOVA `η²` and full within-model trial SD |
| **Solvability & unbounded headroom** | Unprivileged container-only control / human baseline clearly exceeds naive scripts; RL anchors span the observed rating ladder while head-to-head play provides unbounded headroom above every fixed anchor |
| **Audit & integrity** | `0` verifier/secret leaks, `0` unallowlisted network attempts **after preflight** in `proxy.jsonl` (excluding the intentional preflight `example.com` block verification), `oracle = 1.0` / `nop = 0.0` in `linux/amd64` CI |

**Known limitations today (disclosed upfront):**

- **Harness confound in the `v2.2.0` pilot.** Claude models ran in `harbor/run-pilot.sh` (`sandbox-exec`), whereas `gemini-4-neon` ran in isolated zero-history Antigravity subagents because the legacy `gemini` CLI (`0.72.0`) rejected personal accounts. Consequently, the `321`-Elo gap between Opus 5.6 and Gemini 4 Neon cannot be attributed to model capability alone until rerun inside unified containers in milestone 1. All 3 Gemini transcripts, `run.json`, `results.jsonl`, and verifier logs are archived in `pilot-runs/` (`0` web calls, `0` outside reads, `0` compilers audited).
- **Container pilot harness is built and unit-tested, not yet executed end-to-end on a cloud x86_64 Docker host.** Running the first unified `linux/amd64` multi-vendor container trials is the opening deliverable of milestone 1.
- **Standard RocketSim physics are in model pretraining.** Opus 5.6 reconstructed mid-air RocketSim flight in ~2 minutes. Hidden seasonal physics variants in Tracks 1–2 and hidden fault dynamics in Track 3 directly mitigate constant memorization.
- **Track 2 (`sky-volley-2v2`) and Track 3 hidden fault regimes are not built yet.** Today's multi-model evidence covers `sky-volley` 1v1 (`2,640` rallies); `crossed-wires` has single-model (`claude-opus-5-6`) blind and hinted runs only.
- **No external red team yet.** Budgeted in milestone 2 (`36 h`).
- **Task author disclosure.** `claude-opus-5-6` assisted in designing, auditing, and editing parts of this benchmark and proposal. Its opinions are never treated as evidence — only measured multi-vendor container data count.
- **Reproducibility is per build.** Exact bit-for-bit replay holds on one build/architecture; minor cross-architecture floating-point drift is absorbed by balanced multi-rally suites and verified on both `arm64` macOS and `linux/amd64`.

---

## 6. Origin of the physics and trademarks

The simulator is [RocketSim](https://github.com/ZealanL/RocketSim) (MIT), a community project that **reverse-engineers the car-and-ball physics of the video game Rocket League**. We use it unmodified through `rocketsim_rs` (MIT) with Bullet3 (zlib). We ship no game code, no game assets, and no collision meshes extracted from the game: the arena is procedurally generated from published dimensions, and all 3D models and sounds are our own.

We are not affiliated with, endorsed by, or sponsored by Psyonix LLC or Epic Games, Inc. "Rocket League" appears here solely to document the origin of the physics model. Two items are scoped for legal review in milestone 1: use of a reverse-engineered physics model in a funded public benchmark, and the word "rocket" in the name. We are open to renaming the benchmark if advised.

---

## 7. Plan and budget

One lead maintainer at 20 hours per week for 16 weeks (**320 lead hours**), supported by an external security red team, unprivileged human baselines, legal review, explicit multi-vendor container runs (blind + controls), and cloud `linux/amd64` + RL training compute:

| Milestone | Weeks | Lead hours | Paid when | Amount |
| :--- | :--- | ---: | :--- | ---: |
| **1. Public Leagues, Unified Container Pilot & 2v2 Serve Gate** | 1–5 | 100 | League-aware `instruction.md` frozen; public splits of Tracks 1–3 pass §5 inside unified `linux/amd64` containers (`3` public tasks × `3` models × `5` trials + `15` controls); `sky-volley-2v2` serve feasibility verified; legal review complete; GHCR runtime image pinned by digest | **$16,320** |
| **2. Hidden Seasonal Splits, Fault Regimes & Red Team** | 6–13 | 160 | All 12 hidden splits (4 `sky-volley` seasonal, 4 `sky-volley-2v2` seasonal, 4 `crossed-wires` fault regimes) + escalated RL anchors pass §5 (`12` tasks × `3` models × `3` trials + `22` controls); external red-team findings resolved | **$24,870** |
| **3. Launch, Live 3D Leaderboard & 12-Month Maintenance** | 14–16 | 60 | Public leaderboard & interactive 3D replay viewer live, technical report and dataset card published, Kaggle hidden-split handoff complete; includes 12 months of seasonal refresh & maintenance | **$10,660** |
| **Total** | **16** | **320** | | **$51,850** |

If milestone 1 shows that `sky-volley-2v2` or any track fails §5 (e.g., excessive serve failure or unstable rankings), we report it transparently and reallocate milestone 2 hours before milestone 2 begins.

### Budget breakdown

| Item | Basis | M1 | M2 | M3 | Total |
| :--- | :--- | ---: | ---: | ---: | ---: |
| Lead engineering | 320 h × $110 | $11,000 | $17,600 | $6,600 | $35,200 |
| External security red team | 36 h × $110 | | $3,960 | | $3,960 |
| Human expert baselines (container tools only) | 30 h × $100 | $1,500 | $1,500 | | $3,000 |
| Legal review ([section 6](#6-origin-of-the-physics-and-trademarks)) | fixed scope, estimate | $3,000 | | | $3,000 |
| Model evaluation runs (blind + controls) | 190 runs × $7.00 (M1: 45 blind + 15 control; M2: 108 blind + 22 control) | $420 | $910 | | $1,330 |
| Cloud `linux/amd64` container & RL-anchor compute | Spot x86_64 Docker hosts + GPU RL anchor training | $400 | $900 | $100 | $1,400 |
| Post-launch maintenance (12 months) | 36 h × $110 (3 h/mo: seasonal refresh, model onboarding, CI) | | | $3,960 | $3,960 |
| **Total** | | **$16,320** | **$24,870** | **$10,660** | **$51,850** |

- **Model runs** are priced at `$7.00` per 1-hour run (matching our observed `v2.1`/`v2.2.0` Opus 5.6 averages of `$5.76–$7.02`, with individual runs spanning `$3.57–$9.52`) and explicitly include control runs. If Kaggle supplies inference credits, this line drops out.
- **Beyond funding**, we would need an engineering contact at Kaggle for hosting the hidden seasonal splits and running periodic leaderboard evaluations.

### Lead hours breakdown

| Workstream | M1 | M2 | M3 | Total |
| :--- | ---: | ---: | ---: | ---: |
| Container harness, league Elo runner & Kaggle integration | 35 | 15 | 10 | 60 |
| Tracks 1 & 2 (`sky-volley` 1v1 & 2v2): seasonal generators, 2v2 referee & RL anchors | 35 | 65 | | 100 |
| Track 3 (`crossed-wires`): continuous fault regimes & generators | 15 | 35 | | 50 |
| Calibration, multi-vendor container trials & §5 acceptance testing | 10 | 40 | | 50 |
| Launch: live leaderboard, 3D viewer, technical report & dataset card | | | 40 | 40 |
| Contingency | 5 | 5 | 10 | 20 |
| **Total** | **100** | **160** | **60** | **320** |

**Track record:** `soldat-bench` / `soldat.live` (visual game-agent benchmark and live arena) and this repository: a deterministic Rust/Bullet3 simulator host, QuickJS + Wasmtime bot sandboxes, root-only probe daemon, container allowlist proxy, reproducible Bradley-Terry league runner, 3D WebAssembly browser viewer, seven CI-verified Harbor 0.30 tasks, and a 12-player cross-model league pilot.
