# Sky courier

`rocket-bench/sky-courier` · v2.2.0 graduated control diagnostic, 3600 s

Fly a rocket car, balance a ball on it in mid-air, and carry the ball through a chain of beacons for 45 seconds. If the ball or the car leaves the air box, the flight is over.

| | |
| :--- | :--- |
| Submission | `bot.js`, the pilot |
| Pass condition | at least 10 beacons in 18 of 20 flights |
| Hidden from the agent | only the graded seeds |
| Practice | unlimited, with `courier` |
| Reference solution | 20/20 |
| `claude-opus-5-6` (xhigh), `v2.2.0` | blind: pass, **20/20** (`14.2` mean beacons, 12.7 KB MPC) · hinted (no compiler): pass, **20/20** (`16.8` mean) · `v2.1` blind (confounded): 4/20 |

The agent sees [`instruction.md`](instruction.md) and nothing else from this directory. `environment/`, `solution/` and `tests/` contain spoilers.

[All tasks and how they are graded](../../README.md) · [Pilot results](../../../docs/PILOT_RESULTS.md)
