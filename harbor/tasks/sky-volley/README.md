# Sky volley

`rocket-bench/sky-volley` · v2.2.0 league benchmark, 3600 s

Volleyball for two rocket cars, played entirely in mid-air over a 700 uu net, against three rivals that learned the game by self-play.

| | |
| :--- | :--- |
| Submission | `bot.js`, the player |
| Fixed-rival pass condition | at least 12 of 20 rallies against each of the three rivals (league Elo is the primary continuous metric) |
| Hidden from the agent | the rivals and the graded seeds |
| Practice | unlimited against bots of your own, with `volley`; 12 visits to the rivals, with `probe` |
| Reference solution | 19, 18 and 18 of 20 *(overfits fixed rivals in head-to-head play)* |
| `v2.2.0` 12-player league (3 blind trials/model) | `claude-opus-5-6`: **1728 Elo** (3/3 pass, 49/60 mean) · `gemini-4-neon`: **1407 Elo** (0/3, 18.3/60) · `claude-opus-5-5`: **1304 Elo** (0/3, 11.3/60) |

The agent sees [`instruction.md`](instruction.md) and nothing else from this directory. `environment/`, `solution/` and `tests/` contain spoilers.

[All tasks and how they are graded](../../README.md) · [Pilot results](../../../docs/PILOT_RESULTS.md)
