import { type Body, BodySim, createBody, scaleBody } from './bodies';
import {
  type GL, type Program, type Target, QUAD_CORNER, QuadBatch, bindTarget, bindTexture, createProgram, createTarget,
  deleteTarget,
} from './gl';
import type { Atlas, ShapeSource } from './shapes';
import type { LiquidSurface } from './surface';
import type { Frame } from './world';

/** Loose lumps that float around the letters. */
export const ROCKS: ShapeSource[] = [
  { polygon: [[-0.36, -0.05], [-0.22, 0.24], [0.06, 0.33], [0.31, 0.17], [0.36, -0.12], [0.12, -0.31], [-0.2, -0.27]] },
  { polygon: [[-0.33, 0.12], [-0.08, 0.34], [0.24, 0.26], [0.35, -0.02], [0.2, -0.3], [-0.14, -0.33], [-0.35, -0.15]] },
  { polygon: [[-0.38, -0.16], [-0.3, 0.13], [0.02, 0.24], [0.33, 0.2], [0.38, -0.08], [0.08, -0.25]] },
];

const ROCK_SIZE = [0.42, 0.3, 0.36, 0.24, 0.33];
const ROCK_AT = [0.07, 0.94, 0.15, 0.86, 0.5];

/** Shapes to pass to `buildAtlas` for a world that floats this word. */
export const wordShapes = (word: string): ShapeSource[] => [...[...word].map((letter) => ({ letter })), ...ROCKS];

/** Places one shape. Pair it with a world-specific fragment shader. */
export const BODY_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset; uniform float cells;
out vec2 q; out vec2 cellPos; out vec2 world;
flat out vec4 info; flat out vec2 rot;
${QUAD_CORNER}
void main() {
  vec2 c = quadCorner() * .5;
  q = c;
  cellPos = vec2((b.y + .5 + c.x) / cells, c.y + .5);
  rot = a.zw; info = b;
  vec2 r = vec2(c.x * a.z - c.y * a.w, c.x * a.w + c.y * a.z) * b.x;
  world = a.xy + r;
  gl_Position = vec4((world + offset) / view * 2. - 1., 0, 1);
}`;

const SHADE_FS = `#version 300 es
precision mediump float;
in vec2 cellPos; out vec4 o;
uniform sampler2D atlas;
void main() { o = vec4(smoothstep(.44, .56, texture(atlas, cellPos).r)); }`;

/** How much of the light coming from `way` is blocked by floating things on its way to a point. Needs `view` and `offset`. */
export const SHADE_AT = `
uniform sampler2D shade;
float shadeAt(vec2 p, vec2 way) {
  float s = 0.;
  for (int i = 0; i < 6; i++) s += texture(shade, (p + offset + way * (float(i) + .5) / 6.) / view).r * (1. - float(i) * .12);
  return min(s / 3.4, 1.);
}`;

/** A word and a few rocks, floating. Sized to fit whatever the screen allows. */
export class Floaters {
  readonly sim: BodySim;
  readonly bodies: Body[];
  private batch: QuadBatch;
  private outline: Program;
  private shade: Target | null = null;

  constructor(
    private gl: GL, private liquid: LiquidSurface, private atlas: Atlas, private letters: number,
    /** Below 1 floats. `rise` is how far up the letters start, as a share of their size. */
    private density: { letters: number; rocks: number; rise?: number },
  ) {
    this.sim = new BodySim(liquid);
    this.bodies = this.sim.bodies;
    this.batch = new QuadBatch(gl, 32, 2);
    this.outline = createProgram(gl, BODY_VS, SHADE_FS);
  }

  resize(width: number): void {
    const word = this.atlas.shapes.slice(0, this.letters);
    const span = word.reduce((sum, s) => sum + s.hw * 2, 0);
    const size = Math.min(3.7, (width * (width < 9 ? 0.8 : 0.72)) / span);
    if (this.bodies.length === 0) this.populate(width, size, span);
    else {
      this.bodies.forEach((b, i) =>
        scaleBody(b, i < this.letters ? size : size * ROCK_SIZE[i - this.letters]));
    }
    this.sim.resize(width);
  }

  private populate(width: number, size: number, span: number): void {
    const { shapes } = this.atlas;
    const { rest } = this.liquid;
    const gap = size * 0.07;
    let x = (width - span * size - gap * (this.letters - 1)) / 2;
    for (let i = 0; i < this.letters; i++) {
      const s = shapes[i];
      const b = createBody(s, x + (s.hw + s.cx) * size, rest + size * (this.density.rise ?? 0.16), size, this.density.letters, 170);
      b.angle = (Math.random() - 0.5) * 0.24;
      x += s.hw * 2 * size + gap;
      this.bodies.push(b);
    }
    ROCK_SIZE.forEach((k, i) => {
      const s = shapes[this.letters + (i % ROCKS.length)];
      const density = this.density.rocks + Math.random() * 0.17;
      this.bodies.push(createBody(s, width * ROCK_AT[i], rest + 0.3, size * k, density, 0));
    });
  }

  /** Outlines in a small texture, for casting shadows. Blurry on purpose. */
  shadow(f: Frame): WebGLTexture {
    const { gl, outline } = this;
    const w = Math.round(f.target.w / 6);
    const h = Math.round(f.target.h / 6);
    if (this.shade?.w !== w || this.shade.h !== h) {
      deleteTarget(gl, this.shade);
      this.shade = createTarget(gl, w, h, undefined, true);
    }
    bindTarget(gl, this.shade);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(outline.handle);
    gl.uniform2f(outline.u.view, f.width, f.height);
    gl.uniform2f(outline.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(outline.u.cells, this.atlas.count);
    bindTexture(gl, 2, this.atlas.tex, outline.u.atlas);
    this.draw();
    gl.disable(gl.BLEND);
    return this.shade.tex;
  }

  draw(): void {
    const out = this.batch.data;
    this.bodies.forEach((b, i) => {
      const o = i * 8;
      const co = Math.cos(b.angle);
      const si = Math.sin(b.angle);
      const cx = b.shape.cx * b.scale;
      const cy = b.shape.cy * b.scale;
      out[o] = b.x - cx * co + cy * si;
      out[o + 1] = b.y - cx * si - cy * co;
      out[o + 2] = co;
      out[o + 3] = si;
      out[o + 4] = b.scale;
      out[o + 5] = b.shape.slot;
      out[o + 6] = b.heat;
      out[o + 7] = b.seed;
    });
    this.batch.count = this.bodies.length;
    this.batch.draw();
  }

  dispose(): void {
    this.batch.dispose();
    deleteTarget(this.gl, this.shade);
    this.gl.deleteProgram(this.outline.handle);
  }
}
