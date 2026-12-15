import type { NowPlaying } from "./types";

export function livePosition(n: NowPlaying | null, time = Date.now()): number {
  if (!n) return 0;
  const sane = Math.abs(time - n.updatedAtMs) < 24 * 3600_000;
  const base = sane ? n.updatedAtMs : n.receivedAt ?? time;
  const elapsed = n.playing ? Math.max(0, time - base) : 0;
  const p = Math.max(0, n.positionMs + elapsed);
  return n.durationMs > 0 ? Math.min(p, n.durationMs) : p;
}

export type SleepMode = "off" | 15 | 30 | 60 | "track";
export interface SleepTarget { key: string; source: string; endsAt: number }
export function sleepAction(mode: SleepMode, target: SleepTarget, now: NowPlaying | null,
  key: string, time: number, lastPosition: number): "wait" | "finish" | "pause" {
  if (mode === "off") return "wait";
  if (typeof mode === "number") {
    if (time < target.endsAt) return "wait";
  } else {
    if (!target.key) return "finish";
    if (!now || !key) return "wait";
    if (target.source !== now.sourceApp) return "finish";
    // Repeat-one players can reset the timeline without changing metadata.
    const loop = now.durationMs > 6000 && lastPosition >= now.durationMs - 1800
      && livePosition(now, time) < 2200;
    if (key === target.key && !loop) return "wait";
  }
  return now?.playing ? "pause" : "finish";
}

export function visibleLines(length: number, focus: number) {
  const start = Math.max(0, Math.min(length - 25, focus - 12));
  return { start, end: Math.min(length, start + 25) };
}
