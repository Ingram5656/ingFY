import { type ComponentProps } from "react";
import { LyricScroller } from "../../components/LyricScroller";
import { SeekBar } from "../../components/SeekBar";
import { VinylView } from "../../components/Vinyl";
import { findLineIndex, lineProgress } from "../../lib/lrc";
import { usePlayhead } from "../../lib/playhead";
import type { LyricLine } from "../../lib/types";

export function LiveSeekBar({ duration }: { duration: number }) {
  const { position, seek, setPreview } = usePlayhead();
  return <SeekBar position={position} duration={duration} onPreview={setPreview} onSeek={seek} />;
}

export function LiveLyrics(p: { spring: boolean; lines: LyricLine[]; offset: number; duration: number; showTranslation: boolean; showRomaji: boolean }) {
  const { position, seek } = usePlayhead();
  const at = position + p.offset;
  const idx = findLineIndex(p.lines, at);
  return (
    <LyricScroller
      spring={p.spring}
      lines={p.lines}
      index={idx}
      progress={lineProgress(p.lines, idx, at, p.duration)}
      // 点歌词跳转时扣掉偏移，跳到的位置正好是这句开始
      onSeek={(t) => seek(Math.max(0, t - p.offset))}
      showTranslation={p.showTranslation}
      showRomaji={p.showRomaji}
    />
  );
}

/** 助眠模式里窗下方那一句歌词：只显示正在唱的这句，换句时淡入 */
export function SleepLyric({ lines, offset }: { lines: LyricLine[]; offset: number }) {
  const { position } = usePlayhead();
  const idx = findLineIndex(lines, position + offset);
  const text = idx >= 0 ? lines[idx].text.trim() : "";
  if (!text) return null;
  return (
    <p className="sleep-lyric" key={idx} aria-live="off">
      {text}
    </p>
  );
}

export type VinylProps = ComponentProps<typeof VinylView>;

export function LiveVinyl({
  lines,
  synced,
  offset,
  ...rest
}: Omit<VinylProps, "position" | "lyricText" | "onPreview" | "onSeek"> & { lines: LyricLine[]; synced: boolean; offset: number }) {
  const { position, seek, setPreview } = usePlayhead();
  const idx = synced ? findLineIndex(lines, position + offset) : -1;
  return <VinylView {...rest} position={position} lyricText={idx >= 0 ? lines[idx].text : rest.now?.title ?? ""} onPreview={setPreview} onSeek={seek} />;
}

