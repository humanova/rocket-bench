use anyhow::{Context, Result};
use axum::{
    Json, Router,
    extract::{
        Path as AxumPath, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use clap::{Parser, Subcommand};
use rand::{Rng, SeedableRng, rngs::StdRng};
use rocket_bench_protocol::{
    BOT_HZ, BotManifest, GauntletCategories, LeaderboardEntry, LiveMessage, ReplayFile,
    ReplayHeader, ReplaySummary, Team,
};
use rocket_bench_probed::{Daemon, World};
use rocket_bench_runtime::load_bot;
use rocket_bench_sim::probe_wire::{DEFAULT_SOCKET, SOCKET_ENV};
use rocket_bench_sim::{
    BotSlot, IdleBot, MatchConfig, build_diagnostics, car_order_is_stable,
    ensure_rocketsim_initialized, generate_arena_mesh, run_match, run_trajectory, scenario_start,
};
use rocket_bench_verifier::{
    ScenarioSuiteSpec, Submission, SuiteEvalReport, named_profile, resolve_profile,
    run_frontier_suite, run_gauntlet, run_gauntlet_with_mutators, run_scenario_suite,
};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicU32, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::broadcast;
use tower_http::{
    cors::{Any, CorsLayer},
    services::ServeDir,
};

const DEFAULT_BOTS: &str = "native:striker,native:goalkeeper,native:aerial,native:chaser,sdk/ts/dist/striker.js,sdk/ts/dist/shadow_keeper.js";

#[derive(Parser)]
#[command(name = "rocket-bench", about = "Host/verifier CLI: grading, ladder and spectator arena. Never ship this to agents")]
struct Cli {
    #[command(subcommand)]
    cmd: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Run a single fast-forwarded match (default 3v3) and optionally emit JSON diagnostics or a replay
    Match {
        /// native:<name>, a .js/.wasm file, or a bot's manifest.json (which also names it in the replay)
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
        #[arg(long)]
        out: Option<PathBuf>,
        /// Output compact MatchDiagnostics JSON (designed for LLM agent debugging)
        #[arg(long)]
        report_json: bool,
        /// Optional physics profile (standard, lunar_drift, crosswind_gale, heavy_zero_boost)
        #[arg(long, default_value = "standard")]
        profile: String,
    },
    /// Run the deterministic 20-case Solo Calibration Gauntlet (0-100 score + category breakdown)
    Gauntlet {
        #[arg(long, default_value = "native:striker")]
        bot: String,
        #[arg(long)]
        json: bool,
        /// Optional physics profile (standard, lunar_drift, crosswind_gale, heavy_zero_boost)
        #[arg(long, default_value = "standard")]
        profile: String,
    },
    /// Host-side, unbudgeted trajectory under any named profile (agents get the budgeted daemon)
    Probe {
        /// Physics profile name (e.g. standard, mystery_alpha, mystery_beta)
        #[arg(long, default_value = "standard")]
        profile: String,
        /// Calibration scenario: ball_drop, ball_launch, car_aerial_thrust, car_ground_drive, free_sandbox
        #[arg(long, default_value = "ball_drop")]
        scenario: String,
        /// Optional bot script to execute during the probe (defaults to idle observer)
        #[arg(long)]
        bot: Option<String>,
        /// Probe duration in seconds (0.5 - 6.0)
        #[arg(long, default_value_t = 3.0)]
        secs: f32,
        /// Emit clean JSON trajectory to stdout
        #[arg(long)]
        json: bool,
    },
    /// Serve budgeted probes of a hidden world over a Unix socket (same daemon the task images run)
    ProbeDaemon {
        /// World definition file, mode 0600 ({"world_id": ..., "physics": {...}})
        #[arg(long, conflicts_with = "profile", required_unless_present = "profile")]
        profile_file: Option<PathBuf>,
        /// Built-in profile name, for local runs
        #[arg(long)]
        profile: Option<String>,
        #[arg(long, env = SOCKET_ENV, default_value = DEFAULT_SOCKET)]
        socket: PathBuf,
        #[arg(long, default_value = rocket_bench_probed::DEFAULT_COUNT_FILE)]
        count_file: PathBuf,
        /// Overrides the number in the world definition
        #[arg(long)]
        max_probes: Option<u32>,
    },
    /// Evaluate a bot against a declarative Harbor ScenarioSuite JSON and write reward files
    EvalSuite {
        /// Path to ScenarioSuiteSpec JSON file
        #[arg(long)]
        suite: PathBuf,
        /// Path to submitted bot bundle (e.g. /app/bot.js) or native spec
        #[arg(long, required_unless_present = "law", default_value = "", hide_default_value = true)]
        bot: String,
        /// Path to a submitted law of nature (e.g. /app/law.js), for suites that grade one
        #[arg(long, conflicts_with = "bot")]
        law: Option<PathBuf>,
        /// Write one replay per graded case into this directory (v2 suites only)
        #[arg(long)]
        replays: Option<PathBuf>,
        /// Optional path to inferred physics_report.json (for rule-discovery tasks)
        #[arg(long)]
        physics_report: Option<PathBuf>,
        /// Optional Harbor scalar reward output path (e.g. /logs/verifier/reward.txt)
        #[arg(long)]
        reward_txt: Option<PathBuf>,
        /// Optional Harbor metrics path (e.g. /logs/verifier/reward.json). Numbers only: Harbor
        /// rejects reward files containing text
        #[arg(long)]
        reward_json: Option<PathBuf>,
        /// Optional full report path (e.g. /logs/verifier/diagnostics.json)
        #[arg(long)]
        diagnostics_json: Option<PathBuf>,
        /// Score 0 if grading takes longer than this many wall-clock seconds
        #[arg(long, default_value_t = 150)]
        max_wall_secs: u64,
        /// Emit full SuiteEvalReport JSON to stdout
        #[arg(long)]
        json: bool,
    },
    /// Run a fast-forwarded round-robin 3v3 Elo tournament across baselines + registered bots
    Tournament {
        #[arg(long, default_value = DEFAULT_BOTS)]
        bots: String,
        #[arg(long, default_value = "bots")]
        bots_dir: PathBuf,
        #[arg(long, default_value_t = 3)]
        team_size: usize,
        #[arg(long, default_value_t = 1)]
        rounds: usize,
        #[arg(long, default_value_t = 90.0)]
        duration: f32,
        #[arg(long, default_value = "replays")]
        out_dir: PathBuf,
    },
    /// Calibrate a newly submitted bot (Gauntlet + 3v3 matches vs ladder) and update leaderboard.json
    Calibrate {
        /// Path to a bot's manifest.json or direct bot spec (e.g. bots/my-bot/manifest.json)
        #[arg(long)]
        bot: String,
        #[arg(long, default_value = "bots")]
        bots_dir: PathBuf,
        #[arg(long, default_value = "replays")]
        out_dir: PathBuf,
        #[arg(long, default_value_t = 3)]
        team_size: usize,
        #[arg(long, default_value_t = 90.0)]
        duration: f32,
    },
    /// Start the soldat.live-style continuous 1x 3v3 Broadcast Arena Server + Benchmark API
    Serve {
        #[arg(long, default_value_t = 8080)]
        port: u16,
        #[arg(long, default_value = "replays")]
        replays_dir: PathBuf,
        #[arg(long, default_value = "bots")]
        bots_dir: PathBuf,
        #[arg(long, default_value = DEFAULT_BOTS)]
        bots: String,
        #[arg(long, default_value_t = 3)]
        team_size: usize,
        #[arg(long, default_value_t = 90.0)]
        match_duration: f32,
    },
}

#[derive(Clone)]
struct RegisteredBot {
    spec: String,
    bot_id: String,
    runtime: String,
    source_path: Option<PathBuf>,
    manifest: Option<BotManifest>,
}

struct AppState {
    replays_dir: PathBuf,
    bots_dir: PathBuf,
    default_bots_csv: String,
    tx: broadcast::Sender<String>,
    spectators: Arc<AtomicUsize>,
    speed_milli: Arc<AtomicU32>,
    current_header: RwLock<Option<ReplayHeader>>,
    leaderboard: RwLock<Vec<LeaderboardEntry>>,
    replays: RwLock<Vec<ReplaySummary>>,
    roster: RwLock<Vec<RegisteredBot>>,
}

fn infer_builtin_source(spec: &str) -> Option<PathBuf> {
    if spec.starts_with("native:") {
        let p = PathBuf::from("crates/runtime/src/native_bots.rs");
        if p.exists() {
            return Some(p);
        }
    }
    if spec.ends_with("striker.js") {
        let p = PathBuf::from("sdk/ts/src/bots/striker.ts");
        if p.exists() {
            return Some(p);
        }
    }
    if spec.ends_with("shadow_keeper.js") {
        let p = PathBuf::from("sdk/ts/src/bots/shadow_keeper.ts");
        if p.exists() {
            return Some(p);
        }
    }
    let p = PathBuf::from(spec);
    if p.exists() {
        return Some(p);
    }
    None
}

/// Discover both built-in CLI bots and any LLM-submitted bots in `bots/*/manifest.json`.
fn discover_roster(default_csv: &str, bots_dir: &Path) -> Vec<RegisteredBot> {
    let mut out = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    // 1. Registered manifests from `bots/*/manifest.json` (take precedence so LLM bots show full metadata)
    if let Ok(rd) = std::fs::read_dir(bots_dir) {
        let mut dirs: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        dirs.sort();
        for dir in dirs {
            let manifest_path = dir.join("manifest.json");
            if !manifest_path.exists() {
                continue;
            }
            let Ok(raw) = std::fs::read_to_string(&manifest_path) else {
                continue;
            };
            let Ok(manifest) = serde_json::from_str::<BotManifest>(&raw) else {
                tracing::warn!(path = %manifest_path.display(), "Invalid bot manifest.json");
                continue;
            };
            let entry_abs = if Path::new(&manifest.entry_path).is_absolute() {
                PathBuf::from(&manifest.entry_path)
            } else {
                dir.join(&manifest.entry_path)
            };
            let spec = entry_abs.to_string_lossy().to_string();
            if load_bot(&spec).is_err() {
                tracing::warn!(bot_id = manifest.bot_id, spec, "Skipping unloadable manifest bot");
                continue;
            }
            let source_path = manifest.source_path.as_ref().map(|sp| {
                let p = PathBuf::from(sp);
                if p.is_absolute() { p } else { dir.join(p) }
            });
            seen_ids.insert(manifest.bot_id.clone());
            out.push(RegisteredBot {
                spec,
                bot_id: manifest.bot_id.clone(),
                runtime: manifest.runtime.clone(),
                source_path,
                manifest: Some(manifest),
            });
        }
    }

    // 2. Built-in / CLI baseline bots
    for spec in default_csv.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let Ok(b) = load_bot(spec) else {
            continue;
        };
        let bot_id = b.id().to_string();
        if seen_ids.contains(&bot_id) {
            continue;
        }
        seen_ids.insert(bot_id.clone());
        out.push(RegisteredBot {
            spec: spec.to_string(),
            bot_id,
            runtime: b.runtime_kind().to_string(),
            source_path: infer_builtin_source(spec),
            manifest: None,
        });
    }

    out
}

fn load_bot_with_id(reg: &RegisteredBot) -> Result<Box<dyn rocket_bench_protocol::BotController>> {
    let inner = load_bot(&reg.spec)?;
    if inner.id() == reg.bot_id {
        Ok(inner)
    } else {
        Ok(Box::new(NamedBotWrapper {
            custom_id: reg.bot_id.clone(),
            inner,
        }))
    }
}

struct NamedBotWrapper {
    custom_id: String,
    inner: Box<dyn rocket_bench_protocol::BotController>,
}

impl rocket_bench_protocol::BotController for NamedBotWrapper {
    fn id(&self) -> &str {
        &self.custom_id
    }
    fn runtime_kind(&self) -> &str {
        self.inner.runtime_kind()
    }
    fn reset(
        &mut self,
        meta: &rocket_bench_protocol::MatchMeta,
    ) -> std::result::Result<(), rocket_bench_protocol::BotFault> {
        self.inner.reset(meta)
    }
    fn step(
        &mut self,
        obs: &rocket_bench_protocol::BotObservation,
    ) -> std::result::Result<rocket_bench_protocol::BotStepOutput, rocket_bench_protocol::BotFault> {
        self.inner.step(obs)
    }
}

fn build_team_slots_reg(blue: &RegisteredBot, orange: &RegisteredBot, team_size: usize) -> Result<Vec<BotSlot>> {
    let n = team_size.clamp(1, 4);
    let mut slots = Vec::with_capacity(n * 2);
    for _ in 0..n {
        slots.push(BotSlot {
            team: Team::Blue,
            controller: load_bot_with_id(blue)?,
        });
    }
    for _ in 0..n {
        slots.push(BotSlot {
            team: Team::Orange,
            controller: load_bot_with_id(orange)?,
        });
    }
    Ok(slots)
}

fn make_leaderboard_entry(
    reg: &RegisteredBot,
    gauntlet_score: Option<f32>,
    gauntlet_categories: Option<GauntletCategories>,
    avg_step_us: Option<f32>,
) -> LeaderboardEntry {
    let m = reg.manifest.as_ref();
    LeaderboardEntry {
        bot_id: reg.bot_id.clone(),
        runtime: reg.runtime.clone(),
        elo: 1200.0,
        wins: 0,
        losses: 0,
        draws: 0,
        goals_for: 0,
        goals_against: 0,
        gauntlet_score: gauntlet_score.or_else(|| m.and_then(|x| x.gauntlet_score)),
        gauntlet_categories: gauntlet_categories.or_else(|| m.and_then(|x| x.gauntlet_categories.clone())),
        author_model: m.and_then(|x| x.author_model.clone()),
        provider: m.and_then(|x| x.provider.clone()),
        eval_turns: m.and_then(|x| x.eval_turns),
        estimated_cost_usd: m.and_then(|x| x.estimated_cost_usd),
        summary: m.and_then(|x| x.summary.clone()),
        avg_double_commit_pct: None,
        avg_step_us,
        has_source: reg.source_path.as_ref().is_some_and(|p| p.exists()),
    }
}

fn update_elo_with_stats(
    entries: &mut HashMap<String, LeaderboardEntry>,
    replay: &ReplayFile,
) {
    let blue = &replay.header.blue_bot;
    let orange = &replay.header.orange_bot;
    let sb = replay.header.final_score_blue;
    let so = replay.header.final_score_orange;
    // Not the scoreboard: a team that forfeits while ahead has lost.
    let winner = replay.header.winner;

    let eb = entries.get(blue).map(|e| e.elo).unwrap_or(1200.0);
    let eo = entries.get(orange).map(|e| e.elo).unwrap_or(1200.0);
    let exp_b = 1.0 / (1.0 + 10.0_f64.powf((eo - eb) / 400.0));
    let score_b = match winner {
        Some(Team::Blue) => 1.0,
        Some(Team::Orange) => 0.0,
        None => 0.5,
    };
    let delta = 32.0 * (score_b - exp_b);

    let update_running = |cur: Option<f32>, val: f32| -> Option<f32> {
        Some(match cur {
            Some(prev) => prev * 0.7 + val * 0.3,
            None => val,
        })
    };

    if let Some(b) = entries.get_mut(blue) {
        b.elo += delta;
        b.goals_for += sb as u32;
        b.goals_against += so as u32;
        b.avg_double_commit_pct = update_running(b.avg_double_commit_pct, replay.stats.blue.double_commit_pct);
        b.avg_step_us = update_running(b.avg_step_us, replay.stats.blue.avg_step_us);
        match winner {
            Some(Team::Blue) => b.wins += 1,
            Some(Team::Orange) => b.losses += 1,
            None => b.draws += 1,
        }
    }
    if let Some(o) = entries.get_mut(orange) {
        o.elo -= delta;
        o.goals_for += so as u32;
        o.goals_against += sb as u32;
        o.avg_double_commit_pct = update_running(o.avg_double_commit_pct, replay.stats.orange.double_commit_pct);
        o.avg_step_us = update_running(o.avg_step_us, replay.stats.orange.avg_step_us);
        match winner {
            Some(Team::Orange) => o.wins += 1,
            Some(Team::Blue) => o.losses += 1,
            None => o.draws += 1,
        }
    }
}

fn save_replay(dir: &Path, replay: &ReplayFile) -> Result<(String, u64)> {
    std::fs::create_dir_all(dir)?;
    let safe_b = replay.header.blue_bot.replace([':', '/', '\\'], "_");
    let safe_o = replay.header.orange_bot.replace([':', '/', '\\'], "_");
    let short_id = &replay.header.match_id[..8];
    let file_name = format!("{short_id}_{safe_b}_vs_{safe_o}.rsim.gz");
    let path = dir.join(&file_name);
    let bytes = replay.to_gzip_bytes()?;
    let size = bytes.len() as u64;
    std::fs::write(&path, bytes)?;
    Ok((file_name, size))
}

fn scan_replays(dir: &Path) -> Vec<ReplaySummary> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in rd.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if !name.ends_with(".rsim.gz") {
            continue;
        }
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        let size = bytes.len() as u64;
        if let Ok(rep) = ReplayFile::from_gzip_bytes(&bytes) {
            out.push(ReplaySummary {
                match_id: rep.header.match_id,
                created_at: rep.header.created_at,
                blue_bot: rep.header.blue_bot,
                orange_bot: rep.header.orange_bot,
                score_blue: rep.header.final_score_blue,
                score_orange: rep.header.final_score_orange,
                winner: rep.header.winner,
                duration_secs: rep.header.duration_secs,
                file_name: name.to_string(),
                size_bytes: size,
            });
        }
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    out
}

fn load_registered_from_arg(arg: &str) -> Result<RegisteredBot> {
    let p = Path::new(arg);
    if p.file_name().and_then(|s| s.to_str()) == Some("manifest.json") && p.exists() {
        let dir = p.parent().unwrap_or_else(|| Path::new("."));
        let manifest: BotManifest = serde_json::from_str(&std::fs::read_to_string(p)?)?;
        let entry_abs = if Path::new(&manifest.entry_path).is_absolute() {
            PathBuf::from(&manifest.entry_path)
        } else {
            dir.join(&manifest.entry_path)
        };
        let source_path = manifest.source_path.as_ref().map(|sp| {
            let sp_path = PathBuf::from(sp);
            if sp_path.is_absolute() { sp_path } else { dir.join(sp_path) }
        });
        return Ok(RegisteredBot {
            spec: entry_abs.to_string_lossy().to_string(),
            bot_id: manifest.bot_id.clone(),
            runtime: manifest.runtime.clone(),
            source_path,
            manifest: Some(manifest),
        });
    }
    let bot = load_bot(arg)?;
    Ok(RegisteredBot {
        spec: arg.to_string(),
        bot_id: bot.id().to_string(),
        runtime: bot.runtime_kind().to_string(),
        source_path: infer_builtin_source(arg),
        manifest: None,
    })
}

async fn ws_live(ws: WebSocketUpgrade, State(state): State<Arc<AppState>>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, state))
}

async fn handle_ws(mut socket: WebSocket, state: Arc<AppState>) {
    let count = state.spectators.fetch_add(1, Ordering::Relaxed) + 1;
    let mut rx = state.tx.subscribe();

    let initial_hdr = state.current_header.read().unwrap().clone();
    if let Some(hdr) = initial_hdr {
        let msg = LiveMessage::MatchStart {
            header: hdr,
            spectators: count,
        };
        if let Ok(txt) = serde_json::to_string(&msg) {
            let _ = socket.send(Message::Text(txt.into())).await;
        }
    }

    loop {
        tokio::select! {
            recv = rx.recv() => {
                match recv {
                    Ok(txt) => {
                        if socket.send(Message::Text(txt.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }

    state.spectators.fetch_sub(1, Ordering::Relaxed);
}

async fn api_health() -> impl IntoResponse {
    Json(serde_json::json!({ "ok": true, "service": "rocket-bench" }))
}

async fn api_leaderboard(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let lb = state.leaderboard.read().unwrap().clone();
    Json(lb)
}

async fn api_replays(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let reps = state.replays.read().unwrap().clone();
    Json(reps)
}

async fn api_bot_source(
    AxumPath(bot_id): AxumPath<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let roster = state.roster.read().unwrap().clone();
    let Some(reg) = roster.into_iter().find(|r| r.bot_id == bot_id) else {
        return (StatusCode::NOT_FOUND, "Bot not found").into_response();
    };
    let source = reg
        .source_path
        .as_ref()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .unwrap_or_else(|| "// Source code unavailable for this bot.".to_string());
    let language = reg
        .source_path
        .as_ref()
        .and_then(|p| p.extension().and_then(|s| s.to_str()))
        .unwrap_or("ts")
        .to_string();
    Json(serde_json::json!({
        "bot_id": reg.bot_id,
        "runtime": reg.runtime,
        "language": language,
        "source": source,
        "manifest": reg.manifest,
    }))
    .into_response()
}

async fn api_reload(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let fresh_roster = discover_roster(&state.default_bots_csv, &state.bots_dir);
    let count = fresh_roster.len();
    *state.roster.write().unwrap() = fresh_roster.clone();

    let lb_path = state.replays_dir.join("leaderboard.json");
    if let Ok(raw) = std::fs::read_to_string(&lb_path) {
        if let Ok(mut parsed) = serde_json::from_str::<Vec<LeaderboardEntry>>(&raw) {
            for e in &mut parsed {
                if let Some(reg) = fresh_roster.iter().find(|r| r.bot_id == e.bot_id) {
                    e.has_source = reg.source_path.as_ref().is_some_and(|p| p.exists());
                    if let Some(m) = &reg.manifest {
                        if e.author_model.is_none() { e.author_model = m.author_model.clone(); }
                        if e.provider.is_none() { e.provider = m.provider.clone(); }
                        if e.eval_turns.is_none() { e.eval_turns = m.eval_turns; }
                        if e.estimated_cost_usd.is_none() { e.estimated_cost_usd = m.estimated_cost_usd; }
                        if e.summary.is_none() { e.summary = m.summary.clone(); }
                        if e.gauntlet_categories.is_none() { e.gauntlet_categories = m.gauntlet_categories.clone(); }
                    }
                }
            }
            for reg in &fresh_roster {
                if !parsed.iter().any(|e| e.bot_id == reg.bot_id) {
                    parsed.push(make_leaderboard_entry(reg, None, None, None));
                }
            }
            *state.leaderboard.write().unwrap() = parsed;
        }
    }
    *state.replays.write().unwrap() = scan_replays(&state.replays_dir);

    Json(serde_json::json!({ "reloaded": true, "bots": count }))
}

async fn api_replay_file(
    AxumPath(file_name): AxumPath<String>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if file_name.contains('/') || file_name.contains('\\') || file_name.contains("..") {
        return (StatusCode::BAD_REQUEST, "Invalid file name").into_response();
    }
    let path = state.replays_dir.join(&file_name);
    match std::fs::read(&path) {
        Ok(bytes) => {
            if file_name.ends_with(".rsim.gz") {
                match ReplayFile::from_gzip_bytes(&bytes) {
                    Ok(rep) => Json(rep).into_response(),
                    Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
                }
            } else {
                ([(header::CONTENT_TYPE, "application/json")], bytes).into_response()
            }
        }
        Err(_) => (StatusCode::NOT_FOUND, "Replay not found").into_response(),
    }
}

#[derive(serde::Deserialize)]
struct SpeedRequest {
    speed: f64,
}

async fn api_get_speed(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let milli = state.speed_milli.load(Ordering::Relaxed);
    Json(serde_json::json!({ "speed": (milli as f64) / 1000.0 }))
}

async fn api_set_speed(
    State(state): State<Arc<AppState>>,
    Json(req): Json<SpeedRequest>,
) -> impl IntoResponse {
    let clamped = req.speed.clamp(0.25, 4.0);
    let milli = (clamped * 1000.0).round() as u32;
    state.speed_milli.store(milli, Ordering::Relaxed);
    Json(serde_json::json!({ "speed": (milli as f64) / 1000.0 }))
}

async fn api_arena_mesh() -> impl IntoResponse {
    Json(generate_arena_mesh())
}

fn write_file(path: &Path, contents: &str) -> Result<()> {
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, contents).with_context(|| format!("Writing {}", path.display()))
}

/// Where `eval-suite` puts its results.
#[derive(Clone)]
struct RewardFiles {
    txt: Option<PathBuf>,
    json: Option<PathBuf>,
    diagnostics: Option<PathBuf>,
}

impl RewardFiles {
    fn write(&self, report: &SuiteEvalReport) -> Result<()> {
        if let Some(p) = &self.diagnostics {
            write_file(p, &serde_json::to_string_pretty(report)?)?;
        }
        if let Some(p) = &self.json {
            write_file(p, &serde_json::to_string_pretty(&report.numeric_metrics())?)?;
        }
        if let Some(p) = &self.txt {
            write_file(p, &format!("{:.4}\n", report.reward))?;
        }
        Ok(())
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();

    // Keep stdout completely clean JSON when --json or --report-json is requested
    let quiet_logs = matches!(
        cli.cmd,
        Command::Match { report_json: true, .. }
            | Command::Gauntlet { json: true, .. }
            | Command::Probe { json: true, .. }
            | Command::EvalSuite { json: true, .. }
            | Command::ProbeDaemon { .. }
    );
    if !quiet_logs {
        tracing_subscriber::fmt()
            .with_writer(std::io::stderr)
            .with_env_filter(
                tracing_subscriber::EnvFilter::try_from_default_env()
                    .unwrap_or_else(|_| "rocket_bench=info,info".into()),
            )
            .init();
    }

    ensure_rocketsim_initialized();

    match cli.cmd {
        Command::Match {
            blue,
            orange,
            team_size,
            duration,
            seed,
            out,
            report_json,
            profile,
        } => {
            let n = team_size.clamp(1, 4);
            let (blue, orange) = (load_registered_from_arg(&blue)?, load_registered_from_arg(&orange)?);
            let slots = build_team_slots_reg(&blue, &orange, n)?;
            let (profile, mutators) = named_profile(&profile)?;
            let cfg = MatchConfig {
                duration_secs: duration,
                seed,
                mode: format!("{n}v{n}"),
                mutators,
                physics_profile: Some(profile.to_string()),
                ..Default::default()
            };
            let replay = run_match(&cfg, slots, |_, _, _| {})?;

            if let Some(out_path) = &out {
                if let Some(parent) = out_path.parent() {
                    if !parent.as_os_str().is_empty() {
                        std::fs::create_dir_all(parent)?;
                    }
                }
                let bytes = replay.to_gzip_bytes()?;
                std::fs::write(out_path, &bytes)
                    .with_context(|| format!("Writing replay to {}", out_path.display()))?;
            }

            if report_json {
                let diag = build_diagnostics(&replay);
                println!("{}", serde_json::to_string_pretty(&diag)?);
            } else {
                let speedup = (replay.header.duration_secs * 1000.0)
                    / replay.stats.sim_wall_ms.max(1) as f32;
                println!(
                    "Match [{}]: {} ({}) vs {} ({}) | {:.1}s in {}ms ({:.1}x realtime)",
                    replay.header.mode,
                    replay.header.blue_bot,
                    replay.header.final_score_blue,
                    replay.header.orange_bot,
                    replay.header.final_score_orange,
                    replay.header.duration_secs,
                    replay.stats.sim_wall_ms,
                    speedup
                );
                println!(
                    "  Blue   — shots: {}, saves: {}, double-commit: {:.1}%, avg boost: {:.0}, avg step: {:.1}us",
                    replay.stats.blue.shots,
                    replay.stats.blue.saves,
                    replay.stats.blue.double_commit_pct,
                    replay.stats.blue.avg_boost,
                    replay.stats.blue.avg_step_us,
                );
                println!(
                    "  Orange — shots: {}, saves: {}, double-commit: {:.1}%, avg boost: {:.0}, avg step: {:.1}us",
                    replay.stats.orange.shots,
                    replay.stats.orange.saves,
                    replay.stats.orange.double_commit_pct,
                    replay.stats.orange.avg_boost,
                    replay.stats.orange.avg_step_us,
                );
                if let Some(out_path) = out {
                    println!("Saved replay: {}", out_path.display());
                }
            }
        }
        Command::Gauntlet { bot, json, profile } => {
            let reg = load_registered_from_arg(&bot)?;
            let mut ctrl = load_bot_with_id(&reg)?;
            let mutators = resolve_profile(&profile)?;
            let report = run_gauntlet_with_mutators(ctrl.as_mut(), &mutators)?;
            if json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                println!(
                    "Solo Gauntlet [{}] — {} [{}] — Score: {:.1}/100 ({}/{}) | OpenNet {:.0}% · Moving {:.0}% · Saves {:.0}% · Aerial {:.0}% | avg step: {:.1}us",
                    profile,
                    report.bot_id,
                    report.runtime,
                    report.total_score,
                    report.passed,
                    report.total,
                    report.categories.open_net,
                    report.categories.moving_intercept,
                    report.categories.goalkeeper,
                    report.categories.aerial,
                    report.avg_step_us
                );
                for c in &report.cases {
                    let mark = if c.passed { "PASS" } else { "FAIL" };
                    println!(
                        "  [{mark}] {:16} {:24} ({:4.2}s) — {}",
                        c.category, c.name, c.elapsed_secs, c.detail
                    );
                }
            }
        }
        Command::ProbeDaemon {
            profile_file,
            profile,
            socket,
            count_file,
            max_probes,
        } => {
            let world: World = match (profile_file, profile) {
                (Some(path), _) => World::read(&path)?,
                (None, name) => resolve_profile(&name.unwrap_or_default())?.into(),
            };
            let max_probes = max_probes.unwrap_or(world.max_probes);
            Daemon::run(world, &socket, &count_file, max_probes)?;
        }
        Command::Probe {
            profile,
            scenario,
            bot,
            secs,
            json,
        } => {
            let mut ctrl: Box<dyn rocket_bench_protocol::BotController> = match bot {
                Some(spec) => load_bot_with_id(&load_registered_from_arg(&spec)?)?,
                None => Box::new(IdleBot),
            };
            let world = resolve_profile(&profile)?;
            let start = scenario_start(&scenario)?;
            let report = run_trajectory(&world, &scenario, &start, secs, ctrl.as_mut())?;
            if json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                println!(
                    "Probe [profile={profile} scenario={}] — {} samples (dt={:.4}s, scored={})",
                    report.scenario,
                    report.samples.len(),
                    report.dt,
                    report.scored
                );
                for s in report.samples.iter().step_by(5) {
                    println!(
                        "  t={:4.2}s | ball=({:6.1},{:6.1},{:6.1}) v=({:6.1},{:6.1},{:6.1}) | car=({:6.1},{:6.1},{:6.1}) v=({:6.1},{:6.1},{:6.1}) boost={:4.1}",
                        s.t,
                        s.ball_pos[0], s.ball_pos[1], s.ball_pos[2],
                        s.ball_vel[0], s.ball_vel[1], s.ball_vel[2],
                        s.car_pos[0], s.car_pos[1], s.car_pos[2],
                        s.car_vel[0], s.car_vel[1], s.car_vel[2],
                        s.car_boost
                    );
                }
                for w in report.warnings.iter().chain(&report.bot_errors.messages) {
                    println!("  ! {w}");
                }
            }
        }
        Command::EvalSuite {
            suite,
            bot,
            law,
            replays,
            physics_report,
            reward_txt,
            reward_json,
            diagnostics_json,
            max_wall_secs,
            json,
        } => {
            // Scores are only meaningful if this build replays matches exactly.
            anyhow::ensure!(
                car_order_is_stable(),
                "this binary was built without .cargo/config.toml; rebuild from the repository root"
            );
            let suite_raw = std::fs::read_to_string(&suite)
                .with_context(|| format!("Reading suite JSON {}", suite.display()))?;
            let suite_spec: ScenarioSuiteSpec = serde_json::from_str(&suite_raw)
                .with_context(|| format!("Parsing ScenarioSuiteSpec {}", suite.display()))?;

            let physics_val = match &physics_report {
                Some(p) if p.exists() => {
                    let txt = std::fs::read_to_string(p).unwrap_or_default();
                    serde_json::from_str::<serde_json::Value>(&txt).ok()
                }
                _ => None,
            };

            // Until grading finishes, the recorded outcome is a zero with a reason.
            let files = RewardFiles {
                txt: reward_txt,
                json: reward_json,
                diagnostics: diagnostics_json,
            };
            let reject = |why: &str| SuiteEvalReport::rejected(&suite_spec.suite_id, &bot, why.into());
            files.write(&reject("grading did not finish"))?;
            let timed_out = reject(&format!(
                "grading exceeded {max_wall_secs}s of wall-clock time; the bot is too slow"
            ));
            let watchdog_files = files.clone();
            let verdict = Arc::new(Mutex::new(()));
            let watchdog_verdict = Arc::clone(&verdict);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(max_wall_secs));
                let _claim = watchdog_verdict.lock();
                let written = watchdog_files.write(&timed_out);
                eprintln!("FAIL: {}", timed_out.failure_reasons[0]);
                std::process::exit(if written.is_ok() { 0 } else { 1 });
            });

            // A bad submission is a graded zero; only suite or engine problems are errors.
            let reg = if law.is_some() { Err(anyhow::anyhow!("no bot")) } else { load_registered_from_arg(&bot) };
            let make_bot = || match &reg {
                Ok(reg) => load_bot_with_id(reg),
                Err(e) => anyhow::bail!("{e:#}"),
            };
            let eval_report = if suite_spec.frontier.is_some() {
                let source = law
                    .as_ref()
                    .map(|p| std::fs::read(p).with_context(|| format!("Reading law {}", p.display())))
                    .transpose()?
                    .map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
                let submission = match &source {
                    Some(source) => Submission::Law(source),
                    None => Submission::Bot(&make_bot),
                };
                let dir = suite.parent().unwrap_or(Path::new("."));
                run_frontier_suite(&suite_spec, dir, &submission, |name, replay| match &replays {
                    Some(out) => {
                        std::fs::create_dir_all(out)?;
                        Ok(std::fs::write(out.join(format!("{name}.rsim.gz")), replay.to_gzip_bytes()?)?)
                    }
                    None => Ok(()),
                })?
            } else {
                anyhow::ensure!(law.is_none(), "this suite grades a bot, not a law");
                run_scenario_suite(&suite_spec, make_bot, |opp| load_bot(opp), physics_val.as_ref())?
            };
            // From here on the watchdog can no longer overwrite the verdict.
            std::mem::forget(verdict.lock());
            files.write(&eval_report)?;

            if json {
                println!("{}", serde_json::to_string_pretty(&eval_report)?);
            } else {
                let status = if eval_report.passed { "PASS" } else { "FAIL" };
                println!(
                    "EvalSuite [{}] — {} — {} (reward={:.2}, partial={:.2}) | Drills {}/{} ({:.0}%) | Physics {:.0}%",
                    eval_report.suite_id,
                    eval_report.bot_id,
                    status,
                    eval_report.reward,
                    eval_report.partial_score,
                    eval_report.drills_passed,
                    eval_report.drills_total,
                    eval_report.drill_pass_rate * 100.0,
                    eval_report.physics_pass_rate * 100.0
                );
                for pc in &eval_report.physics_checks {
                    let m = if pc.passed { "OK" } else { "FAIL" };
                    println!(
                        "  [PHYS:{m}] {:22} expected={:8.3} reported={:?}",
                        pc.field, pc.expected, pc.reported
                    );
                }
                for c in &eval_report.drill_cases {
                    let m = if c.passed { "PASS" } else { "FAIL" };
                    println!("  [DRILL:{m}] {:16} {:24} — {}", c.category, c.name, c.detail);
                }
                if let Some(ms) = &eval_report.match_series {
                    println!(
                        "  [MATCHES] vs {}: {}W-{}D-{}L (GD {:+}, forfeits {}) | DC {:.2}% | avg_boost {:.1} | saves {} | aerials {}",
                        ms.opponent, ms.wins, ms.draws, ms.losses, ms.goal_diff, ms.forfeits,
                        ms.avg_double_commit_pct, ms.avg_boost, ms.total_saves, ms.total_aerial_touches
                    );
                    for g in &ms.games {
                        println!("    seed {}: {}-{} {:?}", g.seed, g.goals_for, g.goals_against, g.result);
                    }
                    for c in &ms.car_averages {
                        println!(
                            "    car {}: {:.1} touches/match, {:.0} uu/s average, {:.1} cells/match",
                            c.car_id, c.touches, c.avg_speed, c.cells_visited
                        );
                    }
                }
                for r in eval_report.failure_reasons.iter().chain(&eval_report.bot_errors.messages) {
                    println!("  ! {r}");
                }
            }
        }
        Command::Tournament {
            bots,
            bots_dir,
            team_size,
            rounds,
            duration,
            out_dir,
        } => {
            let n = team_size.clamp(1, 4);
            let roster = discover_roster(&bots, &bots_dir);
            if roster.len() < 2 {
                anyhow::bail!("Need at least 2 valid bots for a tournament");
            }

            let mut table: HashMap<String, LeaderboardEntry> = HashMap::new();
            for reg in &roster {
                let mut b = load_bot_with_id(reg)?;
                let g = run_gauntlet(b.as_mut())?;
                table.insert(
                    reg.bot_id.clone(),
                    make_leaderboard_entry(
                        reg,
                        Some(g.total_score),
                        Some(g.categories),
                        Some(g.avg_step_us),
                    ),
                );
            }

            let mut seed = 100_u64;
            for _round in 0..rounds {
                for i in 0..roster.len() {
                    for j in (i + 1)..roster.len() {
                        seed += 1;
                        let cfg = MatchConfig {
                            duration_secs: duration,
                            seed,
                            mode: format!("{n}v{n}"),
                            ..Default::default()
                        };
                        let slots = build_team_slots_reg(&roster[i], &roster[j], n)?;
                        let replay = run_match(&cfg, slots, |_, _, _| {})?;
                        let (fname, size) = save_replay(&out_dir, &replay)?;
                        update_elo_with_stats(&mut table, &replay);
                        println!(
                            "  {:22} {:>2} - {:<2} {:22} ({}ms, DC {:.0}%/{:.0}%, {:.0}KB -> {})",
                            replay.header.blue_bot,
                            replay.header.final_score_blue,
                            replay.header.final_score_orange,
                            replay.header.orange_bot,
                            replay.stats.sim_wall_ms,
                            replay.stats.blue.double_commit_pct,
                            replay.stats.orange.double_commit_pct,
                            size as f64 / 1024.0,
                            fname
                        );
                    }
                }
            }

            let mut sorted: Vec<_> = table.into_values().collect();
            sorted.sort_by(|a, b| b.elo.partial_cmp(&a.elo).unwrap());
            std::fs::create_dir_all(&out_dir)?;
            std::fs::write(
                out_dir.join("leaderboard.json"),
                serde_json::to_string_pretty(&sorted)?,
            )?;

            println!("\n=== {}v{} Leaderboard ===", n, n);
            for (rank, e) in sorted.iter().enumerate() {
                println!(
                    "#{:<2} {:22} [{:7}] Elo {:6.1} | W-L {}-{} | GF/GA {}/{} | DC {:4.1}% | Gauntlet {:3.0}%",
                    rank + 1,
                    e.bot_id,
                    e.runtime,
                    e.elo,
                    e.wins,
                    e.losses,
                    e.goals_for,
                    e.goals_against,
                    e.avg_double_commit_pct.unwrap_or(0.0),
                    e.gauntlet_score.unwrap_or(0.0),
                );
            }
        }
        Command::Calibrate {
            bot,
            bots_dir,
            out_dir,
            team_size,
            duration,
        } => {
            let n = team_size.clamp(1, 4);
            let candidate = load_registered_from_arg(&bot)?;
            let mut roster = discover_roster(DEFAULT_BOTS, &bots_dir);
            if !roster.iter().any(|r| r.bot_id == candidate.bot_id) {
                roster.push(candidate.clone());
            }

            // Load existing leaderboard or seed fresh entries
            let lb_path = out_dir.join("leaderboard.json");
            let mut table: HashMap<String, LeaderboardEntry> = if lb_path.exists() {
                let list: Vec<LeaderboardEntry> =
                    serde_json::from_str(&std::fs::read_to_string(&lb_path)?)?;
                list.into_iter().map(|e| (e.bot_id.clone(), e)).collect()
            } else {
                HashMap::new()
            };

            // Evaluate candidate on Solo Gauntlet
            let mut cand_ctrl = load_bot_with_id(&candidate)?;
            let g = run_gauntlet(cand_ctrl.as_mut())?;
            println!(
                "Calibrating {} [{}] — Solo Gauntlet: {:.1}/100 (OpenNet {:.0}%, Moving {:.0}%, Saves {:.0}%, Aerial {:.0}%)",
                candidate.bot_id,
                candidate.runtime,
                g.total_score,
                g.categories.open_net,
                g.categories.moving_intercept,
                g.categories.goalkeeper,
                g.categories.aerial
            );

            table.insert(
                candidate.bot_id.clone(),
                make_leaderboard_entry(
                    &candidate,
                    Some(g.total_score),
                    Some(g.categories),
                    Some(g.avg_step_us),
                ),
            );

            let mut seed = 500_u64;
            for opp in &roster {
                if opp.bot_id == candidate.bot_id {
                    continue;
                }
                if !table.contains_key(&opp.bot_id) {
                    let mut ob = load_bot_with_id(opp)?;
                    let og = run_gauntlet(ob.as_mut())?;
                    table.insert(
                        opp.bot_id.clone(),
                        make_leaderboard_entry(
                            opp,
                            Some(og.total_score),
                            Some(og.categories),
                            Some(og.avg_step_us),
                        ),
                    );
                }

                // Play 1 home (Blue) and 1 away (Orange) match vs each opponent for symmetric Elo!
                for swap in [false, true] {
                    seed += 1;
                    let (b, o) = if !swap { (&candidate, opp) } else { (opp, &candidate) };
                    let cfg = MatchConfig {
                        duration_secs: duration,
                        seed,
                        mode: format!("{n}v{n}"),
                        ..Default::default()
                    };
                    let slots = build_team_slots_reg(b, o, n)?;
                    let replay = run_match(&cfg, slots, |_, _, _| {})?;
                    let (fname, _) = save_replay(&out_dir, &replay)?;
                    update_elo_with_stats(&mut table, &replay);
                    println!(
                        "  {:22} {:>2} - {:<2} {:22} ({}ms -> {})",
                        replay.header.blue_bot,
                        replay.header.final_score_blue,
                        replay.header.final_score_orange,
                        replay.header.orange_bot,
                        replay.stats.sim_wall_ms,
                        fname
                    );
                }
            }

            let mut sorted: Vec<_> = table.into_values().collect();
            sorted.sort_by(|a, b| b.elo.partial_cmp(&a.elo).unwrap());
            std::fs::create_dir_all(&out_dir)?;
            std::fs::write(&lb_path, serde_json::to_string_pretty(&sorted)?)?;
            if let Some(entry) = sorted.iter().find(|e| e.bot_id == candidate.bot_id) {
                println!(
                    "Calibration complete for {}: Elo {:.1} ({}-{}), Gauntlet {:.0}%",
                    entry.bot_id,
                    entry.elo,
                    entry.wins,
                    entry.losses,
                    entry.gauntlet_score.unwrap_or(0.0)
                );
            }
        }
        Command::Serve {
            port,
            replays_dir,
            bots_dir,
            bots,
            team_size,
            match_duration,
        } => {
            let n = team_size.clamp(1, 4);
            std::fs::create_dir_all(&replays_dir)?;
            std::fs::create_dir_all(&bots_dir)?;

            let mut roster = discover_roster(&bots, &bots_dir);
            if roster.len() < 2 {
                anyhow::bail!("Need at least 2 valid bots to run the live arena");
            }

            let lb_path = replays_dir.join("leaderboard.json");
            let initial_lb: Vec<LeaderboardEntry> = if lb_path.exists() {
                let mut list: Vec<LeaderboardEntry> =
                    serde_json::from_str(&std::fs::read_to_string(&lb_path)?)?;
                for e in &mut list {
                    if let Some(reg) = roster.iter().find(|r| r.bot_id == e.bot_id) {
                        e.has_source = reg.source_path.as_ref().is_some_and(|p| p.exists());
                        if let Some(m) = &reg.manifest {
                            if e.author_model.is_none() { e.author_model = m.author_model.clone(); }
                            if e.provider.is_none() { e.provider = m.provider.clone(); }
                            if e.eval_turns.is_none() { e.eval_turns = m.eval_turns; }
                            if e.estimated_cost_usd.is_none() { e.estimated_cost_usd = m.estimated_cost_usd; }
                            if e.summary.is_none() { e.summary = m.summary.clone(); }
                            if e.gauntlet_categories.is_none() { e.gauntlet_categories = m.gauntlet_categories.clone(); }
                        }
                    }
                }
                for reg in &roster {
                    if !list.iter().any(|e| e.bot_id == reg.bot_id) {
                        let (gs, gc, step_us) = load_bot_with_id(reg)
                            .and_then(|mut b| run_gauntlet(b.as_mut()))
                            .map(|g| (Some(g.total_score), Some(g.categories), Some(g.avg_step_us)))
                            .unwrap_or((None, None, None));
                        list.push(make_leaderboard_entry(reg, gs, gc, step_us));
                    }
                }
                list
            } else {
                let mut entries = Vec::new();
                for reg in &roster {
                    let mut b = load_bot_with_id(reg)?;
                    let g = run_gauntlet(b.as_mut())?;
                    entries.push(make_leaderboard_entry(
                        reg,
                        Some(g.total_score),
                        Some(g.categories),
                        Some(g.avg_step_us),
                    ));
                }
                entries
            };

            // Order live broadcast roster by Gauntlet score then Elo so pro-tier aerial matchups lead immediately!
            roster.sort_by(|a, b| {
                let ea = initial_lb.iter().find(|e| e.bot_id == a.bot_id);
                let eb = initial_lb.iter().find(|e| e.bot_id == b.bot_id);
                let ga = ea.and_then(|e| e.gauntlet_score).unwrap_or(0.0);
                let gb = eb.and_then(|e| e.gauntlet_score).unwrap_or(0.0);
                gb.partial_cmp(&ga)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| {
                        let ra = ea.map(|e| e.elo).unwrap_or(1200.0);
                        let rb = eb.map(|e| e.elo).unwrap_or(1200.0);
                        rb.partial_cmp(&ra).unwrap_or(std::cmp::Ordering::Equal)
                    })
            });

            let (tx, _) = broadcast::channel::<String>(256);
            let state = Arc::new(AppState {
                replays_dir: replays_dir.clone(),
                bots_dir: bots_dir.clone(),
                default_bots_csv: bots.clone(),
                tx: tx.clone(),
                spectators: Arc::new(AtomicUsize::new(0)),
                speed_milli: Arc::new(AtomicU32::new(1000)),
                current_header: RwLock::new(None),
                leaderboard: RwLock::new(initial_lb),
                replays: RwLock::new(scan_replays(&replays_dir)),
                roster: RwLock::new(roster),
            });

            // Single continuous 1x 3v3 Live Broadcast loop
            let bg_state = Arc::clone(&state);
            std::thread::spawn(move || {
                let mut rng = StdRng::seed_from_u64(chrono::Utc::now().timestamp_millis() as u64);
                let mut pair_idx = 0_usize;

                loop {
                    let cur_roster = bg_state.roster.read().unwrap().clone();
                    if cur_roster.len() < 2 {
                        std::thread::sleep(Duration::from_secs(2));
                        continue;
                    }
                    let i = pair_idx % cur_roster.len();
                    let j = (pair_idx + 1 + (pair_idx / cur_roster.len())) % cur_roster.len();
                    pair_idx += 1;
                    if i == j {
                        continue;
                    }

                    let Ok(slots) = build_team_slots_reg(&cur_roster[i], &cur_roster[j], n) else {
                        continue;
                    };

                    let cfg = MatchConfig {
                        duration_secs: match_duration,
                        seed: rng.random(),
                        mode: format!("{n}v{n}"),
                        ..Default::default()
                    };
                    tracing::info!(
                        mode = cfg.mode,
                        blue = cur_roster[i].bot_id,
                        orange = cur_roster[j].bot_id,
                        "Starting live broadcast match"
                    );

                    let mut sent_start = false;
                    let mut next_tick_at = Instant::now();

                    let res = run_match(&cfg, slots, |hdr, frame, new_events| {
                        let specs = bg_state.spectators.load(Ordering::Relaxed);
                        if !sent_start {
                            sent_start = true;
                            *bg_state.current_header.write().unwrap() = Some(hdr.clone());
                            if let Ok(txt) = serde_json::to_string(&LiveMessage::MatchStart {
                                header: hdr.clone(),
                                spectators: specs,
                            }) {
                                let _ = bg_state.tx.send(txt);
                            }
                            next_tick_at = Instant::now();
                        }

                        let msg = LiveMessage::Frame {
                            frame: frame.clone(),
                            new_events: new_events.to_vec(),
                            spectators: specs,
                        };
                        if let Ok(txt) = serde_json::to_string(&msg) {
                            let _ = bg_state.tx.send(txt);
                        }

                        let spd_milli = bg_state.speed_milli.load(Ordering::Relaxed).clamp(250, 4000) as u64;
                        let step_us = (1_000_000_u64 * 1000) / (BOT_HZ as u64 * spd_milli);
                        next_tick_at += Duration::from_micros(step_us);
                        let now = Instant::now();
                        if next_tick_at > now {
                            std::thread::sleep(next_tick_at - now);
                        } else if now - next_tick_at > Duration::from_millis(250) {
                            next_tick_at = now;
                        }
                    });

                    if let Ok(replay) = res {
                        let replay_url = match save_replay(&bg_state.replays_dir, &replay) {
                            Ok((fname, size)) => {
                                let mut reps = bg_state.replays.write().unwrap();
                                reps.insert(
                                    0,
                                    ReplaySummary {
                                        match_id: replay.header.match_id.clone(),
                                        created_at: replay.header.created_at.clone(),
                                        blue_bot: replay.header.blue_bot.clone(),
                                        orange_bot: replay.header.orange_bot.clone(),
                                        score_blue: replay.header.final_score_blue,
                                        score_orange: replay.header.final_score_orange,
                                        winner: replay.header.winner,
                                        duration_secs: replay.header.duration_secs,
                                        file_name: fname.clone(),
                                        size_bytes: size,
                                    },
                                );
                                reps.truncate(60);
                                Some(format!("/api/replays/{fname}"))
                            }
                            Err(e) => {
                                tracing::warn!(%e, "Failed to persist live match replay");
                                None
                            }
                        };

                        {
                            let mut lb = bg_state.leaderboard.write().unwrap();
                            let mut map: HashMap<String, LeaderboardEntry> =
                                lb.drain(..).map(|e| (e.bot_id.clone(), e)).collect();
                            update_elo_with_stats(&mut map, &replay);
                            let mut sorted: Vec<_> = map.into_values().collect();
                            sorted.sort_by(|a, b| b.elo.partial_cmp(&a.elo).unwrap());
                            let _ = std::fs::write(
                                bg_state.replays_dir.join("leaderboard.json"),
                                serde_json::to_string_pretty(&sorted).unwrap_or_default(),
                            );
                            *lb = sorted;
                        }

                        if let Ok(txt) = serde_json::to_string(&LiveMessage::MatchEnd {
                            header: replay.header,
                            stats: replay.stats,
                            replay_url,
                        }) {
                            let _ = bg_state.tx.send(txt);
                        }
                    }

                    let spd_milli = bg_state.speed_milli.load(Ordering::Relaxed).clamp(250, 4000) as u64;
                    let pause_ms = (3500 * 1000 / spd_milli).clamp(900, 4000);
                    std::thread::sleep(Duration::from_millis(pause_ms));
                }
            });

            let mut app = Router::new()
                .route("/api/health", get(api_health))
                .route("/api/leaderboard", get(api_leaderboard))
                .route("/api/replays", get(api_replays))
                .route("/api/replays/{file_name}", get(api_replay_file))
                .route("/api/bots/{bot_id}/source", get(api_bot_source))
                .route("/api/reload", post(api_reload))
                .route("/api/speed", get(api_get_speed).post(api_set_speed))
                .route("/api/arena-mesh", get(api_arena_mesh))
                .route("/ws/live", get(ws_live))
                .layer(
                    CorsLayer::new()
                        .allow_origin(Any)
                        .allow_methods(Any)
                        .allow_headers(Any),
                )
                .with_state(state);

            if Path::new("web/dist").exists() {
                tracing::info!("Serving built web spectator client from web/dist");
                app = app.fallback_service(ServeDir::new("web/dist"));
            }

            let addr = format!("0.0.0.0:{port}");
            let listener = tokio::net::TcpListener::bind(&addr).await?;
            tracing::info!("rocket-bench arena server listening on http://{addr}");
            axum::serve(listener, app).await?;
        }
    }

    Ok(())
}
