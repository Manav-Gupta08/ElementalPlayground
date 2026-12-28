import type { Body } from './bodies';
import { type GL, type Program, QUAD_CORNER, QuadBatch, createProgram } from './gl';
import type { LiquidSurface } from './surface';
import type { Frame } from './world';

export const LEAF_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset; uniform float pixel;
out vec2 q; flat out vec4 k; flat out float wide;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  float size = max(b.x, pixel * 1.1);
  // Seen edge-on, a leaf is a sliver.
  wide = max(a.w, .16);
  vec2 c = q * size * vec2(1., wide);
  vec2 r = vec2(c.x * cos(a.z) - c.y * sin(a.z), c.x * sin(a.z) + c.y * cos(a.z));
  k = b;
  gl_Position = vec4((a.xy + r + offset) / view * 2. - 1., 0, 1);
}`;

/** Two kinds of leaf. x: distance inside the outline, y: distance from the nearest vein. */
export const LEAF_SHAPE = `
vec2 leafShape(vec2 q, float kind) {
  if (kind < .55) {
    // Beech: a pointed oval with a finely toothed edge and a stalk.
    float x = q.x * 1.08, side = abs(q.y);
    float half_ = .50 * pow(max(1. - x * x, 0.), .85) * (1. - x * .30) + .012 * sin(x * 46.);
    float d = half_ - side;
    if (x < -.72) d = max(d, .035 - side);
    float rib = abs(fract((x + side * .75) * 3.4) - .5) * .30;
    return vec2(d, min(side, rib + .03));
  }
  // Maple: five lobes, each with small points of its own.
  vec2 c = q + vec2(.30, 0.);
  float t = atan(c.y, c.x), r = length(c), s = abs(t);
  float lobe = pow(abs(cos(t * 2.5)), .7);
  float edge = (.42 + .62 * lobe * (1. - s * .17)) * smoothstep(3.0, 2.3, s) + .035 * sin(s * 24.) * lobe;
  float d = (edge - r) * .6;
  if (q.x < -.28) d = max(d, .032 - abs(q.y));
  return vec2(d, abs(sin(t * 2.5)) * r * .34);
}`;

/** Colours of turning leaves, from olive through gold and rust to dark red. */
export const AUTUMN = `
vec3 autumn(float t) {
  vec3 c = mix(vec3(.30, .31, .075), vec3(.72, .46, .085), smoothstep(.0, .22, t));
  c = mix(c, vec3(.68, .26, .045), smoothstep(.22, .52, t));
  c = mix(c, vec3(.42, .075, .032), smoothstep(.50, .80, t));
  return mix(c, vec3(.22, .095, .045), smoothstep(.82, 1., t));
}`;

/** Leaf kinds are 0..1. This one draws the twig they hang from. */
export const LEAF_STEM = 2;

export const LEAF_FS = `#version 300 es
precision highp float;
in vec2 q; flat in vec4 k; flat in float wide; out vec4 o;
uniform float light;
${LEAF_SHAPE}
${AUTUMN}
void main() {
  if (k.w > 1.5) {
    // A twig: thinner towards its tip.
    float half_ = .10 + .14 * k.y, soft = fwidth(q.y), d = abs(q.y);
    float cover = smoothstep(half_ + soft, half_ - soft, d);
    if (cover < .02) discard;
    o = vec4(vec3(.110, .070, .045) * (1.3 - d / half_ * .7) * light * k.z * cover, cover);
    return;
  }
  vec2 l = leafShape(q, k.w);
  float px = fwidth(l.x) + .01;
  float a = smoothstep(-px, px, l.x);
  if (a < .02) discard;
  // Browner towards the rim, paler along the veins.
  vec3 c = mix(autumn(min(k.y + .10, 1.)), autumn(k.y), smoothstep(0., .22, l.x));
  c *= .86 + .16 * smoothstep(0., .13, l.y);
  c += autumn(k.y * .8) * smoothstep(.035, .0, l.y) * .10;
  // Each half is cupped, so one side of the rib is always brighter than the other.
  c *= (.88 + .26 * q.y * wide + .20 * smoothstep(-.05, .05, q.y) + .14 * q.x) * light * k.z;
  o = vec4(c * a, a);
}`;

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

  private program: Program;
  private batch: QuadBatch;

  constructor(private gl: GL, readonly capacity: number) {
    this.data = new Float32Array(capacity * L_STRIDE);
    this.program = createProgram(gl, LEAF_VS, LEAF_FS);
    this.batch = new QuadBatch(gl, capacity, 2);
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
   * @param burns says whether a leaf at this point has caught fire, which uses it up
   */
  step(
    dt: number, ax: number, ground: LiquidSurface, bodies: Body[],
    wind: (x: number, y: number, seed: number, out: Float32Array) => void, settle: (x: number) => void,
    burns?: (x: number, y: number) => boolean,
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
      if (burns?.(x, d[o + L.y])) {
        this.remove(i);
        continue;
      }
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

  /** @param light brightness of the surroundings */
  draw(f: Frame, light: number): void {
    const { gl, program, batch } = this;
    const from = this.data;
    const to = batch.data;
    for (let i = 0, p = 0; i < this.count; i++) {
      const o = i * L_STRIDE;
      const s = from[o + L.seed];
      const rest = from[o + L.rest];
      to[p++] = from[o + L.x];
      to[p++] = from[o + L.y];
      to[p++] = from[o + L.angle];
      // It rolls about its long axis as it falls, and lies half flat once down.
      to[p++] = rest > 0 ? 0.35 + s * 0.35 : Math.abs(Math.cos(from[o + L.angle] * 1.3 + f.time * (1 + s * 2) + s * 20));
      to[p++] = from[o + L.size];
      to[p++] = from[o + L.tint];
      to[p++] = rest > 0 ? 0.62 : 1.15;
      to[p++] = s;
    }
    gl.useProgram(program.handle);
    gl.uniform2f(program.u.view, f.width, f.height);
    gl.uniform2f(program.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(program.u.pixel, f.height / f.target.h);
    gl.uniform1f(program.u.light, light);
    batch.count = this.count;
    batch.draw();
  }

  dispose(): void {
    this.batch.dispose();
    this.gl.deleteProgram(this.program.handle);
  }
}

const WIND = new Float32Array(2);

/** Nearest way round. A leaf looks the same turned half over, so half a turn is enough. */
const wrap = (a: number): number => a - Math.PI * Math.round(a / Math.PI);
