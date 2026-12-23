//! Verifier-side code: hidden physics worlds, graded drills and suite scoring.
//!
//! Nothing here may be linked into `rocket-bench-agent`; `harbor/verify-local.sh` checks that.

pub mod frontier;
pub mod gauntlet;
pub mod profiles;
pub mod suite;

pub use frontier::{FrontierSpec, Submission};
pub use gauntlet::{gauntlet_drills, run_gauntlet, run_gauntlet_with_mutators};
pub use profiles::{named_profile, resolve_profile};
pub use suite::{
    CarFloors, MatchSeriesReport, MatchSeriesSpec, PhysicsCheckResult, PhysicsParamCheck,
    ScenarioSuiteSpec, SuiteEvalReport, run_frontier_suite, run_scenario_suite,
};
