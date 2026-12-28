//! Declarative suite scoring behind `rocket-bench eval-suite`.

use crate::frontier::{FrontierSpec, MakeBot};
use crate::gauntlet::gauntlet_drills;
use crate::profiles::resolve_profile;
use anyhow::{Context as _, Result};
use rocket_bench_protocol::{
    BotController, BotErrorLog, CarActivity, EventKind, GauntletCaseResult, ReplayFile, Team,
};
use rocket_bench_sim::{
    BotSlot, DrillSpec, MatchConfig, MutatorSpec, PhysicsConstants, run_drill, run_match, team_name,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

/// Goals charged against a team that forfeits (a walkover is scored 0-3 unless it was worse).
const FORFEIT_GOALS_AGAINST: u32 = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PhysicsParamCheck {
    pub field: String,
    /// Largest accepted absolute error. The same number is stated in `instruction.md`.
    pub abs_tol: f32,
}

/// Floors that every car must clear, averaged over the match series, so that parking teammates
/// cannot pass for coordination.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CarFloors {
    /// Ball touches per match.
    pub min_touches: f32,
    /// Ground-plane speed over live play (uu/s).
    pub min_avg_speed: f32,
    /// Distinct 1024 x 1024 uu pitch cells visited per match (of 80).
    pub min_cells_visited: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MatchSeriesSpec {
    pub opponent: String,
    pub team_size: usize,
    pub duration_secs: f32,
    pub seeds: Vec<u64>,
    pub min_wins: usize,
    pub min_goal_diff: i32,
    #[serde(default)]
    pub max_double_commit_pct: Option<f32>,
    #[serde(default)]
    pub min_avg_boost: Option<f32>,
    #[serde(default)]
    pub min_total_aerial_or_saves: Option<u32>,
    #[serde(default)]
    pub car_floors: Option<CarFloors>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScenarioSuiteSpec {
    pub suite_id: String,
    #[serde(default)]
    pub profile: Option<String>,
    /// Explicit physics, overlaid on `profile`.
    #[serde(default)]
    pub mutators: Option<MutatorSpec>,
    #[serde(default)]
    pub use_standard_gauntlet: bool,
    #[serde(default)]
    pub drills: Vec<DrillSpec>,
    #[serde(default)]
    pub min_drill_pass_rate: Option<f32>,
    #[serde(default)]
    pub min_category_rates: BTreeMap<String, f32>,
    #[serde(default)]
    pub physics_checks: Vec<PhysicsParamCheck>,
    #[serde(default)]
    pub match_series: Option<MatchSeriesSpec>,
    /// v2 tasks. Its cases count as drills; it cannot be combined with the sections above.
    #[serde(default)]
    pub frontier: Option<FrontierSpec>,
}

impl ScenarioSuiteSpec {
    pub fn world(&self) -> Result<MutatorSpec> {
        let mut world = resolve_profile(self.profile.as_deref().unwrap_or("standard"))?;
        if let Some(m) = &self.mutators {
            world.merge(m);
        }
        Ok(world)
    }

    /// Every drill this suite grades, in order.
    pub fn all_drills(&self) -> Vec<DrillSpec> {
        let mut drills = if self.use_standard_gauntlet { gauntlet_drills() } else { Vec::new() };
        drills.extend(self.drills.iter().cloned());
        drills
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PhysicsCheckResult {
    pub field: String,
    pub expected: f32,
    pub reported: Option<f32>,
    pub abs_error: Option<f32>,
    pub abs_tol: f32,
    pub passed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GameResult {
    Win,
    Draw,
    Loss,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GameReport {
    pub seed: u64,
    pub result: GameResult,
    /// Goals as scored on the pitch (a forfeit overrides these for grading).
    pub goals_for: u32,
    pub goals_against: u32,
    pub forfeited: bool,
    pub double_commit_pct: f32,
    pub avg_boost: f32,
    pub saves: u32,
    pub aerial_touches: u32,
    pub bot_faults: u32,
    pub cars: Vec<CarActivity>,
}

/// Per-car activity averaged over the series.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CarAverage {
    pub car_id: u32,
    pub touches: f32,
    pub avg_speed: f32,
    pub cells_visited: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchSeriesReport {
    pub opponent: String,
    pub games_played: usize,
    pub wins: usize,
    pub draws: usize,
    pub losses: usize,
    pub forfeits: usize,
    /// After applying walkover scores to forfeited games.
    pub goal_diff: i32,
    pub avg_double_commit_pct: f32,
    pub avg_boost: f32,
    pub total_saves: u32,
    pub total_aerial_touches: u32,
    pub car_averages: Vec<CarAverage>,
    pub games: Vec<GameReport>,
    pub passed: bool,
    pub failure_reasons: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SuiteEvalReport {
    pub suite_id: String,
    pub bot_id: String,
    pub passed: bool,
    /// Binary gate: `1.0` if every suite criterion passes, else `0.0`.
    pub reward: f32,
    /// Smooth diagnostic score (`0.0..=1.0`). Never use it as the pass criterion.
    pub partial_score: f32,
    /// v2 suites: mean progress of the cases, e.g. beacons visited out of those required. Diagnostic only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress: Option<f32>,
    /// Set when the submission could not be loaded at all (syntax error, missing export, ...).
    pub load_error: Option<String>,
    pub bot_errors: BotErrorLog,
    pub drills_passed: usize,
    pub drills_total: usize,
    pub drill_pass_rate: f32,
    pub category_rates: BTreeMap<String, f32>,
    pub drill_cases: Vec<GauntletCaseResult>,
    pub physics_checks: Vec<PhysicsCheckResult>,
    pub physics_pass_rate: f32,
    pub match_series: Option<MatchSeriesReport>,
    pub failure_reasons: Vec<String>,
}

impl SuiteEvalReport {
    /// A zero-reward report for a submission that never got as far as being scored.
    pub fn rejected(suite_id: &str, bot_id: &str, reason: String) -> Self {
        Self {
            suite_id: suite_id.to_string(),
            bot_id: bot_id.to_string(),
            load_error: Some(reason.clone()),
            failure_reasons: vec![reason],
            ..Self::default()
        }
    }

    /// Contents of Harbor's `reward.json`, which rejects anything but finite numbers. Text goes
    /// to the separate diagnostics file.
    pub fn numeric_metrics(&self) -> serde_json::Map<String, serde_json::Value> {
        let mut m = serde_json::Map::new();
        let mut put = |k: &str, v: f64| {
            m.insert(k.to_string(), serde_json::json!(if v.is_finite() { v } else { 0.0 }));
        };
        put("reward", self.reward.into());
        put("partial_score", self.partial_score.into());
        put("drill_pass_rate", self.drill_pass_rate.into());
        if let Some(p) = self.progress {
            put("progress", p.into());
        }
        put("physics_pass_rate", self.physics_pass_rate.into());
        put("bot_faults", self.bot_errors.fault_count.into());
        put("load_failed", f64::from(u8::from(self.load_error.is_some())));
        if let Some(ms) = &self.match_series {
            put("wins", ms.wins as f64);
            put("forfeits", ms.forfeits as f64);
            put("goal_diff", ms.goal_diff.into());
            put("double_commit_pct", ms.avg_double_commit_pct.into());
            put("avg_boost", ms.avg_boost.into());
        }
        m
    }
}

fn check_physics(
    checks: &[PhysicsParamCheck],
    world: &MutatorSpec,
    report: Option<&serde_json::Value>,
    failures: &mut Vec<String>,
) -> Result<Vec<PhysicsCheckResult>> {
    if checks.is_empty() {
        return Ok(Vec::new());
    }
    if report.is_none() {
        failures.push("physics_report.json is missing or is not valid JSON".into());
    }
    let truth = PhysicsConstants::of(world);
    checks
        .iter()
        .map(|c| {
            let expected = truth
                .get(&c.field)
                .with_context(|| format!("Suite checks unknown physics field '{}'", c.field))?;
            let reported = report
                .and_then(|v| v.get(&c.field))
                .and_then(|v| v.as_f64())
                .map(|x| x as f32)
                .filter(|x| x.is_finite());
            let abs_error = reported.map(|r| (r - expected).abs());
            let passed = abs_error.is_some_and(|e| e <= c.abs_tol);
            if !passed {
                failures.push(format!(
                    "Physics check '{}' failed: expected {expected:.3} +/- {}, got {reported:?}",
                    c.field, c.abs_tol
                ));
            }
            Ok(PhysicsCheckResult {
                field: c.field.clone(),
                expected,
                reported,
                abs_error,
                abs_tol: c.abs_tol,
                passed,
            })
        })
        .collect()
}

fn play_series(
    ms: &MatchSeriesSpec,
    world: &MutatorSpec,
    make_bot: &mut dyn FnMut(usize) -> Result<Box<dyn BotController>>,
    make_opponent: &mut dyn FnMut(&str) -> Result<Box<dyn BotController>>,
    errors: &mut BotErrorLog,
) -> Result<MatchSeriesReport> {
    let mut games = Vec::with_capacity(ms.seeds.len());
    let mut goal_diff = 0_i32;
    for &seed in &ms.seeds {
        let mut slots = Vec::with_capacity(ms.team_size * 2);
        for car in 0..ms.team_size {
            slots.push(BotSlot { team: Team::Blue, controller: make_bot(car)? });
        }
        for _ in 0..ms.team_size {
            slots.push(BotSlot { team: Team::Orange, controller: make_opponent(&ms.opponent)? });
        }
        let cfg = MatchConfig {
            duration_secs: ms.duration_secs,
            seed,
            mode: format!("{0}v{0}", ms.team_size),
            mutators: world.clone(),
            ..MatchConfig::default()
        };
        let replay = run_match(&cfg, slots, |_, _, _| {})?;
        let (h, blue) = (&replay.header, &replay.stats.blue);

        errors.fault_count += blue.bot_faults;
        for ev in &replay.events {
            if ev.kind == EventKind::BotFault
                && ev.team == Some(Team::Blue)
                && errors.messages.len() < BotErrorLog::MAX_MESSAGES
            {
                errors.messages.push(format!("[seed {seed}, {:.1}s] {}", ev.time, ev.detail));
            }
        }

        // The header's winner already accounts for forfeits; the scoreboard alone does not.
        let result = match h.winner {
            Some(Team::Blue) => GameResult::Win,
            Some(Team::Orange) => GameResult::Loss,
            None => GameResult::Draw,
        };
        let forfeited = h.forfeited_by == Some(Team::Blue);
        let (gf, ga) = (u32::from(h.final_score_blue), u32::from(h.final_score_orange));
        goal_diff += if forfeited {
            -(ga.max(FORFEIT_GOALS_AGAINST) as i32)
        } else {
            gf as i32 - ga as i32
        };
        games.push(GameReport {
            seed,
            result,
            goals_for: gf,
            goals_against: ga,
            forfeited,
            double_commit_pct: blue.double_commit_pct,
            avg_boost: blue.avg_boost,
            saves: u32::from(blue.saves),
            aerial_touches: u32::from(blue.aerial_touches),
            bot_faults: blue.bot_faults,
            cars: replay
                .stats
                .car_activity
                .iter()
                .filter(|c| c.team == Team::Blue)
                .cloned()
                .collect(),
        });
    }

    let n = games.len().max(1) as f32;
    let mean = |f: &dyn Fn(&GameReport) -> f32| games.iter().map(f).sum::<f32>() / n;
    let count = |r: GameResult| games.iter().filter(|g| g.result == r).count();
    let car_averages: Vec<CarAverage> = (0..ms.team_size)
        .map(|i| CarAverage {
            car_id: games.first().map_or(0, |g| g.cars[i].car_id),
            touches: mean(&|g| g.cars[i].touches as f32),
            avg_speed: mean(&|g| g.cars[i].avg_speed),
            cells_visited: mean(&|g| g.cars[i].cells_visited as f32),
        })
        .collect();

    let mut r = MatchSeriesReport {
        opponent: ms.opponent.clone(),
        games_played: games.len(),
        wins: count(GameResult::Win),
        draws: count(GameResult::Draw),
        losses: count(GameResult::Loss),
        forfeits: games.iter().filter(|g| g.forfeited).count(),
        goal_diff,
        avg_double_commit_pct: mean(&|g| g.double_commit_pct),
        avg_boost: mean(&|g| g.avg_boost),
        total_saves: games.iter().map(|g| g.saves).sum(),
        total_aerial_touches: games.iter().map(|g| g.aerial_touches).sum(),
        car_averages,
        games,
        passed: false,
        failure_reasons: Vec::new(),
    };

    let mut fails = Vec::new();
    if r.wins < ms.min_wins {
        fails.push(format!("Wins {}/{} below required {}", r.wins, r.games_played, ms.min_wins));
    }
    if r.goal_diff < ms.min_goal_diff {
        fails.push(format!("Goal diff {} below required {}", r.goal_diff, ms.min_goal_diff));
    }
    if let Some(max) = ms.max_double_commit_pct.filter(|&m| r.avg_double_commit_pct > m) {
        fails.push(format!("Double-commit rate {:.2}% exceeds cap {max:.2}%", r.avg_double_commit_pct));
    }
    if let Some(min) = ms.min_avg_boost.filter(|&m| r.avg_boost < m) {
        fails.push(format!("Average boost {:.1} below minimum {min:.1}", r.avg_boost));
    }
    let active = r.total_saves + r.total_aerial_touches;
    if let Some(min) = ms.min_total_aerial_or_saves.filter(|&m| active < m) {
        fails.push(format!("Saves+aerials {active} below minimum {min}"));
    }
    if let Some(f) = &ms.car_floors {
        for c in &r.car_averages {
            let mut low = Vec::new();
            for (what, got, min) in [
                ("touches/match", c.touches, f.min_touches),
                ("avg speed", c.avg_speed, f.min_avg_speed),
                ("cells/match", c.cells_visited, f.min_cells_visited),
            ] {
                if got < min {
                    low.push(format!("{what} {got:.1} < {min:.1}"));
                }
            }
            if !low.is_empty() {
                fails.push(format!("Car {} is not participating: {}", c.car_id, low.join(", ")));
            }
        }
    }
    r.passed = fails.is_empty();
    r.failure_reasons = fails;
    Ok(r)
}

/// Pass rates of a list of cases, checked against the gates of the suite.
struct DrillTally {
    passed: usize,
    total: usize,
    pass_rate: f32,
    category_rates: BTreeMap<String, f32>,
}

impl DrillTally {
    fn of(suite: &ScenarioSuiteSpec, drill_cases: &[GauntletCaseResult], failures: &mut Vec<String>) -> Self {
        let drills_total = drill_cases.len();
        let drills_passed = drill_cases.iter().filter(|c| c.passed).count();
        let drill_pass_rate =
            if drills_total == 0 { 1.0 } else { drills_passed as f32 / drills_total as f32 };

        let mut tally: BTreeMap<String, (usize, usize)> = BTreeMap::new();
        for c in drill_cases {
            let t = tally.entry(c.category.clone()).or_default();
            t.0 += usize::from(c.passed);
            t.1 += 1;
        }
        let category_rates: BTreeMap<String, f32> =
            tally.into_iter().map(|(k, (p, n))| (k, p as f32 / n as f32)).collect();

        if let Some(min) = suite.min_drill_pass_rate.filter(|&m| drill_pass_rate + 1e-6 < m) {
            failures.push(format!(
                "Drill pass rate {:.1}% below required {:.1}% ({drills_passed}/{drills_total})",
                drill_pass_rate * 100.0,
                min * 100.0
            ));
        }
        for (cat, min) in &suite.min_category_rates {
            let actual = category_rates.get(cat).copied().unwrap_or(0.0);
            if actual + 1e-6 < *min {
                failures.push(format!(
                    "Category '{cat}' pass rate {:.1}% below required {:.1}%",
                    actual * 100.0,
                    min * 100.0
                ));
            }
        }
        Self { passed: drills_passed, total: drills_total, pass_rate: drill_pass_rate, category_rates }
    }
}

/// Score a bot against a v2 suite whose files live in `dir`. `replays` receives one replay
/// per case.
pub fn run_frontier_suite(
    suite: &ScenarioSuiteSpec,
    dir: &Path,
    make_bot: MakeBot,
    mut replays: impl FnMut(&str, &ReplayFile) -> Result<()>,
) -> Result<SuiteEvalReport> {
    let spec = suite.frontier.as_ref().context("not a v2 suite")?;
    let bot_id = match make_bot() {
        Ok(bot) => bot.id().to_string(),
        Err(e) => {
            let reason = format!("Submission failed to load: {e:#}");
            return Ok(SuiteEvalReport::rejected(&suite.suite_id, "unloadable", reason));
        }
    };
    let mut bot_errors = BotErrorLog::default();
    let mut drill_cases = Vec::with_capacity(spec.len());
    let mut progress = 0.0;
    for case in spec.grade(dir, make_bot)? {
        progress += case.progress / spec.len() as f32;
        replays(&case.result.name, &case.replay)?;
        bot_errors.absorb(&case.result.name, case.errors);
        drill_cases.push(case.result);
    }
    let mut failure_reasons = Vec::new();
    let tally = DrillTally::of(suite, &drill_cases, &mut failure_reasons);
    let passed = failure_reasons.is_empty();
    Ok(SuiteEvalReport {
        suite_id: suite.suite_id.clone(),
        bot_id,
        passed,
        reward: if passed { 1.0 } else { 0.0 },
        partial_score: tally.pass_rate,
        progress: Some(progress),
        bot_errors,
        drills_passed: tally.passed,
        drills_total: tally.total,
        drill_pass_rate: tally.pass_rate,
        category_rates: tally.category_rates,
        drill_cases,
        physics_pass_rate: 1.0,
        failure_reasons,
        ..SuiteEvalReport::default()
    })
}

/// Score a submission against a suite.
///
/// `make_bot` is called with the number of a car, from 0, for a fresh sandbox per drill and per car. Drills have only
/// car 0. A submission with a controller that fails to load yields a zero-reward report; `Err` is reserved for problems
/// with the suite or the engine.
pub fn run_scenario_suite(
    suite: &ScenarioSuiteSpec,
    mut make_bot: impl FnMut(usize) -> Result<Box<dyn BotController>>,
    mut make_opponent: impl FnMut(&str) -> Result<Box<dyn BotController>>,
    physics_report: Option<&serde_json::Value>,
) -> Result<SuiteEvalReport> {
    let world = suite.world()?;
    let team_size = suite.match_series.as_ref().map_or(1, |ms| ms.team_size);
    let ids = (0..team_size).map(|car| Ok(make_bot(car)?.id().to_string())).collect::<Result<Vec<_>>>();
    let bot_id = match ids {
        Ok(ids) => team_name(&ids.iter().map(String::as_str).collect::<Vec<_>>()),
        Err(e) => {
            let reason = format!("Submission failed to load: {e:#}");
            return Ok(SuiteEvalReport::rejected(&suite.suite_id, "unloadable", reason));
        }
    };

    let mut failures = Vec::new();
    let mut bot_errors = BotErrorLog::default();

    let physics_checks = check_physics(&suite.physics_checks, &world, physics_report, &mut failures)?;
    let physics_pass_rate = if physics_checks.is_empty() {
        1.0
    } else {
        physics_checks.iter().filter(|c| c.passed).count() as f32 / physics_checks.len() as f32
    };

    let mut drill_cases = Vec::new();
    for drill in suite.all_drills() {
        let (case, roll) = run_drill(&world, &drill, make_bot(0)?.as_mut())?;
        bot_errors.absorb(&drill.name, roll.errors);
        drill_cases.push(case);
    }
    let tally = DrillTally::of(suite, &drill_cases, &mut failures);

    let match_series = match &suite.match_series {
        Some(ms) => {
            let r = play_series(ms, &world, &mut make_bot, &mut make_opponent, &mut bot_errors)?;
            failures.extend(r.failure_reasons.iter().cloned());
            Some(r)
        }
        None => None,
    };

    let mut parts = Vec::new();
    if !physics_checks.is_empty() {
        parts.push(physics_pass_rate);
    }
    if tally.total > 0 {
        parts.push(tally.pass_rate);
    }
    if let Some(r) = &match_series {
        parts.push(if r.passed { 1.0 } else { 0.7 * r.wins as f32 / r.games_played.max(1) as f32 });
    }
    let passed = failures.is_empty();
    Ok(SuiteEvalReport {
        suite_id: suite.suite_id.clone(),
        bot_id,
        passed,
        reward: if passed { 1.0 } else { 0.0 },
        partial_score: parts.iter().sum::<f32>() / parts.len().max(1) as f32,
        progress: None,
        load_error: None,
        bot_errors,
        drills_passed: tally.passed,
        drills_total: tally.total,
        drill_pass_rate: tally.pass_rate,
        category_rates: tally.category_rates,
        drill_cases,
        physics_checks,
        physics_pass_rate,
        match_series,
        failure_reasons: failures,
    })
}
