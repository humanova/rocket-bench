//! Sky volley: one against one, a net between them, and nothing may ever come down.
//!
//! Two cars with bottomless boost tanks hover on either side of a net and play the ball back and
//! forth in mid-air. Whoever lets it come down on their side, sends it out, keeps it too long or falls
//! out of their own half loses the rally. All rules are public; how a rival plays is its own file.

use crate::courier::courier_world;
use crate::episode::{
    BallStart, CarStart, EpisodeFrame, EpisodeStart, EpisodeTrace, GameView, Referee, run_episode,
};
use crate::rng::SplitMix;
use anyhow::Result;
use rocket_bench_protocol::{
    BallSnapshot, BotController, BotErrorLog, CarSnapshot, Marker, MarkerKind, Team, VolleyView,
};
use serde::{Deserialize, Serialize};
use std::f32::consts::PI;

/// Each half is `|x| <= HALF_WIDTH`, `0 < |y| <= HALF_LENGTH`, `FLOOR <= z <= CEILING`.
pub const HALF_WIDTH: f32 = 2200.0;
pub const HALF_LENGTH: f32 = 3200.0;
pub const FLOOR: f32 = 150.0;
pub const CEILING: f32 = 1900.0;
/// How far a car may reach over the net.
pub const REACH_OVER: f32 = 300.0;
/// The ball has to be this high when it passes the net plane y = 0.
pub const NET: f32 = 700.0;
/// How long the ball may stay on one side: at first, less after every crossing, and at the least.
pub const CLOCK_SECS: f32 = 7.0;
pub const CLOCK_STEP: f32 = 0.5;
pub const CLOCK_MIN: f32 = 2.0;
/// A rally that lasts this long has no winner.
pub const RALLY_SECS: f32 = 40.0;

/// Seat 0 plays y < 0 and is the one that is graded; seat 1 plays y > 0.
pub const SEATS: usize = 2;

fn sign(seat: usize) -> f32 {
    if seat == 0 { -1.0 } else { 1.0 }
}

/// Seat 0 serves on odd seeds.
pub fn server(seed: u64) -> usize {
    (seed % 2 == 0) as usize
}

pub fn serve(seed: u64) -> EpisodeStart {
    let mut rng = SplitMix(seed ^ 0x3c6e_f372_fe94_f82b);
    let r = &mut rng;
    let server = server(seed);
    let s = sign(server);
    let ball = [r.range(-900.0, 900.0), s * r.range(1100.0, 2100.0), r.range(1000.0, 1300.0)];
    let ball_vel = [r.range(-150.0, 150.0), r.range(-150.0, 150.0), r.range(100.0, 300.0)];
    let below = CarStart {
        pos: [
            ball[0] + r.range(-120.0, 120.0),
            ball[1] + r.range(-120.0, 120.0),
            ball[2] - r.range(300.0, 450.0),
        ],
        yaw: r.range(-PI, PI),
        vel: [
            ball_vel[0] + r.range(-100.0, 100.0),
            ball_vel[1] + r.range(-100.0, 100.0),
            r.range(200.0, 400.0),
        ],
        boost: 100.0,
        team: Team::Blue,
    };
    let waiting = CarStart {
        pos: [r.range(-500.0, 500.0), -s * r.range(1300.0, 1900.0), r.range(800.0, 1000.0)],
        yaw: r.range(-PI, PI),
        vel: [0.0, 0.0, r.range(200.0, 400.0)],
        boost: 100.0,
        team: Team::Blue,
    };
    let mut cars = vec![below, waiting];
    cars.rotate_left(server);
    cars[1].team = Team::Orange;
    EpisodeStart { ball: BallStart { pos: ball, vel: ball_vel, ang_vel: [0.0; 3] }, cars }
}

/// How a rally ended.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Verdict {
    pub loser: usize,
    pub reason: String,
}

/// The state of play between two frames.
#[derive(Debug, Clone)]
pub struct Rally {
    /// Seat whose half the ball is in, and since when.
    pub side: usize,
    pub since: f32,
    /// Seat that last touched the ball (the server, to begin with).
    pub last_touch: usize,
    /// How often the ball has changed sides.
    pub crossings: u32,
    ball: [f32; 3],
}

impl Rally {
    pub fn new(server: usize, ball: [f32; 3]) -> Self {
        Self { side: server, since: 0.0, last_touch: server, crossings: 0, ball }
    }

    /// How long the ball may stay on this side in all.
    pub fn limit(&self) -> f32 {
        (CLOCK_SECS - CLOCK_STEP * self.crossings as f32).max(CLOCK_MIN)
    }

    /// Time the ball may still stay where it is.
    pub fn clock(&self, t: f32) -> f32 {
        (self.limit() - (t - self.since)).max(0.0)
    }

    /// Look at the next frame. `touched` says who hit the ball since the last one.
    pub fn judge(
        &mut self,
        t: f32,
        ball: [f32; 3],
        cars: [[f32; 3]; SEATS],
        touched: [bool; SEATS],
    ) -> Option<Verdict> {
        let lose = |loser, reason: &str| Some(Verdict { loser, reason: reason.to_string() });
        match touched {
            [true, true] => self.last_touch = self.side,
            [true, false] => self.last_touch = 0,
            [false, true] => self.last_touch = 1,
            [false, false] => {}
        }
        let before = std::mem::replace(&mut self.ball, ball);
        let side = (ball[1] >= 0.0) as usize;
        if side != self.side {
            self.side = side;
            self.since = t;
            self.crossings += 1;
            let part = before[1] / (before[1] - ball[1]);
            if before[2] + part * (ball[2] - before[2]) < NET {
                return lose(self.last_touch, "sent the ball under the net");
            }
        }
        if ball[2] < FLOOR {
            return lose(side, "let the ball come down");
        }
        if ball[2] > CEILING || ball[0].abs() > HALF_WIDTH || ball[1].abs() > HALF_LENGTH {
            return lose(self.last_touch, "sent the ball out");
        }
        for (seat, p) in cars.iter().enumerate() {
            let y = p[1] * sign(seat);
            if !(-REACH_OVER..=HALF_LENGTH).contains(&y)
                || p[0].abs() > HALF_WIDTH
                || !(FLOOR..=CEILING).contains(&p[2])
            {
                return lose(seat, "left their own half");
            }
        }
        if t - self.since > self.limit() {
            return lose(side, "kept the ball too long");
        }
        None
    }
}

struct Match {
    rally: Rally,
    verdict: Option<Verdict>,
    now: f32,
}

impl Referee for Match {
    fn check(&mut self, f: &EpisodeFrame) -> Option<String> {
        self.now = f.t;
        self.verdict = self.rally.judge(
            f.t,
            f.ball.pos,
            [f.cars[0].pos, f.cars[1].pos],
            [f.touched[0], f.touched[1]],
        );
        self.verdict.as_ref().map(|v| v.reason.clone())
    }

    fn view(&self, seat: usize) -> GameView {
        GameView {
            volley: Some(VolleyView {
                mine: self.rally.side == seat,
                clock: self.rally.clock(self.now),
                crossings: self.rally.crossings,
                touched_last: self.rally.last_touch == seat,
            }),
            // Everybody sees themselves at y < 0.
            turned: seat == 1,
            ..GameView::default()
        }
    }

    fn markers(&self) -> Vec<Marker> {
        // The top of the net.
        (-5..=5)
            .map(|i| Marker {
                pos: [i as f32 * HALF_WIDTH / 5.0, 0.0, NET],
                radius: 40.0,
                kind: MarkerKind::Accent,
            })
            .collect()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VolleySample {
    pub t: f32,
    pub ball: BallSnapshot,
    pub you: CarSnapshot,
    pub rival: CarSnapshot,
    /// Who touched the ball since the last sample.
    pub touched: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VolleyReport {
    pub seed: u64,
    /// `"you"`, `"rival"` or null if nobody won in time.
    pub winner: Option<String>,
    /// What the loser did.
    pub reason: Option<String>,
    pub secs: f32,
    /// How often the ball changed sides.
    pub crossings: u32,
    pub bot_errors: BotErrorLog,
    /// Faults of a rival you wrote yourself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rival_errors: Option<BotErrorLog>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub samples: Vec<VolleySample>,
}

impl VolleyReport {
    pub fn won(&self) -> bool {
        self.winner.as_deref() == Some("you")
    }
}

/// Play one rally: `you` in seat 0 against `rival`.
pub fn run_rally(
    seed: u64,
    you: Box<dyn BotController>,
    rival: Box<dyn BotController>,
) -> Result<(VolleyReport, EpisodeTrace)> {
    let start = serve(seed);
    let rally = Rally::new(server(seed), start.ball.pos);
    let mut game = Match { rally, verdict: None, now: 0.0 };
    let mut trace = run_episode(&courier_world(), &start, RALLY_SECS, &mut [you, rival], &mut game)?;
    let rival_errors = trace.errors.pop().filter(|e| e.fault_count > 0);
    let report = VolleyReport {
        seed,
        winner: game.verdict.as_ref().map(|v| ["rival", "you"][v.loser].to_string()),
        reason: game.verdict.map(|v| v.reason),
        secs: trace.secs(),
        crossings: game.rally.crossings,
        bot_errors: trace.errors.pop().unwrap_or_default(),
        rival_errors,
        samples: Vec::new(),
    };
    Ok((report, trace))
}

/// The recorded rally, for `--trace` and for visits.
pub fn volley_samples(trace: &EpisodeTrace) -> Vec<VolleySample> {
    trace
        .frames
        .iter()
        .map(|f| VolleySample {
            t: f.t,
            ball: f.ball.clone(),
            you: f.cars[0].clone(),
            rival: f.cars[1].clone(),
            touched: ["you", "rival"]
                .iter()
                .zip(&f.touched)
                .filter(|(_, hit)| **hit)
                .map(|(who, _)| who.to_string())
                .collect(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rollout::DT;
    use rocket_bench_runtime::JsBot;

    const HOME: [[f32; 3]; 2] = [[0.0, -1500.0, 800.0], [0.0, 1500.0, 800.0]];

    fn bot(body: &str) -> Box<dyn BotController> {
        let src = format!("globalThis.step = (obs) => {{ {body} }};");
        Box::new(JsBot::from_source("t".into(), &src).unwrap())
    }

    /// Follow a ball path through the rules; returns the verdict and when it fell.
    fn follow(server: usize, path: &[([f32; 3], [bool; 2])]) -> Option<(usize, String)> {
        let mut rally = Rally::new(server, path[0].0);
        path.iter()
            .enumerate()
            .find_map(|(k, &(ball, touched))| rally.judge(k as f32 * DT, ball, HOME, touched))
            .map(|v| (v.loser, v.reason))
    }

    #[test]
    fn whoever_is_to_blame_loses() {
        let no = [false; 2];
        let reason = |v: Option<(usize, String)>| v.map(|(l, r)| (l, r.split(' ').next().unwrap().to_string()));
        let of = |s: usize, path: &[([f32; 3], [bool; 2])]| reason(follow(s, path));
        let (mine, high, theirs) = ([0.0, -50.0, 900.0], [0.0, 60.0, 850.0], [0.0, 900.0, 140.0]);
        assert_eq!(of(0, &[(mine, no), (high, no)]), None);
        // Down on the other side: a point for the one who sent it there.
        assert_eq!(of(0, &[(mine, [true, false]), (high, no), (theirs, no)]), Some((1, "let".into())));
        // Too low over the net, out at the side and through the ceiling: the last one to touch it loses.
        assert_eq!(of(0, &[(mine, no), ([0.0, 60.0, 400.0], no)]), Some((0, "sent".into())));
        assert_eq!(of(1, &[(high, no), ([2300.0, 60.0, 900.0], no)]), Some((1, "sent".into())));
        assert_eq!(of(1, &[(high, [true, false]), ([0.0, 60.0, 1950.0], no)]), Some((0, "sent".into())));
        // Dawdling.
        let still = vec![(mine, no); 240];
        assert_eq!(of(0, &still), Some((0, "kept".into())));
        // Crossing the net resets the clock.
        let mut rally = Rally::new(0, mine);
        assert!((0..100).all(|k| rally.judge(k as f32 * DT, mine, HOME, no).is_none()));
        assert!((100..240).all(|k| rally.judge(k as f32 * DT, high, HOME, no).is_none()));
        assert_eq!((rally.side, rally.crossings), (1, 1));
        // And makes it shorter, but not forever.
        assert_eq!((rally.limit(), rally.clock(100.0 * DT + 1.5)), (6.5, 5.0));
        rally.crossings = 30;
        assert_eq!(rally.limit(), CLOCK_MIN);
    }

    #[test]
    fn cars_stay_in_their_own_half() {
        for (seat, p) in [
            (0, [0.0, 310.0, 800.0]),
            (0, [0.0, -3300.0, 800.0]),
            (1, [0.0, -310.0, 800.0]),
            (1, [2300.0, 900.0, 800.0]),
            (1, [0.0, 900.0, 100.0]),
        ] {
            let mut cars = HOME;
            cars[seat] = p;
            let mut rally = Rally::new(0, [0.0, -900.0, 900.0]);
            let v = rally.judge(0.0, [0.0, -900.0, 900.0], cars, [false; 2]).expect("out");
            assert_eq!((v.loser, v.reason.as_str()), (seat, "left their own half"));
        }
    }

    #[test]
    fn serves_are_seeded_fair_and_legal() {
        for seed in 0..200 {
            let s = serve(seed);
            assert_eq!(s, serve(seed));
            let who = server(seed);
            assert_eq!((s.ball.pos[1] > 0.0) as usize, who);
            let mut rally = Rally::new(who, s.ball.pos);
            assert_eq!(rally.judge(0.0, s.ball.pos, [s.cars[0].pos, s.cars[1].pos], [false; 2]), None);
            assert_eq!([s.cars[0].team, s.cars[1].team], [Team::Blue, Team::Orange]);
        }
        assert_eq!((0..200).map(server).sum::<usize>(), 100);
    }

    #[test]
    fn both_seats_see_the_same_picture() {
        // Two idle cars fall; each reports what it sees of itself, the rival and the ball.
        let look = "const me = obs.cars.find((c) => c.id === obs.my_car_id), it = obs.cars.find((c) => c !== me); \
                    if (!(me.pos[1] < 0 && it.pos[1] > 0)) throw new Error('not turned'); \
                    if (obs.volley.mine !== obs.ball.pos[1] < 0) throw new Error('whose ball?'); \
                    if (Math.abs(me.up[2] - 1) > 0.5) throw new Error('upside down'); \
                    return { controls: { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, \
                    jump: false, boost: false, handbrake: false } };";
        for seed in [6, 7] {
            let (r, trace) = run_rally(seed, bot(look), bot(look)).unwrap();
            assert_eq!(r.bot_errors.fault_count, 0, "{:?}", r.bot_errors);
            assert!(r.rival_errors.is_none(), "{:?}", r.rival_errors);
            assert!(r.secs < 5.0 && r.winner.is_some());
            let f = &trace.frames[10];
            assert!(f.cars[0].pos[1] < 0.0 && f.cars[1].pos[1] > 0.0, "the record is not turned");
        }
    }
}
