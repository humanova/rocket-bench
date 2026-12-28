pub mod js_bot;
pub mod native_bots;
pub mod wasm_bot;

mod squad;

use anyhow::Result;
use rocket_bench_protocol::BotController;
use std::path::Path;

pub use js_bot::JsBot;
pub use native_bots::{NativeBot, NativeBotKind};
pub use squad::{NamedBot, load_car, load_squad};
pub use wasm_bot::WasmBot;

/// Load a bot from a spec string:
/// - `native:chaser`, `native:striker`, `native:goalkeeper`, `native:aerial`
/// - `js:<path>` or `<path>.js`
/// - `wasm:<path>` or `<path>.wasm` / `<path>.wat`
pub fn load_bot(spec: &str) -> Result<Box<dyn BotController>> {
    if let Some(name) = spec.strip_prefix("native:") {
        let kind = match name {
            "chaser" => NativeBotKind::Chaser,
            "striker" => NativeBotKind::Striker,
            "goalkeeper" | "keeper" => NativeBotKind::Goalkeeper,
            "aerial" => NativeBotKind::Aerial,
            other => anyhow::bail!(
                "Unknown native bot `{other}` (expected: chaser, striker, goalkeeper, aerial)"
            ),
        };
        return Ok(Box::new(NativeBot::new(kind)));
    }
    if let Some(path) = spec.strip_prefix("js:") {
        return Ok(Box::new(JsBot::from_file(Path::new(path))?));
    }
    if let Some(path) = spec.strip_prefix("wasm:") {
        return Ok(Box::new(WasmBot::from_file(Path::new(path))?));
    }
    let p = Path::new(spec);
    match p.extension().and_then(|e| e.to_str()) {
        Some("js") | Some("mjs") => Ok(Box::new(JsBot::from_file(p)?)),
        Some("wasm") | Some("wat") => Ok(Box::new(WasmBot::from_file(p)?)),
        _ => anyhow::bail!(
            "Unrecognized bot spec `{spec}` (use native:<name>, path/to/bot.js, or path/to/bot.wasm)"
        ),
    }
}
