# Crossed wires

`rocket-bench/crossed-wires` · v2.2.0 continuous adaptive track, 3600 s

[Sky courier](../sky-courier/) in a car that breaks down in mid-flight, usually three or four times and without notice. Each breakdown scrambles the steering, changes the delay of the commands and bends the thruster in a new way.

| | |
| :--- | :--- |
| Submission | `bot.js`, the pilot |
| Pass condition | at least 8 beacons in 17 of 20 flights |
| Hidden from the agent | only the graded seeds; the pilot is never told what broke |
| Practice | unlimited, with `courier --broken` |
| Reference solution | 19/20 |
| `claude-opus-5-6` (xhigh), `v2.2.0` | blind: fail, **16/20** (`7.9` mean beacons) · hinted (no compiler, `NW=2`): pass, **20/20** (`13.6` mean) · `v2.1` with C++ compiler: [18/20](../../../docs/PILOT_RESULTS.md#crossed-wires-with-a-c-compiler-v21-control-1820) |

The agent sees [`instruction.md`](instruction.md) and nothing else from this directory. `environment/`, `solution/` and `tests/` contain spoilers.

[All tasks and how they are graded](../../README.md) · [Pilot results](../../../docs/PILOT_RESULTS.md)
