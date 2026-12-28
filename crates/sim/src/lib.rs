//! Public physics core: arena, matches, single-car rollouts and calibration scenarios.
//!
//! This crate is linked into the agent-facing binary, so it must never contain graded drills or
//! hidden physics constants. Those live in `rocket-bench-verifier`.

pub mod arena_mesh;
pub mod convert;
pub mod courier;
pub mod damage;
pub mod episode;
pub mod match_runner;
pub mod mutators;
pub mod probe_wire;
pub mod rng;
pub mod rollout;
pub mod scenarios;
pub mod stepper;
pub mod volley;

pub use arena_mesh::{
    UU_TO_BT, encode_cmf_bullet, ensure_rocketsim_initialized, generate_arena_mesh,
};
pub use episode::{
    BallStart, CarStart, EpisodeFrame, EpisodeStart, EpisodeTrace, GameView, Referee, run_episode,
};
pub use match_runner::{BotSlot, MatchConfig, build_diagnostics, run_match, team_name};
pub use mutators::{MutatorSpec, PhysicsConstants, apply_mutators};
pub use rollout::{DrillGoal, DrillSpec, IdleBot, Rollout, StartState, run_drill, run_rollout};
pub use stepper::car_order_is_stable;
pub use scenarios::{TrajectoryReport, practice_drills, run_trajectory, scenario_start};
