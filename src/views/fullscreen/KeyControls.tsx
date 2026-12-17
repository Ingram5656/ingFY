import { useEffect, useRef } from "react";
import { findLineIndex } from "../../lib/lrc";
import { mediaControl } from "../../lib/player";
import { usePlayhead } from "../../lib/playhead";
import type { LyricLine } from "../../lib/types";

/**
 * 主窗口的键盘操作：空格播放 / 暂停，← → 快退快进 5 秒，↑ ↓ 跳到上一句 / 下一句歌词，F11 全屏。
 * 输入框里、或者焦点在按钮滑块上时交给它们自己处理。开着设置、换歌词、分享这些面板时不管。
 */
export function KeyControls(p: { enabled: boolean; lines: LyricLine[] | null; offset: number; duration: number; onFullscreen: () => void }) {
  const playhead = usePlayhead();
  const latest = useRef({ ...p, playhead });
  latest.current = { ...p, playhead };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { enabled, lines, offset, duration, onFullscreen, playhead: ph } = latest.current;
      if (e.key === "F11") {
        e.preventDefault();
        onFullscreen();
        return;
      }
      if (!enabled || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.repeat && e.key === " ") return;
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable='true'], [role='slider'], [role='dialog']")) return;
      if (e.key === " ") {
        if (el.closest("button, [role='button'], [role='switch'], [role='radio']")) return;
        e.preventDefault();
        mediaControl("toggle");
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        if (duration <= 0 || el.closest("[role='radiogroup']")) return;
        e.preventDefault();
        ph.seek(Math.max(0, Math.min(duration, ph.position + (e.key === "ArrowRight" ? 5000 : -5000))));
      } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && lines?.length) {
        e.preventDefault();
        const idx = findLineIndex(lines, ph.position + offset);
        const next = Math.max(0, Math.min(lines.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)));
        ph.seek(Math.max(0, lines[next].time - offset));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

