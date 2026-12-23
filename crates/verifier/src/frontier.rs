//! Grading for the v2 tasks: laws of nature, foraging games and courier runs.
//!
//! Every graded unit becomes one ordinary drill case, so pass rates, category floors and reports
//! work exactly as they do for the v1.1 suites.

use anyhow::{Context as _, Result, ensure};
use rocket_bench_protocol::{
    BotController, BotErrorLog, GauntletCaseResult, Marker, MarkerKind, ReplayFile, WorldLaw,
};
use rocket_bench_runtime::JsLaw;
use rocket_bench_sim::courier::run_courier;
use rocket_bench_sim::episode::EpisodeTrace;
use rocket_bench_sim::forage::{load_scout, run_forage};
use rocket_bench_sim::lab::{Throw, trace_throw};
use rocket_bench_sim::{MutatorSpec, ensure_rocketsim_initialized};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// QuickJS may use 1 MB of native stack on top of the simulator's own frames.
const WORKER_STACK: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ThrowCase {
    pub category: String,
    pub name: String,
    pub throw: Throw,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ForageCase {
    pub category: String,
    pub name: String,
    pub seed: u64,
    /// Handed to the scout script unread.
    pub traits: serde_json::Value,
}

/// What a v2 suite grades. Script files are read from the directory of `suite.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum FrontierSpec {
    /// The submission is a law; it has to move the ball the way the true law does.
    Law {
        law_file: String,
        /// Largest accepted RMS distance between the two flights (uu).
        max_rms: f32,
        cases: Vec<ThrowCase>,
    },
    /// The submission is a forager; it has to understand scouts it has never met.
    Forage {
        scout_file: String,
        salt: u64,
        /// Rounds to win per game.
        min_rounds: u32,
        cases: Vec<ForageCase>,
    },
    /// The submission is a courier; it has to keep going.
    Courier {
        /// Beacons to visit per run.
        min_beacons: u32,
        seeds: Vec<u64>,
    },
}

/// What was handed in. Loading errors are the submitter's; everything else is ours.
pub enum Submission<'a> {
    Bot(&'a (dyn Fn() -> Result<Box<dyn BotController>> + Sync)),
    /// Source code of a law.
    Law(&'a str),
}

impl Submission<'_> {
    /// Fails if the submission cannot even be loaded.
    pub fn check(&self) -> Result<String> {
        match self {
            Self::Bot(make) => Ok(make()?.id().to_string()),
            Self::Law(source) => JsLaw::from_source(source).map(|_| "js:law".to_string()),
        }
    }
}

/// One graded unit with the evidence behind it.
pub struct GradedCase {
    pub result: GauntletCaseResult,
    pub errors: BotErrorLog,
    pub replay: ReplayFile,
}

/// Run `f` over `items` on all cores; results keep the order of `items`.
fn par_map<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> Result<R> + Sync) -> Result<Vec<R>> {
    ensure_rocketsim_initialized();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let workers = std::thread::available_parallelism().map_or(1, |n| n.get()).min(items.len().max(1));
    let mut done: Vec<(usize, Result<R>)> = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..workers)
            .map(|_| {
                std::thread::Builder::new().stack_size(WORKER_STACK).spawn_scoped(scope, || {
                    let mut out = Vec::new();
                    loop {
                        let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        let Some(item) = items.get(i) else { return out };
                        out.push((i, f(item)));
                    }
                })
            })
            .collect::<std::io::Result<_>>()?;
        Ok::<_, std::io::Error>(handles.into_iter().flat_map(|h| h.join().expect("grading worker")).collect())
    })?;
    done.sort_by_key(|(i, _)| *i);
    done.into_iter().map(|(_, r)| r).collect()
}

fn script(dir: &Path, name: &str) -> Result<String> {
    let path = dir.join(name);
    std::fs::read_to_string(&path).with_context(|| format!("Reading {}", path.display()))
}

/// RMS distance between the balls of two recordings.
fn rms(a: &EpisodeTrace, b: &EpisodeTrace) -> f32 {
    let sum: f32 = a
        .frames
        .iter()
        .zip(&b.frames)
        .map(|(p, q)| (0..3).map(|i| (p.ball.pos[i] - q.ball.pos[i]).powi(2)).sum::<f32>())
        .sum();
    (sum / a.frames.len().max(1) as f32).sqrt()
}

fn grade_throw(truth: &str, submitted: &str, max_rms: f32, case: &ThrowCase) -> Result<GradedCase> {
    let world = MutatorSpec::default();
    let run = |source: &str| -> Result<EpisodeTrace> {
        let mut law = JsLaw::from_source(source)?;
        trace_throw(&world, Some(&mut law as &mut dyn WorldLaw), &case.throw)
    };
    let mut actual = run(truth)?;
    ensure!(actual.law_errors.fault_count == 0, "the true law faults: {:?}", actual.law_errors.messages);
    let guess = run(submitted)?;
    let error = rms(&actual, &guess);
    for ((f, g), markers) in actual.frames.iter().zip(&guess.frames).zip(&mut actual.markers) {
        markers.push(Marker { pos: g.ball.pos, radius: 91.25, kind: MarkerKind::Ghost });
        // A law may reveal, for replays, where the thing behind it is.
        let at = f.law_debug.as_ref().and_then(|d| d.get("pos")).cloned();
        if let Some(pos) = at.and_then(|v| serde_json::from_value(v).ok()) {
            markers.push(Marker { pos, radius: 160.0, kind: MarkerKind::Accent });
        }
    }
    let result = GauntletCaseResult {
        category: case.category.clone(),
        name: case.name.clone(),
        passed: error <= max_rms,
        elapsed_secs: actual.secs(),
        detail: format!("RMS error {error:.1} uu (limit {max_rms})"),
    };
    let replay = actual.to_replay("law", &case.name, 0, &|_| 0);
    Ok(GradedCase { result, errors: guess.law_errors, replay })
}

impl FrontierSpec {
    /// Number of graded units.
    pub fn len(&self) -> usize {
        match self {
            Self::Law { cases, .. } => cases.len(),
            Self::Forage { cases, .. } => cases.len(),
            Self::Courier { seeds, .. } => seeds.len(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Grade a submission that already passed [`Submission::check`].
    pub fn grade(&self, dir: &Path, submission: &Submission) -> Result<Vec<GradedCase>> {
        match (self, submission) {
            (Self::Law { law_file, max_rms, cases }, Submission::Law(source)) => {
                let truth = script(dir, law_file)?;
                par_map(cases, |c| grade_throw(&truth, source, *max_rms, c))
            }
            (Self::Forage { scout_file, salt, min_rounds, cases }, Submission::Bot(make)) => {
                let scout_source = script(dir, scout_file)?;
                par_map(cases, |c| {
                    let scout = load_scout(&scout_source, &c.traits)?;
                    let (report, trace) = run_forage(c.seed, *salt, make()?, Box::new(scout))?;
                    if let Some(e) = &report.scout_errors {
                        anyhow::bail!("the scout of {} faults: {:?}", c.name, e.messages);
                    }
                    let closed: Vec<f32> =
                        report.rounds.iter().filter(|r| r.correct).map(|r| r.closed).collect();
                    let score = |i: usize| {
                        let t = trace.frames[i].t;
                        closed.iter().filter(|&&c| c <= t).count() as u16
                    };
                    Ok(GradedCase {
                        result: GauntletCaseResult {
                            category: c.category.clone(),
                            name: c.name.clone(),
                            passed: report.score >= *min_rounds,
                            elapsed_secs: trace.secs(),
                            detail: format!(
                                "{}/{} rounds right (needs {min_rounds})",
                                report.score,
                                report.rounds.len()
                            ),
                        },
                        replay: trace.to_replay("forage", &c.name, c.seed, &score),
                        errors: report.bot_errors,
                    })
                })
            }
            (Self::Courier { min_beacons, seeds }, Submission::Bot(make)) => par_map(seeds, |&seed| {
                let (r, trace) = run_courier(seed, make()?)?;
                let name = format!("run_{seed}");
                let score = |i: usize| r.visits.iter().filter(|&&v| v <= trace.frames[i].t).count() as u16;
                Ok(GradedCase {
                    result: GauntletCaseResult {
                        category: "courier".into(),
                        name: name.clone(),
                        passed: r.score >= *min_beacons,
                        elapsed_secs: r.secs,
                        detail: format!(
                            "{} beacons (needs {min_beacons}); {}",
                            r.score,
                            r.ended.as_deref().unwrap_or("flew to the end")
                        ),
                    },
                    replay: trace.to_replay("courier", &name, seed, &score),
                    errors: r.bot_errors,
                })
            }),
            (Self::Law { .. }, _) => anyhow::bail!("this suite grades a law, not a bot"),
            _ => anyhow::bail!("this suite grades a bot, not a law"),
        }
    }
}
