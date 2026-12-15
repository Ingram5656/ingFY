// Sustained misses downshift quickly. Recovery needs several good windows
// to avoid repeated canvas reallocations near a device's performance limit.
const levels = [
  { interval: 40, resolution: 0.62 },
  { interval: 1000 / 30, resolution: 0.8 },
  { interval: 1000 / 60, resolution: 1 },
];

export class FrameBudget {
  private level = 2;
  private start = 0;
  private cost = 0;
  private count = 0;
  private good = 0;
  get current() { return levels[this.level]; }
  reset() {
    this.start = this.count = this.good = this.cost = 0;
  }
  record(now: number, drawMs: number) {
    if (!this.start) this.start = now;
    this.count++;
    this.cost += drawMs;
    const span = now - this.start;
    if (span < 2000) return false;
    const old = this.level;
    const missed = span / this.count > this.current.interval * 1.38;
    const cost = this.cost / this.count;
    if (missed || cost > this.current.interval * 0.84) {
      this.level = Math.max(0, old - 1);
      this.good = 0;
    } else if (old < 2 && cost < levels[old + 1].interval * 0.53) {
      if (++this.good >= 4) { this.level++; this.good = 0; }
    } else this.good = 0;
    this.start = now;
    this.count = this.cost = 0;
    return this.level !== old;
  }
}
