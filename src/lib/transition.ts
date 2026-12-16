// Timelines use milliseconds. Easing is applied to progress, not elapsed
// time since the latest click, so reversing a transition keeps its pose.
export function advance(value: number, target: number, ms: number, duration: number) {
  if (duration <= 0) return target;
  const delta = Math.max(0, ms) / duration;
  return value < target ? Math.min(target, value + delta) : Math.max(target, value - delta);
}
export function ramp(x: number, a = 0, b = 1) {
  const f = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return f * f * (3 - 2 * f);
}
export function depthMix(x: number) {
  return {
    scene: ramp(x, 0, 0.22),
    camera: ramp(x, 0.19, 1),
    album: ramp(x, 0.18, 0.27),
    list: 1 - ramp(x, 0.2, 0.55),
    verse: ramp(x, 0.55, 0.76),
    optics: ramp(x, 0.04, 0.76),
  };
}
export function follow(dt: number) {
  return 1 - Math.pow(0.84, (dt * 60) / 1000);
}
export function motor(speed: number, running: boolean, ms: number) {
  const target = running ? 100 : 0;
  const tau = running ? 180 : 260;
  const decay = Math.exp(-ms / tau);
  const next = target + (speed - target) * decay;
  return {
    speed: Math.abs(next - target) < 0.1 ? target : next,
    angle: (target * ms + (speed - target) * tau * (1 - decay)) / 1000,
  };
}
