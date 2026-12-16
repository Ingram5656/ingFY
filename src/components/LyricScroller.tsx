import { memo, useMemo, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type WheelEvent } from "react";
import type { LyricLine } from "../lib/types";
import { visibleLines } from "../lib/timing";
import { Karaoke } from "./Karaoke";
import { FitText } from "./FitText";
import { t } from "../lib/i18n";

interface Props {
  lines: LyricLine[];
  /** 当前行，-1 表示还没到第一句 */
  index: number;
  /** 当前行演唱进度 0~1 */
  progress: number;
  /** 点击某一句时跳到这句开始的位置（毫秒） */
  onSeek: (ms: number) => void;
  /** 有翻译时显示在每句下面 */
  spring: boolean;
  showTranslation?: boolean;
  /** 有罗马音时显示在原文下面、翻译上面 */
  showRomaji?: boolean;
}

interface LineProps {
  text: string;
  trans?: string;
  roma?: string;
  d: number;
  progress: number;
  setRef: (el: HTMLParagraphElement | null) => void;
  onPick: () => void;
}

/**
 * 单行。每一行都用 Karaoke 渲染（唱过的进度 1、没唱的进度 0），
 * 所以一行从"当前"变成"已唱"时，只是颜色、上浮、光晕这些数值在过渡，
 * DOM 结构不变，不会闪。
 */
const Line = memo(function Line({ text, trans, roma, d, progress, setRef, onPick }: LineProps) {
  const active = d === 0;
  const dist = Math.min(Math.abs(d), 4);
  const style = {
    "--scale": active ? 1 : 0.62 + Math.max(0, 3 - dist) * 0.072,
    "--alpha": active ? 1 : Math.max(0.18, 0.56 - (dist - 1) * 0.15),
    "--blur": active ? "0px" : `${Math.min(dist, 3) * 0.6}px`,
    transitionDelay: `${Math.min(3, Math.max(0, d)) * 32}ms`,
  } as CSSProperties;
  return (
    <FitText
      ref={setRef}
      fitKey={`${text}\u001f${roma ?? ""}\u001f${trans ?? ""}`}
      className={`scroll-line${active ? " is-active" : ""}${trans ? " has-trans" : ""}${roma ? " has-roma" : ""}`}
      style={style}
      role="button"
      tabIndex={0}
      aria-label={t("跳到这句：{text}", { text })}
      onClick={onPick}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick();
        }
      }}
    >
      <Karaoke text={text} progress={progress} />
      {roma && <span className="scroll-roma">{roma}</span>}
      {trans && <span className="scroll-trans">{trans}</span>}
    </FitText>
  );
});

/**
 * 滚动歌词。换行时整列平滑上移，当前行放大变亮；
 * 其他行按离当前行的距离逐级缩小、变暗、变模糊，离得越远动画越晚。
 *
 * 交互：
 * - 鼠标滚轮可以上下翻看歌词；停手 3 秒后自动回到正在唱的那句。
 * - 点任意一句，歌曲跳到这句开始的位置。
 */
export function LyricScroller({ lines, index, progress, onSeek, spring, showTranslation = true, showRomaji = true }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const refs = useRef(new Map<number, HTMLParagraphElement>());
  const seek = useRef(onSeek);
  seek.current = onSeek;
  // Manual scrolling uses a line index + sub-line displacement, so previously
  // unmounted lines never need a guessed height or a full-track measurement.
  const [manual, setManual] = useState<{ line: number; dy: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const focus = manual?.line ?? Math.max(index, 0);
  const { start, end } = visibleLines(lines.length, focus);
  const motion = useRef({ y: 0, speed: 0, anchor: -1, center: 0, lines });
  const rows = useMemo(() => lines.slice(start, end).map((line, offset) => {
    const i = start + offset;
    return {
      line, i,
      setRef(el: HTMLParagraphElement | null) {
        if (el) refs.current.set(i, el);
        else refs.current.delete(i);
      },
      pick() {
        if (!Number.isFinite(line.time)) return;
        clearTimeout(timer.current);
        setManual(null);
        seek.current(line.time);
      },
    };
  }), [lines, start, end]);

  useLayoutEffect(() => {
    setManual(null);
    clearTimeout(timer.current);
    return () => clearTimeout(timer.current);
  }, [lines]);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const viewport = track.parentElement!;
    const state = motion.current;
    const center = (el: HTMLElement) => el.offsetTop + el.offsetHeight / 2;
    const render = () => { track.style.transform = `translate3d(0,${state.y}px,0)`; };
    let frame = 0;
    const measure = () => {
      const active = refs.current.get(focus);
      if (!active) return;
      cancelAnimationFrame(frame);
      // Compensate for a row entering or leaving above the viewport.
      const old = refs.current.get(state.anchor);
      const snap = !old || state.lines !== lines || !!manual || !spring ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if(!manual && state.lines===lines && Math.abs(focus-state.anchor)>3 &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        track.animate([{opacity:.36},{opacity:1}],{duration:180,easing:"ease-out"});
      }
      if (old) state.y += state.center - center(old);
      state.lines = lines;
      state.anchor = focus;
      state.center = center(active);
      const target = viewport.clientHeight * 0.4 - state.center + (manual?.dy ?? 0);
      if (snap || Math.abs(target - state.y) > viewport.clientHeight * 1.25) {
        state.y = target;
        state.speed = 0;
        render();
        return;
      }
      render();
      let last = performance.now();
      const step = (ts: number) => {
        let dt = Math.min(0.05, Math.max(0, (ts - last) / 1000));
        last = ts;
        // Substep a lightly underdamped spring at low refresh rates.
        while (dt > 0) {
          const tick = Math.min(dt, 1 / 120);
          state.speed += (310 * (target - state.y) - 27 * state.speed) * tick;
          state.y += state.speed * tick;
          dt -= tick;
        }
        if (Math.abs(state.y - target) < 0.15 && Math.abs(state.speed) < 1) {
          state.speed = 0;
          state.y = target;
        } else frame = requestAnimationFrame(step);
        render();
      };
      frame = requestAnimationFrame(step);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(track);
    ro.observe(viewport);
    return () => { ro.disconnect(); cancelAnimationFrame(frame); };
  }, [lines, focus, manual, start, spring, showTranslation, showRomaji]);

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (!track || !lines.length) return;
    const anchor = track.parentElement!.clientHeight * 0.4;
    const delta = e.deltaY * (e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? 480 : 1);
    const desired = anchor - motion.current.y + Math.max(-550, Math.min(550, delta));
    let i = focus, dy = Infinity;
    refs.current.forEach((el, j) => {
      const d = el.offsetTop + el.offsetHeight / 2 - desired;
      if (Math.abs(d) < Math.abs(dy)) { i = j; dy = d; }
    });
    if (!Number.isFinite(dy)) return;
    if (i === 0) dy = Math.min(0, dy);
    if (i === lines.length - 1) dy = Math.max(0, dy);
    setManual({ line: i, dy });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setManual(null), 3000);
  };

  return (
    <div className={`scroller${manual ? " is-manual" : ""}`} onWheel={onWheel}>
      <div className="scroller-track" ref={trackRef}>
        {rows.map(({ i, line, setRef, pick }) => (
          <Line
            key={i}
            text={line.text || "♪"}
            trans={showTranslation ? line.trans : undefined}
            roma={showRomaji ? line.roma : undefined}
            d={i - index}
            progress={i < index ? 1 : i > index ? 0 : progress}
            setRef={setRef}
            onPick={pick}
          />
        ))}
      </div>
    </div>
  );
}
