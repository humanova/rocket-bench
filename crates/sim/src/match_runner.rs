use crate::arena_mesh::ensure_rocketsim_initialized;
use crate::convert::{
    ball_snapshot, controls_to_rs, extract_pads, extract_static_pads, snapshot_cars,
};
use crate::mutators::{MutatorSpec, apply_mutators};
use crate::stepper::Stepper;
use anyhow::Result;
use chrono::Utc;
use rocket_bench_protocol::{
    BOT_HZ, BotController, BotIntent, BotObservation, CUSTOM_PROFILE, CarActivity, CarController,
    CarControls, CarFrame, CarMoment, EventKind, GoalBreakdown, MatchDiagnostics, MatchEvent, MatchMeta,
    MatchStats, PROTOCOL_VERSION, ReplayFile, ReplayFrame, ReplayHeader, STANDARD_PROFILE,
    TICKS_PER_BOT_STEP, Team, arena_dims, deterministic_match_id,
};
use rocketsim_rs::sim::Arena;
use std::collections::{HashMap, HashSet};
use std::time::Instant;

/// `meta.mode` seen by bots in every multi-car game.
pub const MATCH_MODE: &str = "match";

/// Side of the square cells used for the pitch-coverage statistic (8 x 10 cells = 80).
const COVERAGE_CELL: f32 = 1024.0;
/// Largest plausible ground-plane move in one 30 Hz tick; anything longer is a teleport.
const MAX_STEP_UU: f32 = 200.0;

#[derive(Debug, Clone)]
pub struct MatchConfig {
    pub duration_secs: f32,
    pub max_overtime_secs: f32,
    pub kickoff_pause_ticks: u32,
    pub goal_hold_ticks: u32,
    pub max_consecutive_faults: u32,
    pub seed: u64,
    pub mode: String,
    pub mutators: MutatorSpec,
    /// Name of the world in `mutators`, recorded in the replay header. A label only: it has no
    /// effect on the physics and bots never see it.
    pub physics_profile: Option<String>,
}

impl MatchConfig {
    fn profile_label(&self) -> String {
        match &self.physics_profile {
            Some(name) => name.clone(),
            None if self.mutators == MutatorSpec::default() => STANDARD_PROFILE.to_string(),
            None => CUSTOM_PROFILE.to_string(),
        }
    }
}

impl Default for MatchConfig {
    fn default() -> Self {
        Self {
            duration_secs: 180.0,
            max_overtime_secs: 90.0,
            kickoff_pause_ticks: 24, // 0.8s kickoff anticipation
            goal_hold_ticks: 45,     // 1.5s goal replay hold
            max_consecutive_faults: 45,
            seed: 42,
            mode: "3v3".to_string(),
            mutators: MutatorSpec::default(),
            physics_profile: None,
        }
    }
}

pub struct BotSlot {
    pub team: Team,
    pub controller: Box<dyn BotController>,
}

/// What a team is called: the name its controllers share, or all of them if they have none in common.
/// Controllers out of one squad folder are named `<squad>/<file>`.
pub fn team_name(cars: &[&str]) -> String {
    let Some(first) = cars.first() else {
        return "none".into();
    };
    let squad = first.rsplit_once('/').map(|(squad, _)| squad);
    if squad.is_some() && cars.iter().all(|c| c.rsplit_once('/').map(|(s, _)| s) == squad) {
        return squad.unwrap_or_default().to_string();
    }
    if cars.iter().all(|c| c == first) {
        return first.to_string();
    }
    cars.join(" + ")
}

/// Run a full match with an optional live frame streaming callback.
///
/// Given the same config and bots, every frame is reproduced exactly on the same build.
pub fn run_match<F>(
    config: &MatchConfig,
    mut slots: Vec<BotSlot>,
    mut on_frame: F,
) -> Result<ReplayFile>
where
    F: FnMut(&ReplayHeader, &ReplayFrame, &[MatchEvent]),
{
    ensure_rocketsim_initialized();
    let wall_start = Instant::now();

    let created_at = Utc::now().to_rfc3339();

    let mut arena = Arena::default_standard();
    apply_mutators(arena.pin_mut(), &config.mutators);
    let roster: Vec<(u32, Team)> = slots
        .iter()
        .map(|slot| (Stepper::add_car(arena.pin_mut(), slot.team), slot.team))
        .collect();
    let mut stepper = Stepper::new(roster.clone(), config.seed, config.mutators.car_max_speed);

    let controllers: Vec<CarController> = roster
        .iter()
        .zip(&slots)
        .map(|(&(car_id, team), slot)| CarController { car_id, team, bot: slot.controller.id().to_string() })
        .collect();
    let name_of = |team| {
        team_name(&controllers.iter().filter(|c| c.team == team).map(|c| c.bot.as_str()).collect::<Vec<_>>())
    };
    let (blue_bot_name, orange_bot_name) = (name_of(Team::Blue), name_of(Team::Orange));

    let mut events: Vec<MatchEvent> = Vec::new();
    let mut stats = MatchStats::default();

    // Reset all controllers. Bots get an id derived from the seed alone; the public header id also
    // covers the matchup so replays of different pairings never collide.
    let bot_match_id = deterministic_match_id(config.seed, &[MATCH_MODE]);
    let match_id = deterministic_match_id(
        config.seed,
        &[
            &config.mode,
            &blue_bot_name,
            &orange_bot_name,
            &config.duration_secs.to_string(),
            &serde_json::to_string(&config.mutators)?,
        ],
    );
    for (idx, slot) in slots.iter_mut().enumerate() {
        let (car_id, team) = roster[idx];
        let meta = MatchMeta {
            match_id: bot_match_id.clone(),
            team,
            car_id,
            bot_hz: BOT_HZ,
            mode: MATCH_MODE.to_string(),
            seed: config.seed,
        };
        if let Err(err) = slot.controller.reset(&meta) {
            match team {
                Team::Blue => stats.blue.bot_faults += 1,
                Team::Orange => stats.orange.bot_faults += 1,
            }
            events.push(MatchEvent {
                tick: 0,
                time: 0.0,
                kind: EventKind::BotFault,
                team: Some(team),
                car_id: Some(car_id),
                pos: None,
                detail: format!("{} fault in reset(): {err}", slot.controller.id()),
            });
        }
    }

    let static_pads = extract_static_pads(&arena);
    let mut header = ReplayHeader {
        version: PROTOCOL_VERSION,
        match_id,
        created_at,
        mode: config.mode.clone(),
        tick_rate_hz: BOT_HZ,
        duration_secs: config.duration_secs,
        seed: config.seed,
        blue_bot: blue_bot_name,
        orange_bot: orange_bot_name,
        controllers,
        final_score_blue: 0,
        final_score_orange: 0,
        winner: None,
        forfeited_by: None,
        physics_profile: config.profile_label(),
        pads: static_pads,
    };

    stepper.kickoff(arena.pin_mut());

    let dt = 1.0_f32 / BOT_HZ as f32;
    let mut tick: u32 = 0;
    let mut time_remaining = config.duration_secs;
    let mut overtime_elapsed = 0.0_f32;
    let mut is_overtime = false;
    let mut score_blue: u16 = 0;
    let mut score_orange: u16 = 0;

    let mut kickoff_pause_left = config.kickoff_pause_ticks;
    let mut goal_hold_left: u32 = 0;
    let mut ball_touched_since_kickoff = false;

    let mut frames: Vec<ReplayFrame> = Vec::with_capacity((config.duration_secs as usize) * BOT_HZ as usize + 300);

    let mut prev_hit_tick: HashMap<u32, u64> = HashMap::new();
    let mut prev_demoed: HashMap<u32, bool> = HashMap::new();
    let mut last_intent: HashMap<u32, BotIntent> = HashMap::new();
    let mut consecutive_faults: HashMap<u32, u32> = HashMap::new();
    let mut step_us_sum: HashMap<Team, (f64, u64)> = HashMap::new();
    let mut active_threat_for: Option<(Team, u32)> = None; // (defending team, tick of shot)
    let mut forfeited_by: Option<Team> = None;

    // 3v3 positional & boost telemetry accumulators (active play ticks only)
    #[derive(Default)]
    struct TeamTelemetry {
        active_ticks: u64,
        double_commit_ticks: u64,
        car_samples: u64,
        dist_sum: f64,
        boost_sum: f64,
        zero_boost_samples: u64,
        off_half_samples: u64,
    }
    let mut tel_blue = TeamTelemetry::default();
    let mut tel_orange = TeamTelemetry::default();

    #[derive(Default)]
    struct CarTelemetry {
        touches: u32,
        distance: f64,
        live_ticks: u64,
        cells: HashSet<(i32, i32)>,
        last_pos: Option<[f32; 2]>,
        was_airborne: bool,
    }
    let mut car_tel: Vec<CarTelemetry> = roster.iter().map(|_| CarTelemetry::default()).collect();

    events.push(MatchEvent {
        tick: 0,
        time: 0.0,
        kind: EventKind::Kickoff,
        team: None,
        car_id: None,
        pos: Some([0.0, 0.0, arena_dims::BALL_RADIUS]),
        detail: "Match kickoff".to_string(),
    });

    let max_total_ticks =
        ((config.duration_secs + config.max_overtime_secs + 60.0) * BOT_HZ as f32) as u32;

    loop {
        if tick >= max_total_ticks {
            break;
        }

        let mut new_events: Vec<MatchEvent> = Vec::new();
        let elapsed_secs = tick as f32 * dt;

        // Read current arena state
        let ball_state = arena.pin_mut().get_ball();
        let ball_snap = ball_snapshot(&ball_state);
        let car_snaps = snapshot_cars(arena.pin_mut(), &roster);
        let (pad_snaps, pad_mask) = extract_pads(&arena);

        // Track ball touches, aerials, shots, saves, demos
        for (idx, &(car_id, team)) in roster.iter().enumerate() {
            let cs = arena.pin_mut().get_car(car_id);
            let was_demoed = *prev_demoed.get(&car_id).unwrap_or(&false);
            if cs.is_demoed && !was_demoed {
                let attacker_team = team.opponent();
                match attacker_team {
                    Team::Blue => stats.blue.demos += 1,
                    Team::Orange => stats.orange.demos += 1,
                }
                new_events.push(MatchEvent {
                    tick,
                    time: elapsed_secs,
                    kind: EventKind::Demo,
                    team: Some(attacker_team),
                    car_id: Some(car_id),
                    pos: Some([cs.pos.x, cs.pos.y, cs.pos.z]),
                    detail: format!("{:?} demolished {:?} car!", attacker_team, team),
                });
            }
            prev_demoed.insert(car_id, cs.is_demoed);

            if cs.ball_hit_info.is_valid {
                let last_hit = *prev_hit_tick.get(&car_id).unwrap_or(&0);
                if cs.ball_hit_info.tick_count_when_hit > last_hit {
                    prev_hit_tick.insert(car_id, cs.ball_hit_info.tick_count_when_hit);
                    ball_touched_since_kickoff = true;
                    car_tel[idx].touches += 1;
                    match team {
                        Team::Blue => stats.blue.touches += 1,
                        Team::Orange => stats.orange.touches += 1,
                    }

                    // Aerial touch check. Wheels register the ball itself as ground, so also
                    // accept a car that was airborne on the previous tick.
                    let airborne = !cs.is_on_ground || car_tel[idx].was_airborne;
                    if airborne && ball_state.pos.z > 320.0 {
                        match team {
                            Team::Blue => stats.blue.aerial_touches += 1,
                            Team::Orange => stats.orange.aerial_touches += 1,
                        }
                        new_events.push(MatchEvent {
                            tick,
                            time: elapsed_secs,
                            kind: EventKind::AerialTouch,
                            team: Some(team),
                            car_id: Some(car_id),
                            pos: Some(ball_snap.pos),
                            detail: format!("{:?} aerial touch (z={:.0})", team, ball_state.pos.z),
                        });
                    }

                    // Save check: defender clears an active incoming shot
                    if let Some((def_team, shot_tick)) = active_threat_for {
                        if def_team == team
                            && tick.saturating_sub(shot_tick) <= BOT_HZ * 3
                            && ball_state.vel.y * team.attack_y_sign() > -100.0
                        {
                            match team {
                                Team::Blue => stats.blue.saves += 1,
                                Team::Orange => stats.orange.saves += 1,
                            }
                            new_events.push(MatchEvent {
                                tick,
                                time: elapsed_secs,
                                kind: EventKind::Save,
                                team: Some(team),
                                car_id: Some(car_id),
                                pos: Some(ball_snap.pos),
                                detail: format!("{:?} clutch save!", team),
                            });
                            active_threat_for = None;
                        }
                    }

                    // Shot check: ball heading into opponent's net
                    if ball_state.vel.y * team.attack_y_sign() > 450.0
                        && arena.is_ball_probably_going_in(Some(2.0), Some(140.0))
                    {
                        match team {
                            Team::Blue => stats.blue.shots += 1,
                            Team::Orange => stats.orange.shots += 1,
                        }
                        active_threat_for = Some((team.opponent(), tick));
                        new_events.push(MatchEvent {
                            tick,
                            time: elapsed_secs,
                            kind: EventKind::Shot,
                            team: Some(team),
                            car_id: Some(car_id),
                            pos: Some(ball_snap.pos),
                            detail: format!("{:?} shot on target", team),
                        });
                    }
                }
            }
        }

        for (snap, tel) in car_snaps.iter().zip(&mut car_tel) {
            tel.was_airborne = !snap.on_ground;
        }

        // Collect controls and intents from bots
        let mut car_frames: Vec<CarFrame> = Vec::with_capacity(slots.len());
        let mut rs_controls_batch: Vec<(u32, rocketsim_rs::sim::CarControls)> =
            Vec::with_capacity(slots.len());

        for (idx, slot) in slots.iter_mut().enumerate() {
            let (car_id, team) = roster[idx];
            let obs = BotObservation {
                tick,
                time_remaining,
                is_overtime,
                is_kickoff_pause: kickoff_pause_left > 0,
                score_blue,
                score_orange,
                my_car_id: car_id,
                my_team: team,
                ball: ball_snap.clone(),
                cars: car_snaps.clone(),
                pads: pad_snaps.clone(),
                beacons: Vec::new(),
                volley: None,
            };

            let step_start = Instant::now();
            let (controls, raw_intent) = if goal_hold_left > 0 {
                (CarControls::default(), None)
            } else {
                match slot.controller.step(&obs) {
                    Ok(out) => {
                        consecutive_faults.insert(car_id, 0);
                        (out.controls.clamped(), out.intent.map(|i| i.sanitized()))
                    }
                    Err(fault) => {
                        let count = consecutive_faults.entry(car_id).or_insert(0);
                        *count += 1;
                        match team {
                            Team::Blue => stats.blue.bot_faults += 1,
                            Team::Orange => stats.orange.bot_faults += 1,
                        }
                        if *count == 1 || *count % 15 == 0 {
                            new_events.push(MatchEvent {
                                tick,
                                time: elapsed_secs,
                                kind: EventKind::BotFault,
                                team: Some(team),
                                car_id: Some(car_id),
                                pos: Some(car_snaps[idx].pos),
                                detail: format!("{} fault: {}", slot.controller.id(), fault),
                            });
                        }
                        if *count >= config.max_consecutive_faults {
                            forfeited_by.get_or_insert(team);
                        }
                        (CarControls::default(), None)
                    }
                }
            };
            let step_us = step_start.elapsed().as_secs_f64() * 1_000_000.0;
            let entry = step_us_sum.entry(team).or_insert((0.0, 0));
            entry.0 += step_us;
            entry.1 += 1;

            // Emit intent when role/label changes OR at 6 Hz (every 5 ticks) to keep 3v3 replays compact
            let intent_to_store = match raw_intent {
                Some(intent) => {
                    let text_changed = last_intent.get(&car_id).map_or(true, |prev| {
                        prev.role != intent.role || prev.label != intent.label
                    });
                    if text_changed || tick % 5 == 0 {
                        last_intent.insert(car_id, intent.clone());
                        Some(intent)
                    } else {
                        None
                    }
                }
                None => None,
            };

            let applied_controls = if kickoff_pause_left > 0 {
                CarControls::default()
            } else {
                controls
            };
            rs_controls_batch.push((car_id, controls_to_rs(applied_controls)));

            let snap = &car_snaps[idx];
            car_frames.push(CarFrame {
                id: snap.id,
                team: snap.team,
                pos: snap.pos,
                vel: snap.vel,
                forward: snap.forward,
                right: snap.right,
                up: snap.up,
                boost: snap.boost,
                on_ground: snap.on_ground,
                is_supersonic: snap.is_supersonic,
                is_demoed: snap.is_demoed,
                controls: applied_controls,
                intent: intent_to_store,
            });
        }

        // Check goal detection (only when actively playing)
        let mut end_match_now = forfeited_by.is_some();
        if goal_hold_left == 0 && kickoff_pause_left == 0 && arena.is_ball_scored() {
            let scoring_team = if ball_state.pos.y > 0.0 {
                Team::Blue
            } else {
                Team::Orange
            };
            match scoring_team {
                Team::Blue => {
                    score_blue += 1;
                    stats.blue.goals += 1;
                }
                Team::Orange => {
                    score_orange += 1;
                    stats.orange.goals += 1;
                }
            }
            active_threat_for = None;
            goal_hold_left = config.goal_hold_ticks;
            new_events.push(MatchEvent {
                tick,
                time: elapsed_secs,
                kind: EventKind::Goal,
                team: Some(scoring_team),
                car_id: None,
                pos: Some(ball_snap.pos),
                detail: format!(
                    "GOAL {:?}! ({} - {})",
                    scoring_team, score_blue, score_orange
                ),
            });
            if is_overtime {
                // Golden goal ends match after brief celebration hold
                goal_hold_left = 20;
            }
        }

        let frame = ReplayFrame {
            tick,
            time_remaining,
            is_overtime,
            score_blue,
            score_orange,
            ball_pos: ball_snap.pos,
            ball_vel: ball_snap.vel,
            ball_ang_vel: ball_snap.ang_vel,
            cars: car_frames,
            pad_active_mask: pad_mask,
            markers: Vec::new(),
        };

        // Accumulate 3v3 positioning & boost diagnostics during live play
        if kickoff_pause_left == 0 && goal_hold_left == 0 {
            for (team, tel) in [(Team::Blue, &mut tel_blue), (Team::Orange, &mut tel_orange)] {
                tel.active_ticks += 1;
                let mut near_ball_count = 0_u32;
                let y_sign = team.attack_y_sign();
                for c in &frame.cars {
                    if c.team != team || c.is_demoed {
                        continue;
                    }
                    let d = ((c.pos[0] - frame.ball_pos[0]).powi(2)
                        + (c.pos[1] - frame.ball_pos[1]).powi(2))
                    .sqrt();
                    if d < 650.0 {
                        near_ball_count += 1;
                    }
                    tel.car_samples += 1;
                    tel.dist_sum += d as f64;
                    tel.boost_sum += c.boost as f64;
                    if c.boost < 5.0 {
                        tel.zero_boost_samples += 1;
                    }
                    if c.pos[1] * y_sign > 0.0 {
                        tel.off_half_samples += 1;
                    }
                }
                if near_ball_count >= 2 {
                    tel.double_commit_ticks += 1;
                }
            }
            for (c, tel) in frame.cars.iter().zip(&mut car_tel) {
                if c.is_demoed {
                    tel.last_pos = None;
                    continue;
                }
                let pos = [c.pos[0], c.pos[1]];
                if let Some(prev) = tel.last_pos {
                    let d = (pos[0] - prev[0]).hypot(pos[1] - prev[1]);
                    if d <= MAX_STEP_UU {
                        tel.distance += f64::from(d);
                    }
                }
                tel.last_pos = Some(pos);
                tel.live_ticks += 1;
                tel.cells.insert((
                    (pos[0] / COVERAGE_CELL).floor().clamp(-4.0, 3.0) as i32,
                    (pos[1] / COVERAGE_CELL).floor().clamp(-5.0, 4.0) as i32,
                ));
            }
        } else {
            car_tel.iter_mut().for_each(|t| t.last_pos = None);
        }

        header.final_score_blue = score_blue;
        header.final_score_orange = score_orange;

        if !new_events.is_empty() {
            events.extend(new_events.iter().cloned());
        }
        on_frame(&header, &frame, &new_events);
        frames.push(frame);

        if end_match_now {
            break;
        }

        // Advance simulation state
        if kickoff_pause_left > 0 {
            kickoff_pause_left -= 1;
        } else if goal_hold_left > 0 {
            goal_hold_left -= 1;
            arena.pin_mut().set_all_controls(&rs_controls_batch)?;
            stepper.step(arena.pin_mut(), TICKS_PER_BOT_STEP);
            if goal_hold_left == 0 {
                if is_overtime && score_blue != score_orange {
                    break;
                }
                stepper.kickoff(arena.pin_mut());
                kickoff_pause_left = config.kickoff_pause_ticks;
                ball_touched_since_kickoff = false;
                events.push(MatchEvent {
                    tick: tick + 1,
                    time: (tick + 1) as f32 * dt,
                    kind: EventKind::Kickoff,
                    team: None,
                    car_id: None,
                    pos: Some([0.0, 0.0, arena_dims::BALL_RADIUS]),
                    detail: "Kickoff reset".to_string(),
                });
            }
        } else {
            arena.pin_mut().set_all_controls(&rs_controls_batch)?;
            stepper.step(arena.pin_mut(), TICKS_PER_BOT_STEP);

            // The clock starts once the ball is touched after kickoff
            if ball_touched_since_kickoff {
                if !is_overtime {
                    time_remaining = (time_remaining - dt).max(0.0);
                    if time_remaining <= 0.0 {
                        let b = arena.pin_mut().get_ball();
                        // Zero-second rule: match ends once ball touches the ground
                        if b.pos.z <= arena_dims::BALL_RADIUS + 8.0 {
                            if score_blue == score_orange {
                                is_overtime = true;
                                overtime_elapsed = 0.0;
                                stepper.kickoff(arena.pin_mut());
                                kickoff_pause_left = config.kickoff_pause_ticks;
                                ball_touched_since_kickoff = false;
                                events.push(MatchEvent {
                                    tick: tick + 1,
                                    time: (tick + 1) as f32 * dt,
                                    kind: EventKind::Overtime,
                                    team: None,
                                    car_id: None,
                                    pos: Some([0.0, 0.0, arena_dims::BALL_RADIUS]),
                                    detail: "OVERTIME — Next goal wins!".to_string(),
                                });
                            } else {
                                end_match_now = true;
                            }
                        }
                    }
                } else {
                    overtime_elapsed += dt;
                    time_remaining = overtime_elapsed;
                    if overtime_elapsed >= config.max_overtime_secs {
                        end_match_now = true;
                    }
                }
            }
        }

        tick += 1;
        if end_match_now {
            break;
        }
    }

    let winner = if let Some(loser) = forfeited_by {
        Some(loser.opponent())
    } else if score_blue > score_orange {
        Some(Team::Blue)
    } else if score_orange > score_blue {
        Some(Team::Orange)
    } else {
        None
    };

    header.final_score_blue = score_blue;
    header.final_score_orange = score_orange;
    header.winner = winner;
    header.forfeited_by = forfeited_by;
    header.duration_secs = tick as f32 * dt;

    if let Some((sum, n)) = step_us_sum.get(&Team::Blue) {
        stats.blue.avg_step_us = (*sum / (*n).max(1) as f64) as f32;
    }
    if let Some((sum, n)) = step_us_sum.get(&Team::Orange) {
        stats.orange.avg_step_us = (*sum / (*n).max(1) as f64) as f32;
    }
    for (ts, tel) in [(&mut stats.blue, &tel_blue), (&mut stats.orange, &tel_orange)] {
        let cs = tel.car_samples.max(1) as f64;
        let at = tel.active_ticks.max(1) as f64;
        ts.avg_dist_to_ball = (tel.dist_sum / cs) as f32;
        ts.double_commit_pct = ((tel.double_commit_ticks as f64 / at) * 100.0) as f32;
        ts.avg_boost = (tel.boost_sum / cs) as f32;
        ts.zero_boost_pct = ((tel.zero_boost_samples as f64 / cs) * 100.0) as f32;
        ts.offensive_half_pct = ((tel.off_half_samples as f64 / cs) * 100.0) as f32;
    }
    stats.car_activity = roster
        .iter()
        .zip(&car_tel)
        .map(|(&(car_id, team), t)| CarActivity {
            car_id,
            team,
            touches: t.touches,
            distance_uu: t.distance as f32,
            avg_speed: (t.distance / (t.live_ticks.max(1) as f64 * f64::from(dt))) as f32,
            cells_visited: t.cells.len() as u32,
        })
        .collect();
    stats.sim_wall_ms = wall_start.elapsed().as_millis() as u64;
    stats.total_ticks = tick;

    events.push(MatchEvent {
        tick,
        time: tick as f32 * dt,
        kind: EventKind::MatchEnd,
        team: winner,
        car_id: None,
        pos: None,
        detail: match winner {
            Some(t) if forfeited_by.is_some() => format!(
                "Match forfeited by {:?} (too many consecutive bot faults): {t:?} wins",
                t.opponent()
            ),
            Some(t) => format!("Match complete: {:?} wins {}-{}", t, score_blue, score_orange),
            None => format!("Match complete: Draw {}-{}", score_blue, score_orange),
        },
    });

    Ok(ReplayFile {
        header,
        events,
        stats,
        frames,
    })
}

/// Extract a compact, LLM-friendly diagnostics report (stats, double-commit %, pre-goal snapshots, faults).
pub fn build_diagnostics(replay: &ReplayFile) -> MatchDiagnostics {
    let mut goals = Vec::new();
    let mut faults = Vec::new();

    for ev in &replay.events {
        match ev.kind {
            EventKind::Goal => {
                let scoring_team = ev.team.unwrap_or(Team::Blue);
                let goal_idx = (ev.tick as usize).min(replay.frames.len().saturating_sub(1));
                let pre_idx = goal_idx.saturating_sub(BOT_HZ as usize * 3 / 2); // 1.5s before goal
                let ball_speed = replay
                    .frames
                    .get(goal_idx)
                    .map(|f| {
                        (f.ball_vel[0].powi(2) + f.ball_vel[1].powi(2) + f.ball_vel[2].powi(2))
                            .sqrt()
                    })
                    .unwrap_or(0.0);

                // Restore latest known intent for each car up to `pre_idx`
                let mut latest_intents: HashMap<u32, (String, String)> = HashMap::new();
                let scan_start = pre_idx.saturating_sub(12);
                for f in &replay.frames[scan_start..=pre_idx] {
                    for c in &f.cars {
                        if let Some(intent) = &c.intent {
                            latest_intents
                                .insert(c.id, (intent.role.clone(), intent.label.clone()));
                        }
                    }
                }

                let mut blue_before = Vec::new();
                let mut orange_before = Vec::new();
                if let Some(f) = replay.frames.get(pre_idx) {
                    for c in &f.cars {
                        let (role, label) = latest_intents
                            .get(&c.id)
                            .cloned()
                            .unwrap_or_else(|| ("unknown".into(), "".into()));
                        let m = CarMoment {
                            car_id: c.id,
                            pos: [c.pos[0].round(), c.pos[1].round(), c.pos[2].round()],
                            boost: c.boost.round(),
                            role,
                            label,
                        };
                        match c.team {
                            Team::Blue => blue_before.push(m),
                            Team::Orange => orange_before.push(m),
                        }
                    }
                }

                goals.push(GoalBreakdown {
                    time: (ev.time * 10.0).round() / 10.0,
                    scoring_team,
                    ball_speed: ball_speed.round(),
                    blue_cars_before: blue_before,
                    orange_cars_before: orange_before,
                });
            }
            EventKind::BotFault => {
                if faults.len() < 12 {
                    faults.push(format!("[{:.1}s] {}", ev.time, ev.detail));
                }
            }
            _ => {}
        }
    }

    MatchDiagnostics {
        match_id: replay.header.match_id.clone(),
        mode: replay.header.mode.clone(),
        seed: replay.header.seed,
        duration_secs: replay.header.duration_secs,
        blue_bot: replay.header.blue_bot.clone(),
        orange_bot: replay.header.orange_bot.clone(),
        controllers: replay.header.controllers.clone(),
        score_blue: replay.header.final_score_blue,
        score_orange: replay.header.final_score_orange,
        winner: replay.header.winner,
        stats: replay.stats.clone(),
        goals,
        faults,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::IdleBot;

    #[test]
    fn a_team_is_named_after_what_its_controllers_share() {
        assert_eq!(team_name(&[]), "none");
        assert_eq!(team_name(&["js:bot", "js:bot", "js:bot"]), "js:bot");
        assert_eq!(team_name(&["js:app/car1", "js:app/bot", "js:app/car3"]), "js:app");
        assert_eq!(team_name(&["js:app/bot", "js:app/bot"]), "js:app");
        assert_eq!(team_name(&["js:a", "native:aerial", "js:a"]), "js:a + native:aerial + js:a");
        assert_eq!(team_name(&["js:app/bot", "js:b"]), "js:app/bot + js:b");
    }

    #[test]
    fn replay_header_names_the_physics_world() {
        let low_gravity = MutatorSpec { gravity: Some([0.0, 0.0, -240.0]), ..Default::default() };
        for (mutators, name, want) in [
            (MutatorSpec::default(), None, STANDARD_PROFILE),
            (low_gravity.clone(), None, CUSTOM_PROFILE),
            (low_gravity, Some("moon"), "moon"),
        ] {
            let slots = vec![BotSlot { team: Team::Blue, controller: Box::new(IdleBot) }];
            let cfg = MatchConfig {
                duration_secs: 0.5,
                max_overtime_secs: 0.0,
                mutators,
                physics_profile: name.map(str::to_string),
                ..Default::default()
            };
            let replay = run_match(&cfg, slots, |live, _, _| assert_eq!(live.physics_profile, want));
            let bytes = replay.unwrap().to_gzip_bytes().unwrap();
            let header = ReplayFile::from_gzip_bytes(&bytes).unwrap().header;
            assert_eq!(header.physics_profile, want);
        }
    }
}
