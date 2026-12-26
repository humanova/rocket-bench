# Rule discovery: Crosswind

`rocket-bench/rule-discovery-crosswind` · Calibration track, solved · 15 minutes

<div align="center">

<img src="../../../docs/media/crosswind.gif" alt="A car scores with a curving shot in strong wind; a dashed line shows the path under standard physics, a solid line the real one" width="760" />

*A blind `claude-opus-5-6` bot scores in graded drill `moving_intercept_1`. Gravity pulls sideways at +290 uu/s², and the air slows the ball about three times as much as usual. Dashed: the path under standard physics. Solid: the real one.*

</div>

Gravity has a sideways part and the air is thick, so shots curve and die. The agent has 12 short experiments to measure both, then writes a controller that aims off to make up for them in 16 unseen drills. Moving balls are where adapting pays: in extra random drills, our reference controller solved 58 of 60 with the constants it had measured and 21 of 60 with the standard ones.

## At a glance

| | |
| :--- | :--- |
| Submission | `bot.js` and `physics_report.json` |
| Pass mark | all 3 constants within tolerance, 12 of 16 drills, and half of every category |
| Constants to report | `gravity_x` (±35), `gravity_z` (±45), `ball_drag` (±0.025) |
| Hidden from the agent | the constants and the graded drills |
| Practice | unlimited with `simulate`, under physics of your choice; 12 experiments in the hidden world with `probe` |
| Reference solution | 16 of 16 drills with 5 experiments |

## Pilot results

| Model | Constants | Drills passed | Experiments | Result | Time | Cost |
| :--- | ---: | ---: | ---: | :--- | ---: | ---: |
| `claude-opus-5-6` (xhigh), one blind attempt | 3 of 3 | **14 of 16** | 8 of 12 | pass | 11 min | $1.35 |

The run used an [earlier wording of the instructions](../../../docs/PILOT_RESULTS.md#methodology-isolation-and-caveats), with the same drills and pass mark. [All results](../../../docs/PILOT_RESULTS.md#full-7-task-benchmark-matrix)

## Try it

From the repository root. The first command needs Docker and the [base image](../../README.md#run-with-harbor), the second `cargo build --release`:

```bash
# Grade the reference solution in the task containers, expect 1.0
harbor run --path harbor/tasks/rule-discovery-crosswind --agent oracle

# Practice drills under the three hidden constants. This example bot assumes standard physics, so expect misses
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js \
  --gravity-x 290 --gravity-z -780 --ball-drag 0.095
```

`probe` needs the daemon that serves the hidden world. The task container starts it, and so does `./harbor/verify-local.sh rule-discovery-crosswind`.

> **Spoilers.** This page, its clip and the command above give away the hidden constants, so keep them from any model you want to test. An agent sees only [`instruction.md`](instruction.md). `environment/`, `solution/` and `tests/` contain spoilers too.

[Home](../../../README.md) · [All tasks](../../README.md) · [Evaluation report](../../../docs/PILOT_RESULTS.md)
