import type { Body } from '../../engine/bodies';
import type { LiquidSurface } from '../../engine/surface';

/** Ten floats each: place, speed, angle, spin, size, colour, rest time, seed. */
export const L = { x: 0, y: 1, vx: 2, vy: 3, angle: 4, spin: 5, size: 6, tint: 7, rest: 8, seed: 9 } as const;
export const L_STRIDE = 10;

/**
 * Falling leaves. Each one is a thin plate: air resists it far more face-on
 * than edge-on, which is what makes a real leaf swoop, stall and tumble.
 */
export class Leaves {
  readonly data: Float32Array;
  count = 0;
  /** How many are off the ground right now. */
  flying = 0;

  constructor(readonly capacity: number) {
    this.data = new Float32Array(capacity * L_STRIDE);
  }

  add(x: number, y: number, vx: number, vy: number, size: number, tint: number): void {
    // When it's full, the longest-settled ones have already sunk into the litter.
    if (this.count >= this.capacity) this.remove((Math.random() * this.count) | 0);
    const o = this.count++ * L_STRIDE;
    const d = this.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = vx;
    d[o + 3] = vy;
    d[o + 4] = Math.random() * 6.283;
    d[o + 5] = (Math.random() - 0.5) * 8;
    d[o + 6] = size;
    d[o + 7] = tint;
    d[o + 8] = 0;
    d[o + 9] = Math.random();
  }

  /** Iterate backwards when removing. */
  remove(i: number): void {
    const last = --this.count;
    if (i !== last) this.data.copyWithin(i * L_STRIDE, last * L_STRIDE, (last + 1) * L_STRIDE);
  }

  /**
   * @param wind air speed at a point, written into `out`
   * @param settle called when a leaf has lain still long enough to join the litter
   */
  step(
    dt: number, ax: number, ground: LiquidSurface, bodies: Body[],
    wind: (x: number, y: number, seed: number, out: Float32Array) => void, settle: (x: number) => void,
  ): void {
    const d = this.data;
    const air = WIND;
    const W = ground.width;
    this.flying = 0;
    for (let i = this.count - 1; i >= 0; i--) {
      const o = i * L_STRIDE;
      const seed = d[o + L.seed];
      const x = d[o + L.x];
      const floor = ground.heightAt(x);
      wind(x, d[o + L.y], seed, air);
      if (d[o + L.rest] > 0) {
        // Lying down. It stays until something moves it.
        const col = ground.index(x);
        const kick = Math.abs(ground.vy[col]) + Math.abs(ground.vx[col]) * 0.4;
        d[o + L.x] += ground.vx[col] * dt * 0.8;
        if (kick > 1.1 + seed || Math.hypot(air[0], air[1]) > 4.5 + seed * 9) {
          d[o + L.rest] = 0;
          d[o + L.vx] = ground.vx[col] + air[0] * 0.3;
          d[o + L.vy] = 1 + kick * (0.5 + seed) + Math.abs(air[0]) * 0.12;
          d[o + L.spin] = (seed - 0.5) * 22;
        } else {
          const lie = Math.atan(ground.slopeAt(col)) + (seed - 0.5) * 0.7;
          d[o + L.y] = floor + 0.015 + seed * 0.05;
          d[o + L.angle] += wrap(lie - d[o + L.angle]) * Math.min(1, dt * 7);
          if ((d[o + L.rest] += dt) > 26 + seed * 40) {
            settle(x);
            this.remove(i);
          }
          continue;
        }
      }
      this.flying++;
      const angle = d[o + L.angle];
      const co = Math.cos(angle);
      const si = Math.sin(angle);
      const rx = d[o + L.vx] - air[0];
      const ry = d[o + L.vy] - air[1];
      // Split the airflow along the leaf and across its face.
      const along = rx * co + ry * si;
      const across = -rx * si + ry * co;
      const thin = 0.7 / (d[o + L.size] * 7);
      const fa = -along * (0.35 + Math.abs(along) * 0.12) * thin;
      const fc = -across * (2.6 + Math.abs(across) * 1.9) * thin;
      d[o + L.vx] += (fa * co - fc * si + ax * 0.22) * dt;
      d[o + L.vy] += (fa * si + fc * co - 6.2) * dt;
      // The front edge catches more air than the back, so gliding pitches it over.
      d[o + L.spin] += (along * across * 5.5 * (0.6 + seed) - d[o + L.spin] * 1.5) * dt;
      d[o + L.spin] = Math.max(-13, Math.min(13, d[o + L.spin]));
      d[o + L.angle] = angle + d[o + L.spin] * dt;
      d[o + L.x] = x + d[o + L.vx] * dt;
      d[o + L.y] += d[o + L.vy] * dt;
      if (d[o + L.x] < -0.6) d[o + L.x] = W + 0.5;
      else if (d[o + L.x] > W + 0.6) d[o + L.x] = -0.5;
      this.brush(o, bodies, dt);
      if (d[o + L.y] < floor + 0.02 && d[o + L.vy] < 0.5) {
        d[o + L.y] = floor + 0.02;
        if (Math.hypot(d[o + L.vx], d[o + L.vy]) < 5) d[o + L.rest] = 0.01;
        else {
          d[o + L.vy] = Math.abs(d[o + L.vy]) * 0.3;
          d[o + L.vx] *= 0.7;
        }
      }
    }
  }

  /** Leaves land on the letters and stay there until the letter moves. */
  private brush(o: number, bodies: Body[], dt: number): void {
    const d = this.data;
    for (const b of bodies) {
      const x = d[o + L.x];
      const y = d[o + L.y];
      if (Math.abs(x - b.x) > b.reach || Math.abs(y - b.y) > b.reach) continue;
      const c = b.shape.circles;
      for (let i = 0, n = b.share.length; i < n; i++) {
        const dx = x - b.points[i * 2];
        const dy = y - b.points[i * 2 + 1];
        const r = c[i * 3 + 2] * b.scale + 0.02;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r || d2 < 1e-8) continue;
        const len = Math.sqrt(d2);
        const nx = dx / len;
        const ny = dy / len;
        d[o + L.x] = b.points[i * 2] + nx * r;
        d[o + L.y] = b.points[i * 2 + 1] + ny * r;
        const vn = (d[o + L.vx] - b.vx) * nx + (d[o + L.vy] - b.vy) * ny;
        if (vn < 0) {
          d[o + L.vx] -= nx * vn;
          d[o + L.vy] -= ny * vn;
        }
        // Enough friction to rest on a ledge, not enough to cling to a wall.
        const grip = Math.min(1, dt * (ny > 0.55 ? 22 : 2));
        d[o + L.vx] += (b.vx - d[o + L.vx]) * grip;
        d[o + L.vy] += (b.vy - d[o + L.vy]) * grip;
        d[o + L.spin] *= 1 - grip;
        if (ny > 0.55) d[o + L.angle] += wrap(Math.atan2(-nx, ny) - d[o + L.angle]) * Math.min(1, dt * 6);
        return;
      }
    }
  }
}

const WIND = new Float32Array(2);

/** Nearest way round. A leaf looks the same turned half over, so half a turn is enough. */
const wrap = (a: number): number => a - Math.PI * Math.round(a / Math.PI);
