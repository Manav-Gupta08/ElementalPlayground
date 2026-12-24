import { type Body, BodySim, createBody, scaleBody } from '../../engine/bodies';
import {
  type GL, type Program, type Target, FULLSCREEN_VS, QuadBatch, bindTarget, bindTexture, createProgram,
  createTarget, deleteTarget,
} from '../../engine/gl';
import { P, P_STRIDE, Particles } from '../../engine/particles';
import { type Atlas, type ShapeSource, buildAtlas } from '../../engine/shapes';
import { LiquidSurface } from '../../engine/surface';
import type { Frame, Motion, Status, World, WorldDef } from '../../engine/world';
import {
  BODY_FS, BODY_VS, EMBER_FS, EMBER_VS, GOO_FS, GOO_VS, NOISE_FS, SCENE_FS,
} from './shaders';

const FONT = '"Dela Gothic One"';
const WORD = 'LAVA';
const REST = 4.1;
const GRAVITY = 24;
/** Splash texture is this much smaller than the screen. */
const GOO_SCALE = 1 / 3;

const ROCKS: ShapeSource[] = [
  { polygon: [[-0.36, -0.05], [-0.22, 0.24], [0.06, 0.33], [0.31, 0.17], [0.36, -0.12], [0.12, -0.31], [-0.2, -0.27]] },
  { polygon: [[-0.33, 0.12], [-0.08, 0.34], [0.24, 0.26], [0.35, -0.02], [0.2, -0.3], [-0.14, -0.33], [-0.35, -0.15]] },
  { polygon: [[-0.38, -0.16], [-0.3, 0.13], [0.02, 0.24], [0.33, 0.2], [0.38, -0.08], [0.08, -0.25]] },
];

interface Bubble { x: number; age: number; span: number; size: number }

const rand = (a: number, b: number) => a + Math.random() * (b - a);

class LavaWorld implements World {
  readonly post = { bloom: 0.16, haze: 1, exposure: 1.05 };
  readonly surface: { tex: WebGLTexture; rest: number };
  private liquid: LiquidSurface;
  private sim: BodySim;
  private drops = new Particles(420);
  private embers = new Particles(520);
  private bubbles: Bubble[] = [];
  private grip = new Float32Array(0);
  private width = 0;
  private time = 0;
  private heat = 0.5;
  private crust = 0.5;
  /** Builds up as you shake. At 1 the lava erupts. */
  private charge = 0;
  private erupting = 0;
  private vents: number[] = [];
  private flash = 0;
  private nextBubble = 0.6;

  private scene: Program;
  private body: Program;
  private goo: Program;
  private ember: Program;
  private noise: Target;
  private gooTarget: Target | null = null;
  private vao: WebGLVertexArrayObject;
  private bodyBatch: QuadBatch;
  private dropBatch: QuadBatch;
  private emberBatch: QuadBatch;

  constructor(private gl: GL, private atlas: Atlas) {
    this.liquid = new LiquidSurface(gl, REST, GRAVITY);
    this.surface = { tex: this.liquid.tex, rest: REST };
    this.sim = new BodySim(this.liquid);
    this.scene = createProgram(gl, FULLSCREEN_VS, SCENE_FS);
    this.body = createProgram(gl, BODY_VS, BODY_FS);
    this.goo = createProgram(gl, GOO_VS, GOO_FS);
    this.ember = createProgram(gl, EMBER_VS, EMBER_FS);
    this.vao = gl.createVertexArray()!;
    this.bodyBatch = new QuadBatch(gl, 32, 2);
    this.dropBatch = new QuadBatch(gl, this.drops.capacity, 2);
    this.emberBatch = new QuadBatch(gl, this.embers.capacity, 2);
    this.noise = this.bakeNoise();
  }

  private bakeNoise(): Target {
    const gl = this.gl;
    const target = createTarget(gl, 512, 512, gl.REPEAT);
    const bake = createProgram(gl, FULLSCREEN_VS, NOISE_FS);
    gl.disable(gl.BLEND);
    bindTarget(gl, target);
    gl.useProgram(bake.handle);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.deleteProgram(bake.handle);
    return target;
  }

  resize(width: number): void {
    if (Math.abs(width - this.width) < 0.01) return;
    const first = this.width === 0;
    this.width = width;
    this.liquid.resize(width, this.heat, this.crust);
    this.grip = new Float32Array(this.liquid.n);
    const size = Math.min(3.7, width * 0.255);
    if (first) this.populate(size);
    else this.sim.bodies.forEach((b, i) => scaleBody(b, i < WORD.length ? size : this.rockSize(i, size)));
    this.sim.resize(width);
  }

  private rockSize(i: number, letter: number): number {
    return letter * [0.42, 0.3, 0.36, 0.24, 0.33][(i - WORD.length) % 5];
  }

  private populate(size: number): void {
    const { shapes } = this.atlas;
    const widths = [...WORD].map((_, i) => shapes[i].hw * 2 * size);
    const gap = size * 0.07;
    let x = (this.width - widths.reduce((a, b) => a + b, gap * (WORD.length - 1))) / 2;
    [...WORD].forEach((_, i) => {
      const b = createBody(shapes[i], x + widths[i] / 2 + shapes[i].cx * size, REST + size * 0.16, size, 0.4, 170);
      b.angle = rand(-0.12, 0.12);
      x += widths[i] + gap;
      this.sim.bodies.push(b);
    });
    for (let i = 0; i < 5; i++) {
      const at = WORD.length + i;
      const px = this.width * [0.07, 0.94, 0.15, 0.86, 0.5][i];
      this.sim.bodies.push(
        createBody(shapes[WORD.length + (i % ROCKS.length)], px, REST + 0.3, this.rockSize(at, size), rand(0.55, 0.72), 0),
      );
    }
  }

  step(dt: number, motion: Motion): void {
    const { liquid, grip } = this;
    this.time += dt;
    this.flash *= Math.exp(-dt * 3.5);

    this.charge = Math.max(0, this.charge + (motion.energy > 0.12 ? motion.energy * 0.42 : -0.07) * dt);
    if (this.charge >= 1 && this.erupting <= 0) this.erupt();
    if (this.erupting > 0) this.vent(dt);

    // A slow swell from below, so the pool is never perfectly still.
    const { pressure, dx, n } = liquid;
    const calm = 1 - this.crust * 0.6;
    for (let i = 0; i < n; i++) {
      const x = i * dx;
      pressure[i] += (Math.sin(x * 0.8 + this.time * 0.9) + Math.sin(x * 1.7 - this.time * 1.3) * 0.6) * 1.3 * calm;
      grip[i] = liquid.b[i] * 7;
    }
    this.boil(dt);
    this.sim.step(dt, motion.ax * 0.55, motion.ay * 0.7, 3.2, grip);
    liquid.step(dt, motion.ax * 0.5, motion.ay * 0.6, 0.6 + this.crust * 1.5, 0.45 + this.crust * 0.2);
    this.warm(dt, motion.energy);
    this.splash(dt, motion.energy);
    this.moveDrops(dt, motion.ax);
    this.moveEmbers(dt, motion.energy);
  }

  /** Heat and crust per column. Movement heats and breaks; stillness cools. */
  private warm(dt: number, energy: number): void {
    const { n, a, b, vx, vy } = this.liquid;
    let heat = 0;
    let crust = 0;
    let pa = a[0];
    let pb = b[0];
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : i;
      const churn = Math.max(0, Math.abs(vx[i]) + Math.abs(vy[i]) - 0.75);
      const curA = a[i];
      const curB = b[i];
      let t = curA + (pa + a[j] - 2 * curA) * 2.5 * dt;
      t += (Math.min(0.8, churn * 0.09 + energy * 0.24) * (1.02 - t) - (t - 0.3) * 0.11) * dt;
      let c = curB + (pb + b[j] - 2 * curB) * 0.5 * dt;
      c += ((1 - c) * 0.11 * (1.15 - t) - c * Math.min(4, churn * 0.7)) * dt;
      a[i] = Math.min(1.1, Math.max(0, t));
      b[i] = Math.min(1, Math.max(0, c));
      pa = curA;
      pb = curB;
      heat += a[i];
      crust += b[i];
    }
    this.heat = heat / n;
    this.crust = crust / n;
    const { bodies } = this.sim;
    for (const body of bodies) {
      const goal = body.wet > 0.05 ? 0.25 + a[this.liquid.index(body.x)] * 0.75 : 0;
      body.heat += (goal - body.heat) * dt * (goal > body.heat ? 0.55 : 0.18);
    }
  }

  private boil(dt: number): void {
    const { liquid, bubbles } = this;
    if ((this.nextBubble -= dt) <= 0) {
      this.nextBubble = rand(0.6, 2.2) / (0.6 + this.heat) / Math.min(1.6, Math.max(0.4, this.width / 14));
      bubbles.push({ x: rand(0.04, 0.96) * this.width, age: 0, span: rand(0.5, 0.9), size: rand(0.18, 0.42) * Math.min(1, 0.4 + this.width / 28) });
    }
    for (let k = bubbles.length - 1; k >= 0; k--) {
      const q = bubbles[k];
      q.age += dt;
      const t = q.age / q.span;
      if (t < 1) {
        // Swells up under the skin...
        const lo = liquid.index(q.x - q.size * 2);
        const hi = liquid.index(q.x + q.size * 2);
        for (let i = lo; i <= hi; i++) {
          const d = (i * liquid.dx - q.x) / q.size;
          liquid.pressure[i] -= 14 * q.size * t * Math.exp(-d * d);
        }
        continue;
      }
      // ...then bursts.
      this.burst(q.x, q.size, 3 + ((q.size * 14) | 0), 4.2);
      bubbles.splice(k, 1);
    }
  }

  private burst(x: number, size: number, count: number, power: number): void {
    const { liquid } = this;
    const y = liquid.heightAt(x);
    for (let i = 0; i < count; i++) {
      const s = rand(-1, 1);
      this.drops.add(x + s * size * 0.6, y, s * power * 0.5, power * rand(0.6, 1.35), rand(0.04, 0.12), rand(0.8, 1), 6);
    }
    for (let i = 0; i < count; i++) this.spark(x + rand(-size, size), y, rand(-1.5, 1.5), rand(1, power));
    liquid.impulse(x, size, -power * 0.12);
    this.crack(x, size * 1.8, 0.9);
  }

  private crack(x: number, radius: number, amount: number): void {
    const { a, b, dx } = this.liquid;
    const lo = this.liquid.index(x - radius);
    const hi = this.liquid.index(x + radius);
    for (let i = lo; i <= hi; i++) {
      const k = Math.max(0, 1 - Math.abs(i * dx - x) / radius) * amount;
      b[i] *= 1 - k;
      a[i] = Math.min(1.1, a[i] + k * 0.28);
    }
  }

  private erupt(): void {
    this.charge = 0;
    this.erupting = 3.4;
    this.flash = 1;
    const count = this.width > 9 ? 3 : 2;
    this.vents = Array.from({ length: count }, (_, i) => ((i + rand(0.25, 0.75)) / count) * this.width);
    for (const x of this.vents) {
      this.crack(x, 2.4, 1);
      this.liquid.impulse(x, 0.9, 3.5);
    }
  }

  private vent(dt: number): void {
    this.erupting -= dt;
    this.charge = 0;
    const force = Math.min(1, this.erupting) * (0.75 + 0.25 * Math.sin(this.time * 11));
    this.flash = Math.max(this.flash, force * 0.55);
    for (const x of this.vents) {
      this.liquid.impulse(x, 0.6, force * 9 * dt);
      this.crack(x, 1.8, dt * 3);
      if (Math.random() < dt * 62 * force) {
        const y = this.liquid.heightAt(x);
        const up = rand(7, 15.5) * (0.5 + force * 0.5);
        this.drops.add(x + rand(-0.22, 0.22), y, rand(-2.6, 2.6), up, rand(0.07, 0.21), 1.1, 6);
      }
      if (Math.random() < dt * 60 * force) {
        this.spark(x + rand(-0.4, 0.4), this.liquid.heightAt(x), rand(-3, 3), rand(5, 13));
      }
    }
    for (const b of this.sim.bodies) {
      for (const x of this.vents) {
        const d = Math.abs(b.x - x);
        if (d < 1.4 && b.wet > 0.1) b.vy += (1.4 - d) * 26 * force * dt;
      }
    }
  }

  private spark(x: number, y: number, vx: number, vy: number): void {
    this.embers.add(x, y, vx, vy, rand(0.012, 0.034), 1, rand(0.7, 2.6));
  }

  /** Throws liquid off fast-rising crests, and from things falling in. */
  private splash(dt: number, energy: number): void {
    const { n, dx, h, vx, vy, a } = this.liquid;
    for (let i = 0; i < n; i++) {
      const up = vy[i];
      if (up < 3.2) continue;
      const wall = i < 3 || i > n - 4 ? 2 : 1;
      if (Math.random() > Math.min(9, up - 3.2) * dt * dx * 7 * wall) continue;
      this.drops.add(
        (i + Math.random()) * dx, h[i], vx[i] * 0.8 + rand(-1.4, 1.4), Math.min(12, up * rand(0.6, 1.1)),
        rand(0.04, 0.15), Math.min(1, 0.45 + a[i] * 0.6), 6,
      );
      if (Math.random() < 0.6) this.spark(i * dx, h[i], vx[i] + rand(-2, 2), up * rand(0.8, 1.4));
    }
    for (const b of this.sim.bodies) {
      if (b.impact < 4.5 || Math.random() > dt * 45 * (0.4 + energy)) continue;
      const y = this.liquid.heightAt(b.impactX);
      const s = Math.random() < 0.5 ? -1 : 1;
      this.drops.add(b.impactX + s * 0.2, y, s * rand(1, 4), b.impact * rand(0.4, 0.8), rand(0.05, 0.15), 0.9, 6);
      this.crack(b.impactX, b.scale * 0.35, 0.3);
    }
  }

  private moveDrops(dt: number, ax: number): void {
    const { drops, liquid } = this;
    const d = drops.data;
    const W = this.width;
    for (let i = drops.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      d[o + P.vx] += ax * 0.25 * dt;
      d[o + P.vy] -= GRAVITY * 0.8 * dt;
      d[o + P.x] += d[o + P.vx] * dt;
      d[o + P.y] += d[o + P.vy] * dt;
      d[o + P.heat] = Math.max(0.3, d[o + P.heat] - dt * 0.22);
      d[o + P.life] -= dt;
      const x = d[o + P.x];
      if (x < 0 || x > W) {
        d[o + P.x] = x < 0 ? 0 : W;
        d[o + P.vx] *= -0.3;
      }
      const landed = d[o + P.vy] < 0 && d[o + P.y] < liquid.heightAt(x) - d[o + P.size] * 0.6;
      if (landed) {
        const r = d[o + P.size];
        const col = liquid.index(x);
        liquid.a[col] = Math.min(1.1, liquid.a[col] + r * 0.6);
        liquid.b[col] *= 1 - Math.min(0.8, r * 5);
        liquid.impulse(x, 0.18, d[o + P.vy] * r * 0.35);
      }
      if (landed || d[o + P.life] <= 0) drops.remove(i);
    }
  }

  private moveEmbers(dt: number, energy: number): void {
    const { embers, liquid } = this;
    if (Math.random() < dt * this.width * (0.25 + this.heat * 1.5 + energy * 5) * (1.1 - this.crust * 0.8)) {
      const x = Math.random() * this.width;
      this.spark(x, liquid.heightAt(x), rand(-0.4, 0.4), rand(0.8, 2.8));
    }
    const d = embers.data;
    const drag = Math.exp(-1.1 * dt);
    for (let i = embers.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      const x = d[o + P.x];
      const y = d[o + P.y];
      // Rising hot air with a lazy swirl.
      const w = d[o + P.seed] * 6.283;
      d[o + P.vx] = d[o + P.vx] * drag + Math.sin(y * 1.4 + this.time * 1.7 + w) * 2.4 * dt;
      d[o + P.vy] = d[o + P.vy] * drag + (1.5 + Math.cos(x * 1.1 + this.time + w)) * dt;
      d[o + P.x] = x + d[o + P.vx] * dt;
      d[o + P.y] = y + d[o + P.vy] * dt;
      d[o + P.life] -= dt;
      if (d[o + P.life] <= 0 || d[o + P.y] > 11) embers.remove(i);
    }
  }

  render(f: Frame): void {
    const { gl, liquid, scene, body, goo, ember } = this;
    const { bodies } = this.sim;
    liquid.upload();

    const gw = Math.round(f.target.w * GOO_SCALE);
    const gh = Math.round(f.target.h * GOO_SCALE);
    if (!this.gooTarget || this.gooTarget.w !== gw || this.gooTarget.h !== gh) {
      deleteTarget(gl, this.gooTarget);
      this.gooTarget = createTarget(gl, gw, gh);
    }
    const time = this.time % 3600;
    const glow = 0.35 + this.heat * 0.95 - this.crust * 0.3;

    // 1. Splashes
    bindTarget(gl, this.gooTarget);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(goo.handle);
    this.view(goo, f);
    this.dropBatch.data.set(this.drops.data.subarray(0, this.drops.count * P_STRIDE));
    this.dropBatch.count = this.drops.count;
    this.dropBatch.draw();

    // 2. Cave and lava
    bindTarget(gl, f.target);
    gl.disable(gl.BLEND);
    gl.useProgram(scene.handle);
    this.view(scene, f);
    bindTexture(gl, 0, liquid.tex, scene.u.surf);
    bindTexture(gl, 1, this.noise.tex, scene.u.noise);
    bindTexture(gl, 2, this.gooTarget.tex, scene.u.goo);
    gl.uniform1f(scene.u.rest, REST);
    gl.uniform1f(scene.u.time, time);
    gl.uniform1f(scene.u.glow, glow);
    gl.uniform1f(scene.u.flash, this.flash);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3. Letters and rocks
    const out = this.bodyBatch.data;
    bodies.forEach((b: Body, i) => {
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
    this.bodyBatch.count = bodies.length;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(body.handle);
    this.view(body, f);
    bindTexture(gl, 0, liquid.tex, body.u.surf);
    bindTexture(gl, 1, this.noise.tex, body.u.noise);
    bindTexture(gl, 2, this.atlas.tex, body.u.atlas);
    gl.uniform1f(body.u.rest, REST);
    gl.uniform1f(body.u.glow, glow);
    gl.uniform1f(body.u.flash, this.flash);
    gl.uniform1f(body.u.cells, this.atlas.count);
    this.bodyBatch.draw();

    // 4. Embers
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(ember.handle);
    this.view(ember, f);
    gl.uniform1f(ember.u.pixel, f.height / f.target.h);
    this.emberBatch.data.set(this.embers.data.subarray(0, this.embers.count * P_STRIDE));
    this.emberBatch.count = this.embers.count;
    this.emberBatch.draw();
  }

  private view(p: Program, f: Frame): void {
    this.gl.uniform2f(p.u.view, f.width, f.height);
    this.gl.uniform2f(p.u.offset, f.offsetX, f.offsetY);
  }

  grab(x: number, y: number): boolean {
    return this.sim.grab(x, y, 0.4);
  }

  drag(x: number, y: number): void {
    this.sim.move(x, y);
  }

  release(): void {
    this.sim.release();
  }

  tap(x: number): void {
    x = Math.max(0.2, Math.min(this.width - 0.2, x));
    this.burst(x, 0.5, 16, 7.5);
    this.liquid.impulse(x, 0.5, 1.6);
    this.charge = Math.min(0.99, this.charge + 0.04);
  }

  status(): Status {
    const label =
      this.erupting > 0 ? 'Erupting' :
      this.charge > 0.6 ? 'About to blow' :
      this.crust > 0.62 ? 'Crusting over' :
      this.heat > 0.72 ? 'Churning' : 'Flowing';
    return {
      value: `${Math.round(720 + this.heat * 460).toLocaleString('en')} °C`,
      label,
      level: this.erupting > 0 ? 1 : Math.min(1, this.charge),
    };
  }

  dispose(): void {
    const { gl } = this;
    this.liquid.dispose();
    deleteTarget(gl, this.gooTarget);
    deleteTarget(gl, this.noise);
    gl.deleteTexture(this.atlas.tex);
    gl.deleteVertexArray(this.vao);
    [this.bodyBatch, this.dropBatch, this.emberBatch].forEach((b) => b.dispose());
    [this.scene, this.body, this.goo, this.ember].forEach((p) => gl.deleteProgram(p.handle));
  }
}

export const lava: WorldDef = {
  id: 'lava',
  name: 'Lava',
  accent: '#ff7a33',
  tapHint: 'Tap to pop a bubble',
  async create(gl) {
    await document.fonts.load(`100px ${FONT}`, WORD);
    const sources: ShapeSource[] = [...[...WORD].map((letter) => ({ letter })), ...ROCKS];
    return new LavaWorld(gl, buildAtlas(gl, sources, FONT));
  },
};
