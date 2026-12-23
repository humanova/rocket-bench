//! Ball-only experiments: throw the ball in an empty arena and record where it goes.
//!
//! `rocket-bench throw` runs them under a law the caller wrote, the probe daemon under a law the
//! caller has to discover, and the verifier compares the two.

use crate::episode::{BallStart, EpisodeStart, EpisodeTrace, NoReferee, run_episode};
use crate::mutators::MutatorSpec;
use crate::rollout::DT;
use anyhow::{Result, ensure};
use rocket_bench_protocol::{BotErrorLog, WorldLaw};
use serde::{Deserialize, Serialize};

pub const MIN_THROW_SECS: f32 = 0.5;
pub const MAX_THROW_SECS: f32 = 6.0;

/// One experiment.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Throw {
    pub pos: [f32; 3],
    #[serde(default)]
    pub vel: [f32; 3],
    /// Initial spin (rad/s).
    #[serde(default)]
    pub spin: [f32; 3],
    pub secs: f32,
}

impl Throw {
    fn start(&self) -> EpisodeStart {
        // A ball at exact rest sleeps until something touches it; experiments must not.
        let mut vel = self.vel;
        if vel == [0.0; 3] {
            vel[2] = -1.0;
        }
        EpisodeStart { ball: BallStart { pos: self.pos, vel, ang_vel: self.spin }, cars: Vec::new() }
    }

    pub fn validate(&self) -> Result<()> {
        self.start().validate()?;
        ensure!(
            (MIN_THROW_SECS..=MAX_THROW_SECS).contains(&self.secs),
            "secs must be between {MIN_THROW_SECS} and {MAX_THROW_SECS}"
        );
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThrowSample {
    pub t: f32,
    pub pos: [f32; 3],
    pub vel: [f32; 3],
    pub spin: [f32; 3],
    /// Whatever the law returned as `debug` (laws you wrote yourself only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub debug: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThrowReport {
    pub dt: f32,
    pub samples: Vec<ThrowSample>,
    /// Exceptions, timeouts and malformed output of the law.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub law_errors: Option<BotErrorLog>,
}

/// Run one experiment and keep everything (replays, scoring).
pub fn trace_throw(world: &MutatorSpec, law: Option<&mut dyn WorldLaw>, throw: &Throw) -> Result<EpisodeTrace> {
    throw.validate()?;
    run_episode(world, law, &throw.start(), throw.secs, &mut [], &mut NoReferee)
}

/// Run one experiment under a law the caller may know everything about.
pub fn run_throw(world: &MutatorSpec, law: Option<&mut dyn WorldLaw>, throw: &Throw) -> Result<ThrowReport> {
    let trace = trace_throw(world, law, throw)?;
    Ok(ThrowReport {
        dt: DT,
        samples: trace
            .frames
            .into_iter()
            .map(|f| ThrowSample {
                t: f.t,
                pos: f.ball.pos,
                vel: f.ball.vel,
                spin: f.ball.ang_vel,
                debug: f.law_debug,
            })
            .collect(),
        law_errors: (trace.law_errors.fault_count > 0).then_some(trace.law_errors),
    })
}

/// Standard deviations of the Gaussian measurement error on every sample.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SensorNoise {
    pub pos: f32,
    pub vel: f32,
    pub spin: f32,
}

/// Turn a report into what a stranger gets to see: noisy, with nothing the law says about itself.
pub fn observe(report: &mut ThrowReport, noise: &SensorNoise, seed: u64) {
    let mut rng = SplitMix(seed);
    report.law_errors = None;
    for s in &mut report.samples {
        s.debug = None;
        for (v, sd) in [(&mut s.pos, noise.pos), (&mut s.vel, noise.vel), (&mut s.spin, noise.spin)] {
            v.iter_mut().for_each(|x| *x += sd * rng.normal());
        }
    }
}

/// Root-mean-square distance between two recordings of the same throw (uu).
pub fn rms_distance(a: &ThrowReport, b: &ThrowReport) -> f32 {
    let n = a.samples.len().min(b.samples.len()).max(1);
    let sum: f32 = a
        .samples
        .iter()
        .zip(&b.samples)
        .map(|(p, q)| (0..3).map(|i| (p.pos[i] - q.pos[i]).powi(2)).sum::<f32>())
        .sum();
    (sum / n as f32).sqrt()
}

/// Small, stable random stream: the same seed gives the same numbers in every future build.
pub(crate) struct SplitMix(pub u64);

impl SplitMix {
    pub fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    /// Uniform in [0, 1).
    pub fn unit(&mut self) -> f32 {
        (self.next() >> 40) as f32 / (1_u32 << 24) as f32
    }

    pub fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.unit()
    }

    fn normal(&mut self) -> f32 {
        let (u, v) = (1.0 - self.unit(), self.unit());
        (-2.0 * u.ln()).sqrt() * (std::f32::consts::TAU * v).cos()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rocket_bench_protocol::{BotFault, LawInput, LawOutput};

    /// Pulls along +x after the first bounce.
    #[derive(Default)]
    struct AfterBounce(bool);

    impl WorldLaw for AfterBounce {
        fn reset(&mut self) -> Result<(), BotFault> {
            self.0 = false;
            Ok(())
        }
        fn step(&mut self, s: &LawInput) -> Result<LawOutput, BotFault> {
            self.0 |= s.bounce.is_some_and(|b| b.normal[2] > 0.9);
            let ball = [if self.0 { 500.0 } else { 0.0 }, 0.0, 0.0];
            Ok(LawOutput { ball, debug: Some(serde_json::json!({ "secret": 1 })) })
        }
    }

    fn drop() -> Throw {
        Throw { pos: [0.0, 0.0, 600.0], vel: [0.0; 3], spin: [0.0; 3], secs: 3.0 }
    }

    #[test]
    fn laws_push_the_ball_and_see_its_bounces() {
        let world = MutatorSpec::default();
        let plain = run_throw(&world, None, &drop()).unwrap();
        let mut law = AfterBounce::default();
        let bent = run_throw(&world, Some(&mut law), &drop()).unwrap();
        assert_eq!(plain.samples.len(), 91);
        assert!(plain.samples.iter().all(|s| s.pos[0].abs() < 1.0));
        // Free fall from 600 takes about 1.25 s; before that both runs are identical.
        for (a, b) in plain.samples.iter().zip(&bent.samples).take(36) {
            assert_eq!(a.pos, b.pos);
        }
        let late = &bent.samples[75];
        assert!((400.0..700.0).contains(&late.vel[0]), "{late:?}");
        assert_eq!(rms_distance(&plain, &plain), 0.0);
        assert!(rms_distance(&plain, &bent) > 100.0);
        // Same law, same throw, same numbers.
        let again = run_throw(&world, Some(&mut law), &drop()).unwrap();
        assert!(bent.samples.iter().zip(&again.samples).all(|(a, b)| a.pos == b.pos && a.vel == b.vel));
    }

    #[test]
    fn observations_are_noisy_and_silent_about_the_law() {
        let world = MutatorSpec::default();
        let truth = run_throw(&world, Some(&mut AfterBounce::default()), &drop()).unwrap();
        let see = |seed| {
            let mut r = truth.clone();
            observe(&mut r, &SensorNoise { pos: 3.0, vel: 10.0, spin: 0.0 }, seed);
            r
        };
        let (a, b) = (see(1), see(2));
        assert!(!serde_json::to_string(&a).unwrap().contains("secret"));
        assert_ne!(a.samples[5].pos, b.samples[5].pos, "every probe has its own noise");
        let rms = rms_distance(&truth, &a) / 3.0_f32.sqrt();
        assert!((2.5..3.5).contains(&rms), "position noise {rms}");
        assert_eq!(a.samples[5].spin, truth.samples[5].spin);
    }

    #[test]
    fn impossible_throws_are_refused() {
        for bad in [
            Throw { secs: 60.0, ..drop() },
            Throw { pos: [0.0, 0.0, 20.0], ..drop() },
            Throw { pos: [9000.0, 0.0, 600.0], ..drop() },
            Throw { vel: [f32::NAN, 0.0, 0.0], ..drop() },
            Throw { vel: [9000.0, 0.0, 0.0], ..drop() },
        ] {
            assert!(bad.validate().is_err(), "{bad:?}");
        }
    }
}
