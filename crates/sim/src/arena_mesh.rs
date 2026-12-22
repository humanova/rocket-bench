use rocket_bench_protocol::{ArenaMeshData, arena_dims};
use std::sync::Once;

/// Bullet-to-Unreal conversion used by RocketSim (`BulletLink.h`).
pub const UU_TO_BT: f32 = 1.0 / 50.0;

static INIT_ONCE: Once = Once::new();

/// Initialize RocketSim exactly once.
///
/// If `ROCKET_BENCH_COLLISION_MESH_DIR` is set in the environment, RocketSim loads
/// user-supplied meshes from that directory; otherwise we initialize purely from our own
/// in-memory `.cmf` mesh, procedurally generated from published dimensions (zero external
/// game files needed).
pub fn ensure_rocketsim_initialized() {
    INIT_ONCE.call_once(|| {
        if let Ok(dir) = std::env::var("ROCKET_BENCH_COLLISION_MESH_DIR") {
            if !dir.trim().is_empty() {
                tracing::info!("Initializing RocketSim from custom mesh dir: {dir}");
                rocketsim_rs::init(Some(&dir), true);
                return;
            }
        }
        let mesh = generate_arena_mesh();
        let cmf = encode_cmf_bullet(&mesh);
        tracing::info!(
            verts = mesh.verts.len(),
            tris = mesh.tris.len(),
            bytes = cmf.len(),
            "Initializing RocketSim from the procedurally generated arena mesh"
        );
        rocketsim_rs::init_from_mem(&[cmf.as_slice()], &[]);
    });
}

/// Encode `ArenaMeshData` (stored in Unreal Units) into RocketSim's `.cmf` binary layout
/// scaled to Bullet units (`UU_TO_BT = 1/50`).
///
/// Layout from `CollisionMeshFile.cpp`:
/// - `i32` little-endian: `num_tris`
/// - `i32` little-endian: `num_verts`
/// - `num_tris * [i32; 3]` little-endian vertex indices
/// - `num_verts * [f32; 3]` little-endian vertex coordinates (Bullet units)
pub fn encode_cmf_bullet(mesh: &ArenaMeshData) -> Vec<u8> {
    let mut buf = Vec::with_capacity(8 + mesh.tris.len() * 12 + mesh.verts.len() * 12);
    buf.extend_from_slice(&(mesh.tris.len() as i32).to_le_bytes());
    buf.extend_from_slice(&(mesh.verts.len() as i32).to_le_bytes());
    for tri in &mesh.tris {
        buf.extend_from_slice(&(tri[0] as i32).to_le_bytes());
        buf.extend_from_slice(&(tri[1] as i32).to_le_bytes());
        buf.extend_from_slice(&(tri[2] as i32).to_le_bytes());
    }
    for v in &mesh.verts {
        buf.extend_from_slice(&(v[0] * UU_TO_BT).to_le_bytes());
        buf.extend_from_slice(&(v[1] * UU_TO_BT).to_le_bytes());
        buf.extend_from_slice(&(v[2] * UU_TO_BT).to_le_bytes());
    }
    buf
}

struct MeshBuilder {
    verts: Vec<[f32; 3]>,
    tris: Vec<[u32; 3]>,
}

impl MeshBuilder {
    fn new() -> Self {
        Self {
            verts: Vec::new(),
            tris: Vec::new(),
        }
    }

    fn push_vert(&mut self, v: [f32; 3]) -> u32 {
        let idx = self.verts.len() as u32;
        self.verts.push(v);
        idx
    }

    /// Add a quad oriented so its face normal points roughly along `inward_hint`.
    fn add_quad(&mut self, p0: [f32; 3], p1: [f32; 3], p2: [f32; 3], p3: [f32; 3], inward_hint: [f32; 3]) {
        let e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
        let e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
        let n = [
            e1[1] * e2[2] - e1[2] * e2[1],
            e1[2] * e2[0] - e1[0] * e2[2],
            e1[0] * e2[1] - e1[1] * e2[0],
        ];
        let dot = n[0] * inward_hint[0] + n[1] * inward_hint[1] + n[2] * inward_hint[2];

        let i0 = self.push_vert(p0);
        let i1 = self.push_vert(p1);
        let i2 = self.push_vert(p2);
        let i3 = self.push_vert(p3);

        if dot >= 0.0 {
            self.tris.push([i0, i1, i2]);
            self.tris.push([i0, i2, i3]);
        } else {
            self.tris.push([i0, i2, i1]);
            self.tris.push([i0, i3, i2]);
        }
    }

    /// Add a smooth curved ramp connecting a vertical wall along segment `a -> b` (at floor or ceiling)
    /// where `inward` is a unit 2D normal pointing INTO the arena.
    fn add_wall_ramp(
        &mut self,
        a: [f32; 2],
        b: [f32; 2],
        inward: [f32; 2],
        radius: f32,
        base_z: f32,
        is_ceiling: bool,
        segments: usize,
    ) {
        let z_dir = if is_ceiling { -1.0 } else { 1.0 };
        let mut ring_a = Vec::with_capacity(segments + 1);
        let mut ring_b = Vec::with_capacity(segments + 1);

        // Quarter-circle bevel from wall (angle = 0) to floor/ceiling (angle = pi/2)
        for s in 0..=segments {
            let theta = (s as f32 / segments as f32) * std::f32::consts::FRAC_PI_2;
            let inset = radius * (1.0 - theta.cos());
            let dz = radius * (1.0 - theta.sin()) * z_dir;
            ring_a.push([a[0] + inward[0] * inset, a[1] + inward[1] * inset, base_z + dz]);
            ring_b.push([b[0] + inward[0] * inset, b[1] + inward[1] * inset, base_z + dz]);
        }

        let hint = [inward[0], inward[1], z_dir];
        for s in 0..segments {
            self.add_quad(ring_a[s], ring_b[s], ring_b[s + 1], ring_a[s + 1], hint);
        }
    }
}

/// Arena geometry (Unreal Units), procedurally generated from published dimensions.
///
/// RocketSim already adds infinite analytic planes for the floor (z=0), ceiling (z=2048),
/// and side walls (x=±4096). This mesh supplies the backboards with goal cutouts,
/// recessed goal boxes, 45° corners, and curved floor/ceiling wall ramps so cars drive
/// smoothly onto walls and balls rebound naturally.
pub fn generate_arena_mesh() -> ArenaMeshData {
    let hw = arena_dims::HALF_WIDTH;      // 4096
    let hl = arena_dims::HALF_LENGTH;     // 5120
    let h = arena_dims::HEIGHT;           // 2048
    let cut = arena_dims::CORNER_CUT;     // 1152
    let gw = arena_dims::GOAL_HALF_WIDTH; // 892.755
    let gh = arena_dims::GOAL_HEIGHT;     // 642.775
    let gd = arena_dims::GOAL_DEPTH;      // 880
    let r_floor = arena_dims::FLOOR_WALL_RAMP; // 256
    let r_ceil = arena_dims::CEIL_WALL_RAMP;   // 256

    let cx = hw - cut; // 2944
    let cy = hl - cut; // 3968

    let mut b = MeshBuilder::new();

    // 1. Backboards & recessed goals on both Blue (-Y) and Orange (+Y) ends
    for &y_sign in &[-1.0_f32, 1.0_f32] {
        let y = y_sign * hl;
        let y_back = y_sign * (hl + gd);
        let inward_y = [0.0, -y_sign, 0.0];

        // Backboard left of goal: [-cx, -gw] x [0, h]
        b.add_quad(
            [-cx, y, 0.0],
            [-gw, y, 0.0],
            [-gw, y, h],
            [-cx, y, h],
            inward_y,
        );
        // Backboard right of goal: [gw, cx] x [0, h]
        b.add_quad(
            [gw, y, 0.0],
            [cx, y, 0.0],
            [cx, y, h],
            [gw, y, h],
            inward_y,
        );
        // Backboard above goal crossbar: [-gw, gw] x [gh, h]
        b.add_quad(
            [-gw, y, gh],
            [gw, y, gh],
            [gw, y, h],
            [-gw, y, h],
            inward_y,
        );

        // Goal interior: back wall, left wall, right wall, ceiling
        b.add_quad(
            [-gw, y_back, 0.0],
            [gw, y_back, 0.0],
            [gw, y_back, gh],
            [-gw, y_back, gh],
            inward_y,
        );
        // Left inner goal wall (x = -gw, inward +X)
        b.add_quad(
            [-gw, y, 0.0],
            [-gw, y_back, 0.0],
            [-gw, y_back, gh],
            [-gw, y, gh],
            [1.0, 0.0, 0.0],
        );
        // Right inner goal wall (x = +gw, inward -X)
        b.add_quad(
            [gw, y, 0.0],
            [gw, y_back, 0.0],
            [gw, y_back, gh],
            [gw, y, gh],
            [-1.0, 0.0, 0.0],
        );
        // Goal ceiling (z = gh, inward -Z)
        b.add_quad(
            [-gw, y, gh],
            [gw, y, gh],
            [gw, y_back, gh],
            [-gw, y_back, gh],
            [0.0, 0.0, -1.0],
        );

        // Floor ramps along backboards outside goal posts (leave small clearance at post)
        let post_margin = 48.0;
        b.add_wall_ramp([-cx, y], [-gw - post_margin, y], [0.0, -y_sign], r_floor, 0.0, false, 4);
        b.add_wall_ramp([gw + post_margin, y], [cx, y], [0.0, -y_sign], r_floor, 0.0, false, 4);

        // Ceiling ramp across full backboard width
        b.add_wall_ramp([-cx, y], [cx, y], [0.0, -y_sign], r_ceil, h, true, 3);
    }

    // 2. Side wall floor & ceiling ramps (RocketSim provides vertical side planes at x = ±hw)
    for &x_sign in &[-1.0_f32, 1.0_f32] {
        let x = x_sign * hw;
        b.add_wall_ramp([x, -cy], [x, cy], [-x_sign, 0.0], r_floor, 0.0, false, 4);
        b.add_wall_ramp([x, -cy], [x, cy], [-x_sign, 0.0], r_ceil, h, true, 3);
    }

    // 3. Four 45° beveled corner walls + their curved floor & ceiling ramps
    let inv_sqrt2 = std::f32::consts::FRAC_1_SQRT_2;
    for &x_sign in &[-1.0_f32, 1.0_f32] {
        for &y_sign in &[-1.0_f32, 1.0_f32] {
            let p_a = [x_sign * cx, y_sign * hl];
            let p_b = [x_sign * hw, y_sign * cy];
            let inward_2d = [-x_sign * inv_sqrt2, -y_sign * inv_sqrt2];
            let inward_3d = [inward_2d[0], inward_2d[1], 0.0];

            // Main vertical corner wall
            b.add_quad(
                [p_a[0], p_a[1], 0.0],
                [p_b[0], p_b[1], 0.0],
                [p_b[0], p_b[1], h],
                [p_a[0], p_a[1], h],
                inward_3d,
            );
            // Corner floor & ceiling ramps
            b.add_wall_ramp(p_a, p_b, inward_2d, r_floor, 0.0, false, 4);
            b.add_wall_ramp(p_a, p_b, inward_2d, r_ceil, h, true, 3);
        }
    }

    ArenaMeshData {
        verts: b.verts,
        tris: b.tris,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rocketsim_rs::{
        math::Vec3,
        sim::{Arena, BallState, CarControls, Team},
    };

    #[test]
    fn procedural_mesh_bounces_and_scores_both_goals() {
        ensure_rocketsim_initialized();

        // 1. Orange goal (+Y) shot should score
        {
            let mut arena = Arena::default_standard();
            let mut ball = BallState::default();
            ball.pos = Vec3::new(0.0, 4400.0, 220.0);
            ball.vel = Vec3::new(0.0, 2600.0, 0.0);
            arena.pin_mut().set_ball(ball);

            let mut scored = false;
            for _ in 0..120 {
                arena.pin_mut().step(1);
                if arena.is_ball_scored() {
                    scored = true;
                    break;
                }
            }
            assert!(scored, "Ball shot straight into Orange (+Y) goal must trigger is_ball_scored()");
        }

        // 2. Blue goal (-Y) shot should score
        {
            let mut arena = Arena::default_standard();
            let mut ball = BallState::default();
            ball.pos = Vec3::new(0.0, -4400.0, 220.0);
            ball.vel = Vec3::new(0.0, -2600.0, 0.0);
            arena.pin_mut().set_ball(ball);

            let mut scored = false;
            for _ in 0..120 {
                arena.pin_mut().step(1);
                if arena.is_ball_scored() {
                    scored = true;
                    break;
                }
            }
            assert!(scored, "Ball shot straight into Blue (-Y) goal must trigger is_ball_scored()");
        }

        // 3. Backboard outside goal should rebound the ball back into the field
        {
            let mut arena = Arena::default_standard();
            let mut ball = BallState::default();
            ball.pos = Vec3::new(1800.0, 4400.0, 350.0);
            ball.vel = Vec3::new(0.0, 2200.0, 0.0);
            arena.pin_mut().set_ball(ball);

            arena.pin_mut().step(90);
            let after = arena.pin_mut().get_ball();
            assert!(!arena.is_ball_scored(), "Backboard shot must not score");
            assert!(after.pos.y < 5120.0, "Ball must stay inside arena (got y={})", after.pos.y);
            assert!(after.vel.y < 0.0, "Ball must rebound off backboard (got vy={})", after.vel.y);
        }

        // 4. 45-degree corner wall deflects ball inward
        {
            let mut arena = Arena::default_standard();
            let mut ball = BallState::default();
            ball.pos = Vec3::new(3000.0, 3800.0, 400.0);
            ball.vel = Vec3::new(1800.0, 1800.0, 0.0);
            arena.pin_mut().set_ball(ball);

            arena.pin_mut().step(100);
            let after = arena.pin_mut().get_ball();
            assert!(after.pos.x < 4096.0 && after.pos.y < 5120.0, "Corner must contain ball");
            assert!(after.vel.x < 0.0 && after.vel.y < 0.0, "Corner must reflect velocity inward");
        }

        // 5. Car drives cleanly onto the side wall via floor-wall ramp
        {
            let mut arena = Arena::default_standard();
            let car_id = arena.pin_mut().add_car(Team::Blue, crate::stepper::standard_car_config());
            let mut cs = arena.pin_mut().get_car(car_id);
            cs.pos = Vec3::new(2800.0, 0.0, 20.0);
            cs.rot_mat = rocketsim_rs::math::RotMat::IDENTITY; // forward = +X
            cs.vel = Vec3::new(1200.0, 0.0, 0.0);
            cs.boost = 100.0;
            arena.pin_mut().set_car(car_id, cs).unwrap();

            let mut max_z = 0.0_f32;
            for _ in 0..180 {
                let ctrl = CarControls {
                    throttle: 1.0,
                    boost: true,
                    ..Default::default()
                };
                arena.pin_mut().set_car_controls(car_id, ctrl).unwrap();
                arena.pin_mut().step(1);
                let cur = arena.pin_mut().get_car(car_id);
                max_z = max_z.max(cur.pos.z);
            }
            assert!(max_z > 300.0, "Car must climb side wall ramp smoothly (max_z={max_z})");
        }
    }
}
