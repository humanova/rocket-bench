//! Air courier: carry the ball through a chain of beacons without anything ever landing.
//!
//! One car with a bottomless boost tank starts in mid-air below a ball. The run lasts until the car
//! or the ball leaves the air box, or 45 s are up; the score is the number of beacons the ball
//! visited in order. All rules and the course generator are public; graded seeds are not.
//!
//! In a *broken* run the same car flies the same course while it keeps breaking down, see
//! [`crate::damage`].

use crate::damage::{Breakable, Breakdown};
use crate::episode::{
    BallStart, CarStart, EpisodeFrame, EpisodeStart, EpisodeTrace, GameView, Referee, run_episode,
};
use crate::mutators::MutatorSpec;
use crate::rng::SplitMix;
use anyhow::Result;
use rocket_bench_protocol::{
    BallSnapshot, BotController, BotErrorLog, CarControls, CarSnapshot, Marker, MarkerKind, Team,
};
use serde::{Deserialize, Serialize};
use std::f32::consts::PI;

/// Corners of the air box. Both centres have to stay inside.
pub const BOX_MIN: [f32; 3] = [-3500.0, -4500.0, 150.0];
pub const BOX_MAX: [f32; 3] = [3500.0, 4500.0, 1900.0];
/// The ball visits a beacon when its centre comes this close.
pub const REACH: f32 = 300.0;
pub const MAX_SECS: f32 = 45.0;

fn dist(a: [f32; 3], b: [f32; 3]) -> f32 {
    (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f32>().sqrt()
}

/// Where a run starts and the endless chain of beacons it follows.
pub struct Course {
    rng: SplitMix,
    pub start: EpisodeStart,
    pub next: [f32; 3],
    pub after: [f32; 3],
}

impl Course {
    pub fn new(seed: u64) -> Self {
        let mut rng = SplitMix(seed);
        let r = &mut rng;
        let ball = [r.range(-1500.0, 1500.0), r.range(-2000.0, 2000.0), r.range(1000.0, 1300.0)];
        let ball_vel = [r.range(-150.0, 150.0), r.range(-150.0, 150.0), r.range(100.0, 300.0)];
        let car = [
            ball[0] + r.range(-120.0, 120.0),
            ball[1] + r.range(-120.0, 120.0),
            ball[2] - r.range(300.0, 450.0),
        ];
        let car_vel = [
            ball_vel[0] + r.range(-100.0, 100.0),
            ball_vel[1] + r.range(-100.0, 100.0),
            r.range(200.0, 400.0),
        ];
        let yaw = r.range(-PI, PI);
        let next = Self::beacon(ball, r);
        let after = Self::beacon(next, r);
        let start = EpisodeStart {
            ball: BallStart { pos: ball, vel: ball_vel, ang_vel: [0.0; 3] },
            cars: vec![CarStart { pos: car, yaw, vel: car_vel, boost: 100.0, team: Team::Blue }],
        };
        Self { rng, start, next, after }
    }

    /// Beacons are 1100 to 2000 uu apart.
    fn beacon(from: [f32; 3], r: &mut SplitMix) -> [f32; 3] {
        loop {
            let p = [r.range(-2600.0, 2600.0), r.range(-3600.0, 3600.0), r.range(600.0, 1500.0)];
            if (1100.0..2000.0).contains(&dist(p, from)) {
                return p.map(f32::round);
            }
        }
    }

    pub fn advance(&mut self) {
        self.next = self.after;
        self.after = Self::beacon(self.after, &mut self.rng);
    }
}

struct Run {
    course: Course,
    visits: Vec<f32>,
    /// What is wrong with the car, in broken runs.
    faults: Option<Breakable>,
}

impl Referee for Run {
    fn check(&mut self, f: &EpisodeFrame) -> Option<String> {
        for (what, p) in [("ball", f.ball.pos), ("car", f.cars[0].pos)] {
            if let Some(i) = (0..3).find(|&i| p[i] < BOX_MIN[i] || p[i] > BOX_MAX[i]) {
                return Some(format!("the {what} left the air box ({} = {:.0})", ["x", "y", "z"][i], p[i]));
            }
        }
        if dist(f.ball.pos, self.course.next) < REACH {
            self.visits.push(f.t);
            self.course.advance();
        }
        if let Some(faults) = &mut self.faults {
            faults.advance(f.t);
        }
        None
    }

    fn act(&mut self, _: usize, command: CarControls) -> CarControls {
        self.faults.as_mut().map_or(command, |f| f.send(command))
    }

    fn thruster(&self, _: usize) -> Option<[f32; 3]> {
        self.faults.as_ref().map(|f| f.damage().thruster)
    }

    fn view(&self, _: usize) -> GameView {
        GameView { beacons: vec![self.course.next, self.course.after], ..GameView::default() }
    }

    fn markers(&self) -> Vec<Marker> {
        [(self.course.next, MarkerKind::Target), (self.course.after, MarkerKind::Place)]
            .map(|(pos, kind)| Marker { pos, radius: REACH, kind })
            .into()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CourierSample {
    pub t: f32,
    pub ball: BallSnapshot,
    pub car: CarSnapshot,
    pub touched_ball: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CourierReport {
    pub seed: u64,
    /// Beacons visited.
    pub score: u32,
    pub secs: f32,
    /// Why the run ended before the time was up.
    pub ended: Option<String>,
    /// When each beacon was visited (s).
    pub visits: Vec<f32>,
    /// Broken runs only: every breakdown, which the bot is never told about.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub breakdowns: Vec<Breakdown>,
    pub bot_errors: BotErrorLog,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub samples: Vec<CourierSample>,
}

/// The public physics of courier runs: standard, except that boost never runs out.
pub fn courier_world() -> MutatorSpec {
    MutatorSpec { boost_used_per_second: Some(0.0), ..MutatorSpec::default() }
}

pub fn run_courier(
    seed: u64,
    broken: bool,
    bot: Box<dyn BotController>,
) -> Result<(CourierReport, EpisodeTrace)> {
    let course = Course::new(seed);
    let start = course.start.clone();
    let mut run = Run { course, visits: Vec::new(), faults: broken.then(|| Breakable::new(seed)) };
    let mut trace = run_episode(&courier_world(), &start, MAX_SECS, &mut [bot], &mut run)?;
    let report = CourierReport {
        seed,
        score: run.visits.len() as u32,
        secs: trace.secs(),
        ended: trace.ended.clone(),
        visits: run.visits,
        breakdowns: run.faults.map(|f| f.log).unwrap_or_default(),
        bot_errors: trace.errors.pop().unwrap_or_default(),
        samples: Vec::new(),
    };
    Ok((report, trace))
}

/// The recorded flight, for `--trace`.
pub fn courier_samples(trace: &EpisodeTrace) -> Vec<CourierSample> {
    trace
        .frames
        .iter()
        .map(|f| CourierSample {
            t: f.t,
            ball: f.ball.clone(),
            car: f.cars[0].clone(),
            touched_ball: f.touched[0],
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rocket_bench_runtime::JsBot;

    /// Turns its nose towards the ball and burns until it hits it.
    const RAM: &str = "globalThis.step = (o) => { const c = o.cars[0], d = o.ball.pos.map((x, i) => x - c.pos[i]); \
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], n = Math.sqrt(dot(d, d)); \
        const cl = (x) => Math.max(-1, Math.min(1, x)); \
        return { controls: { throttle: 1, steer: 0, pitch: cl(4 * dot(d, c.up) / n + dot(c.ang_vel, c.right)), \
        yaw: cl(4 * dot(d, c.right) / n - dot(c.ang_vel, c.up)), roll: 0, jump: false, boost: dot(d, c.forward) > 0.8 * n, \
        handbrake: false } }; };";

    fn fly(seed: u64, source: &str) -> (CourierReport, EpisodeTrace) {
        run_courier(seed, false, Box::new(JsBot::from_source("t".into(), source).unwrap())).unwrap()
    }

    #[test]
    fn every_course_is_flyable_and_seeded() {
        for seed in 0..200 {
            let mut c = Course::new(seed);
            let again = Course::new(seed);
            assert_eq!((&c.start, c.next, c.after), (&again.start, again.next, again.after));
            let (ball, car) = (c.start.ball.pos, c.start.cars[0].pos);
            assert!((290.0..490.0).contains(&dist(ball, car)), "seed {seed}");
            let mut from = ball;
            for _ in 0..30 {
                let leg = dist(from, c.next);
                assert!((1099.0..2001.0).contains(&leg), "seed {seed}: leg of {leg}");
                assert!((0..3).all(|i| c.next[i] - REACH > BOX_MIN[i] && c.next[i] + REACH < BOX_MAX[i]));
                from = c.next;
                c.advance();
            }
        }
        assert_ne!(Course::new(1).next, Course::new(2).next);
    }

    #[test]
    fn a_run_ends_when_anything_leaves_the_box() {
        let (r, trace) = fly(3, "globalThis.step = () => ({});");
        assert_eq!(r.score, 0);
        assert!(r.secs < 5.0 && r.ended.as_ref().unwrap().contains("left the air box"), "{r:?}");
        // The last frame shows the violation, the one before it was still fine.
        let n = trace.frames.len();
        let outside = |f: &EpisodeFrame| {
            [f.ball.pos, f.cars[0].pos].iter().any(|p| (0..3).any(|i| p[i] < BOX_MIN[i] || p[i] > BOX_MAX[i]))
        };
        assert!(outside(&trace.frames[n - 1]) && !outside(&trace.frames[n - 2]));
    }

    #[test]
    fn beacons_count_once_in_order_and_the_chain_moves_on() {
        let mut run = Run { course: Course::new(5), visits: Vec::new(), faults: None };
        let start = run.course.start.clone();
        let (_, trace) = fly(5, RAM);
        let mut frame = trace.frames[0].clone();
        assert!(dist(frame.ball.pos, start.ball.pos) < 0.01);
        let (first, second) = (run.course.next, run.course.after);
        // Being at the beacon after next earns nothing.
        for (pos, score) in [(second, 0), (first, 1), (first, 1), (second, 2)] {
            frame.ball.pos = pos;
            assert_eq!(run.check(&frame), None);
            assert_eq!(run.visits.len(), score);
        }
        assert_eq!(run.view(0).beacons, vec![run.course.next, run.course.after]);
    }

    #[test]
    fn boost_never_runs_out_and_runs_are_bit_identical() {
        let (a, ta) = fly(9, RAM);
        let (b, tb) = fly(9, RAM);
        assert_eq!(a.bot_errors.fault_count, 0, "{:?}", a.bot_errors);
        assert!(ta.frames.iter().all(|f| f.cars[0].boost == 100.0));
        assert_eq!((a.score, a.secs), (b.score, b.secs));
        for (x, y) in ta.frames.iter().zip(&tb.frames) {
            assert_eq!((x.ball.pos, x.ball.ang_vel, x.cars[0].pos), (y.ball.pos, y.ball.ang_vel, y.cars[0].pos));
        }
        assert!(ta.frames.iter().any(|f| f.touched[0]), "the ram is meant to touch the ball");
    }
}
