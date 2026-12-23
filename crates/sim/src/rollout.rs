//! Single-car rollouts: the one loop behind probes, practice simulation and graded drills.

use crate::arena_mesh::ensure_rocketsim_initialized;
use crate::convert::{ball_snapshot, controls_to_rs, extract_pads, snapshot_cars, vec3_to_arr};
use crate::mutators::{MutatorSpec, apply_mutators};
use crate::stepper::Stepper;
use anyhow::{Result, ensure};
use rocket_bench_protocol::{
    BOT_HZ, BotController, BotErrorLog, BotObservation, CarControls, GauntletCaseResult, MatchMeta,
    TICKS_PER_BOT_STEP, Team, deterministic_match_id,
};
use rocketsim_rs::{
    math::{Angle, Vec3},
    sim::{Arena, BallState, CarState},
};
use serde::{Deserialize, Serialize};
use std::time::Instant;

/// Seconds between bot ticks.
pub const DT: f32 = 1.0 / BOT_HZ as f32;

/// `meta.mode` for every single-car rollout. Deliberately opaque: a bot must not be able to tell
/// which drill, or which kind of run, it is in.
pub const DRILL_MODE: &str = "drill";

/// Initial car and ball state (Blue car, attacking +Y).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StartState {
    pub car_pos: [f32; 3],
    /// Heading in radians; pi/2 faces +Y (the Orange goal).
    pub car_yaw: f32,
    pub car_vel: [f32; 3],
    pub car_boost: f32,
    pub ball_pos: [f32; 3],
    pub ball_vel: [f32; 3],
}

impl StartState {
    fn is_finite(&self) -> bool {
        [self.car_pos, self.car_vel, self.ball_pos, self.ball_vel]
            .iter()
            .flatten()
            .chain([&self.car_yaw, &self.car_boost])
            .all(|v| v.is_finite())
    }

    /// Seed derived from the state itself, so it is stable but carries no drill index.
    fn seed(&self) -> u64 {
        let mut h = 0xcbf2_9ce4_8422_2325_u64;
        let all = [self.car_pos, self.car_vel, self.ball_pos, self.ball_vel];
        for v in all.iter().flatten().chain([&self.car_yaw, &self.car_boost]) {
            h = (h ^ u64::from(v.to_bits())).wrapping_mul(0x0000_0100_0000_01b3);
        }
        // Keep it exactly representable as a JavaScript number.
        (h ^ (h >> 32)) & 0xffff_ffff
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DrillGoal {
    /// Put the ball in the Orange (+Y) goal, having touched it at least once.
    ScoreOrange,
    /// Touch the ball at least once and keep it out of the Blue (-Y) goal until time runs out.
    SaveBlue,
    /// Touch the ball while airborne with the ball centre at or above `min_z`.
    AerialTouch { min_z: f32 },
    /// Touch the ball with its centre at or above `min_z`.
    BallTouch { min_z: f32 },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DrillSpec {
    pub category: String,
    pub name: String,
    pub max_secs: f32,
    #[serde(flatten)]
    pub start: StartState,
    pub goal: DrillGoal,
}

/// One 30 Hz trajectory sample.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Sample {
    pub tick: u32,
    pub t: f32,
    pub ball_pos: [f32; 3],
    pub ball_vel: [f32; 3],
    pub car_pos: [f32; 3],
    pub car_vel: [f32; 3],
    pub car_forward: [f32; 3],
    pub car_boost: f32,
    pub car_on_ground: bool,
    /// The car touched the ball since the previous sample.
    pub touched_ball: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DrillOutcome {
    pub passed: bool,
    pub elapsed_secs: f32,
    pub detail: String,
}

#[derive(Debug, Clone, Default)]
pub struct Rollout {
    /// Trajectory including the initial state.
    pub samples: Vec<Sample>,
    pub touches: u32,
    /// Team that scored, and when, if the ball entered a goal.
    pub goal: Option<(Team, f32)>,
    /// Present when a [`DrillGoal`] was supplied.
    pub outcome: Option<DrillOutcome>,
    pub errors: BotErrorLog,
    pub steps: u32,
    pub step_us_total: f64,
}

/// Roll out `bot` from `start` for `max_secs`, stopping early once `goal` is decided.
pub fn run_rollout(
    world: &MutatorSpec,
    start: &StartState,
    max_secs: f32,
    goal: Option<DrillGoal>,
    bot: &mut dyn BotController,
) -> Result<Rollout> {
    ensure!(start.is_finite(), "start state contains a non-finite number");
    ensure!(
        max_secs.is_finite() && max_secs > 0.0,
        "duration must be a positive number of seconds"
    );
    ensure_rocketsim_initialized();

    let mut arena = Arena::default_standard();
    apply_mutators(arena.pin_mut(), world);
    let car_id = Stepper::add_car(arena.pin_mut(), Team::Blue);
    let roster = vec![(car_id, Team::Blue)];
    let mut stepper = Stepper::new(roster.clone(), start.seed(), world.car_max_speed);

    let v3 = |a: [f32; 3]| Vec3::new(a[0], a[1], a[2]);
    let cs = CarState {
        pos: v3(start.car_pos),
        vel: v3(start.car_vel),
        rot_mat: Angle { yaw: start.car_yaw, pitch: 0.0, roll: 0.0 }.to_rotmat(),
        boost: start.car_boost.clamp(0.0, 100.0),
        ..CarState::default()
    };
    arena.pin_mut().set_car(car_id, cs)?;
    arena.pin_mut().set_ball(BallState {
        pos: v3(start.ball_pos),
        vel: v3(start.ball_vel),
        ..BallState::default()
    });

    let mut out = Rollout::default();
    let seed = start.seed();
    let meta = MatchMeta {
        match_id: deterministic_match_id(seed, &[DRILL_MODE]),
        team: Team::Blue,
        car_id,
        bot_hz: BOT_HZ,
        mode: DRILL_MODE.to_string(),
        seed,
    };
    if let Err(fault) = bot.reset(&meta) {
        out.errors.record("reset", &fault);
    }

    let max_ticks = (max_secs * BOT_HZ as f32) as u32;
    out.samples.reserve(max_ticks as usize + 1);
    let mut prev_hit_tick = 0_u64;
    let mut touched = false;

    for tick in 0..=max_ticks {
        let ball = arena.pin_mut().get_ball();
        let car = arena.pin_mut().get_car(car_id);
        out.samples.push(Sample {
            tick,
            t: tick as f32 * DT,
            ball_pos: vec3_to_arr(ball.pos),
            ball_vel: vec3_to_arr(ball.vel),
            car_pos: vec3_to_arr(car.pos),
            car_vel: vec3_to_arr(car.vel),
            car_forward: vec3_to_arr(car.rot_mat.forward),
            car_boost: car.boost,
            car_on_ground: car.is_on_ground,
            touched_ball: touched,
        });
        if tick == max_ticks {
            break;
        }

        let cars = snapshot_cars(arena.pin_mut(), &roster);
        let (pads, _) = extract_pads(&arena);
        let obs = BotObservation {
            tick,
            time_remaining: (max_ticks - tick) as f32 * DT,
            is_overtime: false,
            is_kickoff_pause: false,
            score_blue: 0,
            score_orange: 0,
            my_car_id: car_id,
            my_team: Team::Blue,
            ball: ball_snapshot(&ball),
            cars,
            pads,
            beacons: Vec::new(),
            volley: None,
        };
        let t0 = Instant::now();
        let controls = bot.step(&obs).map(|o| o.controls).unwrap_or_else(|fault| {
            out.errors.record(format_args!("tick {tick}"), &fault);
            CarControls::default()
        });
        out.step_us_total += t0.elapsed().as_secs_f64() * 1e6;
        out.steps += 1;

        arena.pin_mut().set_car_controls(car_id, controls_to_rs(controls))?;
        stepper.step(arena.pin_mut(), TICKS_PER_BOT_STEP);

        let ball = arena.pin_mut().get_ball();
        let was_airborne = !car.is_on_ground;
        let car = arena.pin_mut().get_car(car_id);
        // Wheels count the ball itself as ground, so a car that meets it belly first reads as
        // grounded at the moment of contact. What matters is how it got there.
        let airborne = was_airborne || !car.is_on_ground;
        let elapsed = (tick + 1) as f32 * DT;

        touched = car.ball_hit_info.is_valid && car.ball_hit_info.tick_count_when_hit > prev_hit_tick;
        if touched {
            prev_hit_tick = car.ball_hit_info.tick_count_when_hit;
            out.touches += 1;
        }
        if out.goal.is_none() && arena.is_ball_scored() {
            let scorer = if ball.pos.y > 0.0 { Team::Blue } else { Team::Orange };
            out.goal = Some((scorer, elapsed));
        }

        let Some(goal) = goal else { continue };
        let decided = match (goal, out.goal) {
            (DrillGoal::ScoreOrange, Some((Team::Blue, _))) if out.touches > 0 => {
                Some((true, format!("Scored in {elapsed:.2}s")))
            }
            (DrillGoal::ScoreOrange, Some(_)) => {
                Some((false, format!("Goal at {elapsed:.2}s without scoring it")))
            }
            (DrillGoal::SaveBlue, Some((Team::Orange, _))) => {
                Some((false, format!("Conceded at {elapsed:.2}s")))
            }
            (DrillGoal::AerialTouch { min_z }, _)
                if touched && airborne && ball.pos.z >= min_z =>
            {
                Some((true, format!("Aerial hit at z={:.0} in {elapsed:.2}s", ball.pos.z)))
            }
            (DrillGoal::BallTouch { min_z }, _) if touched && ball.pos.z >= min_z => {
                Some((true, format!("Touch at z={:.0} in {elapsed:.2}s", ball.pos.z)))
            }
            _ => None,
        };
        if let Some((passed, detail)) = decided {
            out.outcome = Some(DrillOutcome { passed, elapsed_secs: elapsed, detail });
            break;
        }
    }

    if let (Some(goal), None) = (goal, &out.outcome) {
        let (passed, detail) = match goal {
            DrillGoal::SaveBlue if out.touches > 0 => (true, "Saved goal!".to_string()),
            DrillGoal::SaveBlue => (false, "No save: the car never touched the ball".to_string()),
            DrillGoal::ScoreOrange => (false, "Timed out before scoring".to_string()),
            DrillGoal::AerialTouch { min_z } => (false, format!("No aerial touch >= z={min_z:.0}")),
            DrillGoal::BallTouch { min_z } => (false, format!("No ball touch >= z={min_z:.0}")),
        };
        out.outcome = Some(DrillOutcome { passed, elapsed_secs: max_secs, detail });
    }
    if let Some(o) = &mut out.outcome {
        if let Some(first) = out.errors.messages.first() {
            o.detail = format!("{} (bot faulted {}x, first {first})", o.detail, out.errors.fault_count);
        }
    }
    Ok(out)
}

/// Run one pass/fail drill.
pub fn run_drill(
    world: &MutatorSpec,
    drill: &DrillSpec,
    bot: &mut dyn BotController,
) -> Result<(GauntletCaseResult, Rollout)> {
    let mut roll = run_rollout(world, &drill.start, drill.max_secs, Some(drill.goal), bot)?;
    let outcome = roll.outcome.take().expect("a goal always yields an outcome");
    let case = GauntletCaseResult {
        category: drill.category.clone(),
        name: drill.name.clone(),
        passed: outcome.passed,
        elapsed_secs: outcome.elapsed_secs,
        detail: outcome.detail,
    };
    Ok((case, roll))
}

/// A bot that never touches the controls.
pub struct IdleBot;

impl BotController for IdleBot {
    fn id(&self) -> &str {
        "idle"
    }
    fn runtime_kind(&self) -> &str {
        "native"
    }
    fn reset(&mut self, _: &MatchMeta) -> std::result::Result<(), rocket_bench_protocol::BotFault> {
        Ok(())
    }
    fn step(
        &mut self,
        _: &BotObservation,
    ) -> std::result::Result<rocket_bench_protocol::BotStepOutput, rocket_bench_protocol::BotFault> {
        Ok(Default::default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rocket_bench_protocol::{BotFault, BotStepOutput};
    use std::f32::consts::FRAC_PI_2;

    /// Test bot driven by a closure; records the metas it was reset with.
    struct FnBot<F> {
        step: F,
        metas: Vec<MatchMeta>,
    }
    fn fn_bot<F: FnMut(&BotObservation) -> std::result::Result<CarControls, BotFault>>(step: F) -> FnBot<F> {
        FnBot { step, metas: vec![] }
    }
    impl<F: FnMut(&BotObservation) -> std::result::Result<CarControls, BotFault>> BotController for FnBot<F> {
        fn id(&self) -> &str {
            "fn"
        }
        fn runtime_kind(&self) -> &str {
            "test"
        }
        fn reset(&mut self, meta: &MatchMeta) -> std::result::Result<(), BotFault> {
            self.metas.push(meta.clone());
            Ok(())
        }
        fn step(&mut self, obs: &BotObservation) -> std::result::Result<BotStepOutput, BotFault> {
            (self.step)(obs).map(|controls| BotStepOutput { controls, intent: None })
        }
    }

    fn drill(goal: DrillGoal, ball_pos: [f32; 3], ball_vel: [f32; 3]) -> DrillSpec {
        DrillSpec {
            category: "secret_category".into(),
            name: "secret_drill_name".into(),
            max_secs: 3.0,
            start: StartState {
                car_pos: [0.0, -4600.0, 17.0],
                car_yaw: FRAC_PI_2,
                car_vel: [0.0; 3],
                car_boost: 100.0,
                ball_pos,
                ball_vel,
            },
            goal,
        }
    }

    #[test]
    fn a_save_requires_a_touch() {
        let std = MutatorSpec::default();
        // Ball rolls harmlessly away from the Blue goal: nothing to save, so no free pass.
        let harmless = drill(DrillGoal::SaveBlue, [0.0, 0.0, 93.0], [0.0, 900.0, 0.0]);
        let (case, roll) = run_drill(&std, &harmless, &mut IdleBot).unwrap();
        assert_eq!(roll.touches, 0);
        assert!(!case.passed, "{}", case.detail);
        assert!(case.detail.contains("never touched"));

        // A shot straight at the parked car is blocked by it: touch + no goal = save.
        let blocked = drill(DrillGoal::SaveBlue, [0.0, -3000.0, 93.0], [0.0, -900.0, 0.0]);
        let (case, roll) = run_drill(&std, &blocked, &mut IdleBot).unwrap();
        assert!(roll.touches > 0);
        assert!(case.passed, "{}", case.detail);

        // Out of the car's reach: conceded.
        let conceded = drill(DrillGoal::SaveBlue, [600.0, -3000.0, 93.0], [0.0, -2000.0, 0.0]);
        let (case, _) = run_drill(&std, &conceded, &mut IdleBot).unwrap();
        assert!(!case.passed && case.detail.starts_with("Conceded"), "{}", case.detail);
    }

    #[test]
    fn a_goal_requires_a_touch() {
        let own = drill(DrillGoal::ScoreOrange, [0.0, 4000.0, 93.0], [0.0, 1500.0, 0.0]);
        let (case, _) = run_drill(&MutatorSpec::default(), &own, &mut IdleBot).unwrap();
        assert!(!case.passed, "a ball that rolls in by itself is nobody's goal: {}", case.detail);
    }

    #[test]
    fn belly_first_aerials_count() {
        // Pitch up under a rising ball so that the wheels meet it first. Whether the engine calls
        // that contact "grounded" depends on the exact angle, so try a range of approaches.
        let std = MutatorSpec::default();
        let pitch_up = || {
            fn_bot(|obs| {
                let c = &obs.cars[0];
                let pitch = ((1.0 - c.forward[2]) * 4.0 - c.ang_vel[0] * 0.9).clamp(-1.0, 1.0);
                Ok(CarControls { pitch, ..Default::default() })
            })
        };
        let mut called_grounded = 0;
        for step in 0..24 {
            let mut d = drill(DrillGoal::AerialTouch { min_z: 400.0 }, [0.0, 0.0, 800.0], [0.0, 0.0, 420.0]);
            d.start.car_pos = [0.0, -1500.0, 420.0 + 12.0 * step as f32];
            d.start.car_vel = [0.0, 1400.0, 600.0];
            let roll = run_rollout(&std, &d.start, d.max_secs, None, &mut pitch_up()).unwrap();
            let Some(hit) = roll.samples.iter().find(|s| s.touched_ball) else { continue };
            called_grounded += u32::from(hit.car_on_ground);
            let (case, _) = run_drill(&std, &d, &mut pitch_up()).unwrap();
            assert!(case.passed, "{} for contact {hit:?}", case.detail);
        }
        assert!(called_grounded > 0, "no approach reproduced a wheels-on-ball contact");

        // A grounded car under a low ball still does not qualify.
        let low = drill(DrillGoal::AerialTouch { min_z: 90.0 }, [0.0, -3000.0, 93.0], [0.0, -900.0, 0.0]);
        let (case, roll) = run_drill(&std, &low, &mut IdleBot).unwrap();
        assert!(roll.touches > 0 && !case.passed, "{}", case.detail);
    }

    #[test]
    fn bots_cannot_see_which_drill_they_are_in() {
        let mut bot = fn_bot(|_| Ok(CarControls::default()));
        let d = drill(DrillGoal::ScoreOrange, [0.0, 0.0, 93.0], [0.0; 3]);
        run_drill(&MutatorSpec::default(), &d, &mut bot).unwrap();
        run_drill(&MutatorSpec::default(), &d, &mut bot).unwrap();
        let [a, b] = &bot.metas[..] else { panic!() };
        assert_eq!(a.mode, "drill");
        assert_eq!((&a.match_id, a.seed), (&b.match_id, b.seed));
        let json = serde_json::to_string(a).unwrap();
        assert!(!json.contains("secret"), "{json}");
    }

    #[test]
    fn faults_are_reported_not_swallowed() {
        let mut bot = fn_bot(|obs| {
            if obs.tick >= 2 {
                Err(BotFault { kind: "runtime_error".into(), message: "boom".into() })
            } else {
                Ok(CarControls::default())
            }
        });
        let d = drill(DrillGoal::ScoreOrange, [0.0, 0.0, 93.0], [0.0; 3]);
        let (case, roll) = run_drill(&MutatorSpec::default(), &d, &mut bot).unwrap();
        assert_eq!(roll.errors.fault_count, 88);
        assert_eq!(roll.errors.messages, ["[tick 2] runtime_error: boom"]);
        assert!(case.detail.contains("boom"), "{}", case.detail);
    }

    #[test]
    fn rollouts_are_bit_identical() {
        let go = || {
            let mut bot = fn_bot(|obs| {
                Ok(CarControls { throttle: 1.0, boost: true, steer: (obs.tick as f32 * 0.1).sin(), ..Default::default() })
            });
            let d = drill(DrillGoal::ScoreOrange, [0.0, -3000.0, 93.0], [50.0, 0.0, 300.0]);
            run_drill(&MutatorSpec::default(), &d, &mut bot).unwrap().1.samples
        };
        assert_eq!(go(), go());
    }

    #[test]
    fn invalid_inputs_are_rejected() {
        let mut d = drill(DrillGoal::ScoreOrange, [0.0, f32::NAN, 93.0], [0.0; 3]);
        assert!(run_drill(&MutatorSpec::default(), &d, &mut IdleBot).is_err());
        d.start.ball_pos[1] = 0.0;
        d.max_secs = 0.0;
        assert!(run_drill(&MutatorSpec::default(), &d, &mut IdleBot).is_err());
    }
}
