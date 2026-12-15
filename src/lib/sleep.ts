import { useEffect, useRef, useState } from "react";
import type { NowPlaying } from "./types";
import { trackKey } from "./types";
import { livePosition, mediaControl } from "./player";
import { t } from "./i18n";

import { sleepAction, type SleepMode, type SleepTarget } from "./timing";
export type { SleepMode } from "./timing";

/** 最后这么多毫秒里拾音灯慢慢变暗 */
export const SLEEP_FADE_MS = 20000;

/**
 * 睡眠定时：到点暂停播放。"本首完"= 当前这首播完、下一首一开始就暂停。
 * 返回剩余毫秒（"本首完"时是这首剩下的时间），没开为 null。
 */
export function useSleepTimer(now: NowPlaying | null) {
  const [mode, setMode] = useState<SleepMode>("off");
  const [endsAt, setEndsAt] = useState(0);
  const [tick, setTick] = useState(0);
  // 上一次到点是什么时候（助眠模式的环境音靠它知道"这次暂停是定时到点"，慢慢减弱）
  const [endedAt, setEndedAt] = useState(0);
  const target = useRef<SleepTarget>({ key: "", source: "", endsAt: 0 });
  const last = useRef(0);
  const key = now?.title ? trackKey(now) : "";

  const start = (m: SleepMode) => {
    if (m === "track" && !key) return;
    const end = typeof m === "number" ? Date.now() + m * 60_000 : 0;
    target.current = { key, source: now?.sourceApp ?? "", endsAt: end };
    last.current = livePosition(now);
    setMode(m);
    setEndsAt(end);
  };

  // 开着的时候每秒看一次（"本首完"也靠它刷新剩余时间，不用跟着播放进度每帧重算）
  useEffect(() => {
    if (mode === "off") return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [mode]);

  useEffect(() => {
    if (mode === "off") return;
    const time = Date.now();
    const action = sleepAction(mode, target.current, now, key, time, last.current);
    if (now) last.current = livePosition(now, time);
    if (action === "wait") return;
    if (action === "pause") void mediaControl("pause");
    setEndedAt(time);
    setMode("off");
  }, [tick, mode, now, key]);

  let left: number | null = null;
  if (typeof mode === "number") left = Math.max(0, endsAt - Date.now());
  else if (mode === "track" && now) left = Math.max(0, now.durationMs - livePosition(now));

  return { mode, start, left, endedAt };
}

export function sleepLabel(mode: SleepMode, left: number | null): string {
  if (mode === "off" || left === null) return "";
  const min = Math.ceil(left / 60000);
  if (mode === "track") return left < 60000 ? t("这首播完就暂停，还有 {n} 秒", { n: Math.ceil(left / 1000) }) : t("这首播完就暂停，还有 {n} 分钟", { n: min });
  return left < 60000 ? t("还剩 {n} 秒", { n: Math.ceil(left / 1000) }) : t("还剩 {n} 分钟", { n: min });
}
