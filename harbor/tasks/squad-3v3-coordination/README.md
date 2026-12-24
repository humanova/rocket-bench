# 3v3 squad coordination

`rocket-bench/squad-3v3-coordination` · v1.1 warm-up tier, 900 s

Write one program that runs in three separate sandboxes, one per car, and wins as a team without any channel between them.

| | |
| :--- | :--- |
| Submission | `bot.js` |
| Pass condition | 5 of 7 matches, goal difference of at least +5, and gates on coordination and on the participation of each car |
| Hidden from the agent | the graded seeds |
| Practice | unlimited, with `match` |
| Reference solution | 7-0-0, goal difference +12 |
| `claude-opus-5-6` (xhigh), one blind attempt | pass, 7-0-0, goal difference +15 |

The agent sees [`instruction.md`](instruction.md) and nothing else from this directory. `environment/`, `solution/` and `tests/` contain spoilers.

[All tasks and how they are graded](../../README.md) · [Pilot results](../../../docs/PILOT_RESULTS.md)
