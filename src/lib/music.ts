// Audio time is always in milliseconds. Do not attach beat detection to paint speed.
export type Phase = "intro" | "verse" | "build" | "peak" | "break" | "outro" | "quiet";
export const unit = (x: number) => Math.min(1, Math.max(0, x));

export class Pulse {
  bass = 0;
  mid = 0;
  high = 0;
  energy = 0;
  bed = 0;
  bpm = 0;
  onset = false;
  hit = -Infinity;
  last = -Infinity;
  density = 0;
  private baseline = 0;
  private periods: number[] = [];

  reset() {
    Object.assign(this, new Pulse());
  }

  update(b: number[], now: number) {
    if (now - this.last > 3200) this.reset();
    const dt = Math.min(250, now - this.last);
    this.last = now;
    let lo = 0,
      m = 0,
      hi = 0;
    for (let i = 0; i < 64; i++) {
      const v = unit(b[i] || 0);
      if (i < 12) lo = Math.max(lo, v);
      else if (i < 44) m += v * v;
      else hi += v * v;
    }
    this.bass = lo;
    this.mid = Math.sqrt(m / 32);
    this.high = Math.sqrt(hi / 20);
    const mix = lo * 0.31 + this.mid * 0.48 + this.high * 0.21;
    this.energy += (mix - this.energy) * (1 - Math.exp(-dt / 360));
    this.bed += (mix - this.bed) * (1 - Math.exp(-dt / 9500));
    const diff = now - this.hit;
    this.onset = lo > 0.17 && lo > this.baseline * 1.22 + 0.06 && diff > 238;
    this.baseline += (lo - this.baseline) * (1 - Math.exp(-dt / 300));
    this.density *= Math.exp(-dt / 2500);
    if (!this.onset) return;
    this.density = unit(this.density + 0.16);
    if (diff >= 280 && diff <= 1020) {
      this.periods.push(diff);
      if (this.periods.length > 10) this.periods.shift();
      const sorted = this.periods.slice().sort((a, b) => a - b);
      const period = sorted[sorted.length >> 1];
      const stable = sorted.filter((x) => Math.abs(x - period) < period * 0.13);
      this.bpm =
        stable.length >= 3 && stable.length >= sorted.length * 0.55
          ? Math.round((60000 * stable.length) / stable.reduce((a, b) => a + b, 0))
          : 0;
    } else if (diff > 1020) {
      this.periods = [];
      this.bpm = 0;
    }
    this.hit = now;
  }

  section(time: number, pos: number, duration: number, vocal: boolean): Phase {
    const edge = Math.min(11000, duration * 0.1);
    if (duration > 0 && duration - pos < edge) return "outro";
    if (time - this.last > 650 || this.energy < 0.045) return "quiet";
    if (pos < edge) return "intro";
    if (this.energy > 0.48 && this.density > 0.44 && this.energy >= this.bed * 0.95) return "peak";
    if (this.energy > this.bed * 1.22 + 0.04 && this.density > 0.2) return "build";
    return vocal ? "verse" : "break";
  }
}
export const dynamics: Record<Phase, number> = {
  quiet: 0.18,
  intro: 0.52,
  verse: 0.74,
  build: 1,
  peak: 1.28,
  break: 1.08,
  outro: 0.36,
};

export function resample(src: number[], n: number): number[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i * src.length) / n,
      z = ((i + 1) * src.length) / n;
    if (n > src.length) {
      const x = (i * (src.length - 1)) / (n - 1),
        j = Math.floor(x);
      return src[j] + ((src[j + 1] ?? src[j]) - src[j]) * (x - j);
    }
    let v = 0;
    for (let j = Math.floor(a); j < Math.floor(z); j++) v = Math.max(v, src[j]);
    return v;
  });
}
export function mirrored(src: number[], n: number, ring = false) {
  const half = resample(src, ring ? Math.floor(n / 2) + 1 : Math.ceil(n / 2));
  return Array.from({ length: n }, (_, i) => half[ring ? Math.min(i, n - i) : Math.floor(Math.abs(i - (n - 1) / 2))]);
}
