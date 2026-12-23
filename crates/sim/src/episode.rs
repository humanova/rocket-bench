//! Free-form episodes: any number of cars, an optional extra law of nature, an optional referee.
//!
//! The v1.1 drills keep their own single-car loop in [`crate::rollout`]. The v2 games ([`crate::lab`],
//! [`crate::forage`], [`crate::courier`]) all run here.

use crate::arena_mesh::ensure_rocketsim_initialized;
use crate::convert::{ball_snapshot, controls_to_rs, extract_pads, extract_static_pads, snapshot_cars};
use crate::mutators::{MutatorSpec, apply_mutators};
use crate::rollout::{DRILL_MODE, DT};
use crate::stepper::Stepper;
use anyhow::{Result, ensure};
use rocket_bench_protocol::{
    BOT_HZ, BallSnapshot, BotController, BotErrorLog, BotIntent, BotObservation, Bounce,
    CUSTOM_PROFILE, CarControls, CarFrame, CarSnapshot, ForageView, LawInput, Marker, MatchMeta,
    MatchStats, PHYSICS_HZ, PROTOCOL_VERSION, PadStatic, ReplayFile, ReplayFrame, ReplayHeader,
    TICKS_PER_BOT_STEP, Team, WorldLaw, arena_dims, deterministic_match_id,
};
use rocketsim_rs::{
    math::{Angle, Vec3},
    sim::{Arena, BallState, CarState},
};
use serde::{Deserialize, Serialize};
use std::pin::Pin;

fn is_zero(v: &[f32; 3]) -> bool {
    *v == [0.0; 3]
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BallStart {
    pub pos: [f32; 3],
    #[serde(default)]
    pub vel: [f32; 3],
    /// Spin (rad/s).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub ang_vel: [f32; 3],
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CarStart {
    pub pos: [f32; 3],
    /// Heading in radians; pi/2 faces +Y.
    pub yaw: f32,
    #[serde(default)]
    pub vel: [f32; 3],
    #[serde(default)]
    pub boost: f32,
}

/// Where everything starts. All cars are Blue and attack +Y.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EpisodeStart {
    pub ball: BallStart,
    pub cars: Vec<CarStart>,
}

impl EpisodeStart {
    fn numbers(&self) -> impl Iterator<Item = f32> + '_ {
        let ball = [self.ball.pos, self.ball.vel, self.ball.ang_vel].into_iter().flatten();
        let cars = self.cars.iter().flat_map(|c| {
            c.pos.into_iter().chain(c.vel).chain([c.yaw, c.boost])
        });
        ball.chain(cars).collect::<Vec<_>>().into_iter()
    }

    /// Reject starts the engine cannot simulate sensibly (outside the arena, absurd speeds).
    pub fn validate(&self) -> Result<()> {
        ensure!(self.numbers().all(f32::is_finite), "start state contains a non-finite number");
        let inside = |p: [f32; 3], z_min: f32| {
            p[0].abs() <= arena_dims::HALF_WIDTH
                && p[1].abs() <= arena_dims::HALF_LENGTH
                && (z_min..=arena_dims::HEIGHT).contains(&p[2])
        };
        let speed = |v: [f32; 3]| v.iter().map(|x| x * x).sum::<f32>().sqrt();
        ensure!(inside(self.ball.pos, 90.0), "the ball must start inside the arena (z >= 90)");
        ensure!(speed(self.ball.vel) <= 6000.0, "the ball cannot start faster than 6000 uu/s");
        ensure!(speed(self.ball.ang_vel) <= 6.0, "the ball cannot spin faster than 6 rad/s");
        for c in &self.cars {
            ensure!(inside(c.pos, 15.0), "cars must start inside the arena (z >= 15)");
            ensure!(speed(c.vel) <= 2300.0, "cars cannot start faster than 2300 uu/s");
        }
        Ok(())
    }

    /// Seed derived from the state itself: stable, but it says nothing about which episode it is.
    fn seed(&self) -> u64 {
        let h = self.numbers().fold(0xcbf2_9ce4_8422_2325_u64, |h, v| {
            (h ^ u64::from(v.to_bits())).wrapping_mul(0x0000_0100_0000_01b3)
        });
        (h ^ (h >> 32)) & 0xffff_ffff
    }
}

/// World state at one 30 Hz tick, before the bots act on it.
#[derive(Debug, Clone)]
pub struct EpisodeFrame {
    pub tick: u32,
    pub t: f32,
    pub ball: BallSnapshot,
    pub cars: Vec<CarSnapshot>,
    /// Which cars touched the ball since the previous frame.
    pub touched: Vec<bool>,
    /// The last bounce since the previous frame.
    pub bounce: Option<Bounce>,
    /// What the law reported about itself. Hidden laws may put secrets here: replays only.
    pub law_debug: Option<serde_json::Value>,
    pub intents: Vec<Option<BotIntent>>,
}

/// Game-specific additions to one car's observation.
#[derive(Debug, Clone, Default)]
pub struct GameView {
    pub beacons: Vec<[f32; 3]>,
    pub forage: Option<ForageView>,
}

/// Runs the rules of a game on top of the physics.
pub trait Referee {
    /// Look at a new state. `Some(reason)` ends the episode.
    fn check(&mut self, frame: &EpisodeFrame) -> Option<String>;
    /// What car number `car` gets to see besides the physics.
    fn view(&self, _car: usize) -> GameView {
        GameView::default()
    }
    /// Points of interest for the viewer.
    fn markers(&self) -> Vec<Marker> {
        Vec::new()
    }
}

/// Lets an episode run to its time limit.
pub struct NoReferee;

impl Referee for NoReferee {
    fn check(&mut self, _: &EpisodeFrame) -> Option<String> {
        None
    }
}

#[derive(Debug, Clone, Default)]
pub struct EpisodeTrace {
    pub frames: Vec<EpisodeFrame>,
    /// Referee markers per frame.
    pub markers: Vec<Vec<Marker>>,
    /// Bot faults per car.
    pub errors: Vec<BotErrorLog>,
    /// Faults raised by the law; the ball feels nothing extra on those ticks.
    pub law_errors: BotErrorLog,
    /// Set when the referee ended the episode early.
    pub ended: Option<String>,
    pads: Vec<PadStatic>,
}

impl EpisodeTrace {
    pub fn secs(&self) -> f32 {
        self.frames.last().map_or(0.0, |f| f.t)
    }

    /// Convert to the replay format of the viewer. `score` is shown on the blue side.
    pub fn to_replay(&self, mode: &str, name: &str, seed: u64, score: &dyn Fn(usize) -> u16) -> ReplayFile {
        let secs = self.secs();
        let frames: Vec<_> = self
            .frames
            .iter()
            .enumerate()
            .map(|(i, f)| ReplayFrame {
                tick: f.tick,
                time_remaining: secs - f.t,
                is_overtime: false,
                score_blue: score(i),
                score_orange: 0,
                ball_pos: f.ball.pos,
                ball_vel: f.ball.vel,
                ball_ang_vel: f.ball.ang_vel,
                cars: f
                    .cars
                    .iter()
                    .zip(&f.intents)
                    .map(|(c, intent)| CarFrame {
                        id: c.id,
                        team: c.team,
                        pos: c.pos,
                        vel: c.vel,
                        forward: c.forward,
                        right: c.right,
                        up: c.up,
                        boost: c.boost,
                        on_ground: c.on_ground,
                        is_supersonic: c.is_supersonic,
                        is_demoed: c.is_demoed,
                        controls: c.controls,
                        intent: intent.clone(),
                    })
                    .collect(),
                pad_active_mask: 0,
                markers: self.markers.get(i).cloned().unwrap_or_default(),
            })
            .collect();
        ReplayFile {
            header: ReplayHeader {
                version: PROTOCOL_VERSION,
                match_id: deterministic_match_id(seed, &[mode, name]),
                created_at: chrono::Utc::now().to_rfc3339(),
                mode: mode.to_string(),
                tick_rate_hz: BOT_HZ,
                duration_secs: secs,
                seed,
                blue_bot: name.to_string(),
                orange_bot: "-".into(),
                final_score_blue: frames.last().map_or(0, |f| f.score_blue),
                final_score_orange: 0,
                winner: None,
                forfeited_by: None,
                physics_profile: CUSTOM_PROFILE.to_string(),
                pads: self.pads.clone(),
            },
            events: Vec::new(),
            stats: MatchStats { total_ticks: self.frames.len() as u32, ..Default::default() },
            frames,
        }
    }
}

/// Applies a [`WorldLaw`] around single physics ticks and reports contacts back to it.
struct LawHost<'a> {
    law: Option<&'a mut dyn WorldLaw>,
    world_gravity: Vec3,
    keep_per_tick: f32,
    ticks: u32,
    bounce: Option<Bounce>,
    debug: Option<serde_json::Value>,
}

impl LawHost<'_> {
    fn before_tick(&mut self, mut arena: Pin<&mut Arena>, log: &mut BotErrorLog) {
        let Some(law) = self.law.as_deref_mut() else { return };
        let mut ball = arena.as_mut().get_ball();
        let dt = 1.0 / PHYSICS_HZ as f32;
        let input =
            LawInput { t: self.ticks as f32 * dt, dt, ball: ball_snapshot(&ball), bounce: self.bounce };
        match law.step(&input) {
            Ok(out) => {
                self.debug = out.debug;
                if !is_zero(&out.ball) {
                    ball.vel.x += out.ball[0] * dt;
                    ball.vel.y += out.ball[1] * dt;
                    ball.vel.z += out.ball[2] * dt;
                    arena.as_mut().set_ball(ball);
                }
            }
            Err(fault) => log.record(format_args!("t = {:.3}", input.t), &fault),
        }
    }

    /// Classify what happened to the ball during the tick that took it from `before` to `after`.
    fn after_tick(&mut self, before: &BallState, after: &BallState, touch: bool) -> Option<Bounce> {
        self.ticks += 1;
        let dt = 1.0 / PHYSICS_HZ as f32;
        let free = |v: f32, g: f32| (v + g * dt) * self.keep_per_tick;
        let g = self.world_gravity;
        let dv = [
            after.vel.x - free(before.vel.x, g.x),
            after.vel.y - free(before.vel.y, g.y),
            after.vel.z - free(before.vel.z, g.z),
        ];
        let speed = dv.iter().map(|x| x * x).sum::<f32>().sqrt();
        self.bounce = (!touch && speed >= Bounce::MIN_SPEED)
            .then(|| Bounce { normal: dv.map(|x| x / speed), speed });
        self.bounce
    }
}

fn place(arena: &mut Pin<&mut Arena>, start: &EpisodeStart, roster: &[(u32, Team)]) -> Result<()> {
    let v3 = |a: [f32; 3]| Vec3::new(a[0], a[1], a[2]);
    for (c, &(id, _)) in start.cars.iter().zip(roster) {
        let cs = CarState {
            pos: v3(c.pos),
            vel: v3(c.vel),
            rot_mat: Angle { yaw: c.yaw, pitch: 0.0, roll: 0.0 }.to_rotmat(),
            boost: c.boost.clamp(0.0, 100.0),
            ..CarState::default()
        };
        arena.as_mut().set_car(id, cs)?;
    }
    arena.as_mut().set_ball(BallState {
        pos: v3(start.ball.pos),
        vel: v3(start.ball.vel),
        ang_vel: v3(start.ball.ang_vel),
        ..BallState::default()
    });
    Ok(())
}

/// Play one episode with one controller per car.
pub fn run_episode(
    world: &MutatorSpec,
    law: Option<&mut dyn WorldLaw>,
    start: &EpisodeStart,
    max_secs: f32,
    bots: &mut [Box<dyn BotController>],
    referee: &mut dyn Referee,
) -> Result<EpisodeTrace> {
    start.validate()?;
    ensure!(max_secs.is_finite() && max_secs > 0.0, "duration must be a positive number of seconds");
    ensure!(bots.len() == start.cars.len(), "need exactly one controller per car");
    ensure_rocketsim_initialized();

    let mut arena = Arena::default_standard();
    apply_mutators(arena.pin_mut(), world);
    let roster: Vec<(u32, Team)> =
        start.cars.iter().map(|_| (Stepper::add_car(arena.pin_mut(), Team::Blue), Team::Blue)).collect();
    let mut stepper = Stepper::new(roster.clone(), start.seed(), world.car_max_speed);
    place(&mut arena.pin_mut(), start, &roster)?;

    let mut out = EpisodeTrace {
        errors: vec![BotErrorLog::default(); bots.len()],
        pads: extract_static_pads(&arena),
        ..Default::default()
    };
    let seed = start.seed();
    for ((bot, &(car_id, team)), log) in bots.iter_mut().zip(&roster).zip(&mut out.errors) {
        let meta = MatchMeta {
            match_id: deterministic_match_id(seed, &[DRILL_MODE]),
            team,
            car_id,
            bot_hz: BOT_HZ,
            mode: DRILL_MODE.to_string(),
            seed,
        };
        if let Err(fault) = bot.reset(&meta) {
            log.record("reset", &fault);
        }
    }

    let cfg = arena.get_mutator_config();
    let mut host = LawHost {
        law,
        world_gravity: cfg.gravity,
        keep_per_tick: (1.0 - cfg.ball_drag).powf(1.0 / PHYSICS_HZ as f32),
        ticks: 0,
        bounce: None,
        debug: None,
    };
    if let Some(Err(fault)) = host.law.as_deref_mut().map(|l| l.reset()) {
        out.law_errors.record("reset", &fault);
    }

    let max_ticks = (max_secs * BOT_HZ as f32).round().max(1.0) as u32;
    let mut last_hit = vec![0_u64; bots.len()];
    let mut touched = vec![false; bots.len()];
    let mut bounce = None;
    for tick in 0..=max_ticks {
        let ball = arena.pin_mut().get_ball();
        let mut frame = EpisodeFrame {
            tick,
            t: tick as f32 * DT,
            ball: ball_snapshot(&ball),
            cars: snapshot_cars(arena.pin_mut(), &roster),
            touched: std::mem::replace(&mut touched, vec![false; bots.len()]),
            bounce: bounce.take(),
            law_debug: host.debug.clone(),
            intents: vec![None; bots.len()],
        };
        out.ended = referee.check(&frame);
        out.markers.push(referee.markers());
        if out.ended.is_some() || tick == max_ticks {
            out.frames.push(frame);
            break;
        }

        let (pads, _) = extract_pads(&arena);
        for (i, bot) in bots.iter_mut().enumerate() {
            let game = referee.view(i);
            let obs = BotObservation {
                tick,
                time_remaining: (max_ticks - tick) as f32 * DT,
                is_overtime: false,
                is_kickoff_pause: false,
                score_blue: 0,
                score_orange: 0,
                my_car_id: roster[i].0,
                my_team: roster[i].1,
                ball: frame.ball.clone(),
                cars: frame.cars.clone(),
                pads: pads.clone(),
                beacons: game.beacons,
                forage: game.forage,
            };
            let controls = match bot.step(&obs) {
                Ok(o) => {
                    frame.intents[i] = o.intent.map(BotIntent::sanitized);
                    o.controls
                }
                Err(fault) => {
                    out.errors[i].record(format_args!("tick {tick}"), &fault);
                    CarControls::default()
                }
            };
            arena.pin_mut().set_car_controls(roster[i].0, controls_to_rs(controls))?;
        }
        out.frames.push(frame);

        for _ in 0..TICKS_PER_BOT_STEP {
            host.before_tick(arena.pin_mut(), &mut out.law_errors);
            let before = arena.pin_mut().get_ball();
            stepper.step(arena.pin_mut(), 1);
            let mut touch = false;
            for (i, &(id, _)) in roster.iter().enumerate() {
                let hit = arena.pin_mut().get_car(id).ball_hit_info;
                if hit.is_valid && hit.tick_count_when_hit > last_hit[i] {
                    last_hit[i] = hit.tick_count_when_hit;
                    touched[i] = true;
                    touch = true;
                }
            }
            let after = arena.pin_mut().get_ball();
            bounce = host.after_tick(&before, &after, touch).or(bounce);
        }
    }
    Ok(out)
}
