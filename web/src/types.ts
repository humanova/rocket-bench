export type Vec3 = [number, number, number];
export type Team = "blue" | "orange";
export type PhysicsProfile = "standard" | "lunar_drift" | "crosswind_gale";

export interface CarControls {
  throttle: number;
  steer: number;
  pitch: number;
  yaw: number;
  roll: number;
  jump: boolean;
  boost: boolean;
  handbrake: boolean;
}

export interface BotIntent {
  role: string;
  label: string;
  target_pos?: Vec3;
  aim_point?: Vec3;
  planned_path?: Vec3[];
  predicted_ball?: Vec3[];
}

export interface CarFrame {
  id: number;
  team: Team;
  pos: Vec3;
  vel: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  boost: number;
  on_ground: boolean;
  is_supersonic: boolean;
  is_demoed: boolean;
  controls: CarControls;
  intent?: BotIntent;
}

export interface ReplayFrame {
  tick: number;
  time_remaining: number;
  is_overtime: boolean;
  score_blue: number;
  score_orange: number;
  ball_pos: Vec3;
  ball_vel: Vec3;
  ball_ang_vel: Vec3;
  cars: CarFrame[];
  pad_active_mask: number;
  /** Task-specific points of interest (v2 replays). Absent in ordinary matches. */
  markers?: Marker[];
}

export type MarkerKind = "target" | "place" | "ghost" | "accent";

export interface Marker {
  pos: Vec3;
  /** Unreal units. */
  radius: number;
  kind: MarkerKind;
}

export interface PadStatic {
  id: number;
  pos: Vec3;
  is_big: boolean;
}

export type EventKind =
  | "kickoff"
  | "goal"
  | "shot"
  | "save"
  | "demo"
  | "aerial_touch"
  | "overtime"
  | "bot_fault"
  | "match_end";

export interface MatchEvent {
  tick: number;
  time: number;
  kind: EventKind;
  team?: Team;
  car_id?: number;
  pos?: Vec3;
  detail: string;
}

export interface TeamStats {
  goals: number;
  shots: number;
  saves: number;
  demos: number;
  touches: number;
  aerial_touches: number;
  bot_faults: number;
  avg_step_us: number;
  avg_dist_to_ball?: number;
  double_commit_pct?: number;
  avg_boost?: number;
  zero_boost_pct?: number;
  offensive_half_pct?: number;
}

export interface MatchStats {
  blue: TeamStats;
  orange: TeamStats;
  sim_wall_ms: number;
  total_ticks: number;
}

export interface ReplayHeader {
  version: number;
  match_id: string;
  created_at: string;
  mode: string;
  tick_rate_hz: number;
  duration_secs: number;
  seed: number;
  blue_bot: string;
  orange_bot: string;
  final_score_blue: number;
  final_score_orange: number;
  winner?: Team;
  /** A `PhysicsProfile`, or the name of a world the viewer has no look for ("custom", ...). Absent = standard. */
  physics_profile?: string;
  pads: PadStatic[];
}

export interface ReplayFile {
  header: ReplayHeader;
  events: MatchEvent[];
  stats: MatchStats;
  frames: ReplayFrame[];
}

export type LiveMessage =
  | { type: "match_start"; header: ReplayHeader; spectators: number }
  | { type: "frame"; frame: ReplayFrame; new_events?: MatchEvent[]; spectators: number }
  | { type: "match_end"; header: ReplayHeader; stats: MatchStats; replay_url?: string };

export interface GauntletCategories {
  open_net: number;
  moving_intercept: number;
  goalkeeper: number;
  aerial: number;
}

export interface BotManifest {
  bot_id: string;
  display_name?: string;
  runtime: string;
  author_model?: string;
  provider?: string;
  created_at?: string;
  eval_turns?: number;
  input_tokens?: number;
  output_tokens?: number;
  estimated_cost_usd?: number;
  summary?: string;
  gauntlet_score?: number;
  gauntlet_categories?: GauntletCategories;
}

export interface BotSourceResponse {
  bot_id: string;
  runtime: string;
  language: string;
  source: string;
  manifest?: BotManifest;
}

export interface LeaderboardEntry {
  bot_id: string;
  runtime: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  goals_for: number;
  goals_against: number;
  gauntlet_score?: number;
  gauntlet_categories?: GauntletCategories;
  author_model?: string;
  provider?: string;
  eval_turns?: number;
  estimated_cost_usd?: number;
  summary?: string;
  avg_double_commit_pct?: number;
  avg_step_us?: number;
  has_source?: boolean;
}

export interface ReplaySummary {
  match_id: string;
  created_at: string;
  blue_bot: string;
  orange_bot: string;
  score_blue: number;
  score_orange: number;
  winner?: Team;
  duration_secs: number;
  file_name: string;
  size_bytes: number;
}

export interface ArenaMeshData {
  verts: Vec3[];
  tris: [number, number, number][];
}

export type CameraMode = "auto" | "blue" | "orange" | "free";

export interface BotCatalogItem {
  bot_id: string;
  display_name: string;
  runtime: string;
  bundle_url: string | null;
  source_url: string | null;
  language: string;
  runnable_in_browser: boolean;
  tier: "pro" | "eval" | "baseline" | "native";
  author_model?: string | null;
  summary?: string;
  manifest?: BotManifest | null;
}

export interface GauntletLiveDrillResult {
  index: number;
  category: string;
  name: string;
  label: string;
  status: "pending" | "running" | "pass" | "fail";
  detail?: string;
}

export interface GauntletLiveState {
  botId: string;
  currentIndex: number;
  results: GauntletLiveDrillResult[];
}

export interface OverlayOptions {
  showBlueIntent: boolean;
  showOrangeIntent: boolean;
  showBallPrediction: boolean;
  showPhysicsMesh: boolean;
  showTrails: boolean;
}
