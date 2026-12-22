//! `--gravity-z`-style flags, generated from the simulator's own list of constants.

use anyhow::{Context as _, Result};
use clap::{Arg, ArgMatches, Command, FromArgMatches, error::Error, value_parser};
use rocket_bench_sim::MutatorSpec;
use std::path::{Path, PathBuf};

/// Physics chosen by the caller. Anything left unset keeps its standard value.
#[derive(Debug, Clone, Default)]
pub struct PhysicsArgs {
    file: Option<PathBuf>,
    flags: Vec<(&'static str, f32)>,
}

impl PhysicsArgs {
    pub fn world(&self) -> Result<MutatorSpec> {
        let mut world = match &self.file {
            Some(path) => read_physics_file(path)?,
            None => MutatorSpec::default(),
        };
        for (name, value) in &self.flags {
            world.set_named(name, *value)?;
        }
        Ok(world)
    }
}

/// Read a flat `{ "gravity_z": -400, ... }` object. Unknown keys are reported, not ignored
/// silently, because a typo would otherwise look like a wrong hypothesis.
fn read_physics_file(path: &Path) -> Result<MutatorSpec> {
    let raw = std::fs::read_to_string(path).with_context(|| format!("Reading {}", path.display()))?;
    let map: serde_json::Map<String, serde_json::Value> = serde_json::from_str(&raw)
        .with_context(|| format!("{} must be a flat JSON object", path.display()))?;
    let mut world = MutatorSpec::default();
    for (key, value) in &map {
        match value.as_f64() {
            Some(v) if MutatorSpec::NAMES.contains(&key.as_str()) || key == "ball_restitution" => {
                world.set_named(key, v as f32)?
            }
            _ => eprintln!("warning: ignoring '{key}' in {}: not a physics constant", path.display()),
        }
    }
    Ok(world)
}

impl clap::Args for PhysicsArgs {
    fn augment_args(cmd: Command) -> Command {
        let cmd = cmd.arg(
            Arg::new("physics")
                .long("physics")
                .value_name("FILE")
                .value_parser(value_parser!(PathBuf))
                .help("JSON object of physics constants (same keys as physics_report.json)")
                .help_heading("Physics"),
        );
        MutatorSpec::NAMES.iter().fold(cmd, |cmd, name| {
            // clap wants 'static names; this runs once per process.
            let long: &'static str = name.replace('_', "-").leak();
            let mut arg = Arg::new(*name)
                .long(long)
                .value_name("NUM")
                .value_parser(value_parser!(f32))
                .allow_hyphen_values(true)
                .help_heading("Physics");
            if *name == "ball_world_restitution" {
                arg = arg.visible_alias("ball-restitution");
            }
            cmd.arg(arg)
        })
    }

    fn augment_args_for_update(cmd: Command) -> Command {
        Self::augment_args(cmd)
    }
}

impl FromArgMatches for PhysicsArgs {
    fn from_arg_matches(m: &ArgMatches) -> std::result::Result<Self, Error> {
        Ok(Self {
            file: m.get_one::<PathBuf>("physics").cloned(),
            flags: MutatorSpec::NAMES
                .iter()
                .filter_map(|n| Some((*n, *m.get_one::<f32>(n)?)))
                .collect(),
        })
    }

    fn update_from_arg_matches(&mut self, m: &ArgMatches) -> std::result::Result<(), Error> {
        *self = Self::from_arg_matches(m)?;
        Ok(())
    }
}
