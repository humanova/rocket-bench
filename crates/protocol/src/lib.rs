use anyhow::Result;
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};

pub const PROTOCOL_VERSION: u32 = 1;
pub const PHYSICS_HZ: u32 = 120;
pub const BOT_HZ: u32 = 30;
pub const TICKS_PER_BOT_STEP: u32 = PHYSICS_HZ / BOT_HZ; // 4

/// `ReplayHeader::physics_profile` of a match under unmodified RocketSim constants.
pub const STANDARD_PROFILE: &str = "standard";
/// `ReplayHeader::physics_profile` of a match under constants that have no profile name.
pub const CUSTOM_PROFILE: &str = "custom";

/// Standard vehicular-soccer arena constants (Unreal Units).
pub mod arena_dims {
    pub const HALF_WIDTH: f32 = 4096.0;
    pub const HALF_LENGTH: f32 = 5120.0;
    pub const HEIGHT: f32 = 2048.0;
    pub const CORNER_CUT: f32 = 1152.0;
    pub const GOAL_HALF_WIDTH: f32 = 892.755;
    pub const GOAL_HEIGHT: f32 = 642.775;
    pub const GOAL_DEPTH: f32 = 880.0;
    pub const BALL_RADIUS: f32 = 92.75;
    pub const FLOOR_WALL_RAMP: f32 = 256.0;
    pub const CEIL_WALL_RAMP: f32 = 256.0;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Team {
    Blue,
    Orange,
}

impl Team {
    pub fn opponent(self) -> Self {
        match self {
            Team::Blue => Team::Orange,
            Team::Orange => Team::Blue,
        }
    }

    /// Y-sign of the goal this team attacks (+1.0 for Blue -> +Y, -1.0 for Orange -> -Y).
    pub fn attack_y_sign(self) -> f32 {
        match self {
            Team::Blue => 1.0,
            Team::Orange => -1.0,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct CarControls {
    pub throttle: f32,
    pub steer: f32,
    pub pitch: f32,
    pub yaw: f32,
    pub roll: f32,
    pub jump: bool,
    pub boost: bool,
    pub handbrake: bool,
}

impl CarControls {
    pub fn clamped(self) -> Self {
        fn clean(v: f32) -> f32 {
            if v.is_finite() {
                v.clamp(-1.0, 1.0)
            } else {
                0.0
            }
        }
        Self {
            throttle: clean(self.throttle),
            steer: clean(self.steer),
            pitch: clean(self.pitch),
            yaw: clean(self.yaw),
            roll: clean(self.roll),
            jump: self.jump,
            boost: self.boost,
            handbrake: self.handbrake,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct BotIntent {
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_pos: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aim_point: Option<[f32; 3]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub planned_path: Vec<[f32; 3]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub predicted_ball: Vec<[f32; 3]>,
}

fn clean_vec3(v: [f32; 3]) -> Option<[f32; 3]> {
    if v.iter().all(|x| x.is_finite()) {
        Some([
            v[0].clamp(-10000.0, 10000.0),
            v[1].clamp(-10000.0, 10000.0),
            v[2].clamp(-1000.0, 5000.0),
        ])
    } else {
        None
    }
}

/// Truncate `s` to at most `max_bytes` bytes without ever splitting a UTF-8 code point.
///
/// `String::truncate` panics when the cut lands inside a multi-byte character, so a bot that
/// returned a long emoji/CJK label could crash the verifier.
pub fn truncate_utf8(s: &mut String, max_bytes: usize) {
    if s.len() <= max_bytes {
        return;
    }
    let mut end = max_bytes;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s.truncate(end);
}

impl BotIntent {
    pub const MAX_ROLE_BYTES: usize = 24;
    pub const MAX_LABEL_BYTES: usize = 72;

    pub fn sanitized(mut self) -> Self {
        truncate_utf8(&mut self.role, Self::MAX_ROLE_BYTES);
        truncate_utf8(&mut self.label, Self::MAX_LABEL_BYTES);
        self.target_pos = self.target_pos.and_then(clean_vec3);
        self.aim_point = self.aim_point.and_then(clean_vec3);
        self.planned_path = self
            .planned_path
            .into_iter()
            .filter_map(clean_vec3)
            .take(16)
            .collect();
        self.predicted_ball = self
            .predicted_ball
            .into_iter()
            .filter_map(clean_vec3)
            .take(24)
            .collect();
        self
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BotStepOutput {
    pub controls: CarControls,
    #[serde(default)]
    pub intent: Option<BotIntent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BallSnapshot {
    pub pos: [f32; 3],
    pub vel: [f32; 3],
    pub ang_vel: [f32; 3],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CarSnapshot {
    pub id: u32,
    pub team: Team,
    pub pos: [f32; 3],
    pub vel: [f32; 3],
    pub ang_vel: [f32; 3],
    pub forward: [f32; 3],
    pub right: [f32; 3],
    pub up: [f32; 3],
    pub boost: f32,
    pub on_ground: bool,
    pub has_flip: bool,
    pub is_supersonic: bool,
    pub is_demoed: bool,
    pub demo_timer: f32,
    pub controls: CarControls,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PadSnapshot {
    pub id: u8,
    pub pos: [f32; 3],
    pub is_big: bool,
    pub is_active: bool,
    pub cooldown: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PadStatic {
    pub id: u8,
    pub pos: [f32; 3],
    pub is_big: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BotObservation {
    pub tick: u32,
    pub time_remaining: f32,
    pub is_overtime: bool,
    pub is_kickoff_pause: bool,
    pub score_blue: u16,
    pub score_orange: u16,
    pub my_car_id: u32,
    pub my_team: Team,
    pub ball: BallSnapshot,
    pub cars: Vec<CarSnapshot>,
    pub pads: Vec<PadSnapshot>,
    /// Courier runs only: the next beacon the ball has to visit, then the one after it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub beacons: Vec<[f32; 3]>,
    /// Foraging games only: the state of the game.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub forage: Option<ForageView>,
}

/// Public state of a foraging game (see `rocket_bench_sim::forage` for the rules).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ForageView {
    /// Current round, counted from 0.
    pub round: u32,
    pub rounds: u32,
    /// False during the break before each round, when picks do not count.
    pub open: bool,
    /// Seconds until the break or the round ends.
    pub time_left: f32,
    pub flowers: Vec<[f32; 3]>,
    /// How the previous round ended; null in round 0.
    pub last: Option<ForageResult>,
    /// Rounds won so far.
    pub score: u32,
    /// Index of the flower with nectar. Only the scout can see it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nectar: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ForageResult {
    /// The flower that had the nectar.
    pub nectar: usize,
    /// The flower that was picked; null if time ran out.
    pub picked: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchMeta {
    pub match_id: String,
    pub team: Team,
    pub car_id: u32,
    pub bot_hz: u32,
    pub mode: String,
    pub seed: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    Kickoff,
    Goal,
    Shot,
    Save,
    Demo,
    AerialTouch,
    Overtime,
    BotFault,
    MatchEnd,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchEvent {
    pub tick: u32,
    pub time: f32,
    pub kind: EventKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub team: Option<Team>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub car_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pos: Option<[f32; 3]>,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CarFrame {
    pub id: u32,
    pub team: Team,
    pub pos: [f32; 3],
    pub vel: [f32; 3],
    pub forward: [f32; 3],
    pub right: [f32; 3],
    pub up: [f32; 3],
    pub boost: f32,
    pub on_ground: bool,
    pub is_supersonic: bool,
    pub is_demoed: bool,
    pub controls: CarControls,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub intent: Option<BotIntent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReplayFrame {
    pub tick: u32,
    pub time_remaining: f32,
    pub is_overtime: bool,
    pub score_blue: u16,
    pub score_orange: u16,
    pub ball_pos: [f32; 3],
    pub ball_vel: [f32; 3],
    pub ball_ang_vel: [f32; 3],
    pub cars: Vec<CarFrame>,
    pub pad_active_mask: u64,
    /// Task-specific points of interest for the viewer.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub markers: Vec<Marker>,
}

/// A translucent sphere drawn by the viewer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Marker {
    pub pos: [f32; 3],
    pub radius: f32,
    pub kind: MarkerKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarkerKind {
    /// Where the bot should go now.
    Target,
    /// A place that matters, but not now.
    Place,
    /// Where a prediction puts the ball.
    Ghost,
    /// Anything else, in a contrasting colour.
    Accent,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TeamStats {
    pub goals: u16,
    pub shots: u16,
    pub saves: u16,
    pub demos: u16,
    pub touches: u32,
    pub aerial_touches: u16,
    pub bot_faults: u32,
    pub avg_step_us: f32,
    #[serde(default)]
    pub avg_dist_to_ball: f32,
    #[serde(default)]
    pub double_commit_pct: f32,
    #[serde(default)]
    pub avg_boost: f32,
    #[serde(default)]
    pub zero_boost_pct: f32,
    #[serde(default)]
    pub offensive_half_pct: f32,
}

/// Per-car participation telemetry over live play (kickoff pauses, goal holds and demo
/// timeouts excluded). Lets a verifier tell a rotating squad from one attacker plus parked cars.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CarActivity {
    pub car_id: u32,
    pub team: Team,
    /// Ball touches by this car.
    pub touches: u32,
    /// Ground-plane distance actually driven/flown (uu); respawn and kickoff teleports excluded.
    pub distance_uu: f32,
    /// `distance_uu` divided by live seconds (uu/s).
    pub avg_speed: f32,
    /// Number of distinct 1024 x 1024 uu pitch cells visited (the full pitch has 80).
    pub cells_visited: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MatchStats {
    pub blue: TeamStats,
    pub orange: TeamStats,
    pub sim_wall_ms: u64,
    pub total_ticks: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub car_activity: Vec<CarActivity>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReplayHeader {
    pub version: u32,
    pub match_id: String,
    pub created_at: String,
    pub mode: String,
    pub tick_rate_hz: u32,
    pub duration_secs: f32,
    pub seed: u64,
    pub blue_bot: String,
    pub orange_bot: String,
    pub final_score_blue: u16,
    pub final_score_orange: u16,
    pub winner: Option<Team>,
    /// Set when a team exceeded the consecutive-fault limit. The forfeiting team loses the
    /// match whatever the scoreboard says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub forfeited_by: Option<Team>,
    /// Physics world the match was played in, so viewers can show it. Replays recorded before this
    /// field existed were all standard.
    #[serde(default = "standard_profile")]
    pub physics_profile: String,
    pub pads: Vec<PadStatic>,
}

fn standard_profile() -> String {
    STANDARD_PROFILE.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReplayFile {
    pub header: ReplayHeader,
    pub events: Vec<MatchEvent>,
    pub stats: MatchStats,
    pub frames: Vec<ReplayFrame>,
}

impl ReplayFile {
    pub fn to_gzip_bytes(&self) -> Result<Vec<u8>> {
        let json = serde_json::to_vec(self)?;
        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&json)?;
        Ok(encoder.finish()?)
    }

    pub fn from_gzip_bytes(bytes: &[u8]) -> Result<Self> {
        let mut decoder = GzDecoder::new(bytes);
        let mut json = Vec::new();
        decoder.read_to_end(&mut json)?;
        Ok(serde_json::from_slice(&json)?)
    }
}

/// Live broadcast WebSocket messages pushed from the arena server to spectators.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LiveMessage {
    MatchStart {
        header: ReplayHeader,
        spectators: usize,
    },
    Frame {
        frame: ReplayFrame,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        new_events: Vec<MatchEvent>,
        spectators: usize,
    },
    MatchEnd {
        header: ReplayHeader,
        stats: MatchStats,
        replay_url: Option<String>,
    },
}

/// Pure geometric triangle mesh shared between RocketSim (.cmf) and the Three.js stadium renderer.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArenaMeshData {
    pub verts: Vec<[f32; 3]>,
    pub tris: Vec<[u32; 3]>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GauntletCategories {
    pub open_net: f32,
    pub moving_intercept: f32,
    pub goalkeeper: f32,
    pub aerial: f32,
}

/// Leaderboard entry exposed by the arena server.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LeaderboardEntry {
    pub bot_id: String,
    pub runtime: String,
    pub elo: f64,
    pub wins: u32,
    pub losses: u32,
    pub draws: u32,
    pub goals_for: u32,
    pub goals_against: u32,
    pub gauntlet_score: Option<f32>,
    #[serde(default)]
    pub gauntlet_categories: Option<GauntletCategories>,
    #[serde(default)]
    pub author_model: Option<String>,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub eval_turns: Option<u32>,
    #[serde(default)]
    pub estimated_cost_usd: Option<f64>,
    #[serde(default)]
    pub summary: Option<String>,
    #[serde(default)]
    pub avg_double_commit_pct: Option<f32>,
    #[serde(default)]
    pub avg_step_us: Option<f32>,
    #[serde(default)]
    pub has_source: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BotManifest {
    pub bot_id: String,
    pub display_name: String,
    pub runtime: String,
    pub entry_path: String,
    #[serde(default)]
    pub source_path: Option<String>,
    #[serde(default)]
    pub author_model: Option<String>,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub eval_turns: Option<u32>,
    #[serde(default)]
    pub input_tokens: Option<u64>,
    #[serde(default)]
    pub output_tokens: Option<u64>,
    #[serde(default)]
    pub estimated_cost_usd: Option<f64>,
    #[serde(default)]
    pub summary: Option<String>,
    #[serde(default)]
    pub gauntlet_score: Option<f32>,
    #[serde(default)]
    pub gauntlet_categories: Option<GauntletCategories>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CarMoment {
    pub car_id: u32,
    pub pos: [f32; 3],
    pub boost: f32,
    pub role: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GoalBreakdown {
    pub time: f32,
    pub scoring_team: Team,
    pub ball_speed: f32,
    pub blue_cars_before: Vec<CarMoment>,
    pub orange_cars_before: Vec<CarMoment>,
}

/// Compact, structured telemetry report designed for LLM agent debugging & post-mortems.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchDiagnostics {
    pub match_id: String,
    pub mode: String,
    pub seed: u64,
    pub duration_secs: f32,
    pub blue_bot: String,
    pub orange_bot: String,
    pub score_blue: u16,
    pub score_orange: u16,
    pub winner: Option<Team>,
    pub stats: MatchStats,
    pub goals: Vec<GoalBreakdown>,
    pub faults: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReplaySummary {
    pub match_id: String,
    pub created_at: String,
    pub blue_bot: String,
    pub orange_bot: String,
    pub score_blue: u16,
    pub score_orange: u16,
    pub winner: Option<Team>,
    pub duration_secs: f32,
    pub file_name: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BotFault {
    pub kind: String,
    pub message: String,
}

impl std::fmt::Display for BotFault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.kind, self.message)
    }
}

impl std::error::Error for BotFault {}

/// Collects the bot faults raised during a run so callers can report them instead of silently
/// substituting idle controls.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BotErrorLog {
    /// Total faults observed (every faulting tick counts).
    pub fault_count: u32,
    /// First few distinct fault messages, prefixed with the tick they first occurred on.
    pub messages: Vec<String>,
}

impl BotErrorLog {
    pub const MAX_MESSAGES: usize = 5;

    pub fn record(&mut self, when: impl std::fmt::Display, fault: &BotFault) {
        self.fault_count += 1;
        let text = fault.to_string();
        if self.messages.len() < Self::MAX_MESSAGES
            && !self.messages.iter().any(|m| m.ends_with(&text))
        {
            self.messages.push(format!("[{when}] {text}"));
        }
    }

    /// Add the faults of one part of a larger run.
    pub fn absorb(&mut self, part: &str, other: BotErrorLog) {
        self.fault_count += other.fault_count;
        let room = Self::MAX_MESSAGES.saturating_sub(self.messages.len());
        self.messages.extend(other.messages.into_iter().take(room).map(|m| format!("{part}: {m}")));
    }
}

/// Deterministic match identifier: the same inputs always give the same UUID-shaped string.
pub fn deterministic_match_id(seed: u64, parts: &[&str]) -> String {
    // Two independent FNV-1a lanes; this is an identifier, not a security boundary.
    let lane = |offset: u64| {
        let mut h = offset;
        let mut eat = |b: u8| {
            h ^= u64::from(b);
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        };
        seed.to_le_bytes().into_iter().for_each(&mut eat);
        for p in parts {
            p.bytes().for_each(&mut eat);
            eat(0xff);
        }
        h ^= h >> 32;
        h = h.wrapping_mul(0xd6e8_feb8_6659_fd93);
        h ^ (h >> 32)
    };
    let a = lane(0xcbf2_9ce4_8422_2325);
    let b = lane(0x9e37_79b9_7f4a_7c15);
    format!(
        "{:08x}-{:04x}-{:04x}-{:04x}-{:012x}",
        (a >> 32) as u32,
        (a >> 16) as u16,
        a as u16,
        (b >> 48) as u16,
        b & 0xffff_ffff_ffff
    )
}

/// Unified interface implemented by Native, QuickJS (TS/JS), and Wasmtime (.wasm) bots.
pub trait BotController {
    fn id(&self) -> &str;
    fn runtime_kind(&self) -> &str;
    fn reset(&mut self, meta: &MatchMeta) -> std::result::Result<(), BotFault>;
    fn step(&mut self, obs: &BotObservation) -> std::result::Result<BotStepOutput, BotFault>;
}

/// What a [`WorldLaw`] sees before every 120 Hz physics tick.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LawInput {
    /// Seconds since the start of the rollout.
    pub t: f32,
    pub dt: f32,
    pub ball: BallSnapshot,
    /// The ball bounced off the arena during the previous tick.
    pub bounce: Option<Bounce>,
}

/// A contact with the arena that changed the ball's velocity by at least [`Bounce::MIN_SPEED`].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Bounce {
    /// Unit vector pointing away from the surface (friction tilts it slightly).
    pub normal: [f32; 3],
    /// Velocity change caused by the contact (uu/s).
    pub speed: f32,
}

impl Bounce {
    pub const MIN_SPEED: f32 = 100.0;
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct LawOutput {
    /// Extra acceleration of the ball (uu/s^2), applied over the coming tick.
    #[serde(default)]
    pub ball: [f32; 3],
    /// Anything the author of the law wants to see next to each sample.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub debug: Option<serde_json::Value>,
}

/// A physical law on top of the engine's own. May keep state between ticks.
pub trait WorldLaw {
    /// Called once at the start of every rollout.
    fn reset(&mut self) -> std::result::Result<(), BotFault>;
    fn step(&mut self, input: &LawInput) -> std::result::Result<LawOutput, BotFault>;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GauntletCaseResult {
    pub category: String,
    pub name: String,
    pub passed: bool,
    pub elapsed_secs: f32,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GauntletReport {
    pub bot_id: String,
    pub runtime: String,
    pub total_score: f32,
    pub passed: usize,
    pub total: usize,
    pub avg_step_us: f32,
    #[serde(default)]
    pub categories: GauntletCategories,
    pub cases: Vec<GauntletCaseResult>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn truncate_utf8_never_splits_a_code_point() {
        // 4-byte emoji, 3-byte CJK, 2-byte Latin, and a ZWJ family sequence.
        for unit in ["🚀", "漢", "é", "👩‍👩‍👧‍👦", "a🚀漢é"] {
            let long = unit.repeat(64);
            for max in 0..=80 {
                let mut s = long.clone();
                truncate_utf8(&mut s, max);
                assert!(s.len() <= max, "{unit:?} max={max} gave {} bytes", s.len());
                assert!(long.starts_with(&s));
                // At most one partial code point (< 4 bytes) may be dropped.
                assert!(s.len() + 3 >= max.min(long.len()));
            }
        }
    }

    #[test]
    fn sanitized_intent_survives_multibyte_text() {
        // Byte 72 of the label and byte 24 of the role both land inside a code point.
        let intent = BotIntent {
            role: format!("x{}", "漢".repeat(20)),
            label: format!("ab{}", "🚀".repeat(40)),
            ..Default::default()
        }
        .sanitized();
        assert_eq!(intent.role, format!("x{}", "漢".repeat(7)));
        assert_eq!(intent.label, format!("ab{}", "🚀".repeat(17)));

        let short = BotIntent {
            role: "attack".into(),
            label: "Strike ⚽".into(),
            ..Default::default()
        }
        .sanitized();
        assert_eq!(short.label, "Strike ⚽");
    }

    #[test]
    fn replays_without_a_physics_profile_are_standard() {
        let mut old = serde_json::json!({
            "version": 1, "match_id": "m", "created_at": "", "mode": "3v3", "tick_rate_hz": 30,
            "duration_secs": 90.0, "seed": 7, "blue_bot": "a", "orange_bot": "b",
            "final_score_blue": 1, "final_score_orange": 0, "winner": "blue", "pads": [],
        });
        let header: ReplayHeader = serde_json::from_value(old.clone()).unwrap();
        assert_eq!(header.physics_profile, STANDARD_PROFILE);

        old["physics_profile"] = "some_world".into();
        let header: ReplayHeader = serde_json::from_value(old).unwrap();
        assert_eq!(header.physics_profile, "some_world");
    }

    #[test]
    fn match_ids_are_stable_and_distinct() {
        let a = deterministic_match_id(42, &["3v3", "blue", "orange"]);
        assert_eq!(a, deterministic_match_id(42, &["3v3", "blue", "orange"]));
        assert_ne!(a, deterministic_match_id(43, &["3v3", "blue", "orange"]));
        assert_ne!(a, deterministic_match_id(42, &["3v3", "orange", "blue"]));
        assert_ne!(
            deterministic_match_id(1, &["ab", "c"]),
            deterministic_match_id(1, &["a", "bc"])
        );
        assert_eq!(a.len(), 36);
    }

    #[test]
    fn error_log_dedupes_but_counts_every_fault() {
        let mut log = BotErrorLog::default();
        let f = BotFault {
            kind: "runtime_error".into(),
            message: "x is not defined".into(),
        };
        for t in 0..10 {
            log.record(format!("tick {t}"), &f);
        }
        assert_eq!(log.fault_count, 10);
        assert_eq!(log.messages, ["[tick 0] runtime_error: x is not defined"]);
    }
}
