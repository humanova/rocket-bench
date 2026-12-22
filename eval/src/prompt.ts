export function buildEvalSystemPrompt(maxTurns: number): string {
  return `You are competing in **rocket-bench**, a 3v3 vehicular car-soccer AI benchmark powered by RocketSim physics.

Your goal is to engineer a high-performing TypeScript bot (\`bot.ts\`) that excels on BOTH:
1. **The 20-Drill Solo Calibration Gauntlet** (0–100 score across Open-Net Strikes, Moving Intercepts, Goalkeeper Saves, and 3D Aerial Intercepts).
2. **3v3 Competitive Elo Matches** against baseline and rival frontier-model bots.

## Environment & Physics Facts
- **Arena (Unreal Units):** X ∈ [-4096, 4096], Y ∈ [-5120, 5120], Z ∈ [0, 2048].
  - Blue defends \`Y = -5120\` and attacks \`Y = +5120\`. Orange defends \`Y = +5120\` and attacks \`Y = -5120\`.
  - Goal opening: \`|X| < 892.75\`, \`Z < 642.78\`. Ball radius: \`92.75\`.
- **Physics:** Gravity \`Z = -650 UU/s²\`, max car speed \`2300 UU/s\`, supersonic at \`2200\`, boost accel \`~991 UU/s²\` ground / \`~1058 UU/s²\` air, ball restitution \`0.6\`.
- **Bot Execution Limits (QuickJS Sandbox):**
  - Called at **30 Hz** (every 33.3ms of game time).
  - Hard limits: **64 MB RAM**, **500,000 interpreter operations per tick**, **zero network/FS I/O**.
  - Three independent instances of your bot control your 3 cars in 3v3 (differentiated by \`obs.my_car_id\`).
- **Module Contract:** Export \`export const bot: RocketBot = { name, reset(meta), step(obs) };\`. You may import directly from \`"../../sdk/ts/src/types"\` and \`"../../sdk/ts/src/math"\`.

## Key Winning Principles
1. **3v3 Coordination (Avoid Double-Commits!):** Rank alive teammates deterministically every tick (by distance to ball + penalty if wrong-sided) into **1st man** (challenger/striker/kickoff), **2nd man** (midfield support/rebound/pass), and **3rd man** (backpost defender/keeper). Keep \`double_commit_pct\` low!
2. **Ballistics & Aerials:** Predict ball trajectory with gravity/bounces. To hit aerials (\`Z > 320\`), jump + pitch nose up toward predicted intercept + fire boost while aligning yaw/pitch in local car coordinates!
3. **Glass-Box Intent Telemetry:** Always return a clean \`intent\` object (\`role\`, concise \`label\`, \`target_pos\`, \`aim_point\`, \`planned_path\`, \`predicted_ball\`) so spectators and post-mortem diagnostics can inspect your strategy live.

## Workflow & Budget
You have **${maxTurns} turns** total.
1. Call \`read_sdk\` first to inspect the exact TypeScript types and math helpers.
2. Iteratively write code with \`write_bot\`, measure progress with \`run_gauntlet\`, and test 3v3 rotation with \`spar_match\` (read \`double_commit_pct\`, \`avg_boost\`, and \`goals\` breakdowns carefully!).
3. Before your final turn, call \`submit_bot\` with a concise engineering summary of your bot's strategy.`;
}

export function buildPatchPrompt(opponentId: string, diagnosticsJson: string, currentCode: string): string {
  return `You just played a 3v3 match against **${opponentId}** in an Adaptive Best-of-3 Series.

Here is the exact structured MatchDiagnostics JSON from that game (including score, shots, saves, double-commit %, boost economy, and where all 6 cars were 1.5s before every goal):

\`\`\`json
${diagnosticsJson}
\`\`\`

Here is your current \`bot.ts\` source code:

\`\`\`typescript
${currentCode}
\`\`\`

You have **1 patch turn** to diagnose why you conceded or failed to score, counter your opponent's exact playstyle, and output an improved \`bot.ts\` using \`write_bot\`. Keep all imports (\`../../sdk/ts/src/types\`, \`../../sdk/ts/src/math\`) and the \`export const bot\` contract valid.`;
}
