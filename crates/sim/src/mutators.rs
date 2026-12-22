use crate::arena_mesh::ensure_rocketsim_initialized;
use anyhow::{Result, bail};
use rocketsim_rs::{math::Vec3, sim::Arena};
use serde::{Deserialize, Serialize};
use std::pin::Pin;

/// Declares every scalar physics constant once: `name: [min, max] "help"`.
///
/// The bounds only reject values that would break the engine (NaN, zero mass, ...).
macro_rules! physics_scalars {
    ($( $name:ident : [$min:expr, $max:expr] ),+ $(,)?) => {
        /// Serializable physics overrides applied on top of RocketSim's standard constants.
        #[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
        #[serde(deny_unknown_fields)]
        pub struct MutatorSpec {
            /// Full acceleration vector (uu/s^2); applies to the ball and all cars.
            #[serde(default, skip_serializing_if = "Option::is_none")]
            pub gravity: Option<[f32; 3]>,
            $(
                #[serde(default, skip_serializing_if = "Option::is_none")]
                pub $name: Option<f32>,
            )+
            /// Lower the car speed cap below the engine's fixed 2300 uu/s.
            #[serde(default, skip_serializing_if = "Option::is_none")]
            pub car_max_speed: Option<f32>,
            #[serde(default, skip_serializing_if = "Option::is_none")]
            pub unlimited_flips: Option<bool>,
            #[serde(default, skip_serializing_if = "Option::is_none")]
            pub unlimited_double_jumps: Option<bool>,
            #[serde(default, skip_serializing_if = "Option::is_none")]
            pub recharge_boost_enabled: Option<bool>,
        }

        /// Realized physics constants read back from a configured arena.
        #[derive(Debug, Clone, Serialize, Deserialize)]
        pub struct PhysicsConstants {
            pub gravity_x: f32,
            pub gravity_y: f32,
            pub gravity_z: f32,
            $( pub $name: f32, )+
            pub car_max_speed: f32,
        }

        impl MutatorSpec {
            /// Names accepted by [`MutatorSpec::set_named`] (identical to `physics_report.json`).
            pub const NAMES: &'static [&'static str] =
                &["gravity_x", "gravity_y", "gravity_z", $( stringify!($name), )+ "car_max_speed"];

            /// Set one constant by name, validating its range.
            pub fn set_named(&mut self, name: &str, value: f32) -> Result<()> {
                let check = |min: f32, max: f32| -> Result<f32> {
                    if !(min..=max).contains(&value) {
                        bail!("{name} = {value} is outside the supported range [{min}, {max}]");
                    }
                    Ok(value)
                };
                match name {
                    "gravity_x" => self.gravity_mut()[0] = check(-5000.0, 5000.0)?,
                    "gravity_y" => self.gravity_mut()[1] = check(-5000.0, 5000.0)?,
                    "gravity_z" => self.gravity_mut()[2] = check(-5000.0, 5000.0)?,
                    "ball_restitution" => return self.set_named("ball_world_restitution", value),
                    "car_max_speed" => self.car_max_speed = Some(check(1.0, CAR_MAX_SPEED)?),
                    $( stringify!($name) => self.$name = Some(check($min, $max)?), )+
                    _ => bail!("unknown physics constant '{name}' (known: {})", Self::NAMES.join(", ")),
                }
                Ok(())
            }

            /// Overlay every constant that `other` sets.
            pub fn merge(&mut self, other: &MutatorSpec) {
                let o = other.clone();
                self.gravity = o.gravity.or(self.gravity);
                $( self.$name = o.$name.or(self.$name); )+
                self.car_max_speed = o.car_max_speed.or(self.car_max_speed);
                self.unlimited_flips = o.unlimited_flips.or(self.unlimited_flips);
                self.unlimited_double_jumps = o.unlimited_double_jumps.or(self.unlimited_double_jumps);
                self.recharge_boost_enabled = o.recharge_boost_enabled.or(self.recharge_boost_enabled);
            }
        }

        /// Apply optional overrides to a live RocketSim `Arena`. Call before adding cars.
        /// (`car_max_speed` is enforced by [`crate::stepper::Stepper`], not the engine.)
        pub fn apply_mutators(arena: Pin<&mut Arena>, spec: &MutatorSpec) {
            let mut cfg = arena.get_mutator_config();
            if let Some([x, y, z]) = spec.gravity {
                cfg.gravity = Vec3::new(x, y, z);
            }
            $( if let Some(v) = spec.$name { cfg.$name = v; } )+
            if let Some(v) = spec.unlimited_flips { cfg.unlimited_flips = v; }
            if let Some(v) = spec.unlimited_double_jumps { cfg.unlimited_double_jumps = v; }
            if let Some(v) = spec.recharge_boost_enabled { cfg.recharge_boost_enabled = v; }
            arena.set_mutator_config(cfg);
        }

        impl PhysicsConstants {
            /// Constants an arena actually runs with after applying `spec`.
            pub fn of(spec: &MutatorSpec) -> Self {
                ensure_rocketsim_initialized();
                let mut arena = Arena::default_standard();
                apply_mutators(arena.pin_mut(), spec);
                let cfg = arena.get_mutator_config();
                Self {
                    gravity_x: cfg.gravity.x,
                    gravity_y: cfg.gravity.y,
                    gravity_z: cfg.gravity.z,
                    $( $name: cfg.$name, )+
                    car_max_speed: spec.car_max_speed.unwrap_or(CAR_MAX_SPEED),
                }
            }

            pub fn get(&self, name: &str) -> Option<f32> {
                match name {
                    "gravity_x" => Some(self.gravity_x),
                    "gravity_y" => Some(self.gravity_y),
                    "gravity_z" => Some(self.gravity_z),
                    "ball_restitution" => Some(self.ball_world_restitution),
                    "car_max_speed" => Some(self.car_max_speed),
                    $( stringify!($name) => Some(self.$name), )+
                    _ => None,
                }
            }
        }
    };
}

/// Engine-fixed car speed cap (uu/s).
pub const CAR_MAX_SPEED: f32 = 2300.0;
const STANDARD_GRAVITY: [f32; 3] = [0.0, 0.0, -650.0];

physics_scalars! {
    car_mass: [1.0, 10_000.0],
    car_world_friction: [0.0, 10.0],
    car_world_restitution: [0.0, 1.0],
    ball_mass: [0.1, 10_000.0],
    ball_max_speed: [1.0, 20_000.0],
    ball_drag: [0.0, 1.0],
    ball_world_friction: [0.0, 10.0],
    ball_world_restitution: [0.0, 1.0],
    ball_radius: [20.0, 400.0],
    jump_accel: [0.0, 20_000.0],
    jump_immediate_force: [0.0, 5000.0],
    boost_accel_ground: [0.0, 20_000.0],
    boost_accel_air: [0.0, 20_000.0],
    boost_used_per_second: [0.0, 1000.0],
    car_spawn_boost_amount: [0.0, 100.0],
    recharge_boost_per_second: [0.0, 1000.0],
}

impl MutatorSpec {
    fn gravity_mut(&mut self) -> &mut [f32; 3] {
        self.gravity.get_or_insert(STANDARD_GRAVITY)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn named_constants_round_trip_through_the_engine() {
        let standard = PhysicsConstants::of(&MutatorSpec::default());
        assert_eq!(standard.gravity_z, -650.0);
        assert_eq!(standard.ball_world_restitution, 0.6);
        assert_eq!(standard.car_max_speed, 2300.0);

        for name in MutatorSpec::NAMES {
            let base = standard.get(name).unwrap();
            let value = if base == 0.0 { 1.0 } else { base * 0.5 };
            let mut spec = MutatorSpec::default();
            spec.set_named(name, value).unwrap();
            let got = PhysicsConstants::of(&spec);
            assert_eq!(got.get(name), Some(value), "{name}");
            for other in MutatorSpec::NAMES.iter().filter(|o| *o != name) {
                assert_eq!(got.get(other), standard.get(other), "{name} changed {other}");
            }
        }
    }

    #[test]
    fn set_named_rejects_garbage() {
        let mut spec = MutatorSpec::default();
        assert!(spec.set_named("gravity_z", f32::NAN).is_err());
        assert!(spec.set_named("ball_mass", 0.0).is_err());
        assert!(spec.set_named("warp_factor", 9.0).is_err());
        assert_eq!(spec, MutatorSpec::default());
    }

    #[test]
    fn merge_overlays_only_what_is_set() {
        let mut a = MutatorSpec::default();
        a.set_named("gravity_x", 10.0).unwrap();
        a.set_named("ball_drag", 0.05).unwrap();
        let mut b = MutatorSpec::default();
        b.set_named("ball_drag", 0.07).unwrap();
        a.merge(&b);
        assert_eq!(a.gravity, Some([10.0, 0.0, -650.0]));
        assert_eq!(a.ball_drag, Some(0.07));
    }
}
