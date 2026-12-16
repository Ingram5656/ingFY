// Keep sub-frame remainder when vsync isn't a multiple of target FPS.
export class FrameClock {
  next = 0;
  due(now: number, interval: number) {
    if (now + 0.35 < this.next) return false;
    this.next = (now - this.next >= interval ? now : this.next) + interval;
    return true;
  }
}

// Sustained misses downshift quickly. Recovery needs several good windows
// to avoid repeated canvas reallocations near a device's performance limit.
export const levels = [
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
  get index() {
    return this.level;
  }
  get current() {
    return levels[this.level];
  }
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
      if (++this.good >= 4) {
        this.level++;
        this.good = 0;
      }
    } else this.good = 0;
    this.start = now;
    this.count = this.cost = 0;
    return this.level !== old;
  }
}
