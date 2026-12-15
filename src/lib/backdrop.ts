import { useEffect, type RefObject } from "react";
import { onAudioLevels } from "./audio";
import { brightness, contrastFor } from "./contrast";

export function useBackdropBeat(ref: RefObject<HTMLDivElement>, enabled: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let off: (() => void) | undefined;
    let decay: ReturnType<typeof setTimeout>;
    const reset = () => {
      off?.();
      off = undefined;
      clearTimeout(decay);
      el.style.removeProperty("--bass");
    };
    const sync = () => {
      reset();
      if (reduce.matches || document.hidden) return;
      let average = 0, last = -Infinity;
      off = onAudioLevels((bands) => {
        let low = 0;
        for (let i = 0; i < 12; i++) low = Math.max(low, bands[i] ?? 0);
        const now = performance.now();
        const transient = low - average;
        average += transient * 0.09;
        if (now - last < 245 || transient < 0.095 || low < 0.17) return;
        last = now;
        el.style.setProperty("--bass", Math.min(1, low * 0.75 + transient).toFixed(3));
        clearTimeout(decay);
        decay = setTimeout(() => el.style.removeProperty("--bass"), 125);
      });
    };
    sync();
    reduce.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      reset();
      reduce.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [ref, enabled]);
}

interface ContrastProps {
  enabled: boolean;
  source?: string;
  video?: string | null;
  base: string;
  colors: string[];
  dim: number;
  custom?: string;
  lights: boolean;
  solo: boolean;
  gradient: boolean;
}

export function useContrast(ref: RefObject<HTMLDivElement>, opt: ContrastProps) {
  const { enabled, source, video, base, colors, dim, custom, lights, solo, gradient } = opt;
  useEffect(() => {
    const root = ref.current;
    if (!root || !enabled) return;
    let dark = root.dataset.lyricInk === "dark";
    let bright = root.hasAttribute("data-bright-scene");
    const backdrop = brightness(base);
    const apply = (light: number, spread = 0) => {
      const opacity = dim * 0.0075;
      const value = light * (1 - opacity) + backdrop * 0.4 * opacity;
      bright = contrastFor(value, spread, bright).dark;
      root.toggleAttribute("data-bright-scene", bright);
      const result = contrastFor(value, spread, dark, custom);
      dark = result.dark;
      root.dataset.lyricInk = dark ? "dark" : "light";
      root.style.setProperty("--lyric-veil", Math.max(lights ? 0.60 : 0, result.veil).toFixed(2));
    };
    const fallback = () => {
      const avg = (brightness(colors[1]) + brightness(colors[5])) / 2;
      apply(gradient ? avg * 0.58 + backdrop * 0.29 : backdrop * 0.65 + avg * 0.35);
    };
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 10;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const image = source ? new Image() : null;
    let smoothed: number | undefined;
    const sample = () => {
      if (document.hidden || !ctx) return;
      const media = image ?? root.querySelector<HTMLVideoElement>(".fs-bg--video");
      if (!media) return;
      const w = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth;
      const h = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight;
      if (!w || !h) return;
      // Project the lyric rectangle through object-fit: cover, including letterbox offsets.
      const bounds = (root.querySelector(".fs-lyrics") ?? root).getBoundingClientRect();
      const area = (root.querySelector(".fs-bg") ?? root).getBoundingClientRect();
      const scale = Math.max(area.width / w, area.height / h);
      if (!scale) return;
      const x = (bounds.left - area.left + (scale * w - area.width) / 2) / scale;
      const y = (bounds.top - area.top + (scale * h - area.height) / 2) / scale;
      try {
        ctx.drawImage(media, x, y, bounds.width / scale, bounds.height / scale, 0, 0, 16, 10);
        const data = ctx.getImageData(0, 0, 16, 10).data;
        let sum = 0, squares = 0;
        for (let i = 0; i < data.length; i += 4) {
          const l = (data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722) / 255;
          sum += l; squares += l * l;
        }
        const mean = sum / 160;
        smoothed = smoothed === undefined ? mean : smoothed * 0.63 + mean * 0.37;
        apply(smoothed, Math.sqrt(Math.max(0, squares / 160 - mean * mean)));
      } catch { fallback(); }
    };
    let interval: ReturnType<typeof setInterval> | undefined;
    if (image) {
      image.onload = sample;
      image.onerror = fallback;
      image.src = source!;
    } else if (video) {
      sample();
      interval = setInterval(sample, 450);
    } else fallback();
    window.addEventListener("resize", sample);
    document.addEventListener("visibilitychange", sample);
    return () => {
      if (image) image.onload = image.onerror = null;
      clearInterval(interval);
      window.removeEventListener("resize", sample);
      document.removeEventListener("visibilitychange", sample);
    };
  }, [ref, enabled, source, video, base, colors, dim, custom, lights, solo, gradient]);
  useEffect(() => {
    if (!enabled && ref.current) {
      delete ref.current.dataset.lyricInk;
      ref.current.removeAttribute("data-bright-scene");
      ref.current.style.removeProperty("--lyric-veil");
    }
  }, [ref, enabled]);
}
