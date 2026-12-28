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
import { LiquidSurface } from '../../engine/surface';
import {
  type Frame, type Matter, type Motion, type Status, type World, type WorldDef, VIEW_HEIGHT,
} from '../../engine/world';
import { BACK_FS, BIT, BIT_FS, BIT_VS, BODY_FS, SCENE_FS, VEIL_FS } from './shaders';

const FONT = '"Dela Gothic One"';
const WORD = 'SAND';
const REST = 4.5;
const GRAVITY = 24;
/** Steepest slope still sand holds. About 32 degrees, as in real dunes. */
const REPOSE = 0.62;
const DUNE = 6.6;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** In this world the bed's free channels hold looseness (a) and fresh sand (b). */
class SandWorld implements World {
  readonly post = { bloom: 0.07, haze: 0.8, mirage: 0.3, exposure: 0.90, rays: { x: 0.27, y: (REST + 3.7) / VIEW_HEIGHT, strength: 0.2 }, saturation: 1.08, contrast: 1.3 };
  readonly surface: { tex: WebGLTexture; rest: number };
  private bed: LiquidSurface;
  private floaters: Floaters;
  private grains = new Particles(1300);
  private dust = new Particles(150);
  private friction = new Float32Array(0);
  private grip = new Float32Array(0);
  private hold = new Float32Array(0);
  private goal = new Float32Array(0);
  private width = 0;
  private time = 0;
  private quiet = 0;
  private loose = 0;
  private buried = 0;
  /** Builds up as you shake. At 1 a sandstorm hits. */
  private charge = 0;
  private blowing = 0;
  private storm = 0;
  private wind = 1;
  /** How far the dunes, and the sand in the air, have travelled. */
  private dunes = 0;
  private drift = 0;

  private back: Backdrop;
  private scene: Program;
  private body: Program;
  private bit: Program;
  private veil: Program;
  private noise: Target;
  private mix: Mix;
  private light: [number, number, number] = [1.2, 0.98, 0.74];
  private vao: WebGLVertexArrayObject;
  private bits: QuadBatch;

  constructor(private gl: GL, private atlas: Atlas) {
    this.bed = new LiquidSurface(gl, REST, GRAVITY);
    this.bed.layer = 1.5;
    this.surface = { tex: this.bed.tex, rest: REST };
    this.floaters = new Floaters(gl, this.bed, atlas, WORD.length, { letters: 0.4, rocks: 0.55 });
    this.back = new Backdrop(gl, BACK_FS);
    this.scene = createProgram(gl, FULLSCREEN_VS, SCENE_FS);
    this.body = createProgram(gl, BODY_VS, BODY_FS);
    this.bit = createProgram(gl, BIT_VS, BIT_FS);
    this.veil = createProgram(gl, FULLSCREEN_VS, VEIL_FS);
    this.vao = gl.createVertexArray()!;
    this.bits = new QuadBatch(gl, this.grains.capacity + this.dust.capacity, 2);
    this.noise = bakeNoise(gl);
    this.mix = new Mix(gl, {
      surface: this.bed, bodies: this.floaters.bodies, noise: this.noise, type: 'ground',
      light: this.light, wind: () => this.wind * 0.8,
    });
    this.dunes = rand(0, 40);
  }

  resize(width: number): void {
    if (Math.abs(width - this.width) < 0.01) return;
    this.width = width;
    const { bed } = this;
    bed.resize(width, 0, 0.3);
    this.friction = new Float32Array(bed.n);
    this.mix.resize();
    this.grip = new Float32Array(bed.n);
    this.hold = new Float32Array(bed.n);
    this.goal = new Float32Array(bed.n);
    this.shape(0.75);
    bed.h.set(this.goal);
    this.floaters.resize(width);
  }

  /** The dunes the wind is working towards, with the same amount of sand as now. */
  private shape(tall: number): void {
    const { goal, bed } = this;
    const { n, dx } = bed;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const at = (i * dx - this.dunes) / DUNE;
      const id = Math.floor(at);
      const f = at - id;
      const size = 0.55 + 0.45 * Math.sin(id * 2.4);
      // Wind blows left to right: a long climb, then a short slip face.
      const r = f < 0.66 ? f / 0.66 : (1 - f) / 0.34;
      goal[i] = tall * size * r * r * (3 - 2 * r) + Math.sin(i * dx * 0.31 + this.dunes * 0.2) * 0.22;
      sum += goal[i];
    }
    const lift = REST - sum / n;
    for (let i = 0; i < n; i++) goal[i] += lift;
  }

  step(dt: number, motion: Motion): void {
    const { bed, friction, hold, mix } = this;
    const { n, a, b, vx } = bed;
    this.time += dt;
    this.quiet = motion.energy > 0.08 ? 0 : this.quiet + dt;
    this.weather(dt, motion.energy);
    this.post.rays.strength = 0.2 * (1 - this.storm * 0.9);

    // Shaking lets the grains slip past each other. Left alone they lock up again.
    const shaken = Math.min(1, motion.energy * 1.5);
    let loose = 0;
    for (let i = 0; i < n; i++) {
      const goal = Math.max(shaken, Math.min(0.55, Math.abs(vx[i]) * 0.35), this.storm * 0.34);
      a[i] += (goal - a[i]) * Math.min(1, dt * (goal > a[i] ? 9 : 1.7));
      b[i] += (a[i] > 0.25 ? (1 - b[i]) * 1.8 : -b[i] * 0.045) * dt;
      const firm = 1 - a[i];
      // Damp sand clings together, which is why sandcastles stand.
      friction[i] = 0.05 + (REPOSE - 0.05) * firm + mix.wet[i] * 0.7 + Math.min(0.8, mix.rock[i] * 3);
      hold[i] = 78 * firm * firm;
      loose += a[i];
    }
    this.loose = loose / n;

    this.settle(dt);
    mix.step(dt, motion.ax, motion.energy);
    this.floaters.sim.ground = mix.footing;
    this.floaters.sim.step(dt, motion.ax * 0.5 * this.loose, motion.ay * 0.5, 5.5, this.grip, hold);
    bed.step(dt, motion.ax * 0.42, motion.ay * 0.5, 1.6, 0.35, friction);
    this.blow(dt);
    this.spray(dt, motion.energy);
    this.moveGrains(dt, motion.ax);
    this.moveDust(dt);
  }

  private weather(dt: number, energy: number): void {
    if (this.blowing > 0) {
      this.blowing -= dt;
      this.charge = 0;
    } else {
      this.charge = Math.max(0, this.charge + (energy > 0.12 ? energy * 0.38 : -0.07) * dt);
      if (this.charge >= 1) this.blowing = 5.5;
    }
    const goal = this.blowing > 0 ? 1 : 0;
    this.storm += (goal - this.storm) * (1 - Math.exp(-dt * (goal ? 1.5 : 0.65)));
    const gust = 1 + Math.sin(this.time * 0.5) * 0.3 + Math.sin(this.time * 1.27 + 1) * 0.22;
    this.wind = gust * (1 + this.storm * 11);
    this.drift += this.wind * dt;
  }

  /** Wind moves sand from one place to another without losing any. */
  private blow(dt: number): void {
    const calm = this.quiet > 1.5;
    if (!calm && this.storm < 0.1) return;
    const { goal, bed } = this;
    const { n, h } = bed;
    this.dunes += dt * (0.05 + this.storm * 1.1);
    this.shape(0.75 + this.storm * 0.5);
    const rate = (0.05 + this.storm * 0.95) * dt;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const free = 1 - Math.min(1, this.mix.wet[i] * 1.5 + this.mix.rock[i] * 8);
      const move = Math.max(-rate, Math.min(rate, (goal[i] - h[i]) * dt * 2)) * free;
      h[i] += move;
      sum += move;
    }
    const back = sum / n;
    for (let i = 0; i < n; i++) h[i] -= back;
  }

  /** Wind scours the sand out from under things, so they slowly go down. */
  private settle(dt: number): void {
    let buried = 0;
    const { bodies } = this.floaters;
    const calm = this.quiet > 3 && this.storm < 0.4;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const top = b.y + (b.shape.hh - b.shape.cy) * b.scale;
      const over = top - this.bed.heightAt(b.x);
      if (calm && b.wet > 0.12 && over > -0.12 && this.mix.wet[this.bed.index(b.x)] < 0.2) b.y -= dt * 0.045 * Math.min(1, (over + 0.12) * 3);
      if (i < WORD.length) buried += b.wet;
      const goal = b.wet > 0.98 ? 0 : this.storm > 0.3 ? 1 : Math.abs(b.spin) + Math.abs(b.vy) > 1 ? 0 : 0.8;
      b.heat += (goal - b.heat) * dt * (goal > b.heat ? 0.12 + this.storm : 1.2);
    }
    this.buried = buried / WORD.length;
  }

  private spray(dt: number, energy: number): void {
    const { bed } = this;
    const { n, dx, h, vx, vy, a, b } = bed;
    for (let i = 0; i < n; i++) {
      const up = vy[i];
      if (up > 1.3 && Math.random() < Math.min(8, up - 1.3) * dt * dx * 95) {
        const x = (i + Math.random()) * dx;
        for (let k = 0; k < 3; k++) {
          this.grain(x, h[i], vx[i] * 0.8 + rand(-1.6, 1.6), Math.min(9, up * rand(0.5, 1.25)));
        }
        if (Math.random() < 0.10) this.puff(x, h[i] + 0.1, vx[i] * 0.4, rand(0.2, 1));
      }
    }
    // Shaken sand dances on the surface.
    if (energy > 0.1 && Math.random() < dt * this.width * 26 * energy) {
      const x = rand(0, this.width);
      this.grain(x, bed.heightAt(x), rand(-1.5, 1.5), rand(1, 5.5) * (0.4 + energy));
    }
    // Wind lifts a veil off every crest.
    const lifts = dt * this.width * (2.4 + this.storm * 34);
    for (let k = Math.floor(lifts + Math.random()); k > 0; k--) {
      const i = (Math.random() * n) | 0;
      const crest = h[i] - (h[Math.max(0, i - 12)] + h[Math.min(n - 1, i + 12)]) / 2;
      if (Math.random() > 0.05 + crest * 2.2 + this.storm * 0.5 || this.mix.wet[i] + this.mix.rock[i] > 0.15) continue;
      this.grain(i * dx, h[i] + 0.02, this.wind * rand(0.7, 1.5), rand(0.3, 1.5) * (1 + this.storm * 1.6));
    }
    if (this.storm > 0.2 && Math.random() < dt * this.width * this.storm * 1.1) {
      this.puff(rand(-1, this.width), rand(REST - 0.5, REST + 3), this.wind * 0.6, rand(-0.2, 0.6));
    }
    for (const q of this.floaters.bodies) {
      if (q.impact < 3 || Math.random() > dt * 70) continue;
      const x = q.impactX;
      const y = bed.heightAt(x);
      const col = bed.index(x);
      for (let k = 0; k < 14; k++) {
        const s = rand(-1, 1);
        this.grain(x + s * 0.5, y, s * rand(1, 5), q.impact * rand(0.2, 0.7));
      }
      this.puff(x, y + 0.1, rand(-1, 1), 0.6);
      this.loosen(x, q.scale * 0.45, 0.75);
      bed.impulse(x, q.scale * 0.35, -q.impact * 0.10);
      b[col] = 1;
      a[col] = Math.max(a[col], 0.8);
    }
  }

  private loosen(x: number, radius: number, amount: number): void {
    const { a, b, dx } = this.bed;
    for (let i = this.bed.index(x - radius), e = this.bed.index(x + radius); i <= e; i++) {
      const k = Math.max(0, 1 - Math.abs(i * dx - x) / radius) ** 0.5 * amount;
      a[i] = Math.max(a[i], k);
      b[i] = Math.max(b[i], k);
    }
  }

  private grain(x: number, y: number, vx: number, vy: number): void {
    this.grains.add(x, y + 0.02, vx, vy, rand(0.011, 0.026), BIT.grain, 4);
  }

  private puff(x: number, y: number, vx: number, vy: number): void {
    this.dust.add(x, y, vx, vy, rand(0.25, 0.6), BIT.dust, rand(0.9, 2));
  }

  private moveGrains(dt: number, ax: number): void {
    const { grains, bed } = this;
    const d = grains.data;
    const pull = GRAVITY * 0.62 * dt;
    const k = Math.min(1, dt * (0.35 + this.storm * 1.6));
    for (let i = grains.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      d[o + P.vx] += (this.wind * 1.1 - d[o + P.vx]) * k + ax * 0.12 * dt;
      d[o + P.vy] -= pull * (1 - this.storm * 0.62);
      d[o + P.x] += d[o + P.vx] * dt;
      d[o + P.y] += d[o + P.vy] * dt;
      d[o + P.life] -= dt;
      const x = d[o + P.x];
      if (x < -0.5 || x > this.width + 0.5 || d[o + P.life] <= 0) {
        grains.remove(i);
        continue;
      }
      const y = bed.heightAt(x);
      if (d[o + P.y] > y || d[o + P.vy] > 0) continue;
      // Hops along the surface, the way wind-blown sand does.
      if (Math.random() < 0.25 + this.storm * 0.4) {
        d[o + P.y] = y + 0.01;
        d[o + P.vy] = Math.abs(d[o + P.vy]) * rand(0.15, 0.4) + this.storm * rand(0, 2.4);
      } else grains.remove(i);
    }
  }

  private moveDust(dt: number): void {
    const { dust } = this;
    const d = dust.data;
    for (let i = dust.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      d[o + P.vx] += (this.wind * 0.55 - d[o + P.vx]) * Math.min(1, dt * 1.2);
      d[o + P.vy] *= 1 - Math.min(1, dt * 1.5);
      d[o + P.x] += d[o + P.vx] * dt;
      d[o + P.y] += d[o + P.vy] * dt;
      d[o + P.size] += dt * 0.55;
      if ((d[o + P.life] -= dt) <= 0) dust.remove(i);
    }
  }

  render(f: Frame): void {
    const { gl, scene, body, bit, veil } = this;
    this.bed.upload();
    const shade = this.floaters.shadow(f);
    const back = this.back.render(f, (p) => this.view(p, f));

    bindTarget(gl, f.target);
    gl.disable(gl.BLEND);
    gl.useProgram(scene.handle);
    this.view(scene, f);
    bindTexture(gl, 2, back, scene.u.back);
    bindTexture(gl, 3, shade, scene.u.shade);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(body.handle);
    this.view(body, f);
    bindTexture(gl, 2, this.atlas.tex, body.u.atlas);
    gl.uniform1f(body.u.cells, this.atlas.count);
    this.floaters.draw();

    this.mix.drawGround(f);
    this.mix.drawAir(f);

    gl.useProgram(bit.handle);
    gl.uniform2f(bit.u.view, f.width, f.height);
    gl.uniform2f(bit.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(bit.u.pixel, f.height / f.target.h);
    this.bits.data.set(this.dust.data.subarray(0, this.dust.count * P_STRIDE));
    this.bits.data.set(this.grains.data.subarray(0, this.grains.count * P_STRIDE), this.dust.count * P_STRIDE);
    this.bits.count = this.dust.count + this.grains.count;
    this.bits.draw();

    if (this.storm > 0.02) {
      gl.useProgram(veil.handle);
      this.view(veil, f);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  private view(p: Program, f: Frame): void {
    const { gl } = this;
    gl.uniform2f(p.u.view, f.width, f.height);
    gl.uniform2f(p.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(p.u.rest, REST);
    gl.uniform1f(p.u.time, this.time % 3600);
    gl.uniform1f(p.u.storm, this.storm);
    // Blown sand moves with the wind, so its pattern scrolls the other way.
    gl.uniform1f(p.u.drift, -(this.drift % 2000));
    bindTexture(gl, 0, this.bed.tex, p.u.surf);
    bindTexture(gl, 1, this.noise.tex, p.u.noise);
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
    const { bed } = this;
    x = Math.max(0.2, Math.min(this.width - 0.2, x));
    const y = bed.heightAt(x);
    this.quiet = 0;
    this.loosen(x, 1.5, 1);
    bed.impulse(x, 0.6, -4.2);
    for (let i = 0; i < 130; i++) {
      const s = rand(-1, 1);
      this.grain(x + s * 0.35, y, s * rand(0.5, 4.2), rand(2, 10.5) * (1.15 - Math.abs(s) * 0.6));
    }
    for (let i = 0; i < 5; i++) this.puff(x + rand(-0.4, 0.4), y + 0.2, rand(-1.4, 1.4), rand(0.5, 2.2));
    for (const b of this.floaters.bodies) {
      const d = Math.abs(b.x - x);
      if (d < 1.7 && b.wet > 0.05) {
        b.vy += (1.7 - d) * 5.5;
        b.spin += (b.x < x ? 1 : -1) * 1.4;
      }
    }
  }

  pour(kind: Matter, x: number, y: number, dt: number): void {
    this.mix.pour(kind, x, y, dt);
  }

  status(): Status {
    const label =
      this.blowing > 0 ? 'Sandstorm' :
      this.charge > 0.6 ? 'Wind rising' :
      this.mix.hot > 0.05 ? 'Fusing to glass' :
      this.mix.grown > 0.10 ? 'Oasis' :
      this.mix.soaked > 0.08 ? 'Soaking in' :
      this.loose > 0.35 ? 'Sliding' :
      this.buried > 0.93 ? 'Buried' :
      this.buried > 0.68 ? 'Sinking' : 'Drifting';
    return {
      value: `${Math.round(7 + this.wind * 7)} km/h`,
      label,
      level: this.blowing > 0 ? 1 : Math.min(1, this.charge),
    };
  }

  dispose(): void {
    const { gl } = this;
    this.bed.dispose();
    this.floaters.dispose();
    this.mix.dispose();
    this.back.dispose();
    this.bits.dispose();
    deleteTarget(gl, this.noise);
    gl.deleteTexture(this.atlas.tex);
    gl.deleteVertexArray(this.vao);
    [this.scene, this.body, this.bit, this.veil].forEach((p) => gl.deleteProgram(p.handle));
  }
}

export const sand: WorldDef = {
  id: 'sand',
  name: 'Sand',
  accent: '#f2b457',
  tapHint: 'Tap to blast a crater',
  pours: ['water', 'lava', 'leaves'],
  description: 'Desert dunes in afternoon sun, cut away to show the layers below, with sandstone letters half buried in them',
  async create(gl) {
    await document.fonts.load(`100px ${FONT}`, WORD);
    return new SandWorld(gl, buildAtlas(gl, wordShapes(WORD), FONT));
  },
};
