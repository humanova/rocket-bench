use rocket_bench_protocol::{
    BotController, BotFault, BotIntent, BotObservation, BotStepOutput, CarControls, CarSnapshot,
    MatchMeta, arena_dims,
};

#[derive(Debug, Clone, Copy)]
pub enum NativeBotKind {
    Chaser,
    Striker,
    Goalkeeper,
    Aerial,
}

pub struct NativeBot {
    kind: NativeBotKind,
    id: String,
    flip_ticks: u32,
    aerial_ticks: u32,
    aerial_active: bool,
    aerial_double_jump: bool,
}

impl NativeBot {
    pub fn new(kind: NativeBotKind) -> Self {
        let id = match kind {
            NativeBotKind::Chaser => "native:chaser",
            NativeBotKind::Striker => "native:striker",
            NativeBotKind::Goalkeeper => "native:goalkeeper",
            NativeBotKind::Aerial => "native:aerial",
        }
        .to_string();
        Self {
            kind,
            id,
            flip_ticks: 0,
            aerial_ticks: 0,
            aerial_active: false,
            aerial_double_jump: false,
        }
    }
}

fn add(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn scale(a: [f32; 3], s: f32) -> [f32; 3] {
    [a[0] * s, a[1] * s, a[2] * s]
}

fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn len3d(v: [f32; 3]) -> f32 {
    (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt()
}

fn dist3d(a: [f32; 3], b: [f32; 3]) -> f32 {
    len3d(sub(a, b))
}

fn norm3d(v: [f32; 3]) -> [f32; 3] {
    let l = len3d(v);
    if l > 1e-5 {
        [v[0] / l, v[1] / l, v[2] / l]
    } else {
        [0.0, 1.0, 0.0]
    }
}

/// Exact RocketSim 3D Air Orientation PD controller (dirPitch = -right, dirYaw = +up, dirRoll = -forward).
fn align_car_3d(me: &CarSnapshot, target_fwd: [f32; 3], target_up: [f32; 3], spin_roll: f32) -> (f32, f32, f32, f32) {
    let f_t = norm3d(target_fwd);
    let f_dot = dot(me.forward, f_t).clamp(-1.0, 1.0);
    let nose_err = f_dot.acos();
    let axis_pitch = [-me.right[0], -me.right[1], -me.right[2]];
    let axis_yaw = me.up;
    let axis_roll = [-me.forward[0], -me.forward[1], -me.forward[2]];

    if spin_roll.abs() > 0.05 {
        let fc = cross(me.forward, f_t);
        let cl = len3d(fc);
        let theta = if cl > 1e-4 {
            scale(fc, nose_err / cl)
        } else if f_dot < 0.0 {
            scale(me.up, std::f32::consts::PI)
        } else {
            [0.0, 0.0, 0.0]
        };
        let ep = dot(theta, axis_pitch);
        let wp = dot(me.ang_vel, axis_pitch);
        let ey = dot(theta, axis_yaw);
        let wy = dot(me.ang_vel, axis_yaw);
        let pitch = (5.0 * ep - 1.15 * wp - 0.14 * wp * wp.abs()).clamp(-1.0, 1.0);
        let yaw = (5.4 * ey - 1.3 * wy - 0.17 * wy * wy.abs()).clamp(-1.0, 1.0);
        return (pitch, yaw, spin_roll.clamp(-1.0, 1.0), nose_err);
    }

    let mut u_proj = sub(target_up, scale(f_t, dot(target_up, f_t)));
    if len3d(u_proj) < 1e-3 {
        let fb = if f_t[1].abs() < 0.9 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] };
        u_proj = sub(fb, scale(f_t, dot(fb, f_t)));
    }
    let u_t = norm3d(u_proj);
    let r_t = norm3d(cross(u_t, f_t));

    let axis_sum = add(add(cross(me.forward, f_t), cross(me.right, r_t)), cross(me.up, u_t));
    let tr = dot(me.forward, f_t) + dot(me.right, r_t) + dot(me.up, u_t);
    let total_ang = ((tr - 1.0) * 0.5).clamp(-1.0, 1.0).acos();
    let sl = len3d(axis_sum);
    let theta = if sl > 1e-4 {
        scale(axis_sum, total_ang / sl)
    } else if total_ang > 2.5 {
        if f_dot < -0.5 { scale(me.up, std::f32::consts::PI) } else { scale(me.forward, std::f32::consts::PI) }
    } else {
        [0.0, 0.0, 0.0]
    };

    let ep = dot(theta, axis_pitch);
    let wp = dot(me.ang_vel, axis_pitch);
    let ey = dot(theta, axis_yaw);
    let wy = dot(me.ang_vel, axis_yaw);
    let er = dot(theta, axis_roll);
    let wr = dot(me.ang_vel, axis_roll);

    let pitch = (4.8 * ep - 1.15 * wp - 0.13 * wp * wp.abs()).clamp(-1.0, 1.0);
    let yaw = (5.2 * ey - 1.3 * wy - 0.16 * wy * wy.abs()).clamp(-1.0, 1.0);
    let roll = (4.2 * er - 0.72 * wr - 0.05 * wr * wr.abs()).clamp(-1.0, 1.0);
    (pitch, yaw, roll, nose_err)
}

fn solve_native_aerial(
    me: &CarSnapshot,
    pred: &[[f32; 3]],
    dt: f32,
    opp_goal: [f32; 3],
    already_airborne: bool,
) -> Option<([f32; 3], f32, bool)> {
    if !already_airborne && me.boost < 28.0 {
        return None;
    }
    let boost_accel = 1058.0_f32;
    let max_bt = me.boost / 33.33;
    for (i, &p) in pred.iter().enumerate() {
        let t = (i + 1) as f32 * dt;
        if t < 0.28 || t > 2.8 {
            continue;
        }
        let min_z = if already_airborne { 155.0 } else { 270.0 };
        if p[2] < min_z || p[2] > 1600.0 || p[1].abs() > arena_dims::HALF_LENGTH + 60.0 {
            continue;
        }
        let to_g = norm3d(sub(opp_goal, p));
        let hit = [
            p[0] - to_g[0] * 56.0,
            p[1] - to_g[1] * 56.0,
            (p[2] - to_g[2] * 30.0 - 12.0).clamp(130.0, arena_dims::HEIGHT - 95.0),
        ];
        let use_dj = !already_airborne && (p[2] > 370.0 || t < 1.35);
        let extra_vz = if already_airborne { 0.0 } else if use_dj { 780.0 } else { 510.0 };
        let eff_bt = max_bt.min((t - if already_airborne { 0.04 } else { 0.22 }).max(0.05));
        let dx = hit[0] - (me.pos[0] + me.vel[0] * t);
        let dy = hit[1] - (me.pos[1] + me.vel[1] * t);
        let j_disp = if already_airborne { 0.0 } else { extra_vz * (t - 0.08).max(0.0) };
        let dz = hit[2] - (me.pos[2] + me.vel[2] * t - 325.0 * t * t + j_disp);
        let req = (dx * dx + dy * dy + dz * dz).sqrt();
        let reach = boost_accel * eff_bt * (t - 0.5 * eff_bt).max(0.1) * if already_airborne { 0.92 } else { 0.80 };
        if !already_airborne && steer_angle(me, hit).abs() > 0.42 {
            continue;
        }
        if req <= reach {
            return Some((hit, t, use_dj));
        }
    }
    None
}

fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn len2d(v: [f32; 3]) -> f32 {
    (v[0] * v[0] + v[1] * v[1]).sqrt()
}

fn dist2d(a: [f32; 3], b: [f32; 3]) -> f32 {
    len2d(sub(a, b))
}

fn norm2d(v: [f32; 3]) -> [f32; 3] {
    let l = len2d(v);
    if l > 1e-5 {
        [v[0] / l, v[1] / l, 0.0]
    } else {
        [0.0, 1.0, 0.0]
    }
}

fn world_to_local(car: &CarSnapshot, target: [f32; 3]) -> [f32; 3] {
    let d = sub(target, car.pos);
    [dot(d, car.forward), dot(d, car.right), dot(d, car.up)]
}

fn steer_angle(car: &CarSnapshot, target: [f32; 3]) -> f32 {
    let l = world_to_local(car, target);
    l[1].atan2(l[0])
}

fn predict_ball(pos: [f32; 3], vel: [f32; 3], steps: usize, dt: f32) -> Vec<[f32; 3]> {
    let mut out = Vec::with_capacity(steps);
    let (mut px, mut py, mut pz) = (pos[0], pos[1], pos[2]);
    let (mut vx, mut vy, mut vz) = (vel[0], vel[1], vel[2]);
    let r = arena_dims::BALL_RADIUS;
    let max_x = arena_dims::HALF_WIDTH - r;
    let max_y = arena_dims::HALF_LENGTH - r;
    let max_z = arena_dims::HEIGHT - r;

    for _ in 0..steps {
        vz += -650.0 * dt;
        let drag = (1.0 - 0.03 * dt).max(0.0);
        vx *= drag;
        vy *= drag;
        vz *= drag;
        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;

        if pz < r {
            pz = r;
            vz = vz.abs() * 0.6;
            vx *= 0.94;
            vy *= 0.94;
        } else if pz > max_z {
            pz = max_z;
            vz = -vz.abs() * 0.6;
        }
        if px.abs() > max_x {
            px = px.signum() * max_x;
            vx = -vx * 0.6;
        }
        if py.abs() > max_y && px.abs() > arena_dims::GOAL_HALF_WIDTH {
            py = py.signum() * max_y;
            vy = -vy * 0.6;
        }
        out.push([px, py, pz]);
    }
    out
}

fn arc_path(from: [f32; 3], to: [f32; 3], via: Option<[f32; 3]>) -> Vec<[f32; 3]> {
    if let Some(v) = via {
        let mut pts = Vec::with_capacity(8);
        pts.push(from);
        for i in 1..=6 {
            let t = i as f32 / 6.0;
            let o = 1.0 - t;
            pts.push([
                o * o * from[0] + 2.0 * o * t * v[0] + t * t * to[0],
                o * o * from[1] + 2.0 * o * t * v[1] + t * t * to[1],
                35.0,
            ]);
        }
        pts
    } else {
        vec![from, to]
    }
}

fn clamp_arena(p: [f32; 3]) -> [f32; 3] {
    [
        p[0].clamp(-arena_dims::HALF_WIDTH + 180.0, arena_dims::HALF_WIDTH - 180.0),
        p[1].clamp(-arena_dims::HALF_LENGTH + 140.0, arena_dims::HALF_LENGTH - 140.0),
        p[2].clamp(20.0, arena_dims::HEIGHT - 120.0),
    ]
}

/// Deterministic 3v3 rotation rank among alive teammates:
/// 0 = 1st man (closest goal-side to ball), 1 = 2nd man (midfield support), 2 = 3rd man (backpost keeper).
fn teammate_rank(obs: &BotObservation, me: &CarSnapshot, y_sign: f32) -> (usize, usize) {
    let mut mates: Vec<(f32, u32)> = obs
        .cars
        .iter()
        .filter(|c| c.team == obs.my_team && !c.is_demoed)
        .map(|c| {
            let d = dist2d(c.pos, obs.ball.pos);
            let wrong = if (c.pos[1] - obs.ball.pos[1]) * y_sign > 240.0 {
                950.0
            } else {
                0.0
            };
            (d + wrong, c.id)
        })
        .collect();
    mates.sort_by(|a, b| {
        a.0.partial_cmp(&b.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.1.cmp(&b.1))
    });
    let total = mates.len();
    let rank = mates.iter().position(|(_, id)| *id == me.id).unwrap_or(0);
    (rank, total)
}

fn drive_to_target(
    me: &CarSnapshot,
    target: [f32; 3],
    allow_boost: bool,
    hold_when_close: bool,
    look_at: [f32; 3],
) -> CarControls {
    let d = dist2d(me.pos, target);
    let ang = steer_angle(me, target);
    let mut c = CarControls {
        steer: (ang * 2.5).clamp(-1.0, 1.0),
        handbrake: ang.abs() > 1.35 && len2d(me.vel) > 550.0,
        ..Default::default()
    };
    if hold_when_close && d < 280.0 {
        let look_ang = steer_angle(me, look_at);
        c.steer = (look_ang * 2.0).clamp(-1.0, 1.0);
        c.throttle = ((d - 120.0) / 220.0).clamp(-0.3, 0.4);
        c.boost = false;
    } else {
        c.throttle = if ang.abs() > 2.25 { -0.6 } else { 1.0 };
        c.boost = allow_boost && me.on_ground && ang.abs() < 0.25 && !me.is_supersonic;
    }
    if !me.on_ground {
        let fwd = if len2d(me.vel) > 200.0 { norm2d(me.vel) } else { norm2d(sub(look_at, me.pos)) };
        let (p, y, r, _) = align_car_3d(me, fwd, [0.0, 0.0, 1.0], 0.0);
        c.pitch = p;
        c.yaw = y;
        c.roll = r;
    }
    c
}

impl BotController for NativeBot {
    fn id(&self) -> &str {
        &self.id
    }

    fn runtime_kind(&self) -> &str {
        "native"
    }

    fn reset(&mut self, _meta: &MatchMeta) -> Result<(), BotFault> {
        self.flip_ticks = 0;
        self.aerial_ticks = 0;
        self.aerial_active = false;
        self.aerial_double_jump = false;
        Ok(())
    }

    fn step(&mut self, obs: &BotObservation) -> Result<BotStepOutput, BotFault> {
        let Some(me) = obs.cars.iter().find(|c| c.id == obs.my_car_id) else {
            return Ok(BotStepOutput::default());
        };
        if me.is_demoed {
            return Ok(BotStepOutput {
                controls: CarControls::default(),
                intent: Some(BotIntent {
                    role: "recover".into(),
                    label: "Respawning".into(),
                    ..Default::default()
                }),
            });
        }

        let y_sign = obs.my_team.attack_y_sign();
        let opp_goal = [0.0, y_sign * (arena_dims::HALF_LENGTH + 120.0), 120.0];
        let own_goal = [0.0, -y_sign * (arena_dims::HALF_LENGTH - 120.0), 60.0];
        let predicted = predict_ball(obs.ball.pos, obs.ball.vel, 18, 0.1);
        let is_kickoff = obs.is_kickoff_pause
            || (len2d(obs.ball.pos) < 40.0 && len2d(obs.ball.vel) < 20.0);
        let (rank, team_size) = teammate_rank(obs, me, y_sign);

        // Chaser intentionally stays a chaotic triple-committing entry-level baseline
        if matches!(self.kind, NativeBotKind::Chaser) {
            let target = obs.ball.pos;
            let c = drive_to_target(me, target, true, false, target);
            return Ok(BotStepOutput {
                controls: c,
                intent: Some(BotIntent {
                    role: if is_kickoff { "kickoff" } else { "attack" }.into(),
                    label: "Ball chase".into(),
                    target_pos: Some(target),
                    aim_point: Some(opp_goal),
                    planned_path: vec![me.pos, target],
                    predicted_ball: predicted,
                }),
            });
        }

        // Continue active Double-Jump Fast Aerial for `native:aerial`!
        if matches!(self.kind, NativeBotKind::Aerial) && self.aerial_active {
            let fine_pred = predict_ball(obs.ball.pos, obs.ball.vel, 84, 1.0 / 30.0);
            let t = self.aerial_ticks;
            self.aerial_ticks += 1;
            let d_ball = dist3d(me.pos, obs.ball.pos);
            if (t > 10 && me.on_ground) || t > 90 || (t > 16 && me.boost <= 1.0 && d_ball > 750.0 && me.vel[2] < -150.0) {
                self.aerial_active = false;
            } else {
                let mut c = CarControls { throttle: 1.0, ..Default::default() };
                let live = solve_native_aerial(me, &fine_pred, 1.0 / 30.0, opp_goal, t >= 7);
                let (hit_pos, t_rem) = live
                    .map(|(h, tr, _)| (h, tr.clamp(0.12, 2.4)))
                    .unwrap_or_else(|| (fine_pred[10.min(fine_pred.len() - 1)], 0.35));

                if t <= 4 {
                    c.jump = true;
                    c.pitch = 1.0;
                    c.boost = true;
                    let (_, y, _, _) = align_car_3d(me, sub(hit_pos, me.pos), [0.0, 0.0, 1.0], 0.0);
                    c.yaw = y * 0.7;
                } else if self.aerial_double_jump && t == 5 {
                    c.jump = false;
                    c.boost = true;
                } else if self.aerial_double_jump && t == 6 {
                    c.jump = true;
                    c.boost = true;
                } else {
                    let ball_p = [
                        me.pos[0] + me.vel[0] * t_rem,
                        me.pos[1] + me.vel[1] * t_rem,
                        me.pos[2] + me.vel[2] * t_rem - 325.0 * t_rem * t_rem,
                    ];
                    let a_req = scale(sub(hit_pos, ball_p), 2.0 / (t_rem * t_rem));
                    let a_mag = len3d(a_req);
                    let aim = if d_ball < 240.0 {
                        norm3d(sub(obs.ball.pos, me.pos))
                    } else if a_mag > 90.0 {
                        norm3d(a_req)
                    } else {
                        norm3d(sub(hit_pos, me.pos))
                    };
                    let spin = if t >= 8 && d_ball > 340.0 && me.pos[2] > 230.0 { 0.8 } else { 0.0 };
                    let (p, y, r, err) = align_car_3d(me, aim, [0.0, 0.0, 1.0], spin);
                    c.pitch = p;
                    c.yaw = y;
                    c.roll = r;
                    c.boost = err < 0.45 && (a_mag > 130.0 || hit_pos[2] > me.pos[2] + 90.0) && me.boost > 0.0;
                    if t > 12 && d_ball < 155.0 && dot(sub(obs.ball.pos, me.pos), me.vel) < 0.0 {
                        self.aerial_active = false;
                    }
                }
                return Ok(BotStepOutput {
                    controls: c,
                    intent: Some(BotIntent {
                        role: "aerial".into(),
                        label: if t < 7 { "Fast aerial launch".into() } else { "Air-roll aerial!".into() },
                        target_pos: Some(hit_pos),
                        aim_point: Some(opp_goal),
                        planned_path: vec![me.pos, hit_pos, opp_goal],
                        predicted_ball: predicted,
                    }),
                });
            }
        }

        // === 3v3 TEAM ROTATION FOR 2ND & 3RD MAN ===
        if team_size >= 2 && rank >= 1 {
            // Check incoming goal threat for 3rd-man sweeper
            let mut threat = None;
            for &p in &predicted {
                if p[1] * y_sign < -arena_dims::HALF_LENGTH + 1150.0
                    && p[0].abs() < arena_dims::GOAL_HALF_WIDTH + 480.0
                {
                    threat = Some(p);
                    break;
                }
            }

            let is_third = rank >= 2 || (team_size == 2 && matches!(self.kind, NativeBotKind::Goalkeeper));

            if is_kickoff {
                if rank == 1 {
                    // 2nd man cheats up smoothly behind kickoff taker
                    let target = clamp_arena([obs.ball.pos[0] * 0.25, -y_sign * 1350.0, 20.0]);
                    let c = drive_to_target(me, target, false, true, obs.ball.pos);
                    return Ok(BotStepOutput {
                        controls: c,
                        intent: Some(BotIntent {
                            role: "rotate".into(),
                            label: "2nd · Cheating up".into(),
                            target_pos: Some(target),
                            planned_path: vec![me.pos, target],
                            ..Default::default()
                        }),
                    });
                } else {
                    // 3rd man grabs corner boost or holds net
                    let corner_pad = obs
                        .pads
                        .iter()
                        .filter(|p| p.is_big && p.is_active && p.pos[1] * y_sign < -2500.0)
                        .min_by(|a, b| {
                            dist2d(me.pos, a.pos)
                                .partial_cmp(&dist2d(me.pos, b.pos))
                                .unwrap_or(std::cmp::Ordering::Equal)
                        });
                    let (role, label, target) = if let Some(pad) = corner_pad {
                        ("boost", "3rd · Corner boost", pad.pos)
                    } else {
                        ("defend", "3rd · Holding net", own_goal)
                    };
                    let c = drive_to_target(me, target, true, role == "defend", obs.ball.pos);
                    return Ok(BotStepOutput {
                        controls: c,
                        intent: Some(BotIntent {
                            role: role.into(),
                            label: label.into(),
                            target_pos: Some(target),
                            planned_path: vec![me.pos, target],
                            ..Default::default()
                        }),
                    });
                }
            }

            if is_third {
                // 3rd man: backpost keeper + clutch goal-line saves
                if let Some(tp) = threat {
                    let target = clamp_arena([
                        tp[0].clamp(-arena_dims::GOAL_HALF_WIDTH, arena_dims::GOAL_HALF_WIDTH),
                        tp[1] - y_sign * 90.0,
                        20.0,
                    ]);
                    let mut c = drive_to_target(me, target, true, false, obs.ball.pos);
                    if me.on_ground
                        && dist2d(me.pos, obs.ball.pos) < 320.0
                        && obs.ball.pos[2] > 140.0
                        && obs.ball.pos[2] < 400.0
                    {
                        c.jump = true;
                    }
                    return Ok(BotStepOutput {
                        controls: c,
                        intent: Some(BotIntent {
                            role: "defend".into(),
                            label: "3rd · Goal-line save!".into(),
                            target_pos: Some(target),
                            aim_point: Some([obs.ball.pos[0].signum() * 2600.0, y_sign * 2000.0, 120.0]),
                            planned_path: vec![me.pos, target],
                            predicted_ball: predicted,
                        }),
                    });
                }

                // Backpost positioning opposite the ball's side
                let backpost_x = if obs.ball.pos[0] >= 0.0 { -520.0 } else { 520.0 };
                let depth_y = own_goal[1] + (obs.ball.pos[1] - own_goal[1]) * 0.28;
                let target = clamp_arena([
                    backpost_x * 0.65 + obs.ball.pos[0] * 0.25,
                    depth_y.clamp(-arena_dims::HALF_LENGTH + 350.0, arena_dims::HALF_LENGTH - 350.0),
                    20.0,
                ]);
                let c = drive_to_target(me, target, me.boost > 45.0 && dist2d(me.pos, target) > 1200.0, true, obs.ball.pos);
                return Ok(BotStepOutput {
                    controls: c,
                    intent: Some(BotIntent {
                        role: "shadow".into(),
                        label: "3rd · Backpost guard".into(),
                        target_pos: Some(target),
                        planned_path: vec![me.pos, target],
                        ..Default::default()
                    }),
                });
            }

            // 2nd man: midfield support / pass receiver / boost detour
            if me.boost < 30.0 {
                if let Some(pad) = obs
                    .pads
                    .iter()
                    .filter(|p| p.is_big && p.is_active)
                    .min_by(|a, b| {
                        dist2d(me.pos, a.pos)
                            .partial_cmp(&dist2d(me.pos, b.pos))
                            .unwrap_or(std::cmp::Ordering::Equal)
                    })
                {
                    if dist2d(me.pos, pad.pos) < 1900.0 {
                        let c = drive_to_target(me, pad.pos, false, false, obs.ball.pos);
                        return Ok(BotStepOutput {
                            controls: c,
                            intent: Some(BotIntent {
                                role: "boost".into(),
                                label: "2nd · Grabbing boost".into(),
                                target_pos: Some(pad.pos),
                                planned_path: vec![me.pos, pad.pos],
                                ..Default::default()
                            }),
                        });
                    }
                }
            }

            // Offset across center ready for passes/rebounds without crowding 1st man
            let support_x = if obs.ball.pos[0] >= 0.0 {
                (obs.ball.pos[0] - 1500.0).clamp(-2200.0, 900.0)
            } else {
                (obs.ball.pos[0] + 1500.0).clamp(-900.0, 2200.0)
            };
            let support_y = obs.ball.pos[1] - y_sign * 1650.0;
            let target = clamp_arena([support_x, support_y, 20.0]);
            let c = drive_to_target(
                me,
                target,
                dist2d(me.pos, target) > 1400.0 && me.boost > 35.0,
                true,
                obs.ball.pos,
            );
            let attacking_half = obs.ball.pos[1] * y_sign > 300.0;
            return Ok(BotStepOutput {
                controls: c,
                intent: Some(BotIntent {
                    role: "rotate".into(),
                    label: if attacking_half {
                        "2nd · Ready for pass"
                    } else {
                        "2nd · Midfield support"
                    }
                    .into(),
                    target_pos: Some(target),
                    planned_path: vec![me.pos, target],
                    ..Default::default()
                }),
            });
        }

        // === 1ST MAN (OR SOLO GAUNTLET) ===
        let out = match self.kind {
            NativeBotKind::Chaser => unreachable!(),
            NativeBotKind::Striker | NativeBotKind::Aerial => {
                let car_speed = len2d(me.vel).max(850.0);
                let mut intercept = obs.ball.pos;
                let mut intercept_t = 0.0_f32;
                let max_z = if matches!(self.kind, NativeBotKind::Aerial) {
                    820.0
                } else {
                    240.0
                };
                for (i, &p) in predicted.iter().enumerate() {
                    let t = (i + 1) as f32 * 0.1;
                    if p[2] <= max_z && dist2d(me.pos, p) <= car_speed * t + 200.0 {
                        intercept = p;
                        intercept_t = t;
                        break;
                    }
                }

                let to_goal = norm2d(sub(opp_goal, intercept));
                let behind = if is_kickoff {
                    15.0
                } else {
                    (dist2d(me.pos, intercept) * 0.26).clamp(95.0, 480.0)
                };
                let mut target = clamp_arena([
                    intercept[0] - to_goal[0] * behind,
                    intercept[1] - to_goal[1] * behind,
                    20.0,
                ]);

                let wrong_side = (me.pos[1] - obs.ball.pos[1]) * y_sign > 200.0;
                let prefix = if team_size >= 2 { "1st · " } else { "" };
                let mut role = "attack";
                let mut label = format!("{prefix}Strike @ {:.1}s", intercept_t);
                let mut via = None;

                if is_kickoff {
                    role = "kickoff";
                    label = format!("{prefix}Kickoff rush");
                    target = [obs.ball.pos[0], obs.ball.pos[1] - y_sign * 45.0, 20.0];
                } else if wrong_side {
                    role = "defend";
                    label = format!("{prefix}Rotate goal-side");
                    let side = if me.pos[0] >= obs.ball.pos[0] { 1.0 } else { -1.0 };
                    via = Some(clamp_arena([
                        obs.ball.pos[0] + side * 720.0,
                        obs.ball.pos[1] - y_sign * 650.0,
                        20.0,
                    ]));
                    target = clamp_arena([own_goal[0], own_goal[1] + y_sign * 460.0, 20.0]);
                } else if me.boost < 18.0 && dist2d(me.pos, obs.ball.pos) > 1900.0 {
                    if let Some(pad) = obs
                        .pads
                        .iter()
                        .filter(|p| p.is_big && p.is_active)
                        .min_by(|a, b| {
                            dist2d(me.pos, a.pos)
                                .partial_cmp(&dist2d(me.pos, b.pos))
                                .unwrap_or(std::cmp::Ordering::Equal)
                        })
                    {
                        if dist2d(me.pos, pad.pos) < 1450.0 {
                            role = "boost";
                            label = format!("{prefix}Big boost");
                            target = pad.pos;
                        }
                    }
                }

                let steer_pt = via.unwrap_or(target);
                let ang = steer_angle(me, steer_pt);
                let mut c = CarControls {
                    throttle: if ang.abs() > 2.25 { -0.6 } else { 1.0 },
                    steer: (ang * 2.6).clamp(-1.0, 1.0),
                    handbrake: ang.abs() > 1.35 && len2d(me.vel) > 550.0,
                    boost: me.on_ground && ang.abs() < 0.24 && !me.is_supersonic,
                    ..Default::default()
                };

                let d_ball = dist2d(me.pos, obs.ball.pos);
                let apex_z = obs.ball.pos[2] + if obs.ball.vel[2] > 0.0 { (obs.ball.vel[2] * obs.ball.vel[2]) / 1300.0 } else { 0.0 };
                let goal_line_dot = dot(norm2d(sub(obs.ball.pos, me.pos)), norm2d(sub(opp_goal, obs.ball.pos)));
                let wants_aerial = matches!(self.kind, NativeBotKind::Aerial)
                    && me.on_ground
                    && !wrong_side
                    && me.boost >= 32.0
                    && (apex_z >= 530.0 || (obs.ball.pos[2] > 350.0 && d_ball < 1300.0))
                    && (team_size == 1 || goal_line_dot > 0.2 || obs.ball.pos[1].abs() > 2400.0);

                if wants_aerial {
                    let fine_pred = predict_ball(obs.ball.pos, obs.ball.vel, 84, 1.0 / 30.0);
                    if let Some((hit_pos, _, use_dj)) = solve_native_aerial(me, &fine_pred, 1.0 / 30.0, opp_goal, false) {
                        self.aerial_active = true;
                        self.aerial_ticks = 1;
                        self.aerial_double_jump = use_dj;
                        c.jump = true;
                        c.pitch = 1.0;
                        c.boost = true;
                        return Ok(BotStepOutput {
                            controls: c,
                            intent: Some(BotIntent {
                                role: "aerial".into(),
                                label: format!("{prefix}Fast aerial!"),
                                target_pos: Some(hit_pos),
                                aim_point: Some(opp_goal),
                                planned_path: vec![me.pos, hit_pos],
                                predicted_ball: predicted,
                            }),
                        });
                    }
                }
                if self.flip_ticks > 0 {
                    self.flip_ticks -= 1;
                    c.pitch = -1.0;
                    c.jump = self.flip_ticks == 4 || self.flip_ticks == 1;
                    c.boost = false;
                } else if me.on_ground
                    && role == "attack"
                    && !wrong_side
                    && d_ball < 360.0
                    && obs.ball.pos[2] < 190.0
                    && ang.abs() < 0.22
                    && len2d(me.vel) > 750.0
                {
                    self.flip_ticks = 5;
                    c.jump = true;
                    c.pitch = -1.0;
                    label = format!("{prefix}Power flip shot!");
                } else if !me.on_ground {
                    role = "recover";
                    label = format!("{prefix}Air recovery");
                    let fwd = if len2d(me.vel) > 200.0 { norm2d(me.vel) } else { norm2d(sub(obs.ball.pos, me.pos)) };
                    let (p, y, r, _) = align_car_3d(me, fwd, [0.0, 0.0, 1.0], 0.0);
                    c.pitch = p;
                    c.yaw = y;
                    c.roll = r;
                }

                BotStepOutput {
                    controls: c,
                    intent: Some(BotIntent {
                        role: role.into(),
                        label,
                        target_pos: Some(if wants_aerial { intercept } else { target }),
                        aim_point: Some(opp_goal),
                        planned_path: arc_path(me.pos, target, via),
                        predicted_ball: predicted,
                    }),
                }
            }
            NativeBotKind::Goalkeeper => {
                let mut threat = None;
                for &p in &predicted {
                    if p[1] * y_sign < -arena_dims::HALF_LENGTH + 950.0
                        && p[0].abs() < arena_dims::GOAL_HALF_WIDTH + 380.0
                    {
                        threat = Some(p);
                        break;
                    }
                }

                let prefix = if team_size >= 2 { "1st · " } else { "" };
                let ball_in_my_half = obs.ball.pos[1] * y_sign < 450.0;
                let (role, label, mut target, aim) = if is_kickoff {
                    (
                        "kickoff",
                        format!("{prefix}Kickoff block"),
                        [obs.ball.pos[0], obs.ball.pos[1] - y_sign * 55.0, 20.0],
                        opp_goal,
                    )
                } else if let Some(tp) = threat {
                    let clear_side = if obs.ball.pos[0] >= 0.0 { 1.0 } else { -1.0 };
                    (
                        "defend",
                        format!("{prefix}Goal-line save!"),
                        [
                            tp[0].clamp(-arena_dims::GOAL_HALF_WIDTH, arena_dims::GOAL_HALF_WIDTH),
                            tp[1] - y_sign * 85.0,
                            20.0,
                        ],
                        [clear_side * 2800.0, obs.ball.pos[1] + y_sign * 2600.0, 120.0],
                    )
                } else if ball_in_my_half || dist2d(me.pos, obs.ball.pos) < 1600.0 {
                    let lead = predicted.get(3).copied().unwrap_or(obs.ball.pos);
                    let to_goal = norm2d(sub(opp_goal, lead));
                    (
                        "attack",
                        if ball_in_my_half {
                            format!("{prefix}Clearing upfield")
                        } else {
                            format!("{prefix}Counter-attack")
                        },
                        [lead[0] - to_goal[0] * 165.0, lead[1] - to_goal[1] * 165.0, 20.0],
                        opp_goal,
                    )
                } else {
                    (
                        "shadow",
                        format!("{prefix}Shadow line"),
                        [
                            (obs.ball.pos[0] * 0.5).clamp(-2200.0, 2200.0),
                            own_goal[1] + (obs.ball.pos[1] - own_goal[1]) * 0.38,
                            20.0,
                        ],
                        opp_goal,
                    )
                };

                target = clamp_arena(target);
                let mut c = drive_to_target(
                    me,
                    target,
                    role == "defend" || role == "kickoff" || dist2d(me.pos, target) > 450.0,
                    role == "shadow",
                    obs.ball.pos,
                );
                if me.on_ground
                    && role == "defend"
                    && dist2d(me.pos, obs.ball.pos) < 300.0
                    && obs.ball.pos[2] > 150.0
                    && obs.ball.pos[2] < 380.0
                {
                    c.jump = true;
                }

                BotStepOutput {
                    controls: c,
                    intent: Some(BotIntent {
                        role: role.into(),
                        label,
                        target_pos: Some(target),
                        aim_point: Some(aim),
                        planned_path: vec![me.pos, target],
                        predicted_ball: predicted,
                    }),
                }
            }
        };

        Ok(out)
    }
}
