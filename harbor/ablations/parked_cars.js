// Ablation, appended to the squad oracle by verify-local.sh: one real attacker, two parked cars.
// It wins matches with a near-zero double-commit rate, so only the per-car participation floors can
// tell it from a coordinated squad.
{
  const inner = RocketBotModule.bot;
  RocketBotModule = {
    bot: {
      reset(meta) { inner.reset(meta); },
      step(obs) {
        const mates = obs.cars.filter((c) => c.team === obs.my_team).map((c) => c.id).sort((a, b) => a - b);
        const slot = mates.indexOf(obs.my_car_id);
        if (slot === 0) return { controls: act(obs)[0] };
        const car = obs.cars.find((c) => c.id === obs.my_car_id);
        const me = { ...car, yaw: Math.atan2(car.forward[1], car.forward[0]) };
        const x = slot === 1 ? -350 : 350, y = obs.my_team === "blue" ? -5050 : 5050;
        const d = Math.hypot(x - car.pos[0], y - car.pos[1]);
        return { controls: { ...drive(me, x, y, d < 150 ? 0 : Math.min(1400, d * 1.5)), boost: false } };
      },
    },
  };
}
