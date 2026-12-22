use anyhow::Result;
use rocket_bench_protocol::{BotController, GauntletCategories, GauntletReport};
use rocket_bench_sim::{DrillGoal, DrillSpec, MutatorSpec, StartState, run_drill};
use std::f32::consts::FRAC_PI_2;

/// The 20 graded drills of the standard-physics Solo Calibration Gauntlet.
pub fn gauntlet_drills() -> Vec<DrillSpec> {
    use DrillGoal::*;
    type Row = (&'static str, &'static str, f32, [f32; 3], f32, [f32; 3], f32, [f32; 3], [f32; 3], DrillGoal);
    #[rustfmt::skip]
    let rows: [Row; 20] = [
        // category, name, max_secs, car_pos, car_yaw, car_vel, car_boost, ball_pos, ball_vel, goal
        ("open_net", "center_kickoff_strike", 6.0, [0.0, -2048.0, 17.0], FRAC_PI_2, [0.0, 0.0, 0.0], 50.0, [0.0, 0.0, 93.15], [0.0, 0.0, 0.0], ScoreOrange),
        ("open_net", "diagonal_left_finish", 6.5, [-1600.0, 600.0, 17.0], FRAC_PI_2 - 0.35, [400.0, 500.0, 0.0], 60.0, [-400.0, 2200.0, 93.15], [0.0, 0.0, 0.0], ScoreOrange),
        ("open_net", "diagonal_right_finish", 6.5, [1600.0, 600.0, 17.0], FRAC_PI_2 + 0.35, [-400.0, 500.0, 0.0], 60.0, [400.0, 2200.0, 93.15], [0.0, 0.0, 0.0], ScoreOrange),
        ("open_net", "long_clear_shot", 7.0, [0.0, -3400.0, 17.0], FRAC_PI_2, [0.0, 600.0, 0.0], 100.0, [0.0, -1400.0, 93.15], [0.0, 200.0, 0.0], ScoreOrange),
        ("open_net", "sharp_angle_tap", 7.0, [-1800.0, 2200.0, 17.0], 0.4, [300.0, 300.0, 0.0], 80.0, [-650.0, 3600.0, 93.15], [0.0, 0.0, 0.0], ScoreOrange),
        ("moving_intercept", "cross_field_roll_left", 7.5, [400.0, 200.0, 17.0], FRAC_PI_2, [0.0, 500.0, 0.0], 80.0, [-1900.0, 2200.0, 93.15], [900.0, 120.0, 0.0], ScoreOrange),
        ("moving_intercept", "cross_field_roll_right", 7.5, [-400.0, 200.0, 17.0], FRAC_PI_2, [0.0, 500.0, 0.0], 80.0, [1900.0, 2200.0, 93.15], [-900.0, 120.0, 0.0], ScoreOrange),
        ("moving_intercept", "bouncing_mid_volley", 7.5, [0.0, -600.0, 17.0], FRAC_PI_2, [0.0, 600.0, 0.0], 100.0, [0.0, 1600.0, 420.0], [0.0, 280.0, 200.0], ScoreOrange),
        ("moving_intercept", "backboard_rebound", 8.0, [-500.0, 1200.0, 17.0], FRAC_PI_2, [0.0, 400.0, 0.0], 100.0, [1700.0, 3900.0, 350.0], [-350.0, 1400.0, 180.0], ScoreOrange),
        ("moving_intercept", "corner_roll_center", 8.0, [200.0, 1000.0, 17.0], FRAC_PI_2, [0.0, 400.0, 0.0], 100.0, [-2900.0, 3200.0, 120.0], [900.0, 1100.0, 0.0], ScoreOrange),
        ("goalkeeper", "low_center_shot", 4.0, [-700.0, -4700.0, 17.0], 0.25, [0.0, 0.0, 0.0], 60.0, [0.0, -1400.0, 100.0], [0.0, -1700.0, 50.0], SaveBlue),
        ("goalkeeper", "fast_left_corner_shot", 4.0, [450.0, -4750.0, 17.0], std::f32::consts::PI - 0.2, [0.0, 0.0, 0.0], 80.0, [200.0, -1200.0, 110.0], [-350.0, -1700.0, 120.0], SaveBlue),
        ("goalkeeper", "fast_right_corner_shot", 4.0, [-450.0, -4750.0, 17.0], 0.2, [0.0, 0.0, 0.0], 80.0, [-200.0, -1200.0, 110.0], [350.0, -1700.0, 120.0], SaveBlue),
        ("goalkeeper", "shadow_retreat_save", 4.5, [300.0, -2500.0, 17.0], -FRAC_PI_2, [0.0, -600.0, 0.0], 80.0, [-150.0, -900.0, 140.0], [80.0, -1500.0, 180.0], SaveBlue),
        ("goalkeeper", "high_lob_save", 4.5, [0.0, -4700.0, 17.0], FRAC_PI_2, [0.0, 0.0, 0.0], 100.0, [0.0, -1500.0, 500.0], [0.0, -1350.0, 560.0], SaveBlue),
        ("aerial", "mid_height_hover", 4.5, [0.0, -1400.0, 17.0], FRAC_PI_2, [0.0, 500.0, 0.0], 100.0, [0.0, 800.0, 540.0], [0.0, 0.0, 480.0], AerialTouch { min_z: 340.0 }),
        ("aerial", "high_center_pop", 5.0, [0.0, -1800.0, 17.0], FRAC_PI_2, [0.0, 600.0, 0.0], 100.0, [0.0, 1000.0, 760.0], [0.0, 100.0, 560.0], AerialTouch { min_z: 450.0 }),
        ("aerial", "angled_aerial_left", 5.0, [600.0, -1500.0, 17.0], FRAC_PI_2 + 0.3, [-200.0, 500.0, 0.0], 100.0, [-600.0, 900.0, 640.0], [180.0, 80.0, 500.0], AerialTouch { min_z: 400.0 }),
        ("aerial", "fast_cross_aerial", 5.0, [-500.0, -1400.0, 17.0], FRAC_PI_2 - 0.2, [200.0, 600.0, 0.0], 100.0, [1200.0, 1100.0, 620.0], [-700.0, 0.0, 540.0], AerialTouch { min_z: 400.0 }),
        ("aerial", "ceiling_drop_intercept", 5.5, [0.0, -2000.0, 17.0], FRAC_PI_2, [0.0, 700.0, 0.0], 100.0, [0.0, 1300.0, 1150.0], [0.0, 0.0, 350.0], AerialTouch { min_z: 550.0 }),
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

/// Run the 20-case Solo Calibration Gauntlet under standard physics.
pub fn run_gauntlet(bot: &mut dyn BotController) -> Result<GauntletReport> {
    run_gauntlet_with_mutators(bot, &MutatorSpec::default())
}

/// Run the 20-case Solo Calibration Gauntlet under custom physics.
pub fn run_gauntlet_with_mutators(
    bot: &mut dyn BotController,
    mutators: &MutatorSpec,
) -> Result<GauntletReport> {
    let mut cases = Vec::new();
    let (mut step_us, mut steps) = (0.0_f64, 0_u64);
    for drill in gauntlet_drills() {
        let (case, roll) = run_drill(mutators, &drill, bot)?;
        step_us += roll.step_us_total;
        steps += u64::from(roll.steps);
        cases.push(case);
    }

    let pct = |cat: Option<&str>| -> f32 {
        let of_cat = || cases.iter().filter(|c| cat.is_none_or(|k| c.category == k));
        100.0 * of_cat().filter(|c| c.passed).count() as f32 / of_cat().count().max(1) as f32
    };
    Ok(GauntletReport {
        bot_id: bot.id().to_string(),
        runtime: bot.runtime_kind().to_string(),
        total_score: pct(None),
        passed: cases.iter().filter(|c| c.passed).count(),
        total: cases.len(),
        avg_step_us: (step_us / steps.max(1) as f64) as f32,
        categories: GauntletCategories {
            open_net: pct(Some("open_net")),
            moving_intercept: pct(Some("moving_intercept")),
            goalkeeper: pct(Some("goalkeeper")),
            aerial: pct(Some("aerial")),
        },
        cases,
    })
}
