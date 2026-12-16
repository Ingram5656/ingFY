import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "../lib/motion";

// Reverse the element's own entrance at its current position. Only animate the
// panel and the backdrop, leaving independent child animations alone.
export function Presence({ show, ms = 240, children }: { show: boolean; ms?: number; children: ReactNode }) {
  const last = useRef(children);
  const node = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(show);
  const reduce = useReducedMotion();
  const closing = useRef<Animation[]>([]);
  if (show) last.current = children;
  useLayoutEffect(() => {
    const wrapper = node.current;
    if (wrapper) wrapper.inert = !show;
    if (show) {
      setMounted(true);
      for (const animation of closing.current) {
        animation.updatePlaybackRate(1);
        animation.play();
      }
      closing.current = [];
      return;
    }
    if (!wrapper) return;
    if (reduce) {
      setMounted(false);
      return;
    }
    let active = true;
    const anims: Animation[] = [];
    for (const el of wrapper.querySelectorAll<HTMLElement>(
      ":scope > *, :scope > .st-backdrop > .st-panel, :scope > .sheet-backdrop > .sheet",
    )) {
      const enter = el.getAnimations().find((a) => a instanceof CSSAnimation && a.effect?.getTiming().iterations === 1);
      if (enter && enter.effect) {
        const duration = Number(enter.effect.getComputedTiming().endTime);
        enter.effect.updateTiming({ fill: "both" });
        enter.updatePlaybackRate(-Math.max(1, duration / ms));
        enter.play();
        anims.push(enter);
      } else {
        // A finished CSS animation without fill no longer has a timeline.
        const fade = el.animate([{ opacity: 0 }, { opacity: parseFloat(getComputedStyle(el).opacity) }], {
          duration: ms,
          fill: "both",
          easing: "ease-out",
        });
        fade.currentTime = ms;
        fade.reverse();
        anims.push(fade);
      }
    }
    closing.current = anims;
    const done = () => {
      if (active) {
        closing.current = [];
        setMounted(false);
      }
    };
    const timer = setTimeout(done, ms + 80);
    void Promise.allSettled(anims.map((a) => a.finished)).then(done);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [show, ms, reduce]);
  if (!show && !mounted) return null;
  return (
    <div ref={node} className="presence" aria-hidden={!show || undefined} data-closing={!show ? "yes" : undefined}>
      {show ? children : last.current}
    </div>
  );
}
