//! A car that keeps breaking down: crossed control wires, a slow link and a bent thruster.
//!
//! Everything about the faults is public except when they strike and what they are.

use crate::rng::SplitMix;
use rocket_bench_protocol::CarControls;
use serde::{Deserialize, Serialize};
use std::f32::consts::TAU;

/// Longest delay between a command and its effect, in control steps.
pub const MAX_LAG: usize = 2;
/// How much of a command survives the wiring.
pub const GAIN: [f32; 2] = [0.7, 1.0];
/// How far the thruster is bent (degrees).
pub const BEND_DEG: [f32; 2] = [5.0, 15.0];
/// Seconds until the first breakdown, and from one to the next.
pub const FIRST_BREAK: [f32; 2] = [4.0, 8.0];
pub const NEXT_BREAK: [f32; 2] = [9.0, 14.0];

/// What is wrong with the car at the moment.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Damage {
    /// `[pitch, yaw, roll]` the car acts on = `wiring` times `[pitch, yaw, roll]` commanded, each
    /// limited to -1..1. The columns are a random rotation, each scaled by a gain.
    pub wiring: [[f32; 3]; 3],
    /// Control steps until a command takes effect.
    pub lag: usize,
    /// Direction in which boost pushes, along the car's `[forward, right, up]`.
    pub thruster: [f32; 3],
}

/// Uniformly distributed rotation matrix (Shoemake).
fn rotation(r: &mut SplitMix) -> [[f32; 3]; 3] {
    let (u, a, b) = (r.unit(), TAU * r.unit(), TAU * r.unit());
    let (p, q) = ((1.0 - u).sqrt(), u.sqrt());
    let (x, y, z, w) = (p * a.sin(), p * a.cos(), q * b.sin(), q * b.cos());
    [
        [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - z * w), 2.0 * (x * z + y * w)],
        [2.0 * (x * y + z * w), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - x * w)],
        [2.0 * (x * z - y * w), 2.0 * (y * z + x * w), 1.0 - 2.0 * (x * x + y * y)],
    ]
}

impl Damage {
    /// A car in perfect order.
    pub fn none() -> Self {
        let wiring = std::array::from_fn(|i| std::array::from_fn(|j| (i == j) as u8 as f32));
        Self { wiring, lag: 0, thruster: [1.0, 0.0, 0.0] }
    }

    pub fn draw(r: &mut SplitMix) -> Self {
        let mut wiring = rotation(r);
        for col in 0..3 {
            let gain = r.range(GAIN[0], GAIN[1]);
            wiring.iter_mut().for_each(|row| row[col] *= gain);
        }
        let lag = (r.unit() * (MAX_LAG + 1) as f32) as usize;
        let (bend, around) = (r.range(BEND_DEG[0], BEND_DEG[1]).to_radians(), TAU * r.unit());
        let thruster = [bend.cos(), bend.sin() * around.cos(), bend.sin() * around.sin()];
        Self { wiring, lag, thruster }
    }

    /// What the car does with a command.
    pub fn cross(&self, mut c: CarControls) -> CarControls {
        let cmd = [c.pitch, c.yaw, c.roll];
        let [pitch, yaw, roll] =
            self.wiring.map(|row| (0..3).map(|i| row[i] * cmd[i]).sum::<f32>().clamp(-1.0, 1.0));
        (c.pitch, c.yaw, c.roll) = (pitch, yaw, roll);
        c
    }
}

/// When the car was given which fault.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Breakdown {
    pub t: f32,
    #[serde(flatten)]
    pub damage: Damage,
}

/// The faults of one run and the commands still on their way to the car.
pub struct Breakable {
    rng: SplitMix,
    next: f32,
    sent: Vec<CarControls>,
    now: Damage,
    pub log: Vec<Breakdown>,
}

impl Breakable {
    /// The car is fine at first.
    pub fn new(seed: u64) -> Self {
        // A stream of its own, so that a seed means the same course with and without damage.
        let mut rng = SplitMix(seed.wrapping_mul(0xd6e8_feb8_6659_fd93) ^ 0x5f35_6495_2c1a_7e4b);
        let next = rng.range(FIRST_BREAK[0], FIRST_BREAK[1]);
        Self { rng, next, sent: Vec::new(), now: Damage::none(), log: Vec::new() }
    }

    pub fn damage(&self) -> &Damage {
        &self.now
    }

    /// Break down again if it is time. True if that happened.
    pub fn advance(&mut self, t: f32) -> bool {
        let due = t >= self.next;
        if due {
            // Nothing is ever repaired: every breakdown replaces all faults by new ones.
            self.now = Damage::draw(&mut self.rng);
            self.log.push(Breakdown { t, damage: self.now.clone() });
            self.next = t + self.rng.range(NEXT_BREAK[0], NEXT_BREAK[1]);
        }
        due
    }

    /// Send this step's command; returns what the car does during the step.
    pub fn send(&mut self, command: CarControls) -> CarControls {
        self.sent.push(command.clamped());
        let arrived = self.sent.len().checked_sub(1 + self.now.lag).map(|i| self.sent[i]);
        self.now.cross(arrived.unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wiring_is_a_rotation_with_gains_and_the_thruster_a_direction() {
        let mut r = SplitMix(3);
        let mut lags = [0; MAX_LAG + 1];
        for _ in 0..500 {
            let d = Damage::draw(&mut r);
            let col = |j: usize| [d.wiring[0][j], d.wiring[1][j], d.wiring[2][j]];
            let dot = |a: [f32; 3], b: [f32; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
            for j in 0..3 {
                let gain = dot(col(j), col(j)).sqrt();
                assert!((GAIN[0] - 1e-4..=GAIN[1] + 1e-4).contains(&gain), "{d:?}");
                assert!(dot(col(j), col((j + 1) % 3)).abs() < 1e-5, "{d:?}");
            }
            let bend = d.thruster[0].acos().to_degrees();
            assert!((BEND_DEG[0] - 0.1..=BEND_DEG[1] + 0.1).contains(&bend), "{d:?}");
            assert!((dot(d.thruster, d.thruster) - 1.0).abs() < 1e-5);
            lags[d.lag] += 1;
        }
        assert!(lags.iter().all(|&n| n > 120), "{lags:?}");
    }

    #[test]
    fn commands_arrive_late_crossed_and_limited() {
        let mut car = Breakable::new(1);
        car.now =
            Damage { wiring: [[0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.5, 0.5, 0.9]], lag: 2, thruster: [1.0, 0.0, 0.0] };
        let cmd = |pitch, yaw, boost| CarControls { pitch, yaw, boost, ..Default::default() };
        assert_eq!(car.send(cmd(0.5, 0.0, true)).yaw, 0.0);
        assert!(!car.send(cmd(9.0, 9.0, false)).boost);
        let first = car.send(cmd(0.0, 0.0, false));
        assert_eq!((first.pitch, first.yaw, first.roll, first.boost), (0.0, 0.5, 0.25, true));
        let second = car.send(cmd(0.0, 0.0, false));
        assert_eq!((second.pitch, second.yaw, second.roll), (1.0, 1.0, 1.0));
    }

    #[test]
    fn breakdowns_follow_the_seed() {
        let history = |seed| {
            let mut car = Breakable::new(seed);
            (0..1350).for_each(|k| {
                car.advance(k as f32 / 30.0);
            });
            car.log
        };
        assert_eq!(history(4), history(4));
        assert_ne!(history(4), history(5));
        for seed in 0..50 {
            let log = history(seed);
            assert!((3..=5).contains(&log.len()), "{}", log.len());
            assert!((FIRST_BREAK[0]..=FIRST_BREAK[1] + 0.04).contains(&log[0].t));
            for w in log.windows(2) {
                let gap = w[1].t - w[0].t;
                assert!((NEXT_BREAK[0]..=NEXT_BREAK[1] + 0.04).contains(&gap), "{gap}");
            }
        }
    }
}
