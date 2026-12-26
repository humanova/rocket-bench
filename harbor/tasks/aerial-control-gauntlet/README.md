# Aerial control gauntlet

`rocket-bench/aerial-control-gauntlet` · Calibration track, solved · 15 minutes

<div align="center">

<img src="../../../docs/media/aerial-control-gauntlet.gif" alt="A blue rocket car drives off, takes off and strikes a falling ball in mid-air" width="760" />

*A blind `claude-opus-5-6` bot takes off from midfield, flies to z = 479 uu and strikes the ball in mid-air. This is a practice drill under standard physics.*

</div>

One controller has to handle four different jobs: shoot at an open net, meet a moving ball, save shots and hit the ball in the air. It is never told which drill it is in, so it has to read the situation from positions and speeds alone. The physics are standard and nothing about them is hidden, which makes this the best task to start with.

## At a glance

| | |
| :--- | :--- |
| Submission | `bot.js` |
| Pass mark | 17 of 20 drills, and at least 4 of 5 each in open net, saves and aerials |
| Hidden from the agent | the graded drills |
| Practice | unlimited with `simulate`, including 12 pass/fail practice drills |
| Reference solution | 19 of 20 |

## Pilot results

| Model | Drills passed | Result | Time | Cost |
| :--- | ---: | :--- | ---: | ---: |
| `claude-opus-5-6` (xhigh), one blind attempt | **20 of 20** | pass | 12 min | $1.86 |

The run used an [earlier wording of the instructions](../../../docs/PILOT_RESULTS.md#methodology-isolation-and-caveats), with the same drills and pass mark. [All results](../../../docs/PILOT_RESULTS.md#full-7-task-benchmark-matrix)

## Try it

From the repository root. The first command needs Docker and the [base image](../../README.md#run-with-harbor), the others `cargo build --release`:

```bash
# Grade the reference solution in the task containers, expect 1.0
harbor run --path harbor/tasks/aerial-control-gauntlet --agent oracle

# Run all 12 practice drills with an example bot, or swap in your own bot.js
./target/release/rocket-bench-agent simulate --practice all --bot bots/pro-air-striker/dist/bot.js
# Only the aerial drills
./target/release/rocket-bench-agent simulate --practice aerial --bot bots/pro-air-striker/dist/bot.js
```

> **Spoilers.** An agent sees only [`instruction.md`](instruction.md). `solution/` and `tests/` give away the reference and the graded drills.

[Home](../../../README.md) · [All tasks](../../README.md) · [Evaluation report](../../../docs/PILOT_RESULTS.md)
