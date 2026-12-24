/**
 * Picks the render resolution that holds the display's frame rate. Drops
 * quickly when frames run late; climbs back slowly, and backs off for longer
 * each time a climb turns out to be too much.
 */
const STEPS = [0.45, 0.55, 0.65, 0.8, 1, 1.25, 1.5, 2];
const WINDOW = 45;

export class Quality {
  private level: number;
  private top: number;
  private samples = new Float32Array(WINDOW);
  private i = 0;
  private best = 1 / 60;
  private calm = 0;
  private patience = 4;
  fps = 60;

  constructor() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.top = Math.max(0, STEPS.findLastIndex((s) => s <= dpr + 0.01));
    this.level = Math.min(this.top, STEPS.indexOf(1));
  }

  get scale(): number {
    return STEPS[this.level];
  }

  /** Returns true when the resolution should change. */
  sample(dt: number): boolean {
    // Tab switches and stalls say nothing about the GPU.
    if (dt > 0.25 || dt <= 0) return false;
    this.samples[this.i++] = dt;
    if (this.i < WINDOW) return false;
    this.i = 0;
    const sorted = this.samples.sort();
    const median = sorted[WINDOW >> 1];
    const late = sorted[Math.floor(WINDOW * 0.8)];
    this.fps = 1 / median;
    // Aim for the display's rate, but never demand more than 60.
    this.best = Math.max(1 / 60, Math.min(this.best, median));
    if (late > this.best * 1.3 && this.level > 0) {
      if (this.calm < 3) this.patience = Math.min(64, this.patience * 2);
      this.calm = 0;
      this.level--;
      return true;
    }
    if (++this.calm > this.patience && this.level < this.top && median < this.best * 1.08) {
      this.calm = 0;
      this.level++;
      return true;
    }
    return false;
  }
}
