use anyhow::{Context as _, Result};
use clap::Parser;
use rocket_bench_probed::{
    DEFAULT_COUNT_FILE, DEFAULT_MAX_PROBES, DEFAULT_PROFILE_FILE, Daemon, WorldProfile,
};
use rocket_bench_sim::probe_wire::{DEFAULT_SOCKET, ProbeRequest, SOCKET_ENV, request};
use std::path::PathBuf;

/// Serve budgeted probes of a hidden physics world over a Unix socket.
#[derive(Parser)]
#[command(name = "rocket-bench-probed")]
struct Cli {
    /// Root-only (0600) world definition
    #[arg(long, default_value = DEFAULT_PROFILE_FILE)]
    profile_file: PathBuf,
    /// Root-only counter that survives daemon restarts
    #[arg(long, default_value = DEFAULT_COUNT_FILE)]
    count_file: PathBuf,
    #[arg(long, env = SOCKET_ENV, default_value = DEFAULT_SOCKET)]
    socket: PathBuf,
    #[arg(long, default_value_t = DEFAULT_MAX_PROBES)]
    max_probes: u32,
    /// Exit 0 if a daemon is already answering on --socket, without spending any budget
    #[arg(long)]
    ping: bool,
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    if cli.ping {
        request(&cli.socket, &ProbeRequest::Status).context("probe daemon is not answering")?;
        return Ok(());
    }
    let world = WorldProfile::read_private(&cli.profile_file)?;
    Daemon::run(world.physics, &cli.socket, &cli.count_file, cli.max_probes)
}
