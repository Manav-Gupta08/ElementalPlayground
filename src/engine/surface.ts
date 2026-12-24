import { type GL, setSampling } from './gl';

/**
 * Liquid surface as a row of columns joined by pipes. Flow moves volume
 * between neighbours, so sloshing and wall run-up come out of the maths and
 * nothing is ever created or lost. Give it friction and it behaves like sand:
 * it holds a slope, and only slides once that slope gets too steep.
 */
export class LiquidSurface {
  n = 0;
  dx = 0.1;
  width = 0;
  /** Column heights. */
  h = new Float32Array(0);
  /** Vertical speed of each column. */
  vy = new Float32Array(0);
  /** Horizontal speed of each column. */
  vx = new Float32Array(0);
  /** How far the liquid has been carried sideways; textures ride on this. */
  shift = new Float32Array(0);
  /** Two free channels for the world to use (e.g. heat and crust). */
  a = new Float32Array(0);
  b = new Float32Array(0);
  /** Pressure from floating bodies. Cleared every step. */
  pressure = new Float32Array(0);
  /** Only the top of a granular bed moves. Liquids move all the way down. */
  layer = Infinity;
  private flow = new Float32Array(0);
  private next = new Float32Array(0);
  private pixels = new Float32Array(0);
  readonly tex: WebGLTexture;

  constructor(private gl: GL, readonly rest: number, readonly gravity: number) {
    this.tex = gl.createTexture()!;
  }

  resize(width: number, a0: number, b0: number): void {
    this.width = width;
    this.n = Math.min(512, Math.max(40, Math.round(width / 0.1)));
    this.dx = width / this.n;
    const n = this.n;
    this.h = new Float32Array(n).fill(this.rest);
    this.vy = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.shift = new Float32Array(n);
    this.a = new Float32Array(n).fill(a0);
    this.b = new Float32Array(n).fill(b0);
    this.pressure = new Float32Array(n);
    this.flow = new Float32Array(n + 1);
    this.next = new Float32Array(n);
    this.pixels = new Float32Array(n * 4);
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, n, 1, 0, gl.RGBA, gl.FLOAT, null);
    setSampling(gl, gl.LINEAR, gl.CLAMP_TO_EDGE);
  }

  /** @param friction steepest slope each column can hold; leave out for liquids */
  step(
    dt: number, ax: number, ay: number, damping: number, viscosity: number, friction?: Float32Array,
  ): void {
    const { n, dx, h, flow, vx, vy, pressure, next, shift, layer } = this;
    const g = Math.max(4, this.gravity - ay);
    // Substep so the fastest wave never crosses more than ~half a column.
    let deepest = 0;
    for (let i = 0; i < n; i++) if (h[i] > deepest) deepest = h[i];
    const subs = Math.min(6, Math.max(1, Math.ceil((Math.sqrt(g * Math.min(deepest, layer)) * dt) / (dx * 0.55))));
    const s = dt / subs;
    const keep = Math.exp(-damping * s);
    const visc = Math.min(0.24, (viscosity * s) / (dx * dx));

    for (let k = 0; k < subs; k++) {
      for (let i = 1; i < n; i++) {
        const l = i - 1;
        const push = (g * (h[l] - h[i]) + pressure[l] - pressure[i]) / dx + ax;
        const depth = Math.min(layer, (h[l] + h[i]) * 0.5);
        let f = (flow[i] + push * depth * s) * keep;
        if (friction) {
          const grip = (friction[l] + friction[i]) * 0.5 * g * depth * s;
          f = Math.abs(f) <= grip ? 0 : f - Math.sign(f) * grip;
        }
        flow[i] = f;
      }
      if (visc > 0) {
        let prev = flow[0];
        for (let i = 1; i < n; i++) {
          const cur = flow[i];
          flow[i] = cur + visc * (prev - 2 * cur + flow[i + 1]);
          prev = cur;
        }
      }
      // A column can't give away more than it holds.
      for (let i = 0; i < n; i++) {
        const out = (Math.max(0, flow[i + 1]) - Math.min(0, flow[i])) * s;
        const have = Math.max(0, h[i] - 0.3) * dx;
        next[i] = out > have ? have / out : 1;
      }
      for (let i = 1; i < n; i++) flow[i] *= flow[i] > 0 ? next[i - 1] : next[i];
      for (let i = 0; i < n; i++) {
        const dv = (flow[i] - flow[i + 1]) / dx;
        h[i] += dv * s;
        vy[i] = dv;
      }
    }

    const relax = Math.exp(-0.25 * dt);
    for (let i = 0; i < n; i++) {
      vx[i] = (flow[i] + flow[i + 1]) / (2 * Math.min(layer, h[i]));
      shift[i] = (shift[i] + vx[i] * dt) * relax;
      pressure[i] = 0;
    }
    this.soften();
  }

  /** Rounds off single-column spikes without touching larger waves. */
  private soften(): void {
    const { n, h } = this;
    for (let i = 0; i < n - 1; i++) {
      const d = h[i] - h[i + 1];
      const limit = this.dx * 3;
      if (Math.abs(d) > limit) {
        const move = (Math.abs(d) - limit) * 0.25 * Math.sign(d);
        h[i] -= move;
        h[i + 1] += move;
      }
    }
  }

  index(x: number): number {
    const i = (x / this.dx) | 0;
    return i < 0 ? 0 : i >= this.n ? this.n - 1 : i;
  }

  heightAt(x: number): number {
    const f = Math.min(this.n - 1.001, Math.max(0, x / this.dx - 0.5));
    const i = f | 0;
    return this.h[i] + (this.h[i + 1] - this.h[i]) * (f - i);
  }

  /** Pushes liquid towards (positive) or away from (negative) a point. */
  impulse(x: number, radius: number, strength: number): void {
    const { n, dx, flow, h } = this;
    const lo = Math.max(1, this.index(x - radius * 2.5));
    const hi = Math.min(n - 1, this.index(x + radius * 2.5));
    for (let i = lo; i <= hi; i++) {
      const d = (i * dx - x) / radius;
      flow[i] -= strength * d * Math.exp(-d * d) * h[i];
    }
  }

  upload(): void {
    const { n, h, shift, a, b, pixels, gl } = this;
    for (let i = 0, p = 0; i < n; i++) {
      pixels[p++] = h[i] - this.rest;
      pixels[p++] = shift[i];
      pixels[p++] = a[i];
      pixels[p++] = b[i];
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, 1, gl.RGBA, gl.FLOAT, pixels);
  }

  dispose(): void {
    this.gl.deleteTexture(this.tex);
  }
}
