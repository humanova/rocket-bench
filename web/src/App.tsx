import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  Film,
  Gauge,
  Menu,
  Pause,
  Play,
  Radio,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { ArenaScene, CinemaCamPreset, PlanVisibilityMode } from "./scene/ArenaScene";
import { CinemaRecorder } from "./cinema/cinemaRecorder";
import { SoundEngine } from "./audio/SoundEngine";
import { TetheredPlans, TetheredPlansHandle } from "./components/TetheredPlans";
import { MainMenu } from "./components/MainMenu";
import { generateArenaMesh } from "./sim/arenaMesh";
import type { WorkerCommand } from "./sim/simWorker";
import {
  BotCatalogItem,
  CameraMode,
  GauntletLiveState,
  League,
  LeaguePair,
  MatchEvent,
  PhysicsProfile,
  Recording,
  ReplayFile,
  ReplayFrame,
  ReplayHeader,
  Team,
} from "./types";
import { readable } from "./names";
import { driverNames, teamName } from "./squad";
import { SOLO_TASKS, SoloTaskId } from "./soloTasks";
import { MenuView, Run, SHOWCASE, useNavigation } from "./navigation";

/** Tells two runs of the same thing apart. */
const newRunId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Files under web/public, wherever the site is hosted. */
function assetUrl(p: string): string {
  return p.startsWith("http") ? p : `${import.meta.env.BASE_URL}${p.replace(/^\/+/, "")}`;
}

function formatClock(secs: number, isOvertime: boolean): string {
  const s = Math.max(0, Math.ceil(secs));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${isOvertime ? "+" : ""}${m}:${r.toString().padStart(2, "0")}`;
}

async function parseReplayBytes(buf: ArrayBuffer): Promise<ReplayFile> {
  const bytes = new Uint8Array(buf);
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip) {
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const text = await new Response(stream).text();
    return JSON.parse(text) as ReplayFile;
  }
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as ReplayFile;
}

const NEXT_PLAN_MODE: Record<PlanVisibilityMode, PlanVisibilityMode> = {
  auto: "always",
  always: "off",
  off: "auto",
};

const PLAN_LABEL: Record<PlanVisibilityMode, string> = {
  auto: "Plans: Auto",
  always: "Plans: On",
  off: "Plans: Off",
};

/** Scorebug badge suffix and tint per physics world (tints live in styles.css). */
const PHYSICS_BADGE: Record<PhysicsProfile, { suffix: string; tint: string }> = {
  standard: { suffix: "", tint: "" },
  lunar_drift: { suffix: " · LUNAR", tint: "lunar" },
  crosswind_gale: { suffix: " · WIND", tint: "wind" },
};

/** World to show for a match. Worlds the viewer has no look for are drawn as standard. */
function matchPhysics(header: ReplayHeader | null): PhysicsProfile {
  const name = header?.physics_profile;
  return name && name in PHYSICS_BADGE ? (name as PhysicsProfile) : "standard";
}

const DEFAULT_SPEED = 2;
/** A single car flying through beacons: it has a count, but no opponent. */
const isFlight = (header: ReplayHeader | null) => header?.mode === "courier" || header?.mode === "crossed_wires";
const modeName = (header: ReplayHeader | null) =>
  header?.mode === "courier" ? "Sky courier" : header?.mode === "crossed_wires" ? "Crossed wires" : header?.mode === "Gauntlet" ? "Drills" : (header?.mode ?? "3v3");
/** Rallies last a few seconds, too short to follow at double speed. Balancing a ball looks frantic at it. */
const defaultSpeed = (header: ReplayHeader) => (header.mode === "volley" || isFlight(header) ? 1 : DEFAULT_SPEED);
const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4] as const;

const NEXT_MANUAL_CAM: Record<CameraMode, Exclude<CameraMode, "auto">> = {
  auto: "blue",
  blue: "orange",
  orange: "free",
  free: "blue",
};

function formatSpeed(s: number): string {
  return `${Number.isInteger(s) ? s : s}x`;
}

function formatCategory(cat: string): string {
  if (cat === "open_net") return "OPEN-NET";
  if (cat === "moving_intercept") return "MOVING";
  if (cat === "goalkeeper") return "SAVE";
  if (cat === "aerial") return "AERIAL";
  return cat.toUpperCase();
}

interface ScorebugHudState {
  scoreBlue: number;
  scoreOrange: number;
  clockText: string;
  isOvertime: boolean;
  blueCount: number;
  orangeCount: number;
}

const INITIAL_HUD: ScorebugHudState = {
  scoreBlue: 0,
  scoreOrange: 0,
  clockText: "0:00",
  isOvertime: false,
  blueCount: 3,
  orangeCount: 3,
};

interface CinemaQueryParams {
  enabled: boolean;
  replay: string | null;
  startTick: number;
  gauntlet: string | null;
  drill: number;
  cam: CinemaCamPreset;
  plans: PlanVisibilityMode;
  /** Look of the world; null = the physics the replay was recorded under. */
  physics: PhysicsProfile | null;
  speed: number;
  rec: string | null;
  recSecs: number;
  title: string | null;
  subtitle: string | null;
  blue: string | null;
  orange: string | null;
  faultSecs: number[];
}

function parseCinemaQuery(): CinemaQueryParams {
  if (typeof window === "undefined") {
    return {
      enabled: false,
      replay: null,
      startTick: 0,
      gauntlet: null,
      drill: 0,
      cam: "none",
      plans: "auto",
      physics: null,
      speed: DEFAULT_SPEED,
      rec: null,
      recSecs: 5.5,
      title: null,
      subtitle: null,
      blue: null,
      orange: null,
      faultSecs: [],
    };
  }
  const sp = new URLSearchParams(window.location.search);
  const enabled = sp.get("cinema") === "1";
  const rawCam = sp.get("cam") ?? "none";
  const cam: CinemaCamPreset =
    rawCam === "hero_sweep" ||
    rawCam === "low_orbit" ||
    rawCam === "aerial_pov" ||
    rawCam === "volley_fixed" ||
    rawCam === "courier_close" ||
    rawCam === "goal_fixed"
      ? rawCam
      : "none";
  const rawPlans = sp.get("plans") ?? "off";
  const plans: PlanVisibilityMode =
    rawPlans === "always" || rawPlans === "auto" || rawPlans === "off" ? rawPlans : "off";
  const rawPhys = sp.get("physics");
  const physics = enabled && rawPhys && rawPhys in PHYSICS_BADGE ? (rawPhys as PhysicsProfile) : null;
  const parsedSpeed = Number(sp.get("speed"));
  const faultSecs = (sp.get("faultSecs") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n) && n >= 0);
  return {
    enabled,
    replay: sp.get("replay"),
    startTick: Math.max(0, Number(sp.get("startTick") ?? 0) || 0),
    gauntlet: sp.get("gauntlet"),
    drill: Math.max(0, Number(sp.get("drill") ?? 0) || 0),
    cam,
    plans,
    physics,
    speed: Number.isFinite(parsedSpeed) && parsedSpeed > 0 ? parsedSpeed : DEFAULT_SPEED,
    rec: sp.get("rec"),
    recSecs: Math.max(1.5, Number(sp.get("recSecs") ?? 5.5) || 5.5),
    title: sp.get("title"),
    subtitle: sp.get("subtitle"),
    blue: sp.get("blue"),
    orange: sp.get("orange"),
    faultSecs,
  };
}

export const App: React.FC = () => {
  const cinema = useMemo(() => parseCinemaQuery(), []);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ArenaScene | null>(null);
  const recorderRef = useRef<CinemaRecorder | null>(null);
  const recordingStartedRef = useRef(false);
  const [cinemaDownload, setCinemaDownload] = useState<{
    name: string;
    url: string;
    sizeKb: number;
  } | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const tetherRef = useRef<TetheredPlansHandle | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const timelineInputRef = useRef<HTMLInputElement | null>(null);
  const blueBoostFillRefs = useRef<(HTMLDivElement | null)[]>([]);
  const orangeBoostFillRefs = useRef<(HTMLDivElement | null)[]>([]);

  const [muted, setMuted] = useState(false);
  const [audioReady, setAudioReady] = useState(false);

  const nav = useNavigation(!cinema.enabled);
  const navRef = useRef(nav);
  navRef.current = nav;
  const { place } = nav;
  const showMainMenu = place.menu;
  const showReplays = place.replays;
  /** What is on the field now, also while the menu covers it. */
  const runRef = useRef<Run>(SHOWCASE);
  const loadingRef = useRef(0); // Number of the last run asked for: a replay that loads too late is dropped
  const filesRef = useRef(new Map<string, ReplayFile>());
  const [wasmReady, setWasmReady] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [sourceMode, setSourceMode] = useState<"browser" | "replay">(
    cinema.enabled && cinema.replay ? "replay" : "browser"
  );
  const [simMode, setSimMode] = useState<"showcase" | "custom" | "gauntlet" | "flight">(
    cinema.enabled && cinema.gauntlet ? "gauntlet" : "showcase"
  );

  const [header, setHeader] = useState<ReplayHeader | null>(null);
  const [replay, setReplay] = useState<ReplayFile | null>(null);
  const [hud, setHud] = useState<ScorebugHudState>(INITIAL_HUD);
  const hudRef = useRef<ScorebugHudState>(INITIAL_HUD);
  const headerRef = useRef<ReplayHeader | null>(null); // for the cinema recorder, which draws outside React
  const [gauntletState, setGauntletState] = useState<GauntletLiveState | null>(null);

  const [playing, setPlaying] = useState(true);
  const playingRef = useRef(true);
  const [speed, setSpeed] = useState<number>(cinema.enabled ? cinema.speed : DEFAULT_SPEED);
  const speedRef = useRef<number>(cinema.enabled ? cinema.speed : DEFAULT_SPEED);
  const speedChosenRef = useRef(cinema.enabled); // keep a speed that somebody picked
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const frameFloatRef = useRef(0);

  const [cameraMode, setCameraMode] = useState<CameraMode>("auto");
  const [planMode, setPlanMode] = useState<PlanVisibilityMode>(
    cinema.enabled ? cinema.plans : "auto"
  );
  const [showPhysicsMesh, setShowPhysicsMesh] = useState(false);

  const [banner, setBanner] = useState<{ text: string; team?: Team; id: number } | null>(null);
  const bannerRef = useRef<{ text: string; team?: Team } | null>(null);
  const bannerTimerRef = useRef<number | null>(null);

  const [catalog, setCatalog] = useState<BotCatalogItem[]>([]);
  const [leagues, setLeagues] = useState<League[]>([]);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [draggingFile, setDraggingFile] = useState(false);

  // Interpolation refs for browser WASM Web Worker stream (zero React re-renders per tick!)
  const prevBrowserFrameRef = useRef<ReplayFrame | null>(null);
  const lastBrowserFrameRef = useRef<ReplayFrame | null>(null);
  const sourceModeRef = useRef(sourceMode);
  const showMainMenuRef = useRef(showMainMenu);

  const syncFrameToHud = useCallback((frame: ReplayFrame) => {
    let blueCount = 0;
    let orangeCount = 0;
    const updateBoostDom = !showMainMenuRef.current;

    for (let i = 0; i < frame.cars.length; i++) {
      const c = frame.cars[i];
      if (c.team === "blue") {
        if (updateBoostDom) {
          const el = blueBoostFillRefs.current[blueCount];
          if (el) el.style.transform = `scaleX(${Math.max(0, Math.min(1, c.boost / 100)).toFixed(3)})`;
        }
        blueCount++;
      } else {
        if (updateBoostDom) {
          const el = orangeBoostFillRefs.current[orangeCount];
          if (el) el.style.transform = `scaleX(${Math.max(0, Math.min(1, c.boost / 100)).toFixed(3)})`;
        }
        orangeCount++;
      }
    }

    const clockText = formatClock(frame.time_remaining, Boolean(frame.is_overtime));
    const prev = hudRef.current;
    const effBlueCount = Math.max(1, blueCount);
    const effOrangeCount = Math.max(1, orangeCount);
    if (
      prev.scoreBlue !== frame.score_blue ||
      prev.scoreOrange !== frame.score_orange ||
      prev.clockText !== clockText ||
      prev.isOvertime !== Boolean(frame.is_overtime) ||
      prev.blueCount !== effBlueCount ||
      prev.orangeCount !== effOrangeCount
    ) {
      const next: ScorebugHudState = {
        scoreBlue: frame.score_blue,
        scoreOrange: frame.score_orange,
        clockText,
        isOvertime: Boolean(frame.is_overtime),
        blueCount: effBlueCount,
        orangeCount: effOrangeCount,
      };
      hudRef.current = next;
      // Only trigger React state update if scorebug is actually mounted (not hidden under Main Menu)
      if (!showMainMenuRef.current) {
        setHud(next);
      }
    }
  }, []);

  useEffect(() => {
    sourceModeRef.current = sourceMode;
  }, [sourceMode]);

  useEffect(() => {
    showMainMenuRef.current = showMainMenu;
    if (!showMainMenu) {
      // Immediately flush latest cached scorebug values & boost bars when exiting Main Menu
      setHud({ ...hudRef.current });
      const latest = lastBrowserFrameRef.current;
      if (latest) {
        requestAnimationFrame(() => syncFrameToHud(latest));
      }
    }
  }, [showMainMenu, syncFrameToHud]);

  useEffect(() => {
    playingRef.current = playing;
    workerRef.current?.postMessage({ cmd: "set_paused", paused: !playing } satisfies WorkerCommand);
    sceneRef.current?.setLivePlayback(speedRef.current, playing);
    if (!playing) {
      soundRef.current?.silenceContinuous();
    }
  }, [playing]);

  // Conserve 100% CPU & battery when browser tab is backgrounded
  useEffect(() => {
    const onVis = () => {
      workerRef.current?.postMessage({
        cmd: "set_hidden",
        hidden: document.hidden,
      } satisfies WorkerCommand);
      if (document.hidden) {
        soundRef.current?.silenceContinuous();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const postWorker = useCallback((msg: WorkerCommand) => {
    workerRef.current?.postMessage(msg);
  }, []);

  const showBanner = useCallback((text: string, team?: Team) => {
    if (showMainMenuRef.current) return;
    bannerRef.current = { text, team };
    setBanner({ text, team, id: Date.now() });
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => {
      bannerRef.current = null;
      setBanner(null);
    }, 2200);
  }, []);

  // Initialize Three.js lab-arcade scene with local procedural physics wireframe
  useEffect(() => {
    if (!canvasHostRef.current) return;
    const arena = new ArenaScene(
      canvasHostRef.current,
      (newMode) => setCameraMode(newMode),
      (projected) => tetherRef.current?.update(projected)
    );
    arena.setPhysicsMesh(generateArenaMesh());
    if (cinema.enabled) {
      let rec: CinemaRecorder | null = null;
      if (cinema.rec) {
        rec = new CinemaRecorder(1280, 720, cinema.recSecs, (url, sizeBytes) => {
          document.title = `RECORDED:${cinema.rec}`;
          setCinemaDownload({
            name: `${cinema.rec}.webm`,
            url,
            sizeKb: Math.round(sizeBytes / 1024),
          });
        });
        recorderRef.current = rec;
      }
      arena.setCinemaConfig(cinema.cam, { w: 1280, h: 720 }, (webglCanvas, visibleOverlays) => {
        if (rec && rec.isActive()) {
          const hz = headerRef.current?.tick_rate_hz || 30;
          const curSec = frameFloatRef.current / hz;
          const faultActive = cinema.faultSecs.some((t) => curSec >= t && curSec <= t + 1.5);
          rec.pushFrame(webglCanvas, visibleOverlays, {
            showRolePills: cinema.plans !== "off",
            bannerText: bannerRef.current?.text ?? null,
            bannerTeam: bannerRef.current?.team,
            faultBanner: faultActive ? "WIRES CROSSED" : null,
            blueName: cinema.blue ?? readable(headerRef.current?.blue_bot ?? "Blue"),
            orangeName: cinema.orange ?? readable(headerRef.current?.orange_bot ?? "Orange"),
            scoreBlue: hudRef.current.scoreBlue,
            scoreOrange: hudRef.current.scoreOrange,
            mode: headerRef.current?.mode ?? "3v3",
            cardTitle: cinema.title,
            cardPill: cinema.subtitle,
            physicsProfile: cinema.physics ?? matchPhysics(headerRef.current),
          });
        }
      });
      arena.setPhysicsProfile(cinema.physics ?? "standard");
    }
    sceneRef.current = arena;

    return () => {
      recorderRef.current?.stop();
      recorderRef.current = null;
      arena.dispose();
      sceneRef.current = null;
    };
  }, [cinema]);

  // Initialize procedural Web Audio sound engine & unlock cleanly on first user gesture
  useEffect(() => {
    const engine = new SoundEngine();
    engine.setPlaybackSpeed(DEFAULT_SPEED);
    soundRef.current = engine;

    engine.onReadyChange = setAudioReady;
    const unlock = (e: Event) => {
      // The sound button decides for itself, else its own tap would start the sound and then mute it
      if (!(e.target as Element | null)?.closest?.(".sound-btn")) engine.unlock();
    };
    // Touch screens only allow sound once the finger lifts
    const gestures = ["pointerdown", "pointerup", "keydown"] as const;
    for (const g of gestures) window.addEventListener(g, unlock, { passive: true });

    return () => {
      for (const g of gestures) window.removeEventListener(g, unlock);
      engine.onReadyChange = null;
      engine.dispose();
      soundRef.current = null;
    };
  }, []);

  const toggleSound = useCallback(() => {
    const engine = soundRef.current;
    if (!engine) return;
    if (!engine.isUnlocked()) {
      engine.unlock();
      if (muted) {
        engine.setMuted(false);
        setMuted(false);
      }
      return;
    }
    const next = !muted;
    engine.setMuted(next);
    setMuted(next);
  }, [muted]);

  const applySpeed = useCallback(
    (next: number) => {
      setSpeed(next);
      speedRef.current = next;
      soundRef.current?.setPlaybackSpeed(next);
      sceneRef.current?.setLivePlayback(next, playingRef.current);
      postWorker({ cmd: "set_speed", speed: next });
    },
    [postWorker]
  );

  const stepSpeed = useCallback(
    (delta: number) => {
      speedChosenRef.current = true;
      let idx = SPEED_OPTIONS.findIndex((v) => Math.abs(v - speedRef.current) < 0.01);
      if (idx < 0) idx = SPEED_OPTIONS.indexOf(DEFAULT_SPEED);
      const nextIdx = Math.max(0, Math.min(SPEED_OPTIONS.length - 1, idx + delta));
      applySpeed(SPEED_OPTIONS[nextIdx]);
    },
    [applySpeed]
  );

  useEffect(() => {
    sceneRef.current?.setCameraMode(cameraMode);
  }, [cameraMode]);

  useEffect(() => {
    // Keep Main Menu background super calm & clean (auto camera, no floating text clutter over menu!)
    sceneRef.current?.setSettings({
      planMode: showMainMenu ? "off" : planMode,
      showPhysicsMesh,
    });
  }, [planMode, showPhysicsMesh, showMainMenu]);

  // Load bot catalog, league tables and recordings in parallel
  const loadStaticData = useCallback(() => {
    const catalogPromise = fetch(assetUrl("/bots/catalog.json"))
      .then((res) => (res.ok ? (res.json() as Promise<BotCatalogItem[]>) : []))
      .then((loaded) => {
        setCatalog(loaded);
        return loaded;
      })
      .catch(() => [] as BotCatalogItem[]);

    void fetch(assetUrl("/results/leagues.json"))
      .then((res) => (res.ok ? (res.json() as Promise<League[]>) : []))
      .then((loaded) =>
        setLeagues(
          loaded.map((l) => ({
            ...l,
            note: readable(l.note),
            entrants: l.entrants.map((e) => ({ ...e, name: readable(e.name) })),
          }))
        )
      )
      .catch(() => {});

    void fetch(assetUrl("/results/recordings.json"))
      .then((res) => (res.ok ? (res.json() as Promise<Recording[]>) : []))
      .then((loaded) => setRecordings(loaded.map((r) => ({ ...r, detail: readable(r.detail) }))))
      .catch(() => {});

    return catalogPromise;
  }, []);

  // Spawn dedicated RocketSim WASM Web Worker & launch live 3v3 pro showcase immediately!
  useEffect(() => {
    let disposed = false;
    const worker = new Worker(new URL("./sim/simWorker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;

    worker.onmessage = (ev: MessageEvent) => {
      if (disposed) return;
      const msg = ev.data as
        | { type: "ready" }
        | { type: "error"; message: string }
        | { type: "match_start"; header: ReplayHeader }
        | { type: "frame"; frame: ReplayFrame; new_events?: MatchEvent[] }
        | { type: "match_end"; header: ReplayHeader }
        | { type: "gauntlet_state"; botId: string; currentIndex: number; results: GauntletLiveState["results"] }
        | { type: "gauntlet_banner"; text: string; passed: boolean };

      if (msg.type === "ready") {
        setWasmReady(true);
        setSimError(null);
        if (cinema.enabled && cinema.replay) {
          // Cinema replay mode drives from static .rsim.gz — don't start showcase worker loop
          return;
        }
        if (cinema.enabled && cinema.gauntlet) {
          worker.postMessage({ cmd: "set_speed", speed: cinema.speed } satisfies WorkerCommand);
          worker.postMessage({
            cmd: "start_gauntlet",
            botId: cinema.gauntlet,
            startIndex: cinema.drill,
          } satisfies WorkerCommand);
          return;
        }
        const { menu, run } = navRef.current.now();
        // After a reload in another match, that one starts instead, see below
        if (menu || !run || run.id === SHOWCASE.id) {
          worker.postMessage({ cmd: "start_showcase" } satisfies WorkerCommand);
        }
      } else if (msg.type === "error") {
        setSimError(msg.message);
      } else if (msg.type === "match_start") {
        if (sourceModeRef.current !== "browser") return;
        setHeader(msg.header);
        headerRef.current = msg.header;
        if (!speedChosenRef.current) applySpeed(defaultSpeed(msg.header));
        sceneRef.current?.setDrivers(driverNames(msg.header));
        sceneRef.current?.setPhysicsProfile(matchPhysics(msg.header));
        sceneRef.current?.setPads(msg.header.pads);
        sceneRef.current?.clearTrails();
        soundRef.current?.resetFrameTracking();
        if (!showMainMenuRef.current) {
          soundRef.current?.playEvent("kickoff");
        }
        prevBrowserFrameRef.current = null;
        lastBrowserFrameRef.current = null;
      } else if (msg.type === "frame") {
        if (sourceModeRef.current !== "browser") return;
        const prevFrame = lastBrowserFrameRef.current;
        prevBrowserFrameRef.current = prevFrame;
        lastBrowserFrameRef.current = msg.frame;
        sceneRef.current?.pushLiveFrame(
          prevFrame,
          msg.frame,
          performance.now(),
          speedRef.current,
          playingRef.current
        );
        if (cinema.enabled && cinema.gauntlet && !recordingStartedRef.current) {
          recordingStartedRef.current = true;
          sceneRef.current?.snapCameraToTarget();
          recorderRef.current?.start();
        }
        syncFrameToHud(msg.frame);
        soundRef.current?.processFrame(msg.frame, playingRef.current && !showMainMenuRef.current);

        if (msg.new_events && !showMainMenuRef.current) {
          for (const evItem of msg.new_events) {
            soundRef.current?.playEvent(evItem.kind, evItem.team);
            if (evItem.kind === "goal") {
              showBanner(evItem.detail.startsWith("PASS") || evItem.detail.startsWith("FAIL") ? evItem.detail : "GOAL!", evItem.team);
              if (evItem.pos) sceneRef.current?.triggerBurst(evItem.pos, evItem.team);
            } else if (evItem.kind === "demo") {
              showBanner("DEMO!", evItem.team);
              if (evItem.pos) sceneRef.current?.triggerBurst(evItem.pos, evItem.team, true);
            } else if (evItem.kind === "save") {
              showBanner("SAVE!", evItem.team);
            } else if (evItem.kind === "aerial_touch" && evItem.detail.startsWith("PASS")) {
              showBanner(evItem.detail, "blue");
            } else if (evItem.kind === "overtime") {
              showBanner("OVERTIME");
            }
          }
        }
      } else if (msg.type === "match_end") {
        if (sourceModeRef.current !== "browser") return;
        setHeader(msg.header);
        soundRef.current?.silenceContinuous();
        if (!showMainMenuRef.current) {
          soundRef.current?.playEvent("match_end");
          showBanner(
            `FINAL ${msg.header.final_score_blue} – ${msg.header.final_score_orange}`,
            msg.header.winner
          );
        }
      } else if (msg.type === "gauntlet_state") {
        setGauntletState({
          botId: msg.botId,
          currentIndex: msg.currentIndex,
          results: msg.results,
        });
      } else if (msg.type === "gauntlet_banner") {
        showBanner(msg.text, msg.passed ? "blue" : "orange");
        if (msg.passed) soundRef.current?.playEvent("save", "blue");
      }
    };

    void loadStaticData().then((cat) => {
      if (disposed) return;
      const baseOrigin = new URL(import.meta.env.BASE_URL, window.location.origin)
        .href.replace(/\/$/, "");
      worker.postMessage({
        cmd: "init",
        origin: baseOrigin,
        catalog: cat.map((c) => ({
          bot_id: c.bot_id,
          bundle_url: c.bundle_url,
          runnable_in_browser: c.runnable_in_browser,
        })),
      } satisfies WorkerCommand);
    });

    return () => {
      disposed = true;
      worker.terminate();
      workerRef.current = null;
    };
  }, [applySpeed, loadStaticData, showBanner, syncFrameToHud]);

  // Replay playback loop (for static .rsim.gz archive & local drag-and-drop replays)
  useEffect(() => {
    if (sourceMode !== "replay" || !replay || replay.frames.length === 0) return;
    let raf = 0;
    let lastT = performance.now();
    let lastUiIdx = -1;
    let lastEventTick = -1;
    const hz = replay.header.tick_rate_hz || 30;
    const maxIdx = replay.frames.length - 1;

    const step = () => {
      raf = requestAnimationFrame(step);
      const now = performance.now();
      const dt = Math.min((now - lastT) / 1000, 0.05);
      lastT = now;

      if (playing) {
        frameFloatRef.current = Math.min(maxIdx, frameFloatRef.current + dt * hz * speed);
        if (frameFloatRef.current >= maxIdx) setPlaying(false);
      }

      const idx = Math.floor(frameFloatRef.current);
      const nextIdx = Math.min(maxIdx, idx + 1);
      const alpha = frameFloatRef.current - idx;
      const f0 = replay.frames[idx];
      const f1 = replay.frames[nextIdx];
      sceneRef.current?.setFrame(f0, f1, alpha);

      if (idx !== lastUiIdx) {
        lastUiIdx = idx;
        if (timelineInputRef.current) {
          timelineInputRef.current.value = String(idx);
        }
        syncFrameToHud(f0);
        soundRef.current?.processFrame(f0, playing && !showMainMenuRef.current);

        if (playing && !showMainMenuRef.current && f0.tick > lastEventTick && f0.tick - lastEventTick <= 4) {
          for (const e of replay.events) {
            if (e.tick > lastEventTick && e.tick <= f0.tick) {
              soundRef.current?.playEvent(e.kind, e.team);
              if (e.kind === "goal") {
                showBanner(replay.header.mode === "volley" ? "POINT" : "GOAL!", e.team);
                if (e.pos) sceneRef.current?.triggerBurst(e.pos, e.team);
              } else if (e.kind === "demo") {
                showBanner("DEMO!", e.team);
                if (e.pos) sceneRef.current?.triggerBurst(e.pos, e.team, true);
              } else if (e.kind === "save") {
                showBanner("SAVE!", e.team);
              } else if (e.kind === "overtime") {
                showBanner("OVERTIME");
              }
            }
          }
        }
        lastEventTick = f0.tick;
      }
    };

    if (!playing) {
      soundRef.current?.silenceContinuous();
    }

    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      soundRef.current?.silenceContinuous();
    };
  }, [sourceMode, replay, playing, speed, showBanner, syncFrameToHud]);

  const loadReplay = useCallback(
    (rep: ReplayFile, startFrameIdx = 0) => {
      postWorker({ cmd: "stop" });
      setSourceMode("replay");
      setGauntletState(null);
      setReplay(rep);
      setHeader(rep.header);
      headerRef.current = rep.header;
      if (!speedChosenRef.current) applySpeed(defaultSpeed(rep.header));
      const clampedStart = Math.max(0, Math.min(rep.frames.length - 1, startFrameIdx));
      frameFloatRef.current = clampedStart;
      if (timelineInputRef.current) timelineInputRef.current.value = String(clampedStart);
      setPlaying(true);
      sceneRef.current?.setDrivers(driverNames(rep.header));
      const recorded = matchPhysics(rep.header);
      sceneRef.current?.setPhysicsProfile(cinema.physics ?? recorded, recorded);
      sceneRef.current?.setPads(rep.header.pads);
      sceneRef.current?.clearTrails();
      // Pre-warm a short trail tail right before startFrameIdx so cars start cleanly in motion
      const warmFrom = Math.max(0, clampedStart - 12);
      for (let i = warmFrom; i <= clampedStart; i++) {
        if (rep.frames[i]) sceneRef.current?.setFrame(rep.frames[i], rep.frames[i], 1);
      }
      if (rep.frames[clampedStart]) {
        syncFrameToHud(rep.frames[clampedStart]);
      }
      if (cinema.enabled) {
        sceneRef.current?.snapCameraToTarget();
        if (!recordingStartedRef.current) {
          recordingStartedRef.current = true;
          recorderRef.current?.start();
        }
      }
    },
    [applySpeed, cinema, postWorker, syncFrameToHud]
  );

  const fetchReplay = useCallback(async (fileName: string): Promise<ReplayFile> => {
    let res = await fetch(assetUrl(`/replays/${encodeURIComponent(fileName)}`));
    if (res.ok) return parseReplayBytes(await res.arrayBuffer());
    res = await fetch(`/api/replays/${encodeURIComponent(fileName)}`);
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as ReplayFile;
  }, []);

  /** Puts a run on the field and says how that went. A run is dropped if something else is asked for meanwhile. */
  const play = useCallback(
    async (run: Run, onStart?: () => void): Promise<"started" | "dropped" | "failed"> => {
      const turn = ++loadingRef.current;
      if ("live" in run) {
        const { live } = run;
        const task = live.cmd === "start_task" ? SOLO_TASKS.find((t) => t.id === live.task) : undefined;
        setSourceMode("browser");
        setSimMode(
          live.cmd === "start_showcase"
            ? "showcase"
            : live.cmd === "start_match"
              ? "custom"
              : task?.run.kind === "courier"
                ? "flight"
                : "gauntlet"
        );
        setGauntletState(null);
        setPlaying(true);
        if (task || live.cmd === "start_gauntlet") setCameraMode("auto");
        postWorker(live);
      } else {
        try {
          const rep = "replay" in run ? await fetchReplay(run.replay) : filesRef.current.get(run.id);
          if (turn !== loadingRef.current) return "dropped";
          if (!rep) throw new Error("The file is gone");
          loadReplay(rep);
        } catch {
          if (turn !== loadingRef.current) return "dropped";
          showBanner("Could not load replay");
          return "failed";
        }
      }
      runRef.current = run;
      onStart?.();
      return "started";
    },
    [fetchReplay, loadReplay, postWorker, showBanner]
  );

  const start = useCallback(
    (run: Run) => void play(run, () => navRef.current.open({ menu: false, replays: false, run })),
    [play]
  );

  const startCustomMatch = useCallback(
    (blueBotId: string, orangeBotId: string, teamSize: number, durationSecs: number, physicsProfile: PhysicsProfile) =>
      start({
        id: newRunId(),
        live: { cmd: "start_match", blueBotId, orangeBotId, teamSize, durationSecs, physicsProfile },
      }),
    [start]
  );
  const startLiveGauntlet = useCallback(
    (botId: string, startIndex = 0) => start({ id: newRunId(), live: { cmd: "start_gauntlet", botId, startIndex } }),
    [start]
  );
  const startSoloTask = useCallback(
    (task: SoloTaskId) => start({ id: newRunId(), live: { cmd: "start_task", task } }),
    [start]
  );
  const startReplay = useCallback((file: string) => start({ id: newRunId(), replay: file }), [start]);
  const openFile = useCallback(
    async (file: File) => {
      try {
        const run: Run = { id: newRunId(), file: true };
        filesRef.current.set(run.id, await parseReplayBytes(await file.arrayBuffer()));
        start(run);
      } catch {
        showBanner("Invalid .rsim replay");
      }
    },
    [showBanner, start]
  );
  /** From a replay to the live match, in the same step: Back then leads to the menu and not to the replay. */
  const goLive = useCallback(() => void play(SHOWCASE, () => navRef.current.swap({ run: SHOWCASE })), [play]);

  // Back, Forward and a reload can lead to a match that is not on the field
  useEffect(() => {
    if (cinema.enabled) return;
    loadingRef.current++;
    const { menu, run } = place;
    if (!wasmReady || menu || !run || run.id === runRef.current.id) return;
    void play(run).then((result) => {
      if (result === "failed") goLive();
    });
  }, [cinema, goLive, place, play, wasmReady]);

  // Auto-launch requested cinema replay clip directly on mount
  useEffect(() => {
    if (!cinema.enabled || !cinema.replay) return;
    fetchReplay(cinema.replay)
      .then((rep) => loadReplay(rep, cinema.startTick))
      .catch(() => showBanner("Could not load replay"));
  }, [cinema, fetchReplay, loadReplay, showBanner]);

  const seekToFrame = useCallback(
    (targetIdx: number) => {
      if (!replay) return;
      const clamped = Math.max(0, Math.min(replay.frames.length - 1, targetIdx));
      frameFloatRef.current = clamped;
      if (timelineInputRef.current) timelineInputRef.current.value = String(clamped);
      const start = Math.max(0, clamped - 6);
      for (let i = start; i <= clamped; i++) {
        sceneRef.current?.setFrame(replay.frames[i], replay.frames[i], 1);
      }
      sceneRef.current?.clearTrails();
      soundRef.current?.resetFrameTracking();
      syncFrameToHud(replay.frames[clamped]);
    },
    [replay, syncFrameToHud]
  );

  const openReplays = useCallback(() => navRef.current.open({ replays: true }), []);
  const closeReplays = useCallback(() => navRef.current.back(), []);
  const openMenu = useCallback(() => navRef.current.toMenu(), []);
  const closeMenu = useCallback(() => navRef.current.open({ menu: false, replays: false, run: runRef.current }), []);
  const openView = useCallback((view: MenuView) => navRef.current.open({ view }), []);
  const openTab = useCallback((tab: string, entrant: string | null) => navRef.current.openTab(tab, entrant), []);
  const watchPair = useCallback((pair: LeaguePair) => startReplay(pair.replay), [startReplay]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        document.activeElement &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)
      ) {
        return;
      }
      if (e.code === "Escape") {
        if (cinema.enabled) return;
        if (showReplays) nav.back();
        else if (showMainMenu) closeMenu();
        else nav.toMenu();
        return;
      }
      if (showMainMenu) return;

      if (e.code === "Digit1") setCameraMode("auto");
      else if (e.code === "Digit2") setCameraMode("blue");
      else if (e.code === "Digit3") setCameraMode("orange");
      else if (e.code === "Digit4") setCameraMode("free");
      else if (e.code === "KeyC") setCameraMode((m) => NEXT_MANUAL_CAM[m]);
      else if (e.code === "KeyP") setPlanMode((m) => NEXT_PLAN_MODE[m]);
      else if (e.code === "KeyM") toggleSound();
      else if (e.code === "BracketLeft") stepSpeed(-1);
      else if (e.code === "BracketRight") stepSpeed(1);
      else if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cinema, nav, closeMenu, showReplays, showMainMenu, toggleSound, stepSpeed]);

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingFile(false);
    const file = e.dataTransfer.files[0];
    if (file) await openFile(file);
  };

  const keyEvents = useMemo(() => {
    if (!replay) return [];
    return replay.events.filter((e) => ["goal", "save", "demo", "aerial_touch"].includes(e.kind));
  }, [replay]);

  const physics = matchPhysics(header);
  const flight = isFlight(header);
  const nowPlaying = useMemo(() => {
    const blue = teamName(header, "blue");
    if (sourceMode === "replay") return { kind: "Replay", title: `${blue} vs ${teamName(header, "orange")}` };
    if (!header) return { kind: "Live", title: "Loading the match…" };
    if (isFlight(header)) return { kind: "Live", title: `${blue} in ${modeName(header)}` };
    if (simMode === "gauntlet") return { kind: "Live", title: `${blue} in the drills` };
    return { kind: "Live", title: `${blue} vs ${teamName(header, "orange")}` };
  }, [header, sourceMode, simMode]);
  const activeDrill = gauntletState ? gauntletState.results[gauntletState.currentIndex] : null;
  const gauntletPassed = gauntletState
    ? gauntletState.results.filter((r) => r.status === "pass").length
    : 0;
  const gauntletCompleted = gauntletState
    ? gauntletState.results.filter((r) => r.status === "pass" || r.status === "fail").length
    : 0;

  return (
    <div
      className="app-root"
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingFile(true);
      }}
      onDragLeave={() => setDraggingFile(false)}
      onDrop={onDrop}
    >
      <div
        ref={canvasHostRef}
        className="viewport-canvas"
        style={
          cinema.enabled
            ? {
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "#0f172a",
              }
            : undefined
        }
      />
      {!cinema.enabled && <TetheredPlans ref={tetherRef} />}

      {cinema.enabled && cinemaDownload && (
        <a
          id="cinema-dl"
          href={cinemaDownload.url}
          download={cinemaDownload.name}
          style={{
            position: "fixed",
            bottom: 18,
            right: 18,
            zIndex: 9999,
            padding: "10px 18px",
            borderRadius: 999,
            background: "#0066ff",
            color: "#fff",
            fontWeight: 700,
            fontSize: 13,
            textDecoration: "none",
            boxShadow: "0 8px 24px rgba(0,0,0,0.3)",
          }}
        >
          Download {cinemaDownload.name} ({cinemaDownload.sizeKb} KB)
        </a>
      )}

      {draggingFile && <div className="drop-overlay">Drop .rsim or .rsim.gz replay</div>}

      <input
        ref={fileInputRef}
        type="file"
        accept=".rsim,.gz,.json"
        style={{ display: "none" }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // The same file can be opened again
          if (file) await openFile(file);
        }}
      />

      {/* CLEAN EDITORIAL MAIN MENU FLOATING OVER LIVE BROWSER 3V3 SHOWCASE */}
      {!cinema.enabled && (
        <MainMenu
          catalog={catalog}
          wasmReady={wasmReady}
          leagues={leagues}
          tab={place.tab}
          entrantId={place.entrant}
          view={place.view}
          onOpenView={openView}
          onOpenTab={openTab}
          onWatchPair={watchPair}
          assetUrl={assetUrl}
          open={showMainMenu}
          playing={nowPlaying}
          onClose={closeMenu}
          onStartCustomMatch={startCustomMatch}
          onStartGauntlet={startLiveGauntlet}
          onStartTask={startSoloTask}
          onOpenReplays={openReplays}
        />
      )}

      {!cinema.enabled && !showMainMenu && (
        <div className="hud-layer">
          {/* TOP: RAZOR-CLEAN SCOREBUG ONLY */}
          <div className="top-center">
            <div className={`surface scorebug ${flight ? "solo" : ""}`}>
              <div className="sb-team blue">
                <div className="sb-name-row">
                  <span className="swatch blue" />
                  <span className="sb-name">{teamName(header, "blue")}</span>
                </div>
                <div className="sb-boost-group">
                  {Array.from({ length: hud.blueCount }, (_, i) => (
                    <div key={i} className="sb-boost-bar">
                      <div
                        ref={(el) => {
                          blueBoostFillRefs.current[i] = el;
                        }}
                        className="sb-boost-fill"
                      />
                    </div>
                  ))}
                </div>
              </div>
              <div className="sb-score blue">
                {hud.scoreBlue}
                {flight && <span className="sb-unit">{hud.scoreBlue === 1 ? "beacon" : "beacons"}</span>}
              </div>
              <div className="sb-clock">
                <span className={`sb-time ${hud.isOvertime ? "ot" : ""}`}>{hud.clockText}</span>
                {sourceMode === "browser" ? (
                  <span className={`sb-live-tag ${wasmReady ? "live" : ""} ${PHYSICS_BADGE[physics].tint}`}>
                    {wasmReady && <span className="sb-live-dot" />}
                    {wasmReady ? `WASM · ${modeName(header)}${PHYSICS_BADGE[physics].suffix}` : "LOAD"}
                  </span>
                ) : (
                  <button
                    className="sb-live-tag"
                    style={{ cursor: "pointer", color: "var(--blue)" }}
                    onClick={goLive}
                    title="Return to live browser simulation"
                  >
                    <Radio size={9} /> LIVE
                  </button>
                )}
              </div>
              {!flight && <div className="sb-score orange">{hud.scoreOrange}</div>}
              {!flight && <div className="sb-team orange">
                <div className="sb-name-row">
                  <span className="sb-name">{teamName(header, "orange")}</span>
                  <span className="swatch orange" />
                </div>
                <div className="sb-boost-group">
                  {Array.from({ length: hud.orangeCount }, (_, i) => (
                    <div key={i} className="sb-boost-bar">
                      <div
                        ref={(el) => {
                          orangeBoostFillRefs.current[i] = el;
                        }}
                        className="sb-boost-fill"
                      />
                    </div>
                  ))}
                </div>
              </div>}
            </div>

            {simError && <div className="event-banner orange">WASM Error: {simError}</div>}
            {banner && <div className={`event-banner ${banner.team ?? ""}`}>{banner.text}</div>}
          </div>

          {physics !== "standard" && (
            <div className={`physics-legend ${PHYSICS_BADGE[physics].tint}`}>
              <span className="pl-line standard" /> Standard
              <span className="pl-line actual" /> {physics === "lunar_drift" ? "Lunar" : "Crosswind"}
            </div>
          )}

          {/* BOTTOM: ONE CLEAN FLOATING DOCK */}
          <div className="bottom-dock-wrap">
            {showSpeedMenu && (
              <div className="surface speed-strip">
                {SPEED_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    className={`btn speed-opt ${Math.abs(speed - opt) < 0.01 ? "active-blue" : ""}`}
                    onClick={() => {
                      speedChosenRef.current = true;
                      applySpeed(opt);
                    }}
                  >
                    {formatSpeed(opt)}
                  </button>
                ))}
              </div>
            )}

            {simMode === "gauntlet" && sourceMode === "browser" && gauntletState && activeDrill && (
              <div className="surface gauntlet-hud">
                <div className="gauntlet-hud-top">
                  <span className="gauntlet-cat-pill">{formatCategory(activeDrill.category)}</span>
                  <span className="gauntlet-drill-name">
                    #{activeDrill.index + 1}/{gauntletState.results.length} · {activeDrill.label}
                  </span>
                  <span className="gauntlet-hud-score">
                    {gauntletPassed}/{gauntletCompleted || 0} PASS
                  </span>
                  <div className="gauntlet-hud-nav">
                    <button
                      className="btn pill-outline"
                      style={{ padding: "2px 6px" }}
                      onClick={() =>
                        postWorker({
                          cmd: "gauntlet_jump",
                          index:
                            (gauntletState.currentIndex + gauntletState.results.length - 1) %
                            gauntletState.results.length,
                        })
                      }
                      title="Previous drill"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <button
                      className="btn pill-outline"
                      style={{ padding: "2px 6px" }}
                      onClick={() =>
                        postWorker({
                          cmd: "gauntlet_jump",
                          index: (gauntletState.currentIndex + 1) % gauntletState.results.length,
                        })
                      }
                      title="Next drill"
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </div>
                <div className="gauntlet-dots">
                  {gauntletState.results.map((r) => (
                    <button
                      key={r.index}
                      className={`g-dot ${r.status} ${r.index === gauntletState.currentIndex ? "current" : ""}`}
                      title={`#${r.index + 1} ${r.label}${r.detail ? ` — ${r.detail}` : ""}`}
                      onClick={() => postWorker({ cmd: "gauntlet_jump", index: r.index })}
                    />
                  ))}
                </div>
              </div>
            )}

            {sourceMode === "replay" && replay && (
              <div className="surface replay-bar">
                <button
                  className="btn active-blue"
                  style={{ padding: "5px 10px" }}
                  onClick={() => {
                    if (frameFloatRef.current >= replay.frames.length - 1) seekToFrame(0);
                    setPlaying((p) => !p);
                  }}
                >
                  {playing ? <Pause size={13} /> : <Play size={13} />}
                </button>

                <div className="timeline-wrap">
                  <input
                    ref={timelineInputRef}
                    className="timeline-range"
                    type="range"
                    min={0}
                    max={Math.max(0, replay.frames.length - 1)}
                    defaultValue={0}
                    onChange={(e) => seekToFrame(Number(e.target.value))}
                  />
                  {keyEvents.map((ev, i) => {
                    const pct =
                      replay.frames.length > 1 ? (ev.tick / (replay.frames.length - 1)) * 100 : 0;
                    const cls =
                      ev.kind === "goal"
                        ? ev.team === "blue"
                          ? "goal-blue"
                          : "goal-orange"
                        : ev.kind === "save"
                          ? "save"
                          : ev.kind === "demo"
                            ? "demo"
                            : "aerial";
                    return (
                      <div
                        key={i}
                        className={`event-pin ${cls}`}
                        style={{ left: `${Math.min(100, Math.max(0, pct))}%` }}
                        title={ev.detail}
                        onClick={() => seekToFrame(Math.max(0, ev.tick - 30))}
                      />
                    );
                  })}
                </div>

                <button
                  className="btn pill-outline"
                  style={{ padding: "4px 9px", fontSize: 11, fontFamily: "var(--font-mono)" }}
                  onClick={() => stepSpeed(1)}
                  title="Playback speed ([ / ] to step)"
                >
                  {formatSpeed(speed)}
                </button>
              </div>
            )}

            <div className="surface control-dock">
              <button
                className="btn pill-outline"
                onClick={openMenu}
                title="Open the menu (Esc)"
                aria-label="Menu"
              >
                <Menu size={13} /> <span className="dock-text">Menu</span>
              </button>

              <div className="dock-divider" />

              <div className="seg-group">
                <button
                  className={`btn ${cameraMode === "auto" ? "active" : ""}`}
                  onClick={() => setCameraMode("auto")}
                  title="Auto-Director Broadcast Cam (1)"
                >
                  Auto
                </button>
                <button
                  className={`btn ${
                    cameraMode === "blue"
                      ? "active-blue"
                      : cameraMode === "orange"
                        ? "active-orange"
                        : cameraMode === "free"
                          ? "active"
                          : ""
                  }`}
                  onClick={() => setCameraMode((m) => NEXT_MANUAL_CAM[m])}
                  title="Cycle Blue POV / Orange POV / Free Roam (C, or 2 / 3 / 4)"
                >
                  {cameraMode === "blue" ? (
                    "Blue POV"
                  ) : cameraMode === "orange" ? (
                    "Orange POV"
                  ) : cameraMode === "free" ? (
                    <>
                      <Compass size={13} /> Free
                    </>
                  ) : (
                    <>
                      <Compass size={13} /> POV / Free
                    </>
                  )}
                </button>
              </div>

              <div className="dock-divider" />

              <button
                className={`btn dock-plans ${planMode !== "off" ? "active" : "pill-outline"}`}
                onClick={() => setPlanMode((m) => NEXT_PLAN_MODE[m])}
                title="Cycle plan visibility: Auto Director / Always On / Off (P)"
              >
                <Eye size={13} /> {PLAN_LABEL[planMode]}
              </button>

              <button
                className={`btn ${!playing ? "active-blue" : "pill-outline"}`}
                onClick={() => setPlaying((p) => !p)}
                title={playing ? "Pause simulation (Space)" : "Resume simulation (Space)"}
                aria-label={playing ? "Pause" : "Play"}
              >
                {playing ? <Pause size={13} /> : <Play size={13} />}
              </button>

              <button
                className={`btn ${showSpeedMenu || Math.abs(speed - DEFAULT_SPEED) > 0.01 ? "active" : "pill-outline"}`}
                onClick={() => setShowSpeedMenu((v) => !v)}
                title="Playback speed: 0.25x – 4x ([ / ] hotkeys)"
                style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}
              >
                <Gauge size={13} /> {formatSpeed(speed)}
              </button>

              <button
                className={`btn sound-btn ${!muted && audioReady ? "active" : "pill-outline"}`}
                onClick={toggleSound}
                title={muted ? "Unmute sound (M)" : audioReady ? "Mute sound (M)" : "Enable sound"}
                aria-label={muted ? "Unmute sound" : "Mute sound"}
              >
                {muted || !audioReady ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>

              <div className="dock-divider" />

              <button
                className={`btn ${showReplays ? "active" : ""}`}
                aria-label="Replays"
                onClick={openReplays}
              >
                <Film size={13} /> <span className="dock-text">Replays</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CLEAN SLIDE-OVER DRAWER */}
      {showReplays && (
        <div className="drawer-backdrop" onClick={closeReplays}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <span className="drawer-title">Replays</span>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className={`btn pill-outline ${showPhysicsMesh ? "active-blue" : ""}`}
                  style={{ fontSize: 11 }}
                  onClick={() => setShowPhysicsMesh((v) => !v)}
                  title="Inspect procedural .cmf physics wireframe"
                >
                  <Box size={12} /> Mesh
                </button>
                <button
                  className="btn pill-outline"
                  style={{ fontSize: 11 }}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={12} /> Open .rsim
                </button>
                <button
                  className="btn"
                  aria-label="Close"
                  onClick={closeReplays}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {leagues.map((l) => (
              <section key={l.id} className="replay-group">
                <h2>{l.name}</h2>
                {l.pairs.map((p) => {
                  const name = (id: string) => l.entrants.find((e) => e.id === id)?.name ?? id;
                  return (
                    <button key={p.replay} className="replay-item" onClick={() => watchPair(p)}>
                      <span className="replay-side">
                        <i className="swatch blue" /> {name(p.a)}
                      </span>
                      <span className="replay-score">
                        {p.score[0]} – {p.score[1]}
                      </span>
                      <span className="replay-side right">
                        {name(p.b)} <i className="swatch orange" />
                      </span>
                    </button>
                  );
                })}
              </section>
            ))}
            <section className="replay-group">
              <h2>Challenges and tests</h2>
              {recordings.map((r) => (
                <button key={r.file} className="replay-item solo" onClick={() => startReplay(r.file)}>
                  <span>{r.title}</span>
                  <span className="replay-detail">{r.detail}</span>
                </button>
              ))}
            </section>

            <div
              style={{
                marginTop: "auto",
                paddingTop: 12,
                borderTop: "1px solid var(--border)",
                fontSize: 11,
                color: "var(--muted)",
                lineHeight: 1.5,
              }}
            >
              <b>rocket-bench</b> — Open-source AI agent benchmark running 120 Hz RocketSim physics
              in WebAssembly. Not affiliated with Psyonix or Epic Games.
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
