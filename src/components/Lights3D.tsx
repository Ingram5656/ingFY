import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { depthMix } from "../lib/transition";
import { FrameBudget, FrameClock, levels } from "../lib/quality";
import { music, onAudioLevels, windowActive } from "../lib/audio";
import { usePositionRef } from "../lib/playhead";
import type { Scene3D, SceneProps } from "../lib/scene3d";
import { dynamics, unit } from "../lib/music";
import { findLineIndex, lineProgress } from "../lib/lrc";
import { tierFor } from "../lib/visuals";
import { Stage } from "../lib/stage";
import { optics } from "../lib/optics";

type Props = Omit<
  SceneProps,
  | "tier"
  | "reduce"
  | "kick"
  | "bass"
  | "mid"
  | "treble"
  | "drive"
  | "onset"
  | "line"
  | "progress"
  | "word"
  | "wordPulse"
  | "linePulse"
> & {
  offset: number;
  track: string;
  stats: boolean;
  battery: boolean;
  gpu: boolean;
  enabled: boolean;
  onDeep: (deep: boolean) => void;
};

// One animator survives mode changes. The WebGL pass samples the finished
// scene. Never run an outgoing scene's simulation alongside the next one.
export function Lights3D(p: Props) {
  const raw = useRef<HTMLCanvasElement>(null),
    fx = useRef<HTMLCanvasElement>(null);
  const label = useRef<HTMLDivElement>(null),
    box = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene3D | null>(null);
  const position = usePositionRef();
  const live = useRef(p);
  live.current = p;
  const input = useRef({ bands: Array<number>(64).fill(0), time: -Infinity, beat: -Infinity });
  const onBattery = useRef(false);
  const wake = useRef(() => {});
  const pending = useRef(false);
  useEffect(() => {
    let alive = true;
    const check = () =>
      void invoke<boolean>("on_battery")
        .then((v) => {
          if (alive && onBattery.current !== !!v) {
            onBattery.current = !!v;
            wake.current();
          }
        })
        .catch(() => {});
    onBattery.current = false;
    if (!p.battery) return;
    check();
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [p.battery]);
  useEffect(() => {
    const a = input.current;
    a.bands.fill(0);
    a.time = a.beat = -Infinity;
    pending.current = true;
    if (!p.enabled || !p.playing || !p.reactive) return;
    return onAudioLevels((b) => {
      a.time = performance.now();
      for (let i = 0; i < 64; i++) a.bands[i] = b[i] || 0;
      if (music.onset) a.beat = music.hit;
    });
  }, [p.playing, p.reactive, p.track, p.enabled]);
  useEffect(() => {
    wake.current();
  }, [
    p.enabled,
    p.style,
    p.tune,
    p.playing,
    p.reactive,
    p.on3d,
    p.album,
    p.layout,
    p.cover,
    p.font,
    p.stats,
    p.gpu,
    p.lines,
    p.track,
    p.base,
    p.thickness,
    p.alpha,
    p.lyricScale,
    p.offset,
    p.palette.join(","),
    p.sung.join(","),
    p.battery,
    p.portrait,
    p.duration,
  ]);
  useEffect(() => {
    const view = box.current!,
      canvas = raw.current!,
      screen = fx.current!,
      g = canvas.getContext("2d")!;
    const layer = view.closest<HTMLElement>(".mode-layer")!;
    let lastDepth = -1;
    let deep = false;
    let initial = live.current.on3d && (layer.dataset.arriving === "yes" || layer.dataset.resume === "yes");
    const sync = (depth: number) => {
      if (depth === lastDepth) return;
      const levels = depthMix(depth);
      layer.style.setProperty("--flat-list", String(levels.list));
      layer.style.setProperty("--flat-art", String(1 - levels.album));
      layer.style.setProperty("--ink-move", String(levels.camera));
      layer.dataset.deep = depth >= 0.55 ? "yes" : "no";
      if (deep !== depth >= 0.6) {
        deep = depth >= 0.6;
        live.current.onDeep(deep);
      }
      lastDepth = depth;
    };
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const budget = new FrameBudget(),
      clock = new FrameClock(),
      stage = new Stage();
    const bands = Array<number>(64).fill(0);
    let previousStyle = live.current.style;
    let forced = 0,
      last = 0,
      elapsed = 0,
      tier = -1,
      scale = 1,
      drive = 0.6,
      fade = -Infinity;
    let w = 1,
      h = 1,
      dirty = true,
      alive = true,
      raf = 0,
      timer = 0,
      loaded = false,
      blocked = false;
    let word = -1,
      line = -1,
      wordAt = -Infinity,
      lineAt = -Infinity,
      beat = -Infinity;
    let infoAt = 0,
      frames = 0,
      cost = 0,
      paused = 0,
      quiet = 0;
    let gl: ReturnType<typeof optics> = null;
    const old = document.createElement("canvas");
    const update = () => {
      if (!alive) return;
      forced = performance.now() + 1250;
      clock.next = 0;
      if (timer) {
        clearTimeout(timer);
        timer = 0;
        raf = requestAnimationFrame(frame);
      }
    };
    const resize = () => {
      dirty = true;
      update();
    };
    const lost = (e: Event) => {
      e.preventDefault();
      gl = null;
      blocked = true;
      screen.hidden = true;
      canvas.style.visibility = "visible";
      update();
    };
    const restored = () => {
      blocked = false;
      update();
    };
    const fonts = () => {
      sceneRef.current?.invalidateText();
      update();
    };
    const sleep = (ms: number) => {
      timer = window.setTimeout(() => {
        timer = 0;
        raf = requestAnimationFrame(frame);
      }, ms);
    };
    const frame = (now: number) => {
      if (!alive) return;
      if (!windowActive()) {
        budget.reset();
        sleep(350);
        return;
      }
      const c = live.current,
        a = input.current;
      if (!c.enabled) {
        // Hold the last rendered frame while the layer fades, without
        // reactivating the audio input or drawing a second set of lyrics.
        if (lastDepth > 0.55) {
          sync(0.55);
          sleep(145);
        } else {
          sync(0);
          sleep(350);
        }
        return;
      }
      const reduce = mq.matches;
      let scene = sceneRef.current;
      if (!c.on3d) initial = false;
      if (!c.on3d && scene && scene.k === 0) {
        scene = sceneRef.current = null;
        loaded = false;
      }
      const target = tierFor(c.tune, budget.index, onBattery.current);
      if (c.playing) paused = 0;
      else if (!paused) paused = now;
      const idle =
        layer.dataset.travel === undefined &&
        !(scene && scene.k !== Number(c.on3d)) &&
        paused &&
        now > forced &&
        now - paused > 1200 &&
        !scene?.dragging;
      if (idle && !c.tune.breathe && (!scene || Math.abs(scene.yaw) < 0.002) && Math.abs(position.current - quiet) < 1) {
        if (c.stats && label.current) label.current.textContent = "0 FPS  ·  0.0 ms";
        infoAt = now;
        frames = cost = 0;
        budget.reset();
        sleep(350);
        return;
      }
      const interval = idle ? 1000 / 12 : levels[target].interval;
      if (!clock.due(now, interval)) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const started = performance.now();
      quiet = position.current;
      const dt = Math.min(0.12, Math.max(0.001, (now - last) / 1000));
      if (now - last > 500) budget.reset();
      last = now;
      if (dirty || tier !== target) {
        dirty = false;
        tier = target;
        scale = Math.min(innerWidth / 1440, innerHeight / 900) || 1;
        w = innerWidth / scale;
        h = innerHeight / scale;
        view.style.width = w + "px";
        view.style.height = h + "px";
        view.style.left = (1440 - w) / 2 + "px";
        view.style.top = (900 - h) / 2 + "px";
        const q = levels[tier].resolution;
        if (scene) scene.resize(innerWidth, innerHeight, scale, q);
        else {
          const dpr = q * Math.min(devicePixelRatio || 1, 2, Math.sqrt(2.6e6 / Math.max(1, innerWidth * innerHeight)));
          canvas.width = Math.max(1, Math.round(innerWidth * dpr));
          canvas.height = Math.max(1, Math.round(innerHeight * dpr));
        }
      }
      if (pending.current) {
        scene?.resetAudio();
        bands.fill(0);
        pending.current = false;
        beat = -Infinity;
        line = word = -1;
      }
      if (c.style !== previousStyle) {
        if (scene && scene.k > 0 && !reduce) {
          old.width = canvas.width;
          old.height = canvas.height;
          old.getContext("2d")!.drawImage(canvas, 0, 0);
          fade = now;
        }
        previousStyle = c.style;
      }
      const pos = position.current + c.offset;
      const idx = c.lines ? findLineIndex(c.lines, pos) : -1;
      const progress = c.lines ? lineProgress(c.lines, idx, pos, c.duration) : 0;
      const syllable = idx >= 0 && c.lines ? Math.floor(progress * Array.from(c.lines[idx].text).length) : -1;
      const vocal = idx >= 0 && progress < 1;
      if (idx !== line) {
        lineAt = now;
        line = idx;
        word = -1;
      }
      if (syllable !== word) {
        word = syllable;
        wordAt = now;
      }
      const active = c.reactive && c.playing && now - a.time < 480;
      const phase = music.section(now, pos, c.duration, vocal);
      const desired = c.tune.adaptive && active ? dynamics[phase] : 1;
      drive += (desired - drive) * (1 - Math.exp(-dt * 1.45));
      const gain = (c.tune.power / 72) * (reduce ? 0.36 : 1) * (c.tune.adaptive && active ? 0.52 + 0.48 * drive : 1);
      const onset = active && a.beat !== beat && now - a.beat < 180;
      if (onset) beat = a.beat;
      const kick = active ? Math.exp(-Math.max(0, now - beat) / 190) * gain : 0;
      elapsed += dt * (0.28 + c.tune.speed * 0.014) * (c.playing ? 1 : c.tune.breathe ? 0.21 : 0.05);
      const breathing = !reduce && ((!c.reactive && c.playing) || (!c.playing && c.tune.breathe));
      for (let i = 0; i < 64; i++) {
        const next = active ? unit(a.bands[i] * gain) : breathing ? gain * (0.16 + 0.09 * Math.sin(elapsed * 1.8 + i * 0.27)) : 0;
        bands[i] +=
          (next - bands[i]) *
          (1 - Math.exp(-dt / (0.009 + c.tune.smooth * 0.0008 + (bands[i] > next ? c.tune.trail * 0.002 : 0))));
      }
      const props: SceneProps = {
        ...c,
        reduce,
        tier,
        drive,
        kick,
        onset,
        treble: active ? music.high * gain : 0,
        bass: active ? music.bass * gain : 0,
        mid: active ? music.mid * gain : 0,
        progress,
        line,
        word,
        wordPulse: vocal ? Math.exp(-(now - wordAt) / 245) : 0,
        linePulse: Math.exp(-(now - lineAt) / 360),
      };
      if (c.on3d && !scene && !loaded) {
        loaded = true;
        void import("../lib/scene3d")
          .then(async ({ Scene3D, BRUSH }) => {
            const current = live.current;
            const art = layer.querySelector<HTMLImageElement>("img.cover");
            await Promise.allSettled([document.fonts.load(current.style === "ink" ? BRUSH : current.font), art?.decode()]);
            if (!alive) return;
            if (!live.current.on3d) {
              loaded = false;
              return;
            }
            sceneRef.current = new Scene3D(canvas, props, initial ? 1 : 0);
            initial = false;
            dirty = true;
            update();
          })
          .catch(() => {
            layer.dataset.ready = "yes";
            if (alive) void invoke("report_fault", { kind: "render", line: 0, column: 0 }).catch(() => {});
          });
      }
      const three = !!scene && (c.on3d || scene.k > 0);
      if (scene && three) {
        scene.props = props;
        scene.pushBands(bands, now);
        scene.sleeveAlpha = Number(layer.dataset.travel ?? 1);
        scene.transitionMs = dt * 1000;
        if (c.album && c.style !== "ink" && (scene.k < 1 || !scene.anchor || !c.on3d)) {
          const cover = layer.querySelector<HTMLElement>(".fs-track .cover");
          if (cover) {
            const b = cover.getBoundingClientRect();
            scene.anchor = [
              720 + (b.x + b.width / 2 - innerWidth / 2) / scale,
              450 + (b.y + b.height / 2 - innerHeight / 2) / scale,
              b.width / (2 * scale),
            ];
          } else scene.anchor = null;
        } else if (!c.album || c.style === "ink") scene.anchor = null;
        scene.frame(now, elapsed);
        if (scene.coverC) {
          layer.dataset.card = scene.coverC.join(",");
        } else if (layer.dataset.card) delete layer.dataset.card;
      } else {
        if (layer.dataset.card) delete layer.dataset.card;
        g.resetTransform();
        g.clearRect(0, 0, canvas.width, canvas.height);
      }
      const depth = scene?.k ?? 0;
      const mix = depthMix(depth);
      sync(depth);
      if (!initial && layer.dataset.ready !== "yes") layer.dataset.ready = "yes";
      // Scale the premultiplied scene before adding the flat surface. Never
      // leave a full-strength foreground row behind the incoming spectrum.
      if (three && mix.scene < 1) {
        g.save();
        g.resetTransform();
        g.globalCompositeOperation = "destination-in";
        g.globalAlpha = mix.scene;
        g.fillStyle = "#000";
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.restore();
      }
      const cross = reduce ? 1 : unit((now - fade) / 600);
      if (cross < 1) {
        g.save();
        g.resetTransform();
        g.globalAlpha = 1 - cross;
        g.drawImage(old, 0, 0, canvas.width, canvas.height);
        g.restore();
      } else if (old.width) old.width = 0;
      const blend = 1 - mix.scene;
      if (blend > 0.001) {
        g.save();
        g.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
        stage.render(g, props, bands, now, dt, w, h, blend);
        g.restore();
      }
      // The lyric column is a quiet zone. Use the current layout, including
      // portrait screens and hidden album art, without reflow in each frame.
      const area =
        mix.optics < 1 && c.lines
          ? c.portrait
            ? [0.5, c.album ? 0.37 : 0.52, 0.45, 0.22]
            : [0.5 + (c.album ? 260 / w : 0), 0.55, 535 / w, 350 / h]
          : [0, 0, 0, 0];
      const enhanced = c.gpu && tier > 0;
      let using = false;
      if (enhanced && !blocked) {
        try {
          gl ??= optics(screen);
          if (!gl) blocked = true;
          else using = gl.draw(canvas, props, elapsed, area, mix.optics);
        } catch {
          gl?.dispose();
          gl = null;
          blocked = true;
          void invoke("report_fault", { kind: "webgl", line: 0, column: 0 }).catch(() => {});
        }
      } else if (!enhanced && gl) {
        gl.dispose();
        gl = null;
        screen.width = screen.height = 1;
      }
      screen.hidden = !using;
      canvas.style.visibility = using ? "hidden" : "visible";
      if (!using && area[2]) {
        g.save();
        g.resetTransform();
        g.scale(canvas.width, canvas.height);
        const veil = g.createRadialGradient(area[0], 1 - area[1], 0, area[0], 1 - area[1], Math.max(area[2], area[3]));
        veil.addColorStop(0, "#000c");
        veil.addColorStop(1, "#0000");
        g.globalAlpha = 1 - mix.optics;
        g.fillStyle = veil;
        g.globalCompositeOperation = "destination-out";
        g.fillRect(0, 0, 1, 1);
        g.restore();
      }
      const draw = performance.now() - started;
      if (!idle && c.tune.quality === "自动" && !onBattery.current) budget.record(now, draw);
      frames++;
      cost += draw;
      if (now - infoAt >= 950) {
        if (c.stats && label.current)
          label.current.textContent =
            Math.round((frames * 1000) / (now - infoAt)) +
            " FPS  ·  " +
            (cost / frames).toFixed(1) +
            " ms  ·  " +
            canvas.width +
            "×" +
            canvas.height +
            "  ·  " +
            (using ? "WebGL 2" : "Canvas") +
            " Q" +
            (tier + 1) +
            (onBattery.current ? "  ⚡" : "") +
            (active && music.bpm && now - music.hit < 3000 ? "  ·  " + music.bpm + " BPM" : "");
        frames = cost = 0;
        infoAt = now;
      }
      if (idle) sleep(66);
      else raf = requestAnimationFrame(frame);
    };
    layer.addEventListener("sleeve-start", update);
    wake.current = update;
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", resize);
    document.fonts.addEventListener("loadingdone", fonts);
    screen.addEventListener("webglcontextlost", lost);
    screen.addEventListener("webglcontextrestored", restored);
    mq.addEventListener("change", update);
    update();
    raf = requestAnimationFrame(frame);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      gl?.dispose();
      sync(0);
      delete layer.dataset.card;
      layer.removeEventListener("sleeve-start", update);
      wake.current = () => {};
      sceneRef.current = null;
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", resize);
      document.fonts.removeEventListener("loadingdone", fonts);
      screen.removeEventListener("webglcontextlost", lost);
      screen.removeEventListener("webglcontextrestored", restored);
      mq.removeEventListener("change", update);
    };
  }, [position]);

  const drag = useRef<{ x: number; t: number } | null>(null);
  const release = () => {
    drag.current = null;
    if (sceneRef.current) sceneRef.current.dragging = false;
    wake.current();
  };
  return (
    <>
      <div
        className={"stage-lights" + (p.on3d ? " rotatable" : "")}
        ref={box}
        onPointerDown={(e) => {
          const s = sceneRef.current;
          if (!s || !p.on3d || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          s.dragging = true;
          s.velocity = 0;
          drag.current = { x: e.clientX, t: e.timeStamp };
          wake.current();
        }}
        onPointerMove={(e) => {
          const d = drag.current,
            s = sceneRef.current;
          if (!d || !s) return;
          const delta = (e.clientX - d.x) * 0.004;
          s.yaw = Math.max(-1.05, Math.min(1.05, s.yaw + delta));
          s.velocity = Math.max(-2, Math.min(2, (delta * 1000) / Math.max(8, e.timeStamp - d.t)));
          drag.current = { x: e.clientX, t: e.timeStamp };
          wake.current();
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      >
        <canvas ref={raw} className="lights3d" aria-hidden="true" />
        <canvas ref={fx} hidden aria-hidden="true" />
      </div>
      {p.stats && <div ref={label} className="visual-metrics" />}
    </>
  );
}
