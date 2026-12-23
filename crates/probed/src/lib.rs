//! Probe daemon: the only component in the agent container that knows the hidden world.
//!
//! It runs as root, reads the world from a root-only file, and owns the probe counter. Agents
//! reach it through a Unix socket whose protocol (`rocket_bench_sim::probe_wire`) has no way to
//! name a world, change the budget, or make the daemon open a path. The binary itself contains no
//! hidden constants and no graded drills.

use anyhow::{Context as _, Result, bail, ensure};
use rocket_bench_runtime::JsLaw;
use rocket_bench_sim::forage::{load_scout, run_forage};
use rocket_bench_sim::lab::{SensorNoise, Throw, observe, run_throw};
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
    /// Probes this world grants; [`DEFAULT_MAX_PROBES`] if absent.
    #[serde(default)]
    pub max_probes: Option<u32>,
    #[serde(default)]
    pub physics: MutatorSpec,
    #[serde(default)]
    pub experiment: Experiment,
}

/// What a probe of this world is.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Experiment {
    /// Roll out a named scenario under the world's physics.
    #[default]
    Scenario,
    /// Throw the ball under an extra law and measure its flight with imperfect sensors.
    Lab {
        /// Script in the directory of the profile.
        law_file: String,
        noise: SensorNoise,
        /// Makes the noise unpredictable to someone who knows the generator.
        salt: u64,
    },
    /// Play a foraging game with one of several scouts.
    Village {
        /// Script in the directory of the profile, shared by all scouts.
        scout_file: String,
        salt: u64,
        /// What makes each scout different; handed to the script unread.
        scouts: Vec<serde_json::Value>,
    },
}

/// Read a file, refusing one that anyone but its owner could read.
fn read_private(path: &Path) -> Result<String> {
    let mode = fs::metadata(path)
        .with_context(|| format!("Reading {}", path.display()))?
        .permissions()
        .mode();
    ensure!(
        mode & 0o077 == 0,
        "{} is accessible to other users (mode {:o}); it must be 0600",
        path.display(),
        mode & 0o777
    );
    Ok(fs::read_to_string(path)?)
}

/// A hidden world, loaded and checked.
#[derive(Debug, Clone)]
pub struct World {
    pub max_probes: u32,
    physics: MutatorSpec,
    experiment: Experiment,
    /// Contents of the experiment's script.
    script: String,
}

impl From<MutatorSpec> for World {
    fn from(physics: MutatorSpec) -> Self {
        Self { max_probes: DEFAULT_MAX_PROBES, physics, experiment: Experiment::Scenario, script: String::new() }
    }
}

impl World {
    /// Load a profile and the script it names. All files must be private to their owner.
    pub fn read(path: &Path) -> Result<Self> {
        let profile: WorldProfile = serde_json::from_str(&read_private(path)?)
            .with_context(|| format!("Parsing world profile {}", path.display()))?;
        let read_script = |name: &str| {
            ensure!(Path::new(name).file_name() == Some(name.as_ref()), "'{name}' must be a plain file name");
            read_private(&path.with_file_name(name))
        };
        // Load everything once, so that a broken world stops the daemon and not the first probe.
        let script = match &profile.experiment {
            Experiment::Scenario => String::new(),
            Experiment::Lab { law_file, .. } => {
                let src = read_script(law_file)?;
                JsLaw::from_source(&src)?;
                src
            }
            Experiment::Village { scout_file, scouts, .. } => {
                let src = read_script(scout_file)?;
                for traits in scouts {
                    load_scout(&src, traits)?;
                }
                src
            }
        };
        Ok(Self {
            max_probes: profile.max_probes.unwrap_or(DEFAULT_MAX_PROBES),
            physics: profile.physics,
            experiment: profile.experiment,
            script,
        })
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
            throw: None,
            visit: None,
        }
    }
}

type Refusal = (ProbeErrorCode, String);

fn bad(e: anyhow::Error) -> Refusal {
    (ProbeErrorCode::BadRequest, format!("{e:#}"))
}

fn internal(e: anyhow::Error) -> Refusal {
    (ProbeErrorCode::Internal, format!("{e:#}"))
}

pub struct Daemon {
    world: World,
    /// Held for the whole probe: requests are served one at a time.
    budget: Mutex<Budget>,
}

impl Daemon {
    pub fn new(world: impl Into<World>, count_file: &Path, max_probes: u32) -> Result<Self> {
        ensure_rocketsim_initialized();
        Ok(Self {
            world: world.into(),
            budget: Mutex::new(Budget::open(count_file, max_probes)?),
        })
    }

    /// Answer one request.
    pub fn handle(&self, req: ProbeRequest) -> ProbeReply {
        // A panicking probe has already been charged, so its budget state is still valid.
        let mut budget = self.budget.lock().unwrap_or_else(PoisonError::into_inner);
        if matches!(req, ProbeRequest::Status) {
            return budget.reply();
        }
        let mut answer = budget.reply();
        let outcome =
            catch_unwind(AssertUnwindSafe(|| self.probe(&mut budget, req, &mut answer)))
                .unwrap_or_else(|_| Err((ProbeErrorCode::Internal, "the probe crashed".into())));
        let mut reply = budget.reply();
        match outcome {
            Ok(()) => (reply.report, reply.throw, reply.visit) = (answer.report, answer.throw, answer.visit),
            Err((code, message)) => reply.error = Some(ProbeError { code, message }),
        }
        reply
    }

    fn probe(&self, budget: &mut Budget, req: ProbeRequest, out: &mut ProbeReply) -> Result<(), Refusal> {
        if budget.exhausted() {
            return Err((
                ProbeErrorCode::BudgetExhausted,
                format!(
                    "Probe budget exhausted ({}/{} used). Local practice is still unlimited.",
                    budget.used, budget.max
                ),
            ));
        }
        match (req, &self.world.experiment) {
            (ProbeRequest::Probe { scenario, secs, bot }, Experiment::Scenario) => {
                out.report = Some(self.scenario(budget, &scenario, secs, bot.as_ref())?);
            }
            (ProbeRequest::Throw { throw }, Experiment::Lab { noise, salt, .. }) => {
                throw.validate().map_err(bad)?;
                out.throw = Some(self.throw(budget, &throw, noise, *salt)?);
            }
            (ProbeRequest::Visit { scout, seed, bot }, Experiment::Village { salt, scouts, .. }) => {
                let traits = scouts.get(scout).ok_or_else(|| {
                    bad(anyhow::anyhow!("no scout {scout}; they are numbered 0 to {}", scouts.len().max(1) - 1))
                })?;
                let bot = bot.load().map_err(bad)?;
                budget.charge().map_err(internal)?;
                let scout = load_scout(&self.world.script, traits).map_err(internal)?;
                let (mut report, _) = run_forage(seed, *salt, bot, Box::new(scout)).map_err(internal)?;
                report.scout_errors = None;
                out.visit = Some(report);
            }
            _ => return Err(bad(anyhow::anyhow!("this world does not offer that kind of probe"))),
        }
        Ok(())
    }

    fn throw(
        &self,
        budget: &mut Budget,
        throw: &Throw,
        noise: &SensorNoise,
        salt: u64,
    ) -> Result<rocket_bench_sim::lab::ThrowReport, Refusal> {
        budget.charge().map_err(internal)?;
        let mut law = JsLaw::from_source(&self.world.script).map_err(internal)?;
        let mut report = run_throw(&self.world.physics, Some(&mut law), throw).map_err(internal)?;
        observe(&mut report, noise, salt ^ (u64::from(budget.used) << 32));
        Ok(report)
    }

    fn scenario(
        &self,
        budget: &mut Budget,
        scenario: &str,
        secs: f32,
        bot: Option<&BotPayload>,
    ) -> Result<TrajectoryReport, Refusal> {
        // Everything that can be wrong with the request is checked before charging for it.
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
        budget.charge().map_err(internal)?;
        run_trajectory(&self.world.physics, scenario, &start, secs, bot.as_mut()).map_err(internal)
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
    pub fn run(world: impl Into<World>, socket: &Path, count_file: &Path, max_probes: u32) -> Result<()> {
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
        let want = WorldProfile {
            world_id: "w".into(),
            max_probes: None,
            physics: world(),
            experiment: Experiment::Scenario,
        };
        fs::write(&p, serde_json::to_string(&want).unwrap()).unwrap();
        fs::set_permissions(&p, Permissions::from_mode(0o644)).unwrap();
        assert!(World::read(&p).is_err());
        fs::set_permissions(&p, Permissions::from_mode(0o600)).unwrap();
        assert_eq!(World::read(&p).unwrap().physics, want.physics);
        fs::remove_dir_all(dir).unwrap();
    }

    /// Write a world with a script next to it, both private.
    fn write_world(dir: &Path, experiment: serde_json::Value, script: &str) -> PathBuf {
        let p = dir.join("profile.json");
        let profile = serde_json::json!({ "world_id": "w", "max_probes": 4, "experiment": experiment });
        for (path, text) in [(&p, profile.to_string()), (&dir.join("x.js"), script.to_string())] {
            fs::write(path, text).unwrap();
            fs::set_permissions(path, Permissions::from_mode(0o600)).unwrap();
        }
        p
    }

    fn daemon(dir: &Path, profile: &Path) -> Daemon {
        let world = World::read(profile).unwrap();
        let max = world.max_probes;
        Daemon::new(world, &dir.join("count"), max).unwrap()
    }

    const LAW: &str = "var law = { step(s) { return { ball: [777, 0, 0], debug: { zz_secret: 1 } }; } };";
    const SCOUT: &str = "globalThis.step = (o) => { if (TRAITS.zz_faulty) throw new Error('zz_secret'); \
        return { controls: { throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false }, \
        intent: { role: 'zz_secret', label: 'zz_secret' } }; };";

    fn lab() -> serde_json::Value {
        serde_json::json!({ "lab": { "law_file": "x.js", "salt": 5, "noise": { "pos": 2.0, "vel": 5.0, "spin": 0.1 } } })
    }

    fn village() -> serde_json::Value {
        serde_json::json!({ "village": { "scout_file": "x.js", "salt": 5, "scouts": [{}, { "zz_faulty": true }] } })
    }

    fn throw(z: f32) -> ProbeRequest {
        let throw = serde_json::from_value(serde_json::json!({ "pos": [0, 0, z], "secs": 1.0 })).unwrap();
        ProbeRequest::Throw { throw }
    }

    fn visit(scout: usize, source: &str) -> ProbeRequest {
        ProbeRequest::Visit { scout, seed: 1, bot: BotPayload::Js { source: source.into() } }
    }

    #[test]
    fn labs_measure_throws_without_saying_anything_about_the_law() {
        let dir = temp_dir("lab");
        let d = daemon(&dir, &write_world(&dir, lab(), LAW));
        for (bad, why) in [(throw(5.0), "inside the arena"), (probe("ball_drop", None), "kind of probe"), (visit(0, SCOUT), "kind of probe")] {
            let r = d.handle(bad);
            assert_eq!((code(&r), r.probes_used, r.max_probes), (Some(ProbeErrorCode::BadRequest), 0, 4));
            assert!(r.error.unwrap().message.contains(why));
        }
        let (a, b) = (d.handle(throw(900.0)), d.handle(throw(900.0)));
        assert_eq!((code(&b), b.probes_used), (None, 2));
        assert!(!serde_json::to_string(&a).unwrap().contains("zz_"), "the law's own words must stay inside");
        let (a, b) = (a.throw.unwrap(), b.throw.unwrap());
        assert!((700.0..850.0).contains(&a.samples[30].vel[0]), "the law acts: {:?}", a.samples[30]);
        assert_ne!(a.samples[9].pos, b.samples[9].pos, "repeating a throw has to average the noise out");
        // A restarted daemon continues the budget and with it the noise.
        let d = daemon(&dir, &dir.join("profile.json"));
        let c = d.handle(throw(900.0));
        assert_eq!(c.probes_used, 3);
        assert_ne!(c.throw.unwrap().samples[9].pos, a.samples[9].pos);
        d.handle(throw(900.0));
        let r = d.handle(throw(900.0));
        assert_eq!((code(&r), r.throw.is_none()), (Some(ProbeErrorCode::BudgetExhausted), true));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn villages_show_games_and_nothing_else() {
        let dir = temp_dir("village");
        let d = daemon(&dir, &write_world(&dir, village(), SCOUT));
        let idle = "globalThis.step = () => ({});";
        for bad in [visit(2, idle), visit(0, "syntax error("), throw(900.0)] {
            let r = d.handle(bad);
            assert_eq!((code(&r), r.probes_used), (Some(ProbeErrorCode::BadRequest), 0));
        }
        for scout in [0, 1] {
            let r = d.handle(visit(scout, idle));
            assert_eq!((code(&r), r.probes_used), (None, scout as u32 + 1));
            let text = serde_json::to_string(&r).unwrap();
            assert!(!text.contains("zz_") && !text.contains("scout_errors") && !text.contains("intent"));
            assert_eq!(r.visit.unwrap().rounds.len(), 12);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn scripts_must_be_private_present_and_valid() {
        let dir = temp_dir("script");
        let p = write_world(&dir, lab(), LAW);
        assert!(World::read(&p).is_ok());
        fs::set_permissions(dir.join("x.js"), Permissions::from_mode(0o644)).unwrap();
        assert!(World::read(&p).unwrap_err().to_string().contains("accessible to other users"));
        for script in ["var law = {", "var law = {};"] {
            assert!(World::read(&write_world(&dir, lab(), script)).is_err(), "{script}");
        }
        let elsewhere = serde_json::json!({ "village": { "scout_file": "../x.js", "salt": 1, "scouts": [] } });
        assert!(World::read(&write_world(&dir, elsewhere, SCOUT)).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
