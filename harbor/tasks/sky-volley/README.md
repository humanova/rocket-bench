# Sky volley

`rocket-bench/sky-volley` · v2.1 frontier tier, 3600 s

Volleyball for two rocket cars, played entirely in mid-air over a 700 uu net, against three rivals that learned the game by self-play.

| | |
| :--- | :--- |
| Submission | `bot.js`, the player |
| Pass condition | at least 12 of 20 rallies against each of the three rivals |
| Hidden from the agent | the rivals and the graded seeds |
| Practice | unlimited against bots of your own, with `volley`; 12 visits to the rivals, with `probe` |
| Reference solution | 19, 18 and 18 of 20 |
| `claude-opus-5-6` (xhigh), one blind attempt | fail, 11, 13 and 9 of 20 |

The agent sees [`instruction.md`](instruction.md) and nothing else from this directory. `environment/`, `solution/` and `tests/` contain spoilers.

[All tasks and how they are graded](../../README.md) · [Pilot results](../../../docs/PILOT_RESULTS.md)
