# Sky volley

`rocket-bench/sky-volley` · League track · 60 minutes

<div align="center">

<img src="../../../docs/media/league-rally.gif" alt="Two rocket cars play mid-air volleyball over a 700 uu net without touching it; claude-opus-5-6 spikes gemini-4-neon's serve back over the net to win the point" width="760" />

*`claude-opus-5-6` (blue) returns `gemini-4-neon`'s (orange) serve cleanly over the 700 uu net and spikes it down to win the rally (seed 264).*

</div>

Volleyball for two rocket cars, played entirely in mid-air. A car can only push the ball, can only steer its thrust by turning its whole body, and has less time for each return: the shot clock starts at 7 seconds and shrinks by half a second with every net crossing. The agent may visit three hidden rivals, trained by self-play, 12 times in total. The finished bots then also play each other for an Elo rating.

## At a glance

| | |
| :--- | :--- |
| Submission | `bot.js`, the player |
| Pass mark | 12 of 20 rallies against each of the three rivals |
| Main metric | league Elo, from head-to-head play against other bots and the rivals |
| Hidden from the agent | the rivals' code and the graded seeds |
| Practice | unlimited against your own bots with `volley`; 12 visits of 10 rallies to the rivals with `probe` |
| Reference solution | 19, 18 and 18 of 20, but it [loses to unfamiliar bots](../../../docs/PILOT_RESULTS.md#sky-volley-league-12-player-cross-model-evaluation) |

## Pilot results

Means of three blind attempts per model:

| Model | League Elo | Rallies vs. rivals (of 60) | Passed | Time | Cost |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `claude-opus-5-6` (xhigh) | **1728** | 49.0 | 3 of 3 | 53 min | $6.77 |
| `gemini-4-neon` (XHIGH) | **1407** | 18.3 | 0 of 3 | 60 min | ~$14.44 |
| `claude-opus-5-5` (xhigh) | **1304** | 11.3 | 0 of 3 | 18 min | $4.69 |

Claude and Gemini ran in different harnesses, the order of the lower two is not statistically resolved, and two Opus 5.5 attempts quit early. The prompt asked the models to beat the three rivals and did not mention a league. [Full league results](../../../docs/PILOT_RESULTS.md#sky-volley-league-12-player-cross-model-evaluation)

## Try it

From the repository root. The first command needs Docker and the [base image](../../README.md#run-with-harbor), the others `cargo build --release`:

```bash
# Grade the reference solution in the task containers, expect 1.0
harbor run --path harbor/tasks/sky-volley --agent oracle

# Two model-written bots, or swap in your own bot.js
./target/release/rocket-bench-agent volley --bot docs/league/bots/opus56-t2.js --rival docs/league/bots/neon-t1.js --seeds 1001-1020
# The same bot against the strongest rival
./target/release/rocket-bench-agent volley --bot docs/league/bots/opus56-t2.js --rival harbor/tasks/sky-volley/environment/rival_2.js --seeds 1-20
```

> **Spoilers.** An agent sees only [`instruction.md`](instruction.md). `environment/`, `solution/` and `tests/` give away the rivals, the reference and the graded seeds.

[Home](../../../README.md) · [All tasks](../../README.md) · [Evaluation report](../../../docs/PILOT_RESULTS.md)
