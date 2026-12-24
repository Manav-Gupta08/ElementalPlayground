/** Fixed-size particle pool. Eight floats each, dead ones are swapped out. */
export const P = { x: 0, y: 1, vx: 2, vy: 3, size: 4, heat: 5, life: 6, seed: 7 } as const;
export const P_STRIDE = 8;

export class Particles {
  readonly data: Float32Array;
  count = 0;

  constructor(readonly capacity: number) {
    this.data = new Float32Array(capacity * P_STRIDE);
  }

  add(x: number, y: number, vx: number, vy: number, size: number, heat: number, life: number): void {
    if (this.count >= this.capacity) return;
    const d = this.data;
    const o = this.count++ * P_STRIDE;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = vx;
    d[o + 3] = vy;
    d[o + 4] = size;
    d[o + 5] = heat;
    d[o + 6] = life;
    d[o + 7] = Math.random();
  }

  /** Iterate backwards when removing. */
  remove(i: number): void {
    const last = --this.count;
    if (i !== last) this.data.copyWithin(i * P_STRIDE, last * P_STRIDE, (last + 1) * P_STRIDE);
  }
}
