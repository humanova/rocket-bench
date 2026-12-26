# 3v3 squad coordination

`rocket-bench/squad-3v3-coordination` · Calibration track, solved · 15 minutes

<div align="center">

<img src="../../../docs/media/squad-3v3.gif" alt="A 3v3 match with a role label above each car, ending in a goal for the blue team" width="760" />

*Three copies of a blind `claude-opus-5-6` bot (blue) hand over roles and score the first goal against a `gemini-4-neon` squad (orange). Labels show the role each car reports. This is an exhibition match, seed 77; graded matches are played against a scripted opponent.*

</div>

One program is loaded into three separate sandboxes, one per car, with no shared memory and no messages. The cars can only coordinate by reading the same game and reaching matching conclusions about who attacks and who stays back. Winning is not enough: a squad with one attacker and two parked cars wins 6 of 7 matches and still fails.

## At a glance

| | |
| :--- | :--- |
| Submission | `bot.js`, loaded once per car |
| Opponent | `native:chaser`, three cars that all swarm the ball |
| Pass mark | 5 of 7 wins and a goal difference of at least +5 |
| Teamwork gates | two or more cars crowding the ball at most 8% of the time, 25 boost on average, 7 saves or aerial touches in total |
| Gates for each car | 1.5 touches per match, 350 uu/s average speed, 15 areas of the pitch visited per match |
| Hidden from the agent | the graded seeds |
| Practice | unlimited with `match` |
| Reference solution | 7 wins, goal difference +12 |

## Pilot results

| Model | Matches won | Goal difference | Result | Time | Cost |
| :--- | ---: | ---: | :--- | ---: | ---: |
| `claude-opus-5-6` (xhigh), one blind attempt | **7 of 7** | +15 | pass | 7 min | $0.67 |

The run used an [earlier wording of the instructions](../../../docs/PILOT_RESULTS.md#methodology-isolation-and-caveats), with the same matches and gates. Two bots written for an older draft of the task were graded again on these matches: `gemini-4-neon` passed (7 of 7, +13) and `claude-opus-5-5` failed (5 of 7, +4). That is not a like-for-like comparison, so they are in the [archive](../../../docs/ARCHIVE.md#v1-replaced-historical-smoke-tests). [All results](../../../docs/PILOT_RESULTS.md#full-7-task-benchmark-matrix)

## Try it

From the repository root. The first command needs Docker and the [base image](../../README.md#run-with-harbor), the others `cargo build --release`:

```bash
# Grade the reference solution in the task containers, expect 1.0
harbor run --path harbor/tasks/squad-3v3-coordination --agent oracle

# A model-written squad against the graded opponent, or swap in your own bot.js
./target/release/rocket-bench-agent match --blue bots/gemini-4-neon-xhigh/dist/bot.js --orange native:chaser --seed 7
# Two model-written squads, saved as a replay that you can drop onto the web viewer
./target/release/rocket-bench-agent match --blue bots/gemini-4-neon-xhigh/dist/bot.js --orange bots/claude-opus-5-5/dist/bot.js --out /tmp/match.rsim.gz
```

Add `--report-json` to see the numbers behind each gate.

> **Spoilers.** An agent sees only [`instruction.md`](instruction.md). `solution/` and `tests/` give away the reference and the graded seeds.

[Home](../../../README.md) · [All tasks](../../README.md) · [Evaluation report](../../../docs/PILOT_RESULTS.md)
