import { Backdrop } from '../../engine/backdrop';
import { BODY_VS, Floaters, wordShapes } from '../../engine/floaters';
import {
  type GL, type Program, type Target, FULLSCREEN_VS, QuadBatch, bindTarget, bindTexture, createProgram,
  deleteTarget,
} from '../../engine/gl';
import { Mix } from '../../engine/mix';
import { bakeNoise } from '../../engine/noise';
import { P, P_STRIDE, Particles } from '../../engine/particles';
import { type Atlas, buildAtlas } from '../../engine/shapes';
import { Splashes } from '../../engine/splashes';
import { LiquidSurface } from '../../engine/surface';
import {
  type Frame, type Matter, type Motion, type Status, type World, type WorldDef, VIEW_HEIGHT,
} from '../../engine/world';
import { BACK_FS, BODY_FS, EMBER_FS, EMBER_VS, SCENE_FS } from './shaders';

const FONT = '"Dela Gothic One"';
const WORD = 'LAVA';
const REST = 4.5;
const GRAVITY = 24;
interface Bubble { x: number; age: number; span: number; size: number }

const rand = (a: number, b: number) => a + Math.random() * (b - a);

class LavaWorld implements World {
  readonly post = { bloom: 0.17, haze: 1, exposure: 1.08, saturation: 1.05, contrast: 1.25 };
  readonly surface: { tex: WebGLTexture; rest: number };
  private liquid: LiquidSurface;
  private floaters: Floaters;
  private splashes: Splashes;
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

  private back: Backdrop;
  private scene: Program;
  private body: Program;
  private ember: Program;
  private noise: Target;
  private mix: Mix;
  private vao: WebGLVertexArrayObject;
  private emberBatch: QuadBatch;

  constructor(private gl: GL, private atlas: Atlas) {
    this.liquid = new LiquidSurface(gl, REST, GRAVITY);
    this.surface = { tex: this.liquid.tex, rest: REST };
    this.floaters = new Floaters(gl, this.liquid, atlas, WORD.length, { letters: 0.4, rocks: 0.55 });
    this.splashes = new Splashes(gl, this.liquid);
    this.back = new Backdrop(gl, BACK_FS);
    this.scene = createProgram(gl, FULLSCREEN_VS, SCENE_FS);
    this.body = createProgram(gl, BODY_VS, BODY_FS);
    this.ember = createProgram(gl, EMBER_VS, EMBER_FS);
    this.vao = gl.createVertexArray()!;
    this.emberBatch = new QuadBatch(gl, this.embers.capacity, 2);
    this.noise = bakeNoise(gl);
    this.mix = new Mix(gl, {
      surface: this.liquid, bodies: this.floaters.bodies, noise: this.noise, type: 'melt',
      light: [0.95, 0.55, 0.38], touch: this.swallow,
    });
  }

  resize(width: number): void {
    if (Math.abs(width - this.width) < 0.01) return;
    this.width = width;
    this.liquid.resize(width, this.heat, this.crust);
    this.grip = new Float32Array(this.liquid.n);
    this.mix.resize();
    this.floaters.resize(width);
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
      pressure[i] += (Math.sin(x * 0.8 + this.time * 0.9) + Math.sin(x * 1.7 - this.time * 1.3) * 0.6) * 1.3 * calm +
        motion.ax * 0.34 * calm * (Math.sin(x * 0.7 + 1) + Math.sin(x * 1.35) * 0.5);
      grip[i] = liquid.b[i] * 7;
    }
    this.boil(dt);
    this.floaters.sim.step(dt, motion.ax * 0.55, motion.ay * 0.7, 3.2, grip);
    liquid.step(dt, motion.ax * 0.7, motion.ay * 0.6, 0.6 + this.crust * 1.5, 0.45 + this.crust * 0.2);
    this.warm(dt, motion.energy);
    this.mix.step(dt, motion.ax, motion.energy);
    this.splash(dt, motion.energy);
    this.splashes.step(dt, motion.ax, 0.22, this.floaters.bodies, (col, r) => {
      liquid.a[col] = Math.min(1.1, liquid.a[col] + r * 0.6);
      liquid.b[col] *= 1 - Math.min(0.8, r * 5);
    });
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
    const { bodies } = this.floaters;
    for (const body of bodies) {
      const goal = body.wet > 0.05 ? 0.25 + a[this.liquid.index(body.x)] * 0.75 : 0;
      body.heat += (goal - body.heat) * dt * (goal > body.heat ? 0.55 : 0.18);
    }
  }

  /** What the lava does to things from other worlds. */
  private swallow = (kind: Matter, col: number, r: number): boolean => {
    const { liquid, mix } = this;
    const { a, b, n, dx } = liquid;
    const reach = kind === 'water' ? 5 : 8;
    for (let i = Math.max(0, col - reach), e = Math.min(n - 1, col + reach); i <= e; i++) {
      const k = 1 - Math.abs(i - col) / (reach + 1);
      if (kind === 'water') {
        // Water flashes to steam and leaves a black skin behind.
        a[i] = Math.max(0.12, a[i] - k * r * 0.55);
        b[i] = Math.min(1, b[i] + k * r * 1.5);
      } else if (kind === 'sand') mix.glass[i] = Math.min(1, mix.glass[i] + k * 0.013);
      else a[i] = Math.min(1.1, a[i] + k * 0.05);
    }
    if (kind === 'water') {
      mix.steaming = Math.min(1, mix.steaming + r * 0.5);
      this.charge = Math.max(0, this.charge - r * 0.02);
      if (Math.random() < 0.25) this.spark(col * dx, liquid.h[col], rand(-2, 2), rand(2, 6));
    } else if (Math.random() < 0.06) this.spark(col * dx, liquid.h[col], rand(-1, 1), rand(1, 3));
    return true;
  };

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
      this.splashes.add(x + s * size * 0.6, y, s * power * 0.5, power * rand(0.6, 1.35), rand(0.04, 0.12), rand(0.8, 1));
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
        this.splashes.add(x + rand(-0.22, 0.22), y, rand(-2.6, 2.6), up, rand(0.07, 0.21), 1.1);
      }
      if (Math.random() < dt * 60 * force) {
        this.spark(x + rand(-0.4, 0.4), this.liquid.heightAt(x), rand(-3, 3), rand(5, 13));
      }
    }
    for (const b of this.floaters.bodies) {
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
      this.splashes.add(
        (i + Math.random()) * dx, h[i], vx[i] * 0.8 + rand(-1.4, 1.4), Math.min(12, up * rand(0.6, 1.1)),
        rand(0.04, 0.15), Math.min(1, 0.45 + a[i] * 0.6),
      );
      if (Math.random() < 0.6) this.spark(i * dx, h[i], vx[i] + rand(-2, 2), up * rand(0.8, 1.4));
    }
    for (const b of this.floaters.bodies) {
      if (b.impact < 4.5 || Math.random() > dt * 45 * (0.4 + energy)) continue;
      const y = this.liquid.heightAt(b.impactX);
      const s = Math.random() < 0.5 ? -1 : 1;
      this.splashes.add(b.impactX + s * 0.2, y, s * rand(1, 4), b.impact * rand(0.4, 0.8), rand(0.05, 0.15), 0.9);
      this.crack(b.impactX, b.scale * 0.35, 0.3);
    }
  }

  private get glazed(): number {
    const { glass } = this.mix;
    return glass.reduce((sum, g) => sum + g, 0) / glass.length;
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
      if (d[o + P.life] <= 0 || d[o + P.y] > VIEW_HEIGHT + 0.5) embers.remove(i);
    }
  }

  render(f: Frame): void {
    const { gl, liquid, scene, body, ember } = this;
    liquid.upload();

    const time = this.time % 3600;
    const glow = 0.35 + this.heat * 0.95 - this.crust * 0.3;

    const goo = this.splashes.render(f);

    const back = this.back.render(f, (p) => {
      this.view(p, f);
      bindTexture(gl, 1, this.noise.tex, p.u.noise);
      gl.uniform1f(p.u.rest, REST);
      gl.uniform1f(p.u.time, time);
      gl.uniform1f(p.u.glow, glow);
      gl.uniform1f(p.u.flash, this.flash);
    });

    // The pool
    bindTarget(gl, f.target);
    gl.disable(gl.BLEND);
    gl.useProgram(scene.handle);
    this.view(scene, f);
    bindTexture(gl, 0, liquid.tex, scene.u.surf);
    bindTexture(gl, 1, this.noise.tex, scene.u.noise);
    bindTexture(gl, 2, goo, scene.u.goo);
    bindTexture(gl, 3, back, scene.u.back);
    gl.uniform1f(scene.u.rest, REST);
    gl.uniform1f(scene.u.time, time);
    gl.uniform1f(scene.u.glow, glow);
    gl.uniform1f(scene.u.flash, this.flash);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Letters and rocks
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
    this.floaters.draw();

    this.mix.drawGround(f);
    this.mix.drawAir(f);

    // Embers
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
    return this.floaters.sim.grab(x, y, 0.4);
  }

  drag(x: number, y: number): void {
    this.floaters.sim.move(x, y);
  }

  release(): void {
    this.floaters.sim.release();
  }

  tap(x: number): void {
    x = Math.max(0.2, Math.min(this.width - 0.2, x));
    this.burst(x, 0.5, 16, 7.5);
    this.liquid.impulse(x, 0.5, 1.6);
    this.charge = Math.min(0.99, this.charge + 0.04);
  }

  pour(kind: Matter, x: number, y: number, dt: number): void {
    this.mix.pour(kind, x, y, dt);
  }

  status(): Status {
    const label =
      this.erupting > 0 ? 'Erupting' :
      this.charge > 0.6 ? 'About to blow' :
      this.mix.steaming > 0.25 ? 'Quenching' :
      this.glazed > 0.45 ? 'Glazed over' :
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
    this.floaters.dispose();
    this.splashes.dispose();
    this.mix.dispose();
    this.back.dispose();
    this.emberBatch.dispose();
    deleteTarget(gl, this.noise);
    gl.deleteTexture(this.atlas.tex);
    gl.deleteVertexArray(this.vao);
    [this.scene, this.body, this.ember].forEach((p) => gl.deleteProgram(p.handle));
  }
}

export const lava: WorldDef = {
  id: 'lava',
  name: 'Lava',
  accent: '#ff7a33',
  tapHint: 'Tap to pop a bubble',
  pours: ['water', 'sand', 'leaves'],
  description: 'A pool of glowing lava in a basalt cave, with stone letters floating in it',
  async create(gl) {
    await document.fonts.load(`100px ${FONT}`, WORD);
    return new LavaWorld(gl, buildAtlas(gl, wordShapes(WORD), FONT));
  },
};
