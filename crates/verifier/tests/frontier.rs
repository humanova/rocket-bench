//! Grading of the v2 suites: courier runs, broken or not, and sky volley.

use rocket_bench_protocol::{BotController, ReplayFile};
use rocket_bench_runtime::{JsBot, load_bot};
use rocket_bench_verifier::{MakeBot, ScenarioSuiteSpec, SuiteEvalReport, run_frontier_suite};
use serde_json::{Value, json};
use std::path::PathBuf;

/// A directory with the rival of a suite; removed on drop.
struct Tests(PathBuf);

impl Tests {
    fn new(name: &str, rival: &str) -> Self {
        let d = std::env::temp_dir().join(format!("rb-frontier-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("x.js"), rival).unwrap();
        Self(d)
    }

    fn grade(&self, frontier: Value, bot: MakeBot) -> anyhow::Result<(SuiteEvalReport, Vec<ReplayFile>)> {
        let suite: ScenarioSuiteSpec = serde_json::from_value(
            json!({ "suite_id": "t", "min_drill_pass_rate": 1.0, "frontier": frontier }),
        )?;
        let mut replays = Vec::new();
        let report = run_frontier_suite(&suite, &self.0, bot, |_, r| {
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

const IDLE: &str = "globalThis.step = () => ({ controls: { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, \
    jump: false, boost: false, handbrake: false } });";
/// Turns its belly to the ground and burns whenever it sinks: lasts longer than an idle car.
const HOVER: &str = "globalThis.step = (o) => { const c = o.cars.find((c) => c.id === o.my_car_id); \
    const cl = (x) => Math.max(-1, Math.min(1, x)), z = [0, 0, 1]; \
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; \
    return { controls: { throttle: 0, steer: 0, pitch: cl(4 * dot(z, c.up) + dot(c.ang_vel, c.right)), \
    yaw: cl(4 * dot(z, c.right) - dot(c.ang_vel, c.up)), roll: 0, jump: false, \
    boost: c.forward[2] > 0.6 && c.pos[2] < 900 && c.vel[2] < 100, handbrake: false } }; };";

fn js(source: &'static str) -> impl Fn() -> anyhow::Result<Box<dyn BotController>> + Sync {
    move || Ok(Box::new(JsBot::from_source("sub".into(), source)?) as _)
}

#[test]
fn couriers_are_judged_per_run() {
    let t = Tests::new("courier", "");
    let suite = |min: u32| json!({ "kind": "courier", "min_beacons": min, "seeds": [11, 12, 13] });
    let bot = js(IDLE);
    let (r, replays) = t.grade(suite(1), &bot).unwrap();
    assert_eq!((r.reward, r.drills_passed, r.drills_total, replays.len()), (0.0, 0, 3, 3));
    assert!(r.drill_cases.iter().all(|c| c.detail.contains("left the air box")));
    assert_eq!((r.partial_score, r.progress), (0.0, Some(0.0)));
    let (r, _) = t.grade(suite(0), &bot).unwrap();
    assert_eq!((r.reward, r.numeric_metrics()["reward"].as_f64()), (1.0, Some(1.0)));
    let broken = js("syntax error(");
    let (r, replays) = t.grade(suite(0), &broken).unwrap();
    assert!(r.load_error.is_some() && r.reward == 0.0 && replays.is_empty());
}

#[test]
fn only_broken_suites_break_the_car() {
    let t = Tests::new("broken", "");
    let bot = js(HOVER);
    let grade = |broken: bool| {
        let suite = json!({ "kind": "courier", "min_beacons": 0, "broken": broken, "seeds": [1, 2, 3, 4, 5, 6] });
        t.grade(suite, &bot).unwrap()
    };
    let (sound, broken, again) = (grade(false).1, grade(true).1, grade(true).1);
    let end = |r: &ReplayFile| r.frames.last().unwrap().cars[0].pos;
    assert!(sound.iter().zip(&broken).any(|(a, b)| end(a) != end(b)), "nothing ever broke");
    // Grading is parallel; the outcome is not a matter of luck.
    assert!(broken.iter().zip(&again).all(|(a, b)| end(a) == end(b)));
}

#[test]
fn every_rival_is_a_category() {
    let t = Tests::new("volley", IDLE);
    let suite = json!({ "kind": "volley", "rival_files": ["x.js", "x.js"], "seeds": [2, 4, 6] });
    let (idle, hover) = (js(IDLE), js(HOVER));
    let (r, replays) = t.grade(suite.clone(), &hover).unwrap();
    assert_eq!((r.drills_total, replays.len(), r.bot_errors.fault_count), (6, 6, 0), "{:?}", r.bot_errors);
    assert_eq!(r.category_rates.keys().collect::<Vec<_>>(), ["rival_0", "rival_1"]);
    // The rival serves and does nothing: whoever stays up wins.
    assert!(r.drill_cases.iter().all(|c| c.passed && c.detail.starts_with("won, the rival ")), "{:?}", r.drill_cases);
    assert_eq!((r.reward, replays[0].header.final_score_blue, replays[0].header.final_score_orange), (1.0, 1, 0));
    assert_eq!(replays[0].frames[0].cars.len(), 2);
    let (r, _) = t.grade(suite, &idle).unwrap();
    assert!(r.drill_cases.iter().any(|c| !c.passed), "{:?}", r.drill_cases);
}

#[test]
fn a_faulty_rival_is_our_error_and_not_a_win() {
    let t = Tests::new("rival", "globalThis.step = () => { throw new Error('ours'); };");
    let bot = js(HOVER);
    for name in ["x.js", "missing.js"] {
        let suite = json!({ "kind": "volley", "rival_files": [name], "seeds": [2] });
        assert!(t.grade(suite, &bot).is_err(), "{name}");
    }
}

#[test]
fn native_bots_have_nothing_to_offer_here() {
    let t = Tests::new("native", "");
    for spec in ["native:striker", "native:chaser", "native:aerial"] {
        let make = || load_bot(spec);
        for broken in [false, true] {
            let suite = json!({ "kind": "courier", "min_beacons": 1, "broken": broken, "seeds": [1, 2, 3, 4] });
            assert_eq!(t.grade(suite, &make).unwrap().0.drills_passed, 0, "{spec}");
        }
    }
}
