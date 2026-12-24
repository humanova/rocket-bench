# Rule discovery: Crosswind

`rocket-bench/rule-discovery-crosswind` · v1.1 warm-up tier, 900 s

Gravity has a sideways part and the air is thick, so shots curve and die. Find the new constants with a limited number of experiments, then write a controller that makes up for them.

| | |
| :--- | :--- |
| Submission | `bot.js` and `physics_report.json` |
| Pass condition | all 3 constants within tolerance, 12 of 16 unseen drills, half of every category |
| Hidden from the agent | the constants and the graded drills |
| Practice | unlimited under physics of your choice, with `simulate`; 12 experiments in the hidden world, with `probe` |
| Reference solution | 16/16 with 5 of 12 experiments |
| `claude-opus-5-6` (xhigh), one blind attempt | pass, 14/16 with 8 of 12 experiments |

The agent sees [`instruction.md`](instruction.md) and nothing else from this directory. `environment/`, `solution/` and `tests/` contain spoilers.

[All tasks and how they are graded](../../README.md) · [Pilot results](../../../docs/PILOT_RESULTS.md)
