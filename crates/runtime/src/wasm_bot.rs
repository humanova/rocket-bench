use anyhow::{Context as _, Result};
use rocket_bench_protocol::{BotController, BotFault, BotObservation, BotStepOutput, MatchMeta};
use std::path::Path;
use wasmtime::{
    Config, Engine, Instance, Memory, Module, Store, StoreLimits, StoreLimitsBuilder, Trap,
    TypedFunc,
};

pub const DEFAULT_WASM_FUEL_PER_TICK: u64 = 2_000_000;
pub const DEFAULT_WASM_RESET_FUEL: u64 = 10_000_000;
pub const DEFAULT_WASM_MEM_LIMIT_BYTES: usize = 64 * 1024 * 1024; // 64 MB

struct HostState {
    limits: StoreLimits,
}

/// Fuel-metered WebAssembly bot sandbox using `Wasmtime`.
///
/// Guest ABI:
/// - Export `memory` (linear memory)
/// - Export `alloc(len: i32) -> i32`
/// - Optional export `reset(ptr: i32, len: i32)`
/// - Export `step(ptr: i32, len: i32) -> i64` returning `(out_ptr << 32) | out_len`
///   where `[out_ptr .. out_ptr + out_len]` holds UTF-8 JSON `BotStepOutput`.
///
/// Zero host imports (no WASI filesystem, network, clock, or syscalls).
pub struct WasmBot {
    id: String,
    store: Store<HostState>,
    memory: Memory,
    alloc_fn: TypedFunc<i32, i32>,
    reset_fn: Option<TypedFunc<(i32, i32), ()>>,
    step_fn: TypedFunc<(i32, i32), i64>,
    fuel_per_tick: u64,
}

impl WasmBot {
    pub fn from_file(path: &Path) -> Result<Self> {
        let bytes = std::fs::read(path)
            .with_context(|| format!("Failed to read WASM bot at {}", path.display()))?;
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("wasm-bot");
        Self::from_bytes(format!("wasm:{stem}"), &bytes)
    }

    pub fn from_bytes(id: String, bytes: &[u8]) -> Result<Self> {
        let mut config = Config::new();
        config.consume_fuel(true);
        let engine = Engine::new(&config).map_err(|e| anyhow::anyhow!("Wasmtime engine error: {e}"))?;
        let module = Module::new(&engine, bytes)
            .map_err(|e| anyhow::anyhow!("Failed to compile WASM module for `{id}`: {e}"))?;

        let limits = StoreLimitsBuilder::new()
            .memory_size(DEFAULT_WASM_MEM_LIMIT_BYTES)
            .instances(1)
            .build();
        let mut store = Store::new(&engine, HostState { limits });
        store.limiter(|s| &mut s.limits);
        store
            .set_fuel(DEFAULT_WASM_RESET_FUEL)
            .map_err(|e| anyhow::anyhow!("Failed to set WASM reset fuel: {e}"))?;

        let instance = Instance::new(&mut store, &module, &[])
            .map_err(|e| anyhow::anyhow!("Failed to instantiate WASM module `{id}` (no host imports allowed): {e}"))?;

        let memory = instance
            .get_memory(&mut store, "memory")
            .ok_or_else(|| anyhow::anyhow!("WASM bot `{id}` must export `memory`"))?;
        let alloc_fn = instance
            .get_typed_func::<i32, i32>(&mut store, "alloc")
            .map_err(|e| anyhow::anyhow!("WASM bot `{id}` must export `alloc(i32) -> i32`: {e}"))?;
        let reset_fn = instance
            .get_typed_func::<(i32, i32), ()>(&mut store, "reset")
            .ok();
        let step_fn = instance
            .get_typed_func::<(i32, i32), i64>(&mut store, "step")
            .map_err(|e| anyhow::anyhow!("WASM bot `{id}` must export `step(i32, i32) -> i64`: {e}"))?;

        Ok(Self {
            id,
            store,
            memory,
            alloc_fn,
            reset_fn,
            step_fn,
            fuel_per_tick: DEFAULT_WASM_FUEL_PER_TICK,
        })
    }

    fn write_guest(&mut self, bytes: &[u8]) -> Result<(i32, i32), BotFault> {
        let len = bytes.len() as i32;
        let ptr = self
            .alloc_fn
            .call(&mut self.store, len)
            .map_err(map_wasm_err)?;
        if ptr < 0 {
            return Err(BotFault {
                kind: "oom".into(),
                message: "Guest alloc returned negative pointer".into(),
            });
        }
        self.memory
            .write(&mut self.store, ptr as usize, bytes)
            .map_err(|e| BotFault {
                kind: "memory_bounds".into(),
                message: e.to_string(),
            })?;
        Ok((ptr, len))
    }
}

fn map_wasm_err(err: wasmtime::Error) -> BotFault {
    if let Some(trap) = err.downcast_ref::<Trap>() {
        if *trap == Trap::OutOfFuel {
            return BotFault {
                kind: "out_of_fuel".into(),
                message: "Exceeded deterministic WASM fuel limit".into(),
            };
        }
        return BotFault {
            kind: "wasm_trap".into(),
            message: trap.to_string(),
        };
    }
    BotFault {
        kind: "wasm_error".into(),
        message: err.to_string(),
    }
}

impl BotController for WasmBot {
    fn id(&self) -> &str {
        &self.id
    }

    fn runtime_kind(&self) -> &str {
        "wasmtime"
    }

    fn reset(&mut self, meta: &MatchMeta) -> Result<(), BotFault> {
        if self.reset_fn.is_none() {
            return Ok(());
        }
        let bytes = serde_json::to_vec(meta).map_err(|e| BotFault {
            kind: "serialize".into(),
            message: e.to_string(),
        })?;
        self.store
            .set_fuel(DEFAULT_WASM_RESET_FUEL)
            .map_err(map_wasm_err)?;
        let (ptr, len) = self.write_guest(&bytes)?;
        let reset_fn = self.reset_fn.as_ref().unwrap();
        reset_fn
            .call(&mut self.store, (ptr, len))
            .map_err(map_wasm_err)
    }

    fn step(&mut self, obs: &BotObservation) -> Result<BotStepOutput, BotFault> {
        let bytes = serde_json::to_vec(obs).map_err(|e| BotFault {
            kind: "serialize".into(),
            message: e.to_string(),
        })?;
        self.store
            .set_fuel(self.fuel_per_tick)
            .map_err(map_wasm_err)?;
        let (ptr, len) = self.write_guest(&bytes)?;
        let packed = self
            .step_fn
            .call(&mut self.store, (ptr, len))
            .map_err(map_wasm_err)?;

        let out_ptr = ((packed as u64) >> 32) as usize;
        let out_len = ((packed as u64) & 0xFFFF_FFFF) as usize;
        if out_len > 256 * 1024 {
            return Err(BotFault {
                kind: "output_too_large".into(),
                message: format!("Output length {out_len} exceeds 256 KB cap"),
            });
        }

        let mut out_buf = vec![0_u8; out_len];
        self.memory
            .read(&self.store, out_ptr, &mut out_buf)
            .map_err(|e| BotFault {
                kind: "memory_bounds".into(),
                message: e.to_string(),
            })?;

        serde_json::from_slice::<BotStepOutput>(&out_buf).map_err(|e| BotFault {
            kind: "invalid_output".into(),
            message: e.to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rocket_bench_protocol::{BallSnapshot, Team};

    fn dummy_obs() -> BotObservation {
        BotObservation {
            tick: 1,
            time_remaining: 180.0,
            is_overtime: false,
            is_kickoff_pause: false,
            score_blue: 0,
            score_orange: 0,
            my_car_id: 1,
            my_team: Team::Blue,
            ball: BallSnapshot {
                pos: [0.0, 0.0, 93.0],
                vel: [0.0, 0.0, 0.0],
                ang_vel: [0.0, 0.0, 0.0],
            },
            cars: vec![],
            pads: vec![],
            beacons: vec![],
            volley: None,
        }
    }

    #[test]
    fn wasm_bot_runs_and_enforces_fuel_limit() {
        let resp = r#"{"controls":{"throttle":1.0,"steer":0.0,"pitch":0.0,"yaw":0.0,"roll":0.0,"jump":false,"boost":true,"handbrake":false},"intent":{"role":"attack","label":"wasm boost"}}"#;
        let resp_len = resp.len();
        let wat_ok = format!(
            r#"(module
                (memory (export "memory") 1)
                (data (i32.const 1024) "{escaped}")
                (func (export "alloc") (param i32) (result i32) (i32.const 4096))
                (func (export "step") (param i32 i32) (result i64)
                    (i64.or
                        (i64.shl (i64.const 1024) (i64.const 32))
                        (i64.const {resp_len})
                    )
                )
            )"#,
            escaped = resp.replace('"', "\\\"")
        );
        let mut ok_bot = WasmBot::from_bytes("test-wasm".into(), wat_ok.as_bytes()).unwrap();
        let out = ok_bot.step(&dummy_obs()).unwrap();
        assert_eq!(out.controls.throttle, 1.0);
        assert!(out.controls.boost);
        assert_eq!(out.intent.unwrap().label, "wasm boost");

        let wat_loop = r#"(module
            (memory (export "memory") 1)
            (func (export "alloc") (param i32) (result i32) (i32.const 4096))
            (func (export "step") (param i32 i32) (result i64)
                (loop $l (br $l))
                (i64.const 0)
            )
        )"#;
        let mut loop_bot = WasmBot::from_bytes("test-loop".into(), wat_loop.as_bytes()).unwrap();
        loop_bot.fuel_per_tick = 10_000;
        let err = loop_bot.step(&dummy_obs()).unwrap_err();
        assert_eq!(err.kind, "out_of_fuel", "Infinite loop WASM bot must trap OutOfFuel");
    }
}
