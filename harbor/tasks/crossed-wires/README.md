# Crossed wires

`rocket-bench/crossed-wires` · Adaptive Control track, open · 60 minutes

<div align="center">

<img src="../../../docs/media/crossed-wires.gif" alt="Close-up of a flying rocket car balancing a ball in mid-air, tumbling when its wiring breaks, and recovering through a floating beacon" width="760" />

*A blind `claude-opus-5-6` bot clears Beacon 8 on graded seed `8121946055225715`, tumbles when an unannounced breakdown scrambles the controls at `t = 29.53 s`, then recovers mid-air to clear Beacon 9 (10 beacons total).*

</div>

[Sky courier](../sky-courier/README.md) in a car that breaks in mid-flight, usually three or four times. Each breakdown scrambles the steering, delays the commands by up to two steps and bends the thruster by 5 to 15 degrees. Nobody tells the pilot: it has to notice from the way the car moves, work out what changed, and catch a ball that is already falling.

## At a glance

| | |
| :--- | :--- |
| Submission | `bot.js`, the pilot |
| Pass mark | at least 8 beacons in 17 of 20 flights of 45 seconds |
| Also reported | mean beacons per flight |
| Hidden from the agent | only the graded seeds; the bot is never told what broke |
| Practice | unlimited with `courier --broken`, which reports the true faults afterwards |
| Reference solution | 19 of 20 flights, 13.5 beacons on average |

## Pilot results

Both by `claude-opus-5-6` (xhigh), one attempt each, without a compiler:

| Attempt | Flights passed | Mean beacons | Result | Time | Cost |
| :--- | ---: | ---: | :--- | ---: | ---: |
| Blind | **16 of 20** | 7.9 | fail, one flight short | 58 min | $6.27 |
| With hints | 20 of 20 | 13.6 | pass | 55 min | $6.08 |

The [hinted run](../../../docs/PILOT_RESULTS.md#solvability-controls-hinted-no-compiler) shows that the task can be solved within the hour. No blind attempt without a compiler has passed yet. Attempts on an earlier draft, including one that had a C++ compiler and passed, are in the [archive](../../../docs/ARCHIVE.md#v21-previous-spec-claude-opus-5-6-03).

## Try it

From the repository root. The first command needs Docker and the [base image](../../README.md#run-with-harbor), the second `cargo build --release`:

```bash
# Grade the reference solution in the task containers, expect 1.0
harbor run --path harbor/tasks/crossed-wires --agent oracle

# Fly the reference pilot, or swap in your own bot.js. Without --broken, the car stays healthy
./target/release/rocket-bench-agent courier --broken --bot harbor/tasks/crossed-wires/solution/pilot.js --seeds 1-5
```

> **Spoilers.** An agent sees only [`instruction.md`](instruction.md). `solution/` and `tests/` give away the reference and the graded seeds.

[Home](../../../README.md) · [All tasks](../../README.md) · [Evaluation report](../../../docs/PILOT_RESULTS.md)
