const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Model ids inside a text, as people write them: `claude-opus-5-6` -> `Claude Opus 5.6`. Data and links keep the ids. */
export const readable = (text: string) =>
  text
    .replace(
      /\b(claude-)?(opus|sonnet|haiku|fable)-(\d+)-(\d+)\b/g,
      (_, maker, family, major, minor) => `${maker ? "Claude " : ""}${capital(family)} ${major}.${minor}`
    )
    .replace(/\bgemini-(\d+)-neon(-xhigh)?\b/g, "Gemini $1 Neon");

/** League squads are filed under short run ids such as `opus56-t1`. */
const RUN_MODEL: Record<string, string> = { opus56: "claude-opus-5-6", opus55: "claude-opus-5-5", neon: "gemini-4-neon" };

/** A bot id as a name: `js:opus56-t1` -> `Claude Opus 5.6`, `pro-air-striker` -> `Pro air striker`. */
export function botName(id: string): string {
  const short = id.replace(/^\w+:/, "");
  const name = readable(RUN_MODEL[short.replace(/-t\d+$/, "")] ?? short);
  return /^[a-z][a-z0-9_-]*$/.test(name) ? capital(name.replace(/[_-]+/g, " ")) : name;
}
