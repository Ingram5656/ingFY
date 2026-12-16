import test from "node:test";
import assert from "node:assert/strict";
import { advance, depthMix, follow, motor, ramp } from "../src/lib/transition.ts";

test("3D handoff has a single readable lyric and exact endpoints", () => {
  assert.deepEqual(depthMix(0), { scene: 0, camera: 0, album: 0, list: 1, verse: 0, optics: 0 });
  assert.deepEqual(depthMix(1), { scene: 1, camera: 1, album: 1, list: 0, verse: 1, optics: 1 });
  for (let i = 0; i <= 1000; i++) {
    const pose = depthMix(i / 1000);
    assert.equal(pose.list * pose.verse, 0);
    assert.ok(pose.camera < 0.01 || pose.scene === 1);
    for (const v of Object.values(pose)) assert.ok(v >= 0 && v <= 1);
  }
});
test("reversing a page or camera keeps its current pose, including at low FPS", () => {
  for (const duration of [750, 900]) {
    let value = advance(0, 1, 375, duration);
    const before = ramp(value);
    assert.equal(advance(value, 0, 0, duration), value);
    value = advance(value, 0, 20, duration);
    assert.ok(ramp(value) < before && ramp(value) > before - 0.05);
    assert.equal(advance(value, 0, 1000, duration), 0);
    assert.equal(advance(value, 1, 0, 0), 1);
    assert.equal(advance(value, 0, 0, 0), 0);
  }
});
test("shelf settles over the same time at different refresh rates", () => {
  for (const hz of [30, 60, 90, 120, 144, 240]) {
    let x = 1;
    for (let j = 0; j < hz / 2; j++) x *= 1 - follow(1000 / hz);
    assert.ok(Math.abs(x - 0.84 ** 30) < 1e-8);
  }
});
test("platter accelerates and coasts without losing phase", () => {
  const start = motor(0, true, 150);
  assert.ok(start.speed > 0 && start.speed < 100 && start.angle < 15);
  const rest = motor(start.speed, true, 350);
  assert.ok(Math.abs(rest.angle + start.angle - motor(0, true, 500).angle) < 0.00001);
  const coast = motor(rest.speed, false, 250);
  assert.ok(coast.speed < rest.speed && coast.angle > 0);
  assert.equal(motor(coast.speed, false, 3000).speed, 0);
  assert.deepEqual(motor(0, false, 200), { angle: 0, speed: 0 });
});
