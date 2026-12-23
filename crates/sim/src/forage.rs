//! Foraging: a two-car game of telling and understanding.
//!
//! Six flowers stand in a ring. In every round one of them has nectar. The *scout* can see which,
//! but only the *forager* can pick, and nothing connects the two except what they see each other do.
//! This module holds the public rules; how any particular scout behaves is somebody else's file.

use crate::episode::{
    BallStart, CarStart, EpisodeFrame, EpisodeStart, EpisodeTrace, GameView, Referee, run_episode,
};
use crate::lab::SplitMix;
use crate::mutators::MutatorSpec;
use crate::rollout::DT;
use anyhow::Result;
use rocket_bench_protocol::{
    BOT_HZ, BotController, BotErrorLog, CarSnapshot, ForageResult, ForageView, Marker, MarkerKind,
};
use rocket_bench_runtime::JsBot;
use serde::{Deserialize, Serialize};
use std::f32::consts::{FRAC_PI_2, TAU};

pub const FLOWERS: usize = 6;
pub const ROUNDS: u32 = 12;
/// Distance of the flowers from the centre spot.
pub const RING_RADIUS: f32 = 2300.0;
/// A pick is a hop within this ground distance of a flower.
pub const PICK_RADIUS: f32 = 350.0;
pub const BREAK_SECS: f32 = 1.5;
pub const ROUND_SECS: f32 = 10.0;
pub const MAX_SECS: f32 = ROUNDS as f32 * (BREAK_SECS + ROUND_SECS);

const FORAGER: usize = 0;
const SCOUT: usize = 1;

/// Flower 0 is towards +y; the others follow in equal steps, flower 1 being on the +x side.
pub fn flowers() -> Vec<[f32; 3]> {
    (0..FLOWERS)
        .map(|i| {
            let a = TAU * i as f32 / FLOWERS as f32;
            [(RING_RADIUS * a.sin()).round(), (RING_RADIUS * a.cos()).round(), 0.0]
        })
        .collect()
}

/// Where the nectar is in each round. `salt` keeps the sequences of different settings apart.
fn nectar_sequence(seed: u64, salt: u64) -> Vec<usize> {
    let mut rng = SplitMix(seed.wrapping_mul(0x2545_f491_4f6c_dd1d) ^ salt);
    (0..ROUNDS).map(|_| (rng.next() >> 20) as usize % FLOWERS).collect()
}

fn start() -> EpisodeStart {
    let car = |pos| CarStart { pos, yaw: FRAC_PI_2, vel: [0.0; 3], boost: 100.0 };
    EpisodeStart {
        // The ball plays no part; it rests in a corner behind the ring.
        ball: BallStart { pos: [3000.0, -4600.0, 93.15], vel: [0.0; 3], ang_vel: [0.0; 3] },
        cars: vec![car([0.0, -1200.0, 17.0]), car([0.0, 0.0, 17.0])],
    }
}

/// How one round went.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ForageRound {
    pub round: u32,
    pub nectar: usize,
    pub picked: Option<usize>,
    pub correct: bool,
    /// When the round opened (end of the break) and when it ended (s).
    pub opened: f32,
    pub closed: f32,
}

struct Game {
    flowers: Vec<[f32; 3]>,
    nectar: Vec<usize>,
    done: Vec<ForageRound>,
    /// First tick of the current break and of the current round.
    break_start: u32,
    now: u32,
}

const BREAK_TICKS: u32 = (BREAK_SECS * BOT_HZ as f32) as u32;
const ROUND_TICKS: u32 = (ROUND_SECS * BOT_HZ as f32) as u32;

impl Game {
    fn new(seed: u64, salt: u64) -> Self {
        Self {
            flowers: flowers(),
            nectar: nectar_sequence(seed, salt),
            done: Vec::new(),
            break_start: 0,
            now: 0,
        }
    }

    fn opened_at(&self) -> u32 {
        self.break_start + BREAK_TICKS
    }

    fn pick(&self, car: &CarSnapshot) -> Option<usize> {
        if car.on_ground {
            return None;
        }
        self.flowers
            .iter()
            .position(|f| (f[0] - car.pos[0]).hypot(f[1] - car.pos[1]) <= PICK_RADIUS)
    }

    fn score(&self) -> u32 {
        self.done.iter().filter(|r| r.correct).count() as u32
    }
}

impl Referee for Game {
    fn check(&mut self, frame: &EpisodeFrame) -> Option<String> {
        self.now = frame.tick;
        let opened = self.opened_at();
        if frame.tick < opened {
            return None;
        }
        let picked = self.pick(&frame.cars[FORAGER]);
        if picked.is_some() || frame.tick >= opened + ROUND_TICKS {
            let nectar = self.nectar[self.done.len()];
            self.done.push(ForageRound {
                round: self.done.len() as u32,
                nectar,
                picked,
                correct: picked == Some(nectar),
                opened: opened as f32 * DT,
                closed: frame.t,
            });
            self.break_start = frame.tick;
        }
        (self.done.len() == ROUNDS as usize).then(|| "all rounds played".to_string())
    }

    fn view(&self, car: usize) -> GameView {
        let opened = self.opened_at();
        let open = self.now >= opened;
        let until = if open { opened + ROUND_TICKS } else { opened };
        GameView {
            forage: Some(ForageView {
                round: self.done.len() as u32,
                rounds: ROUNDS,
                open,
                time_left: (until - self.now) as f32 * DT,
                flowers: self.flowers.clone(),
                last: self.done.last().map(|r| ForageResult { nectar: r.nectar, picked: r.picked }),
                score: self.score(),
                nectar: (car == SCOUT).then(|| self.nectar.get(self.done.len()).copied()).flatten(),
            }),
            ..GameView::default()
        }
    }

    fn markers(&self) -> Vec<Marker> {
        let target = self.nectar.get(self.done.len()).copied();
        self.flowers
            .iter()
            .enumerate()
            .map(|(i, &pos)| Marker {
                pos,
                radius: PICK_RADIUS,
                kind: if target == Some(i) { MarkerKind::Target } else { MarkerKind::Place },
            })
            .collect()
    }
}

/// Load a scout: a bot whose script can read its personal `TRAITS`.
pub fn load_scout(source: &str, traits: &serde_json::Value) -> Result<JsBot> {
    JsBot::from_source("js:scout".into(), &format!("var TRAITS = {traits}; {source}"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CarSample {
    pub pos: [f32; 3],
    pub vel: [f32; 3],
    pub forward: [f32; 3],
    pub on_ground: bool,
}

impl From<&CarSnapshot> for CarSample {
    fn from(c: &CarSnapshot) -> Self {
        let r1 = |v: [f32; 3]| v.map(|x| (x * 10.0).round() / 10.0);
        Self {
            pos: r1(c.pos),
            vel: r1(c.vel),
            forward: c.forward.map(|x| (x * 1000.0).round() / 1000.0),
            on_ground: c.on_ground,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForageSample {
    pub t: f32,
    pub forager: CarSample,
    pub scout: CarSample,
}

/// One game, as both players could have seen it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForageReport {
    pub score: u32,
    pub rounds: Vec<ForageRound>,
    pub bot_errors: BotErrorLog,
    /// Faults of a scout you wrote yourself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scout_errors: Option<BotErrorLog>,
    pub samples: Vec<ForageSample>,
}

/// Play one game. The trace also holds what the players intended and may only be shown to people.
pub fn run_forage(
    seed: u64,
    salt: u64,
    forager: Box<dyn BotController>,
    scout: Box<dyn BotController>,
) -> Result<(ForageReport, EpisodeTrace)> {
    let mut game = Game::new(seed, salt);
    let mut trace =
        run_episode(&MutatorSpec::default(), None, &start(), MAX_SECS + 1.0, &mut [forager, scout], &mut game)?;
    let scout_errors = trace.errors.pop().filter(|e| e.fault_count > 0);
    let report = ForageReport {
        score: game.score(),
        rounds: game.done,
        bot_errors: trace.errors.pop().unwrap_or_default(),
        scout_errors,
        samples: trace
            .frames
            .iter()
            .map(|f| ForageSample {
                t: f.t,
                forager: (&f.cars[FORAGER]).into(),
                scout: (&f.cars[SCOUT]).into(),
            })
            .collect(),
    };
    Ok((report, trace))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn bot(body: &str) -> Box<dyn BotController> {
        let src = format!(
            "const C = (o) => Object.assign({{ throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, \
             boost: false, handbrake: false }}, o); \
             const drive = (me, to, jump) => {{ const dx = to[0] - me.pos[0], dy = to[1] - me.pos[1]; \
             const a = Math.atan2(dy, dx) - Math.atan2(me.forward[1], me.forward[0]); \
             return {{ controls: C({{ throttle: 0.7, steer: Math.max(-1, Math.min(1, 3 * Math.sin(a) + (Math.cos(a) < 0 ? 1 : 0))), \
             jump: jump && Math.hypot(dx, dy) < 250 }}) }}; }}; \
             globalThis.step = (obs) => {{ const me = obs.cars.find((c) => c.id === obs.my_car_id), f = obs.forage; {body} }};"
        );
        Box::new(JsBot::from_source("t".into(), &src).unwrap())
    }

    const IDLE: &str = "return { controls: C({}) };";
    /// Always hops at flower 3, the one behind it at the start.
    const STUBBORN: &str = "return drive(me, f.flowers[3], f.open);";

    #[test]
    fn a_hop_picks_and_driving_over_a_flower_does_not() {
        let (hop, trace) = run_forage(4, 1, bot(STUBBORN), bot(IDLE)).unwrap();
        assert_eq!((hop.bot_errors.fault_count, hop.rounds.len()), (0, 12), "{:?}", hop.bot_errors);
        assert!(hop.rounds.iter().filter(|r| r.picked == Some(3)).count() >= 8, "{:?}", hop.rounds);
        assert_eq!(hop.score as usize, hop.rounds.iter().filter(|r| r.nectar == 3 && r.picked == Some(3)).count());
        for r in &hop.rounds {
            assert_eq!(r.correct, r.picked == Some(r.nectar));
            assert!(r.closed >= r.opened && r.closed <= r.opened + ROUND_SECS + 1e-3);
        }
        assert!((hop.rounds[1].opened - hop.rounds[0].closed - BREAK_SECS).abs() < 1e-3);
        assert_eq!(trace.ended.as_deref(), Some("all rounds played"));

        let (roll, _) = run_forage(4, 1, bot("return drive(me, f.flowers[3], false);"), bot(IDLE)).unwrap();
        assert!(roll.samples.iter().any(|s| (s.forager.pos[1] + RING_RADIUS).abs() < 200.0), "it did drive there");
        assert!(roll.rounds.iter().all(|r| r.picked.is_none()));
        assert_eq!((roll.rounds.len(), roll.score), (12, 0));
    }

    #[test]
    fn hops_during_the_break_do_not_count() {
        let mut g = Game::new(1, 1);
        let (_, trace) = run_forage(1, 1, bot(IDLE), bot(IDLE)).unwrap();
        let mut frame = trace.frames[0].clone();
        frame.cars[FORAGER].pos = [0.0, RING_RADIUS, 60.0];
        frame.cars[FORAGER].on_ground = false;
        for tick in 0..BREAK_TICKS {
            frame.tick = tick;
            g.check(&frame);
            assert!(g.done.is_empty() && !g.view(FORAGER).forage.unwrap().open);
        }
        frame.tick = BREAK_TICKS;
        g.check(&frame);
        assert_eq!(g.done[0].picked, Some(0));
        // Still in the air: the next round has its own break first.
        frame.tick += 1;
        g.check(&frame);
        assert_eq!(g.done.len(), 1);
    }

    #[test]
    fn only_the_scout_can_see_the_nectar() {
        let g = Game::new(7, 7);
        let see = |car| serde_json::to_value(g.view(car).forage.unwrap()).unwrap();
        assert_eq!(see(SCOUT)["nectar"], json!(g.nectar[0]));
        assert!(see(FORAGER).get("nectar").is_none());
        // Nor does the forager's sandbox get it by any other route.
        let spy = "if (JSON.stringify(obs).split('nectar').length > (f.last ? 2 : 1)) throw new Error('leak'); return { controls: C({}) };";
        let (r, _) = run_forage(7, 7, bot(spy), bot(IDLE)).unwrap();
        assert_eq!(r.bot_errors.fault_count, 0, "{:?}", r.bot_errors);
        let (r, _) = run_forage(7, 7, bot(IDLE), bot("if (f.nectar === undefined) throw new Error('blind'); return { controls: C({}) };")).unwrap();
        assert!(r.scout_errors.is_none(), "{:?}", r.scout_errors);
    }

    #[test]
    fn nectar_depends_on_seed_and_salt_and_is_fair() {
        assert_eq!(nectar_sequence(3, 9), nectar_sequence(3, 9));
        assert_ne!(nectar_sequence(3, 9), nectar_sequence(3, 10));
        assert_ne!(nectar_sequence(3, 9), nectar_sequence(4, 9));
        let mut count = [0; FLOWERS];
        (0..500).flat_map(|s| nectar_sequence(s, 5)).for_each(|n| count[n] += 1);
        assert!(count.iter().all(|c| (880..1120).contains(c)), "{count:?}");
    }

    #[test]
    fn scouts_read_their_traits_and_games_are_bit_identical() {
        let src = "globalThis.step = () => { if (TRAITS.wild !== 1) throw new Error('tame'); return { controls: { throttle: 0.3, \
                   steer: 1, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false } }; };";
        let play = |wild| {
            run_forage(2, 2, bot(STUBBORN), Box::new(load_scout(src, &json!({ "wild": wild })).unwrap())).unwrap().0
        };
        let (a, b) = (play(1), play(1));
        assert!(a.scout_errors.is_none());
        assert_eq!(serde_json::to_string(&a).unwrap(), serde_json::to_string(&b).unwrap());
        assert!(play(2).scout_errors.unwrap().messages[0].contains("tame"));
    }
}
