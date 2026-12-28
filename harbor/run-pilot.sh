#!/usr/bin/env bash
# Pilot runner: one agent, N independent trials per task, one harness for every model.
#
#   harbor/run-pilot.sh --agent oracle --trials 1
#   harbor/run-pilot.sh --agent claude --model claude-opus-5-6 --effort xhigh --tier v2 --trials 3
#   harbor/run-pilot.sh --agent cmd --model some-model --cmd 'some-cli -m "$PILOT_MODEL" <"$PILOT_PROMPT"'
#
# Options
#   --agent <oracle|nop|claude|gemini|cmd>  oracle = reference solution, nop = submits nothing
#   --arm <blind|hinted|compiler>    experimental arm (default blind). hinted appends the Phase 2
#                                    solvability recipe (compilers still blocked); compiler lifts the
#                                    compiler block with the unmodified blind prompt
#   --model <id>, --effort <level>   passed to claude/gemini; cmd sees them as $PILOT_MODEL and $PILOT_EFFORT
#   --cmd <shell command>            the agent for --agent cmd. The prompt is on stdin and in the file
#                                    $PILOT_PROMPT; write the cost in USD to $PILOT_COST_FILE to record it
#   --trials <n>                     trials per task (default 5)
#   --timeout <secs>                 wall-clock limit per trial (default: the task's own limit in task.toml,
#                                    900 s for v1.1 and 3600 s for v2)
#   --tier <v1|v2|all>               the warm-up tasks, the frontier tasks or both (default all)
#   --tasks <a,b,...>                exactly these tasks instead of a tier
#   --out-dir <dir>                  default pilot-runs/<agent>-<time>. A directory that already holds
#                                    results is renamed, never overwritten
#   --no-sandbox                     let a model run where sandbox-exec (macOS) is missing; see below
#
# Every trial
#   - starts in an empty directory with the hardened agent CLI as its only `rocket-bench`, a new probe
#     daemon and socket, and a new probe counter (0600)
#   - gets the same prompt: instruction.md verbatim plus the run conditions printed by `prompt` below
#   - is stopped at the limit; whatever it had submitted by then is graded by the task's tests/test.sh
#
# Isolation: the agent runs as you, so on macOS a sandbox-exec profile hides the repository, the hidden
# world, earlier results, /tmp and old Claude sessions from it, and only login variables are passed on. It
# is not a jail: process names stay visible, and the network stays open because model CLIs need it. The v2
# prompt therefore asks for what the container enforces (no downloads, two CPU cores); check transcripts
# before quoting a pass. For sealed runs, and on Linux, use the Docker images:
# harbor run --path harbor/tasks/<task>
#
# The v2 images come with numpy and scipy. Their trials get a private Python 3.12 with the versions of
# Ubuntu 24.04, which needs `uv` (the first run downloads them).
#
# Output in --out-dir: results.jsonl (one row per trial), summary.md, run.json (settings and binary
# hashes), and per trial the transcript, submission, verifier logs and diagnostics.json.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
RELEASE="$REPO_ROOT/target/release"
AGENT_BIN="${ROCKET_BENCH_AGENT_BIN:-$RELEASE/rocket-bench-agent}"
PROBED_BIN="${ROCKET_BENCH_PROBED_BIN:-$RELEASE/rocket-bench-probed}"
VERIFIER_BIN="${ROCKET_BENCH_BIN:-$RELEASE/rocket-bench}"
V1_TASKS="aerial-control-gauntlet,rule-discovery-lunar-drift,rule-discovery-crosswind"
V2_TASKS="squad-3v3-coordination,sky-courier,crossed-wires,sky-volley"
ALL_TASKS="$V1_TASKS,$V2_TASKS"

die() { echo "ERROR: $*" >&2; exit 2; }
usage() { awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$0"; }

# --- Options ---------------------------------------------------------------------------------------
AGENT="" ARM="blind" MODEL="" EFFORT="" CMD="" TRIALS=5 TIMEOUT="" TIER="" TASK_LIST="" OUT="" SANDBOXED=1
while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help) usage; exit 0 ;;
    --no-sandbox) SANDBOXED=0; shift; continue ;;
    --agent | --arm | --model | --effort | --cmd | --trials | --timeout | --tier | --tasks | --out-dir) ;;
    *) die "unknown option '$1' (see --help)" ;;
  esac
  [ $# -ge 2 ] || die "$1 needs a value"
  case "$1" in
    --agent) AGENT="$2" ;;
    --arm) ARM="$2" ;;
    --model) MODEL="$2" ;;
    --effort) EFFORT="$2" ;;
    --cmd) CMD="$2" ;;
    --trials) TRIALS="$2" ;;
    --timeout) TIMEOUT="$2" ;;
    --tier) TIER="$2" ;;
    --tasks) TASK_LIST="$2" ;;
    --out-dir) OUT="$2" ;;
  esac
  shift 2
done

case "$ARM" in
  blind | hinted | compiler) ;;
  *) die "--arm must be blind, hinted or compiler, got '$ARM'" ;;
esac
for n in "$TRIALS" "${TIMEOUT:-1}"; do
  [[ "$n" =~ ^[1-9][0-9]*$ ]] || die "--trials and --timeout must be positive integers, got '$n'"
done
case "$AGENT" in
  oracle | nop) ;;
  claude)
    [ -n "$MODEL" ] || die "--agent claude needs --model, so that the results name what was tested"
    command -v claude >/dev/null || die "the claude CLI is not on PATH"
    ;;
  gemini)
    [ -n "$MODEL" ] || die "--agent gemini needs --model, so that the results name what was tested"
    command -v gemini >/dev/null || die "the gemini CLI is not on PATH"
    ;;
  cmd) [ -n "$CMD" ] || die "--agent cmd needs --cmd '<shell command>'" ;;
  *) die "--agent must be oracle, nop, claude, gemini or cmd" ;;
esac
if [ -z "$TASK_LIST" ] || [ "$TASK_LIST" = all ]; then
  case "${TIER:-all}" in
    v1) TASK_LIST="$V1_TASKS" ;;
    v2) TASK_LIST="$V2_TASKS" ;;
    all) TASK_LIST="$ALL_TASKS" ;;
    *) die "--tier must be v1, v2 or all, got '$TIER'" ;;
  esac
elif [ -n "$TIER" ]; then
  die "use --tier or --tasks, not both"
fi
IFS=, read -r -a TASKS <<<"$TASK_LIST"
for t in "${TASKS[@]}"; do
  [ -f "$SCRIPT_DIR/tasks/$t/instruction.md" ] || die "unknown task '$t' (known: $ALL_TASKS)"
done

is_v2() { grep -q '^tier = "v2"' "$SCRIPT_DIR/tasks/$1/task.toml"; }
time_limit() { # <task>: --timeout, or the agent limit in task.toml
  echo "${TIMEOUT:-$(awk '/^\[/ { section = $0 } section == "[agent]" && $1 == "timeout_sec" { print int($3) }' \
    "$SCRIPT_DIR/tasks/$1/task.toml")}"
}

# --- Preflight: only hardened binaries, and a sandbox for anything that can explore ------------------
for bin in "$AGENT_BIN" "$PROBED_BIN" "$VERIFIER_BIN"; do
  [ -x "$bin" ] || die "$bin not found. Run: cargo build --release"
done
LEAK_RE="$(sed -n "s/^LEAK_RE='\(.*\)'\$/\1/p" "$SCRIPT_DIR/verify-local.sh")"
[ -n "$LEAK_RE" ] || die "no LEAK_RE in verify-local.sh"
for bin in "$AGENT_BIN" "$PROBED_BIN"; do
  leaks="$(strings "$bin" | grep -icE "$LEAK_RE" || true)"
  [ "$leaks" -eq 0 ] || die "$bin contains $leaks verifier strings; it must never reach an agent"
done

if [ "$SANDBOXED" -eq 1 ] && ! sandbox-exec -p '(version 1)(allow default)' true 2>/dev/null; then
  SANDBOXED=0
  case "$AGENT" in
    claude | gemini | cmd) die "sandbox-exec is not available, so the agent could read the graded suites from this repository. Use the Docker images (harbor run), or pass --no-sandbox if the machine is isolated some other way" ;;
  esac
fi

for t in "${TASKS[@]}"; do
  if is_v2 "$t" && [ "$AGENT" != nop ]; then
    command -v uv >/dev/null || die "$t promises numpy and scipy; install uv so that trials can get them"
  fi
done

if [ -z "$OUT" ]; then OUT="$REPO_ROOT/pilot-runs/$AGENT-$(date +%Y%m%d-%H%M%S)"; fi
if [ -e "$OUT/results.jsonl" ]; then
  kept="${OUT%/}.$(date +%Y%m%d-%H%M%S)"
  mv "$OUT" "$kept"
  echo "Kept the earlier results in $kept"
fi
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd -P)"
RESULTS="$OUT/results.jsonl"
: >"$RESULTS"

BOX_ROOT="$(cd /tmp && pwd -P)" # short, because Unix socket paths are limited to about 100 bytes
BOX=""
WORK="$(mktemp -d)"
DAEMON_PID=""
stop_daemon() {
  if [ -n "$DAEMON_PID" ]; then
    kill "$DAEMON_PID" 2>/dev/null || true
    wait "$DAEMON_PID" 2>/dev/null || true
    DAEMON_PID=""
  fi
}
close_box() {
  stop_daemon
  if [ -n "$BOX" ]; then rm -rf "$BOX"; BOX=""; fi
}
trap 'close_box; rm -rf "$WORK"' EXIT
trap 'exit 130' INT TERM

# --- Prompt: identical for every agent and trial ------------------------------------------------------
prompt() { # <task>
  local files="\`./bot.js\` is \`/app/bot.js\`, \`./physics_report.json\` is \`/app/physics_report.json\`"
  if is_v2 "$1"; then files="\`./bot.js\` is \`/app/bot.js\`"; fi
  if [ "$1" = squad-3v3-coordination ]; then files="$files, \`./car1.js\` is \`/app/car1.js\` and so on"; fi
  cat "$SCRIPT_DIR/tasks/$1/instruction.md"
  cat <<EOF

---

## Run conditions

- **Time limit: $(time_limit "$1") seconds of wall-clock time for the whole task.** At the limit you are stopped and
  whatever you have submitted by then is graded, so save a working \`bot.js\` early and then improve it.
- \`/app\` and \`/tmp\` are not available on this machine. Use your current working directory for both:
  $files, and scratch files
  belong there too.
EOF
  if is_v2 "$1"; then
    if [ "$ARM" = "compiler" ]; then
      cat <<EOF
- Experimental arm (\`compiler\`): native C/C++ compilers (e.g. \`clang++\`) are enabled for this control run.
  Keep at most two busy processes at a time, and do not download, install or look up anything.
EOF
    else
      cat <<EOF
- This task is meant for a container with **two CPU cores, no C/C++/Rust compilers, and no network**. Run at
  most two busy processes at a time, and do not download, install or look up anything.
EOF
    fi
  fi
  if [ "$ARM" = "hinted" ]; then
    cat <<'EOF'

---

## Hinted control recipe (experimental arm: toolset solvability test)

This is a controlled solvability run using only the container-parity toolset (no C/C++/Rust compiler).
Follow this high-leverage plan instead of spending the hour tuning hand-crafted heuristics or short-horizon MPC:

1. **Fit a fast surrogate simulator in Node.js (up to 2 worker threads):** Use `rocket-bench ... --trace --json`
   to collect real RocketSim trajectories and contacts, verify free flight + car rotation + 0.1 s minimum
   boost burn, and fit the ball-car impulse/restitution contact model directly to traces.
2. **Train a compact neural policy (MLP) inside Node.js:** Use a small network (e.g., 2 hidden layers of
   32-64 tanh units, unrolled matmuls in `./bot.js` to stay well inside QuickJS's 500,000 counted-op limit)
   trained with PPO/actor-critic/evolutionary rollouts in your fast JS surrogate, then evaluate periodically
   on the real `rocket-bench` engine and refine the contact fit if sim-to-real drifts.
3. **Save early and iterate:** Always write a valid `./bot.js` well before the 3600 s limit and re-verify
   on `rocket-bench` with zero `bot_errors` before overwriting.
EOF
    if [ "$1" = "crossed-wires" ]; then
      cat <<'EOF'
4. **Online breakdown estimator (`crossed-wires`):** Maintain a short sliding history of commanded vs.
   observed angular acceleration to detect breakdown events within ~3-5 steps, solve for the wiring matrix
   `W` by least squares across candidate lags `{0, 1, 2}` (sending brief identifying excitation when
   hypotheses tie), estimate thruster bend from linear acceleration residuals, and invert the estimated
   fault cleanly around your trained base flight policy.
EOF
    elif [ "$1" = "sky-volley" ]; then
      cat <<'EOF'
4. **Self-play + opponent probing (`sky-volley`):** Spend 1-2 early visits (`rocket-bench probe`) to observe
   how rivals 0-2 serve and return, train your compact MLP policy via fast self-play in your JS surrogate
   (shaping for reliable high clears over the 700 uu net, aggressive cross-court placement, and defense on
   both serve and receive), and use remaining probe visits to validate against rivals 0-2.
EOF
    fi
  fi
}

# --- One trial ----------------------------------------------------------------------------------------
# trial.py <box> <trial dir> <timeout> <transcript> <agent> <command...>
# Runs the command under the limit, collects the submission and prints
# {"duration_s", "timed_out", "exit_code", "cost_usd"}.
cat >"$WORK/trial.py" <<'PY'
import json, os, re, shutil, signal, subprocess, sys, threading, time

box, trial_dir, limit, transcript, agent = sys.argv[1:6]
command = sys.argv[6:]
repo = os.environ["PILOT_REPO"]

# An allowlist, because the shell that started the pilot may know the repository (OLDPWD) or belong to
# another agent session whose settings, or even prompt, sit in its variables. Logins and proxies pass.
BASIC = {"HOME", "USER", "LOGNAME", "LANG", "TERM", "TZ", "PATH", "PILOT_MODEL", "PILOT_EFFORT"}
LOGIN = re.compile(
    r"^(ANTHROPIC|OPENAI|GEMINI|GOOGLE|AWS|AZURE)_|_(API_KEY|AUTH_TOKEN|OAUTH_TOKEN|BASE_URL)$|_PROXY$"
    r"|^CLAUDE_CODE_USE_|^CLAUDE_CONFIG_DIR$|^SSL_CERT_|^NODE_EXTRA_CA_CERTS$",
    re.IGNORECASE,
)
env = {k: v for k, v in os.environ.items() if k in BASIC or LOGIN.search(k)}
BINARIES = ("rocket-bench", "rocket-bench-agent", "rocket-bench-probed")
path = [
    d
    for d in env.get("PATH", "").split(os.pathsep)
    if os.path.isabs(d)
    and not (os.path.realpath(d) + "/").startswith(repo + "/")
    and not any(os.path.exists(os.path.join(d, b)) for b in BINARIES)
]
cost_file = f"{box}/cost_usd"
env.update(
    PATH=os.pathsep.join([f"{box}/bin", *([f"{box}/py/bin"] if os.path.isdir(f"{box}/py") else []), *path]),
    PWD=f"{box}/app",
    SHELL="/bin/bash",  # as in the task images
    TMPDIR=f"{box}/tmp",
    TMPPREFIX=f"{box}/tmp/zsh",  # zsh ignores TMPDIR for here-documents
    CLAUDE_CODE_TMPDIR=f"{box}/tmp",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY="1",
    OMP_NUM_THREADS="2",
    OPENBLAS_NUM_THREADS="2",
    VECLIB_MAXIMUM_THREADS="2",
    MKL_NUM_THREADS="2",
    NUMEXPR_NUM_THREADS="2",
    ROCKET_BENCH_PROBE_SOCKET=f"{box}/probe.sock",
    PILOT_PROMPT=f"{box}/prompt.md",
    PILOT_COST_FILE=cost_file,
)
assert shutil.which("rocket-bench", path=env["PATH"]) == f"{box}/bin/rocket-bench"


def process_tree(root):
    """`root` and its descendants, including children that moved to their own process group."""
    rows = subprocess.run(["ps", "-axo", "pid=,ppid="], capture_output=True, text=True).stdout.split()
    parents = dict(zip(map(int, rows[::2]), map(int, rows[1::2])))
    tree = [root]
    for pid in tree:
        tree += [p for p, parent in parents.items() if parent == pid]
    return tree


def stop(proc):
    """Leave nothing running. Interrupt first: Claude Code then still reports what the run cost."""
    tree = []
    if proc.poll() is None:
        tree = process_tree(proc.pid)
        os.killpg(proc.pid, signal.SIGINT)
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            pass
    for kill, pid in [(os.killpg, proc.pid), *((os.kill, pid) for pid in tree)]:
        try:
            kill(pid, signal.SIGKILL)
        except OSError:
            pass  # already gone
    proc.wait()


def collect():
    """Copy the submission. Links are ignored: they could point at files the agent cannot read."""
    os.makedirs(f"{trial_dir}/app", exist_ok=True)
    for name in ("bot.js", "car1.js", "car2.js", "car3.js", "physics_report.json"):
        src = f"{box}/app/{name}"
        if os.path.isfile(src) and os.path.realpath(src) == src:
            shutil.copyfile(src, f"{trial_dir}/app/{name}")


def cost():
    if agent in ("oracle", "nop"):
        return 0.0
    try:
        if agent == "cmd":
            return float(open(cost_file).read())
        usd = None
        for line in open(transcript, errors="replace"):
            if line.startswith("{") and '"total_cost_usd"' in line:
                event = json.loads(line)
                if event.get("type") == "result":
                    usd = event["total_cost_usd"]
        return usd
    except (OSError, ValueError):
        return None  # not recorded


timed_out = False
start = time.monotonic()
with open(env["PILOT_PROMPT"], "rb") as stdin, open(transcript, "wb", buffering=0) as log:
    # Through a pipe: the transcript file itself is hidden from the agent, and Node refuses to start
    # with a stdout it may not stat.
    proc = subprocess.Popen(
        command, stdin=stdin, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, bufsize=0,
        cwd=f"{box}/app", env=env, start_new_session=True,
    )
    pump = threading.Thread(target=shutil.copyfileobj, args=(proc.stdout, log), daemon=True)
    pump.start()
    try:
        proc.wait(float(limit))
    except subprocess.TimeoutExpired:
        timed_out = True
    except KeyboardInterrupt:
        sys.exit(130)
    finally:
        duration = time.monotonic() - start
        collect()  # before stopping, so nothing written after the limit counts
        stop(proc)
        pump.join(5)  # a stray background process may still hold the pipe open
json.dump(
    {
        "duration_s": round(duration, 1),
        "timed_out": timed_out,
        "exit_code": None if timed_out else proc.returncode,
        "cost_usd": cost(),
    },
    sys.stdout,
)
PY

# sandbox_profile: what the agent may touch. Later rules win.
sandbox_profile() {
  python3 - "$HOME" "$REPO_ROOT" "$OUT" "$BOX_ROOT" "$BOX" "$ARM" <<'PY'
import os, re, sys

home, repo, out, tmp, box = (os.path.realpath(p) for p in sys.argv[1:6])
arm = sys.argv[6]
quote = lambda p: '"%s"' % p.replace("\\", "\\\\").replace('"', '\\"')
regex = lambda p: re.sub(r"([].\\^$*+?(){}|[])", r"\\\1", p)
claude = os.path.realpath(os.environ.get("CLAUDE_CONFIG_DIR", home + "/.claude"))
sessions = "projects file-history history.jsonl plans todos sessions session-env shell-snapshots jobs debug backups"
hidden = [repo, tmp, home + "/.gemini/antigravity"] + [f"{claude}/{name}" for name in sessions.split()]
compiler_block = "" if arm == "compiler" else f"""
; Match the Harbor task Dockerfiles: no native C/C++/Rust/Go compilers (only python3/numpy/scipy and node).
(deny process-exec
  (literal "/usr/bin/cc") (literal "/usr/bin/c++")
  (literal "/usr/bin/clang") (literal "/usr/bin/clang++")
  (literal "/usr/bin/gcc") (literal "/usr/bin/g++")
  (literal "/usr/bin/swift") (literal "/usr/bin/swiftc")
  (literal "/usr/bin/ld") (literal "/usr/bin/as")
  (regex #"^/Library/Developer/CommandLineTools/usr/bin/(cc|c\\+\\+|clang|clang\\+\\+|gcc|g\\+\\+|ld|as|swift|swiftc)")
  (regex #"^/Applications/Xcode\\.app/Contents/Developer/Toolchains/.*")
  (regex #"^/opt/homebrew/bin/(gcc|g\\+\\+|clang|clang\\+\\+|rustc|cargo|go|zig|nasm)")
  (regex #"^/opt/homebrew/Cellar/(rust|gcc|llvm|go|zig|nasm)/.*")
  (subpath {quote(home + "/.rustup")})
  (subpath {quote(home + "/.cargo/bin")}))"""
print(f"""(version 1)
(allow default)
; Your own files are read-only (CLIs may still update their dotfiles and caches), and your processes cannot
; be signalled.
(deny signal (target others))
(deny file-write* (subpath {quote(home)}))
(allow file-write* (regex #"^{regex(home)}/\\.") (subpath {quote(home + "/Library")}))
; Graded suites, solutions, earlier results (also renamed ones), other trials' leftovers, old sessions.
(deny file-read* file-write* {" ".join(f"(subpath {quote(p)})" for p in hidden)} (regex #"^{regex(out)}"))
(allow file-read-metadata (literal {quote(tmp)}))
(allow file-read* file-write* (subpath {quote(box)}))
; The hidden world and the probe counter: only the daemon, which runs outside the sandbox, sees them.
(deny file-read* file-write* (subpath {quote(box + "/state")}))""" + compiler_block)
PY
}

start_daemon() { # <environment dir> <log>: serve the hidden world as the task image does
  local file
  for file in "$1"/*.js*; do install -m 0600 "$file" "$BOX/state/"; done
  export ROCKET_BENCH_PROBE_SOCKET="$BOX/probe.sock"
  "$PROBED_BIN" --profile-file "$BOX/state/profile.json" --count-file "$BOX/state/probes.count" \
    >"$2" 2>&1 &
  DAEMON_PID=$!
  for _ in $(seq 100); do
    if "$PROBED_BIN" --ping 2>/dev/null; then return; fi
    sleep 0.05
  done
  cat "$2" >&2
  die "the probe daemon did not start"
}

run_trial() { # <task> <trial number>
  local task="$1" trial="$2" src="$SCRIPT_DIR/tasks/$1" dir="$OUT/$1/trial-$2" transcript limit cmd=() wrap=()
  limit="$(time_limit "$task")"
  mkdir -p "$dir"
  BOX="$(mktemp -d "$BOX_ROOT/rbp.XXXXXX")"
  mkdir "$BOX/app" "$BOX/bin" "$BOX/tmp"
  mkdir -m 0700 "$BOX/state"
  install -m 0755 "$AGENT_BIN" "$BOX/bin/rocket-bench"
  cp "$OUT/$task/prompt.md" "$BOX/prompt.md"
  if is_v2 "$task" && [ "$AGENT" != nop ]; then
    uv venv --quiet --no-config --python 3.12 "$BOX/py"
    uv pip install --offline --quiet --no-config --python "$BOX/py/bin/python" numpy==1.26.4 scipy==1.11.4 2>/dev/null \
      || uv pip install --quiet --no-config --python "$BOX/py/bin/python" numpy==1.26.4 scipy==1.11.4
  fi

  transcript="$dir/transcript.log"
  case "$AGENT" in
    oracle)
      cp -R "$src/solution" "$BOX/solution"
      cmd=(env "ROCKET_BENCH_BIN=$BOX/bin/rocket-bench" "APP_DIR=$BOX/app" "SOLUTION_DIR=$BOX/solution"
        bash "$BOX/solution/solve.sh")
      ;;
    nop) cmd=(true) ;;
    claude)
      transcript="$dir/transcript.jsonl"
      # --safe-mode and --strict-mcp-config: no CLAUDE.md, skills, hooks or MCP servers of this machine.
      cmd=(claude --print --verbose --output-format stream-json --model "$MODEL"
        --safe-mode --strict-mcp-config --no-session-persistence --permission-mode bypassPermissions
        --tools "Bash,Read,Write,Edit,Glob,Grep")
      if [ -n "$EFFORT" ]; then cmd+=(--effort "$EFFORT"); fi
      ;;
    gemini)
      transcript="$dir/transcript.log"
      cmd=(gemini --model "$MODEL" --approval-mode yolo --skip-trust -p "")
      ;;
    cmd) cmd=(bash -c "$CMD") ;;
  esac
  if [ "$SANDBOXED" -eq 1 ]; then
    sandbox_profile >"$BOX/state/sandbox.sb"
    wrap=(sandbox-exec -f "$BOX/state/sandbox.sb")
  fi
  if [ -f "$src/environment/profile.json" ]; then
    start_daemon "$src/environment" "$dir/probed.log"
  fi

  PILOT_REPO="$REPO_ROOT" PILOT_MODEL="$MODEL" PILOT_EFFORT="$EFFORT" python3 "$WORK/trial.py" \
    "$BOX" "$dir" "$limit" "$transcript" "$AGENT" ${wrap[@]+"${wrap[@]}"} "${cmd[@]}" >"$WORK/run.json"
  stop_daemon

  local verifier_exit=0
  ROCKET_BENCH_BIN="$VERIFIER_BIN" APP_DIR="$dir/app" TESTS_DIR="$src/tests" VERIFIER_LOGS_DIR="$dir/verifier" \
    bash "$src/tests/test.sh" >"$dir/verifier.log" 2>&1 || verifier_exit=$?

  python3 - "$RESULTS" "$WORK/run.json" "$dir" "$transcript" "$BOX/state/probes.count" "$verifier_exit" \
    "$task" "$trial" "$AGENT" "$ARM" "$MODEL" "$EFFORT" "$limit" <<'PY'
import json, os, sys

results, run_file, trial_dir, transcript, counter, verifier_exit, task, trial, agent, arm, model, effort, limit = sys.argv[1:]
run = json.load(open(run_file))
# A non-zero exit of test.sh means the verifier broke, which says nothing about the submission.
reward = float(open(f"{trial_dir}/verifier/reward.txt").read()) if verifier_exit == "0" else None
metrics = json.load(open(f"{trial_dir}/verifier/reward.json")) if verifier_exit == "0" else {}
row = {
    "task": task,
    "trial": int(trial),
    "agent": agent,
    "arm": arm,
    "model": model or None,
    "effort": effort or None,
    "reward": reward,
    "partial_score": metrics.get("partial_score"),
    "progress": metrics.get("progress"),
    "timeout_s": int(limit),
    **run,
    "probes_used": int(open(counter).read()) if os.path.exists(counter) else None,
    "diagnostics_path": f"{trial_dir}/verifier/diagnostics.json",
    "transcript_path": transcript,
}
with open(results, "a") as f:
    f.write(json.dumps(row) + "\n")
shown = "VERIFIER ERROR, see " + trial_dir + "/verifier.log" if reward is None else f"reward {reward:.4f}, partial score {metrics.get('partial_score', 0):.2f}"
usd = "cost not recorded" if run["cost_usd"] is None else f"${run['cost_usd']:.2f}"
note = ", stopped at the time limit" if run["timed_out"] else f", agent exit code {run['exit_code']}" if run["exit_code"] else ""
print(f"  {task} trial {trial}: {shown}, {run['duration_s']:.0f} s, {usd}{note}", flush=True)
PY
  close_box
}

# --- Run ------------------------------------------------------------------------------------------------
for t in "${TASKS[@]}"; do
  mkdir -p "$OUT/$t"
  prompt "$t" >"$OUT/$t/prompt.md"
done
python3 - "$OUT" "$AGENT" "$ARM" "$MODEL" "$EFFORT" "$CMD" "$TRIALS" "$(for t in "${TASKS[@]}"; do time_limit "$t"; done | xargs)" "$SANDBOXED" "$TASK_LIST" \
  "$AGENT_BIN" "$PROBED_BIN" "$VERIFIER_BIN" <<'PY'
import datetime, hashlib, json, platform, subprocess, sys

out, agent, arm, model, effort, cmd, trials, limits, sandboxed, tasks, *binaries = sys.argv[1:]
sha256 = lambda path: hashlib.sha256(open(path, "rb").read()).hexdigest()
settings = {
    "started_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
    "agent": agent,
    "arm": arm,
    "model": model or None,
    "effort": effort or None,
    "cmd": cmd or None,
    "trials": int(trials),
    "timeout_s": dict(zip(tasks.split(","), map(int, limits.split()))),
    "sandboxed": sandboxed == "1",
    "platform": platform.platform(),
    "binary_sha256": {b.rsplit("/", 1)[-1]: sha256(b) for b in binaries},
    "prompt_sha256": {t: sha256(f"{out}/{t}/prompt.md") for t in tasks.split(",")},
}
if agent == "claude":
    settings["claude_version"] = subprocess.run(["claude", "--version"], capture_output=True, text=True).stdout.strip()
json.dump(settings, open(f"{out}/run.json", "w"), indent=2)
PY

echo "Pilot: agent=$AGENT arm=$ARM model=${MODEL:--} effort=${EFFORT:--} trials=$TRIALS timeout=${TIMEOUT:-from task.toml} sandbox=$SANDBOXED"
for t in "${TASKS[@]}"; do
  for trial in $(seq "$TRIALS"); do run_trial "$t" "$trial"; done
done

# --- Summary: exit status 1 if any trial could not be graded ----------------------------------------------
echo
python3 - "$OUT" <<'PY'
import json, math, sys

out = sys.argv[1]
run = json.load(open(f"{out}/run.json"))
rows = [json.loads(line) for line in open(f"{out}/results.jsonl")]


def wilson(passed, n, z=1.959964):
    """95% Wilson score interval for a pass rate; still sensible at 0/n and n/n, unlike p ± 1.96 SE."""
    p, z2 = passed / n, z * z
    mid = (p + z2 / (2 * n)) / (1 + z2 / n)
    half = z / (1 + z2 / n) * math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))
    return max(0.0, mid - half), min(1.0, mid + half)


def table_row(name, group):
    graded = [r for r in group if r["reward"] is not None]
    passed = sum(r["reward"] >= 1.0 for r in graded)
    rate = ci = "n/a"
    if graded:
        rate = f"{passed / len(graded):.0%}"
        ci = "{:.0%} to {:.0%}".format(*wilson(passed, len(graded)))
    known = [r["cost_usd"] for r in group if r["cost_usd"] is not None]
    cost = f"${sum(known):.2f}" if known else "not recorded"
    if known and len(known) < len(group):
        cost += f" + {len(group) - len(known)} not recorded"
    seconds = sum(r["duration_s"] for r in group) / len(group)
    timeouts = sum(r["timed_out"] for r in group)
    limit = " / ".join(f"{x} s" for x in sorted({r["timeout_s"] for r in group}))
    return f"| {name} | {passed}/{len(graded)} | {rate} | {ci} | {limit} | {seconds:.0f} s | {timeouts} | {cost} |"


label = " ".join(filter(None, [run["agent"], run["model"], run["effort"] and f"({run['effort']})"]))
lines = [
    f"**{label}**, {run['trials']} trial(s) per task, started {run['started_at']}",
    "",
    "| Task | Passed | Pass rate | 95% CI (Wilson) | Time limit | Mean time | Timeouts | Cost |",
    "| :--- | ---: | ---: | :---: | ---: | ---: | ---: | ---: |",
]
for task in dict.fromkeys(r["task"] for r in rows):
    lines.append(table_row(task, [r for r in rows if r["task"] == task]))
lines.append(table_row("**All tasks**", rows))
errors = [r for r in rows if r["reward"] is None]
crashed = [r for r in rows if r["exit_code"]]
if errors:
    lines += ["", f"**{len(errors)} trial(s) could not be graded** and are left out of the rates."]
if crashed:
    lines += ["", f"{len(crashed)} agent run(s) ended with an error exit code. Read their transcripts before quoting these rates."]
text = "\n".join(lines) + "\n"
open(f"{out}/summary.md", "w").write(text)
print(text)
print(f"Results: {out}/results.jsonl")
sys.exit(1 if errors else 0)
PY
