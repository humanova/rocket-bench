//! Grading of the v2 suites: laws, foraging games, courier runs.

use rocket_bench_protocol::{BotController, ReplayFile};
use rocket_bench_runtime::{JsBot, load_bot};
use rocket_bench_verifier::{ScenarioSuiteSpec, Submission, SuiteEvalReport, run_frontier_suite};
use serde_json::{Value, json};
use std::path::PathBuf;

/// A directory with the hidden script of a suite; removed on drop.
struct Tests(PathBuf);

impl Tests {
    fn new(name: &str, script: &str) -> Self {
        let d = std::env::temp_dir().join(format!("rb-frontier-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("x.js"), script).unwrap();
        Self(d)
    }

    fn grade(&self, frontier: Value, submission: &Submission) -> anyhow::Result<(SuiteEvalReport, Vec<ReplayFile>)> {
        let suite: ScenarioSuiteSpec = serde_json::from_value(
            json!({ "suite_id": "t", "min_drill_pass_rate": 1.0, "frontier": frontier }),
        )?;
        let mut replays = Vec::new();
        let report = run_frontier_suite(&suite, &self.0, submission, |_, r| {
            replays.push(r.clone());
            Ok(())
        })?;
        Ok((report, replays))
    }
}

impl Drop for Tests {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

const TRUTH: &str = "var law = { step(s) { return { ball: [300, 0, 0], debug: { pos: [1, 2, 3] } }; } };";
const IDLE: &str = "globalThis.step = () => ({});";

fn law_suite() -> Value {
    let throw = |x: f32| json!({ "pos": [x, 0, 900], "vel": [0, 300, 200], "secs": 2.0 });
    json!({ "kind": "law", "law_file": "x.js", "max_rms": 30.0, "cases": [
        { "category": "a", "name": "one", "throw": throw(0.0) },
        { "category": "b", "name": "two", "throw": throw(500.0) },
    ] })
}

fn js(source: &'static str) -> impl Fn() -> anyhow::Result<Box<dyn BotController>> + Sync {
    move || Ok(Box::new(JsBot::from_source("sub".into(), source)?) as _)
}

#[test]
fn a_law_is_judged_by_the_flights_it_produces() {
    let t = Tests::new("law", TRUTH);
    let grade = |src: &str| t.grade(law_suite(), &Submission::Law(src)).unwrap();
    // Written differently, but the same law.
    let (r, replays) = grade("let a = 0; globalThis.reset = () => { a = 100; }; globalThis.step = () => ({ ball: [3 * a, 0, 0] });");
    assert_eq!((r.reward, r.drills_passed, r.bot_errors.fault_count), (1.0, 2, 0), "{:?}", r.drill_cases);
    // The replay shows the prediction and what the true law reveals about itself.
    assert_eq!(replays.len(), 2);
    let kinds: Vec<String> =
        replays[0].frames[9].markers.iter().map(|m| serde_json::to_string(&m.kind).unwrap()).collect();
    assert_eq!(kinds, ["\"ghost\"", "\"accent\""]);

    let (r, _) = grade("var law = { step() { return { ball: [200, 0, 0] }; } };");
    assert_eq!((r.reward, r.drills_passed), (0.0, 0));
    assert!(r.drill_cases[0].detail.contains("RMS error"));
}

#[test]
fn faulty_laws_are_graded_not_fatal() {
    let t = Tests::new("faulty", TRUTH);
    for (src, loads) in [
        ("var law = {", false),
        ("var law = {};", false),
        ("var law = { step() { throw new Error('kaput'); } };", true),
        ("var law = { step() { return { ball: [NaN, 0, 0] }; } };", true),
        ("var law = { step() { return { ball: 'up' }; } };", true),
        ("var law = { step() { for (;;) {} } };", true),
    ] {
        let (r, _) = t.grade(law_suite(), &Submission::Law(src)).unwrap();
        assert_eq!((r.reward, r.load_error.is_none(), r.bot_errors.fault_count > 0), (0.0, loads, loads), "{src}");
        assert!(r.numeric_metrics().values().all(|v| v.as_f64().is_some_and(f64::is_finite)));
    }
}

#[test]
fn a_broken_true_law_is_our_error_and_not_a_zero() {
    let t = Tests::new("ours", "var law = { step() { throw new Error('ours'); } };");
    assert!(t.grade(law_suite(), &Submission::Law(TRUTH)).is_err());
}

#[test]
fn submissions_of_the_wrong_kind_are_refused() {
    let t = Tests::new("kind", TRUTH);
    let bot = js(IDLE);
    assert!(t.grade(law_suite(), &Submission::Bot(&bot)).is_err());
    assert!(t.grade(json!({ "kind": "courier", "min_beacons": 1, "seeds": [1] }), &Submission::Law(TRUTH)).is_err());
}

/// The scout says the number of a flower with its steering wheel; `TRAITS` decide whether it is true.
const SCOUT: &str = "globalThis.step = (o) => ({ controls: { throttle: 0, \
    steer: ((o.forage.nectar ?? 0) + TRAITS.lie) % 6 / 10, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false } });";

fn forage_suite(min_rounds: u32) -> Value {
    json!({ "kind": "forage", "scout_file": "x.js", "salt": 3, "min_rounds": min_rounds, "cases": [
        { "category": "honest", "name": "h", "seed": 1, "traits": { "lie": 0 } },
        { "category": "liar", "name": "l", "seed": 2, "traits": { "lie": 1 } },
    ] })
}

/// Reads the steering wheel of the other car and hops at that flower.
const FOLLOWER: &str = "globalThis.step = (o) => { const f = o.forage, me = o.cars.find((c) => c.id === o.my_car_id), him = o.cars.find((c) => c !== me); \
    const to = f.flowers[Math.round(him.controls.steer * 10)], dx = to[0] - me.pos[0], dy = to[1] - me.pos[1]; \
    const a = Math.atan2(dy, dx) - Math.atan2(me.forward[1], me.forward[0]), d = Math.hypot(dx, dy); \
    return { controls: { throttle: 0.8, steer: Math.max(-1, Math.min(1, 3 * Math.sin(a) + (Math.cos(a) < 0 ? 1 : 0))), \
    pitch: 0, yaw: 0, roll: 0, jump: f.open && f.time_left < 9 && d < 280, boost: false, handbrake: Math.cos(a) < 0 } }; };";

#[test]
fn foragers_are_judged_per_game_and_traits_reach_the_scout() {
    let t = Tests::new("forage", SCOUT);
    let bot = js(FOLLOWER);
    let (r, replays) = t.grade(forage_suite(8), &Submission::Bot(&bot)).unwrap();
    assert_eq!(r.category_rates["honest"], 1.0, "{:?}", r.drill_cases);
    assert_eq!(r.category_rates["liar"], 0.0, "{:?}", r.drill_cases);
    assert_eq!((r.reward, r.drills_total, replays.len()), (0.0, 2, 2));
    assert!(replays[0].header.final_score_blue >= 8);
    assert_eq!(replays[0].frames[0].markers.len(), 6);
    // Grading is parallel; the outcome is not a matter of luck.
    let (again, _) = t.grade(forage_suite(8), &Submission::Bot(&bot)).unwrap();
    assert_eq!(format!("{:?}", r.drill_cases), format!("{:?}", again.drill_cases));
}

#[test]
fn a_scout_that_faults_is_our_error() {
    let t = Tests::new("scout", "globalThis.step = () => { throw new Error('ours'); };");
    let bot = js(IDLE);
    assert!(t.grade(forage_suite(1), &Submission::Bot(&bot)).is_err());
}

#[test]
fn couriers_are_judged_per_run() {
    let t = Tests::new("courier", "");
    let suite = |min: u32| json!({ "kind": "courier", "min_beacons": min, "seeds": [11, 12, 13] });
    let bot = js(IDLE);
    let (r, replays) = t.grade(suite(1), &Submission::Bot(&bot)).unwrap();
    assert_eq!((r.reward, r.drills_passed, r.drills_total, replays.len()), (0.0, 0, 3, 3));
    assert!(r.drill_cases.iter().all(|c| c.detail.contains("left the air box")));
    assert_eq!(t.grade(suite(0), &Submission::Bot(&bot)).unwrap().0.reward, 1.0);
    let broken = js("syntax error(");
    let (r, replays) = t.grade(suite(0), &Submission::Bot(&broken)).unwrap();
    assert!(r.load_error.is_some() && r.reward == 0.0 && replays.is_empty());
}

#[test]
fn native_bots_have_nothing_to_offer_here() {
    let t = Tests::new("native", "");
    for spec in ["native:striker", "native:chaser"] {
        let make = || load_bot(spec);
        let suite = json!({ "kind": "courier", "min_beacons": 1, "seeds": [1, 2, 3, 4] });
        assert_eq!(t.grade(suite, &Submission::Bot(&make)).unwrap().0.drills_passed, 0, "{spec}");
    }
}
