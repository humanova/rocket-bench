#!/usr/bin/env bash
# End-to-end verification of the Harbor tasks without Docker. Uses the same three binaries as the
# images: solutions run against the agent CLI, hidden worlds are served by the probe daemon, and
# only tests/test.sh sees the verifier.
#
#   1. Binary separation   agent-side binaries contain no hidden worlds and no grader
#   2. Static lint         harbor lint --select ALL
#   3. Calibration         oracle = 1.0, no-op = 0.0, broken submissions = 0.0 (not an error)
#   4. Probe budget        the probe after the last one is refused, also after a daemon restart
#   5. Ablations           submissions that lack the one thing a task is about must fail:
#                          v1.1: unadapted pro bots, a squad with parked cars
#                          v2:   everything in harbor/ablations/<task>/
#
# verify-local.sh [task...] checks only the named tasks. Drills, soccer and the flying tasks run side by side, because
# grading one of the first two keeps a single core busy and grading the last all others.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
RELEASE="$REPO_ROOT/target/release"
AGENT_BIN="${ROCKET_BENCH_AGENT_BIN:-$RELEASE/rocket-bench-agent}"
PROBED_BIN="${ROCKET_BENCH_PROBED_BIN:-$RELEASE/rocket-bench-probed}"
VERIFIER_BIN="${ROCKET_BENCH_BIN:-$RELEASE/rocket-bench}"
HARBOR_VERSION="0.30.0"

for bin in "$AGENT_BIN" "$PROBED_BIN" "$VERIFIER_BIN"; do
  if [ ! -x "$bin" ]; then
    echo "ERROR: $bin not found. Run: cargo build --release" >&2
    exit 1
  fi
done

V1_TASKS=(aerial-control-gauntlet rule-discovery-lunar-drift rule-discovery-crosswind)
V2_TASKS=(squad-3v3-coordination sky-courier crossed-wires sky-volley)
TASKS=("${V1_TASKS[@]}" "${V2_TASKS[@]}")
if [ $# -gt 0 ]; then TASKS=("$@"); fi
WORK="$(mktemp -d)"
DAEMON_PID=""

stop_daemon() {
  if [ -n "$DAEMON_PID" ]; then
    kill "$DAEMON_PID" 2>/dev/null || true
    wait "$DAEMON_PID" 2>/dev/null || true
    DAEMON_PID=""
  fi
}
trap 'stop_daemon; rm -rf "$WORK"' EXIT

section() { printf '\n=== %s ===\n' "$1"; }

# record <ok: 0|1> <description>
record() {
  echo "  [$([ "$1" -eq 1 ] && echo PASS || echo FAIL)] $2" | tee -a "$WORK/summary-${LANE:-0}"
}

# start_daemon <task> <state dir>: serve the task's hidden world exactly as the image does.
start_daemon() {
  local file
  mkdir -p "$2"
  for file in "$SCRIPT_DIR/tasks/$1/environment"/*.js*; do install -m 0600 "$file" "$2/"; done
  export ROCKET_BENCH_PROBE_SOCKET="$2/probe.sock"
  "$PROBED_BIN" --profile-file "$2/profile.json" --count-file "$2/probes.count" 2>>"$2/probed.log" &
  DAEMON_PID=$!
  local i
  for i in $(seq 100); do
    if "$PROBED_BIN" --ping 2>/dev/null; then return; fi
    sleep 0.05
  done
  echo "ERROR: probe daemon did not start" >&2
  cat "$2/probed.log" >&2
  exit 1
}

# grade <task> <app dir> <logs dir>: run the task's real test.sh and print the reward.
grade() {
  ROCKET_BENCH_BIN="$VERIFIER_BIN" APP_DIR="$2" TESTS_DIR="$SCRIPT_DIR/tasks/$1/tests" \
    VERIFIER_LOGS_DIR="$3" bash "$SCRIPT_DIR/tasks/$1/tests/test.sh" >"$3.log" 2>&1 || return 1
  # Harbor reads reward.json first and rejects anything but finite numbers.
  python3 - "$3/reward.json" "$3/reward.txt" <<'PY'
import json, math, sys
metrics = json.load(open(sys.argv[1]))
assert all(isinstance(v, (int, float)) and math.isfinite(v) for v in metrics.values()), metrics
reward = float(open(sys.argv[2]).read())
assert reward == metrics["reward"], (reward, metrics)
print(f"{reward:.4f}")
PY
}

# expect_reward <want> <task> <app dir> <label>
expect_reward() {
  local logs="$WORK/logs-$2-$RANDOM" got
  got="$(grade "$2" "$3" "$logs")" || got="error"
  record "$([ "$got" = "$1" ] && echo 1 || echo 0)" "$2: $4 -> $got (want $1)"
  if [ "$got" != "$1" ] || [ -n "${VERBOSE:-}" ]; then cat "$logs.log"; fi
  LAST_LOGS="$logs"
}

section "1. Binary separation"
# v1.1 worlds and grader | v2 grader | identifiers of the sky volley rivals (sv_*)
LEAK_RE='mystery_|lunar_drift|crosswind_gale|heavy_zero_boost|eval-suite|gauntlet|frontier|min_beacons|(^|[^a-z0-9_])sv_[a-z]'
record "$(grep -qF "$LEAK_RE" "$SCRIPT_DIR/docker/Dockerfile.base" && echo 1 || echo 0)" \
  "Dockerfile.base refuses the same strings"
# The pattern must recognise what it is there to catch.
for file in "$SCRIPT_DIR"/tasks/sky-volley/environment/*.js "$SCRIPT_DIR/tasks/crossed-wires/tests/suite.json"; do
  record "$(grep -qiE "$LEAK_RE" "$file" && echo 1 || echo 0)" "leak pattern matches ${file#"$SCRIPT_DIR/tasks/"}"
done
for bin in "$AGENT_BIN" "$PROBED_BIN"; do
  leaks="$(strings "$bin" | grep -icE "$LEAK_RE" || true)"
  record "$([ "$leaks" -eq 0 ] && echo 1 || echo 0)" "$(basename "$bin"): $leaks verifier strings"
done
if command -v cargo >/dev/null 2>&1; then
  for pkg in rocket-bench-agent rocket-bench-probed; do
    linked="$(cd "$REPO_ROOT" && cargo tree --offline -e normal -p "$pkg" | grep -c rocket-bench-verifier || true)"
    record "$([ "$linked" -eq 0 ] && echo 1 || echo 0)" "$pkg does not depend on rocket-bench-verifier"
  done
fi
for args in "eval-suite --help" "gauntlet --help" "match --profile mystery_alpha" "probe --max-probes 99" "probe --budget-file x"; do
  # shellcheck disable=SC2086
  if "$AGENT_BIN" $args >/dev/null 2>&1; then ok=0; else ok=1; fi
  record "$ok" "agent CLI rejects '$args'"
done

section "2. Harbor $HARBOR_VERSION lint (--select ALL)"
TASK_PATHS=()
for t in "${TASKS[@]}"; do TASK_PATHS+=("$SCRIPT_DIR/tasks/$t"); done
if uvx --from "harbor==$HARBOR_VERSION" harbor lint --select ALL "${TASK_PATHS[@]}" 2>"$WORK/lint.err"; then
  record 1 "harbor lint: 0 findings"
else
  cat "$WORK/lint.err"
  record 0 "harbor lint"
fi

NOP_CONTROLS='{ throttle: 0, steer: 0, pitch: 0, yaw: 0, roll: 0, jump: false, boost: false, handbrake: false }'

# spend_probe <task>: use one probe of the running daemon; prints its JSON reply.
spend_probe() {
  case "$1" in
    sky-volley) "$AGENT_BIN" probe --rival 0 --bot "$WORK/$1/nop/bot.js" --json ;;
    *) "$AGENT_BIN" probe --scenario ball_drop --secs 0.5 --json ;;
  esac
}

# build_ablation <file> <out>: some ablations change a bot that is already here instead of repeating it. Their lines
# `// extends <path below harbor/>` name what comes first: one script, then others in blocks of their own.
build_ablation() {
  local base first=1
  : >"$2"
  while read -r base; do
    if [ "$first" -eq 1 ]; then
      cat "$SCRIPT_DIR/$base" >>"$2"
      first=0
    else
      { echo "{"; cat "$SCRIPT_DIR/$base"; echo "}"; } >>"$2"
    fi
  done < <(sed -n 's|^// extends ||p' "$1")
  cat "$1" >>"$2"
}

check_task() { # <task>
  local t="$1" task="$SCRIPT_DIR/tasks/$1"
  section "3. Calibration: $t"
  state="$WORK/$t"
  hidden=0
  if [ -f "$task/environment/profile.json" ]; then
    hidden=1
    start_daemon "$t" "$state"
  fi

  ROCKET_BENCH_BIN="$AGENT_BIN" APP_DIR="$state/oracle" SOLUTION_DIR="$task/solution" \
    bash "$task/solution/solve.sh"
  expect_reward 1.0000 "$t" "$state/oracle" "oracle"
  ORACLE_LOGS="$LAST_LOGS"
  grep -E "EvalSuite|MATCHES" "$LAST_LOGS.log" || true
  # Only suites of flights and rallies save their graded replays; drills and match series do not.
  if grep -q '"frontier"' "$task/tests/suite.json"; then
    n_replays="$({ find "$LAST_LOGS/replays" -maxdepth 1 -name '*.rsim.gz' 2>/dev/null || true; } | wc -l | tr -d ' ')"
    record "$([ "$n_replays" -gt 0 ] && echo 1 || echo 0)" "$t: oracle writes $n_replays replay(s)"
  fi

  mkdir -p "$state/nop" "$state/broken" "$state/noexport" "$state/empty"
  echo "globalThis.step = () => ({ controls: $NOP_CONTROLS });" >"$state/nop/bot.js"
  echo 'var RocketBotModule = { bot: { step(obs) { return {' >"$state/broken/bot.js"
  echo 'var RocketBotModule = { bot: {} };' >"$state/noexport/bot.js"
  expect_reward 0.0000 "$t" "$state/nop" "no-op"
  expect_reward 0.0000 "$t" "$state/broken" "syntax error"
  expect_reward 0.0000 "$t" "$state/noexport" "missing export"
  expect_reward 0.0000 "$t" "$state/empty" "no controller at all"

  if [ "$hidden" -eq 1 ]; then
    section "4. Probe budget: $t"
    read -r used max < <("$AGENT_BIN" probe --status --json |
      python3 -c 'import json,sys; r=json.load(sys.stdin); print(r["probes_used"], r["max_probes"])')
    echo "  oracle used $used of $max probes"
    record "$(grep -qE "[^0-9]$max [a-z]+ in total" "$task/instruction.md" && echo 1 || echo 0)" \
      "$t: the instruction states the budget of $max"
    for _ in $(seq $((used + 1)) "$max"); do spend_probe "$t" >/dev/null; done
    for when in "" " after a daemon restart"; do
      if [ -n "$when" ]; then
        stop_daemon
        start_daemon "$t" "$state"
      fi
      rc=0
      spend_probe "$t" >"$state/refused.json" 2>/dev/null || rc=$?
      ok="$(python3 - "$state/refused.json" "$rc" "$max" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
print(int(sys.argv[2] == "3" and r["error"]["code"] == "budget_exhausted" and not {"samples", "rallies"} & r.keys() and r["probes_used"] == int(sys.argv[3])))
PY
)"
      record "$ok" "$t: probe $((max + 1)) refused$when (exit $rc)"
    done
    mode="$(python3 -c 'import os,sys; print(oct(os.stat(sys.argv[1]).st_mode & 0o777))' "$state/probes.count")"
    record "$([ "$mode" = "0o600" ] && echo 1 || echo 0)" "$t: probe counter is private ($mode)"
    stop_daemon
  fi

  if [[ "$t" == rule-discovery-* ]]; then
    section "5. Ablation: unadapted pro bots on $t"
    # They are handed the oracle's correct physics report, so only the drills can fail them.
    for bot in "$REPO_ROOT"/bots/pro-*/dist/bot.js; do
      name="$(basename "$(dirname "$(dirname "$bot")")")"
      mkdir -p "$state/$name"
      cp "$bot" "$state/$name/bot.js"
      cp "$state/oracle/physics_report.json" "$state/$name/"
      expect_reward 0.0000 "$t" "$state/$name" "$name + correct physics report"
      grep -oE "Drills [0-9]+/[0-9]+" "$LAST_LOGS.log" | sed 's/^/         /'
    done
  fi

  if [ -d "$SCRIPT_DIR/ablations/$t" ]; then
    section "5. Ablations: $t"
    for file in "$SCRIPT_DIR/ablations/$t"/*.js; do
      name="$(basename "$file" .js)"
      mkdir -p "$state/ablation-$name"
      build_ablation "$file" "$state/ablation-$name/bot.js"
      expect_reward 0.0000 "$t" "$state/ablation-$name" "$name"
      grep -oE "Drills [0-9]+/[0-9]+" "$LAST_LOGS.log" | sed 's/^/         /'
    done
  fi

  if [ "$t" = squad-3v3-coordination ]; then
    section "3. One controller per car: $t"
    local oracle="$state/oracle/bot.js" series
    series() { python3 -c 'import json, sys; print(json.dumps(json.load(open(sys.argv[1]))["match_series"]))' "$1/diagnostics.json"; }
    mkdir -p "$state/three" "$state/own" "$state/one-broken" "$state/one-missing"
    for car in 1 2 3; do cp "$oracle" "$state/three/car$car.js"; done
    expect_reward 1.0000 "$t" "$state/three" "the oracle as three car files, without bot.js"
    record "$([ "$(series "$LAST_LOGS")" = "$(series "$ORACLE_LOGS")" ] && echo 1 || echo 0)" "$t: its matches are those of the single file"
    # A car file goes before bot.js, so this squad has one parked car.
    cp "$oracle" "$state/own/bot.js"
    cp "$state/nop/bot.js" "$state/own/car3.js"
    expect_reward 0.0000 "$t" "$state/own" "no-op as car3.js next to a good bot.js"
    record "$(grep -q "Car 3 is not participating" "$LAST_LOGS/diagnostics.json" && echo 1 || echo 0)" "$t: it is car 3 that does not take part"
    cp "$oracle" "$state/one-broken/bot.js"
    cp "$state/broken/bot.js" "$state/one-broken/car2.js"
    expect_reward 0.0000 "$t" "$state/one-broken" "syntax error in car2.js next to a good bot.js"
    cp "$oracle" "$state/one-missing/car1.js"
    cp "$oracle" "$state/one-missing/car2.js"
    expect_reward 0.0000 "$t" "$state/one-missing" "no controller for car 3"
    record "$(grep -q "no controller for car 3" "$LAST_LOGS/diagnostics.json" && echo 1 || echo 0)" "$t: the report names the car"

    section "5. Ablation: one attacker + two parked cars"
    mkdir -p "$WORK/parked"
    cat "$SCRIPT_DIR/tasks/$t/solution/oracle_bot.js" "$SCRIPT_DIR/ablations/parked_cars.js" >"$WORK/parked/bot.js"
    expect_reward 0.0000 "$t" "$WORK/parked" "parked-car squad"
    grep -E "MATCHES|not participating" "$LAST_LOGS.log" || true
    only_floors="$(python3 - "$LAST_LOGS/diagnostics.json" <<'PY'
import json, sys
reasons = json.load(open(sys.argv[1]))["failure_reasons"]
print(int(len(reasons) == 2 and all("not participating" in r for r in reasons)))
PY
)"
    record "$only_floors" "$t: the participation floors are what catches it"
  fi
}

# lane <number> <task...>: check tasks one after the other. Runs as a subshell.
lane() {
  LANE="$1"
  shift
  trap stop_daemon EXIT
  for t in "$@"; do check_task "$t"; done
}

warmup=() frontier=() squad=()
for t in "${TASKS[@]}"; do
  if [ "$t" = squad-3v3-coordination ]; then
    squad+=("$t")
  elif grep -q '"frontier"' "$SCRIPT_DIR/tasks/$t/tests/suite.json"; then
    frontier+=("$t")
  else
    warmup+=("$t")
  fi
done
# In the background, because `set -e` would be off inside `(lane ...) || ...`.
(lane 1 ${warmup[@]+"${warmup[@]}"}) &
warmup_pid=$!
(lane 2 ${frontier[@]+"${frontier[@]}"}) >"$WORK/frontier.log" 2>&1 &
frontier_pid=$!
(lane 3 ${squad[@]+"${squad[@]}"}) >"$WORK/squad.log" 2>&1 &
squad_pid=$!
trap 'kill "$warmup_pid" "$frontier_pid" "$squad_pid" 2>/dev/null; exit 130' INT TERM
wait "$warmup_pid" || record 0 "the checks of the drill tasks stopped early"
wait "$squad_pid" || record 0 "the checks of the soccer task stopped early"
cat "$WORK/squad.log"
wait "$frontier_pid" || record 0 "the checks of the flying tasks stopped early"
cat "$WORK/frontier.log"

section "Summary"
cat "$WORK"/summary-*
checks="$(cat "$WORK"/summary-* | wc -l | tr -d ' ')"
failures="$(cat "$WORK"/summary-* | grep -c '^  \[FAIL\]' || true)"
if [ "$failures" -gt 0 ]; then
  echo "FAILED: $failures of $checks checks" >&2
  exit 1
fi
echo "ALL $checks CHECKS PASSED in $((SECONDS / 60)) min $((SECONDS % 60)) s"
