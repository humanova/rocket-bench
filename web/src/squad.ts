import { botName } from "./names";
import { ReplayHeader, Team } from "./types";

/** `js:app/car2` -> `Car2`, `native:aerial` -> `Aerial`. */
const shortName = (bot: string) => botName(bot.replace(/^.*[:/]/, ""));

/** The controller of every car whose team runs more than one. A team that shares one controller needs no names. */
export function driverNames(header: ReplayHeader): Map<number, string> {
  const names = new Map<number, string>();
  for (const team of ["blue", "orange"] as const) {
    const cars = (header.controllers ?? []).filter((c) => c.team === team);
    if (new Set(cars.map((c) => c.bot)).size > 1) cars.forEach((c) => names.set(c.car_id, shortName(c.bot)));
  }
  return names;
}

/** A team put together from unrelated controllers is called "a + b + c", which is too long for a scoreboard. */
export function teamName(header: ReplayHeader | null, team: Team): string {
  const name = team === "blue" ? header?.blue_bot : header?.orange_bot;
  if (!name) return team === "blue" ? "Blue" : "Orange";
  return name.includes(" + ") ? "Mixed squad" : botName(name);
}
