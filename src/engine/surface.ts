import { type GL, setSampling } from './gl';

/** Reads the surface as a smooth curve (a cubic spline in two reads), so no corners show between columns. */
export const SURFACE_AT = `
vec4 surfaceAt(float u) {
  float n = float(textureSize(surf, 0).x);
  float x = u * n - .5, f = fract(x), i = x - f, e = 1. - f;
  float w0 = e * e * e / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w3 = f * f * f / 6.;
  float g0 = w0 + w1, g1 = 1. - g0;
  return g0 * texture(surf, vec2((i - .5 + w1 / g0) / n, .5)) + g1 * texture(surf, vec2((i + 1.5 + w3 / g1) / n, .5));
}`;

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
  /** Solid ground under the liquid. Raise it with `raise`, so what's on top is pushed up. */
  bed = new Float32Array(0);
  /** Pressure from floating bodies. Cleared every step. */
  pressure = new Float32Array(0);
  /** How much each column spilled over this step because its wave got too steep. */
  broken = new Float32Array(0);
  /** Only the top of a granular bed moves. Liquids move all the way down. */
  layer = Infinity;
  private flow = new Float32Array(0);
  private pull = new Float32Array(0);
  private sweep = new Float32Array(0);
  private next = new Float32Array(0);
  private eased = new Float32Array(0);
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
    // Stretch what's already there to the new width instead of starting over.
    this.h = stretch(this.h, n, this.rest);
    this.vy = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.shift = stretch(this.shift, n, 0);
    this.a = stretch(this.a, n, a0);
    this.b = stretch(this.b, n, b0);
    this.bed = stretch(this.bed, n, 0);
    this.pressure = new Float32Array(n);
    this.flow = new Float32Array(n + 1);
    this.pull = new Float32Array(n + 1);
    this.sweep = new Float32Array(n + 1);
    this.broken = new Float32Array(n);
    this.next = new Float32Array(n);
    this.eased = new Float32Array(n);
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
    const { n, dx, h, bed, flow, vx, vy, pressure, next, shift, layer } = this;
    const g = Math.max(4, this.gravity - ay);
    // Substep so the fastest wave never crosses more than ~half a column.
    let deepest = 0;
    for (let i = 0; i < n; i++) if (h[i] > deepest) deepest = h[i];
    const subs = !friction ? 2 : Math.min(6, Math.max(1, Math.ceil((Math.sqrt(g * Math.min(deepest, layer)) * dt) / (dx * 0.55))));
    const s = dt / subs;
    const keep = Math.exp(-damping * s);
    const visc = Math.min(0.24, (viscosity * s) / (dx * dx));

    for (let k = 0; k < subs; k++) {
      if (!friction) this.surge(g, ax, s, keep);
      else for (let i = 1; i < n; i++) {
        const l = i - 1;
        const push = (g * (h[l] - h[i]) + pressure[l] - pressure[i]) / dx + ax;
        const depth = Math.min(layer, Math.max(0, (h[l] + h[i]) * 0.5 - Math.max(bed[l], bed[i])));
        let f = (flow[i] + push * depth * s) * keep;
        const grip = (friction[l] + friction[i]) * 0.5 * g * depth * s;
        f = Math.abs(f) <= grip ? 0 : f - Math.sign(f) * grip;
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
        const have = Math.max(0, h[i] - Math.max(0.3, bed[i] + 0.02)) * dx;
        next[i] = out > have ? have / out : 1;
      }
      for (let i = 1; i < n; i++) {
        const dry = (h[i - 1] + h[i]) * 0.5 <= Math.max(bed[i - 1], bed[i]);
        flow[i] *= dry ? 0 : flow[i] > 0 ? next[i - 1] : next[i];
      }
      for (let i = 0; i < n; i++) {
        const dv = (flow[i] - flow[i + 1]) / dx;
        h[i] += dv * s;
        vy[i] = dv;
      }
    }

    const relax = Math.exp(-0.25 * dt);
    for (let i = 0; i < n; i++) {
      vx[i] = (flow[i] + flow[i + 1]) / (2 * Math.min(layer, Math.max(0.25, h[i] - bed[i])));
      shift[i] = (shift[i] + vx[i] * dt) * relax;
      pressure[i] = 0;
    }
    this.carry(this.a, dt);
    this.carry(this.b, dt);
    if (friction) this.soften();
    else this.settle(dt);
  }

  /**
   * Speeds up the flow of a deep liquid. Water can't move in one spot without
   * moving its neighbours too, so the push is shared out along the surface
   * (one sweep there and one back solves it exactly). That's what makes long
   * swells outrun short ripples instead of everything piling up into spikes.
   */
  private surge(g: number, ax: number, s: number, keep: number): void {
    const { n, dx, h, bed, flow, pressure, layer, pull, sweep } = this;
    const share = (SWELL * SWELL) / (dx * dx);
    pull[0] = sweep[0] = 0;
    for (let i = 1; i < n; i++) {
      const l = i - 1;
      const depth = Math.min(layer, (h[l] + h[i]) * 0.5 - Math.max(bed[l], bed[i]));
      if (depth <= 0.02) {
        pull[i] = sweep[i] = 0;
        continue;
      }
      const push = ((g * (h[l] - h[i]) + pressure[l] - pressure[i]) / dx + ax) * depth;
      const m = 1 / (1 + share * (2 - sweep[l]));
      sweep[i] = share * m;
      pull[i] = (push + share * pull[l]) * m;
    }
    pull[n] = 0;
    for (let i = n - 1; i > 0; i--) {
      pull[i] += sweep[i] * pull[i + 1];
      flow[i] = (flow[i] + pull[i] * s) * keep;
    }
  }

  /** Surface tension flattens the smallest ripples, and waves that get too steep spill down their face. */
  private settle(dt: number): void {
    const { n, dx, h, bed, broken } = this;
    const tension = Math.min(0.2, (0.03 * dt) / (dx * dx));
    const limit = dx * STEEPEST;
    const spill = Math.min(0.3, dt * 24);
    broken.fill(0);
    let before = 0;
    for (let i = 0; i < n - 1; i++) {
      let move = 0;
      if (h[i] - bed[i] > 0.05 && h[i + 1] - bed[i + 1] > 0.05) {
        const d = h[i] - h[i + 1];
        const over = Math.abs(d) - limit;
        move = d * tension;
        if (over > 0) {
          move += over * spill * Math.sign(d);
          broken[i] += over / dx;
          broken[i + 1] += over / dx;
        }
      }
      h[i] += before - move;
      before = move;
    }
    h[n - 1] += before;
  }

  /** Moves a channel along with the flow, so foam rides waves and heat drifts. */
  private carry(c: Float32Array, dt: number): void {
    const { n, vx } = this;
    const k = dt / this.dx;
    let prev = c[0];
    for (let i = 0; i < n; i++) {
      const cur = c[i];
      const u = Math.max(-0.5, Math.min(0.5, vx[i] * k));
      const ahead = i + 1 < n ? c[i + 1] : cur;
      c[i] = u > 0 ? cur - u * (cur - prev) : cur - u * (ahead - cur);
      prev = cur;
    }
  }

  /** Rounds off single-column spikes in loose ground without touching larger shapes. */
  private soften(): void {
    const { n, h, bed } = this;
    for (let i = 0; i < n - 1; i++) {
      if (h[i] - bed[i] < 0.05 || h[i + 1] - bed[i + 1] < 0.05) continue;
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

  /** Grows (or lowers) the ground under one column, lifting whatever lies on it. */
  raise(i: number, by: number): void {
    this.bed[i] += by;
    this.h[i] += by;
  }

  /** Adds (or takes) an area of liquid, spread over a few columns so it never spikes. */
  exchange(x: number, area: number): void {
    const { h, bed, dx, n } = this;
    const mid = this.index(x);
    const lo = Math.max(0, mid - 2);
    const hi = Math.min(n - 1, mid + 2);
    const each = area / dx / (hi - lo + 1);
    for (let i = lo; i <= hi; i++) h[i] = Math.max(bed[i], h[i] + each);
  }

  /** Slope of the surface at a column, rise over run. */
  slopeAt(i: number): number {
    const l = i > 0 ? i - 1 : 0;
    const r = i < this.n - 1 ? i + 1 : i;
    return (this.h[r] - this.h[l]) / ((r - l) * this.dx);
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
    const { n, h, a, b, pixels, gl } = this;
    const shift = this.even();
    for (let i = 0, p = 0; i < n; i++) {
      pixels[p++] = h[i] - this.rest;
      pixels[p++] = shift[i];
      pixels[p++] = a[i];
      pixels[p++] = b[i];
    }
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, 1, gl.RGBA, gl.FLOAT, pixels);
  }

  /** The sideways drift, evened out: sharp changes in it would smear textures into streaks. */
  private even(): Float32Array {
    const { n, shift, next } = this;
    const reach = 9;
    let from = shift;
    for (const to of [next, this.eased]) {
      let sum = from[0] * (reach + 1);
      for (let i = 0; i < reach; i++) sum += from[Math.min(n - 1, i)];
      for (let i = 0; i < n; i++) {
        sum += from[Math.min(n - 1, i + reach)] - from[Math.max(0, i - reach - 1)];
        to[i] = sum / (reach * 2 + 1);
      }
      from = to;
    }
    return this.eased;
  }

  dispose(): void {
    this.gl.deleteTexture(this.tex);
  }
}

/** How far water has to move together. Waves shorter than this lag behind long ones, as on a real sea. */
const SWELL = 0.85;
/** Steepest face a wave can hold before it breaks. */
const STEEPEST = 1.25;

/** Resamples a row of columns to a new count, or fills a first one. */
export function stretch(old: Float32Array, n: number, fill: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n).fill(fill);
  if (old.length < 2) return out;
  for (let i = 0; i < n; i++) {
    const at = (i / (n - 1)) * (old.length - 1);
    const l = Math.min(old.length - 2, at | 0);
    out[i] = old[l] + (old[l + 1] - old[l]) * (at - l);
  }
  return out;
}
