import { Backdrop } from '../../engine/backdrop';
import { BODY_VS, Floaters, wordShapes } from '../../engine/floaters';
import { bakeFoliage } from '../../engine/foliage';
import {
  type GL, type Program, type Target, FULLSCREEN_VS, QuadBatch, bindTarget, bindTexture, createProgram,
  deleteTarget,
} from '../../engine/gl';
import { L, L_STRIDE, Leaves } from '../../engine/leaves';
import { Mix } from '../../engine/mix';
import { bakeNoise } from '../../engine/noise';
import { P, P_STRIDE, Particles } from '../../engine/particles';
import { type Atlas, buildAtlas } from '../../engine/shapes';
import { LiquidSurface } from '../../engine/surface';
import {
  type Frame, type Matter, type Motion, type Status, type World, type WorldDef, VIEW_HEIGHT,
} from '../../engine/world';
import { Birds } from './birds';
import { Boughs } from './boughs';
import {
  BIRD_FS, BIRD_VS, BODY_FS, FLY_FS, FLY_VS, FRINGE_FS, SCENE_FS, WOOD_FS,
} from './shaders';

const FONT = '"Dela Gothic One"';
const WORD = 'FOREST';
const REST = 4.0;
const GRAVITY = 24;
/** Kinds of drifting light: a seed in the sun, or a firefly. */
const MOTE = 0;
const FIREFLY = 1;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** In this world the ground's free channels hold looseness (a) and fallen leaves (b). */
class ForestWorld implements World {
  readonly post = {
    bloom: 0.13, haze: 0, exposure: 1.0, rays: { x: 0.66, y: (REST + 3.3) / VIEW_HEIGHT, strength: 0.42 }, saturation: 1.1, contrast: 1.4,
  };
  readonly surface: { tex: WebGLTexture; rest: number };
  private ground: LiquidSurface;
  private floaters: Floaters;
  private leaves: Leaves;
  private birds = new Birds();
  private lights = new Particles(110);
  private friction = new Float32Array(0);
  private grip = new Float32Array(0);
  private hold = new Float32Array(0);
  private width = 0;
  private time = 0;
  private quiet = 0;
  private nerves = 0;
  /** 0 is a gold afternoon, 1 is nightfall. Evening comes on while it's quiet. */
  private dusk = 0.12;
  /** Leaves left on the trees. */
  private canopy = 1;
  private grown = 0.45;
  /** Builds up as you shake. At 1 a gale strips the trees. */
  private charge = 0;
  private blowing = 0;
  private gale = 0;
  private gust = 0;
  /** Two whirlwinds that wander about in the gale: x, y, direction. */
  private whirl = [[0, 0, 1], [0, 0, -1]];

  private boughs: Boughs;
  private wood: Backdrop;
  private foliage: WebGLTexture;
  private scene: Program;
  private body: Program;
  private bird: Program;
  private fly: Program;
  private fringe: Program;
  private noise: Target;
  private mix: Mix;
  private light: [number, number, number] = [1, 1, 1];
  private vao: WebGLVertexArrayObject;
  private birdBatch: QuadBatch;
  private flyBatch: QuadBatch;

  constructor(private gl: GL, private atlas: Atlas) {
    this.ground = new LiquidSurface(gl, REST, GRAVITY);
    this.ground.layer = 1.1;
    this.surface = { tex: this.ground.tex, rest: REST };
    this.leaves = new Leaves(gl, 760);
    this.floaters = new Floaters(gl, this.ground, atlas, WORD.length, { letters: 0.14, rocks: 0.4, rise: 0.29 });
    this.boughs = new Boughs(gl);
    this.wood = new Backdrop(gl, WOOD_FS);
    this.scene = createProgram(gl, FULLSCREEN_VS, SCENE_FS);
    this.body = createProgram(gl, BODY_VS, BODY_FS);
    this.bird = createProgram(gl, BIRD_VS, BIRD_FS);
    this.fly = createProgram(gl, FLY_VS, FLY_FS);
    this.fringe = createProgram(gl, FULLSCREEN_VS, FRINGE_FS);
    this.vao = gl.createVertexArray()!;
    this.birdBatch = new QuadBatch(gl, 16, 2);
    this.flyBatch = new QuadBatch(gl, this.lights.capacity, 2);
    this.noise = bakeNoise(gl);
    this.foliage = bakeFoliage(gl);
    this.mix = new Mix(gl, {
      surface: this.ground, bodies: this.floaters.bodies, noise: this.noise, type: 'ground',
      light: this.light, wooden: true, fuel: () => this.ground.b, wind: () => this.gust,
    });
  }

  resize(width: number): void {
    if (Math.abs(width - this.width) < 0.01) return;
    const first = this.width === 0;
    this.width = width;
    const { ground } = this;
    ground.resize(width, 0, 0.5);
    this.friction = new Float32Array(ground.n);
    this.mix.resize();
    this.grip = new Float32Array(ground.n);
    this.hold = new Float32Array(ground.n);
    this.floaters.resize(width);
    this.boughs.resize(width);
    this.birds.resize(width, this.floaters.bodies[0].scale);
    if (!first) return;
    // Rolling ground, with the average kept at the resting height.
    const { h, n, dx } = ground;
    const phase = rand(0, 6);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += h[i] = REST + Math.sin(i * dx * 0.42 + phase) * 0.17 + Math.sin(i * dx * 0.97 + phase * 2) * 0.09;
    for (let i = 0; i < n; i++) h[i] += REST - sum / n;
    for (let i = 0; i < width * 11; i++) {
      const x = rand(0, width);
      this.drop(x, ground.heightAt(x));
      this.leaves.data[(this.leaves.count - 1) * L_STRIDE + L.rest] = rand(0.1, 20);
    }
    for (let i = 0; i < width * 0.7; i++) this.drop(rand(0, width), rand(REST + 1, VIEW_HEIGHT));
    for (let i = 0; i < 30; i++) this.mote();
  }

  step(dt: number, motion: Motion): void {
    const { ground, friction, hold, width, mix } = this;
    const { n, a, b, vx } = ground;
    const { energy } = motion;
    this.time += dt;
    this.quiet = energy > 0.08 ? 0 : this.quiet + dt;
    this.nerves = Math.max(energy, this.nerves - dt * 0.35, this.gale, Math.min(1, mix.burning * 9));
    this.weather(dt, energy);

    const shaken = Math.min(1, energy * 1.5);
    for (let i = 0; i < n; i++) {
      const goal = Math.max(shaken, Math.min(0.5, Math.abs(vx[i]) * 0.35));
      a[i] += (goal - a[i]) * Math.min(1, dt * (goal > a[i] ? 9 : 2.4));
      if (b[i] < 0.5) b[i] += dt * 0.006 * this.canopy;
      b[i] = Math.max(0.08, b[i] - (this.gale * 0.22 + Math.max(0, energy - 0.3) * 0.10) * dt);
      const firm = 1 - a[i];
      friction[i] = 0.12 + 0.75 * firm;
      hold[i] = 70 * firm * firm;
    }
    const { bodies } = this.floaters;
    mix.step(dt, motion.ax, energy);
    this.floaters.sim.ground = mix.footing;
    this.floaters.sim.step(dt, motion.ax * 0.5 * (0.1 + a[n >> 1]), motion.ay * 0.55, 5, this.grip, hold);
    ground.step(dt, motion.ax * 0.36, motion.ay * 0.5, 2.2, 0.4, friction);

    for (const q of bodies) {
      const speed = Math.abs(q.vx) + Math.abs(q.vy) + Math.abs(q.spin);
      // Moss grows back slowly; fire leaves the wood charred (below 0) for a while.
      const goal = q.burn > 0 ? -1 : speed > 1.5 ? Math.min(0, q.heat) : 1;
      q.heat += (goal - q.heat) * dt * (goal < 0 ? 0.6 : goal ? 0.03 : Math.min(1.5, speed * 0.12));
      if (q.impact < 3 || Math.random() > dt * 60) continue;
      this.kick(q.impactX, q.scale * 0.6, q.impact * 0.6, 3);
      this.birds.scare(q.x, q.y, 2.5);
    }

    const { canopy, gale } = this;
    if (Math.random() < dt * width * canopy * (0.10 + energy * 5 + gale * 9)) {
      this.drop(rand(-0.5, width + 0.5), rand(gale > 0.3 ? 6 : 9.4, VIEW_HEIGHT + 0.5));
    }
    this.leaves.step(dt, motion.ax, ground, bodies, this.wind, (x) => {
      const i = ground.index(x);
      for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) b[j] = Math.min(1, b[j] + 0.02);
    }, mix.burning > 0 || mix.hot > 0 ? this.catches : undefined);
    this.birds.step(dt, bodies.slice(0, WORD.length), this.nerves, this.gust);
    this.glow(dt);
  }

  /** Whether a leaf here is close enough to a fire to go up with it. */
  private catches = (x: number, y: number): boolean => {
    const { mix, ground } = this;
    const col = ground.index(x);
    const heat = Math.max(mix.fire[col], mix.melt[col] > 0.02 ? mix.heat[col] : 0);
    if (heat < 0.45 || y > ground.h[col] + mix.melt[col] + 0.2 + heat * 0.4 || Math.random() > 0.05) return false;
    mix.flame(x, y, rand(0.10, 0.22));
    if (Math.random() < 0.4) mix.spark(x, y, rand(-0.6, 0.6), rand(1.5, 3.5), 1.3);
    return true;
  };

  private weather(dt: number, energy: number): void {
    if (this.blowing > 0) {
      this.blowing -= dt;
      this.charge = 0;
      this.canopy = Math.max(0.12, this.canopy - dt * 0.17);
    } else {
      this.charge = Math.max(0, this.charge + (energy > 0.12 ? energy * 0.36 : -0.07) * dt);
      this.canopy += (1 - this.canopy) * dt * 0.035;
      if (this.charge >= 1) this.blowing = 5.4;
    }
    const goal = this.blowing > 0 ? 1 : 0;
    this.gale += (goal - this.gale) * (1 - Math.exp(-dt * (goal ? 1.6 : 0.8)));
    const t = this.time;
    this.gust = Math.sin(t * 0.43) * 0.5 + Math.sin(t * 1.13 + 2) * 0.35 + this.gale * (8 + Math.sin(t * 2.1) * 4);
    this.whirl[0][0] = this.width * (0.5 + 0.42 * Math.sin(t * 0.61));
    this.whirl[0][1] = REST + 2.4 + Math.sin(t * 0.83) * 1.1;
    this.whirl[1][0] = this.width * (0.5 + 0.42 * Math.sin(t * 0.47 + 2.6));
    this.whirl[1][1] = REST + 3.6 + Math.sin(t * 0.71 + 1) * 1.3;

    // Evening falls while nobody disturbs it. A good shake lets the sun back in.
    const late = this.quiet > 6 ? 1 : 0.1;
    this.dusk += (late - this.dusk) * dt * (late > this.dusk ? 0.075 : energy > 0.1 ? 0.6 : 0.10);
    this.grown += ((this.quiet > 3 ? 1 : 0.3) - this.grown) * dt * (energy > 0.3 ? 0.7 : 0.05);
    this.grown = Math.min(1, this.grown + this.mix.soaked * dt * 0.4);
    this.canopy = Math.max(0.12, this.canopy - this.mix.burning * dt * 0.12);
    this.post.rays.strength = 0.42 * (1 - this.dusk * 0.85);
    const { light, dusk } = this;
    light[0] = 1.15 - dusk * 0.93;
    light[1] = 0.88 - dusk * 0.56;
    light[2] = 0.56 - dusk * 0.18;
  }

  /** Air speed at a point: a breeze that comes and goes, plus whirlwinds in a gale. */
  private wind = (x: number, y: number, seed: number, out: Float32Array): void => {
    const low = Math.min(1, Math.max(0.12, (y - REST) * 0.5));
    let u = (this.gust + Math.sin(y * 1.3 + this.time * 0.9) * 0.3) * low;
    let v = Math.sin(x * 0.9 + this.time * 0.7 + seed * 3) * 0.22 * low;
    if (this.gale > 0.05) {
      for (const [cx, cy, way] of this.whirl) {
        const dx = x - cx;
        const dy = y - cy;
        const spin = (this.gale * 21 * way) / (1.2 + dx * dx * 0.35 + dy * dy * 0.45);
        u -= dy * spin;
        v += dx * spin;
      }
      v += this.gale * (2.2 + seed * 3.4);
    }
    out[0] = u;
    out[1] = v;
  };

  private drop(x: number, y: number): void {
    const t = Math.random();
    this.leaves.add(x, y, rand(-0.6, 0.6), rand(-0.8, 0), rand(0.065, 0.125), t * t * 0.5 + t * 0.45);
  }

  /** Sends leaves up off the ground around a point. */
  private kick(x: number, radius: number, power: number, fresh: number): void {
    const { leaves, ground } = this;
    const d = leaves.data;
    for (let i = 0; i < leaves.count; i++) {
      const o = i * L_STRIDE;
      const dx = d[o + L.x] - x;
      const k = 1 - Math.abs(dx) / radius;
      if (d[o + L.rest] <= 0 || k <= 0) continue;
      d[o + L.rest] = 0;
      d[o + L.vx] = dx * 2.5 + rand(-1.5, 1.5);
      d[o + L.vy] = power * (0.35 + k) * rand(0.5, 1.2);
      d[o + L.spin] = rand(-12, 12);
    }
    const col = ground.index(x);
    for (let i = 0; i < fresh; i++) {
      const at = x + rand(-0.5, 0.5) * radius;
      this.drop(at, ground.heightAt(at) + 0.05);
      const o = (leaves.count - 1) * L_STRIDE;
      d[o + L.vx] = rand(-3, 3);
      d[o + L.vy] = power * rand(0.5, 1.25);
    }
    ground.b[col] = Math.max(0.08, ground.b[col] - fresh * 0.01);
  }

  private mote(): void {
    this.lights.add(rand(0, this.width), rand(REST + 0.3, 8), 0, 0, rand(0.010, 0.022), MOTE, rand(4, 11));
  }

  private glow(dt: number): void {
    const { lights, width } = this;
    const d = lights.data;
    let flies = 0;
    for (let i = lights.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      const s = d[o + P.seed];
      const firefly = d[o + P.heat] === FIREFLY;
      if (firefly) flies++;
      const t = this.time * (0.5 + s * 0.6) + s * 60;
      const pace = firefly ? 0.75 + this.nerves * 5 : 0.18;
      const gx = Math.sin(t) * pace + Math.sin(t * 2.3) * pace * 0.6 + this.gust * (firefly ? 0.15 : 0.5);
      const gy = Math.cos(t * 1.31) * pace * 0.7 + (firefly ? (REST + 0.8 + s * 2.6 - d[o + P.y]) * 0.3 : 0.03);
      const k = Math.min(1, dt * 2.5);
      d[o + P.vx] += (gx - d[o + P.vx]) * k;
      d[o + P.vy] += (gy - d[o + P.vy]) * k;
      d[o + P.x] += d[o + P.vx] * dt;
      d[o + P.y] = Math.max(this.ground.heightAt(d[o + P.x]) + 0.12, d[o + P.y] + d[o + P.vy] * dt);
      d[o + P.life] -= firefly && this.nerves < 0.3 && this.dusk > 0.45 ? 0 : dt;
      if (d[o + P.life] <= 0 || d[o + P.x] < -1 || d[o + P.x] > width + 1) lights.remove(i);
    }
    this.flies = flies;
    if (this.dusk > 0.5 && this.nerves < 0.15 && flies < width * 2.4 && Math.random() < dt * width * 0.35) {
      const x = rand(0, width);
      lights.add(x, this.ground.heightAt(x) + 0.15, 0, 0.6, rand(0.030, 0.046), FIREFLY, rand(1, 2.5));
    }
    if (this.dusk < 0.6 && Math.random() < dt * width * 0.22) this.mote();
  }
  private flies = 0;

  render(f: Frame): void {
    const { gl, wood, scene, body, bird, fly, fringe } = this;
    this.ground.upload();
    let low = Infinity;
    let high = 0;
    for (const h of this.ground.h) {
      if (h < low) low = h;
      if (h > high) high = h;
    }
    const shade = this.floaters.shadow(f);
    const back = wood.render(f, (p) => {
      gl.uniform1f(p.u.low, low + f.offsetY - 0.2);
      this.view(p, f);
      bindTexture(gl, 3, this.foliage, p.u.leaves);
    });
    gl.bindVertexArray(this.vao);

    bindTarget(gl, f.target);
    gl.useProgram(scene.handle);
    this.view(scene, f);
    bindTexture(gl, 2, back, scene.u.wood);
    bindTexture(gl, 3, this.foliage, scene.u.leaves);
    bindTexture(gl, 4, shade, scene.u.shade);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(body.handle);
    this.view(body, f);
    bindTexture(gl, 2, this.atlas.tex, body.u.atlas);
    gl.uniform1f(body.u.cells, this.atlas.count);
    this.floaters.draw();

    // Only the strip along the ground needs drawing.
    gl.useProgram(fringe.handle);
    this.view(fringe, f);
    gl.uniform1f(fringe.u.grown, this.grown);
    const px = f.target.h / f.height;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, Math.max(0, Math.floor((low + f.offsetY - 0.2) * px)), f.target.w, Math.ceil((high - low + 1.2) * px));
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);

    this.mix.drawGround(f);
    this.leaves.draw(f, 1.15 - this.dusk * 0.81);
    this.drawBirds(f, bird);
    this.boughs.draw(f, 1.0 - this.dusk * 0.78, this.canopy, this.gust);
    this.mix.drawAir(f);

    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(fly.handle);
    gl.uniform2f(fly.u.view, f.width, f.height);
    gl.uniform2f(fly.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(fly.u.pixel, f.height / f.target.h);
    const from = this.lights.data;
    const to = this.flyBatch.data;
    for (let i = 0; i < this.lights.count; i++) {
      const o = i * P_STRIDE;
      const s = from[o + P.seed];
      const kind = from[o + P.heat];
      // Fireflies flash and fade; seeds just catch the sun.
      const beat = Math.max(0, Math.sin(this.time * (1.1 + s) + s * 50)) ** 2;
      to[o] = from[o + P.x];
      to[o + 1] = from[o + P.y];
      to[o + 4] = from[o + P.size];
      to[o + 5] = kind === FIREFLY
        ? (0.12 + beat) * Math.min(1, from[o + P.life]) * Math.min(1, this.dusk * 1.6)
        : (0.4 + 0.6 * Math.sin(this.time * 0.8 + s * 30) ** 2) * Math.min(1, from[o + P.life] * 0.7) * (1 - this.dusk);
      to[o + 6] = kind;
    }
    this.flyBatch.count = this.lights.count;
    this.flyBatch.draw();
  }

  private drawBirds(f: Frame, bird: Program): void {
    const { gl, birds, birdBatch } = this;
    const to = birdBatch.data;
    let p = 0;
    for (const b of birds.flock) {
      if (b.mood === 'away') continue;
      to[p++] = b.x;
      to[p++] = b.y;
      to[p++] = b.beat;
      to[p++] = b.open;
      to[p++] = b.size;
      to[p++] = b.face;
      to[p++] = Math.max(-0.5, Math.min(0.7, Math.atan2(b.vy, Math.abs(b.vx) + 1.5))) * b.open;
      to[p++] = b.seed;
    }
    gl.useProgram(bird.handle);
    gl.uniform2f(bird.u.view, f.width, f.height);
    gl.uniform2f(bird.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(bird.u.dusk, this.dusk);
    birdBatch.count = p / 8;
    birdBatch.draw();
  }

  private view(p: Program, f: Frame): void {
    const { gl } = this;
    gl.uniform2f(p.u.view, f.width, f.height);
    gl.uniform2f(p.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(p.u.rest, REST);
    gl.uniform1f(p.u.time, this.time % 3600);
    gl.uniform1f(p.u.dusk, this.dusk);
    gl.uniform1f(p.u.gale, this.gale);
    gl.uniform1f(p.u.canopy, 1 - this.canopy);
    bindTexture(gl, 0, this.ground.tex, p.u.surf);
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
    const { ground } = this;
    x = Math.max(0.2, Math.min(this.width - 0.2, x));
    this.kick(x, 1.5, 7.5, 26);
    this.birds.scare(x, ground.heightAt(x), 4);
    for (let i = ground.index(x - 0.9), e = ground.index(x + 0.9); i <= e; i++) ground.a[i] = 0.9;
    for (const b of this.floaters.bodies) {
      const d = Math.abs(b.x - x);
      if (d > 1.6 || b.wet < 0.04) continue;
      b.vy += (1.6 - d) * 5;
      b.spin += (b.x < x ? 1 : -1) * 1.2;
    }
  }

  pour(kind: Matter, x: number, y: number, dt: number): void {
    this.mix.pour(kind, x, y, dt);
  }

  status(): Status {
    const { perched } = this.birds;
    const label =
      this.blowing > 0 ? 'Gale' :
      this.charge > 0.6 ? 'Wind rising' :
      this.mix.burning > 0.03 ? 'On fire' :
      this.mix.hot > 0.05 ? 'Smouldering' :
      this.mix.soaked > 0.08 ? 'After the rain' :
      this.nerves > 0.25 ? 'Startled' :
      this.flies > 4 ? 'Fireflies out' :
      this.dusk > 0.45 ? 'Getting dark' :
      this.canopy < 0.6 ? 'Bare branches' :
      perched > 2 ? 'Birds settling' : 'Leaves falling';
    return {
      value: `${perched} ${perched === 1 ? 'bird' : 'birds'}`,
      label,
      level: this.blowing > 0 ? 1 : Math.min(1, this.charge),
    };
  }

  dispose(): void {
    const { gl } = this;
    this.ground.dispose();
    this.floaters.dispose();
    this.mix.dispose();
    this.boughs.dispose();
    [this.leaves, this.birdBatch, this.flyBatch].forEach((b) => b.dispose());
    deleteTarget(gl, this.noise);
    this.wood.dispose();
    gl.deleteTexture(this.foliage);
    gl.deleteTexture(this.atlas.tex);
    gl.deleteVertexArray(this.vao);
    [this.scene, this.body, this.bird, this.fly, this.fringe].forEach((p) => gl.deleteProgram(p.handle));
  }
}

export const forest: WorldDef = {
  id: 'forest',
  name: 'Forest',
  accent: '#c9d458',
  tapHint: 'Tap to kick up the leaves',
  pours: ['water', 'lava', 'sand'],
  description: 'An autumn wood in low sun, with birds perching on wooden letters among the fallen leaves',
  async create(gl) {
    await document.fonts.load(`100px ${FONT}`, WORD);
    return new ForestWorld(gl, buildAtlas(gl, wordShapes(WORD), FONT));
  },
};
