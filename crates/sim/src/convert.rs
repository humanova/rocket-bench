use rocket_bench_protocol::{
    BallSnapshot, CarControls, CarSnapshot, PadSnapshot, PadStatic, Team,
};
use rocketsim_rs::{
    math::Vec3 as RsVec3,
    sim::{
        Arena, BallState, CarControls as RsCarControls, CarState, Team as RsTeam,
    },
};
use std::pin::Pin;

#[inline]
pub fn vec3_to_arr(v: RsVec3) -> [f32; 3] {
    [v.x, v.y, v.z]
}

#[inline]
pub fn team_from_rs(t: RsTeam) -> Team {
    match t {
        RsTeam::Blue => Team::Blue,
        RsTeam::Orange => Team::Orange,
    }
}

#[inline]
pub fn team_to_rs(t: Team) -> RsTeam {
    match t {
        Team::Blue => RsTeam::Blue,
        Team::Orange => RsTeam::Orange,
    }
}

#[inline]
pub fn controls_to_rs(c: CarControls) -> RsCarControls {
    let c = c.clamped();
    RsCarControls {
        throttle: c.throttle,
        steer: c.steer,
        pitch: c.pitch,
        yaw: c.yaw,
        roll: c.roll,
        jump: c.jump,
        boost: c.boost,
        handbrake: c.handbrake,
    }
}

#[inline]
pub fn controls_from_rs(c: RsCarControls) -> CarControls {
    CarControls {
        throttle: c.throttle,
        steer: c.steer,
        pitch: c.pitch,
        yaw: c.yaw,
        roll: c.roll,
        jump: c.jump,
        boost: c.boost,
        handbrake: c.handbrake,
    }
}

pub fn ball_snapshot(b: &BallState) -> BallSnapshot {
    BallSnapshot {
        pos: vec3_to_arr(b.pos),
        vel: vec3_to_arr(b.vel),
        ang_vel: vec3_to_arr(b.ang_vel),
    }
}

pub fn car_snapshot(id: u32, team: Team, cs: &CarState) -> CarSnapshot {
    let has_flip = cs.is_on_ground || (!cs.has_flipped && !cs.has_double_jumped && cs.air_time_since_jump < 1.25);
    CarSnapshot {
        id,
        team,
        pos: vec3_to_arr(cs.pos),
        vel: vec3_to_arr(cs.vel),
        ang_vel: vec3_to_arr(cs.ang_vel),
        forward: vec3_to_arr(cs.rot_mat.forward),
        right: vec3_to_arr(cs.rot_mat.right),
        up: vec3_to_arr(cs.rot_mat.up),
        boost: cs.boost,
        on_ground: cs.is_on_ground,
        has_flip,
        is_supersonic: cs.is_supersonic,
        is_demoed: cs.is_demoed,
        demo_timer: cs.demo_respawn_timer,
        controls: controls_from_rs(cs.last_controls),
    }
}

pub fn extract_static_pads(arena: &Arena) -> Vec<PadStatic> {
    arena
        .iter_pad_config()
        .enumerate()
        .map(|(i, cfg)| PadStatic {
            id: i as u8,
            pos: vec3_to_arr(cfg.position),
            is_big: cfg.is_big,
        })
        .collect()
}

pub fn extract_pads(arena: &Arena) -> (Vec<PadSnapshot>, u64) {
    let mut pads = Vec::with_capacity(arena.num_pads());
    let mut mask = 0_u64;
    for (i, pad) in arena.iter_pads().enumerate() {
        if pad.state.is_active && i < 64 {
            mask |= 1_u64 << i;
        }
        pads.push(PadSnapshot {
            id: i as u8,
            pos: vec3_to_arr(pad.config.position),
            is_big: pad.config.is_big,
            is_active: pad.state.is_active,
            cooldown: pad.state.cooldown,
        });
    }
    (pads, mask)
}

pub fn snapshot_cars(mut arena: Pin<&mut Arena>, roster: &[(u32, Team)]) -> Vec<CarSnapshot> {
    roster
        .iter()
        .map(|&(id, team)| {
            let cs = arena.as_mut().get_car(id);
            car_snapshot(id, team, &cs)
        })
        .collect()
}
