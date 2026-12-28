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
import { BACK_FS, BIT, BIT_FS, BIT_VS, BODY_FS, FROST_FS, SCENE_FS } from './shaders';

const FONT = '"Dela Gothic One"';
const WORD = 'ICE';
const REST = 4.7;
const GRAVITY = 24;
/** Seconds of stillness before the first ice appears. */
const PATIENCE = 2.5;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** In this world the surface's free channels hold foam (a) and ice (b). */
class IceWorld implements World {
  readonly post = { bloom: 0.09, haze: 0, exposure: 1.02, rays: { x: 0.62, y: (REST + 0.7) / VIEW_HEIGHT, strength: 0.16 }, saturation: 1.12, contrast: 1.35 };
  /** 0..1, northern lights. They come out once the sea has frozen and stayed quiet. */
  private aurora = 0;
  readonly surface: { tex: WebGLTexture; rest: number };
  private liquid: LiquidSurface;
  private floaters: Floaters;
  private splashes: Splashes;
  private snow = new Particles(900);
  private bubbles = new Particles(130);
  private chips = new Particles(260);
  private grip = new Float32Array(0);
  private width = 0;
  private time = 0;
  private ice = 0;
  /** Seconds since the water was last disturbed. */
  private quiet = 0;
  /** How close the sheet is to breaking. */
  private stress = 0;
  /** Builds up as you shake. At 1 a blizzard blows in. */
  private charge = 0;
  private blizzard = 0;
  private storm = 0;
  private wind = 0;
  /** While above 0, ice spreads at blizzard speed. */
  private snap = 0;
  private broke = 0;
  private flash = 0;
  private frost = 0;
  private chill = 0.15;

  private back: Backdrop;
  private scene: Program;
  private body: Program;
  private bit: Program;
  private glass: Program;
  private noise: Target;
  private mix: Mix;
  private vao: WebGLVertexArrayObject;
  private bits: QuadBatch;

  constructor(private gl: GL, private atlas: Atlas) {
    this.liquid = new LiquidSurface(gl, REST, GRAVITY);
    this.surface = { tex: this.liquid.tex, rest: REST };
    this.floaters = new Floaters(gl, this.liquid, atlas, WORD.length, { letters: 0.5, rocks: 0.62 });
    this.splashes = new Splashes(gl, this.liquid);
    this.back = new Backdrop(gl, BACK_FS);
    this.scene = createProgram(gl, FULLSCREEN_VS, SCENE_FS);
    this.body = createProgram(gl, BODY_VS, BODY_FS);
    this.bit = createProgram(gl, BIT_VS, BIT_FS);
    this.glass = createProgram(gl, FULLSCREEN_VS, FROST_FS);
    this.vao = gl.createVertexArray()!;
    this.bits = new QuadBatch(gl, this.snow.capacity + this.bubbles.capacity + this.chips.capacity, 2);
    this.noise = bakeNoise(gl);
    this.mix = new Mix(gl, {
      surface: this.liquid, bodies: this.floaters.bodies, noise: this.noise, type: 'sea',
      light: [0.86, 0.74, 0.92], wind: () => this.wind,
      touch: (kind, col, r) => {
        if (kind === 'lava') this.thaw(col, r);
        return false;
      },
    });
  }

  resize(width: number): void {
    if (Math.abs(width - this.width) < 0.01) return;
    const first = this.width === 0;
    this.width = width;
    this.liquid.resize(width, 0, this.ice);
    this.grip = new Float32Array(this.liquid.n);
    this.mix.resize();
    this.floaters.resize(width);
    if (first) {
      for (let i = 0; i < width * 7; i++) this.flake(rand(0, width), rand(REST, VIEW_HEIGHT));
    }
  }

  step(dt: number, motion: Motion): void {
    const { liquid, grip } = this;
    const { pressure, dx, n, b } = liquid;
    this.time += dt;
    this.flash *= Math.exp(-dt * 5);
    this.broke = Math.max(0, this.broke - dt);
    this.snap = Math.max(0, this.snap - dt);
    this.quiet = motion.energy > 0.1 || this.blizzard > 0 ? 0 : this.quiet + dt;

    this.weather(dt, motion.energy);
    const lights = this.ice > 0.8 && this.storm < 0.2 ? 1 : 0;
    this.aurora += (lights - this.aurora) * dt * (lights ? 0.22 : 1.1);
    this.post.rays.strength = 0.16 * (1 - this.storm);
    if (this.ice > 0.35 && motion.energy > 0.12) {
      this.stress += motion.energy * dt * 2.4;
      if (Math.random() < dt * 30 * this.stress) this.chip(rand(0, this.width), 1, 3);
      if (this.stress >= 1) this.shatter();
    } else {
      this.stress = Math.max(0, this.stress - dt * 0.25);
    }

    const open = 1 - this.ice * 0.95;
    // Shaking doesn't move the sea evenly: some places heave more than others.
    const shove = motion.ax * 0.42 * open;
    const swell = (1.2 + this.storm * 5) * open;
    for (let i = 0; i < n; i++) {
      const x = i * dx;
      pressure[i] += swell *
        (Math.sin(x * 0.7 - this.time * 1.3) + Math.sin(x * 1.6 - this.time * 2.1) * 0.55 + Math.sin(x * 2.9 + this.time * 1.7) * 0.2) +
        shove * (Math.sin(x * 0.75 + 0.4) + Math.sin(x * 1.45 + 2) * 0.55);
      grip[i] = b[i] * b[i] * 26;
    }
    // A solid sheet takes the shove; open water doesn't.
    const loose = 1 - Math.min(1, this.ice * 1.15) * 0.85;
    const ax = motion.ax * loose + this.wind * 0.16;
    const ay = motion.ay * loose;
    this.mix.step(dt, motion.ax, motion.energy);
    this.floaters.sim.ground = this.mix.footing;
    this.floaters.sim.step(dt, ax * 0.55, ay * 0.7, 2, grip);
    liquid.step(dt, ax * 0.75, ay * 0.6, 0.3 + this.ice * this.ice * 7, 0.22 + this.ice * 0.5);
    this.freeze(dt);
    this.splash(dt, motion.energy);
    this.splashes.step(dt, motion.ax + this.wind, 0, this.floaters.bodies, (col, r) => {
      liquid.a[col] = Math.min(1, liquid.a[col] + r * 2.2);
      if (b[col] < 0.5) b[col] *= 1 - Math.min(0.5, r * 2);
      if (Math.random() < r * 3) this.bubble(col * dx, liquid.h[col] - rand(0.1, 0.5), rand(-0.3, 0.3), -1);
    });
    this.moveSnow(dt);
    this.moveBubbles(dt);
    this.moveChips(dt);
  }

  private weather(dt: number, energy: number): void {
    if (this.blizzard > 0) {
      this.blizzard -= dt;
      this.charge = 0;
      if (this.blizzard <= 0) {
        // The wind drops and the cold catches up with everything at once.
        this.snap = 5;
        this.quiet = PATIENCE;
      }
    } else {
      this.charge = Math.max(0, this.charge + (energy > 0.12 ? energy * 0.36 : -0.07) * dt);
      if (this.charge >= 1) this.blizzard = 4.6;
    }
    const goal = this.blizzard > 0 ? 1 : 0;
    this.storm += (goal - this.storm) * (1 - Math.exp(-dt * (goal ? 1.8 : 0.7)));
    this.wind = -this.storm * (17 + Math.sin(this.time * 2.3) * 7 + Math.sin(this.time * 5.1) * 4);
    const cold = Math.max(this.ice * 0.62, this.storm);
    this.chill += (cold - this.chill) * dt * 0.8;
    const frost = Math.max(this.ice * 0.36, this.storm * 0.95, this.snap > 0 ? 0.9 : 0) * (1 - energy * 0.6) * (1 - this.mix.hot);
    this.frost += (frost - this.frost) * dt * (frost > this.frost ? 0.8 : 0.45);
  }

  /** Lava burns a hole in the ice, and churns the water white. */
  private thaw(col: number, r: number): void {
    const { a, b, n } = this.liquid;
    const reach = Math.ceil((r * 6) / this.liquid.dx);
    if (b[col] > 0.4 && Math.random() < 0.5) this.chip(col * this.liquid.dx, 1, 5);
    for (let i = Math.max(0, col - reach), e = Math.min(n - 1, col + reach); i <= e; i++) {
      const k = 1 - Math.abs(i - col) / (reach + 1);
      b[i] *= 1 - k * Math.min(0.9, r * 5);
      a[i] = Math.min(1, a[i] + k * r * 1.6);
    }
  }

  /** Ice starts at the edges and around the letters, then spreads as a front. */
  private freeze(dt: number): void {
    const { liquid } = this;
    const { n, dx, h, bed, a, b, vx, vy, broken } = liquid;
    const { mix } = this;
    const still = this.quiet > PATIENCE;
    const fast = this.snap > 0 ? 3.2 : 1;
    if (still) {
      const seed = dt * 0.5 * fast;
      b[0] += seed;
      b[n - 1] += seed;
      for (const body of this.floaters.bodies) b[liquid.index(body.x)] += seed;
      if (this.snap > 0) b[(Math.random() * n) | 0] += 0.12;
    }
    const spread = (0.42 * fast) / (dx * dx);
    let sum = 0;
    let pa = a[0];
    let pb = b[0];
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : i;
      const curA = a[i];
      const curB = b[i];
      const churn = Math.max(0, Math.abs(vx[i]) * 0.5 + Math.abs(vy[i]) * 0.5 - 1.2) + broken[i] * 9;
      let foam = curA + (pa + a[j] - 2 * curA) * 3 * dt;
      foam += (Math.min(3, churn * 0.4) * (1 - curB) * (1 - foam) - foam * 0.65) * dt;
      let ice = curB;
      if (still) ice += Math.min(0.24, spread * dt) * (pb + b[j] - 2 * curB) + curB * (1 - curB) * 1.25 * fast * dt;
      // Broken ice melts back, and rough water grinds down thin ice.
      else ice -= curB * (curB < 0.5 ? 0.10 + Math.min(1.5, churn * 0.12) : 0) * dt;
      // Warm water over fresh lava won't freeze, and dry land has nothing to freeze.
      if (mix.heat[i] > 0.05) ice *= 1 - Math.min(1, dt * 5 * mix.heat[i] * Math.min(1, mix.melt[i] * 4 + mix.rock[i]));
      if (h[i] - bed[i] < 0.05) ice = foam = 0;
      a[i] = Math.min(1, Math.max(0, foam));
      b[i] = Math.min(1, Math.max(0, ice));
      pa = curA;
      pb = curB;
      sum += b[i];
    }
    this.ice = sum / n;
    for (const body of this.floaters.bodies) {
      const speed = Math.abs(body.vx) + Math.abs(body.vy) + Math.abs(body.spin);
      const goal = this.storm > 0.3 ? 1 : speed < 1 ? 0.75 : 0;
      body.heat += (goal - body.heat) * dt * (goal > body.heat ? 0.22 + this.storm * 0.5 : Math.min(1.4, speed * 0.12));
    }
  }

  private shatter(): void {
    const { liquid } = this;
    this.stress = 0;
    this.broke = 1.6;
    this.flash = 1;
    const count = Math.min(170, this.width * 9);
    for (let i = 0; i < count; i++) this.chip(rand(0, this.width), 3, 10.5);
    for (let i = 0; i < 36; i++) {
      const x = rand(0, this.width);
      this.bubble(x, liquid.heightAt(x) - rand(0.3, 1.6), rand(-1, 1), rand(-1.5, 0));
    }
    for (let i = 0; i < liquid.n; i++) liquid.b[i] *= rand(0.22, 0.42);
    const kicks = Math.max(2, Math.round(this.width / 3));
    for (let i = 0; i < kicks; i++) {
      liquid.impulse(((i + rand(0.2, 0.8)) / kicks) * this.width, 0.8, i % 2 ? 2.2 : -1.8);
    }
    for (const b of this.floaters.bodies) {
      b.vy += rand(2, 5);
      b.spin += rand(-1.6, 1.6);
    }
  }

  private hole(x: number, radius: number): void {
    const { b, dx } = this.liquid;
    for (let i = this.liquid.index(x - radius), e = this.liquid.index(x + radius); i <= e; i++) {
      b[i] *= Math.min(1, Math.abs(i * dx - x) / radius) ** 2;
    }
  }

  private splash(dt: number, energy: number): void {
    const { liquid } = this;
    const { n, dx, h, vx, vy, b, broken } = liquid;
    const limit = 3 - this.storm;
    for (let i = 0; i < n; i++) {
      // Breaking crests throw spray too.
      const up = vy[i] + Math.min(5, broken[i] * 9);
      if (up < limit || b[i] > 0.6) continue;
      const wall = i < 3 || i > n - 4 ? 2 : 1;
      if (Math.random() > Math.min(9, up - limit) * dt * dx * 9 * wall) continue;
      this.splashes.add(
        (i + Math.random()) * dx, h[i], vx[i] * 0.8 + rand(-1.4, 1.4), Math.min(12, up * rand(0.6, 1.15)),
        rand(0.025, 0.095), 1,
      );
      for (let k = 0; k < 3; k++) this.mist((i + rand(-1, 2)) * dx, h[i], vx[i] + rand(-1.6, 1.6), up * rand(0.5, 1.3));
      if (Math.random() < 0.35) this.bubble(i * dx, h[i] - rand(0.2, 0.9), rand(-0.6, 0.6), rand(-2, 0));
    }
    for (const body of this.floaters.bodies) {
      if (body.impact < 4 || Math.random() > dt * 55 * (0.5 + energy)) continue;
      const x = body.impactX;
      const y = liquid.heightAt(x);
      const s = Math.random() < 0.5 ? -1 : 1;
      this.splashes.add(x + s * 0.2, y, s * rand(1, 4), body.impact * rand(0.4, 0.85), rand(0.03, 0.11), 1);
      for (let k = 0; k < 6; k++) this.mist(x + rand(-0.4, 0.4), y, rand(-3, 3), body.impact * rand(0.3, 0.9));
      this.bubble(x + rand(-0.4, 0.4), y - rand(0.3, 1.2), rand(-0.5, 0.5), -body.impact * 0.3);
      // Thrown hard enough, a letter goes straight through the sheet.
      if (liquid.b[liquid.index(x)] > 0.4) {
        this.hole(x, body.scale * 0.5);
        for (let k = 0; k < 10; k++) this.chip(x + rand(-0.6, 0.6), 2, 7);
      }
    }
  }

  private chip(x: number, low: number, high: number): void {
    this.chips.add(
      x, this.liquid.heightAt(x) + 0.03, rand(-3, 3), rand(low, high), rand(0.035, 0.17) * rand(0.6, 1), BIT.chip, 5,
    );
  }

  private bubble(x: number, y: number, vx: number, vy: number): void {
    this.bubbles.add(x, Math.max(0.1, y), vx, vy, rand(0.022, 0.085), BIT.bubble, rand(3, 7));
  }

  /** Spray too fine to be drops. The wind takes it like snow. */
  private mist(x: number, y: number, vx: number, vy: number): void {
    this.snow.add(x, y + 0.03, vx, Math.min(11, vy), rand(0.010, 0.026), BIT.snow, rand(0.4, 1.0));
  }

  private flake(x: number, y: number): void {
    this.snow.add(x, y, rand(-0.5, 0), rand(-1.1, -0.5), rand(0.016, 0.050) * (1 + this.storm * 0.5), BIT.snow, 20);
  }

  private moveSnow(dt: number): void {
    const { snow, liquid } = this;
    if (Math.random() < dt * this.width * (0.95 + this.storm * 20)) {
      // Upwind side too, or the wind would leave a bare corner.
      const x = rand(0, this.width * (1 + this.storm * 0.9));
      this.flake(x, x > this.width ? rand(REST, VIEW_HEIGHT) : VIEW_HEIGHT + 0.3);
      if (x > this.width) snow.data[(snow.count - 1) * P_STRIDE] = this.width + 0.3;
    }
    const d = snow.data;
    const k = 1 - Math.exp(-dt * 2.2);
    for (let i = snow.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      const s = d[o + P.seed];
      const y = d[o + P.y];
      const sway = Math.sin(this.time * (0.6 + s) + s * 40) * 0.45 - 0.2;
      d[o + P.vx] += (sway + this.wind * (0.45 + s * 0.3) - d[o + P.vx]) * k;
      d[o + P.vy] += (-0.55 - s * 0.7 - this.storm * 1.6 - d[o + P.vy]) * k;
      d[o + P.x] += d[o + P.vx] * dt;
      d[o + P.y] = y + d[o + P.vy] * dt;
      d[o + P.life] -= dt;
      const x = d[o + P.x];
      if (d[o + P.life] <= 0 || x < -1 || y < liquid.heightAt(x)) snow.remove(i);
    }
  }

  private moveBubbles(dt: number): void {
    const { bubbles, liquid } = this;
    if (Math.random() < dt * this.width * 0.09) this.bubble(rand(0, this.width), rand(0, 1), 0, 0.3);
    const d = bubbles.data;
    for (let i = bubbles.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      const r = d[o + P.size];
      const s = d[o + P.seed];
      const col = liquid.index(d[o + P.x]);
      const rise = 0.7 + r * 16;
      d[o + P.vx] += (liquid.vx[col] * 0.6 + Math.sin(this.time * 5 + s * 30) * 0.35 - d[o + P.vx]) * Math.min(1, dt * 4);
      d[o + P.vy] += (rise - d[o + P.vy]) * Math.min(1, dt * 3.2);
      d[o + P.x] += d[o + P.vx] * dt;
      d[o + P.y] += d[o + P.vy] * dt;
      const ice = liquid.b[col];
      const lid = liquid.h[col] - (ice > 0.4 ? ice * (0.75 + s * 0.35) : 0) - r;
      if (d[o + P.y] > lid) {
        // Caught under the ice, or gone at the surface.
        if (ice > 0.4) {
          d[o + P.y] = lid;
          d[o + P.vx] *= 0.9;
          d[o + P.life] -= dt * 0.5;
        } else {
          bubbles.remove(i);
          continue;
        }
      }
      if ((d[o + P.life] -= dt * 0.5) <= 0) bubbles.remove(i);
    }
  }

  private moveChips(dt: number): void {
    const { chips, liquid } = this;
    const d = chips.data;
    for (let i = chips.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      d[o + P.vy] -= GRAVITY * 0.75 * dt;
      d[o + P.vx] += this.wind * 0.4 * dt;
      d[o + P.x] += d[o + P.vx] * dt;
      d[o + P.y] += d[o + P.vy] * dt;
      d[o + P.life] -= dt;
      const x = d[o + P.x];
      const y = liquid.heightAt(x);
      if (d[o + P.vy] < 0 && d[o + P.y] < y) {
        const r = d[o + P.size];
        const col = liquid.index(x);
        if (liquid.b[col] > 0.6 && d[o + P.vy] < -2) {
          // Skitters across solid ice.
          d[o + P.y] = y;
          d[o + P.vy] *= -0.28;
          d[o + P.vx] *= 0.8;
          continue;
        }
        liquid.impulse(x, 0.2, d[o + P.vy] * r * 0.25);
        if (Math.random() < 0.25) this.bubble(x, y - 0.2, 0, -1);
        chips.remove(i);
      } else if (d[o + P.life] <= 0) chips.remove(i);
    }
  }

  render(f: Frame): void {
    const { gl, liquid, scene, body, bit, glass } = this;
    liquid.upload();
    const goo = this.splashes.render(f);
    const shade = this.floaters.shadow(f);
    const back = this.back.render(f, (p) => {
      this.view(p, f);
      gl.uniform1f(p.u.aurora, this.aurora);
    });

    bindTarget(gl, f.target);
    gl.disable(gl.BLEND);
    gl.useProgram(scene.handle);
    this.view(scene, f);
    bindTexture(gl, 2, goo, scene.u.goo);
    gl.uniform1f(scene.u.stress, Math.min(1, this.stress));
    gl.uniform1f(scene.u.flash, this.flash);
    bindTexture(gl, 3, back, scene.u.back);
    bindTexture(gl, 4, shade, scene.u.shade);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    this.mix.drawGround(f);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(body.handle);
    this.view(body, f);
    bindTexture(gl, 2, this.atlas.tex, body.u.atlas);
    bindTexture(gl, 3, back, body.u.back);
    gl.uniform1f(body.u.flash, this.flash);
    gl.uniform1f(body.u.cells, this.atlas.count);
    this.floaters.draw();

    gl.useProgram(bit.handle);
    gl.uniform2f(bit.u.view, f.width, f.height);
    gl.uniform2f(bit.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(bit.u.pixel, f.height / f.target.h);
    let at = 0;
    for (const pool of [this.bubbles, this.chips, this.snow]) {
      this.bits.data.set(pool.data.subarray(0, pool.count * P_STRIDE), at * P_STRIDE);
      at += pool.count;
    }
    this.bits.count = at;
    this.bits.draw();

    this.mix.drawAir(f);
    if (this.frost > 0.02) {
      gl.useProgram(glass.handle);
      gl.uniform2f(glass.u.view, f.width, f.height);
      gl.uniform1f(glass.u.amount, this.frost);
      bindTexture(gl, 1, this.noise.tex, glass.u.noise);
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
    bindTexture(gl, 0, this.liquid.tex, p.u.surf);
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
    const { liquid } = this;
    x = Math.max(0.2, Math.min(this.width - 0.2, x));
    const y = liquid.heightAt(x);
    if (liquid.b[liquid.index(x)] > 0.4) {
      for (let i = 0; i < 22; i++) this.chip(x + rand(-0.6, 0.6), 2, 8);
      this.flash = Math.max(this.flash, 0.35);
    }
    this.hole(x, 1);
    this.quiet = Math.min(this.quiet, PATIENCE - 1);
    for (let i = 0; i < 16; i++) {
      this.splashes.add(x + rand(-0.3, 0.3), y, rand(-3.2, 3.2), rand(3.5, 9), rand(0.03, 0.12), 1);
    }
    for (let i = 0; i < 9; i++) this.bubble(x + rand(-0.4, 0.4), y - rand(0.3, 1.4), rand(-0.8, 0.8), -1.5);
    liquid.impulse(x, 0.5, 1.6);
  }

  pour(kind: Matter, x: number, y: number, dt: number): void {
    this.mix.pour(kind, x, y, dt);
  }

  status(): Status {
    const t = Math.round(3 - this.chill * 27 + this.mix.hot * 46);
    const label =
      this.blizzard > 0 ? 'Blizzard' :
      this.mix.hot > 0.12 ? 'Boiling' :
      this.mix.island > 0.12 ? 'New island' :
      this.snap > 0 && this.ice < 0.9 ? 'Flash freezing' :
      this.broke > 0 ? 'Shattered' :
      this.charge > 0.6 ? 'Storm coming' :
      this.stress > 0.15 && this.ice > 0.35 ? 'Cracking' :
      this.ice > 0.88 ? 'Frozen solid' :
      this.quiet > PATIENCE ? 'Freezing over' : 'Open water';
    return {
      value: `${t < 0 ? '−' : ''}${Math.abs(t)} °C`,
      label,
      level: this.blizzard > 0 ? 1 : Math.min(1, this.charge),
    };
  }

  dispose(): void {
    const { gl } = this;
    this.liquid.dispose();
    this.floaters.dispose();
    this.splashes.dispose();
    this.mix.dispose();
    this.back.dispose();
    this.bits.dispose();
    deleteTarget(gl, this.noise);
    gl.deleteTexture(this.atlas.tex);
    gl.deleteVertexArray(this.vao);
    [this.scene, this.body, this.bit, this.glass].forEach((p) => gl.deleteProgram(p.handle));
  }
}

export const ice: WorldDef = {
  id: 'ice',
  name: 'Ice',
  accent: '#7cc8f0',
  tapHint: 'Tap to break through',
  pours: ['lava', 'sand', 'leaves'],
  description: 'A cold sea at dusk with icebergs behind it, and letters carved from ice floating in it',
  async create(gl) {
    await document.fonts.load(`100px ${FONT}`, WORD);
    return new IceWorld(gl, buildAtlas(gl, wordShapes(WORD), FONT));
  },
};
