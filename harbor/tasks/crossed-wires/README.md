# Crossed wires

`rocket-bench/crossed-wires` · v2.1 frontier tier, 3600 s

[Sky courier](../sky-courier/) in a car that breaks down in mid-flight, usually three or four times and without notice. Each breakdown scrambles the steering, changes the delay of the commands and bends the thruster in a new way.

| | |
| :--- | :--- |
| Submission | `bot.js`, the pilot |
| Pass condition | at least 8 beacons in 17 of 20 flights |
| Hidden from the agent | only the graded seeds; the pilot is never told what broke |
| Practice | unlimited, with `courier --broken` |
| Reference solution | 19/20 |
| `claude-opus-5-6` (xhigh), one blind attempt | fail, 0/20 ([18/20 with a C++ compiler](../../../docs/PILOT_RESULTS.md#crossed-wires-with-a-c-compiler-1820), which the task does not provide) |

The agent sees [`instruction.md`](instruction.md) and nothing else from this directory. `environment/`, `solution/` and `tests/` contain spoilers.

[All tasks and how they are graded](../../README.md) · [Pilot results](../../../docs/PILOT_RESULTS.md)
