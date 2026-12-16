import { mirrored, resample, unit } from "./music";
import { Paper } from "./paper";
import type { SceneProps } from "./scene3d";
import type { LightStyle } from "../components/Lights";
const TAU = Math.PI * 2;
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
type G = CanvasRenderingContext2D;
type Ray = { x: number; y: number; angle: number; size: number; width: number };
const ray = (): Ray => ({ x: 0, y: 0, angle: 0, size: 0, width: 0 });
const sparkle = () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, color: "" });
function arc(g: G, x: number, y: number, r: number, ry = r) {
  g.beginPath();
  g.ellipse(x, y, Math.max(0.1, r), Math.max(0.1, ry), 0, 0, TAU);
  g.stroke();
}
export function orbit(w: number, h: number, p: SceneProps) {
  const paired = p.layout === "both";
  const x = paired && !p.portrait ? w * 0.5 - 454 - Math.min(285, (w - 1440) * 0.3) : w * 0.5;
  const y = paired ? (p.portrait ? h * 0.245 : h * 0.5 - 110) : h * 0.5;
  const radius = paired ? (p.portrait ? Math.min(h * 0.111, 208) : 187) : Math.min(h * 0.32, w * 0.29);
  return { x, y, radius: radius * (1 + 0.038 * p.kick) };
}
function geometry(s: LightStyle, u: number, l: number, w: number, h: number, r: Ray, p: SceneProps) {
  const solo = !p.lines && !p.album;

  if (s === "ring") {
    const a = u * TAU;
    const { x: cx, y, radius } = orbit(w, h, p);
    const len = radius * (0.06 + l * 0.31);
    r.x = cx + Math.sin(a) * (radius + len * 0.5);
    r.y = y - Math.cos(a) * (radius + len * 0.5);
    r.angle = a;
    r.width = radius * 0.038 * p.thickness;
    r.size = len;
  } else if (s === "ink") {
    r.x = w * (0.19 + u * 0.62);
    r.y = h * (0.47 + 0.1 * Math.sin(u * TAU * 2));
    r.angle = 0;
    r.size = l * 50;
    r.width = 14;
  } else if (s === "wave") {
    r.x = w * (0.035 + u * 0.93);
    r.y = h * 0.5;
    r.size = Math.max(12, l * h * (solo ? 0.65 : 0.43));
    r.angle = 0;
    r.width = 10 * p.thickness;
  } else {
    r.x = w * (0.022 + u * 0.956);
    r.size = Math.max(5, l * h * (solo ? 0.78 : 0.54));
    r.y = h - r.size / 2;
    r.angle = 0;
    r.width = Math.max(4, w * 0.013 * p.thickness);
  }
}

export class Stage {
  paper = new Paper();
  private bars = Array.from({ length: 96 }, ray);
  private prev = Array.from({ length: 96 }, ray);
  private peaks = new Float32Array(96);
  private hold = new Float32Array(96);
  private colors: string[] = [];
  private colorKey = "";
  private from: number[][] = [];
  private rgb: number[][] = [];
  private change = -1;
  private particles = Array.from({ length: 144 }, sparkle);
  private particle = 0;
  private wash = 0;
  private prevN = 0;
  private phase = -1;
  private rise = 0;
  private time = 0;
  private rings = Array.from({ length: 8 }, () => ({ x: 0, y: 0, age: 5 }));
  private ringIndex = 0;
  private after = document.createElement("canvas");
  private afterG = this.after.getContext("2d")!;
  private inkAt = -5;
  private style?: LightStyle;
  private seed = 0;
  private spark(x: number, y: number, color: string, size: number) {
    const a = this.particles[this.particle++ % this.particles.length];
    a.x = x;
    a.y = y;
    a.vx = (Math.random() - 0.5) * size;
    a.vy = -size * (0.4 + Math.random());
    a.life = 0.45 + 0.5 * Math.random();
    a.color = color;
  }
  private palette(g: G, colors: string[], now: number) {
    const key = colors.join();
    if (key !== this.colorKey) {
      this.colorKey = key;
      this.from = this.rgb.map((c) => c.slice());
      this.change = now;
    }
    if (this.change < 0) return;
    const f = this.from.length ? unit((now - this.change) / 900) : 1;
    this.rgb = colors.map((c, i) => {
      const n = parseInt(c.slice(1), 16);
      return [n >> 16, (n >> 8) & 255, n & 255].map((v, j) => mix(this.from[i]?.[j] ?? v, v, f));
    });
    for (let i = 0; i < 96; i++) {
      const u = (i / 95) * (colors.length - 1),
        j = Math.floor(u),
        a = this.rgb[j],
        b = this.rgb[j + 1] ?? a;
      this.colors[i] = "rgb(" + a.map((v, k) => Math.round(mix(v, b[k], u - j))).join(",") + ")";
    }
    if (f === 1) this.change = -1;
    g.lineJoin = "round";
  }
  private renderedAt = -Infinity;
  render(g: G, p: SceneProps, bands: number[], now: number, dt: number, w: number, h: number, opacity = 1) {
    const s = p.style,
      tune = p.tune;
    const speed = p.reduce ? 0 : 0.28 + tune.speed * 0.014;
    const motion = dt * speed * (p.playing ? 1 : p.tune.breathe ? 0.21 : 0.05);
    const t = (this.time += motion);
    const n = s === "ring" ? 64 : s === "wave" ? 40 : Math.min(96, Math.round(48 / p.thickness));
    const a = s === "hist" ? resample(bands, n) : mirrored(bands, n, s === "ring");
    const resumed=now-this.renderedAt>350;
    this.renderedAt=now;
    if(resumed) {
      this.after.width=0;
      this.peaks.fill(0);
      this.rings.forEach(r=>r.age=5);
      this.particles.forEach(p=>p.life=0);
    }
    const switched = this.style !== s || n !== this.prevN;
    if (switched) {
      this.wash = this.style && !p.reduce && !resumed ? now : -1000;
      for (let i = 0; i < n; i++) Object.assign(this.prev[i], this.bars[Math.round((i * (this.prevN - 1)) / (n - 1))] ?? ray());
      this.style = s;
      this.peaks.fill(0);
      this.hold.fill(0);
      this.prevN = n;
      this.after.width = 0;
    }
    const u = unit((now - this.wash) / 650),
      f = u * u * (3 - 2 * u);
    const bright = tune.glow * 0.01;
    const amount = tune.particles * 0.01 * (0.35 + 0.325 * p.tier);
    const gain = p.alpha * opacity;
    const line = p.line;
    const sing = tune.words && !!p.lines && line >= 0 && !p.reduce;
    const lyric = sing ? p.word : -1;
    if (p.onset) this.rise = t;
    const age = t - this.rise;
    const wordChanged = lyric !== this.phase && lyric >= 0;
    this.phase = lyric;
    this.palette(g, p.palette, now);
    g.save();
    g.globalAlpha = gain;
    if (s === "ink") this.paper.resize(w / h, p.tier);
    if (s === "ink") {
      if (switched || p.onset || (!p.reactive && t - this.inkAt > 1.75 && p.playing)) {
        const x = 0.15 + 0.68 * (0.5 + 0.5 * Math.sin(++this.seed * 9.4)),
          y = 0.25 + 0.47 * (0.5 + 0.5 * Math.cos(this.seed * 4.7));
        this.paper.drop(
          x,
          y,
          (0.044 + 0.075 * p.kick) * Math.sqrt(p.thickness),
          0.4 + 0.6 * p.kick,
          amount * (p.treble + p.kick),
        );
        this.inkAt = t;
      }
      if (wordChanged) this.paper.drop(0.36 + 0.48 * p.progress, 0.41, 0.024, 0.46, amount * 0.33);
    }
    if (s === "ink" || u < 1) {
      g.globalAlpha = gain * (s === "ink" ? 1 : 1 - f);
      this.paper.draw(g, w, h, Math.max(motion, dt * 0.25), p.mid, tune.tint ? p.palette[1] : "#000000");
    }
    if (s === "ink" && u >= 1) {
      g.restore();
      return;
    }
    const alpha = gain * (s === "ink" ? 1 - f : 1);
    if (tune.trail && p.tier && !p.reduce && dt > 0) {
      if (this.after.width !== Math.floor(w * 0.24) || this.after.height !== Math.floor(h * 0.24)) {
        this.after.width = Math.floor(w * 0.24);
        this.after.height = Math.floor(h * 0.24);
      }
      g.globalAlpha = (opacity * 0.46 * tune.trail) / 100;
      g.drawImage(this.after, 0, 0, w, h);
    }
    g.globalCompositeOperation = "lighter";
    g.lineCap = "round";
    const waveY = h * 0.5;
    const wordX = w * (0.08 + 0.84 * p.progress);
    if (s === "wave" && (p.onset || wordChanged)) {
      const r = this.rings[this.ringIndex++ % this.rings.length];
      r.x = p.onset ? w * 0.5 : wordX;
      r.y = waveY;
      r.age = 0;
    }
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1),
        z = s === "ring" ? i / n : k;
      const ray = this.bars[i],
        old = this.prev[i];
      const col = this.colors[Math.round(95 * (s === "ring" ? Math.abs(2 * z - 1) : k))];
      const word = sing && s !== "ink" ? Math.exp(-Math.abs(k - p.progress) * 24) * p.wordPulse : 0;
      let lv = unit(a[i] * (0.77 + 0.25 * p.drive) + word * 0.19);
      if (s === "wave") {
        const wave = Math.abs(k - 0.5);
        lv = unit(
          (2 * lv + (a[i - 1] ?? lv) + (a[i + 1] ?? lv)) * 0.25 +
            Math.exp(-Math.abs(age - wave) * 9) * p.kick * 0.4 +
            Math.sin(wave * 25 - 7 * t) * p.mid * 0.09,
        );
      }
      if (s === "ring") lv = unit(lv * 0.84 + Math.exp(-Math.abs(z - age * 1.55) * 20) * 0.32 * p.bass);
      geometry(s, z, lv, w, h, ray, p);
      if (u < 1) {
        ray.x = mix(old.x, ray.x, f);
        ray.y = mix(old.y, ray.y, f);
        ray.angle = mix(old.angle, ray.angle, f);
        ray.size = mix(old.size, ray.size, f);
        ray.width = mix(old.width, ray.width, f);
      }
      const { x, y, width, size, angle } = ray;
      const dx = (Math.sin(angle) * size) / 2,
        dy = (Math.cos(angle) * size) / 2;
      const ax = x + dx,
        ay = y - dy,
        bx = x - dx,
        by = y + dy;
      g.strokeStyle = col;
      g.lineWidth = width;
      g.globalAlpha = alpha * (0.35 + 0.39 * lv + 0.2 * word);
      g.beginPath();
      g.moveTo(bx, by);
      g.lineTo(ax, ay);
      g.stroke();
      if (s === "hist") {
        if (size >= this.peaks[i]) {
          this.hold[i] = now + 160;
          this.peaks[i] = size;
        } else if (now > this.hold[i]) this.peaks[i] = Math.max(size, this.peaks[i] - dt * h * 0.5);
        g.fillStyle = col;
        g.globalAlpha = alpha * 0.86;
        g.fillRect(x - width * 0.5, h - this.peaks[i] - 10, width, 4);
        if (p.tier > 0) {
          g.globalAlpha = alpha * 0.25;
          g.fillStyle = "#fbfbff";
          for (let yy = by - 8; yy > ay; yy -= 16) g.fillRect(x - width * 0.43, yy, width * 0.86, 1.5);
        }
      }
      if (s === "ring" && u >= 1) {
        const len = 12 + 42 * (bands[24 + (i % 40)] || 0);
        const sx = Math.sin(angle),
          sy = -Math.cos(angle);
        g.lineWidth = 2.3;
        g.globalAlpha = alpha * (0.6 + 0.35 * word);
        g.beginPath();
        g.moveTo(bx - sx * 12, by - sy * 12);
        g.lineTo(bx - sx * len, by - sy * len);
        g.stroke();
      }
      g.lineWidth = Math.max(1, width * 0.16);
      g.globalAlpha = alpha * (0.16 + bright * 0.35 + 0.24 * word);
      g.strokeStyle = "#fff";
      g.beginPath();
      g.moveTo(bx - width * 0.18, by);
      g.lineTo(ax - width * 0.18, ay);
      g.stroke();
      if (!p.reduce && Math.random() < dt * amount * (lv * p.treble * 6 + (p.onset ? 4 : 0)))
        this.spark(ax, ay, col, 95 + 110 * p.kick);
    }
    g.lineWidth = 2;
    g.globalAlpha = alpha * 0.52;
    g.strokeStyle = this.colors[33];
    if (s === "wave" && u >= 1) {
      for (const dir of [1, -1]) {
        g.beginPath();
        for (let i = 0; i < n - 1; i++) {
          const r = this.bars[i],
            q = this.bars[i + 1];
          const yy = waveY + dir * r.size * 0.5;
          if (!i) g.moveTo(r.x, yy);
          g.quadraticCurveTo(r.x, yy, (r.x + q.x) / 2, waveY + dir * (r.size + q.size) * 0.25);
        }
        g.stroke();
      }
      for (const r of this.rings)
        if (r.age < 1.4) {
          r.age += motion;
          g.globalAlpha = alpha * unit(1 - r.age / 1.4) * 0.7;
          arc(g, r.x, r.y, 8 + r.age * 235, 1 + r.age * 47);
        }
    }
    if (s === "ring" && u >= 1) {
      const { x: cx, y } = orbit(w, h, p);
      const radius = (this.bars[0].y - y) * -1 - this.bars[0].size * 0.5;
      for (let j = 0; j < 2; j++) {
        g.globalAlpha = alpha * 0.42;
        g.lineWidth = 1.3;
        g.beginPath();
        g.arc(cx, y, radius + 52 + 11 * j, t + j * 3.14, t + j * 3.14 + 4.3);
        g.stroke();
        if (sing) {
          g.fillStyle = "#fff";
          g.globalAlpha = alpha;
          const angle = p.progress * TAU - Math.PI / 2;
          g.beginPath();
          g.arc(cx + Math.cos(angle) * radius, y + Math.sin(angle) * radius, 3 + 5 * p.wordPulse, 0, TAU);
          g.fill();
        }
      }
    }
    if (s === "hist" && (age < 1 || sing)) {
      g.globalAlpha = alpha * unit(1 - age) * p.bass;
      g.lineWidth = 5;
      arc(g, w / 2, h - 5, w * age * 0.64, age * 72);
      if (sing && line >= 0) {
        g.globalAlpha = alpha * p.linePulse;
        g.fillStyle = "#fff";
        g.fillRect(0, h - 4, w, 3);
      }
    }
    for (const a of this.particles)
      if (a.life > 0) {
        a.vy += motion * 240;
        a.x += a.vx * motion;
        a.y += a.vy * motion;
        a.life -= motion;
        g.fillStyle = a.color;
        g.globalAlpha = alpha * unit(a.life);
        g.fillRect(a.x, a.y, 3, 3);
      }
    g.restore();
    if (tune.trail && p.tier && !p.reduce && this.after.width && opacity === 1) {
      this.afterG.globalCompositeOperation = "copy";
      this.afterG.drawImage(g.canvas, 0, 0, this.after.width, this.after.height);
    }
  }
}
