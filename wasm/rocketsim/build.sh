#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
OUT_DIR="$REPO_ROOT/web/public/wasm"
BUILD_DIR="$SCRIPT_DIR/build_obj_lto"

# Locate RocketSim C++ source (either vendored or from Cargo cache)
RS_DIR="${ROCKETSIM_CPP_DIR:-}"
if [ -z "$RS_DIR" ]; then
  RS_DIR="$(find "$HOME/.cargo/registry/src" -maxdepth 3 -type d -path "*rocketsim_rs-*/RocketSim" | head -n 1)"
fi
if [ -z "$RS_DIR" ] || [ ! -d "$RS_DIR/src" ]; then
  echo "ERROR: Could not locate RocketSim C++ source. Set ROCKETSIM_CPP_DIR." >&2
  exit 1
fi

# Use em++ from PATH, or activate an emsdk checkout (EMSDK_DIR, default ~/emsdk)
if ! command -v em++ >/dev/null 2>&1; then
  EMSDK_DIR="${EMSDK_DIR:-$HOME/emsdk}"
  if [ -f "$EMSDK_DIR/emsdk_env.sh" ]; then
    # shellcheck disable=SC1091
    source "$EMSDK_DIR/emsdk_env.sh" >/dev/null 2>&1
  fi
fi
if ! command -v em++ >/dev/null 2>&1; then
  echo "ERROR: em++ not found. Install Emscripten or set EMSDK_DIR to an emsdk checkout." >&2
  exit 1
fi

mkdir -p "$OUT_DIR" "$BUILD_DIR"

echo "Building optimized rocketsim.wasm (O3 + LTO + SIMD128) from: $RS_DIR"
CPP_FILES=()
while IFS= read -r f; do CPP_FILES+=("$f"); done < <(find "$RS_DIR/libsrc/bullet3-3.24" "$RS_DIR/src" -name "*.cpp" | sort)
CPP_FILES+=("$SCRIPT_DIR/bridge.cpp")

echo "Compiling ${#CPP_FILES[@]} C++ units in parallel..."
OBJ_FILES=()
PIDS=()
MAX_JOBS="$(sysctl -n hw.ncpu 2>/dev/null || nproc || echo 4)"

COMPILE_FLAGS=(
  -std=c++20
  -O3
  -flto
  -msimd128
  -DRS_DONT_LOG=1
  -DRS_MAX_SPEED=1
  -I"$RS_DIR/src"
  -w
)

for src in "${CPP_FILES[@]}"; do
  rel="${src#$RS_DIR/}"
  rel="${rel#$SCRIPT_DIR/}"
  obj="$BUILD_DIR/$(echo "$rel" | tr '/.' '__').o"
  OBJ_FILES+=("$obj")
  if [ ! -f "$obj" ] || [ "$src" -nt "$obj" ]; then
    em++ "${COMPILE_FLAGS[@]}" -c "$src" -o "$obj" &
    PIDS+=($!)
    if [ "${#PIDS[@]}" -ge "$MAX_JOBS" ]; then
      wait "${PIDS[0]}"
      PIDS=("${PIDS[@]:1}")
    fi
  fi
done

for pid in "${PIDS[@]+"${PIDS[@]}"}"; do
  wait "$pid"
done

echo "Linking rocketsim.wasm + rocketsim.js (LTO + worker-only + emmalloc)..."
em++ -O3 -flto -msimd128 "${OBJ_FILES[@]}" \
  -sSTRICT \
  -sEXPORT_ES6 \
  -sENVIRONMENT=worker \
  -sALLOW_MEMORY_GROWTH \
  -sINITIAL_MEMORY=16777216 \
  -sSTACK_SIZE=1048576 \
  -sFILESYSTEM=0 \
  -sMALLOC=emmalloc \
  -sASSERTIONS=0 \
  -sEXPORTED_FUNCTIONS=_malloc,_free,_rs_init_from_cmf,_rs_arena_create,_rs_arena_set_physics_profile,_rs_arena_destroy,_rs_arena_add_car,_rs_arena_reset_kickoff,_rs_arena_set_ball_state,_rs_arena_set_car_state,_rs_arena_set_car_controls,_rs_arena_step,_rs_arena_bend_boost,_rs_arena_is_ball_scored,_rs_arena_get_static_pads,_rs_arena_read_state \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32 \
  -o "$OUT_DIR/rocketsim.js"

# Minify generated JS glue with esbuild if available (keeps ESM export intact, zero Java/Closure dep)
ESBUILD_BIN="$REPO_ROOT/web/node_modules/.bin/esbuild"
if [ -x "$ESBUILD_BIN" ]; then
  "$ESBUILD_BIN" "$OUT_DIR/rocketsim.js" --minify --format=esm --target=es2020 --allow-overwrite --outfile="$OUT_DIR/rocketsim.js"
fi

ls -lh "$OUT_DIR/rocketsim.js" "$OUT_DIR/rocketsim.wasm"
echo "Done! Optimized rocketsim.wasm ready at $OUT_DIR"
