//! Reproducible stepping on top of upstream RocketSim.
//!
//! Upstream has two sources of run-to-run variation that make "same seed, same match" false:
//!
//! 1. Demolished cars respawn at a position drawn from a wall-clock-seeded RNG. [`Stepper`]
//!    respawns them itself from the match seed. It also deals out kickoff slots, because
//!    upstream's shuffle differs between C++ standard libraries.
//! 2. Cars live in an `unordered_set<Car*>` iterated in heap-address order, which ASLR changes on
//!    every launch. `cpp/rocket_bench_car_order.h` (wired up in `.cargo/config.toml`) hashes the
//!    car id instead; [`car_order_is_stable`] verifies the build picked it up.

use crate::arena_mesh::ensure_rocketsim_initialized;
use crate::convert::team_to_rs;
use rand::{Rng, SeedableRng, rngs::StdRng, seq::SliceRandom};
use rocket_bench_protocol::Team;
use rocketsim_rs::{
    math::{Angle, Vec3},
    sim::{Arena, CarConfig, CarState},
};
use std::f32::consts::{FRAC_PI_2, FRAC_PI_4, PI};
use std::pin::Pin;

/// The one car body used everywhere in this benchmark (an upstream hitbox preset).
pub fn standard_car_config() -> &'static CarConfig {
    CarConfig::octane()
}

/// Whether RocketSim was compiled with the car-order shim (see the module docs). False means
/// matches with several cars will differ from run to run.
pub fn car_order_is_stable() -> bool {
    ensure_rocketsim_initialized();
    // Keep every arena alive so no two cars share an address.
    let mut arenas = Vec::new();
    for _ in 0..6 {
        let mut arena = Arena::default_standard();
        for _ in 0..8 {
            let _ = Stepper::add_car(arena.pin_mut(), Team::Blue);
        }
        arenas.push(arena);
    }
    arenas.windows(2).all(|w| w[0].get_cars() == w[1].get_cars())
}

/// Kickoff slots for Blue as (x, y, yaw); Orange uses the point-mirrored slot.
const KICKOFF_SLOTS: [(f32, f32, f32); 5] = [
    (-2048.0, -2560.0, FRAC_PI_4),
    (2048.0, -2560.0, 3.0 * FRAC_PI_4),
    (-256.0, -3840.0, FRAC_PI_2),
    (256.0, -3840.0, FRAC_PI_2),
    (0.0, -4608.0, FRAC_PI_2),
];
const KICKOFF_Z: f32 = 17.0;

/// Post-demolition respawn slots for Blue as (x, y); Orange mirrors y.
const RESPAWN_SLOTS: [(f32, f32); 4] = [
    (-2304.0, -4608.0),
    (-2688.0, -4608.0),
    (2304.0, -4608.0),
    (2688.0, -4608.0),
];
const RESPAWN_Z: f32 = 36.0;

/// Steps an arena one physics tick at a time, drawing every random outcome from a seed.
pub struct Stepper {
    roster: Vec<(u32, Team)>,
    rng: StdRng,
    car_max_speed: Option<f32>,
}

impl Stepper {
    pub fn new(roster: Vec<(u32, Team)>, seed: u64, car_max_speed: Option<f32>) -> Self {
        Self {
            roster,
            rng: StdRng::seed_from_u64(seed),
            car_max_speed,
        }
    }

    /// Add the benchmark's standard car for `team` and return its id.
    pub fn add_car(arena: Pin<&mut Arena>, team: Team) -> u32 {
        arena.add_car(team_to_rs(team), standard_car_config())
    }

    /// Reset ball, pads and cars to a seeded kickoff formation.
    pub fn kickoff(&mut self, mut arena: Pin<&mut Arena>) {
        // Upstream resets the ball and pads correctly; only its car placement is unordered.
        arena.as_mut().reset_to_random_kickoff(Some(0));

        let mut slots = KICKOFF_SLOTS;
        slots.shuffle(&mut self.rng);
        let boost = arena.get_mutator_config().car_spawn_boost_amount;
        for team in [Team::Blue, Team::Orange] {
            let cars = self.roster.iter().filter(|(_, t)| *t == team);
            for (&(car_id, _), &(x, y, yaw)) in cars.zip(slots.iter().cycle()) {
                let (sign, turn) = match team {
                    Team::Blue => (1.0, 0.0),
                    Team::Orange => (-1.0, PI),
                };
                let cs = CarState {
                    pos: Vec3::new(x * sign, y * sign, KICKOFF_Z),
                    rot_mat: Angle { yaw: yaw + turn, pitch: 0.0, roll: 0.0 }.to_rotmat(),
                    boost,
                    is_on_ground: true,
                    ..CarState::default()
                };
                arena.as_mut().set_car(car_id, cs).expect("roster car exists");
            }
        }
    }

    pub fn step(&mut self, mut arena: Pin<&mut Arena>, ticks: u32) {
        for _ in 0..ticks {
            self.respawn_due_cars(arena.as_mut());
            arena.as_mut().step(1);
            if let Some(max) = self.car_max_speed {
                self.cap_car_speed(arena.as_mut(), max);
            }
        }
    }

    /// Respawn cars whose demolition timer runs out this tick, before the engine would do so
    /// using its own RNG.
    fn respawn_due_cars(&mut self, mut arena: Pin<&mut Arena>) {
        let dt = 1.0 / arena.get_tick_rate();
        for &(car_id, team) in &self.roster {
            let cs = arena.as_mut().get_car(car_id);
            if !cs.is_demoed || cs.demo_respawn_timer > dt {
                continue;
            }
            let (x, y) = RESPAWN_SLOTS[self.rng.random_range(0..RESPAWN_SLOTS.len())];
            let (sign, turn) = match team {
                Team::Blue => (1.0, 0.0),
                Team::Orange => (-1.0, PI),
            };
            let fresh = CarState {
                pos: Vec3::new(x, y * sign, RESPAWN_Z),
                rot_mat: Angle { yaw: FRAC_PI_2 + turn, pitch: 0.0, roll: 0.0 }.to_rotmat(),
                boost: arena.get_mutator_config().car_spawn_boost_amount,
                ..CarState::default()
            };
            arena.as_mut().set_car(car_id, fresh).expect("roster car exists");
        }
    }

    fn cap_car_speed(&self, mut arena: Pin<&mut Arena>, max: f32) {
        for &(id, _) in &self.roster {
            let mut c = arena.as_mut().get_car(id);
            let speed = (c.vel.x * c.vel.x + c.vel.y * c.vel.y + c.vel.z * c.vel.z).sqrt();
            if speed > max && !c.is_demoed {
                let k = max / speed;
                c.vel = Vec3::new(c.vel.x * k, c.vel.y * k, c.vel.z * k);
                arena.as_mut().set_car(id, c).expect("roster car exists");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::convert::vec3_to_arr;

    fn arena_with(teams: &[Team]) -> (rocketsim_rs::cxx::UniquePtr<Arena>, Vec<(u32, Team)>) {
        ensure_rocketsim_initialized();
        let mut arena = Arena::default_standard();
        let roster = teams.iter().map(|&t| (Stepper::add_car(arena.pin_mut(), t), t)).collect();
        (arena, roster)
    }

    #[test]
    fn kickoff_assigns_mirrored_slots_in_roster_order() {
        use Team::*;
        let formation = |seed| {
            let (mut arena, roster) = arena_with(&[Blue, Blue, Blue, Orange, Orange, Orange]);
            Stepper::new(roster.clone(), seed, None).kickoff(arena.pin_mut());
            roster
                .iter()
                .map(|&(id, _)| vec3_to_arr(arena.pin_mut().get_car(id).pos))
                .collect::<Vec<_>>()
        };
        let a = formation(11);
        for _ in 0..10 {
            assert_eq!(formation(11), a, "heap layout must not affect kickoff slots");
        }
        for i in 0..3 {
            assert_eq!([a[i][0], a[i][1]], [-a[i + 3][0], -a[i + 3][1]]);
        }
        assert!((0..20).any(|s| formation(s) != a), "the seed must matter");
    }

    #[test]
    fn respawn_position_comes_from_the_seed() {
        let respawn = |seed| {
            let (mut arena, roster) = arena_with(&[Team::Blue, Team::Orange]);
            let id = roster[1].0;
            let mut st = Stepper::new(roster, seed, None);
            st.kickoff(arena.pin_mut());
            arena.pin_mut().demolish_car(id).unwrap();
            for _ in 0..400 {
                st.step(arena.pin_mut(), 1);
                let c = arena.pin_mut().get_car(id);
                if !c.is_demoed {
                    return (c.pos.x.round(), c.pos.y.round());
                }
            }
            panic!("car never respawned");
        };
        let seen: std::collections::BTreeSet<_> = (0..24)
            .map(|s| {
                let p = respawn(s);
                assert_eq!(p, respawn(s));
                assert!(p.1 > 4000.0, "orange respawns in its own half");
                (p.0 as i32, p.1 as i32)
            })
            .collect();
        assert!(seen.len() >= 3, "seeds must reach several respawn slots: {seen:?}");
    }

    #[test]
    fn build_includes_the_car_order_shim() {
        assert!(car_order_is_stable(), "build from the repo root so .cargo/config.toml applies");
    }

    #[test]
    fn car_speed_cap_is_enforced() {
        let (mut arena, roster) = arena_with(&[Team::Blue]);
        let mut st = Stepper::new(roster.clone(), 0, Some(900.0));
        let mut c = CarState::default();
        c.pos = Vec3::new(0.0, 0.0, 600.0);
        c.vel = Vec3::new(0.0, 2000.0, 0.0);
        arena.pin_mut().set_car(roster[0].0, c).unwrap();
        st.step(arena.pin_mut(), 1);
        let v = arena.pin_mut().get_car(roster[0].0).vel;
        assert!((v.x * v.x + v.y * v.y + v.z * v.z).sqrt() <= 900.5);
    }
}
