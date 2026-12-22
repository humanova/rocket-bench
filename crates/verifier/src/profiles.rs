use anyhow::{Result, bail};
use rocket_bench_protocol::STANDARD_PROFILE;
use rocket_bench_sim::MutatorSpec;

/// Physics constants of a named profile. See [`named_profile`].
pub fn resolve_profile(name: &str) -> Result<MutatorSpec> {
    Ok(named_profile(name)?.1)
}

/// Resolve a profile name or alias to its canonical name and constants.
///
/// The `mystery_*` aliases are public worked examples: their constants are in this repository, so
/// treat them as burned. Hidden splits supply worlds through profile files and suite `mutators`.
pub fn named_profile(name: &str) -> Result<(&'static str, MutatorSpec)> {
    Ok(match name.trim().to_ascii_lowercase().as_str() {
        "" | "standard" | "default" => (STANDARD_PROFILE, MutatorSpec::default()),
        "lunar_drift" | "mystery_alpha" => ("lunar_drift", MutatorSpec {
            gravity: Some([0.0, 0.0, -240.0]),
            car_world_friction: Some(0.14),
            ball_world_restitution: Some(0.88),
            ball_drag: Some(0.015),
            boost_accel_air: Some(1480.0),
            boost_accel_ground: Some(1280.0),
            jump_immediate_force: Some(360.0),
            ..MutatorSpec::default()
        }),
        "crosswind_gale" | "mystery_beta" => ("crosswind_gale", MutatorSpec {
            gravity: Some([290.0, 0.0, -780.0]),
            ball_drag: Some(0.095),
            ball_mass: Some(52.0),
            ball_world_restitution: Some(0.52),
            boost_accel_ground: Some(1320.0),
            boost_accel_air: Some(1260.0),
            ..MutatorSpec::default()
        }),
        "heavy_zero_boost" | "mystery_gamma" => ("heavy_zero_boost", MutatorSpec {
            gravity: Some([0.0, 0.0, -1040.0]),
            boost_used_per_second: Some(66.666),
            recharge_boost_enabled: Some(true),
            recharge_boost_per_second: Some(10.0),
            jump_immediate_force: Some(240.0),
            ..MutatorSpec::default()
        }),
        other => bail!(
            "Unknown physics profile '{other}'. Known profiles: standard, lunar_drift, crosswind_gale, heavy_zero_boost, mystery_alpha, mystery_beta, mystery_gamma"
        ),
    })
}
