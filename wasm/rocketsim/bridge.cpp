#include <emscripten/emscripten.h>
#include <algorithm>
#include <cstdint>
#include <map>
#include <vector>

#include "RocketSim.h"

using namespace RocketSim;

// Upstream identifiers used by this bridge, under this project's own names.
static constexpr GameMode kVehicularSoccer = GameMode::SOCCAR;
static const CarConfig& kStandardCar = CAR_CONFIG_OCTANE;

extern "C" {

EMSCRIPTEN_KEEPALIVE
int rs_init_from_cmf(const uint8_t* data, int len) {
    if (!data || len <= 8) return 0;
    if (RocketSim::GetStage() == RocketSimStage::INITIALIZED) return 1;
    FileData bytes(data, data + len);
    std::map<GameMode, std::vector<FileData>> meshMap;
    meshMap[kVehicularSoccer] = { std::move(bytes) };
    RocketSim::InitFromMem(meshMap, true);
    return RocketSim::GetStage() == RocketSimStage::INITIALIZED ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE
void* rs_arena_create(float tick_rate) {
    return static_cast<void*>(Arena::Create(kVehicularSoccer, {}, tick_rate > 0 ? tick_rate : 120.f));
}

EMSCRIPTEN_KEEPALIVE
void rs_arena_set_physics_profile(void* ptr, int profile_id) {
    if (!ptr) return;
    auto* arena = static_cast<Arena*>(ptr);
    MutatorConfig cfg(kVehicularSoccer);
    if (profile_id == 1) {
        // lunar_drift / mystery_alpha (matches crates/verifier/src/profiles.rs)
        cfg.gravity = Vec(0.f, 0.f, -240.f);
        cfg.carWorldFriction = 0.14f;
        cfg.ballWorldRestitution = 0.88f;
        cfg.ballDrag = 0.015f;
        cfg.boostAccelAir = 1480.f;
        cfg.boostAccelGround = 1280.f;
        cfg.jumpImmediateForce = 360.f;
    } else if (profile_id == 2) {
        // crosswind_gale / mystery_beta (matches crates/verifier/src/profiles.rs)
        cfg.gravity = Vec(290.f, 0.f, -780.f);
        cfg.ballDrag = 0.095f;
        cfg.ballMass = 52.f;
        cfg.ballWorldRestitution = 0.52f;
        cfg.boostAccelGround = 1320.f;
        cfg.boostAccelAir = 1260.f;
    } else if (profile_id == 3) {
        // Sky courier and crossed wires (matches courier_world in crates/sim/src/courier.rs)
        cfg.boostUsedPerSecond = 0.f;
    }
    arena->SetMutatorConfig(cfg);
}

EMSCRIPTEN_KEEPALIVE
void rs_arena_destroy(void* ptr) {
    if (!ptr) return;
    delete static_cast<Arena*>(ptr);
}

EMSCRIPTEN_KEEPALIVE
int rs_arena_add_car(void* ptr, int team_idx) {
    if (!ptr) return 0;
    auto* arena = static_cast<Arena*>(ptr);
    Team t = (team_idx == 0) ? Team::BLUE : Team::ORANGE;
    Car* car = arena->AddCar(t, kStandardCar);
    return car ? static_cast<int>(car->id) : 0;
}

EMSCRIPTEN_KEEPALIVE
void rs_arena_reset_kickoff(void* ptr, int seed) {
    if (!ptr) return;
    static_cast<Arena*>(ptr)->ResetToRandomKickoff(seed);
}

EMSCRIPTEN_KEEPALIVE
void rs_arena_set_ball_state(
    void* ptr,
    float px, float py, float pz,
    float vx, float vy, float vz
) {
    if (!ptr) return;
    auto* arena = static_cast<Arena*>(ptr);
    BallState bs{};
    bs.pos = Vec(px, py, pz);
    bs.vel = Vec(vx, vy, vz);
    bs.angVel = Vec(0, 0, 0);
    arena->ball->SetState(bs);
}

EMSCRIPTEN_KEEPALIVE
void rs_arena_set_car_state(
    void* ptr,
    uint32_t car_id,
    float px, float py, float pz,
    float vx, float vy, float vz,
    float yaw, float pitch, float roll,
    float boost
) {
    if (!ptr) return;
    auto* arena = static_cast<Arena*>(ptr);
    Car* car = arena->GetCar(car_id);
    if (!car) return;
    CarState cs{};
    cs.pos = Vec(px, py, pz);
    cs.vel = Vec(vx, vy, vz);
    cs.rotMat = Angle(yaw, pitch, roll).ToRotMat();
    cs.boost = boost;
    car->SetState(cs);
}

EMSCRIPTEN_KEEPALIVE
void rs_arena_set_car_controls(
    void* ptr,
    uint32_t car_id,
    float throttle, float steer,
    float pitch, float yaw, float roll,
    int jump, int boost, int handbrake
) {
    if (!ptr) return;
    auto* arena = static_cast<Arena*>(ptr);
    Car* car = arena->GetCar(car_id);
    if (!car) return;
    CarControls c{};
    c.throttle = throttle;
    c.steer = steer;
    c.pitch = pitch;
    c.yaw = yaw;
    c.roll = roll;
    c.jump = jump != 0;
    c.boost = boost != 0;
    c.handbrake = handbrake != 0;
    car->controls = c;
}

EMSCRIPTEN_KEEPALIVE
void rs_arena_step(void* ptr, int ticks) {
    if (!ptr) return;
    static_cast<Arena*>(ptr)->Step(ticks);
}

// The engine always boosts along `forward`; add what a bent thruster changes about that. Call after
// every single tick. Same as bend_boost in crates/sim/src/episode.rs.
EMSCRIPTEN_KEEPALIVE
void rs_arena_bend_boost(void* ptr, uint32_t car_id, float forward, float right, float up) {
    if (!ptr) return;
    auto* arena = static_cast<Arena*>(ptr);
    Car* car = arena->GetCar(car_id);
    if (!car) return;
    CarState cs = car->GetState();
    if (!cs.isBoosting || cs.isDemoed) return;
    const float dv = arena->GetMutatorConfig().boostAccelAir / arena->GetTickRate();
    const RotMat& m = cs.rotMat;
    cs.vel += m.forward * ((forward - 1.f) * dv) + m.right * (right * dv) + m.up * (up * dv);
    car->SetState(cs);
}

EMSCRIPTEN_KEEPALIVE
int rs_arena_is_ball_scored(void* ptr) {
    if (!ptr) return 0;
    return static_cast<Arena*>(ptr)->IsBallScored() ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE
int rs_arena_get_static_pads(void* ptr, float* out_buf) {
    if (!ptr || !out_buf) return 0;
    auto* arena = static_cast<Arena*>(ptr);
    const auto& pads = arena->GetBoostPads();
    int idx = 0;
    for (const BoostPad* pad : pads) {
        out_buf[idx++] = pad->config.pos.x;
        out_buf[idx++] = pad->config.pos.y;
        out_buf[idx++] = pad->config.pos.z;
        out_buf[idx++] = pad->config.isBig ? 1.f : 0.f;
    }
    return static_cast<int>(pads.size());
}

/**
 * Compact zero-allocation state read into a pre-allocated Float32Array:
 *   [0..2]   ball pos
 *   [3..5]   ball vel
 *   [6..8]   ball angVel
 *   [9]      isBallScored (0/1)
 *   [10]     numPads
 *   [11]     numCars
 *   [12 .. 12 + numPads*2 - 1] pad [isActive, cooldown]
 *   [12 + numPads*2 ..] cars sorted by id, 34 floats each
 */
EMSCRIPTEN_KEEPALIVE
int rs_arena_read_state(void* ptr, float* out) {
    if (!ptr || !out) return 0;
    auto* arena = static_cast<Arena*>(ptr);
    BallState bs = arena->ball->GetState();
    const auto& pads = arena->GetBoostPads();

    std::vector<Car*> cars(arena->GetCars().begin(), arena->GetCars().end());
    std::sort(cars.begin(), cars.end(), [](Car* a, Car* b) { return a->id < b->id; });

    int o = 0;
    out[o++] = bs.pos.x;
    out[o++] = bs.pos.y;
    out[o++] = bs.pos.z;
    out[o++] = bs.vel.x;
    out[o++] = bs.vel.y;
    out[o++] = bs.vel.z;
    out[o++] = bs.angVel.x;
    out[o++] = bs.angVel.y;
    out[o++] = bs.angVel.z;
    out[o++] = arena->IsBallScored() ? 1.f : 0.f;
    out[o++] = static_cast<float>(pads.size());
    out[o++] = static_cast<float>(cars.size());

    for (const BoostPad* pad : pads) {
        BoostPadState ps = pad->GetState();
        out[o++] = ps.isActive ? 1.f : 0.f;
        out[o++] = ps.cooldown;
    }

    for (Car* car : cars) {
        CarState cs = car->GetState();
        bool hasFlip = cs.isOnGround || (!cs.hasFlipped && !cs.hasDoubleJumped && cs.airTimeSinceJump < 1.25f);
        int flags = (cs.lastControls.jump ? 1 : 0) |
                    (cs.lastControls.boost ? 2 : 0) |
                    (cs.lastControls.handbrake ? 4 : 0);

        out[o++] = static_cast<float>(car->id);
        out[o++] = (car->team == Team::BLUE) ? 0.f : 1.f;
        out[o++] = cs.pos.x;
        out[o++] = cs.pos.y;
        out[o++] = cs.pos.z;
        out[o++] = cs.vel.x;
        out[o++] = cs.vel.y;
        out[o++] = cs.vel.z;
        out[o++] = cs.angVel.x;
        out[o++] = cs.angVel.y;
        out[o++] = cs.angVel.z;
        out[o++] = cs.rotMat.forward.x;
        out[o++] = cs.rotMat.forward.y;
        out[o++] = cs.rotMat.forward.z;
        out[o++] = cs.rotMat.right.x;
        out[o++] = cs.rotMat.right.y;
        out[o++] = cs.rotMat.right.z;
        out[o++] = cs.rotMat.up.x;
        out[o++] = cs.rotMat.up.y;
        out[o++] = cs.rotMat.up.z;
        out[o++] = cs.boost;
        out[o++] = cs.isOnGround ? 1.f : 0.f;
        out[o++] = hasFlip ? 1.f : 0.f;
        out[o++] = cs.isSupersonic ? 1.f : 0.f;
        out[o++] = cs.isDemoed ? 1.f : 0.f;
        out[o++] = cs.demoRespawnTimer;
        out[o++] = cs.ballHitInfo.isValid ? 1.f : 0.f;
        out[o++] = static_cast<float>(cs.ballHitInfo.tickCountWhenHit);
        out[o++] = cs.lastControls.throttle;
        out[o++] = cs.lastControls.steer;
        out[o++] = cs.lastControls.pitch;
        out[o++] = cs.lastControls.yaw;
        out[o++] = cs.lastControls.roll;
        out[o++] = static_cast<float>(flags);
    }

    return o;
}

} // extern "C"
