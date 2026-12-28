import type { Body } from '../bodies';
import { type GL, type Program, type Target, FULLSCREEN_VS, QuadBatch, bindTarget, bindTexture, createProgram, createTarget, deleteTarget, setSampling } from '../gl';
import { Leaves } from '../leaves';
import { P, P_STRIDE, Particles } from '../particles';
import { GOO_VS, runOff } from '../splashes';
import { type LiquidSurface, stretch } from '../surface';
import { type Frame, type Matter, VIEW_HEIGHT } from '../world';
import { AIR_FS, GOO_FS, GROUND_FS, PUFF, PUFF_FS, PUFF_VS } from './shaders';

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** How a world takes part in the mixing. */
export interface Host {
  surface: LiquidSurface;
  bodies: Body[];
  noise: Target;
  /** `sea`: things sink and pile up on the bottom. `ground`: they pile up on top. `melt`: it swallows them. */
  type: 'sea' | 'ground' | 'melt';
  /** Colour of the daylight, for lighting whatever was added. */
  light: [number, number, number];
  /** Set where things can burn: dry leaves per column, 0..1. */
  fuel?: () => Float32Array;
  /** Whether the letters burn. */
  wooden?: boolean;
  /** Something met the surface. Return true if the world swallowed it. */
  touch?(kind: Matter, col: number, r: number, speed: number): boolean;
  /** Air speed, for steam, smoke and loose leaves. */
  wind?: () => number;
}

/** Below this, lava is stone. */
const SET = 0.34;
const SWEEPS = 4;
/** Average depth of added material a world puts up with before it starts to sink away. */
const ROOM = { sea: 2.3, ground: 0.9, melt: 0 };

/**
 * Everything that has been poured in from another world, and what it turns
 * into. Added material is kept per column in layers (stone, sand, molten lava,
 * water), lined up with the world's own surface.
 */
export class Mix {
  rock = new Float32Array(0);
  sand = new Float32Array(0);
  melt = new Float32Array(0);
  /** Water standing on the ground. */
  pool = new Float32Array(0);
  /** 0 cold, 1 freshly poured. */
  heat = new Float32Array(0);
  /** How much of the stone is glass. */
  glass = new Float32Array(0);
  /** Water soaked into the ground. */
  wet = new Float32Array(0);
  /** Plants that have come up because of it. */
  green = new Float32Array(0);
  fire = new Float32Array(0);

  /** Overall readings, 0..1, for the world to react to and report. */
  hot = 0;
  burning = 0;
  soaked = 0;
  grown = 0;
  steaming = 0;
  /** How far the highest point stands out of the water. */
  island = 0;

  private solid = new Float32Array(0);
  private ground = new Float32Array(0);
  private stream = new Float32Array(0);
  private lava = new Particles(380);
  private water = new Particles(380);
  private grains = new Particles(900);
  private puffs = new Particles(420);
  private bits = new Particles(420);
  private leaves: Leaves | null = null;
  private owed = 0;
  private idle = 0;
  /** Nothing has been added yet, so there's nothing to simulate or draw. */
  private empty = true;
  private n = 0;

  private groundPass: Program;
  private airPass: Program;
  private goo: Program;
  private puff: Program;
  private gooTarget: Target | null = null;
  private tex: WebGLTexture;
  private pixels = new Float32Array(0);
  private vao: WebGLVertexArrayObject;
  private drops: QuadBatch;
  private sprites: QuadBatch;

  constructor(private gl: GL, private host: Host) {
    this.groundPass = createProgram(gl, FULLSCREEN_VS, GROUND_FS);
    this.airPass = createProgram(gl, FULLSCREEN_VS, AIR_FS);
    this.goo = createProgram(gl, GOO_VS, GOO_FS);
    this.puff = createProgram(gl, PUFF_VS, PUFF_FS);
    this.tex = gl.createTexture()!;
    this.vao = gl.createVertexArray()!;
    this.drops = new QuadBatch(gl, this.lava.capacity, 2);
    this.sprites = new QuadBatch(gl, this.grains.capacity + this.puffs.capacity + this.bits.capacity, 2);
  }

  /** Call after the world's surface has been resized. */
  resize(): void {
    const n = (this.n = this.host.surface.n);
    for (const k of ['rock', 'sand', 'melt', 'pool', 'heat', 'glass', 'wet', 'green', 'fire'] as const) {
      this[k] = stretch(this[k], n, 0);
    }
    this.solid = new Float32Array(n);
    this.ground = new Float32Array(n);
    this.stream = new Float32Array(n + 1);
    this.pixels = new Float32Array(n * 8);
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, n, 2, 0, gl.RGBA, gl.FLOAT, null);
    setSampling(gl, gl.LINEAR, gl.CLAMP_TO_EDGE);
  }

  /** Solid height at each column where added stone will hold something up, or null. */
  get footing(): Float32Array | null {
    return this.empty ? null : this.ground;
  }

  /* ---- pouring ---- */

  pour(kind: Matter, x: number, y: number, dt: number): void {
    const { surface } = this.host;
    this.empty = false;
    this.idle = 0;
    x = Math.max(0.3, Math.min(surface.width - 0.3, x));
    y = Math.max(this.top(surface.index(x)) + 0.9, Math.min(VIEW_HEIGHT - 0.3, y));
    // Smaller drops on a small screen, to match the letters.
    const k = Math.min(1, 0.5 + surface.width / 24);
    this.owed += dt * { lava: 44, water: 95, sand: 290, leaves: 26 }[kind];
    for (; this.owed >= 1; this.owed--) {
      const s = rand(-1, 1);
      if (kind === 'lava') this.lava.add(x + s * 0.10, y, s * 0.35, rand(-3.4, -2.2), rand(0.09, 0.16) * k, rand(0.95, 1.1), 9);
      else if (kind === 'water') this.water.add(x + s * 0.12, y, s * 0.5, rand(-4.2, -2.6), rand(0.055, 0.10) * k, 1, 9);
      else if (kind === 'sand') this.grains.add(x + s * s * s * 0.16, y, s * 0.42, rand(-3.4, -2), rand(0.013, 0.027), PUFF.grain, 9);
      else {
        this.leaves ??= new Leaves(this.gl, 340);
        this.leaves.add(x + s * 0.4, y, rand(-1.6, 1.6), rand(-1.4, 0.4), rand(0.075, 0.135), Math.random() ** 1.5);
      }
    }
  }

  /** Top of everything in a column, in world units. */
  private top(i: number): number {
    const s = this.host.surface;
    const floor = this.host.type === 'sea' ? 0 : s.h[i];
    return Math.max(s.h[i], floor + this.rock[i] + this.sand[i] + this.melt[i] + this.pool[i]);
  }

  private bank(kind: 'melt' | 'sand' | 'pool', col: number, area: number, heat = 0): void {
    const to = this[kind];
    const lo = Math.max(0, col - 1);
    const hi = Math.min(this.n - 1, col + 1);
    const each = area / this.host.surface.dx / (hi - lo + 1);
    for (let i = lo; i <= hi; i++) {
      if (kind === 'melt') this.heat[i] = (this.heat[i] * (to[i] + 0.02) + heat * each) / (to[i] + 0.02 + each);
      to[i] += each;
    }
  }

  /* ---- step ---- */

  step(dt: number, ax: number, energy: number): void {
    if (this.empty) return;
    this.idle += dt;
    this.dropLava(dt, ax);
    this.dropWater(dt, ax);
    this.dropSand(dt, ax);
    if (this.host.type !== 'melt') {
      this.cool(dt);
      this.creep(dt, energy);
      this.spread(dt, ax);
      this.sink(dt);
      this.burn(dt);
      this.settle();
    } else {
      for (let i = 0; i < this.n; i++) this.glass[i] = Math.max(0, this.glass[i] - (0.022 + energy * 0.9) * dt);
    }
    this.scorch(dt);
    this.drift(dt);
    this.dropLeaves(dt, ax);
    this.steaming = Math.max(0, this.steaming - dt * 0.7);
  }

  private dropLava(dt: number, ax: number): void {
    const { surface, bodies, type, touch, wooden } = this.host;
    const d = this.lava.data;
    for (let i = this.lava.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      const r = d[o + P.size];
      const x = d[o + P.x];
      const col = surface.index(x);
      const y = d[o + P.y];
      const under = type === 'sea' && y < surface.h[col] && surface.h[col] - surface.bed[col] > 0.05;
      if (under) {
        // Sinking: slow, cooling, and wrapped in steam.
        const k = Math.min(1, dt * 5);
        d[o + P.vx] += (surface.vx[col] * 0.6 + (d[o + P.seed] - 0.5) * 0.9 - d[o + P.vx]) * k;
        d[o + P.vy] += (-2.3 - r * 5 - d[o + P.vy]) * k;
        d[o + P.heat] = Math.max(0.4, d[o + P.heat] - dt * 0.17);
        if (Math.random() < dt * 9) this.fizz(x, y);
      } else {
        d[o + P.vx] += ax * 0.2 * dt;
        d[o + P.vy] -= 19 * dt;
      }
      const next = y + d[o + P.vy] * dt;
      d[o + P.x] = Math.max(0.05, Math.min(surface.width - 0.05, x + d[o + P.vx] * dt));
      d[o + P.y] = next;
      const hit = runOff(d, o, bodies);
      if (hit) {
        if (wooden) hit.burn = Math.min(1.4, hit.burn + r * 1.2);
        else if (type === 'sea' && !under && Math.random() < 0.10) this.steam(x, y, 1);
        else if (type === 'sea') hit.heat = Math.max(0, hit.heat - r * 1.5);
        hit.soak = Math.max(0, hit.soak - r);
        // It sets and crumbles if it can't run off.
        d[o + P.life] -= dt * 5;
      }
      if (type === 'sea' && y >= surface.h[col] && next < surface.h[col] && surface.h[col] - surface.bed[col] > 0.05) {
        // Meets the water with a bang.
        touch?.('lava', col, r, -d[o + P.vy]);
        this.steam(x, surface.h[col], 3);
        this.steaming = Math.min(1, this.steaming + r * 0.6);
        surface.impulse(x, 0.25, d[o + P.vy] * r * 0.16);
        if (Math.random() < 0.5) this.spark(x, surface.h[col], rand(-3, 3), rand(3, 8), 1);
      }
      const floor = this.top0(col);
      const landed = next < floor + r * 0.4 && d[o + P.vy] < 0;
      if (landed) {
        if (!touch?.('lava', col, r, -d[o + P.vy]) || type === 'sea') this.bank('melt', col, Math.PI * r * r * (type === 'sea' ? 1.5 : 0.6), d[o + P.heat]);
        if (!under && Math.random() < 0.35) this.spark(x, floor, rand(-2.5, 2.5), rand(1, 5), 1);
      }
      if (landed || (d[o + P.life] -= dt) <= 0) this.lava.remove(i);
    }
  }

  /** Top of what's solid or molten, ignoring water. */
  private top0(i: number): number {
    const { type, surface } = this.host;
    return (type === 'sea' ? 0 : surface.h[i]) + this.rock[i] + this.sand[i] + this.melt[i];
  }

  private dropWater(dt: number, ax: number): void {
    const { surface, bodies, touch } = this.host;
    const d = this.water.data;
    for (let i = this.water.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      const r = d[o + P.size];
      d[o + P.vx] += ax * 0.25 * dt;
      d[o + P.vy] -= 19 * dt;
      const x = (d[o + P.x] = Math.max(0.05, Math.min(surface.width - 0.05, d[o + P.x] + d[o + P.vx] * dt)));
      d[o + P.y] += d[o + P.vy] * dt;
      const hit = runOff(d, o, bodies);
      if (hit) {
        if (hit.burn > 0) {
          hit.burn = Math.max(0, hit.burn - r * 2.5);
          this.steam(x, d[o + P.y], 1);
        }
        hit.soak = Math.min(1, hit.soak + r * 0.25);
      }
      const col = surface.index(x);
      const floor = this.top0(col) + this.pool[col];
      const landed = d[o + P.y] < floor + r * 0.3 && d[o + P.vy] < 0;
      if (landed) {
        const speed = -d[o + P.vy];
        if (!touch?.('water', col, r, speed)) {
          this.bank('pool', col, Math.PI * r * r * 0.8);
          this.stream[col] -= speed * r * 0.015;
          this.stream[col + 1] += speed * r * 0.015;
          if (this.fire[col] > 0.05 && Math.random() < 0.4) this.steam(x, floor, 1);
          for (let j = Math.max(0, col - 3), e = Math.min(this.n - 1, col + 3); j <= e; j++) this.fire[j] *= 0.9;
          // A little of it bounces.
          if (speed > 5 && r > 0.075 && Math.random() < 0.55) {
            this.water.add(x, floor + 0.06, rand(-2.4, 2.4), speed * rand(0.12, 0.34), r * 0.42, 1, 3);
          }
        } else if (Math.random() < 0.55) this.steam(x, floor, 1);
      }
      if (landed || (d[o + P.life] -= dt) <= 0) this.water.remove(i);
    }
  }

  private dropSand(dt: number, ax: number): void {
    const { surface, type, touch, bodies } = this.host;
    const d = this.grains.data;
    const wind = this.host.wind?.() ?? 0;
    for (let i = this.grains.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      const x = d[o + P.x];
      const col = surface.index(x);
      const under = type === 'sea' && d[o + P.y] < surface.h[col];
      if (under) {
        const k = Math.min(1, dt * 7);
        const s = d[o + P.seed];
        d[o + P.vx] += (surface.vx[col] * 0.8 + Math.sin(s * 40 + d[o + P.y] * 2.5) * 0.55 - d[o + P.vx]) * k;
        d[o + P.vy] += (-1.5 - s * 0.8 - d[o + P.vy]) * k;
      } else {
        d[o + P.vx] += (ax * 0.12 + wind * 0.2) * dt;
        d[o + P.vy] -= 15 * dt;
      }
      d[o + P.x] = Math.max(0.02, Math.min(surface.width - 0.02, x + d[o + P.vx] * dt));
      d[o + P.y] += d[o + P.vy] * dt;
      if (i % 3 === 0) runOff(d, o, bodies);
      const floor = this.top0(col);
      const landed = d[o + P.y] < floor && d[o + P.vy] < 0;
      if (landed && !touch?.('sand', col, d[o + P.size], -d[o + P.vy])) {
        this.bank('sand', col, 0.0052);
        this.fire[col] *= 0.94;
      }
      if (landed || (d[o + P.life] -= dt) <= 0) this.grains.remove(i);
    }
  }

  private dropLeaves(dt: number, ax: number): void {
    const { leaves, host } = this;
    if (!leaves || leaves.count === 0) return;
    const { surface, type } = host;
    const wind = host.wind?.() ?? 0;
    leaves.step(dt, ax, surface, host.bodies, (x, y, seed, out) => {
      const high = Math.min(1, Math.max(0.1, (y - surface.rest) * 0.6));
      out[0] = (wind + Math.sin(y * 1.4 + x * 0.3) * 0.5) * high;
      out[1] = Math.sin(x * 1.1 + seed * 6) * 0.25 * high;
    }, () => {}, (x, y) => {
      const col = surface.index(x);
      const near = y < this.top0(col) + 0.35;
      const lit = type === 'melt' ? y < surface.h[col] + 0.12 : near && (this.fire[col] > 0.4 || (this.melt[col] > 0.02 && this.heat[col] > 0.45));
      if (!lit) return false;
      host.touch?.('leaves', col, 0.1, 0);
      for (let k = 0; k < 4; k++) this.flame(x + rand(-0.1, 0.1), y + 0.05, rand(0.10, 0.2));
      for (let k = 0; k < 2; k++) this.spark(x, y, rand(-0.8, 0.8), rand(1, 3.2), 1);
      if (Math.random() < 0.3) this.smoke(x, y + 0.3);
      return true;
    });
  }

  /** Lava loses heat to the air, faster to water, and turns to stone (or glass, on sand). */
  private cool(dt: number): void {
    const { surface, type, touch } = this.host;
    const { rock, sand, melt, pool, heat, glass, n } = this;
    let hot = 0;
    for (let i = 0; i < n; i++) {
      if (heat[i] <= 0.001 && melt[i] <= 0) continue;
      const thick = melt[i];
      const base = type === 'sea' ? 0 : surface.h[i];
      const drowned = type === 'sea' && base + rock[i] + sand[i] + thick < surface.h[i] - 0.02;
      let loss = (drowned ? 0.26 : 0.050) / (0.35 + thick * 1.1);
      if (pool[i] > 0.004 && heat[i] > 0.2) {
        // Water on hot stone goes straight to steam.
        const boil = Math.min(pool[i], dt * (0.35 + heat[i]));
        pool[i] -= boil;
        loss += (boil / dt) * 0.55;
        this.steaming = Math.min(1, this.steaming + boil * 0.8);
        if (Math.random() < dt * 9) this.steam(i * surface.dx, base + rock[i] + sand[i] + thick, 1);
      }
      heat[i] = Math.max(0, heat[i] - loss * dt);
      hot += heat[i] * Math.min(1, thick * 3);
      if (drowned && heat[i] > SET) {
        // The sea above it simmers.
        if (Math.random() < dt * surface.dx * 9 * heat[i]) this.fizz(i * surface.dx, rock[i] + sand[i] + thick);
        if (Math.random() < dt * surface.dx * 5 * heat[i]) {
          this.steam(i * surface.dx, surface.h[i], 1);
          touch?.('lava', i, 0.03, 0);
        }
      }
      if (heat[i] < SET && thick > 0) {
        const set = thick < 0.004 ? thick : thick * Math.min(1, dt * 2.6);
        const sandy = Math.min(1, sand[i] * 6 + (type === 'ground' && !this.host.wooden ? 0.8 : 0));
        glass[i] += ((sandy - glass[i]) * set) / (rock[i] + set + 0.02);
        // Sand it lay on is fused into the stone.
        const fused = Math.min(sand[i], set * 0.5);
        sand[i] -= fused;
        melt[i] -= set;
        rock[i] += set + fused;
      }
    }
    this.hot = Math.min(1, (hot * surface.dx) / 5);
  }

  /** Molten rock oozes, sand slides, and stone breaks if it's piled too steep. */
  private creep(dt: number, energy: number): void {
    const { surface, type } = this.host;
    const { rock, sand, melt, heat, solid, n } = this;
    const { dx, h } = surface;
    for (let i = 0; i < n; i++) solid[i] = (type === 'sea' ? 0 : h[i]) + rock[i] + sand[i];
    const slip = Math.max(0.2, 0.62 - energy * 0.4) * dx;
    const steep = Math.max(0.7, (type === 'sea' ? 1.15 : 1.7) - energy * 0.9) * dx;
    // A few sweeps, back and forth, so a steady pour can't outrun the slide.
    for (let k = 0; k < SWEEPS; k++) {
      for (let j = 1; j < n; j++) {
        const i = k % 2 ? n - j : j;
        const l = i - 1;
        let d = solid[l] - solid[i];
        // Uneven grip, so a pile never settles into a perfect triangle.
        const over = Math.abs(d) - slip * (0.72 + 0.26 * Math.sin(i * 0.37) + 0.2 * Math.sin(i * 0.91 + solid[l] * 2));
        if (over > 0) {
          const from = d > 0 ? l : i;
          const to = d > 0 ? i : l;
          let move = Math.min(sand[from], over * 0.35);
          sand[from] -= move;
          sand[to] += move;
          if (move < over * 0.1 && Math.abs(d) > steep) {
            const chunk = Math.min(rock[from], (Math.abs(d) - steep) * 0.2);
            rock[from] -= chunk;
            rock[to] += chunk;
            move += chunk;
          }
          solid[from] -= move;
          solid[to] += move;
        }
        d = solid[l] + melt[l] - solid[i] - melt[i];
        const from = d > 0 ? l : i;
        const deep = melt[from];
        if (deep < 0.004) continue;
        // Thin or cool lava barely moves; a deep, hot flow runs.
        const runny = Math.max(0, heat[from] - 0.28);
        const flow = Math.min(deep * 0.35, Math.abs(d) * 0.4, (Math.abs(d) / dx) * runny * (0.25 + deep * deep * 30) * dt);
        const to = d > 0 ? i : l;
        heat[to] = (heat[to] * (melt[to] + 0.004) + heat[from] * flow) / (melt[to] + 0.004 + flow);
        melt[from] -= flow;
        melt[to] += flow;
      }
    }
  }

  /** Water on the ground runs downhill, gathers in hollows, soaks in, and brings up plants. */
  private spread(dt: number, ax: number): void {
    const { surface, type } = this.host;
    if (type !== 'ground') return;
    const { pool, wet, green, solid, melt, heat, stream, fire, n } = this;
    const { dx } = surface;
    let soaked = 0;
    let grown = 0;
    let before = 0;
    for (let i = 1; i < n; i++) {
      const l = i - 1;
      // Smooth the flow a little, or it breaks up into spikes one column wide.
      const calm = stream[i] + (before + stream[i + 1] - 2 * stream[i]) * 0.2;
      before = stream[i];
      const a = solid[l] + melt[l];
      const b = solid[i] + melt[i];
      const depth = Math.max(0, Math.max(a + pool[l], b + pool[i]) - Math.max(a, b));
      // A thin film clings to the ground; deep water runs freely.
      const keep = Math.exp(-dt * (1.2 + 0.3 / (depth + 0.03)));
      const f = (calm + ((22 * (a + pool[l] - b - pool[i])) / dx + ax * 0.4) * Math.min(depth, 0.7) * dt) * keep;
      const give = (pool[f > 0 ? l : i] * dx * 0.45) / dt;
      stream[i] = Math.max(-give, Math.min(give, f));
    }
    stream[0] = stream[n] = 0;
    // Work out every flow before moving any water, or it would race off one way.
    for (let i = 0; i < n; i++) pool[i] = Math.max(0, pool[i] + ((stream[i] - stream[i + 1]) * dt) / dx);
    for (let i = 0; i < n; i++) {
      if (pool[i] > 0) {
        const soak = Math.min(pool[i], dt * (0.012 + 0.075 * (1 - wet[i])));
        pool[i] -= soak;
        wet[i] = Math.min(1, wet[i] + soak * 4);
      }
      const l = i > 0 ? i - 1 : 0;
      const r = i < n - 1 ? i + 1 : i;
      wet[i] = Math.max(0, wet[i] + ((wet[l] + wet[r] - 2 * wet[i]) * 1.4 - 0.012) * dt);
      const cooked = heat[i] > 0.15 || this.rock[i] > 0.05 || fire[i] > 0.2;
      green[i] = Math.min(1, Math.max(0, green[i] + (cooked ? -0.9 : wet[i] > 0.25 ? 0.13 * wet[i] : -0.016) * dt));
      soaked += wet[i];
      grown += green[i];
    }
    this.soaked = soaked / n;
    this.grown = grown / n;
  }

  /** The world slowly swallows what was added, faster if there's a lot of it. */
  private sink(dt: number): void {
    const { rock, sand, melt, n, host } = this;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += rock[i] + sand[i] + melt[i];
    const spare = sum / n - ROOM[host.type];
    const rate = (spare > 0 ? spare * 1.6 : 0) + (this.idle > 25 ? 0.022 : 0);
    if (rate <= 0) return;
    const keep = 1 - Math.min(0.1, rate * dt);
    for (let i = 0; i < n; i++) {
      rock[i] = rock[i] < 0.002 ? 0 : rock[i] * keep;
      sand[i] = sand[i] < 0.002 ? 0 : sand[i] * keep;
      if (spare > 0) melt[i] *= keep;
    }
  }

  private burn(dt: number): void {
    const fuel = this.host.fuel?.();
    if (!fuel) return;
    const { fire, melt, heat, wet, pool, sand, n } = this;
    const { dx } = this.host.surface;
    let sum = 0;
    let prev = fire[0];
    for (let i = 0; i < n; i++) {
      const cur = fire[i];
      const next = i < n - 1 ? fire[i + 1] : cur;
      const damp = Math.min(1, wet[i] * 1.6 + pool[i] * 20 + sand[i] * 12);
      const food = Math.max(0, fuel[i] - 0.1);
      let f = cur;
      if (melt[i] > 0.01 && heat[i] > 0.42) f += dt * 1.5 * (1 - damp);
      // It creeps to its neighbours and feeds on what's there.
      const near = Math.max(prev, next);
      if (near > 0.45 && food > 0.03) f += near * dt * 2.1 * (1 - damp);
      f += (food > 0.02 ? 0.55 * f * (1 - f) : -0.75 * f) * dt - f * damp * 3.5 * dt;
      f = Math.min(1, Math.max(0, f - 0.01 * dt));
      fuel[i] -= food * f * 0.16 * dt;
      fire[i] = f;
      prev = cur;
      sum += f;
      if (f > 0.12 && Math.random() < f * dt * dx * 34) this.flame((i + Math.random()) * dx, this.top0(i), rand(0.3, 0.62) * (0.4 + f * 0.7));
      if (f > 0.3 && Math.random() < f * dt * dx * 1.6) this.smoke(i * dx, this.top0(i) + 0.7);
      if (f > 0.3 && Math.random() < f * dt * dx * 5) this.spark(i * dx, this.top0(i) + 0.2, rand(-0.6, 0.6), rand(1.2, 3.6), 1);
    }
    this.burning = sum / n;
  }

  /** Letters that have caught fire. */
  private scorch(dt: number): void {
    if (!this.host.wooden) return;
    const { surface, bodies } = this.host;
    for (const b of bodies) {
      const col = surface.index(b.x);
      if (this.fire[col] > 0.55 && b.burn < 0.6) b.burn += dt * 0.22;
      if (b.burn <= 0) continue;
      b.burn = Math.max(0, b.burn - dt * (0.13 + this.wet[col] * 0.5));
      if (Math.random() > dt * b.scale * 24 * Math.min(1, b.burn * 1.5)) continue;
      const i = (Math.random() * b.share.length) | 0;
      const r = b.shape.circles[i * 3 + 2] * b.scale;
      this.flame(b.points[i * 2] + rand(-r, r) * 0.7, b.points[i * 2 + 1] + r * 0.6, rand(0.14, 0.36));
      if (Math.random() < 0.08) this.smoke(b.x, b.y + 0.8);
      if (Math.random() < 0.2) this.spark(b.points[i * 2], b.points[i * 2 + 1] + r, rand(-0.7, 0.7), rand(1, 3), 1);
    }
  }

  /** Hands the new shape of the ground back to the world. */
  private settle(): void {
    const { surface, type } = this.host;
    const { rock, sand, melt, ground, n } = this;
    let island = 0;
    let sea = 0;
    let open = 0;
    for (let i = 0; i < n; i++) {
      if (type === 'sea') {
        const want = rock[i] + sand[i] + melt[i];
        const by = want - surface.bed[i];
        if (by !== 0) surface.raise(i, by);
        ground[i] = want;
        if (surface.h[i] - want > 0.05) {
          sea += surface.h[i];
          open++;
        }
        island = Math.max(island, want);
      } else {
        ground[i] = rock[i] > 0.05 ? surface.h[i] + sand[i] + rock[i] : 0;
      }
    }
    if (type !== 'sea') return;
    this.island = open ? island - sea / open : 1;
    // The tide takes away what the new land has displaced, a little at a time.
    let level = 0;
    for (let i = 0; i < n; i++) level += Math.max(0, surface.h[i] - surface.bed[i]) + Math.min(surface.bed[i], surface.rest);
    const high = level / n - surface.rest;
    if (Math.abs(high) > 0.02) {
      const by = Math.max(-0.002, Math.min(0.002, high * 0.004));
      for (let i = 0; i < n; i++) if (surface.h[i] - surface.bed[i] > 0.1) surface.h[i] -= by;
    }
  }

  /* ---- things in the air ---- */

  steam(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.empty = false;
      if (this.puffs.count > 150) return;
      this.puffs.add(x + rand(-0.2, 0.2), y + rand(0, 0.15), rand(-0.6, 0.6), rand(0.8, 2.6), rand(0.14, 0.34), PUFF.steam, rand(1.2, 2.8));
    }
  }

  private smoke(x: number, y: number): void {
    if (this.puffs.count > 150) return;
    this.puffs.add(x, y, rand(-0.3, 0.3), rand(0.8, 1.6), rand(0.2, 0.4), PUFF.smoke, rand(2, 4));
  }

  flame(x: number, y: number, size: number): void {
    this.bits.add(x, y, rand(-0.25, 0.25), rand(0.8, 2), size, PUFF.flame, rand(0.35, 0.8));
  }

  spark(x: number, y: number, vx: number, vy: number, life: number): void {
    this.bits.add(x, y, vx, vy, rand(0.012, 0.028), PUFF.spark, life * rand(0.6, 1.8));
  }

  private fizz(x: number, y: number): void {
    this.bits.add(x + rand(-0.1, 0.1), y, 0, 1, rand(0.025, 0.08), PUFF.bubble, 5);
  }

  private drift(dt: number): void {
    const { surface } = this.host;
    const wind = this.host.wind?.() ?? 0;
    let d = this.puffs.data;
    for (let i = this.puffs.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      const s = d[o + P.seed];
      d[o + P.vx] += (wind * 0.5 + Math.sin(d[o + P.y] * 1.7 + s * 20) * 0.5 - d[o + P.vx]) * dt * 1.4;
      d[o + P.vy] += (1.15 + s * 0.7 - d[o + P.vy]) * dt * 1.5;
      d[o + P.x] += d[o + P.vx] * dt;
      d[o + P.y] += d[o + P.vy] * dt;
      d[o + P.size] += dt * (0.26 + s * 0.24);
      if ((d[o + P.life] -= dt) <= 0) this.puffs.remove(i);
    }
    d = this.bits.data;
    for (let i = this.bits.count - 1; i >= 0; i--) {
      const o = i * P_STRIDE;
      const kind = d[o + P.heat];
      const x = d[o + P.x];
      if (kind === PUFF.spark) d[o + P.vy] -= 5 * dt;
      else if (kind === PUFF.flame) {
        d[o + P.vy] += 3.4 * dt;
        d[o + P.vx] += wind * 0.35 * dt;
        d[o + P.size] *= 1 - dt * 0.7;
      } else {
        d[o + P.vx] = Math.sin(d[o + P.y] * 5 + d[o + P.seed] * 30) * 0.3;
        d[o + P.vy] = 1.4 + d[o + P.size] * 14;
      }
      d[o + P.x] = x + d[o + P.vx] * dt;
      d[o + P.y] += d[o + P.vy] * dt;
      const popped = kind === PUFF.bubble && d[o + P.y] > surface.heightAt(x) - 0.03;
      if (popped || (d[o + P.life] -= dt) <= 0) this.bits.remove(i);
    }
  }

  /* ---- drawing ---- */

  /** Added ground. Draw it after the scene and before the letters. */
  drawGround(f: Frame): void {
    if (this.empty) return;
    const { gl, n, pixels, groundPass: p, host } = this;
    const { surface } = host;
    const row = n * 4;
    let high = -Infinity;
    let low = Infinity;
    let any = 0;
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      const { rock, sand, melt, pool, heat, glass, wet, green } = this;
      pixels[o] = rock[i];
      pixels[o + 1] = sand[i];
      pixels[o + 2] = melt[i];
      pixels[o + 3] = pool[i];
      pixels[row + o] = heat[i];
      pixels[row + o + 1] = glass[i];
      pixels[row + o + 2] = wet[i];
      pixels[row + o + 3] = green[i];
      const all = rock[i] + sand[i] + melt[i] + pool[i];
      any += all + wet[i] + green[i] + (host.type === 'melt' ? glass[i] : 0);
      const base = host.type === 'sea' ? 0 : surface.h[i];
      high = Math.max(high, base + all);
      low = Math.min(low, base);
    }
    if (any < 0.001) return;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, 2, gl.RGBA, gl.FLOAT, pixels);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(p.handle);
    this.view(p, f);
    bindTexture(gl, 2, this.tex, p.u.layers);
    gl.uniform1f(p.u.film, host.type === 'melt' ? 1 : 0);
    // Only the strip that can hold anything.
    const px = f.target.h / f.height;
    const from = Math.max(0, Math.floor((low - 1.3 + f.offsetY) * px));
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, from, f.target.w, Math.max(0, Math.ceil((high + 0.75 + f.offsetY) * px) - from));
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
  }

  /** Falling lava and water, steam, flames, grains and leaves. Draw it last. */
  drawAir(f: Frame): void {
    if (this.empty) return;
    const { gl, host } = this;
    if (this.lava.count + this.water.count > 0) {
      const w = Math.round(f.target.w / 2);
      const h = Math.round(f.target.h / 2);
      if (this.gooTarget?.w !== w || this.gooTarget.h !== h) {
        deleteTarget(gl, this.gooTarget);
        this.gooTarget = createTarget(gl, w, h);
      }
      bindTarget(gl, this.gooTarget);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.goo.handle);
      gl.uniform2f(this.goo.u.view, f.width, f.height);
      gl.uniform2f(this.goo.u.offset, f.offsetX, f.offsetY);
      for (const pool of [this.lava, this.water]) {
        gl.uniform1f(this.goo.u.water, pool === this.water ? 1 : 0);
        this.drops.data.set(pool.data.subarray(0, pool.count * P_STRIDE));
        this.drops.count = pool.count;
        this.drops.draw();
      }
      bindTarget(gl, f.target);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.airPass.handle);
      this.view(this.airPass, f);
      bindTexture(gl, 2, this.gooTarget.tex, this.airPass.u.goo);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.leaves?.draw(f, 0.35 + host.light[0] * 0.5);

    let at = 0;
    for (const pool of [this.grains, this.puffs, this.bits]) {
      this.sprites.data.set(pool.data.subarray(0, pool.count * P_STRIDE), at * P_STRIDE);
      at += pool.count;
    }
    if (at === 0) return;
    const { puff } = this;
    gl.useProgram(puff.handle);
    gl.uniform2f(puff.u.view, f.width, f.height);
    gl.uniform2f(puff.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(puff.u.pixel, f.height / f.target.h);
    gl.uniform3fv(puff.u.light, host.light);
    bindTexture(gl, 1, host.noise.tex, puff.u.noise);
    this.sprites.count = at;
    this.sprites.draw();
  }

  private view(p: Program, f: Frame): void {
    const { gl, host } = this;
    gl.uniform2f(p.u.view, f.width, f.height);
    gl.uniform2f(p.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(p.u.rest, host.surface.rest);
    gl.uniform1f(p.u.time, f.time % 3600);
    gl.uniform1f(p.u.sea, host.type === 'sea' ? 1 : 0);
    gl.uniform3fv(p.u.light, host.light);
    bindTexture(gl, 0, host.surface.tex, p.u.surf);
    bindTexture(gl, 1, host.noise.tex, p.u.noise);
  }

  dispose(): void {
    const { gl } = this;
    this.leaves?.dispose();
    this.drops.dispose();
    this.sprites.dispose();
    deleteTarget(gl, this.gooTarget);
    gl.deleteTexture(this.tex);
    gl.deleteVertexArray(this.vao);
    [this.groundPass, this.airPass, this.goo, this.puff].forEach((p) => gl.deleteProgram(p.handle));
  }
}
