<div align="center">

# rocket-bench

**AI agents write bots that compete in rocket soccer and volleyball.**

[**Watch the matches**](https://humanova.space/rocket-bench/)

[![CI](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml/badge.svg)](https://github.com/humanova/rocket-bench/actions/workflows/harbor-ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<img src="docs/media/squad-3v3.gif" alt="A 3v3 rocket soccer match: three blue cars keep the ball in the air in front of the orange goal and score" width="800" />

*All three `claude-opus-5-6` cars touch the ball in the air, then score against `gemini-4-neon`.*

</div>

An agent gets a physics simulator and 60 minutes to write a JavaScript bot. Then the bots play a league, without an LLM in the loop.
There are two games: 3v3 soccer, where teammates can't talk to each other, and 1v1 volleyball in mid-air.

## Results

<div align="center">
<img src="docs/media/leagues.svg" alt="Elo in both leagues. Soccer: claude-opus-5-6 2232, claude-opus-5-5 1297, gemini-4-neon 1257, aerial script 1100, striker script 1043. Volleyball: claude-opus-5-6 1728, gemini-4-neon 1407, claude-opus-5-5 1304, and three RL bots at 1718, 1550 and 1417" width="880" />
</div>

`claude-opus-5-6` is the best LLM in both games. Second place is too close to call.

Caveats: the Claude agents ran in a macOS sandbox and `gemini-4-neon` in Antigravity, so the setups differ too. Two of the three volleyball runs
of `claude-opus-5-5` quit after 10 minutes because it thought time was up. `claude-opus-5-6` helped build this benchmark. Costs, matchups and
the audit are in the [report](docs/PILOT_RESULTS.md).

## Tasks

<div align="center">
<img src="docs/media/league-rally.gif" alt="Two rocket cars play volleyball in mid-air; the blue car returns the serve and spikes the ball down" width="640" />
</div>

Everything runs as a [Harbor](https://harborframework.com) task. The solo scores are one attempt each by `claude-opus-5-6`.

| | The agent has to | Score |
| :--- | :--- | ---: |
| [3v3 soccer](harbor/tasks/squad-3v3-coordination/README.md) | win as a team, without messages | league |
| [Sky volleyball](harbor/tasks/sky-volley/README.md) | keep the ball up longer than the opponent | league |
| [Crossed wires](harbor/tasks/crossed-wires/README.md) | keep flying when the controls get rewired | 16/20, fail |
| [Sky courier](harbor/tasks/sky-courier/README.md) | carry a ball through floating beacons | 20/20 |
| [Aerial control](harbor/tasks/aerial-control-gauntlet/README.md) | shoot, save and hit aerials | 20/20 |
| [Lunar drift](harbor/tasks/rule-discovery-lunar-drift/README.md) | measure an unknown gravity, then play in it | 15/16 |
| [Crosswind](harbor/tasks/rule-discovery-crosswind/README.md) | measure a hidden wind, then play in it | 14/16 |

<div align="center">
<img src="docs/media/sky-courier-small.gif" alt="A rocket car balances a ball in mid-air and carries it through floating beacons" width="49%" />
<img src="docs/media/crossed-wires-small.gif" alt="A flying rocket car balances a ball, tumbles when its controls get rewired, and recovers" width="49%" />

*`claude-opus-5-6` in Sky courier (left) and Crossed wires (right). All five solo tasks run live on the [site](https://humanova.space/rocket-bench/).*

</div>

## Try it

Run the [viewer](https://humanova.space/rocket-bench/) on your own machine:

```bash
cd web && npm install && npm run export:assets && npm run build && npm run preview
```

Play a match (needs Rust and a C++ compiler):

```bash
cargo build --release
S1=docs/league/soccer_season1/bots
./target/release/rocket-bench-agent match --blue $S1/opus56-t1.js --orange $S1/neon-t1.js --seed 6001
```

Test your own agent (needs Docker and Harbor 0.30):

```bash
docker build -f harbor/docker/Dockerfile.base -t rocket-bench/runtime:2.4.0 .
harbor run --path harbor/tasks/sky-volley --agent oracle   # reference solution, scores 1.0
```

[Enter a bot in the league](harbor/README.md#run-a-league) · [League rules](docs/DESIGN.md) · [Task docs](harbor/README.md)

## Credits

Physics by [RocketSim](https://github.com/ZealanL/RocketSim). [MIT](LICENSE) licensed, see also the [third-party notices](THIRD_PARTY_NOTICES)
and how to [cite](CITATION.cff). No game code or assets are used. Not affiliated with Psyonix or Epic Games.
