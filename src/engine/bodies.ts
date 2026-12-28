import type { Shape } from './shapes';
import type { LiquidSurface } from './surface';
import { VIEW_HEIGHT } from './world';

/** A soft lid, well above anything you can see. */
const LID = VIEW_HEIGHT + 3;

/** A rigid shape made of circles. Mass is normalised out, so sizes mix freely. */
export interface Body {
  shape: Shape;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  spin: number;
  /** World units per atlas cell. */
  scale: number;
  mass: number;
  /** Moment of inertia per unit mass. */
  inertia: number;
  /** Bounding radius. */
  reach: number;
  /** Relative to the liquid: below 1 floats. */
  density: number;
  /** How strongly it rights itself, whatever its size. Keeps letters readable. */
  keel: number;
  /** 0..1, how much of it is under the surface. */
  wet: number;
  heat: number;
  /** 0..1, how much liquid is still clinging to it. */
  soak: number;
  /** Above 0 while it's on fire. */
  burn: number;
  seed: number;
  /** Circle centres in world space, refreshed every step. */
  points: Float32Array;
  /** Share of the total area held by each circle. */
  share: Float32Array;
  /** Hardest entry into the liquid this step, for splashes. */
  impact: number;
  impactX: number;
}

export function createBody(
  shape: Shape, x: number, y: number, scale: number, density: number, keel: number,
): Body {
  const n = shape.circles.length / 3;
  const share = new Float32Array(n);
  let area = 0;
  for (let i = 0; i < n; i++) area += share[i] = shape.circles[i * 3 + 2] ** 2;
  for (let i = 0; i < n; i++) share[i] /= area;
  const b: Body = {
    shape, x, y, angle: 0, vx: 0, vy: 0, spin: 0, scale: 1, mass: 1, inertia: 1, reach: 1,
    density, keel, wet: 0, heat: 0, soak: 0, burn: 0, seed: Math.random(), points: new Float32Array(n * 2), share,
    impact: 0, impactX: 0,
  };
  scaleBody(b, scale);
  return b;
}

export function scaleBody(b: Body, scale: number): void {
  const c = b.shape.circles;
  b.scale = scale;
  let inertia = 0;
  let reach = 0;
  let area = 0;
  for (let i = 0; i < b.share.length; i++) {
    const d = Math.hypot(c[i * 3], c[i * 3 + 1]);
    const r = c[i * 3 + 2];
    inertia += b.share[i] * (d * d + r * r * 0.5);
    reach = Math.max(reach, d + r);
    area += r * r;
  }
  b.inertia = inertia * scale * scale;
  b.reach = reach * scale;
  b.mass = area * scale * scale * b.density;
}

function place(b: Body): void {
  const c = b.shape.circles;
  const co = Math.cos(b.angle) * b.scale;
  const si = Math.sin(b.angle) * b.scale;
  for (let i = 0, n = b.share.length; i < n; i++) {
    const px = c[i * 3];
    const py = c[i * 3 + 1];
    b.points[i * 2] = b.x + px * co - py * si;
    b.points[i * 2 + 1] = b.y + px * si + py * co;
  }
}

/** One touching point, kept for the length of a step. `b` is null for walls and ground. */
interface Contact {
  a: Body; b: Body | null;
  nx: number; ny: number;
  rax: number; ray: number; rbx: number; rby: number;
  /** Speed to leave with, for things that hit hard enough to bounce. */
  bounce: number;
  friction: number;
  mass: number; massT: number;
  /** Push applied so far, along the contact and across it. */
  jn: number; jt: number;
}

const ROUNDS = 6;

export class BodySim {
  readonly bodies: Body[] = [];
  width = 0;
  /** Height of solid ground per column, if there is any. Things rest on it. */
  ground: Float32Array | null = null;
  private contacts: Contact[] = [];
  private touching = 0;
  private held: Body | null = null;
  private anchorX = 0;
  private anchorY = 0;
  private toX = 0;
  private toY = 0;

  constructor(private liquid: LiquidSurface) {}

  resize(width: number): void {
    const k = this.width ? width / this.width : 1;
    for (const b of this.bodies) {
      b.x *= k;
      place(b);
    }
    this.width = width;
  }

  /**
   * @param drag how thick the liquid is
   * @param grip extra drag per column (e.g. a solid crust), indexed like the surface
   * @param hold friction per column that must be overcome before anything moves (e.g. packed sand)
   */
  step(dt: number, ax: number, ay: number, drag: number, grip: Float32Array, hold?: Float32Array): void {
    const { liquid, bodies } = this;
    const g = liquid.gravity;
    const lift = Math.max(2, g - ay);

    for (const b of bodies) {
      let fx = ax;
      let fy = ay - g;
      let torque = (-b.keel / b.scale) * Math.sin(b.angle);
      let wet = 0;
      let held = 0;
      b.impact = 0;
      const c = b.shape.circles;
      for (let i = 0, n = b.share.length; i < n; i++) {
        const px = b.points[i * 2];
        const py = b.points[i * 2 + 1];
        const r = c[i * 3 + 2] * b.scale;
        const depth = liquid.heightAt(px) - (py - r);
        if (depth <= 0) continue;
        // How much of a circle is under a line across it, near enough.
        const u = Math.min(1, depth / (2 * r));
        const under = u * u * (3 - 2 * u);
        const share = b.share[i] * under;
        const col = liquid.index(px);
        // Standing on dry land, not in the liquid.
        if (this.ground && this.ground[col] > liquid.h[col] - 0.05) continue;
        const rx = px - b.x;
        const ry = py - b.y;
        // Liquid moves with the surface near the top and not at all at the bottom.
        const relX = liquid.vx[col] - (b.vx - b.spin * ry);
        const relY = liquid.vy[col] * Math.min(1, Math.max(0, py / liquid.h[col])) - (b.vy + b.spin * rx);
        // Slow things feel thickness; fast ones have to shove liquid out of the way.
        const k = drag + grip[col] + Math.min(6, Math.hypot(relX, relY) * 0.22);
        // Buoyancy points away from the surface, so things slide down the face of a wave.
        const slope = Math.max(-0.8, Math.min(0.8, liquid.slopeAt(col)));
        const ix = relX * k * share - (lift / b.density) * share * slope * 0.6;
        const iy = relY * k * share + (lift / b.density) * share;
        fx += ix;
        fy += iy;
        torque += (rx * iy - ry * ix) / b.inertia;
        wet += share;
        if (hold) held += hold[col] * share;
        // Shove the liquid aside when moving through it.
        const reach = Math.max(1, Math.round(r / liquid.dx));
        const push = Math.max(-6, Math.min(6, relY)) * under * r * 0.9;
        for (let j = Math.max(0, col - reach), e = Math.min(liquid.n - 1, col + reach); j <= e; j++) {
          liquid.pressure[j] += push * (1 - Math.abs(j - col) / (reach + 1));
        }
        if (under < 1 && relY > b.impact) {
          b.impact = relY;
          b.impactX = px;
        }
      }
      b.wet = wet;
      // To move, a floating thing has to move the liquid around it as well. That gives it weight.
      const heft = hold ? 1 : 1 / (1 + (0.4 * wet) / b.density);
      b.vx += fx * heft * dt;
      b.vy += fy * heft * dt;
      b.spin += torque * heft * dt;
      b.spin *= Math.exp(-(0.4 + wet * 2.2) * dt);
      if (b === this.held) this.pull(b, dt);
      if (held > 0) {
        const speed = Math.hypot(b.vx, b.vy);
        const keep = speed > held * dt ? 1 - (held * dt) / speed : 0;
        b.vx *= keep;
        b.vy *= keep;
        const turn = (held * dt * 3) / b.scale;
        b.spin = Math.abs(b.spin) > turn ? b.spin - Math.sign(b.spin) * turn : 0;
      }
    }

    this.touching = 0;
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) this.collide(bodies[i], bodies[j]);
      this.contain(bodies[i]);
    }
    // Every contact affects the others, so go round a few times until they agree.
    for (let k = 0; k < ROUNDS && this.touching > 0; k++) {
      for (let i = 0; i < this.touching; i++) solve(this.contacts[i]);
    }

    for (const b of bodies) {
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > 34) {
        b.vx *= 34 / speed;
        b.vy *= 34 / speed;
      }
      b.spin = Math.max(-9, Math.min(9, b.spin));
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.spin * dt;
      place(b);
    }
  }

  private pull(b: Body, dt: number): void {
    const co = Math.cos(b.angle);
    const si = Math.sin(b.angle);
    const rx = this.anchorX * co - this.anchorY * si;
    const ry = this.anchorX * si + this.anchorY * co;
    const px = b.vx - b.spin * ry;
    const py = b.vy + b.spin * rx;
    let fx = (this.toX - b.x - rx) * 260 - px * 26;
    let fy = (this.toY - b.y - ry) * 260 - py * 26;
    const f = Math.hypot(fx, fy);
    if (f > 420) {
      fx *= 420 / f;
      fy *= 420 / f;
    }
    b.vx += fx * dt;
    b.vy += fy * dt;
    b.spin += (((rx * fy - ry * fx) / b.inertia) * 0.35 - b.spin * 5) * dt;
  }

  private touch(a: Body, b: Body | null, nx: number, ny: number, hx: number, hy: number, friction: number): void {
    if (this.touching >= 160) return;
    const c = this.contacts[this.touching] ??= {
      a, b, nx, ny, rax: 0, ray: 0, rbx: 0, rby: 0, bounce: 0, friction, mass: 0, massT: 0, jn: 0, jt: 0,
    };
    this.touching++;
    c.a = a;
    c.b = b;
    c.nx = nx;
    c.ny = ny;
    c.rax = hx - a.x;
    c.ray = hy - a.y;
    c.rbx = b ? hx - b.x : 0;
    c.rby = b ? hy - b.y : 0;
    c.friction = friction;
    c.jn = c.jt = 0;
    const ta = c.rax * ny - c.ray * nx;
    const tb = c.rbx * ny - c.rby * nx;
    const sa = c.rax * nx + c.ray * ny;
    const sb = c.rbx * nx + c.rby * ny;
    const ima = 1 / a.mass;
    const imb = b ? 1 / b.mass : 0;
    c.mass = 1 / (ima + imb + (ta * ta * ima) / a.inertia + (b ? (tb * tb * imb) / b.inertia : 0));
    c.massT = 1 / (ima + imb + (sa * sa * ima) / a.inertia + (b ? (sb * sb * imb) / b.inertia : 0));
    const vx = (b ? b.vx - b.spin * c.rby : 0) - a.vx + a.spin * c.ray;
    const vy = (b ? b.vy + b.spin * c.rbx : 0) - a.vy - a.spin * c.rax;
    const vn = vx * nx + vy * ny;
    c.bounce = vn < -1.5 ? -vn * 0.25 : 0;
  }

  private collide(a: Body, b: Body): void {
    const gap = a.reach + b.reach;
    if (Math.abs(a.x - b.x) > gap || Math.abs(a.y - b.y) > gap) return;
    const ca = a.shape.circles;
    const cb = b.shape.circles;
    // The deepest contact, and the deepest one well away from it: two points stop a stack rocking.
    let depth = 0, nx = 0, ny = 0, hx = 0, hy = 0;
    let depth2 = 0, nx2 = 0, ny2 = 0, hx2 = 0, hy2 = 0;
    const apart = (Math.min(a.reach, b.reach) * 0.4) ** 2;
    for (let i = 0, n = a.share.length; i < n; i++) {
      const ax = a.points[i * 2];
      const ay = a.points[i * 2 + 1];
      const ra = ca[i * 3 + 2] * a.scale;
      if (Math.abs(ax - b.x) > b.reach + ra || Math.abs(ay - b.y) > b.reach + ra) continue;
      for (let j = 0, m = b.share.length; j < m; j++) {
        const dx = b.points[j * 2] - ax;
        const dy = b.points[j * 2 + 1] - ay;
        const r = ra + cb[j * 3 + 2] * b.scale;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        const d = Math.sqrt(d2) || 1e-4;
        const deep = r - d;
        const x = ax + (dx / d) * ra;
        const y = ay + (dy / d) * ra;
        if (deep > depth) {
          if ((x - hx) ** 2 + (y - hy) ** 2 > apart) {
            depth2 = depth; nx2 = nx; ny2 = ny; hx2 = hx; hy2 = hy;
          }
          depth = deep; nx = dx / d; ny = dy / d; hx = x; hy = y;
        } else if (deep > depth2 && (x - hx) ** 2 + (y - hy) ** 2 > apart) {
          depth2 = deep; nx2 = dx / d; ny2 = dy / d; hx2 = x; hy2 = y;
        }
      }
    }
    if (depth <= 0) return;
    const ima = 1 / a.mass;
    const imb = 1 / b.mass;
    const fix = (Math.min(Math.max(0, depth - 0.004), 0.25) * 0.35) / (ima + imb);
    a.x -= nx * fix * ima;
    a.y -= ny * fix * ima;
    b.x += nx * fix * imb;
    b.y += ny * fix * imb;
    this.touch(a, b, nx, ny, hx, hy, 0.35);
    if (depth2 > 0 && (hx - hx2) ** 2 + (hy - hy2) ** 2 > apart) this.touch(a, b, nx2, ny2, hx2, hy2, 0.35);
  }

  /** Walls, floor, a soft lid well above the view, and any ground that has built up. */
  private contain(b: Body): void {
    const { ground, liquid, width } = this;
    if (b.x > b.reach && b.x < width - b.reach && b.y > b.reach && b.y < LID - b.reach && !ground) return;
    const c = b.shape.circles;
    let left = 0, right = 0, low = 0, high = 0, sunk = 0, gx = 0, gy = 1;
    for (let i = 0, n = b.share.length; i < n; i++) {
      const px = b.points[i * 2];
      const py = b.points[i * 2 + 1];
      const r = c[i * 3 + 2] * b.scale;
      if (px < r) {
        left = Math.max(left, r - px);
        this.touch(b, null, -1, 0, px - r, py, 0.3);
      } else if (px > width - r) {
        right = Math.max(right, px + r - width);
        this.touch(b, null, 1, 0, px + r, py, 0.3);
      }
      if (py < r) {
        low = Math.max(low, r - py);
        this.touch(b, null, 0, -1, px, py - r, 0.5);
      } else if (py > LID - r) {
        high = Math.max(high, py + r - LID);
        this.touch(b, null, 0, 1, px, py + r, 0);
      }
      if (!ground) continue;
      const col = liquid.index(px);
      if (ground[col] <= 0 || py - r > ground[col] + r) continue;
      const slope = (ground[Math.min(liquid.n - 1, col + 2)] - ground[Math.max(0, col - 2)]) / (4 * liquid.dx);
      const len = Math.sqrt(1 + slope * slope);
      const deep = r - (py - ground[col]) / len;
      if (deep <= 0) continue;
      const nx = -slope / len;
      const ny = 1 / len;
      this.touch(b, null, -nx, -ny, px - nx * r, py - ny * r, 0.6);
      if (deep > sunk) {
        sunk = deep;
        gx = nx;
        gy = ny;
      }
    }
    // Ground can rise under something, so ease it out rather than fire it off.
    const ease = Math.min(0.008, sunk * 0.25);
    b.x += (left - right) * 0.4 + gx * ease;
    b.y += (low - high) * 0.4 + gy * ease;
  }

  grab(x: number, y: number, slop: number): boolean {
    let best = slop;
    for (const b of this.bodies) {
      const c = b.shape.circles;
      for (let i = 0; i < b.share.length; i++) {
        const d = Math.hypot(b.points[i * 2] - x, b.points[i * 2 + 1] - y) - c[i * 3 + 2] * b.scale;
        if (d < best) {
          best = d;
          this.held = b;
        }
      }
    }
    const b = this.held;
    if (!b) return false;
    const co = Math.cos(b.angle);
    const si = Math.sin(b.angle);
    const dx = x - b.x;
    const dy = y - b.y;
    this.anchorX = dx * co + dy * si;
    this.anchorY = -dx * si + dy * co;
    this.move(x, y);
    return true;
  }

  move(x: number, y: number): void {
    this.toX = Math.max(0, Math.min(this.width, x));
    this.toY = Math.max(0, Math.min(VIEW_HEIGHT + 1, y));
  }

  release(): void {
    this.held = null;
  }
}

function hit(b: Body, jx: number, jy: number, rx: number, ry: number): void {
  b.vx += jx / b.mass;
  b.vy += jy / b.mass;
  b.spin += (rx * jy - ry * jx) / (b.mass * b.inertia);
}

/** Stops two things moving into each other, then lets friction resist sliding. */
function solve(c: Contact): void {
  const { a, b, nx, ny } = c;
  let vx = (b ? b.vx - b.spin * c.rby : 0) - a.vx + a.spin * c.ray;
  let vy = (b ? b.vy + b.spin * c.rbx : 0) - a.vy - a.spin * c.rax;
  const jn = Math.max(0, c.jn + (c.bounce - vx * nx - vy * ny) * c.mass);
  const dn = jn - c.jn;
  c.jn = jn;
  hit(a, -dn * nx, -dn * ny, c.rax, c.ray);
  if (b) hit(b, dn * nx, dn * ny, c.rbx, c.rby);

  vx = (b ? b.vx - b.spin * c.rby : 0) - a.vx + a.spin * c.ray;
  vy = (b ? b.vy + b.spin * c.rbx : 0) - a.vy - a.spin * c.rax;
  const most = c.friction * c.jn;
  const jt = Math.max(-most, Math.min(most, c.jt - (vy * nx - vx * ny) * c.massT));
  const dt = jt - c.jt;
  c.jt = jt;
  hit(a, dt * ny, -dt * nx, c.rax, c.ray);
  if (b) hit(b, -dt * ny, dt * nx, c.rbx, c.rby);
}
