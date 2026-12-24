import {
  type GL, type Program, type Target, QUAD_CORNER, QuadBatch, bindTarget, createProgram, createTarget,
  deleteTarget,
} from './gl';
import { P, P_STRIDE, Particles } from './particles';
import type { LiquidSurface } from './surface';
import type { Frame } from './world';

/** Splashes are soft blobs added into a small texture. Where they overlap
 *  each other or the pool, they pull together like real liquid. */
const GOO_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset;
out vec2 q; out float heat;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  heat = b.y;
  float speed = length(a.zw);
  vec2 dir = speed > .01 ? a.zw / speed : vec2(1, 0);
  float stretch = 1. + min(speed * .045, .8);
  vec2 k = q * vec2(stretch, 1. / sqrt(stretch)) * b.x * 2.4;
  vec2 p = a.xy + offset + dir * k.x + vec2(-dir.y, dir.x) * k.y;
  gl_Position = vec4(p / view * 2. - 1., 0, 1);
}`;

const GOO_FS = `#version 300 es
precision mediump float;
in vec2 q; in float heat; out vec4 o;
void main() {
  float u = max(0., 1. - dot(q, q));
  float f = 1.6 * u * u;
  o = vec4(f, f * heat, 0, 0);
}`;

/** The blob texture is this much smaller than the screen. */
const SCALE = 1 / 3;

/** Airborne liquid: simulated as drops, drawn as one merging body. */
export class Splashes {
  readonly drops = new Particles(420);
  private program: Program;
  private batch: QuadBatch;
  private target: Target | null = null;

  constructor(private gl: GL) {
    this.program = createProgram(gl, GOO_VS, GOO_FS);
    this.batch = new QuadBatch(gl, this.drops.capacity, 2);
  }

  /**
   * @param cooling how fast a drop's heat fades while airborne
   * @param onLand called with the column index and size of each drop that lands
   */
  step(dt: number, ax: number, cooling: number, liquid: LiquidSurface, onLand: (col: number, r: number) => void): void {
    const { drops } = this;
    const d = drops.data;
    const W = liquid.width;
    const g = liquid.gravity * 0.8;
    for (let i = drops.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      d[o + P.vx] += ax * 0.25 * dt;
      d[o + P.vy] -= g * dt;
      d[o + P.x] += d[o + P.vx] * dt;
      d[o + P.y] += d[o + P.vy] * dt;
      d[o + P.heat] = Math.max(0.3, d[o + P.heat] - dt * cooling);
      d[o + P.life] -= dt;
      const x = d[o + P.x];
      if (x < 0 || x > W) {
        d[o + P.x] = x < 0 ? 0 : W;
        d[o + P.vx] *= -0.3;
      }
      const r = d[o + P.size];
      const landed = d[o + P.vy] < 0 && d[o + P.y] < liquid.heightAt(x) - r * 0.6;
      if (landed) {
        onLand(liquid.index(x), r);
        liquid.impulse(x, 0.18, d[o + P.vy] * r * 0.35);
      }
      if (landed || d[o + P.life] <= 0) drops.remove(i);
    }
  }

  /** Draws the blobs and returns their texture (r: density, g: density × heat). */
  render(f: Frame): WebGLTexture {
    const { gl, program, batch, drops } = this;
    const w = Math.round(f.target.w * SCALE);
    const h = Math.round(f.target.h * SCALE);
    if (!this.target || this.target.w !== w || this.target.h !== h) {
      deleteTarget(gl, this.target);
      this.target = createTarget(gl, w, h);
    }
    bindTarget(gl, this.target);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(program.handle);
    gl.uniform2f(program.u.view, f.width, f.height);
    gl.uniform2f(program.u.offset, f.offsetX, f.offsetY);
    batch.data.set(drops.data.subarray(0, drops.count * P_STRIDE));
    batch.count = drops.count;
    batch.draw();
    return this.target.tex;
  }

  dispose(): void {
    deleteTarget(this.gl, this.target);
    this.batch.dispose();
    this.gl.deleteProgram(this.program.handle);
  }
}
