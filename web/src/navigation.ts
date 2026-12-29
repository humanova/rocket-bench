import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WorkerCommand } from "./sim/simWorker";

export type MenuView = "home" | "matchup" | "gauntlet";

/** What plays on the field, with all it takes to start it again. */
export type Run = { id: string } & (
  | { live: Extract<WorkerCommand, { cmd: "start_showcase" | "start_match" | "start_gauntlet" | "start_task" }> }
  | { replay: string }
  /** A replay from the visitor's disk. It cannot be opened again after a reload. */
  | { file: true }
);

export const SHOWCASE: Run = { id: "showcase", live: { cmd: "start_showcase" } };

/** One screen, which is one step of the browser's Back button. */
export interface Place {
  tab: string;
  entrant: string | null;
  view: MenuView;
  menu: boolean;
  replays: boolean;
  /** Only on the field; behind the menu, whatever ran last goes on. */
  run: Run | null;
}

const FIRST: Place = { tab: "soccer", entrant: null, view: "home", menu: true, replays: false, run: null };

/** Every history entry holds the whole way to it, so that it also works after a reload. */
const KEY = "rocketBench";

const read = (state: unknown): Place[] | null => {
  const trail = (state as Record<string, unknown> | null)?.[KEY];
  return Array.isArray(trail) && trail.length > 0 ? (trail as Place[]) : null;
};

const samePage = (a: Place, b: Place) =>
  a.menu && b.menu && a.replays === b.replays && a.tab === b.tab && a.entrant === b.entrant && a.view === b.view;

export interface Navigation {
  place: Place;
  /** The current place, for callbacks. */
  now: () => Place;
  /** Goes to a new screen; if it is the one before this, that is a step back. */
  open: (next: Partial<Place>) => void;
  /** Tabs lie side by side: Back leads from any of them to the first one, not through all that were looked at. */
  openTab: (tab: string, entrant: string | null) => void;
  /** Changes this screen without a new step. */
  swap: (next: Partial<Place>) => void;
  back: () => void;
  /** Back to the menu page that was left last. */
  toMenu: () => void;
}

export function useNavigation(enabled: boolean): Navigation {
  const [trail, setTrail] = useState<Place[]>(
    () => (enabled && read(window.history.state)) || [enabled ? FIRST : { ...FIRST, menu: false, run: SHOWCASE }]
  );
  const trailRef = useRef(trail);
  const leaving = useRef(0); // Timer of a step back that the browser has not made yet

  const show = useCallback((next: Place[]) => {
    trailRef.current = next;
    setTrail(next);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    window.history.replaceState({ [KEY]: trailRef.current }, "");
    const onPop = (e: PopStateEvent) => {
      window.clearTimeout(leaving.current);
      leaving.current = 0;
      show(read(e.state) ?? [FIRST]);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.clearTimeout(leaving.current);
      leaving.current = 0;
    };
  }, [enabled, show]);

  return useMemo(() => {
    const now = () => trailRef.current[trailRef.current.length - 1];

    const replace = (next: Place[]) => {
      if (enabled) window.history.replaceState({ [KEY]: next }, "");
      show(next);
    };

    // The browser steps back a moment later. Until then a second click must not take another step.
    const backTo = (index: number) => {
      const steps = trailRef.current.length - 1 - index;
      if (index < 0 || steps <= 0 || leaving.current) return;
      const target = trailRef.current.slice(0, index + 1);
      leaving.current = window.setTimeout(() => {
        leaving.current = 0;
        replace(target);
      }, 1000);
      window.history.go(-steps);
    };

    const back = () => backTo(trailRef.current.length - 2);

    const open = (next: Partial<Place>) => {
      if (leaving.current) return;
      const place = { ...now(), ...next };
      const before = trailRef.current[trailRef.current.length - 2];
      if (samePage(place, now())) return;
      if (before && samePage(place, before)) return back();
      const longer = [...trailRef.current, place];
      if (enabled) window.history.pushState({ [KEY]: longer }, "");
      show(longer);
    };

    const swap = (next: Partial<Place>) => {
      if (!leaving.current) replace([...trailRef.current.slice(0, -1), { ...now(), ...next }]);
    };

    return {
      now,
      open,
      swap,
      back,
      openTab: (tab, entrant) => {
        const next = { tab, entrant };
        const before = trailRef.current[trailRef.current.length - 2];
        const known = before && samePage({ ...now(), ...next }, before);
        if (tab !== now().tab && before && !known) swap(next);
        else open(next);
      },
      toMenu: () => {
        for (let i = trailRef.current.length - 1; i >= 0; i--) {
          if (trailRef.current[i].menu && !trailRef.current[i].replays) return backTo(i);
        }
      },
      place: trail[trail.length - 1],
    };
  }, [enabled, show, trail]);
}
