// Low resolution dye / moisture field. Wet pigment travels faster along
// persistent paper fibres. Dry pigment fades in place. No canvas readback.
export class Paper {
  private w = 0;
  private h = 0;
  private sheet = document.createElement("canvas");
  private ctx = this.sheet.getContext("2d")!;
  private pixels!: ImageData;
  private dye = new Float32Array(0);
  private next = new Float32Array(0);
  private wet = new Float32Array(0);
  private fibre = new Float32Array(0);
  private accumulator = 0;
  private life = 0;
  resize(aspect: number, tier: number) {
    const h = Math.max(8, Math.round((tier === 2 ? 232 : tier === 1 ? 174 : 120) / Math.max(1, aspect / 2.2)));
    const w = Math.max(32, Math.round(aspect * h));
    if (this.w === w && this.h === h) return;
    this.w = this.sheet.width = w;
    this.h = this.sheet.height = h;
    this.pixels = this.ctx.createImageData(w, h);
    this.dye = new Float32Array(w * h);
    this.next = new Float32Array(w * h);
    this.wet = new Float32Array(w * h);
    this.fibre = Float32Array.from(this.dye, (_, i) => 0.4 * Math.sin(i * 0.52 + Math.floor(i / w) * 0.18) + Math.random() * 0.9);
    this.life = 0;
  }
  drop(x: number, y: number, r: number, power: number, spray: number) {
    if (!this.w) return;
    this.life = 10;
    const w = this.w,
      h = this.h;
    const deposit = (a: number, b: number, size: number, density: number) => {
      for (let yy = Math.max(1, Math.floor(b - size)); yy < Math.min(h - 1, b + size); yy++)
        for (let xx = Math.max(1, Math.floor(a - size)); xx < Math.min(w - 1, a + size); xx++) {
          const i = yy * w + xx;
          const m = 1 - ((xx - a) ** 2 + (yy - b) ** 2) / (size * size) + this.fibre[i] * 0.18;
          if (m <= 0) continue;
          this.wet[i] = 1;
          this.dye[i] = Math.min(1.3, this.dye[i] + m * density);
        }
    };
    const size = Math.max(2, r * h);
    for (let k = 0; k < 12; k++) {
      const u = Math.random() * 6.283,
        d = size * Math.random() * 0.85;
      deposit(x * w + d * Math.cos(u), y * h + d * Math.sin(u), size * (0.36 + Math.random() * 0.53), power * 0.37);
    }
    for (let k = 0; k < 50 * spray; k++) {
      const u = Math.random() * 6.28,
        d = size * (0.8 + Math.random() * 1.8);
      deposit(x * w + d * Math.cos(u), y * h + d * Math.sin(u), 0.6 + Math.random() * 1.7, power * 0.76);
    }
  }
  draw(g: CanvasRenderingContext2D, w: number, h: number, dt: number, mid: number, tint: string) {
    if (this.life <= 0) return;
    this.life -= dt;
    this.accumulator += dt;
    const step = 1 / 24;
    if (this.accumulator >= step) {
      const delta = Math.min(0.16, this.accumulator);
      this.accumulator %= step;
      const n = this.w,
        pixels = this.pixels.data;
      const a = this.dye,
        b = this.next,
        wet = this.wet;
      const col = parseInt(tint.slice(1), 16) || 0;
      const r = 24 + ((col >> 16) & 255) * 0.31,
        green = 32 + ((col >> 8) & 255) * 0.27,
        blue = 31 + (col & 255) * 0.31;
      for (let i = n + 1; i < a.length - n - 1; i++) {
        if (i % n === 0 || i % n === n - 1) continue;
        const f = this.fibre[i],
          p = a[i];
        const m = Math.max(wet[i], Math.max(wet[i + 1], wet[i - 1], wet[i + n], wet[i - n]) * 0.94);
        wet[i] = m * (1 - delta * 0.64);
        const diffusion = (a[i - 1] + a[i + 1] - 2 * p) * (1 + f * 0.48) + (a[i - n] + a[i + n] - 2 * p) * (0.98 - f * 0.48);
        const v = (b[i] = Math.max(
          0,
          p + diffusion * (0.044 + m * 0.134 + Math.min(1, mid) * 0.048) - delta * (p * 0.4 + 0.002),
        ));
        const j = i * 4;
        pixels[j] = r + f * 12;
        pixels[j + 1] = green + f * 10;
        pixels[j + 2] = blue + f * 8;
        pixels[j + 3] = Math.min(196, Math.pow(v, 0.72) * (158 + f * 34));
      }
      this.dye = b;
      this.next = a;
      this.ctx.putImageData(this.pixels, 0, 0);
    }
    g.drawImage(this.sheet, 0, 0, w, h);
  }
}
