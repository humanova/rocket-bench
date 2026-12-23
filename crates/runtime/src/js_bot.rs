use anyhow::{Context as _, Result};
use rocket_bench_protocol::{
    BOT_HZ, BotController, BotFault, BotObservation, BotStepOutput, MatchMeta,
};
use rquickjs::{CaughtError, Context, Ctx, Function, Runtime, context::EvalOptions};
use std::path::Path;
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU64, Ordering},
};
use std::time::{Duration, Instant};

pub const DEFAULT_JS_MEM_LIMIT_BYTES: usize = 64 * 1024 * 1024; // 64 MB
pub const DEFAULT_JS_STACK_LIMIT_BYTES: usize = 1024 * 1024; // 1 MB

/// QuickJS polls its interrupt handler once per this many function calls / loop back-edges.
pub const JS_OPS_PER_POLL: u64 = 10_000;
/// Per-tick compute budget, counted in interpreter operations rather than wall time so a bot
/// times out on exactly the same tick on every machine.
pub const DEFAULT_JS_TICK_OPS: u64 = 500_000;
/// Compute budget for module load and for `reset(meta)`.
pub const DEFAULT_JS_INIT_OPS: u64 = 20_000_000;
/// Safety net for work the op counter cannot see (e.g. huge native `sort`/`JSON` calls). It is
/// far above what the op budget allows, so it never decides the outcome of an ordinary bot.
pub const JS_WALL_BACKSTOP: Duration = Duration::from_secs(2);

const PRELUDE: &str = include_str!("js_prelude.js");
const BOOTSTRAP: &str = include_str!("js_bootstrap.js");
/// Scripts written by the submitter, as named in stack traces.
const USER_SCRIPTS: [&str; 2] = ["bot.js", "law.js"];

/// Interrupt state shared with the QuickJS runtime callback.
struct Budget {
    epoch: Instant,
    polls_left: AtomicU64,
    deadline_ns: AtomicU64,
    exhausted: AtomicBool,
}

impl Budget {
    fn arm(&self, ops: u64) {
        self.exhausted.store(false, Ordering::Relaxed);
        self.polls_left.store(ops / JS_OPS_PER_POLL, Ordering::Relaxed);
        let deadline = self.epoch.elapsed() + JS_WALL_BACKSTOP;
        self.deadline_ns.store(deadline.as_nanos() as u64, Ordering::Relaxed);
    }

    /// Called by QuickJS; returning `true` aborts the running script.
    fn poll(&self) -> bool {
        let left = self.polls_left.load(Ordering::Relaxed);
        let over = left == 0
            || self.epoch.elapsed().as_nanos() as u64 >= self.deadline_ns.load(Ordering::Relaxed);
        if over {
            self.exhausted.store(true, Ordering::Relaxed);
        } else {
            self.polls_left.store(left - 1, Ordering::Relaxed);
        }
        over
    }
}

/// Sandboxed JavaScript / TypeScript bot executing inside an isolated QuickJS-NG runtime.
///
/// Security & fairness guarantees:
/// - Zero filesystem, network, timer, or process globals.
/// - Hard heap memory cap (default 64 MB) and stack cap (1 MB).
/// - Deterministic per-tick operation budget catches infinite loops and runaway computations.
/// - `Math.random`, `Date` and `performance.now` depend only on the match seed and sim tick.
pub struct JsBot {
    id: String,
    sandbox: Sandbox,
    tick_ops: u64,
}

/// Render a QuickJS failure as `TypeError: message (at step (bot.js:12:7))`.
fn describe_js_error(err: CaughtError<'_>) -> String {
    match err {
        CaughtError::Exception(ex) => {
            let name = ex
                .as_object()
                .get::<_, String>("name")
                .unwrap_or_else(|_| "Error".into());
            let mut out = format!("{name}: {}", ex.message().unwrap_or_default());
            if let Some(frame) = ex
                .stack()
                .as_deref()
                .and_then(|s| s.lines().map(str::trim).find(|l| USER_SCRIPTS.iter().any(|f| l.contains(f))))
            {
                out.push_str(&format!(" ({frame})"));
            }
            out
        }
        CaughtError::Value(v) => format!(
            "thrown value: {}",
            v.as_string()
                .and_then(|s| s.to_string().ok())
                .unwrap_or_else(|| format!("{v:?}"))
        ),
        CaughtError::Error(e) => e.to_string(),
    }
}

fn eval_script(ctx: &Ctx<'_>, name: &str, source: &str) -> std::result::Result<(), String> {
    let mut opts = EvalOptions::default();
    opts.filename = Some(name.to_string());
    let res = ctx.eval_with_options::<(), _>(source, opts);
    CaughtError::catch(ctx, res).map_err(describe_js_error)
}

/// One isolated QuickJS runtime with the deterministic prelude, `source` and a bootstrap loaded.
pub(crate) struct Sandbox {
    _runtime: Runtime,
    context: Context,
    budget: Arc<Budget>,
}

impl Sandbox {
    /// `what` names the script in error messages ("bot", "law").
    pub(crate) fn load(what: &str, id: &str, source: &str, bootstrap: &str) -> Result<Self> {
        let runtime = Runtime::new().context("Failed to create QuickJS runtime")?;
        runtime.set_memory_limit(DEFAULT_JS_MEM_LIMIT_BYTES);
        runtime.set_max_stack_size(DEFAULT_JS_STACK_LIMIT_BYTES);

        let budget = Arc::new(Budget {
            epoch: Instant::now(),
            polls_left: AtomicU64::new(0),
            deadline_ns: AtomicU64::new(0),
            exhausted: AtomicBool::new(false),
        });
        let handler = Arc::clone(&budget);
        runtime.set_interrupt_handler(Some(Box::new(move || handler.poll())));

        let context = Context::full(&runtime).context("Failed to create QuickJS context")?;
        budget.arm(DEFAULT_JS_INIT_OPS);
        let loaded = context.with(|ctx| {
            eval_script(&ctx, "rocket-bench-prelude", PRELUDE)?;
            eval_script(&ctx, &format!("{what}.js"), source)?;
            eval_script(&ctx, "rocket-bench-bootstrap", bootstrap)
        });
        if let Err(err) = loaded {
            anyhow::bail!("Failed to load JS {what} `{id}`: {err}");
        }
        Ok(Self { _runtime: runtime, context, budget })
    }

    /// Call the global function `name` within a budget of `ops` interpreter operations.
    pub(crate) fn call<A, R>(&self, name: &str, args: A, ops: u64) -> Result<R, BotFault>
    where
        A: for<'js> rquickjs::function::IntoArgs<'js>,
        R: for<'js> rquickjs::FromJs<'js>,
    {
        self.budget.arm(ops);
        let res = self.context.with(|ctx| {
            let call = || {
                let func: Function = ctx.globals().get(name)?;
                func.call::<_, R>(args)
            };
            CaughtError::catch(&ctx, call()).map_err(describe_js_error)
        });
        res.map_err(|msg| self.fault(msg))
    }

    fn fault(&self, message: String) -> BotFault {
        let timed_out = self.budget.exhausted.load(Ordering::Relaxed);
        BotFault {
            kind: if timed_out { "timeout" } else { "runtime_error" }.into(),
            message: if timed_out {
                "exceeded the per-call compute budget (infinite loop?)".into()
            } else {
                message
            },
        }
    }
}

pub(crate) fn serialize_fault(e: serde_json::Error) -> BotFault {
    BotFault {
        kind: "serialize".into(),
        message: e.to_string(),
    }
}

impl JsBot {
    pub fn from_file(path: &Path) -> Result<Self> {
        let source = std::fs::read_to_string(path)
            .with_context(|| format!("Failed to read JS bot at {}", path.display()))?;
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("js-bot");
        Self::from_source(format!("js:{stem}"), &source)
    }

    pub fn from_source(id: String, source: &str) -> Result<Self> {
        let sandbox = Sandbox::load("bot", &id, source, BOOTSTRAP)?;
        Ok(Self { id, sandbox, tick_ops: DEFAULT_JS_TICK_OPS })
    }
}

impl BotController for JsBot {
    fn id(&self) -> &str {
        &self.id
    }

    fn runtime_kind(&self) -> &str {
        "quickjs"
    }

    fn reset(&mut self, meta: &MatchMeta) -> Result<(), BotFault> {
        let meta_json = serde_json::to_string(meta).map_err(serialize_fault)?;
        // Teammates share a match seed but each car gets its own random stream.
        let stream = meta
            .seed
            .wrapping_add(u64::from(meta.car_id).wrapping_mul(0x9e37_79b9_7f4a_7c15));
        let (lo, hi) = (stream as u32 as i32, (stream >> 32) as u32 as i32);
        self.sandbox.call("__rb_reset", (meta_json, lo, hi), DEFAULT_JS_INIT_OPS)
    }

    fn step(&mut self, obs: &BotObservation) -> Result<BotStepOutput, BotFault> {
        let obs_json = serde_json::to_string(obs).map_err(serialize_fault)?;
        let now_ms = f64::from(obs.tick) * 1000.0 / f64::from(BOT_HZ);
        let out_json: String = self.sandbox.call("__rb_step", (obs_json, now_ms), self.tick_ops)?;
        serde_json::from_str::<BotStepOutput>(&out_json).map_err(|e| BotFault {
            kind: "invalid_output".into(),
            message: e.to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rocket_bench_protocol::{BallSnapshot, Team};

    fn obs_at(tick: u32) -> BotObservation {
        BotObservation {
            tick,
            time_remaining: 180.0,
            is_overtime: false,
            is_kickoff_pause: false,
            score_blue: 0,
            score_orange: 0,
            my_car_id: 1,
            my_team: Team::Blue,
            ball: BallSnapshot {
                pos: [0.0, 0.0, 93.0],
                vel: [0.0, 0.0, 0.0],
                ang_vel: [0.0, 0.0, 0.0],
            },
            cars: vec![],
            pads: vec![],
            beacons: vec![],
            forage: None,
        }
    }

    fn meta(seed: u64, car_id: u32) -> MatchMeta {
        MatchMeta {
            match_id: "test".into(),
            team: Team::Blue,
            car_id,
            bot_hz: BOT_HZ,
            mode: "match".into(),
            seed,
        }
    }

    fn bot(src: &str) -> JsBot {
        JsBot::from_source("test".into(), src).unwrap()
    }

    const CTRL: &str = "controls: { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false }";

    /// Run a bot that reports a string through `intent.label` for a few ticks.
    fn labels(expr: &str, seed: u64, car_id: u32) -> Vec<String> {
        let mut b = bot(&format!(
            "globalThis.step = (obs) => ({{ {CTRL}, intent: {{ role: '', label: String({expr}) }} }});"
        ));
        b.reset(&meta(seed, car_id)).unwrap();
        (0..4)
            .map(|t| b.step(&obs_at(t * 30)).unwrap().intent.unwrap().label)
            .collect()
    }

    #[test]
    fn js_bot_executes_and_interrupts_infinite_loop() {
        let mut ok_bot = bot(
            r#"globalThis.step = (obs) => ({
                controls: { throttle: 1, steer: 0.2, pitch: 0, yaw: 0, roll: 0, jump: false, boost: true, handbrake: false },
                intent: { role: "attack", label: "tick " + obs.tick }
            });"#,
        );
        let out = ok_bot.step(&obs_at(0)).unwrap();
        assert_eq!(out.controls.throttle, 1.0);
        assert!(out.controls.boost);
        assert_eq!(out.intent.unwrap().label, "tick 0");

        let mut loop_bot = bot("globalThis.step = () => { while (true) {} };");
        let err = loop_bot.step(&obs_at(0)).unwrap_err();
        assert_eq!(err.kind, "timeout", "Runaway JS bot must be interrupted cleanly");
    }

    #[test]
    fn compute_budget_is_counted_in_operations_not_wall_time() {
        // Loops 10_000 more iterations every tick; the tick that trips must never vary.
        let src = format!(
            "let n = 0; globalThis.step = () => {{ n += 10000; let x = 0; for (let i = 0; i < n; i++) x += i; return {{ {CTRL} }}; }};"
        );
        let first_timeout = || {
            let mut b = bot(&src);
            (0..500).find(|&t| b.step(&obs_at(t)).is_err()).unwrap()
        };
        let expected = first_timeout();
        for _ in 0..5 {
            assert_eq!(first_timeout(), expected);
        }
    }

    #[test]
    fn random_is_seeded_per_match_and_car() {
        let a = labels("Math.random()", 7, 1);
        assert_eq!(a, labels("Math.random()", 7, 1), "same seed must replay identically");
        assert_ne!(a, labels("Math.random()", 8, 1), "different seeds must differ");
        assert_ne!(a, labels("Math.random()", 7, 2), "teammates must not share a stream");
        assert_ne!(a[0], a[1]);
        for v in &a {
            assert!((0.0..1.0).contains(&v.parse::<f64>().unwrap()));
        }
    }

    #[test]
    fn clocks_follow_simulated_time() {
        assert_eq!(labels("performance.now()", 1, 1), ["0", "1000", "2000", "3000"]);
        for expr in [
            "Date.now() - 1735689600000",
            "new Date().getTime() - 1735689600000",
            "+new Date() - 1735689600000",
            "Date.parse(Date()) - 1735689600000",
            "new (new Date().constructor)().getTime() - 1735689600000",
        ] {
            assert_eq!(labels(expr, 1, 1), ["0", "1000", "2000", "3000"], "{expr}");
        }
        assert_eq!(labels("new Date(2020, 0, 1) instanceof Date", 1, 1)[0], "true");
        assert_eq!(labels("new Date().getHours()", 1, 1)[0], "0");
    }

    #[test]
    fn load_failures_name_the_problem() {
        let load_err = |src: &str| match JsBot::from_source("b".into(), src) {
            Ok(_) => panic!("expected `{src}` to be rejected"),
            Err(e) => e.to_string(),
        };
        assert!(load_err("var RocketBotModule = {{{").contains("SyntaxError"));
        assert!(load_err("undefinedFn();").contains("undefinedFn"));
        assert!(load_err("var RocketBotModule = { bot: {} };").contains("missing export"));
        assert!(load_err("var RocketBotModule = null;").contains("missing export"));
        assert!(load_err("throw new Error('boom at load');").contains("boom at load"));
        assert!(load_err("while (true) {}").contains("interrupted"));
    }

    #[test]
    fn runtime_faults_carry_the_js_message_and_location() {
        let mut b = bot("globalThis.step = (obs) => {\n  return obs.nope.deeper;\n};");
        let err = b.step(&obs_at(0)).unwrap_err();
        assert_eq!(err.kind, "runtime_error");
        assert!(err.message.contains("TypeError"), "{}", err.message);
        assert!(err.message.contains("bot.js:2"), "{}", err.message);
    }

    #[test]
    fn ordinary_observations_do_not_mention_the_v2_games() {
        let json = serde_json::to_value(obs_at(0)).unwrap();
        assert!(json.get("beacons").is_none() && json.get("forage").is_none(), "{json}");
        let mut obs = obs_at(0);
        obs.beacons = vec![[1.0, 2.0, 3.0]];
        assert_eq!(serde_json::to_value(&obs).unwrap()["beacons"][0][2], 3.0);
    }
}
