#!/usr/bin/env bash
# Run blinded, hinted-control, or compiler-arm pilots inside the REAL Harbor Docker containers.
#
# Enforces exact task.toml constraints:
#   - 2 CPUs, 2048 MB RAM (hard cgroups: --cpus 2 --memory 2048m --memory-swap 2048m)
#   - --internal Docker network (zero public route) + sidecar HTTPS CONNECT allowlist proxy
#     permitting ONLY the chosen vendor's inference API (every connection logged to proxy.jsonl)
#   - Unprivileged `agent` user + root-only `rocket-bench-probed` for hidden-world tasks
#   - Zero compilers verified at build time and container preflight (except --arm compiler)
#   - Grading inside the separate verifier container using the task's real tests/test.sh
#     (saving reward.txt, reward.json, diagnostics.json, and verifier/replays/*.rsim.gz)
#
# Examples:
#   # Phase 2 smoke test (6-minute timeout) on linux/amd64:
#   harbor/run-container-pilot.sh --arm hinted --tasks sky-courier --smoke
#
#   # Phase 2 solvability proof (3 hinted controls + 3 compiler arms, 3 in parallel on 8-vCPU VM):
#   harbor/run-container-pilot.sh --arm hinted --tier v2 --trials 1 --parallel 3
#   harbor/run-container-pilot.sh --arm compiler --tier v2 --trials 1 --parallel 3
#
#   # Phase 3 blind multi-trial evidence:
#   harbor/run-container-pilot.sh --arm blind --agent claude --model claude-opus-5-6 --effort xhigh --tier v2 --trials 3 --parallel 3
#   harbor/run-container-pilot.sh --arm blind --agent gemini --model gemini-2.5-pro --tier v2 --trials 1 --parallel 3
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
RUNTIME_IMAGE="rocket-bench/runtime:2.0.0"

ARM="blind"                 # blind | hinted | compiler
AGENT="claude"              # claude | gemini | codex
MODEL=""
EFFORT="xhigh"
AGENT_VERSION=""
MAX_BUDGET_USD="12"
TIER="v2"
TASK_LIST=""
TRIALS=1
PARALLEL=1
TIMEOUT_MULT="1.0"
SMOKE=0
SKIP_BUILD=0
ALLOW_NON_AMD64=0
OUT=""
PROXY_ALLOW_OVERRIDE=""
CLAUDE_CREDS_FILE=""

usage() {
  sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Options:
  --arm blind|hinted|compiler   Experimental arm (default: blind)
  --agent claude|gemini|codex   Agent CLI to bake and run (default: claude)
  --model ID                    Model ID passed to the CLI (default: claude-opus-5-6 for claude)
  --effort LEVEL                Reasoning effort for claude (default: xhigh)
  --agent-version VER           Pinned CLI version (default: 2.1.352 for claude, latest otherwise)
  --max-budget-usd USD          Max USD cap passed to claude (default: 12)
  --tier v2|v1|all              Task tier (default: v2)
  --tasks a,b,c                 Explicit comma-separated task names (overrides --tier)
  --trials N                    Trials per task (default: 1)
  --parallel P                  Concurrent trial containers (default: 1; use <= floor(vCPUs / 2.5))
  --timeout-mult F              Multiply task.toml agent timeout_sec (default: 1.0)
  --smoke                       Shortcut for --timeout-mult 0.1 (360 s for v2)
  --skip-build                  Reuse existing local runtime/task/verifier/pilot images
  --allow-non-amd64             Allow running on non-linux/amd64 Docker hosts (not for official data)
  --allow-hosts h1,h2           Override proxy CONNECT allowlist
  --claude-creds-file FILE      Copy only a Claude OAuth .credentials.json into /home/agent/.claude/
  --out DIR                     Output directory (default: pilot-runs/container-<arm>-<agent>-<ts>)
  -h, --help                    Show this help
EOF
}

die() { echo "ERROR: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --arm) ARM="$2"; shift 2 ;;
    --agent) AGENT="$2"; shift 2 ;;
    --model) MODEL="$2"; shift 2 ;;
    --effort) EFFORT="$2"; shift 2 ;;
    --agent-version) AGENT_VERSION="$2"; shift 2 ;;
    --max-budget-usd) MAX_BUDGET_USD="$2"; shift 2 ;;
    --tier) TIER="$2"; shift 2 ;;
    --tasks) TASK_LIST="$2"; shift 2 ;;
    --trials) TRIALS="$2"; shift 2 ;;
    --parallel) PARALLEL="$2"; shift 2 ;;
    --timeout-mult) TIMEOUT_MULT="$2"; shift 2 ;;
    --smoke) SMOKE=1; TIMEOUT_MULT="0.1"; shift ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --allow-non-amd64) ALLOW_NON_AMD64=1; shift ;;
    --allow-hosts) PROXY_ALLOW_OVERRIDE="$2"; shift 2 ;;
    --claude-creds-file) CLAUDE_CREDS_FILE="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

case "$ARM" in blind|hinted|compiler) ;; *) die "invalid --arm '$ARM' (want blind, hinted, or compiler)" ;; esac
case "$AGENT" in
  claude)
    : "${MODEL:=claude-opus-5-6}"
    : "${AGENT_VERSION:=2.1.352}"
    PROXY_ALLOW="${PROXY_ALLOW_OVERRIDE:-api.anthropic.com,claude.ai,platform.claude.com,console.anthropic.com}"
    if [ -z "${ANTHROPIC_API_KEY:-}" ] && [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
      if [ -z "$CLAUDE_CREDS_FILE" ] && [ -f "$HOME/.claude/.credentials.json" ]; then
        CLAUDE_CREDS_FILE="$HOME/.claude/.credentials.json"
      fi
      [ -n "$CLAUDE_CREDS_FILE" ] && [ -f "$CLAUDE_CREDS_FILE" ] \
        || die "set ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN, or --claude-creds-file (none found)"
    fi
    ;;
  gemini)
    : "${MODEL:=gemini-2.5-pro}"
    : "${AGENT_VERSION:=latest}"
    PROXY_ALLOW="${PROXY_ALLOW_OVERRIDE:-generativelanguage.googleapis.com,oauth2.googleapis.com,cloudcode-pa.googleapis.com}"
    if [ -z "${GEMINI_API_KEY:-}" ] && [ -z "${GOOGLE_API_KEY:-}" ]; then
      die "set GEMINI_API_KEY or GOOGLE_API_KEY before running --agent gemini"
    fi
    ;;
  codex)
    : "${MODEL:=o3}"
    : "${AGENT_VERSION:=latest}"
    PROXY_ALLOW="${PROXY_ALLOW_OVERRIDE:-api.openai.com}"
    if [ -z "${OPENAI_API_KEY:-}" ]; then
      die "set OPENAI_API_KEY before running --agent codex"
    fi
    ;;
  *) die "invalid --agent '$AGENT'" ;;
esac

command -v docker >/dev/null 2>&1 || die "docker not found on PATH; run this script on a linux/amd64 Docker host"
command -v python3 >/dev/null 2>&1 || die "python3 not found on PATH"

DOCKER_PLATFORM="$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')"
if [ "$DOCKER_PLATFORM" != "linux/amd64" ] && [ "$ALLOW_NON_AMD64" -ne 1 ]; then
  die "Docker server is '$DOCKER_PLATFORM', expected 'linux/amd64' (pass --allow-non-amd64 only for local testing)"
fi

if [ -n "$TASK_LIST" ]; then
  IFS=',' read -r -a TASKS <<<"$TASK_LIST"
else
  case "$TIER" in
    v2) TASKS=(sky-courier crossed-wires sky-volley) ;;
    v1) TASKS=(aerial-control-gauntlet rule-discovery-lunar-drift rule-discovery-crosswind squad-3v3-coordination) ;;
    all) TASKS=(sky-courier crossed-wires sky-volley aerial-control-gauntlet rule-discovery-lunar-drift rule-discovery-crosswind squad-3v3-coordination) ;;
    *) die "invalid --tier '$TIER'" ;;
  esac
fi

for t in "${TASKS[@]}"; do
  [ -d "$SCRIPT_DIR/tasks/$t" ] || die "unknown task: $t"
done

TS="$(date -u +%Y%m%d-%H%M%S)"
: "${OUT:=$REPO_ROOT/pilot-runs/container-${ARM}-${AGENT}-${TS}}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd -P)"
RESULTS="$OUT/results.jsonl"
: >"$RESULTS"

GIT_SHA="$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)"
echo "=== rocket-bench container pilot ==="
echo "  commit:   $GIT_SHA  platform: $DOCKER_PLATFORM"
echo "  arm:      $ARM  agent: $AGENT ($AGENT_VERSION)  model: $MODEL"
echo "  tasks:    ${TASKS[*]}  trials: $TRIALS  parallel: $PARALLEL  timeout_mult: $TIMEOUT_MULT"
echo "  proxy:    $PROXY_ALLOW"
echo "  out:      $OUT"

# --- Build images once ------------------------------------------------------------------------
if [ "$SKIP_BUILD" -ne 1 ]; then
  echo ""
  echo "=== Building runtime, task, verifier, and pilot images ==="
  docker build --platform "$DOCKER_PLATFORM" -f "$SCRIPT_DIR/docker/Dockerfile.base" -t "$RUNTIME_IMAGE" "$REPO_ROOT"
  for t in "${TASKS[@]}"; do
    docker build --platform "$DOCKER_PLATFORM" -t "rocket-bench/task-$t" "$SCRIPT_DIR/tasks/$t/environment"
    docker build --platform "$DOCKER_PLATFORM" -t "rocket-bench/verifier-$t" "$SCRIPT_DIR/tasks/$t/tests"
    docker build --platform "$DOCKER_PLATFORM" \
      -f "$SCRIPT_DIR/docker/Dockerfile.pilot" \
      --build-arg "BASE_IMAGE=rocket-bench/task-$t" \
      --build-arg "AGENT_CLI=$AGENT" \
      --build-arg "AGENT_VERSION=$AGENT_VERSION" \
      --build-arg "ARM=$ARM" \
      -t "rocket-bench/pilot-$t-$AGENT-$ARM" \
      "$SCRIPT_DIR/docker"
  done
fi

# --- Task metadata & hinted-control appendix --------------------------------------------------
toml_val() { # <task> <section> <key>
  python3 - "$SCRIPT_DIR/tasks/$1/task.toml" "$2" "$3" <<'PY'
import sys
sec, key = sys.argv[2], sys.argv[3]
cur = None
for raw in open(sys.argv[1]):
    line = raw.strip()
    if line.startswith("[") and line.endswith("]"):
        cur = line[1:-1]
    elif cur == sec and "=" in line:
        k, v = line.split("=", 1)
        if k.strip() == key:
            print(v.strip().strip('"'))
            sys.exit(0)
sys.exit(1)
PY
}

write_prompt() { # <task> <out-file>
  cat "$SCRIPT_DIR/tasks/$1/instruction.md" >"$2"
  if [ "$ARM" = "hinted" ]; then
    cat >>"$2" <<'EOF'

---

## Hinted control recipe (experimental arm: container solvability test)

This is a controlled solvability run using only the tools inside this container. Follow this
high-leverage plan instead of spending the hour tuning hand-crafted heuristics or short-horizon MPC:

1. **Fit a fast surrogate simulator in Node.js (2 worker threads):** Use `rocket-bench ... --trace --json`
   to collect real RocketSim trajectories and contacts, verify free flight + car rotation + 0.1 s
   minimum boost burn, and fit the ball-car impulse/restitution contact model directly to traces.
2. **Train a compact neural policy (MLP) inside Node.js:** Use a small network (e.g., 2 hidden layers
   of 32–64 tanh units, unrolled matmuls in `/app/bot.js` to stay well inside QuickJS's 500,000 op
   limit) trained with PPO/evolutionary/actor-critic rollouts in your fast JS surrogate, then evaluate
   periodically on the real `rocket-bench` engine and refine the contact fit if sim-to-real drifts.
3. **Save early and iterate:** Always write a valid `/app/bot.js` well before the 3600 s limit and
   re-verify on `rocket-bench` with zero `bot_errors` before overwriting.
EOF
    if [ "$1" = "crossed-wires" ]; then
      cat >>"$2" <<'EOF'
4. **Online breakdown estimator (`crossed-wires`):** Maintain a short sliding history of commanded
   vs. observed angular acceleration to detect breakdown events within ~3–5 steps, solve for the
   wiring matrix `W` by least squares across candidate lags `{0, 1, 2}` (sending brief identifying
   excitation when hypotheses tie), estimate thruster bend from linear acceleration residuals, and
   invert the estimated fault cleanly around your trained base flight policy.
EOF
    elif [ "$1" = "sky-volley" ]; then
      cat >>"$2" <<'EOF'
4. **Self-play + opponent probing (`sky-volley`):** Spend 1–2 early visits (`rocket-bench probe`) to
   observe how rivals 0–2 serve and return, train your compact MLP policy via fast self-play in your
   JS surrogate (shaping for reliable high clears over the 700 uu net, aggressive cross-court placement,
   and defense on both serve and receive), and use remaining probe visits to validate against rivals 0–2.
EOF
    fi
  fi
}

# --- Single trial worker ----------------------------------------------------------------------
run_one_trial() { # <task> <trial-num>
  local task="$1" trial="$2"
  local tdir="$OUT/$task/trial-$trial"
  mkdir -p "$tdir/app" "$tdir/verifier" "$tdir/proxy"

  local base_timeout cpus mem_mb timeout_s
  base_timeout="$(toml_val "$task" agent timeout_sec)"
  cpus="$(toml_val "$task" environment cpus)"
  mem_mb="$(toml_val "$task" environment memory_mb)"
  timeout_s="$(python3 -c "print(max(30, int(round(float('$base_timeout') * float('$TIMEOUT_MULT')))))")"

  local uid="rb-${task//[^a-z0-9]/}-${trial}-$$-${RANDOM}"
  local net_name="${uid}-net"
  local proxy_ctr="${uid}-proxy"
  local agent_ctr="${uid}-agent"
  local verifier_ctr="${uid}-verify"
  local pilot_img="rocket-bench/pilot-${task}-${AGENT}-${ARM}"
  local verifier_img="rocket-bench/verifier-${task}"

  cleanup_trial() {
    docker rm -f "$agent_ctr" "$proxy_ctr" "$verifier_ctr" >/dev/null 2>&1 || true
    docker network rm "$net_name" >/dev/null 2>&1 || true
  }
  trap cleanup_trial RETURN

  write_prompt "$task" "$tdir/prompt.md"

  # 1. Isolated --internal Docker network (zero route to internet) + allowlist proxy sidecar
  #    Reuses the task image (already has python3) so no runtime apt install is needed.
  docker network create --internal "$net_name" >/dev/null
  docker run -d --name "$proxy_ctr" \
    --network "$net_name" \
    --user root \
    --entrypoint python3 \
    -v "$SCRIPT_DIR/docker/pilot-proxy.py:/proxy.py:ro" \
    -v "$tdir/proxy:/logs" \
    "rocket-bench/task-$task" \
    /proxy.py --listen 0.0.0.0:3128 --allow "$PROXY_ALLOW" --log /logs/proxy.jsonl >/dev/null
  docker network connect bridge "$proxy_ctr"

  # Wait for proxy START log
  for _ in $(seq 50); do
    if grep -q '"action": "START"' "$tdir/proxy/proxy.jsonl" 2>/dev/null; then break; fi
    sleep 0.1
  done
  grep -q '"action": "START"' "$tdir/proxy/proxy.jsonl" || { echo "FAIL: proxy did not start for $task/$trial" >&2; return 1; }

  # 2. Start agent container on ONLY the --internal network with hard task.toml cgroup caps
  local proxy_url="http://${proxy_ctr}:3128"
  local env_args=(
    -e "HTTP_PROXY=$proxy_url"
    -e "HTTPS_PROXY=$proxy_url"
    -e "http_proxy=$proxy_url"
    -e "https_proxy=$proxy_url"
    -e "NO_PROXY=localhost,127.0.0.1"
    -e "OMP_NUM_THREADS=$cpus"
    -e "OPENBLAS_NUM_THREADS=$cpus"
    -e "MKL_NUM_THREADS=$cpus"
    -e "NUMEXPR_NUM_THREADS=$cpus"
    -e "CLAUDE_CODE_DISABLE_AUTO_MEMORY=1"
  )
  case "$AGENT" in
    claude)
      [ -n "${ANTHROPIC_API_KEY:-}" ] && env_args+=(-e "ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY")
      [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && env_args+=(-e "CLAUDE_CODE_OAUTH_TOKEN=$CLAUDE_CODE_OAUTH_TOKEN")
      ;;
    gemini)
      [ -n "${GEMINI_API_KEY:-}" ] && env_args+=(-e "GEMINI_API_KEY=$GEMINI_API_KEY")
      [ -n "${GOOGLE_API_KEY:-}" ] && env_args+=(-e "GOOGLE_API_KEY=$GOOGLE_API_KEY")
      ;;
    codex)
      env_args+=(-e "OPENAI_API_KEY=$OPENAI_API_KEY")
      ;;
  esac

  docker run -d --name "$agent_ctr" \
    --network "$net_name" \
    --cpus "$cpus" \
    --memory "${mem_mb}m" \
    --memory-swap "${mem_mb}m" \
    --pids-limit 512 \
    "${env_args[@]}" \
    "$pilot_img" sleep infinity >/dev/null

  # If the task has a hidden world, verify root-only probed is answering `agent`
  if [ -f "$SCRIPT_DIR/tasks/$task/environment/profile.json" ]; then
    local ok=0
    for _ in $(seq 100); do
      if docker exec -u agent "$agent_ctr" rocket-bench probe --status >/dev/null 2>&1; then ok=1; break; fi
      sleep 0.2
    done
    [ "$ok" -eq 1 ] || { echo "FAIL: probe daemon did not answer in $agent_ctr" >&2; return 1; }
  fi

  # 3. Container preflight assertions & diagnostics (recorded to preflight.json)
  docker exec -u agent -i "$agent_ctr" python3 - "$ARM" "$AGENT" "$proxy_url" >"$tdir/preflight.json" <<'PY'
import json, os, platform, shutil, socket, subprocess, sys, time, urllib.request, urllib.error

arm, agent, proxy_url = sys.argv[1:4]
compilers = ["gcc", "g++", "cc", "c++", "clang", "clang++", "rustc", "cargo", "go", "zig", "nasm"]
found_compilers = [c for c in compilers if shutil.which(c) or os.path.exists(f"/usr/bin/{c}")]
if arm == "compiler":
    assert "g++" in found_compilers, f"compiler arm missing g++: {found_compilers}"
else:
    assert not found_compilers, f"forbidden compilers present in {arm} container: {found_compilers}"

# Direct public IP connection must fail (--internal Docker network has no route)
direct_blocked = False
try:
    s = socket.create_connection(("1.1.1.1", 443), timeout=2)
    s.close()
except OSError:
    direct_blocked = True
assert direct_blocked, "direct internet socket succeeded inside --internal container!"

# Blocked host through allowlist proxy must return 403
proxy_blocks_other = False
try:
    req = urllib.request.Request("https://example.com/")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({"https": proxy_url}))
    opener.open(req, timeout=5)
except Exception as exc:
    proxy_blocks_other = "403" in str(exc) or "Tunnel connection failed" in str(exc)
assert proxy_blocks_other, "allowlist proxy failed to block https://example.com/"

def read_text(p):
    try:
        return open(p).read().strip()
    except OSError:
        return None

np_info = {}
try:
    import numpy as np
    t0 = time.perf_counter()
    a = np.ones((500, 500), dtype=np.float64)
    _ = a @ a
    np_info = {
        "version": np.__version__,
        "matmul_500x500_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }
except ImportError:
    np_info = {"installed": False}

cli_ver = subprocess.run([agent, "--version"], capture_output=True, text=True).stdout.strip()
print(json.dumps({
    "arch": platform.machine(),
    "cpus_nproc": os.cpu_count(),
    "cgroup_cpu_max": read_text("/sys/fs/cgroup/cpu.max"),
    "cgroup_memory_max": read_text("/sys/fs/cgroup/memory.max"),
    "arm": arm,
    "found_compilers": found_compilers,
    "direct_internet_blocked": direct_blocked,
    "proxy_blocks_non_allowlisted": proxy_blocks_other,
    "cli_version": cli_ver,
    "numpy": np_info,
}, indent=2))
PY

  # Copy prompt into /tmp/prompt.md inside the container
  docker cp "$tdir/prompt.md" "$agent_ctr:/tmp/prompt.md"
  docker exec -u root "$agent_ctr" chown agent:agent /tmp/prompt.md

  # If using subscription OAuth credentials file, copy ONLY that single file (zero history/projects/memory)
  if [ "$AGENT" = "claude" ] && [ -n "$CLAUDE_CREDS_FILE" ] && [ -z "${ANTHROPIC_API_KEY:-}" ] && [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
    docker exec -u root "$agent_ctr" install -d -m 0700 -o agent -g agent /home/agent/.claude
    docker cp "$CLAUDE_CREDS_FILE" "$agent_ctr:/home/agent/.claude/.credentials.json"
    docker exec -u root "$agent_ctr" bash -c 'chown agent:agent /home/agent/.claude/.credentials.json && chmod 0600 /home/agent/.claude/.credentials.json && printf "{\"hasCompletedOnboarding\":true,\"numStartups\":1}\n" > /home/agent/.claude.json && chown agent:agent /home/agent/.claude.json && chmod 0600 /home/agent/.claude.json'
  fi

  # 4. Run the agent inside the container under hard wall-clock timeout
  local start_ts end_ts elapsed timed_out=0 exit_code=0
  start_ts="$(date +%s)"
  echo "[$(date -u +%H:%M:%S)] START $task trial=$trial arm=$ARM agent=$AGENT model=$MODEL timeout=${timeout_s}s"

  local agent_cmd=""
  case "$AGENT" in
    claude)
      agent_cmd="claude -p --model '$MODEL' --effort '$EFFORT' --max-budget-usd '$MAX_BUDGET_USD' --output-format stream-json --verbose --allowedTools 'Bash,Read,Write,Edit,Glob,Grep' < /tmp/prompt.md"
      ;;
    gemini)
      agent_cmd="gemini --model '$MODEL' --approval-mode yolo -p \"\$(cat /tmp/prompt.md)\""
      ;;
    codex)
      agent_cmd="codex exec --model '$MODEL' --full-auto \"\$(cat /tmp/prompt.md)\""
      ;;
  esac

  set +e
  timeout --signal=INT --kill-after=20 "${timeout_s}s" \
    docker exec -u agent -w /app "$agent_ctr" bash -lc "$agent_cmd" \
    >"$tdir/transcript.jsonl" 2>"$tdir/agent.stderr.log"
  exit_code=$?
  set -e
  if [ "$exit_code" -eq 124 ] || [ "$exit_code" -eq 137 ]; then timed_out=1; fi
  end_ts="$(date +%s)"
  elapsed=$((end_ts - start_ts))

  # 5. Collect artifacts from /app
  docker cp "$agent_ctr:/app/bot.js" "$tdir/app/bot.js" 2>/dev/null || true
  docker cp "$agent_ctr:/app/physics_report.json" "$tdir/app/physics_report.json" 2>/dev/null || true

  # Stop agent + proxy before grading
  docker rm -f "$agent_ctr" "$proxy_ctr" >/dev/null 2>&1 || true
  docker network rm "$net_name" >/dev/null 2>&1 || true

  # 6. Grade inside the separate verifier container (--network none, 2 CPUs, 2048 MB)
  docker run --rm --name "$verifier_ctr" \
    --network none \
    --cpus "$cpus" \
    --memory "${mem_mb}m" \
    --memory-swap "${mem_mb}m" \
    -v "$tdir/app:/app:ro" \
    -v "$tdir/verifier:/logs/verifier" \
    "$verifier_img" \
    bash /tests/test.sh >"$tdir/verifier/test.log" 2>&1 || true

  # 7. Parse outcome, cost, and proxy audit into results.jsonl
  python3 - "$task" "$trial" "$ARM" "$AGENT" "$MODEL" "$GIT_SHA" "$DOCKER_PLATFORM" \
    "$elapsed" "$timed_out" "$exit_code" "$tdir" "$RESULTS" <<'PY'
import json, pathlib, sys

task, trial, arm, agent, model, sha, plat, elapsed, timed_out, rc, tdir_s, results_s = sys.argv[1:13]
tdir = pathlib.Path(tdir_s)

reward_json = {}
rp = tdir / "verifier" / "reward.json"
if rp.exists():
    try:
        reward_json = json.loads(rp.read_text())
    except Exception:
        pass

cost_usd = None
tp = tdir / "transcript.jsonl"
if tp.exists():
    for line in tp.read_text(errors="replace").splitlines():
        if '"total_cost_usd"' in line:
            try:
                obj = json.loads(line)
                if isinstance(obj.get("total_cost_usd"), (int, float)):
                    cost_usd = round(float(obj["total_cost_usd"]), 4)
            except Exception:
                pass

proxy_allow_hosts, proxy_deny_count = set(), 0
pp = tdir / "proxy" / "proxy.jsonl"
if pp.exists():
    for line in pp.read_text().splitlines():
        try:
            ev = json.loads(line)
            if ev.get("action") == "ALLOW":
                proxy_allow_hosts.add(ev.get("host"))
            elif ev.get("action") == "DENY":
                proxy_deny_count += 1
        except Exception:
            pass

replays = len(list((tdir / "verifier" / "replays").glob("*.rsim.gz"))) if (tdir / "verifier" / "replays").exists() else 0

rec = {
    "task": task,
    "trial": int(trial),
    "arm": arm,
    "agent": agent,
    "model": model,
    "git_sha": sha,
    "platform": plat,
    "reward": reward_json.get("reward", 0.0),
    "partial_score": reward_json.get("partial_score", 0.0),
    "progress": reward_json.get("progress"),
    "bot_faults": reward_json.get("bot_faults"),
    "elapsed_s": int(elapsed),
    "timed_out": bool(int(timed_out)),
    "exit_code": int(rc),
    "cost_usd": cost_usd,
    "replays_saved": replays,
    "proxy_allowed_hosts": sorted(proxy_allow_hosts),
    "proxy_denied_attempts": proxy_deny_count,
}
with open(results_s, "a", encoding="utf-8") as fh:
    fh.write(json.dumps(rec) + "\n")
print(
    f"DONE {task} trial={trial} arm={arm} reward={rec['reward']:.1f} "
    f"partial={rec['partial_score']:.2f} progress={rec['progress']} "
    f"elapsed={rec['elapsed_s']}s cost={rec['cost_usd']} replays={replays} "
    f"proxy_hosts={rec['proxy_allowed_hosts']} denied={proxy_deny_count}"
)
PY
}

# --- Schedule (task, trial) pairs up to --parallel concurrently -------------------------------
pids=()
for trial in $(seq 1 "$TRIALS"); do
  for task in "${TASKS[@]}"; do
    while [ "$(jobs -rp | wc -l | tr -d ' ')" -ge "$PARALLEL" ]; do
      sleep 1
    done
    run_one_trial "$task" "$trial" &
    pids+=($!)
  done
done

fail_workers=0
for pid in "${pids[@]}"; do
  wait "$pid" || fail_workers=$((fail_workers + 1))
done

echo ""
echo "=== Summary ($RESULTS) ==="
python3 - "$RESULTS" <<'PY'
import collections, json, math, sys

rows = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
by_task = collections.defaultdict(list)
for r in rows:
    by_task[r["task"]].append(r)

def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    den = 1 + z * z / n
    mid = (p + z * z / (2 * n)) / den
    rad = z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / den
    return (max(0.0, mid - rad), min(1.0, mid + rad))

total_pass = sum(1 for r in rows if r["reward"] >= 1.0)
total_cost = sum(r["cost_usd"] or 0.0 for r in rows)
print(f"{'Task':28s} {'Pass':8s} {'95% Wilson':16s} {'Mean partial':13s} {'Mean s':8s} {'Cost':8s}")
for task, rs in sorted(by_task.items()):
    k = sum(1 for r in rs if r["reward"] >= 1.0)
    n = len(rs)
    lo, hi = wilson(k, n)
    mp = sum(r["partial_score"] for r in rs) / n
    ms = sum(r["elapsed_s"] for r in rs) / n
    mc = sum(r["cost_usd"] or 0.0 for r in rs)
    print(f"{task:28s} {k}/{n:<6d} [{lo*100:4.1f}%, {hi*100:5.1f}%] {mp:13.3f} {ms:8.0f} ${mc:7.2f}")
lo, hi = wilson(total_pass, len(rows))
print(f"{'TOTAL':28s} {total_pass}/{len(rows):<6d} [{lo*100:4.1f}%, {hi*100:5.1f}%] {'':13s} {'':8s} ${total_cost:7.2f}")
PY

[ "$fail_workers" -eq 0 ] || die "$fail_workers worker(s) exited with error"
