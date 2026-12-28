import type { Body } from '../../engine/bodies';
import { VIEW_HEIGHT } from '../../engine/world';

type Mood = 'away' | 'coming' | 'perched' | 'fleeing';

export interface Bird {
  x: number;
  y: number;
  vx: number;
  vy: number;
  mood: Mood;
  /** Seconds until it changes its mind. */
  wait: number;
  /** The letter it's on or heading for, and where on it. */
  perch: Body | null;
  spot: number;
  /** Wing beat, in radians. */
  beat: number;
  /** 1 while flying, 0 with wings folded. */
  open: number;
  /** Which way it looks: 1 right, -1 left. */
  face: number;
  hop: number;
  size: number;
  seed: number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Small birds that land on the letters when it's quiet and scatter when it isn't. */
export class Birds {
  readonly flock: Bird[] = [];
  perched = 0;
  private width = 10;

  resize(width: number, scale: number): void {
    this.width = width;
    const count = Math.max(4, Math.min(11, Math.round(width * 0.5)));
    while (this.flock.length > count) this.flock.pop();
    while (this.flock.length < count) {
      this.flock.push({
        x: -2, y: 9, vx: 0, vy: 0, mood: 'away', wait: rand(1, 7), perch: null, spot: 0,
        beat: rand(0, 6), open: 1, face: 1, hop: 0, size: 0, seed: Math.random(),
      });
    }
    for (const b of this.flock) b.size = (0.155 + b.seed * 0.045) * Math.min(1, 0.55 + scale * 0.2);
  }

  /** Everything within reach of a noise takes off. */
  scare(x: number, y: number, radius: number): void {
    for (const b of this.flock) {
      if (b.mood !== 'perched' && b.mood !== 'coming') continue;
      const dx = b.x - x;
      const dy = b.y - y;
      if (Math.hypot(dx, dy) > radius) continue;
      this.flee(b, Math.sign(dx) || 1);
    }
  }

  private flee(b: Bird, away: number): void {
    b.mood = 'fleeing';
    b.perch = null;
    b.wait = rand(2.5, 4.5);
    b.vx += away * rand(1.5, 4.5);
    b.vy += rand(3, 5.5);
    b.face = away;
  }

  /** @param letters what they can land on. @param nerves 0..1, how alarming things are */
  step(dt: number, letters: Body[], nerves: number, wind: number): void {
    this.perched = 0;
    if (nerves > 0.3) for (const b of this.flock) if (Math.random() < dt * 14 * nerves) this.scare(b.x, b.y, 0.6);
    for (const b of this.flock) {
      b.wait -= dt;
      if (b.mood === 'perched') this.sit(b, dt);
      else this.fly(b, dt, letters, nerves, wind);
      b.open += ((b.mood === 'perched' ? 0 : 1) - b.open) * Math.min(1, dt * 11);
    }
  }

  private sit(b: Bird, dt: number): void {
    const on = b.perch!;
    this.perched++;
    const [x, y] = spotOn(on, b.spot);
    b.x = x;
    b.y = y + b.size * 0.52 + b.hop;
    b.hop = Math.max(0, b.hop - dt * 0.5);
    // A bird puts up with a sway, not a lurch.
    if (Math.hypot(on.vx, on.vy) > 1.6 || Math.abs(on.spin) > 1.2 || !clear(on, b.spot)) return this.flee(b, b.face);
    if (b.wait > 0) return;
    b.wait = rand(0.7, 4);
    if (Math.random() < 0.6) b.face = -b.face;
    if (Math.random() < 0.35) b.hop = 0.07;
    if (Math.random() < 0.05) this.flee(b, b.face);
  }

  private fly(b: Bird, dt: number, letters: Body[], nerves: number, wind: number): void {
    const W = this.width;
    let gx = b.vx;
    let gy = 0;
    if (b.mood === 'away') {
      b.x = -1.5;
      if (b.wait > 0) return;
      if (nerves > 0.1) {
        b.wait = rand(1.5, 5);
        return;
      }
      const left = Math.random() < 0.5;
      b.x = left ? -1 : W + 1;
      b.y = rand(7.5, 10.8);
      b.vx = left ? 4 : -4;
      b.vy = 0;
      b.mood = 'coming';
      b.wait = 12;
    }
    if (b.mood === 'fleeing') {
      gx = b.face * (4.5 + b.seed * 2.5);
      gy = b.y < VIEW_HEIGHT + 0.8 ? 3.2 : 0;
      if (b.x < -1.2 || b.x > W + 1.2 || b.y > VIEW_HEIGHT + 1) {
        b.mood = 'away';
        b.wait = rand(3, 9);
        return;
      }
    } else {
      if (!b.perch || !clear(b.perch, b.spot)) this.choose(b, letters);
      if (!b.perch || b.wait <= 0) return this.flee(b, b.face);
      const [x, y] = spotOn(b.perch, b.spot);
      const dx = x - b.x;
      const dy = y + b.size * 0.52 - b.y;
      const far = Math.hypot(dx, dy);
      if (far < 0.13 && nerves < 0.2) {
        b.mood = 'perched';
        b.wait = rand(1, 4);
        b.vx = b.vy = 0;
        return;
      }
      const speed = Math.min(4.6, 0.8 + far * 1.8);
      gx = (dx / far) * speed;
      // Come in from above, then drop onto the spot.
      gy = (dy / far) * speed + Math.min(1.6, Math.abs(dx) * 0.55);
      for (const o of this.flock) {
        const ox = b.x - o.x;
        const oy = b.y - o.y;
        const d2 = ox * ox + oy * oy;
        if (o !== b && d2 < 0.35 && d2 > 1e-4) {
          gx += (ox / d2) * 0.22;
          gy += (oy / d2) * 0.22;
        }
      }
      if (Math.abs(b.vx) > 0.4) b.face = Math.sign(b.vx);
    }
    const turn = Math.min(1, dt * 5);
    b.vx += (gx + wind * 0.25 - b.vx) * turn;
    b.vy += (gy - b.vy) * turn;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    // Climbing takes work; coming down is mostly gliding.
    b.beat += dt * (b.vy > -1 ? 27 + b.vy * 2.5 : 9);
  }

  private choose(b: Bird, letters: Body[]): void {
    b.perch = null;
    for (let tries = 0; tries < 8; tries++) {
      const on = letters[(Math.random() * letters.length) | 0];
      const spot = (Math.random() * on.share.length) | 0;
      if (!clear(on, spot) || this.flock.some((o) => o !== b && o.perch === on && near(on, o.spot, spot))) continue;
      b.perch = on;
      b.spot = spot;
      return;
    }
  }
}

const near = (on: Body, a: number, b: number): boolean =>
  Math.abs(on.points[a * 2] - on.points[b * 2]) < 0.3;

const SPOT: [number, number] = [0, 0];

function spotOn(on: Body, i: number): [number, number] {
  SPOT[0] = on.points[i * 2];
  SPOT[1] = on.points[i * 2 + 1] + on.shape.circles[i * 3 + 2] * on.scale;
  return SPOT;
}

/** Only the top of a letter will do: nothing of the same letter above the spot. */
function clear(on: Body, i: number): boolean {
  const c = on.shape.circles;
  const x = on.points[i * 2];
  const top = on.points[i * 2 + 1] + c[i * 3 + 2] * on.scale;
  for (let j = 0, n = on.share.length; j < n; j++) {
    const r = c[j * 3 + 2] * on.scale;
    if (j !== i && Math.abs(on.points[j * 2] - x) < r * 0.8 && on.points[j * 2 + 1] + r > top + 0.02) return false;
  }
  return true;
}
