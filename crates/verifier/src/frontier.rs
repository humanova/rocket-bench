//! Grading for the v2 tasks: courier runs, broken or not, and sky volley.
//!
//! Every graded unit becomes one ordinary drill case, so pass rates, category floors and reports
//! work exactly as they do for the v1.1 suites.

use anyhow::{Context as _, Result, ensure};
use rocket_bench_protocol::{BotController, BotErrorLog, GauntletCaseResult, ReplayFile};
use rocket_bench_runtime::JsBot;
use rocket_bench_sim::courier::run_courier;
use rocket_bench_sim::ensure_rocketsim_initialized;
use rocket_bench_sim::volley::run_rally;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// QuickJS may use 1 MB of native stack on top of the simulator's own frames.
const WORKER_STACK: usize = 16 * 1024 * 1024;

/// What a v2 suite grades.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum FrontierSpec {
    /// Fly courses until something lands or time is up.
    Courier {
        /// Beacons to visit per run.
        min_beacons: u32,
        /// The car keeps breaking down on the way.
        #[serde(default)]
        broken: bool,
        seeds: Vec<u64>,
    },
    /// Win rallies. Every rival plays every seed and is a category of its own, `rival_0` onwards.
    Volley {
        /// Bot scripts in the directory of `suite.json`.
        rival_files: Vec<String>,
        seeds: Vec<u64>,
    },
}

/// Loads a fresh copy of the submitted bot. Its errors are the submitter's; all others are ours.
pub type MakeBot<'a> = &'a (dyn Fn() -> Result<Box<dyn BotController>> + Sync);

/// One graded unit with the evidence behind it.
pub struct GradedCase {
    pub result: GauntletCaseResult,
    /// How close the case came to passing (0..=1). Diagnostic only.
    pub progress: f32,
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

fn fly(seed: u64, min_beacons: u32, broken: bool, bot: Box<dyn BotController>) -> Result<GradedCase> {
    let (r, trace) = run_courier(seed, broken, bot)?;
    let name = format!("run_{seed}");
    let score = |i: usize| (r.visits.iter().filter(|&&v| v <= trace.frames[i].t).count() as u16, 0);
    Ok(GradedCase {
        progress: (r.score as f32 / min_beacons.max(1) as f32).min(1.0),
        replay: trace.to_replay(if broken { "crossed_wires" } else { "courier" }, &name, seed, &score),
        result: GauntletCaseResult {
            category: "courier".into(),
            name,
            passed: r.score >= min_beacons,
            elapsed_secs: r.secs,
            detail: format!(
                "{} beacons (needs {min_beacons}); {}",
                r.score,
                r.ended.as_deref().unwrap_or("flew to the end")
            ),
        },
        errors: r.bot_errors,
    })
}

fn play(seed: u64, number: usize, rival: &str, bot: Box<dyn BotController>) -> Result<GradedCase> {
    let rival = JsBot::from_source("rival".into(), rival)?;
    let (r, trace) = run_rally(seed, bot, Box::new(rival))?;
    if let Some(e) = &r.rival_errors {
        anyhow::bail!("rival {number} faults on seed {seed}: {:?}", e.messages);
    }
    let name = format!("rival_{number}_rally_{seed}");
    // The point is only on the board when the rally is over.
    let last = trace.frames.len() - 1;
    let score = |i: usize| (u16::from(i == last && r.won()), u16::from(i == last && r.winner.as_deref() == Some("rival")));
    Ok(GradedCase {
        progress: if r.won() { 1.0 } else { 0.0 },
        replay: trace.to_replay("volley", &name, seed, &score),
        result: GauntletCaseResult {
            category: format!("rival_{number}"),
            name,
            passed: r.won(),
            elapsed_secs: r.secs,
            detail: match (&r.winner, &r.reason) {
                (Some(_), Some(why)) if r.won() => format!("won, the rival {why} ({} crossings)", r.crossings),
                (Some(_), Some(why)) => format!("lost, {why} ({} crossings)", r.crossings),
                _ => format!("nobody won ({} crossings)", r.crossings),
            },
        },
        errors: r.bot_errors,
    })
}

impl FrontierSpec {
    /// Number of graded units.
    pub fn len(&self) -> usize {
        match self {
            Self::Courier { seeds, .. } => seeds.len(),
            Self::Volley { rival_files, seeds } => rival_files.len() * seeds.len(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Grade a bot that is known to load. Files of the suite are read from `dir`.
    pub fn grade(&self, dir: &Path, bot: MakeBot) -> Result<Vec<GradedCase>> {
        ensure!(!self.is_empty(), "the suite grades nothing");
        match self {
            Self::Courier { min_beacons, broken, seeds } => {
                par_map(seeds, |&seed| fly(seed, *min_beacons, *broken, bot()?))
            }
            Self::Volley { rival_files, seeds } => {
                let rivals = rival_files
                    .iter()
                    .map(|name| {
                        let path = dir.join(name);
                        std::fs::read_to_string(&path).with_context(|| format!("Reading {}", path.display()))
                    })
                    .collect::<Result<Vec<_>>>()?;
                let cases: Vec<(usize, u64)> =
                    (0..rivals.len()).flat_map(|r| seeds.iter().map(move |&s| (r, s))).collect();
                par_map(&cases, |&(r, seed)| play(seed, r, &rivals[r], bot()?))
            }
        }
    }
}
