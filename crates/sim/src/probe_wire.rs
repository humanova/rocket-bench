//! Wire format between the agent CLI and the root-owned probe daemon.
//!
//! One newline-terminated JSON request per connection, answered by one JSON reply. The daemon
//! owns the hidden world and the budget; nothing in a request can name a world, change the
//! budget, or point the daemon at a file.

use crate::forage::ForageReport;
use crate::lab::{Throw, ThrowReport};
use crate::scenarios::TrajectoryReport;
use rocket_bench_protocol::BotController;
use rocket_bench_runtime::{JsBot, WasmBot};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;

pub const SOCKET_ENV: &str = "ROCKET_BENCH_PROBE_SOCKET";
pub const DEFAULT_SOCKET: &str = "/run/rocket-bench/probe.sock";
pub const MAX_REQUEST_BYTES: u64 = 32 * 1024 * 1024;

/// Bot code shipped by value, so the daemon never opens an agent-supplied path.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "runtime", rename_all = "snake_case", deny_unknown_fields)]
pub enum BotPayload {
    Js { source: String },
    Wasm { bytes: Vec<u8> },
}

impl BotPayload {
    pub fn read(path: &Path) -> anyhow::Result<Self> {
        use anyhow::Context as _;
        let read = || format!("Failed to read bot at {}", path.display());
        match path.extension().and_then(|e| e.to_str()) {
            Some("js" | "mjs") => Ok(Self::Js {
                source: std::fs::read_to_string(path).with_context(read)?,
            }),
            Some("wasm" | "wat") => Ok(Self::Wasm {
                bytes: std::fs::read(path).with_context(read)?,
            }),
            _ => anyhow::bail!("Bot must be a .js, .mjs, .wasm or .wat file: {}", path.display()),
        }
    }

    pub fn load(&self) -> anyhow::Result<Box<dyn BotController>> {
        Ok(match self {
            Self::Js { source } => Box::new(JsBot::from_source("js:bot".into(), source)?),
            Self::Wasm { bytes } => Box::new(WasmBot::from_bytes("wasm:bot".into(), bytes)?),
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum ProbeRequest {
    /// Report the budget without spending any of it.
    Status,
    Probe {
        scenario: String,
        secs: f32,
        #[serde(default)]
        bot: Option<BotPayload>,
    },
    /// Throw the ball under a law the caller does not know.
    Throw { throw: Throw },
    /// Play one foraging game with the scout of that number.
    Visit { scout: usize, seed: u64, bot: BotPayload },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProbeErrorCode {
    /// Every allowed probe has been spent.
    BudgetExhausted,
    /// The request was malformed or the bot failed to load. Not charged.
    BadRequest,
    /// The daemon failed; if the probe had started it stays charged.
    Internal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProbeError {
    pub code: ProbeErrorCode,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProbeReply {
    pub probes_used: u32,
    pub probes_remaining: u32,
    pub max_probes: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<ProbeError>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<TrajectoryReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub throw: Option<ThrowReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visit: Option<ForageReport>,
}

/// Send one request to the daemon and wait for its reply.
pub fn request(socket: &Path, req: &ProbeRequest) -> anyhow::Result<ProbeReply> {
    use anyhow::Context as _;
    let mut stream = UnixStream::connect(socket).with_context(|| {
        format!(
            "No probe daemon at {}. Only tasks with a hidden world have something to probe; the \
             other commands are for unlimited practice",
            socket.display()
        )
    })?;
    let mut line = serde_json::to_vec(req)?;
    line.push(b'\n');
    stream.write_all(&line)?;
    let mut reply = Vec::new();
    stream.read_to_end(&mut reply)?;
    serde_json::from_slice(&reply).context("Unreadable reply from the probe daemon")
}
