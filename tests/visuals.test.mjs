import test from "node:test";
import assert from "node:assert/strict";
import { Pulse, mirrored, resample } from "../src/lib/music.ts";
import { FrameClock, levels } from "../src/lib/quality.ts";
import { checkProfiles, preset, presets, tierFor } from "../src/lib/visuals.ts";

test("every isolated bin reaches the 40-bar wave, ring and histogram", () => {
  for (let i = 0; i < 64; i++) {
    const a = Array(64).fill(0);
    a[i] = 1;
    const wave = mirrored(a, 40),
      ring = mirrored(a, 64, true);
    assert.equal(Math.max(...wave), 1);
    assert.deepEqual(wave, [...wave].reverse());
    assert.equal(Math.max(...ring), 1);
    assert.equal(Math.max(...resample(a, 48)), 1);
    if (i === 0) assert.equal(wave[19], 1);
  }
});

test("upsampling the thin bars interpolates adjacent bands", () => {
  const a = Array.from({ length: 64 }, (_, i) => i / 63);
  const b = resample(a, 96);
  assert.equal(b[0], 0);
  assert.equal(b.at(-1), 1);
  assert.ok(b.slice(1).every((v, i) => v > b[i]));
});

test("fractional frame clocks keep phase across 60 to 240 Hz", () => {
  for (const hz of [60, 75, 90, 120, 144, 165, 240])
    for (const target of levels) {
      const c = new FrameClock();
      let frames = 0;
      for (let i = 0; i < hz * 15; i++) if (c.due((i * 1000) / hz, target.interval)) frames++;
      assert.ok(Math.abs(frames - 15000 / target.interval) <= 1, JSON.stringify({ frames, hz, target }));
      assert.ok(c.due(50000, target.interval));
      assert.ok(!c.due(50001, target.interval));
    }
});

test("single beat detection, stable tempo and silence reset", () => {
  const m = new Pulse();
  let count = 0;
  for (let t = 0; t < 6000; t += 25) {
    const bands = Array(64).fill(0.03);
    if (t % 500 < 100) bands.fill(0.93, 0, 9);
    m.update(bands, t);
    if (m.onset) count++;
  }
  assert.equal(count, 12);
  assert.equal(m.bpm, 120);
  assert.equal(m.section(8100, 40000, 180000, true), "quiet");
  m.update(Array(64).fill(0), 11000);
  assert.equal(m.bpm, 0);
  assert.ok(!m.onset);
});

test("sustained sound does not repeatedly generate a downbeat", () => {
  const m = new Pulse();
  let count = 0;
  for (let t = 0; t < 5000; t += 25) {
    m.update(Array(64).fill(0.8), t);
    if (m.onset) count++;
  }
  assert.equal(count, 1);
  assert.equal(m.bpm, 0);
});

test("dynamics distinguishes timing, rests, build and peak", () => {
  const m = new Pulse();
  m.last = 100;
  m.energy = 0.25;
  m.bed = 0.25;
  const phase = (pos, vocal = true) => m.section(120, pos, 150000, vocal);
  assert.equal(phase(4500), "intro");
  assert.equal(phase(146000), "outro");
  assert.equal(phase(60000), "verse");
  assert.equal(phase(60000, false), "break");
  m.energy = 0.44;
  m.density = 0.4;
  assert.equal(phase(60000), "build");
  m.energy = 0.72;
  m.density = 0.63;
  assert.equal(phase(60000), "peak");
});

test("per-effect presets serialize independently, battery overrides quality", () => {
  for (const name of presets) {
    const profile = preset(name),
      backup = JSON.parse(JSON.stringify({ hist: profile, ink: preset("纯净") }));
    checkProfiles(backup);
    assert.equal(tierFor(profile, 2, true), 0);
    backup.hist.power = 31;
    assert.notEqual(backup.ink.power, 31);
  }
  assert.equal(tierFor(preset("沉浸"), 1, false), 1);
  assert.throws(() => checkProfiles({ hist: { ...preset("极致"), glow: 101 } }));
  assert.throws(() => checkProfiles({ ring: { ...preset("柔和"), quality: "?" } }));
});
