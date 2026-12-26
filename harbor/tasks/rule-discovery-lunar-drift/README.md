# Rule discovery: Lunar drift

`rocket-bench/rule-discovery-lunar-drift` · Calibration track, solved · 15 minutes

<div align="center">

<img src="../../../docs/media/lunar-drift.gif" alt="A car scores in low gravity; a dashed line shows where the ball would fly under standard physics, a solid line where it really goes" width="760" />

*A blind `claude-opus-5-6` bot scores in graded drill `open_net_4`. Gravity is −240 uu/s² instead of −650, and the ball keeps 88% of its speed on each bounce. Dashed: the path under standard physics. Solid: the real one.*

</div>

Someone has changed gravity, bounce and boost thrust, and the agent has 12 short experiments to find out by how much. It then has to write a controller that plays 16 unseen drills in that world. Knowing the constants matters: in 240 extra random drills, our reference controller solved 94% with the constants it had measured and 51% with the standard ones.

## At a glance

| | |
| :--- | :--- |
| Submission | `bot.js` and `physics_report.json` |
| Pass mark | all 3 constants within tolerance, 12 of 16 drills, and half of every category |
| Constants to report | `gravity_z` (±35), `ball_world_restitution` (±0.10), `boost_accel_air` (±200) |
| Hidden from the agent | the constants and the graded drills |
| Practice | unlimited with `simulate`, under physics of your choice; 12 experiments in the hidden world with `probe` |
| Reference solution | 16 of 16 drills with 5 experiments |

## Pilot results

| Model | Constants | Drills passed | Experiments | Result | Time | Cost |
| :--- | ---: | ---: | ---: | :--- | ---: | ---: |
| `claude-opus-5-6` (xhigh), one blind attempt | 3 of 3 | **15 of 16** | 5 of 12 | pass | 13 min | $1.62 |

The run used an [earlier wording of the instructions](../../../docs/PILOT_RESULTS.md#methodology-isolation-and-caveats), with the same drills and pass mark. [All results](../../../docs/PILOT_RESULTS.md#full-7-task-benchmark-matrix)

## Try it

From the repository root. The first command needs Docker and the [base image](../../README.md#run-with-harbor), the second `cargo build --release`:

```bash
# Grade the reference solution in the task containers, expect 1.0
harbor run --path harbor/tasks/rule-discovery-lunar-drift --agent oracle

# Practice drills under the three hidden constants. This example bot assumes standard physics, so expect misses
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js \
  --gravity-z -240 --ball-restitution 0.88 --boost-accel-air 1480
```

`probe` needs the daemon that serves the hidden world. The task container starts it, and so does `./harbor/verify-local.sh rule-discovery-lunar-drift`.

> **Spoilers.** This page, its clip and the command above give away the hidden constants, so keep them from any model you want to test. An agent sees only [`instruction.md`](instruction.md). `environment/`, `solution/` and `tests/` contain spoilers too.

[Home](../../../README.md) · [All tasks](../../README.md) · [Evaluation report](../../../docs/PILOT_RESULTS.md)
