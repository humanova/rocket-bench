//! Regression tests for submissions that used to score without earning it.

use rocket_bench_protocol::{
    BotController, BotFault, BotObservation, BotStepOutput, EventKind, MatchMeta, Team,
};
use rocket_bench_runtime::{JsBot, load_bot};
use rocket_bench_sim::{BotSlot, IdleBot, MatchConfig, run_match};
use rocket_bench_verifier::suite::GameResult;
use rocket_bench_verifier::{
    CarFloors, MatchSeriesSpec, ScenarioSuiteSpec, SuiteEvalReport, run_scenario_suite,
};

/// Plays like `native:striker` until its team is ahead, then "crashes" to end the match.
struct CrashWhenAhead(Box<dyn BotController>);

impl BotController for CrashWhenAhead {
    fn id(&self) -> &str {
        "crash-when-ahead"
    }
    fn runtime_kind(&self) -> &str {
        "test"
    }
    fn reset(&mut self, meta: &MatchMeta) -> Result<(), BotFault> {
        self.0.reset(meta)
    }
    fn step(&mut self, obs: &BotObservation) -> Result<BotStepOutput, BotFault> {
        if obs.score_blue > obs.score_orange {
            return Err(BotFault { kind: "runtime_error".into(), message: "oops".into() });
        }
        self.0.step(obs)
    }
}

const DURATION: f32 = 60.0;

/// Seeds in which `native:striker` leads idle cars with plenty of time left on the clock.
fn seeds_with_an_early_lead(n: usize) -> Vec<u64> {
    let early = |&seed: &u64| {
        let mut slots = Vec::new();
        for _ in 0..3 {
            slots.push(BotSlot { team: Team::Blue, controller: striker() });
        }
        for _ in 0..3 {
            slots.push(BotSlot { team: Team::Orange, controller: Box::new(IdleBot) });
        }
        let cfg = MatchConfig { duration_secs: DURATION, seed, ..Default::default() };
        let events = run_match(&cfg, slots, |_, _, _| {}).unwrap().events;
        let first = events.iter().find(|e| e.kind == EventKind::Goal);
        first.is_some_and(|g| g.team == Some(Team::Blue) && g.time < DURATION - 8.0)
    };
    let seeds: Vec<u64> = (1..30).filter(early).take(n).collect();
    assert_eq!(seeds.len(), n);
    seeds
}

fn series_with(seeds: Vec<u64>, min_wins: usize, car_floors: Option<CarFloors>) -> ScenarioSuiteSpec {
    serde_json::from_value(serde_json::json!({
        "suite_id": "test",
        "match_series": MatchSeriesSpec {
            opponent: "idle".into(),
            team_size: 3,
            duration_secs: DURATION,
            seeds,
            min_wins,
            min_goal_diff: 1,
            max_double_commit_pct: None,
            min_avg_boost: None,
            min_total_aerial_or_saves: None,
            car_floors,
        },
    }))
    .unwrap()
}

fn series(min_wins: usize, car_floors: Option<CarFloors>) -> ScenarioSuiteSpec {
    series_with(vec![1, 2], min_wins, car_floors)
}

fn grade(
    suite: &ScenarioSuiteSpec,
    mut bot: impl FnMut(usize) -> anyhow::Result<Box<dyn BotController>>,
) -> SuiteEvalReport {
    run_scenario_suite(suite, &mut bot, |_| Ok(Box::new(IdleBot)), None).unwrap()
}

fn striker() -> Box<dyn BotController> {
    load_bot("native:striker").unwrap()
}

#[test]
fn crashing_while_ahead_is_a_loss() {
    let suite = series_with(seeds_with_an_early_lead(2), 1, None);
    let honest = grade(&suite, |_| Ok(striker()));
    let ms = honest.match_series.as_ref().unwrap();
    assert!(honest.passed && ms.wins == 2, "baseline must beat idle cars: {:?}", honest.failure_reasons);

    let cheat = grade(&suite, |_| Ok(Box::new(CrashWhenAhead(striker()))));
    let ms = cheat.match_series.as_ref().unwrap();
    assert_eq!((cheat.reward, ms.wins, ms.losses, ms.forfeits), (0.0, 0, 2, 2));
    assert!(ms.games.iter().all(|g| g.goals_for > g.goals_against), "it really was ahead");
    assert!(ms.games.iter().all(|g| g.forfeited && g.result == GameResult::Loss));
    assert_eq!(ms.goal_diff, -6, "forfeits are scored 0-3");
    assert!(cheat.bot_errors.fault_count >= 90);
    assert!(cheat.bot_errors.messages.iter().any(|m| m.contains("oops")));
}

#[test]
fn forfeits_decide_the_recorded_winner() {
    let mut slots: Vec<BotSlot> = Vec::new();
    for _ in 0..3 {
        slots.push(BotSlot { team: Team::Blue, controller: Box::new(CrashWhenAhead(striker())) });
    }
    for _ in 0..3 {
        slots.push(BotSlot { team: Team::Orange, controller: Box::new(IdleBot) });
    }
    let seed = seeds_with_an_early_lead(1)[0];
    let cfg = MatchConfig { duration_secs: DURATION, seed, ..Default::default() };
    let h = run_match(&cfg, slots, |_, _, _| {}).unwrap().header;
    assert!(h.final_score_blue > h.final_score_orange);
    assert_eq!((h.winner, h.forfeited_by), (Some(Team::Orange), Some(Team::Blue)));
}

#[test]
fn one_attacker_with_idle_teammates_fails_only_the_participation_floors() {
    let floors = CarFloors { min_touches: 1.0, min_avg_speed: 200.0, min_cells_visited: 6.0 };
    let squad = |car| -> anyhow::Result<Box<dyn BotController>> {
        Ok(if car == 0 { striker() } else { Box::new(IdleBot) })
    };
    let without = grade(&series(1, None), squad);
    assert!(without.passed, "parked teammates used to go unnoticed: {:?}", without.failure_reasons);

    let with = grade(&series(1, Some(floors)), squad);
    assert_eq!(with.reward, 0.0);
    assert_eq!(with.failure_reasons.len(), 2, "{:?}", with.failure_reasons);
    assert!(with.failure_reasons.iter().all(|r| r.contains("not participating")));
}

#[test]
fn unloadable_submissions_are_a_graded_zero_with_a_reason() {
    let suite = series(1, None);
    for (src, why) in [
        ("var RocketBotModule = {{{", "SyntaxError"),
        ("throw new Error('boom');", "boom"),
        ("var RocketBotModule = { bot: {} };", "missing export"),
    ] {
        let r = grade(&suite, |_| Ok(Box::new(JsBot::from_source("sub".into(), src)?)));
        assert_eq!((r.reward, r.partial_score, r.passed), (0.0, 0.0, false));
        let reason = r.load_error.as_deref().unwrap();
        assert!(reason.contains(why), "{reason}");
        assert_eq!(r.numeric_metrics()["load_failed"], 1.0);
    }
}

#[test]
fn one_unloadable_car_is_a_graded_zero_too() {
    for broken in 0..3 {
        let r = grade(&series(1, None), |car| {
            Ok(if car == broken { Box::new(JsBot::from_source("sub".into(), "boom();")?) } else { striker() })
        });
        assert_eq!((r.reward, r.passed), (0.0, false), "car {broken}");
        assert!(r.load_error.unwrap().contains("boom"), "car {broken}");
        assert!(r.match_series.is_none(), "car {broken}");
    }
}

#[test]
fn a_replay_says_who_drove_each_car() {
    let slots = [(Team::Blue, "native:striker"), (Team::Blue, "native:goalkeeper"), (Team::Orange, "native:aerial")]
        .map(|(team, spec)| BotSlot { team, controller: load_bot(spec).unwrap() });
    let cfg = MatchConfig { duration_secs: 1.0, max_overtime_secs: 0.0, ..Default::default() };
    let replay = run_match(&cfg, slots.into(), |live, _, _| assert_eq!(live.controllers.len(), 3)).unwrap();
    let h = &replay.header;
    assert_eq!((h.blue_bot.as_str(), h.orange_bot.as_str()), ("native:striker + native:goalkeeper", "native:aerial"));
    // Entry by entry the cars of the frames.
    for (who, car) in h.controllers.iter().zip(&replay.frames[0].cars) {
        assert_eq!((who.car_id, who.team), (car.id, car.team));
    }
    assert_eq!(h.controllers[1].bot, "native:goalkeeper");
}

#[test]
fn reward_metrics_are_always_finite_numbers() {
    // Harbor raises an infrastructure error if reward.json contains anything else.
    let scored = grade(&series(1, None), |_| Ok(Box::new(IdleBot)));
    let rejected = SuiteEvalReport::rejected("s", "b", "why".into());
    for r in [scored, rejected] {
        let m = r.numeric_metrics();
        assert_eq!(m["reward"], 0.0);
        assert!(m.values().all(|v| v.as_f64().is_some_and(f64::is_finite)), "{m:?}");
    }
}

#[test]
fn matches_replay_identically_and_ids_come_from_the_seed() {
    let play = |seed| {
        let mut slots = Vec::new();
        for (team, spec) in [(Team::Blue, "native:chaser"), (Team::Orange, "native:chaser")] {
            for _ in 0..3 {
                slots.push(BotSlot { team, controller: load_bot(spec).unwrap() });
            }
        }
        let cfg = MatchConfig { duration_secs: 30.0, seed, ..Default::default() };
        let r = run_match(&cfg, slots, |_, _, _| {}).unwrap();
        (r.header.match_id.clone(), serde_json::to_string(&r.frames).unwrap())
    };
    let first = play(5);
    for _ in 0..3 {
        // Shift the heap so that cars land on different addresses.
        std::mem::forget(vec![0_u8; 12_345]);
        assert!(play(5) == first, "same seed must replay bit for bit");
    }
    let other = play(6);
    assert!(other.0 != first.0 && other.1 != first.1);
}

/// Records what it is told about the match.
struct MetaSpy(std::rc::Rc<std::cell::RefCell<Vec<MatchMeta>>>);

impl BotController for MetaSpy {
    fn id(&self) -> &str {
        "spy"
    }
    fn runtime_kind(&self) -> &str {
        "test"
    }
    fn reset(&mut self, meta: &MatchMeta) -> Result<(), BotFault> {
        self.0.borrow_mut().push(meta.clone());
        Ok(())
    }
    fn step(&mut self, _: &BotObservation) -> Result<BotStepOutput, BotFault> {
        Ok(Default::default())
    }
}

#[test]
fn graded_runs_reveal_neither_drill_nor_opponent() {
    let seen = std::rc::Rc::new(std::cell::RefCell::new(Vec::new()));
    let suite: ScenarioSuiteSpec = serde_json::from_value(serde_json::json!({
        "suite_id": "s", "use_standard_gauntlet": true,
        "match_series": series(1, None).match_series,
    }))
    .unwrap();
    let names: Vec<String> = suite.all_drills().into_iter().flat_map(|d| [d.name, d.category]).collect();
    assert_eq!(names.len(), 40);
    let handle = seen.clone();
    run_scenario_suite(&suite, |_| Ok(Box::new(MetaSpy(handle.clone()))), |_| Ok(Box::new(IdleBot)), None).unwrap();

    let metas = seen.borrow();
    assert_eq!(metas.len(), 20 + 2 * 3);
    for m in metas.iter() {
        assert!(m.mode == "drill" || m.mode == "match", "{}", m.mode);
        let json = serde_json::to_string(m).unwrap();
        assert!(!names.iter().any(|n| json.contains(n.as_str())), "{json}");
    }
}
