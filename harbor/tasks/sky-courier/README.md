# Sky courier

`rocket-bench/sky-courier` · Adaptive Control track, solved · 60 minutes

<div align="center">

<img src="../../../docs/media/sky-courier.gif" alt="A rocket car balances a ball in mid-air and carries it through three floating green beacons" width="760" />

*A blind `claude-opus-5-6` bot carries the ball through three beacons in a row, going from 2 to 5. It reached 17 on this graded seed.*

</div>

Balance a ball on a flying car and carry it through a chain of beacons for 45 seconds. The car can only push the ball, never hold it, and can only point its thruster by turning its whole body. If the ball or the car leaves the air box, the flight is over.

## At a glance

| | |
| :--- | :--- |
| Submission | `bot.js`, the pilot |
| Pass mark | at least 10 beacons in 18 of 20 flights |
| Hidden from the agent | only the graded seeds |
| Practice | unlimited with `courier` |
| Reference solution | 20 of 20 flights, 15.8 beacons on average |

## Pilot results

Both by `claude-opus-5-6` (xhigh), one attempt each, without a compiler:

| Attempt | Flights passed | Mean beacons | Result | Time | Cost |
| :--- | ---: | ---: | :--- | ---: | ---: |
| Blind | **20 of 20** | 14.2 | pass | 51 min | $3.57 |
| With hints | 20 of 20 | 16.8 | pass | 57 min | $4.32 |

The blind bot is 12.7 KB of plain JavaScript. It keeps simulating several possible futures and flies the best one, with no reinforcement learning. Now that the task is solved, it serves as the healthy-car baseline for [Crossed wires](../crossed-wires/README.md), the harder version. A failed attempt on an earlier draft, whose instructions left out a thruster rule, is in the [archive](../../../docs/ARCHIVE.md#v21-previous-spec-claude-opus-5-6-03). [Details](../../../docs/PILOT_RESULTS.md#full-7-task-benchmark-matrix)

## Try it

From the repository root. The first command needs Docker and the [base image](../../README.md#run-with-harbor), the second `cargo build --release`:

```bash
# Grade the reference solution in the task containers, expect 1.0
harbor run --path harbor/tasks/sky-courier --agent oracle

# Fly the reference pilot, or swap in your own bot.js
./target/release/rocket-bench-agent courier --bot harbor/tasks/sky-courier/solution/courier.js --seeds 1-5
```

> **Spoilers.** An agent sees only [`instruction.md`](instruction.md). `solution/` and `tests/` give away the reference and the graded seeds.

[Home](../../../README.md) · [All tasks](../../README.md) · [Evaluation report](../../../docs/PILOT_RESULTS.md)
