import type { PhysicsProfile } from "./types";

export type SoloTaskId = "sky-courier" | "crossed-wires" | "aerial-control" | "lunar-drift" | "crosswind";

/** A Harbor task for a single car, simulated live with the bot that its best solver wrote. */
export interface SoloTask {
  id: SoloTaskId;
  name: string;
  about: string;
  /** What the bot scored in the real test. */
  score: string;
  /** A flight through beacons, or a set of drills in one physics world. */
  run: { kind: "courier"; broken: boolean } | { kind: "drills"; set: "gauntlet" | "practice"; physics: PhysicsProfile };
}

export const SOLO_TASK_BOT = "claude-opus-5-6";
/** Bundles live in web/public/bots/tasks, one per task. */
export const soloTaskBundle = (id: SoloTaskId) => `/bots/tasks/${id}.js`;

export const SOLO_TASKS: SoloTask[] = [
  {
    id: "sky-courier",
    name: "Sky courier",
    about: "Carry a ball through floating beacons",
    score: "20/20",
    run: { kind: "courier", broken: false },
  },
  {
    id: "crossed-wires",
    name: "Crossed wires",
    about: "Keep flying when the controls get rewired",
    score: "16/20",
    run: { kind: "courier", broken: true },
  },
  {
    id: "aerial-control",
    name: "Aerial control",
    about: "Shoot, save and hit aerials",
    score: "20/20",
    run: { kind: "drills", set: "gauntlet", physics: "standard" },
  },
  {
    id: "lunar-drift",
    name: "Lunar drift",
    about: "Play in low gravity after measuring it",
    score: "15/16",
    run: { kind: "drills", set: "practice", physics: "lunar_drift" },
  },
  {
    id: "crosswind",
    name: "Crosswind",
    about: "Play in a strong wind after measuring it",
    score: "14/16",
    run: { kind: "drills", set: "practice", physics: "crosswind_gale" },
  },
];
