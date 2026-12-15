import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLrc, parseYrc, findLineIndex, lineProgress, attachTranslation, attachRomaji, dropCredits } from "../src/lib/lrc.ts";
import { sleepAction, livePosition, visibleLines } from "../src/lib/timing.ts";
import { brightness, contrastFor } from "../src/lib/contrast.ts";
import { FrameBudget } from "../src/lib/quality.ts";

test("LRC preserves repeated times, fractional seconds and instrumental gaps", () => {
  const lines = parseLrc("[00:00]\n[00:04.432][00:02.5]A\n[00:03:10]\n[00:11]B\n[bad]");
  assert.deepEqual(lines.map(l => l.time), [2500, 3100, 4432, 11000]);
  assert.equal(findLineIndex(lines, 2499), -1);
  assert.equal(findLineIndex(lines, 3100), 1);
  assert.equal(lines[1].text, "");
  assert.equal(findLineIndex(lines, 12000), 3);
  assert.equal(dropCredits(parseLrc("[00:01]作曲：某某\n[00:02]词语")).length, 1);
});

test("word timings count Unicode code points and hold between syllables", () => {
  const lines = parseYrc('[1200,800](1200,200,0)星(1600,400,0)🌙');
  assert.equal(lines[0].text, "星🌙");
  assert.equal(lineProgress(lines, 0, 1300, 5000), .25);
  assert.equal(lineProgress(lines, 0, 1500, 5000), .5);
  assert.equal(lineProgress(lines, 0, 1800, 5000), .75);
  assert.equal(lineProgress(lines, 0, 2500, 5000), 1);
});

test("sparse translation binds only to the closest original", () => {
  const lines = parseLrc("[00:01]a\n[00:02]b\n[00:03]c");
  assert.deepEqual(attachTranslation(lines, "[00:02]译文").map(l => l.trans), [undefined, "译文", undefined]);
  assert.equal(attachRomaji(lines, "[00:01]A")[0].roma, undefined);
  assert.equal(attachTranslation(lines, "[00:06]远")[2].trans, undefined);
});

const now = { playing: true, positionMs: 5000, updatedAtMs: 1000, durationMs: 10000, sourceApp: "music" };
test("playback interpolation clamps clock skew, pauses and track end", () => {
  assert.equal(livePosition(now, 2300), 6300);
  assert.equal(livePosition(now, 800), 5000);
  assert.equal(livePosition({ ...now, playing:false }, 25000), 5000);
  assert.equal(livePosition(now, 15000), 10000);
  assert.equal(livePosition(null, 1000), 0);
  assert.equal(livePosition({ ...now, updatedAtMs: -1e11, receivedAt: 1200 }, 1500), 5300);
});

const target = { endsAt: 3000, source:"music", key:"A" };
test("timed sleep never starts a paused player", () => {
  assert.equal(sleepAction(15, target, now, "A", 2999, 0), "wait");
  assert.equal(sleepAction(15, target, now, "A", 3000, 0), "pause");
  assert.equal(sleepAction(15, target, { ...now, playing:false }, "A", 3000, 0), "finish");
  assert.equal(sleepAction("off", target, now, "B", 5000, 0), "wait");
});
test("end-of-track handles repeat-one, empty metadata and source switches", () => {
  const act = (n, k, last=7000) => sleepAction("track", target, n, k, 1000, last);
  assert.equal(act(null, ""), "wait");
  assert.equal(act(now, "A"), "wait");
  assert.equal(act(now, "B"), "pause");
  assert.equal(act({ ...now, playing:false }, "B"), "finish");
  assert.equal(act({ ...now, sourceApp:"browser" }, "B"), "finish");
  assert.equal(act({ ...now, positionMs:50 }, "A", 9900), "pause");
});

test("bounded lyric window retains the first, active and final rows", () => {
  for (const n of [1, 20, 26, 5000]) {
    for (const i of [0, Math.floor(n/2), n-1]) {
      const { start, end } = visibleLines(n, i);
      assert.ok(start >= 0 && start <= i && i < end && end <= n && end-start <= 25);
    }
  }
});

test("contrast uses hysteresis and honours a dark custom lyric color", () => {
  assert.ok(Math.abs(brightness("#ffffff") - 1) < 1e-9);
  assert.equal(contrastFor(.63, 0, false).dark, false);
  assert.equal(contrastFor(.63, 0, true).dark, true);
  assert.equal(contrastFor(.88, 0, false).dark, true);
  assert.ok(contrastFor(.1, 0, false, "#101020").veil > .6);
});

test("3D quality drops on sustained misses and recovers after stable frames", () => {
  const q = new FrameBudget();
  let t=10;
  for (let i=0; i<115; i++) q.record(t+=45, 34);
  assert.ok(q.current.resolution < 0.8);
  for (let i=0; i<1200; i++) q.record(t+=q.current.interval, 3);
  assert.equal(q.current.resolution, 1);
});
