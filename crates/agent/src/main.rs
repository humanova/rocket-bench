//! The `rocket-bench` command available to agents inside a task container.
//!
//! It contains the public simulator only: no graded drills, no hidden worlds, no scoring command.
//! `probe` holds no secrets either; it forwards the request to the root-owned probe daemon.

mod physics;

use anyhow::{Context as _, Result, bail, ensure};
use clap::{Args, Parser, Subcommand};
use physics::PhysicsArgs;
use rocket_bench_protocol::{BotController, BotErrorLog, GauntletCaseResult, Team, WorldLaw};
use rocket_bench_runtime::{JsLaw, load_bot};
use rocket_bench_sim::courier::{courier_samples, run_courier};
use rocket_bench_sim::forage::{ForageReport, load_scout, run_forage};
use rocket_bench_sim::lab::{Throw, ThrowReport, run_throw};
use rocket_bench_sim::probe_wire::{
    BotPayload, DEFAULT_SOCKET, ProbeErrorCode, ProbeRequest, SOCKET_ENV, request,
};
use rocket_bench_sim::rollout::Sample;
use rocket_bench_sim::{
    BotSlot, DrillSpec, IdleBot, MatchConfig, MutatorSpec, PhysicsConstants, StartState,
    TrajectoryReport, build_diagnostics, practice_drills, run_drill, run_match, run_trajectory,
    scenario_start,
};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

const MAX_SIMULATE_SECS: f32 = 60.0;

#[derive(Parser)]
#[command(name = "rocket-bench", about = "Vehicular-soccer practice simulator and hidden-physics probe client")]
struct Cli {
    #[command(subcommand)]
    cmd: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Unlimited local practice under physics YOU choose (standard unless overridden)
    Simulate(SimulateArgs),
    /// Unlimited sparring matches under physics YOU choose
    Match(MatchArgs),
    /// Throw the ball in an empty arena, under a law of nature YOU wrote (unlimited)
    Throw(ThrowArgs),
    /// Play the foraging game with a scout YOU wrote (unlimited)
    Forage(ForageArgs),
    /// Fly courier runs on seeds YOU choose (unlimited)
    Courier(CourierArgs),
    /// Spend one probe of the hidden world (hard budget, enforced by a separate daemon)
    Probe(ProbeArgs),
}

#[derive(Args)]
struct SimulateArgs {
    /// Bot to run: a .js/.wasm file or native:<chaser|striker|goalkeeper|aerial>. Idle car if omitted
    #[arg(long)]
    bot: Option<String>,
    /// Named start state: ball_drop, ball_launch, car_aerial_thrust, car_ground_drive, free_sandbox
    #[arg(long, default_value = "free_sandbox")]
    scenario: String,
    /// JSON start state {car_pos, car_yaw, car_vel, car_boost, ball_pos, ball_vel}; replaces --scenario
    #[arg(long, value_name = "FILE")]
    setup: Option<PathBuf>,
    /// Start-state overrides as "x,y,z" (uu, uu/s)
    #[arg(long, value_parser = parse_vec3, allow_hyphen_values = true)]
    car_pos: Option<[f32; 3]>,
    #[arg(long, value_parser = parse_vec3, allow_hyphen_values = true)]
    car_vel: Option<[f32; 3]>,
    /// Heading in radians (1.5708 faces the Orange goal)
    #[arg(long, allow_hyphen_values = true)]
    car_yaw: Option<f32>,
    #[arg(long)]
    car_boost: Option<f32>,
    #[arg(long, value_parser = parse_vec3, allow_hyphen_values = true)]
    ball_pos: Option<[f32; 3]>,
    #[arg(long, value_parser = parse_vec3, allow_hyphen_values = true)]
    ball_vel: Option<[f32; 3]>,
    /// Seconds to simulate (up to 60)
    #[arg(long, default_value_t = 4.0)]
    secs: f32,
    /// Run built-in pass/fail practice drills: all, open_net, moving_intercept, goalkeeper, aerial
    #[arg(long, value_name = "CATEGORY", conflicts_with = "drills")]
    practice: Option<String>,
    /// Run your own pass/fail drills from a JSON array (see --print-drills for the format)
    #[arg(long, value_name = "FILE")]
    drills: Option<PathBuf>,
    /// With --practice/--drills and --json: include each drill's full 30 Hz trajectory
    #[arg(long)]
    trace: bool,
    /// Print the practice drills as JSON and exit
    #[arg(long)]
    print_drills: bool,
    /// Print every physics constant in effect as JSON and exit
    #[arg(long)]
    print_physics: bool,
    /// Machine-readable output
    #[arg(long)]
    json: bool,
    #[command(flatten)]
    physics: PhysicsArgs,
}

#[derive(Args)]
struct MatchArgs {
    #[arg(long, default_value = "native:striker")]
    blue: String,
    #[arg(long, default_value = "native:goalkeeper")]
    orange: String,
    #[arg(long, default_value_t = 3)]
    team_size: usize,
    #[arg(long, default_value_t = 90.0)]
    duration: f32,
    #[arg(long, default_value_t = 42)]
    seed: u64,
    /// Write a compressed frame-by-frame replay (.rsim.gz)
    #[arg(long)]
    out: Option<PathBuf>,
    /// Print JSON diagnostics: score, team stats, per-car activity, goals, bot faults
    #[arg(long, visible_alias = "json")]
    report_json: bool,
    #[command(flatten)]
    physics: PhysicsArgs,
}

#[derive(Args)]
struct ThrowArgs {
    /// JSON array of throws: [{"pos": [x,y,z], "vel": [x,y,z], "spin": [x,y,z], "secs": 5}, ...]
    #[arg(long, value_name = "FILE")]
    throws: PathBuf,
    /// JavaScript law: `var law = { reset() {}, step(s) { return { ball: [ax, ay, az] }; } };`.
    /// Plain engine physics if omitted
    #[arg(long, value_name = "FILE")]
    law: Option<PathBuf>,
    /// Machine-readable output: an array with one report per throw
    #[arg(long)]
    json: bool,
    #[command(flatten)]
    physics: PhysicsArgs,
}

#[derive(Args)]
struct ForageArgs {
    /// Your forager
    #[arg(long)]
    bot: String,
    /// Your scout: a .js bot that also sees `obs.forage.nectar`
    #[arg(long, value_name = "FILE")]
    scout: PathBuf,
    /// JSON object the scout script can read as the global `TRAITS`
    #[arg(long, value_name = "JSON", default_value = "{}")]
    traits: String,
    /// Seeds to play, e.g. 1 or 1-20. The seed decides where the nectar is
    #[arg(long, default_value = "1", value_parser = parse_seeds)]
    seeds: SeedRange,
    /// Machine-readable output: an array with one report per seed, 30 Hz trajectories included
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct CourierArgs {
    #[arg(long)]
    bot: String,
    /// Seeds to fly, e.g. 1 or 1-20. The seed decides the start and every beacon
    #[arg(long, default_value = "1-20", value_parser = parse_seeds)]
    seeds: SeedRange,
    /// With --json: include the full 30 Hz flight of every run
    #[arg(long)]
    trace: bool,
    /// Machine-readable output: an array with one report per seed
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct ProbeArgs {
    /// ball_drop, ball_launch, car_aerial_thrust, car_ground_drive or free_sandbox
    #[arg(long, default_value = "ball_drop")]
    scenario: String,
    /// Optional .js/.wasm bot to drive the car (idle car if omitted)
    #[arg(long)]
    bot: Option<PathBuf>,
    /// Probe length in seconds (0.5 to 6)
    #[arg(long, default_value_t = 3.0)]
    secs: f32,
    /// Throw the ball yourself: {"pos": [x,y,z], "vel": [x,y,z], "spin": [x,y,z], "secs": 5},
    /// inline or as a file. Only where the task offers it
    #[arg(long, value_name = "JSON", conflicts_with_all = ["scenario", "bot", "secs"])]
    throw: Option<String>,
    /// Play one foraging game with this scout (needs --bot). Only where the task offers it
    #[arg(long, value_name = "NUMBER", conflicts_with_all = ["scenario", "secs", "throw"], requires = "bot")]
    scout: Option<usize>,
    /// With --scout: decides where the nectar is
    #[arg(long, default_value_t = 1, requires = "scout")]
    seed: u64,
    /// Show the remaining budget without spending a probe
    #[arg(long)]
    status: bool,
    #[arg(long, env = SOCKET_ENV, default_value = DEFAULT_SOCKET)]
    socket: PathBuf,
    /// Machine-readable output
    #[arg(long)]
    json: bool,
}

fn parse_vec3(s: &str) -> Result<[f32; 3], String> {
    let v: Vec<f32> = s
        .split(',')
        .map(|p| p.trim().parse::<f32>().map_err(|e| format!("'{p}': {e}")))
        .collect::<Result<_, _>>()?;
    v.try_into().map_err(|_| "expected three comma-separated numbers: x,y,z".into())
}

type SeedRange = std::ops::RangeInclusive<u64>;

/// "7" or "1-20".
fn parse_seeds(s: &str) -> Result<SeedRange, String> {
    let num = |x: &str| x.trim().parse::<u64>().map_err(|e| format!("'{x}': {e}"));
    let (a, b) = match s.split_once('-') {
        Some((a, b)) => (num(a)?, num(b)?),
        None => (num(s)?, num(s)?),
    };
    if a > b || b - a >= 1000 {
        return Err("expected FIRST-LAST with at most 1000 seeds".into());
    }
    Ok(a..=b)
}

fn load(spec: Option<&str>) -> Result<Box<dyn BotController>> {
    match spec {
        Some(s) => load_bot(s),
        None => Ok(Box::new(IdleBot)),
    }
}

fn print_json(value: &impl Serialize) -> Result<()> {
    println!("{}", serde_json::to_string_pretty(value)?);
    Ok(())
}

fn print_errors(errors: &BotErrorLog) {
    if errors.fault_count > 0 {
        println!("BOT ERRORS: {} faulting call(s); the car idled on those ticks", errors.fault_count);
        for m in &errors.messages {
            println!("  {m}");
        }
    }
}

fn print_trajectory(r: &TrajectoryReport) {
    println!(
        "{}: {} samples at dt={:.4}s, touches={}, scored={}",
        r.scenario,
        r.samples.len(),
        r.dt,
        r.touches,
        r.scored
    );
    for s in r.samples.iter().step_by(5) {
        let ([bx, by, bz], [bu, bv, bw]) = (s.ball_pos, s.ball_vel);
        let ([cx, cy, cz], [cu, cv, cw]) = (s.car_pos, s.car_vel);
        println!(
            "  t={:4.2}s | ball=({bx:7.1},{by:7.1},{bz:7.1}) v=({bu:7.1},{bv:7.1},{bw:7.1}) | car=({cx:7.1},{cy:7.1},{cz:7.1}) v=({cu:7.1},{cv:7.1},{cw:7.1}) boost={:5.1}",
            s.t, s.car_boost
        );
    }
    print_errors(&r.bot_errors);
}

#[derive(Serialize)]
struct DrillRow {
    #[serde(flatten)]
    case: GauntletCaseResult,
    touches: u32,
    bot_errors: BotErrorLog,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    samples: Vec<Sample>,
}

fn run_drills(args: &SimulateArgs, world: &MutatorSpec, drills: &[DrillSpec]) -> Result<()> {
    let mut rows = Vec::with_capacity(drills.len());
    for d in drills {
        ensure!(
            d.max_secs <= MAX_SIMULATE_SECS,
            "{}: max_secs must be at most {MAX_SIMULATE_SECS}",
            d.name
        );
        let (case, roll) = run_drill(world, d, load(args.bot.as_deref())?.as_mut())?;
        rows.push(DrillRow {
            case,
            touches: roll.touches,
            bot_errors: roll.errors,
            samples: if args.trace { roll.samples } else { Vec::new() },
        });
    }
    let passed = rows.iter().filter(|r| r.case.passed).count();
    if args.json {
        return print_json(&serde_json::json!({
            "passed": passed, "total": rows.len(), "drills": rows,
        }));
    }
    println!("{passed}/{} drills passed", rows.len());
    for DrillRow { case: c, .. } in &rows {
        let mark = if c.passed { "PASS" } else { "FAIL" };
        println!("  [{mark}] {:16} {:26} {}", c.category, c.name, c.detail);
    }
    Ok(())
}

fn simulate(args: SimulateArgs) -> Result<()> {
    if args.print_drills {
        return print_json(&practice_drills());
    }
    let world = args.physics.world()?;
    if args.print_physics {
        return print_json(&PhysicsConstants::of(&world));
    }
    if let Some(path) = &args.drills {
        let raw = std::fs::read_to_string(path)
            .with_context(|| format!("Reading drills {}", path.display()))?;
        let drills: Vec<DrillSpec> =
            serde_json::from_str(&raw).context("--drills must be a JSON array of drills")?;
        return run_drills(&args, &world, &drills);
    }
    if let Some(cat) = &args.practice {
        let mut drills = practice_drills();
        drills.retain(|d| cat == "all" || d.category == *cat);
        if drills.is_empty() {
            bail!("Unknown practice category '{cat}' (all, open_net, moving_intercept, goalkeeper, aerial)");
        }
        return run_drills(&args, &world, &drills);
    }

    ensure!(
        args.secs > 0.0 && args.secs <= MAX_SIMULATE_SECS,
        "--secs must be between 0 and {MAX_SIMULATE_SECS}"
    );
    let (label, mut start) = match &args.setup {
        Some(path) => {
            let raw = std::fs::read_to_string(path)
                .with_context(|| format!("Reading setup {}", path.display()))?;
            let start: StartState = serde_json::from_str(&raw).context("Invalid --setup file")?;
            ("custom", start)
        }
        None => (args.scenario.as_str(), scenario_start(&args.scenario)?),
    };
    start.car_pos = args.car_pos.unwrap_or(start.car_pos);
    start.car_vel = args.car_vel.unwrap_or(start.car_vel);
    start.car_yaw = args.car_yaw.unwrap_or(start.car_yaw);
    start.car_boost = args.car_boost.unwrap_or(start.car_boost);
    start.ball_pos = args.ball_pos.unwrap_or(start.ball_pos);
    start.ball_vel = args.ball_vel.unwrap_or(start.ball_vel);

    let mut bot = load(args.bot.as_deref())?;
    let report = run_trajectory(&world, label, &start, args.secs, bot.as_mut())?;
    if args.json {
        print_json(&report)
    } else {
        print_trajectory(&report);
        Ok(())
    }
}

fn play_match(args: MatchArgs) -> Result<()> {
    let n = args.team_size;
    ensure!((1..=4).contains(&n), "--team-size must be 1 to 4");
    ensure!(
        args.duration > 0.0 && args.duration <= 600.0,
        "--duration must be between 0 and 600 seconds"
    );
    let mut slots = Vec::with_capacity(n * 2);
    for (team, spec) in [(Team::Blue, &args.blue), (Team::Orange, &args.orange)] {
        for _ in 0..n {
            slots.push(BotSlot { team, controller: load_bot(spec)? });
        }
    }
    let cfg = MatchConfig {
        duration_secs: args.duration,
        seed: args.seed,
        mode: format!("{n}v{n}"),
        mutators: args.physics.world()?,
        ..Default::default()
    };
    let replay = run_match(&cfg, slots, |_, _, _| {})?;
    if let Some(out) = &args.out {
        std::fs::write(out, replay.to_gzip_bytes()?)
            .with_context(|| format!("Writing replay {}", out.display()))?;
    }
    let diag = build_diagnostics(&replay);
    if args.report_json {
        return print_json(&diag);
    }
    println!(
        "{} {} - {} {}  (winner: {})",
        diag.blue_bot,
        diag.score_blue,
        diag.score_orange,
        diag.orange_bot,
        diag.winner.map_or("draw".into(), |t| format!("{t:?}"))
    );
    if let Some(t) = replay.header.forfeited_by {
        println!("  FORFEIT by {t:?}: too many consecutive bot faults");
    }
    for (name, s) in [("Blue", &diag.stats.blue), ("Orange", &diag.stats.orange)] {
        println!(
            "  {name:6} shots {} saves {} aerials {} | double-commit {:.2}% | avg boost {:.1} | faults {}",
            s.shots, s.saves, s.aerial_touches, s.double_commit_pct, s.avg_boost, s.bot_faults
        );
    }
    for c in &diag.stats.car_activity {
        println!(
            "  car {} ({:?}): {} touches, {:.0} uu/s average, {} cells visited",
            c.car_id, c.team, c.touches, c.avg_speed, c.cells_visited
        );
    }
    diag.faults.iter().for_each(|f| println!("  {f}"));
    Ok(())
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path, what: &str) -> Result<T> {
    let raw = std::fs::read_to_string(path).with_context(|| format!("Reading {}", path.display()))?;
    serde_json::from_str(&raw).with_context(|| format!("{} is not {what}", path.display()))
}

fn print_throw(r: &ThrowReport) {
    for s in r.samples.iter().step_by(5) {
        let ([x, y, z], [u, v, w]) = (s.pos, s.vel);
        println!("  t={:4.2}s | ball=({x:7.1},{y:7.1},{z:7.1}) v=({u:7.1},{v:7.1},{w:7.1})", s.t);
    }
    if let Some(e) = &r.law_errors {
        println!("LAW ERRORS: {} faulting tick(s); the law had no effect on them", e.fault_count);
        e.messages.iter().for_each(|m| println!("  {m}"));
    }
}

fn throw(args: ThrowArgs) -> Result<()> {
    let throws: Vec<Throw> = read_json(&args.throws, "a JSON array of throws")?;
    let world = args.physics.world()?;
    let mut law = args.law.as_deref().map(JsLaw::from_file).transpose()?;
    let reports = throws
        .iter()
        .map(|t| run_throw(&world, law.as_mut().map(|l| l as &mut dyn WorldLaw), t))
        .collect::<Result<Vec<_>>>()?;
    if args.json {
        println!("{}", serde_json::to_string(&reports)?);
        return Ok(());
    }
    for (i, r) in reports.iter().enumerate() {
        println!("throw {i}:");
        print_throw(r);
    }
    Ok(())
}

fn print_forage(r: &ForageReport) {
    println!("{}/{} rounds right", r.score, r.rounds.len());
    for x in &r.rounds {
        let picked = x.picked.map_or("nothing".into(), |p| format!("flower {p}"));
        println!(
            "  round {:2} ({:5.1}s to {:5.1}s): nectar in flower {}, picked {picked}",
            x.round, x.opened, x.closed, x.nectar
        );
    }
    print_errors(&r.bot_errors);
    if let Some(e) = &r.scout_errors {
        println!("SCOUT ERRORS: {}", e.messages.join("; "));
    }
}

fn play_forage(args: ForageArgs) -> Result<()> {
    let source = std::fs::read_to_string(&args.scout)
        .with_context(|| format!("Reading scout {}", args.scout.display()))?;
    let traits: serde_json::Value = serde_json::from_str(&args.traits).context("--traits must be JSON")?;
    let mut reports = Vec::new();
    for seed in args.seeds {
        let scout = load_scout(&source, &traits)?;
        let (report, _) = run_forage(seed, 0, load_bot(&args.bot)?, Box::new(scout))?;
        if !args.json {
            print!("seed {seed}: ");
            print_forage(&report);
        }
        reports.push(report);
    }
    if args.json {
        println!("{}", serde_json::to_string(&reports)?);
    }
    Ok(())
}

fn fly_courier(args: CourierArgs) -> Result<()> {
    let mut reports = Vec::new();
    for seed in args.seeds {
        let (mut r, trace) = run_courier(seed, load_bot(&args.bot)?)?;
        if args.trace {
            r.samples = courier_samples(&trace);
        }
        if !args.json {
            let end = r.ended.as_deref().unwrap_or("time is up");
            println!("seed {seed:4}: {:2} beacons in {:4.1}s, {end}", r.score, r.secs);
            print_errors(&r.bot_errors);
        }
        reports.push(r);
    }
    if args.json {
        println!("{}", serde_json::to_string(&reports)?);
        return Ok(());
    }
    let mut scores: Vec<u32> = reports.iter().map(|r| r.score).collect();
    scores.sort_unstable();
    let mean = scores.iter().sum::<u32>() as f32 / scores.len() as f32;
    println!("mean {mean:.2}, median {}, worst {}", scores[scores.len() / 2], scores[0]);
    Ok(())
}

fn probe(args: ProbeArgs) -> Result<ExitCode> {
    let req = if args.status {
        ProbeRequest::Status
    } else if let Some(throw) = &args.throw {
        let throw = if throw.trim_start().starts_with('{') {
            serde_json::from_str(throw).context("--throw is not a valid throw")?
        } else {
            read_json(Path::new(throw), "a throw")?
        };
        ProbeRequest::Throw { throw }
    } else if let Some(scout) = args.scout {
        let bot = args.bot.as_deref().context("--scout needs --bot")?;
        ProbeRequest::Visit { scout, seed: args.seed, bot: BotPayload::read(bot)? }
    } else {
        ProbeRequest::Probe {
            scenario: args.scenario.clone(),
            secs: args.secs,
            bot: args.bot.as_deref().map(BotPayload::read).transpose()?,
        }
    };
    let reply = request(&args.socket, &req)?;
    if args.json {
        // One flat object: trajectory fields plus the budget.
        let mut out = match (&reply.report, &reply.throw, &reply.visit) {
            (Some(r), ..) => serde_json::to_value(r)?,
            (_, Some(r), _) => serde_json::to_value(r)?,
            (.., Some(r)) => serde_json::to_value(r)?,
            _ => serde_json::json!({}),
        };
        out["probes_used"] = reply.probes_used.into();
        out["probes_remaining"] = reply.probes_remaining.into();
        out["max_probes"] = reply.max_probes.into();
        if let Some(e) = &reply.error {
            out["error"] = serde_json::to_value(e)?;
        }
        print_json(&out)?;
    } else {
        if let Some(r) = &reply.report {
            print_trajectory(r);
        }
        reply.throw.iter().for_each(print_throw);
        reply.visit.iter().for_each(print_forage);
        println!("Probes used: {}/{}", reply.probes_used, reply.max_probes);
    }
    Ok(match &reply.error {
        None => ExitCode::SUCCESS,
        Some(e) => {
            eprintln!("error: {}", e.message);
            ExitCode::from(if e.code == ProbeErrorCode::BudgetExhausted { 3 } else { 2 })
        }
    })
}

fn main() -> Result<ExitCode> {
    match Cli::parse().cmd {
        Command::Simulate(a) => simulate(a)?,
        Command::Match(a) => play_match(a)?,
        Command::Throw(a) => throw(a)?,
        Command::Forage(a) => play_forage(a)?,
        Command::Courier(a) => fly_courier(a)?,
        Command::Probe(a) => return probe(a),
    }
    Ok(ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::CommandFactory;
    use rocket_bench_sim::scenarios::SCENARIOS;

    fn simulate_args(argv: &[&str]) -> SimulateArgs {
        let full = ["rocket-bench", "simulate"].iter().chain(argv);
        match Cli::try_parse_from(full).unwrap().cmd {
            Command::Simulate(a) => a,
            _ => unreachable!(),
        }
    }

    #[test]
    fn cli_is_well_formed_and_scenarios_are_documented() {
        Cli::command().debug_assert();
        let help = Cli::command()
            .find_subcommand_mut("simulate")
            .unwrap()
            .render_long_help()
            .to_string();
        for (name, _) in SCENARIOS {
            assert!(help.contains(name), "{name} missing from --help");
        }
    }

    #[test]
    fn physics_flags_accept_negative_numbers_and_aliases() {
        let a = simulate_args(&[
            "--gravity-z", "-240", "--gravity-x=290", "--ball-restitution", "0.88",
            "--boost-accel-air", "1480", "--ball-drag", "0.015", "--car-max-speed", "1800",
        ]);
        let w = a.physics.world().unwrap();
        assert_eq!(w.gravity, Some([290.0, 0.0, -240.0]));
        assert_eq!(w.ball_world_restitution, Some(0.88));
        assert_eq!(w.boost_accel_air, Some(1480.0));
        assert_eq!(w.car_max_speed, Some(1800.0));
        assert!(simulate_args(&["--ball-mass", "-3"]).physics.world().is_err());
    }

    #[test]
    fn physics_report_json_can_be_fed_back_in() {
        let path = std::env::temp_dir().join(format!("rb-agent-{}.json", std::process::id()));
        std::fs::write(&path, r#"{"gravity_z": -300, "ball_drag": 0.05, "notes": "guess"}"#).unwrap();
        let a = simulate_args(&["--physics", path.to_str().unwrap(), "--ball-drag", "0.06"]);
        let w = a.physics.world().unwrap();
        assert_eq!((w.gravity, w.ball_drag), (Some([0.0, 0.0, -300.0]), Some(0.06)));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn probe_has_no_flag_that_could_alter_the_world_or_budget() {
        for flag in ["--profile", "--budget-file", "--max-probes", "--count-file", "--gravity-z", "--physics"] {
            assert!(
                Cli::try_parse_from(["rocket-bench", "probe", flag, "1"]).is_err(),
                "{flag} must be rejected"
            );
        }
    }
}
