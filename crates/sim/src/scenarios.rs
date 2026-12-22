//! Named calibration scenarios, the trajectory report format, and public practice drills.

use crate::mutators::MutatorSpec;
use crate::rollout::{DT, DrillGoal, DrillSpec, Sample, StartState, run_rollout};
use anyhow::{Result, bail};
use rocket_bench_protocol::{BotController, BotErrorLog};
use serde::{Deserialize, Serialize};
use std::f32::consts::FRAC_PI_2;

pub const SCENARIOS: &[(&str, &str)] = &[
    ("ball_drop", "ball dropped from z=1450; car parked out of the way"),
    ("ball_launch", "ball thrown sideways at 1420 uu/s; car parked out of the way"),
    ("car_aerial_thrust", "car starts level in mid-air at z=720 facing +Y with 100 boost"),
    ("car_ground_drive", "car starts at rest on the turf facing +Y with 100 boost"),
    ("free_sandbox", "car behind a slowly rising ball in open field"),
];

pub const MIN_PROBE_SECS: f32 = 0.5;
pub const MAX_PROBE_SECS: f32 = 6.0;

/// Start state for a named calibration scenario.
pub fn scenario_start(name: &str) -> Result<StartState> {
    let (car_pos, car_vel, ball_pos, ball_vel) = match name.trim().to_ascii_lowercase().as_str() {
        // The initial -5 uu/s wakes the ball's rigid body on tick 0.
        "ball_drop" => ([0.0, -3600.0, 17.0], [0.0; 3], [0.0, 0.0, 1450.0], [0.0, 0.0, -5.0]),
        "ball_launch" => (
            [0.0, -3600.0, 17.0],
            [0.0; 3],
            [-1800.0, 0.0, 950.0],
            [1350.0, 450.0, 260.0],
        ),
        "car_aerial_thrust" => ([0.0, -1600.0, 720.0], [0.0; 3], [2800.0, 3200.0, 93.15], [0.0; 3]),
        "car_ground_drive" => ([0.0, -2400.0, 17.0], [0.0; 3], [2800.0, 3200.0, 93.15], [0.0; 3]),
        "free_sandbox" => (
            [0.0, -2000.0, 17.0],
            [0.0, 200.0, 0.0],
            [0.0, 600.0, 480.0],
            [120.0, 100.0, 120.0],
        ),
        other => {
            let names: Vec<_> = SCENARIOS.iter().map(|(n, _)| *n).collect();
            bail!("Unknown scenario '{other}'. Available: {}", names.join(", "))
        }
    };
    Ok(StartState {
        car_pos,
        car_yaw: FRAC_PI_2,
        car_vel,
        car_boost: 100.0,
        ball_pos,
        ball_vel,
    })
}

/// Trajectory of one rollout. Never discloses the physics constants behind it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrajectoryReport {
    pub scenario: String,
    pub dt: f32,
    pub touches: u32,
    pub scored: bool,
    /// Every exception, timeout or malformed output your bot produced.
    pub bot_errors: BotErrorLog,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
    pub samples: Vec<Sample>,
}

/// Roll out a scenario and report the full 30 Hz trajectory.
pub fn run_trajectory(
    world: &MutatorSpec,
    label: &str,
    start: &StartState,
    secs: f32,
    bot: &mut dyn BotController,
) -> Result<TrajectoryReport> {
    let roll = run_rollout(world, start, secs, None, bot)?;
    let mut warnings = Vec::new();
    if roll.errors.fault_count > 0 {
        warnings.push(format!(
            "bot faulted on {} call(s); the car idled on those ticks (see bot_errors)",
            roll.errors.fault_count
        ));
    }
    Ok(TrajectoryReport {
        scenario: label.to_string(),
        dt: DT,
        touches: roll.touches,
        scored: roll.goal.is_some(),
        bot_errors: roll.errors,
        warnings,
        samples: roll.samples,
    })
}

/// Public practice drills. Same goal types as the graded suites, different start states.
pub fn practice_drills() -> Vec<DrillSpec> {
    use DrillGoal::*;
    type Row = (&'static str, &'static str, f32, [f32; 3], f32, [f32; 3], f32, [f32; 3], [f32; 3], DrillGoal);
    let rows: [Row; 12] = [
        ("open_net", "practice_open_straight", 7.0, [150.0, -1500.0, 17.0], FRAC_PI_2, [0.0; 3], 70.0, [150.0, 900.0, 93.15], [0.0; 3], ScoreOrange),
        ("open_net", "practice_open_left", 7.5, [-1900.0, 300.0, 17.0], 1.1, [200.0, 300.0, 0.0], 80.0, [-800.0, 2000.0, 93.15], [0.0; 3], ScoreOrange),
        ("open_net", "practice_open_right", 7.5, [1700.0, 200.0, 17.0], 2.0, [-150.0, 300.0, 0.0], 80.0, [750.0, 1900.0, 93.15], [0.0; 3], ScoreOrange),
        ("moving_intercept", "practice_roll_across", 8.0, [0.0, -300.0, 17.0], FRAC_PI_2, [0.0, 400.0, 0.0], 100.0, [1500.0, 1900.0, 100.0], [-500.0, 80.0, 0.0], ScoreOrange),
        ("moving_intercept", "practice_bounce_ahead", 8.0, [200.0, -900.0, 17.0], FRAC_PI_2, [0.0, 400.0, 0.0], 100.0, [100.0, 1500.0, 600.0], [0.0, 200.0, 0.0], ScoreOrange),
        ("moving_intercept", "practice_roll_away", 8.0, [-400.0, -200.0, 17.0], FRAC_PI_2, [0.0, 500.0, 0.0], 100.0, [-300.0, 1100.0, 93.15], [100.0, 500.0, 0.0], ScoreOrange),
        ("goalkeeper", "practice_save_straight", 5.0, [-200.0, -4600.0, 17.0], FRAC_PI_2, [0.0; 3], 100.0, [100.0, -1000.0, 120.0], [-20.0, -1500.0, 60.0], SaveBlue),
        ("goalkeeper", "practice_save_from_left", 5.0, [-650.0, -4600.0, 17.0], FRAC_PI_2, [0.0; 3], 100.0, [-1500.0, -1200.0, 150.0], [560.0, -1350.0, 80.0], SaveBlue),
        ("goalkeeper", "practice_save_from_right", 5.0, [750.0, -4550.0, 17.0], FRAC_PI_2, [0.0; 3], 100.0, [1500.0, -1100.0, 150.0], [-560.0, -1400.0, 80.0], SaveBlue),
        ("aerial", "practice_aerial_center", 6.0, [0.0, -1700.0, 17.0], FRAC_PI_2, [0.0, 600.0, 0.0], 100.0, [0.0, 500.0, 700.0], [0.0, 40.0, 420.0], AerialTouch { min_z: 420.0 }),
        ("aerial", "practice_aerial_left", 6.0, [0.0, -1600.0, 17.0], 1.75, [0.0, 600.0, 0.0], 100.0, [-420.0, 700.0, 650.0], [30.0, 50.0, 480.0], AerialTouch { min_z: 420.0 }),
        ("aerial", "practice_aerial_right", 6.0, [100.0, -1500.0, 17.0], 1.4, [0.0, 600.0, 0.0], 100.0, [520.0, 650.0, 650.0], [-60.0, 60.0, 500.0], AerialTouch { min_z: 420.0 }),
    ];
    rows.into_iter()
        .map(|(category, name, max_secs, car_pos, car_yaw, car_vel, car_boost, ball_pos, ball_vel, goal)| DrillSpec {
            category: category.into(),
            name: name.into(),
            max_secs,
            start: StartState { car_pos, car_yaw, car_vel, car_boost, ball_pos, ball_vel },
            goal,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rollout::{IdleBot, run_drill};

    #[test]
    fn every_listed_scenario_resolves() {
        for (name, _) in SCENARIOS {
            scenario_start(name).unwrap();
        }
        let err = scenario_start("nope").unwrap_err().to_string();
        assert!(err.contains("ball_drop") && err.contains("free_sandbox"), "{err}");
    }

    #[test]
    fn an_idle_car_fails_every_practice_drill() {
        for d in practice_drills() {
            let (case, _) = run_drill(&MutatorSpec::default(), &d, &mut IdleBot).unwrap();
            assert!(!case.passed, "{}: {}", d.name, case.detail);
            if d.goal == DrillGoal::SaveBlue {
                assert!(case.detail.starts_with("Conceded"), "{} is not on target: {}", d.name, case.detail);
            }
        }
    }

    #[test]
    fn free_fall_matches_the_requested_gravity() {
        let mut world = MutatorSpec::default();
        world.set_named("gravity_z", -300.0).unwrap();
        world.set_named("ball_drag", 0.0).unwrap();
        let start = scenario_start("ball_drop").unwrap();
        let r = run_trajectory(&world, "ball_drop", &start, 1.0, &mut IdleBot).unwrap();
        assert_eq!(r.samples.len(), 31);
        let (a, b) = (&r.samples[3], &r.samples[27]);
        let g = (b.ball_vel[2] - a.ball_vel[2]) / (b.t - a.t);
        assert!((g + 300.0).abs() < 1.0, "measured {g}");
    }
}
