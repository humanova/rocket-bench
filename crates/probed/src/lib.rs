//! Probe daemon: the only component in the agent container that knows the hidden world.
//!
//! It runs as root, reads the world from a root-only file, and owns the probe counter. Agents
//! reach it through a Unix socket whose protocol (`rocket_bench_sim::probe_wire`) has no way to
//! name a world, change the budget, or make the daemon open a path. The binary itself contains no
//! hidden constants and no graded drills.

use anyhow::{Context as _, Result, bail, ensure};
use rocket_bench_sim::probe_wire::{
    BotPayload, MAX_REQUEST_BYTES, ProbeError, ProbeErrorCode, ProbeReply, ProbeRequest,
};
use rocket_bench_sim::scenarios::{MAX_PROBE_SECS, MIN_PROBE_SECS};
use rocket_bench_sim::{
    IdleBot, MutatorSpec, TrajectoryReport, ensure_rocketsim_initialized, run_trajectory,
    scenario_start,
};
use serde::{Deserialize, Serialize};
use std::fs::{self, DirBuilder, OpenOptions, Permissions};
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

pub const DEFAULT_PROFILE_FILE: &str = "/etc/rocket-bench/profile.json";
pub const DEFAULT_COUNT_FILE: &str = "/var/lib/rocket-bench/probes.count";
pub const DEFAULT_MAX_PROBES: u32 = 12;

const IO_TIMEOUT: Duration = Duration::from_secs(15);
/// QuickJS may use 1 MB of native stack on top of the simulator's own frames.
const WORKER_STACK: usize = 16 * 1024 * 1024;

/// On-disk definition of a hidden world.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorldProfile {
    pub world_id: String,
    pub physics: MutatorSpec,
}

impl WorldProfile {
    /// Read a profile, refusing files that anyone but their owner could read.
    pub fn read_private(path: &Path) -> Result<Self> {
        let mode = fs::metadata(path)
            .with_context(|| format!("Reading world profile {}", path.display()))?
            .permissions()
            .mode();
        ensure!(
            mode & 0o077 == 0,
            "{} is accessible to other users (mode {:o}); it must be 0600",
            path.display(),
            mode & 0o777
        );
        serde_json::from_str(&fs::read_to_string(path)?)
            .with_context(|| format!("Parsing world profile {}", path.display()))
    }
}

/// Persistent probe counter. Fails closed: an unreadable counter never grants probes.
struct Budget {
    path: PathBuf,
    used: u32,
    max: u32,
}

impl Budget {
    fn open(path: &Path, max: u32) -> Result<Self> {
        if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
            DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
        }
        let used = match fs::read_to_string(path) {
            Ok(s) => s
                .trim()
                .parse()
                .with_context(|| format!("Corrupt probe counter {}", path.display()))?,
            Err(e) if e.kind() == ErrorKind::NotFound => 0,
            Err(e) => return Err(e).with_context(|| format!("Reading {}", path.display())),
        };
        let b = Self { path: path.to_path_buf(), used, max };
        b.persist(used)?;
        Ok(b)
    }

    fn persist(&self, used: u32) -> Result<()> {
        let tmp = self.path.with_extension("tmp");
        let mut f = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)?;
        writeln!(f, "{used}")?;
        f.sync_all()?;
        fs::rename(&tmp, &self.path)?;
        Ok(())
    }

    fn exhausted(&self) -> bool {
        self.used >= self.max
    }

    /// Record one probe on disk before it runs, so a crash can never refund it.
    fn charge(&mut self) -> Result<()> {
        ensure!(!self.exhausted(), "probe budget exhausted");
        self.persist(self.used + 1)?;
        self.used += 1;
        Ok(())
    }

    fn reply(&self) -> ProbeReply {
        ProbeReply {
            probes_used: self.used,
            probes_remaining: self.max.saturating_sub(self.used),
            max_probes: self.max,
            error: None,
            report: None,
        }
    }
}

pub struct Daemon {
    world: MutatorSpec,
    /// Held for the whole probe: requests are served one at a time.
    budget: Mutex<Budget>,
}

impl Daemon {
    pub fn new(world: MutatorSpec, count_file: &Path, max_probes: u32) -> Result<Self> {
        ensure_rocketsim_initialized();
        Ok(Self {
            world,
            budget: Mutex::new(Budget::open(count_file, max_probes)?),
        })
    }

    /// Answer one request.
    pub fn handle(&self, req: ProbeRequest) -> ProbeReply {
        // A panicking probe has already been charged, so its budget state is still valid.
        let mut budget = self.budget.lock().unwrap_or_else(PoisonError::into_inner);
        let ProbeRequest::Probe { scenario, secs, bot } = req else {
            return budget.reply();
        };
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            self.probe(&mut budget, &scenario, secs, bot.as_ref())
        }))
        .unwrap_or_else(|_| Err((ProbeErrorCode::Internal, "the probe crashed".into())));
        let mut reply = budget.reply();
        match outcome {
            Ok(report) => reply.report = Some(report),
            Err((code, message)) => reply.error = Some(ProbeError { code, message }),
        }
        reply
    }

    fn probe(
        &self,
        budget: &mut Budget,
        scenario: &str,
        secs: f32,
        bot: Option<&BotPayload>,
    ) -> std::result::Result<TrajectoryReport, (ProbeErrorCode, String)> {
        if budget.exhausted() {
            return Err((
                ProbeErrorCode::BudgetExhausted,
                format!(
                    "Probe budget exhausted ({}/{} used). `simulate` is still unlimited.",
                    budget.used, budget.max
                ),
            ));
        }
        // Everything that can be wrong with the request is checked before charging for it.
        let bad = |e: anyhow::Error| (ProbeErrorCode::BadRequest, format!("{e:#}"));
        let start = scenario_start(scenario).map_err(bad)?;
        if !(MIN_PROBE_SECS..=MAX_PROBE_SECS).contains(&secs) {
            return Err((
                ProbeErrorCode::BadRequest,
                format!("--secs must be between {MIN_PROBE_SECS} and {MAX_PROBE_SECS}"),
            ));
        }
        let mut bot = match bot {
            Some(payload) => payload.load().map_err(bad)?,
            None => Box::new(IdleBot) as _,
        };

        let internal = |e: anyhow::Error| (ProbeErrorCode::Internal, format!("{e:#}"));
        budget.charge().map_err(internal)?;
        run_trajectory(&self.world, scenario, &start, secs, bot.as_mut()).map_err(internal)
    }

    fn serve_connection(&self, mut stream: UnixStream) -> Result<()> {
        stream.set_read_timeout(Some(IO_TIMEOUT))?;
        stream.set_write_timeout(Some(IO_TIMEOUT))?;
        let mut line = Vec::new();
        BufReader::new(stream.try_clone()?.take(MAX_REQUEST_BYTES)).read_until(b'\n', &mut line)?;
        let reply = match serde_json::from_slice(&line) {
            Ok(req) => self.handle(req),
            Err(e) => {
                let mut reply = self.handle(ProbeRequest::Status);
                reply.error = Some(ProbeError {
                    code: ProbeErrorCode::BadRequest,
                    message: format!("malformed request: {e}"),
                });
                reply
            }
        };
        let mut out = serde_json::to_vec(&reply)?;
        out.push(b'\n');
        stream.write_all(&out)?;
        Ok(())
    }

    /// Bind `socket` (connectable by every user) and serve until the process exits.
    ///
    /// The socket is claimed before the counter is opened, so a second daemon started by mistake
    /// exits without ever touching the budget.
    pub fn run(world: MutatorSpec, socket: &Path, count_file: &Path, max_probes: u32) -> Result<()> {
        let listener = bind(socket)?;
        let daemon = Arc::new(Self::new(world, count_file, max_probes)?);
        eprintln!("probe daemon listening on {}", socket.display());
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            let daemon = Arc::clone(&daemon);
            let worker = std::thread::Builder::new().stack_size(WORKER_STACK).spawn(move || {
                if let Err(e) = daemon.serve_connection(stream) {
                    eprintln!("probe connection failed: {e:#}");
                }
            });
            if let Err(e) = worker {
                eprintln!("could not start probe worker: {e}");
            }
        }
        Ok(())
    }
}

fn bind(socket: &Path) -> Result<UnixListener> {
    if let Some(dir) = socket.parent().filter(|d| !d.as_os_str().is_empty()) {
        DirBuilder::new().recursive(true).mode(0o755).create(dir)?;
    }
    if socket.exists() {
        if UnixStream::connect(socket).is_ok() {
            bail!("another probe daemon is already serving {}", socket.display());
        }
        fs::remove_file(socket)?;
    }
    let listener = UnixListener::bind(socket)
        .with_context(|| format!("Binding probe socket {}", socket.display()))?;
    fs::set_permissions(socket, Permissions::from_mode(0o666))?;
    Ok(listener)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rocket_bench_sim::probe_wire::request;

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rb-probed-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn world() -> MutatorSpec {
        let mut w = MutatorSpec::default();
        w.set_named("gravity_z", -321.0).unwrap();
        w
    }

    fn probe(scenario: &str, bot: Option<&str>) -> ProbeRequest {
        ProbeRequest::Probe {
            scenario: scenario.into(),
            secs: 0.5,
            bot: bot.map(|s| BotPayload::Js { source: s.into() }),
        }
    }

    fn code(r: &ProbeReply) -> Option<ProbeErrorCode> {
        r.error.as_ref().map(|e| e.code)
    }

    #[test]
    fn budget_is_capped_and_survives_restarts() {
        let dir = temp_dir("cap");
        let count = dir.join("state/probes.count");
        let d = Daemon::new(world(), &count, 3).unwrap();
        for used in 1..=2 {
            let r = d.handle(probe("ball_drop", None));
            assert_eq!((code(&r), r.probes_used), (None, used));
            assert_eq!(r.report.unwrap().samples.len(), 16);
        }
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&count), 0o600);
        assert_eq!(mode(count.parent().unwrap()), 0o700);

        let d = Daemon::new(world(), &count, 3).unwrap();
        assert_eq!(d.handle(probe("ball_drop", None)).probes_remaining, 0);
        for _ in 0..3 {
            let r = d.handle(probe("ball_drop", None));
            assert_eq!(code(&r), Some(ProbeErrorCode::BudgetExhausted));
            assert!(r.report.is_none());
            assert_eq!(r.probes_used, 3);
        }

        fs::write(&count, "lots").unwrap();
        assert!(Daemon::new(world(), &count, 3).is_err(), "a corrupt counter must fail closed");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_probes_that_run_are_charged() {
        let dir = temp_dir("charge");
        let d = Daemon::new(world(), &dir.join("c"), 5).unwrap();
        let too_long = ProbeRequest::Probe { scenario: "ball_drop".into(), secs: 60.0, bot: None };
        for bad in [probe("no_such_scenario", None), probe("ball_drop", Some("syntax error(")), too_long] {
            let r = d.handle(bad);
            assert_eq!((code(&r), r.probes_used), (Some(ProbeErrorCode::BadRequest), 0));
        }
        // A bot that loads but throws while running gets its trajectory, its error, and a charge.
        let r = d.handle(probe("free_sandbox", Some("globalThis.step = () => { throw new Error('kaput'); };")));
        assert_eq!(r.probes_used, 1);
        let report = r.report.unwrap();
        assert_eq!(report.bot_errors.fault_count, 15);
        assert!(report.bot_errors.messages[0].contains("kaput"));
        assert_eq!(report.warnings.len(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn requests_cannot_name_a_world_or_touch_the_budget() {
        for raw in [
            r#"{"op":"probe","scenario":"ball_drop","secs":1,"profile":"x"}"#,
            r#"{"op":"probe","scenario":"ball_drop","secs":1,"max_probes":99}"#,
            r#"{"op":"probe","scenario":"ball_drop","secs":1,"bot":{"runtime":"js","path":"/etc/passwd"}}"#,
            r#"{"op":"reset"}"#,
        ] {
            assert!(serde_json::from_str::<ProbeRequest>(raw).is_err(), "{raw}");
        }
    }

    #[test]
    fn end_to_end_over_the_socket_without_leaking_the_world() {
        let dir = temp_dir("sock");
        let socket = dir.join("p.sock");
        let (s, c) = (socket.clone(), dir.join("c"));
        std::thread::spawn(move || Daemon::run(world(), &s, &c, 2));
        while request(&socket, &ProbeRequest::Status).is_err() {
            std::thread::sleep(Duration::from_millis(10));
        }

        let r = request(&socket, &probe("ball_drop", None)).unwrap();
        assert_eq!(r.probes_used, 1);
        assert!(!serde_json::to_string(&r).unwrap().contains("321"), "constants must not be echoed");

        let mut raw = UnixStream::connect(&socket).unwrap();
        raw.write_all(b"not json\n").unwrap();
        let mut text = String::new();
        raw.read_to_string(&mut text).unwrap();
        assert!(text.contains("bad_request"), "{text}");
        assert!(bind(&socket).is_err(), "a second daemon must not take over a live socket");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn world_readable_profiles_are_refused() {
        let dir = temp_dir("perm");
        let p = dir.join("profile.json");
        let want = WorldProfile { world_id: "w".into(), physics: world() };
        fs::write(&p, serde_json::to_string(&want).unwrap()).unwrap();
        fs::set_permissions(&p, Permissions::from_mode(0o644)).unwrap();
        assert!(WorldProfile::read_private(&p).is_err());
        fs::set_permissions(&p, Permissions::from_mode(0o600)).unwrap();
        assert_eq!(WorldProfile::read_private(&p).unwrap(), want);
        fs::remove_dir_all(dir).unwrap();
    }
}
