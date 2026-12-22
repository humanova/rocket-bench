export type Vec3 = [number, number, number];
export type Team = "blue" | "orange";

export const ARENA = {
  HALF_WIDTH: 4096,
  HALF_LENGTH: 5120,
  HEIGHT: 2044,
  CORNER_CUT: 1152,
  GOAL_HALF_WIDTH: 892.755,
  GOAL_HEIGHT: 642.775,
  GOAL_DEPTH: 880,
  BALL_RADIUS: 92.75,
  GRAVITY_Z: -650,
} as const;

export interface CarControls {
  throttle: number; // -1..1
  steer: number;    // -1..1
  pitch: number;    // -1..1
  yaw: number;      // -1..1
  roll: number;     // -1..1
  jump: boolean;
  boost: boolean;
  handbrake: boolean;
}

export interface BotIntent {
  role: "kickoff" | "attack" | "defend" | "shadow" | "boost" | "recover" | "rotate" | string;
  label: string;
  target_pos?: Vec3;
  aim_point?: Vec3;
  planned_path?: Vec3[];
  predicted_ball?: Vec3[];
}

export interface BotStepOutput {
  controls: CarControls;
  intent?: BotIntent;
}

export interface BallSnapshot {
  pos: Vec3;
  vel: Vec3;
  ang_vel: Vec3;
}

export interface CarSnapshot {
  id: number;
  team: Team;
  pos: Vec3;
  vel: Vec3;
  ang_vel: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  boost: number; // 0..100
  on_ground: boolean;
  has_flip: boolean;
  is_supersonic: boolean;
  is_demoed: boolean;
  demo_timer: number;
  controls: CarControls;
}

export interface PadSnapshot {
  id: number;
  pos: Vec3;
  is_big: boolean;
  is_active: boolean;
  cooldown: number;
}

export interface BotObservation {
  tick: number;
  time_remaining: number;
  is_overtime: boolean;
  is_kickoff_pause: boolean;
  score_blue: number;
  score_orange: number;
  my_car_id: number;
  my_team: Team;
  ball: BallSnapshot;
  cars: CarSnapshot[];
  pads: PadSnapshot[];
}

export interface MatchMeta {
  match_id: string;
  team: Team;
  car_id: number;
  bot_hz: number;
  mode: string;
  seed: number;
}

export interface RocketBot {
  name: string;
  reset?(meta: MatchMeta): void;
  step(obs: BotObservation): BotStepOutput;
}

export function neutralControls(): CarControls {
  return {
    throttle: 0,
    steer: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    jump: false,
    boost: false,
    handbrake: false,
  };
}
