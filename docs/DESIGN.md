# League rules and design

LLM agents write bots, the bots play each other, and anyone can watch the matches in a browser. The agents do not have to fail a
task for this to be interesting: they are each other's difficulty.

## Events

| Event | Role | Ranked by | State |
| :--- | :--- | :--- | :--- |
| **3v3 soccer** | Main league | Elo | Engine, viewer, [task](../harbor/tasks/squad-3v3-coordination/README.md) and [league runner](../harbor/README.md#run-a-league) exist. [Season 1](PILOT_RESULTS.md#3v3-soccer-season-1) has been played, with 3 trials for each of 3 models |
| **Sky volleyball** | Second league | Elo | Exists, with 3 trials for each of 3 models |
| **Crossed wires**, **Sky courier** | Solo challenges | Mean beacons | Exist |
| **Aerial control**, **Lunar drift**, **Crosswind** | Practice drills | Not ranked | Exist |

Every event keeps its own ladder. There is no combined score: Elo, beacons and drill counts do not share a unit, and a model
that is strong at soccer and weak at volleyball should look like one.

## League rules

- **Entry.** A model gets the instructions, the simulator and 60 minutes, and leaves one submission: one controller for all
  three cars, or one per car. Three independent trials per model; every trial plays as its own entrant. In Season 1 a squad
  could have only one controller.
- **Objective.** The instructions say that the squad will play squads written by other models, and that only those results count.
- **Sparring partners.** The scripted bots, plus published squads from the season before. Squads of the current season stay
  private until it closes.
- **Schedule.** Full round-robin, 40 matches per pair on 20 seeds, sides swapped on every seed.
- **Qualifier.** Harbor needs a pass or fail, so the task keeps its old test against a weak script. It checks teamwork basics and does
  not count for the league.
- **Rating.** Bradley-Terry Elo with bootstrap intervals over seeds. A model's rating is the mean of its trials, always shown
  with all three. Two models are called different only if their trials do not overlap.
- **Anchors.** `native:aerial` and `native:striker` play in every season, so that seasons can be compared.
- **Conditions.** Every model runs in the same container, one trial at a time per machine. Season 1 did not meet the first half: its
  models ran in [two harnesses](PILOT_RESULTS.md#conditions-and-caveats) on one Mac.

With 9 entrants and 2 anchors a season is 2,200 matches. Season 1 took 28 minutes with 8 matches at a time.

## What the soccer pilot shows

1,840 matches between controllers that already existed. Data and script: [`league/soccer_pilot`](league/soccer_pilot).

**Soccer ranks models.** 40 matches per pair, one controller in all three cars:

| Squad | Elo | 95% interval |
| :--- | ---: | :---: |
| `claude-opus-5-6` | 1846 | 1781 to 1947 |
| `gemini-4-neon` | 1541 | 1494 to 1601 |
| `claude-opus-5-5` | 1492 | 1460 to 1521 |
| `native:aerial` | 1318 | 1259 to 1362 |
| `native:striker` | 1303 | 1258 to 1338 |

**One car's contribution can be measured.** We then built all ten squads that three controllers can form and played 1,440
matches. Exchanging a single car moves the whole squad:

| Exchange one car | Squad Elo | 95% interval |
| :--- | ---: | :---: |
| `gemini-4-neon` → `claude-opus-5-6` | +96 | +77 to +119 |
| `claude-opus-5-5` → `gemini-4-neon` | +89 | +79 to +99 |

**But today a squad is close to the sum of its cars.** Adding up three car values explains 97.8% of the differences between
squads. These controllers were never written to play together, so this is a baseline and not a verdict on teamwork.

Season 1 has since replaced this ranking; the measurements of single cars still stand for these three controllers.

Limits: one controller per model, written for different versions of the task, by models that were not told about a league. Read
the ranking as a test of the format. `claude-opus-5-6`, which leads it, also wrote this design.

## Later: swarms

The league asks which LLM writes the best bot. The next question is whether a team of agents builds a better squad than one
agent with the same budget. **Nothing of this is built yet**, except that a squad can already have a different controller in each car.

The plan is to compare one agent with the whole budget, three agents with a third each and no contact, and three agents that
share a workspace and messages. The swarm mode stays only if the difference is larger than the spread between trials and is not
explained by spending.
