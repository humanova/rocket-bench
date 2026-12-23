//! JavaScript physical laws: the sandbox behind `simulate --law` and hidden-world laws.

use crate::js_bot::{Sandbox, serialize_fault};
use anyhow::{Context as _, Result};
use rocket_bench_protocol::{BotFault, LawInput, LawOutput, WorldLaw};
use std::path::Path;

/// Interpreter operations a law may use per 120 Hz tick.
pub const LAW_TICK_OPS: u64 = 50_000;
/// Budget for loading a law and for each `reset()`.
const LAW_RESET_OPS: u64 = 5_000_000;
const BOOTSTRAP: &str = include_str!("js_law_bootstrap.js");

/// A law written as `var law = { reset() {}, step(s) { return { ball: [ax, ay, az] }; } };`.
///
/// Runs in the same deterministic sandbox as bots: no files, clocks or true randomness.
pub struct JsLaw(Sandbox);

impl JsLaw {
    pub fn from_source(source: &str) -> Result<Self> {
        Ok(Self(Sandbox::load("law", "law.js", source, BOOTSTRAP)?))
    }

    pub fn from_file(path: &Path) -> Result<Self> {
        let source = std::fs::read_to_string(path)
            .with_context(|| format!("Failed to read law at {}", path.display()))?;
        Self::from_source(&source)
    }
}

impl WorldLaw for JsLaw {
    fn reset(&mut self) -> Result<(), BotFault> {
        self.0.call("__rb_law_reset", (), LAW_RESET_OPS)
    }

    fn step(&mut self, input: &LawInput) -> Result<LawOutput, BotFault> {
        let json = serde_json::to_string(input).map_err(serialize_fault)?;
        let out: String = self.0.call("__rb_law_step", (json,), LAW_TICK_OPS)?;
        let invalid = |message: String| BotFault { kind: "invalid_output".into(), message };
        let out: LawOutput = serde_json::from_str(&out).map_err(|e| invalid(e.to_string()))?;
        if !out.ball.iter().all(|a| a.is_finite()) {
            return Err(invalid("acceleration is not finite".into()));
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rocket_bench_protocol::BallSnapshot;

    fn input(t: f32, vx: f32) -> LawInput {
        LawInput {
            t,
            dt: 1.0 / 120.0,
            ball: BallSnapshot { pos: [0.0; 3], vel: [vx, 0.0, 0.0], ang_vel: [0.0; 3] },
            bounce: None,
        }
    }

    #[test]
    fn laws_keep_state_until_reset() {
        let mut law = JsLaw::from_source(
            "let n = 0; var law = { reset() { n = 0; }, step(s) { n++; return { ball: [-s.ball.vel[0], 0, n] }; } };",
        )
        .unwrap();
        law.reset().unwrap();
        assert_eq!(law.step(&input(0.0, 3.0)).unwrap().ball, [-3.0, 0.0, 1.0]);
        assert_eq!(law.step(&input(0.1, 3.0)).unwrap().ball, [-3.0, 0.0, 2.0]);
        law.reset().unwrap();
        assert_eq!(law.step(&input(0.0, 0.0)).unwrap().ball[2], 1.0);
    }

    #[test]
    fn broken_laws_are_reported() {
        let err = |src: &str| match JsLaw::from_source(src) {
            Ok(_) => panic!("expected `{src}` to be rejected"),
            Err(e) => e.to_string(),
        };
        assert!(err("var law = {{{").contains("SyntaxError"));
        assert!(err("var law = {};").contains("missing export"));

        let run = |body: &str| {
            let mut law = JsLaw::from_source(&format!("var law = {{ step(s) {{ {body} }} }};")).unwrap();
            law.reset().unwrap();
            law.step(&input(0.0, 0.0)).unwrap_err()
        };
        assert_eq!(run("return s.nope.x;").kind, "runtime_error");
        assert!(run("return s.nope.x;").message.contains("law.js:1"));
        assert_eq!(run("while (true) {}").kind, "timeout");
        assert_eq!(run("return { ball: 'left' };").kind, "invalid_output");
        assert_eq!(run("return { ball: [0, 0, 1e60] };").kind, "invalid_output");
    }

    #[test]
    fn an_empty_answer_means_no_force() {
        let mut law = JsLaw::from_source("var law = { step(s) {} };").unwrap();
        law.reset().unwrap();
        assert_eq!(law.step(&input(0.0, 0.0)).unwrap(), LawOutput::default());
    }
}
