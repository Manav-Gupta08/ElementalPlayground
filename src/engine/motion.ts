import type { Motion } from './world';

const STIFFNESS = 420;
const DAMPING = 30;
/** Furthest the world can be pulled off centre, in units. */
const REACH = 1.1;
const MAX_ACCEL = 62;

type MotionPermission = { requestPermission?: () => Promise<'granted' | 'denied'> };

/**
 * Blends every way of shaking the world into one acceleration:
 * dragging the page, moving the browser window, moving the phone, and the
 * Shake button.
 */
export class MotionInput {
  readonly motion: Motion = { ax: 0, ay: 0, energy: 0 };
  offsetX = 0;
  offsetY = 0;
  private velX = 0;
  private velY = 0;
  private targetX = 0;
  private targetY = 0;
  private auto = 0;
  // Window tracking
  private winX = window.screenX;
  private winY = window.screenY;
  private winVX = 0;
  private winVY = 0;
  private extX = 0;
  private extY = 0;
  // Device
  private devX = 0;
  private devY = 0;
  private tiltX = 0;
  private listening = false;

  /** iOS only hands out motion data after an explicit tap. */
  static get needsPermission(): boolean {
    return typeof DeviceMotionEvent !== 'undefined' &&
      typeof (DeviceMotionEvent as unknown as MotionPermission).requestPermission === 'function';
  }

  async enableDevice(): Promise<boolean> {
    if (this.listening || typeof DeviceMotionEvent === 'undefined') return this.listening;
    if (MotionInput.needsPermission) {
      const ask = (e: unknown) => (e as MotionPermission).requestPermission?.() ?? Promise.resolve('granted');
      try {
        const res = await Promise.all([ask(DeviceMotionEvent), ask(DeviceOrientationEvent)]);
        if (res.some((r) => r !== 'granted')) return false;
      } catch {
        return false;
      }
    }
    window.addEventListener('devicemotion', this.onMotion);
    window.addEventListener('deviceorientation', this.onTilt);
    return (this.listening = true);
  }

  private onMotion = (e: DeviceMotionEvent): void => {
    const a = e.acceleration;
    if (!a || a.x === null || a.y === null) return;
    const [x, y] = toScreen(a.x, a.y);
    // Ignore the jitter of a hand holding still.
    this.devX = Math.abs(x) > 0.6 ? x * 5 : 0;
    this.devY = Math.abs(y) > 0.6 ? y * 5 : 0;
  };

  private onTilt = (e: DeviceOrientationEvent): void => {
    if (e.beta === null || e.gamma === null) return;
    const b = (e.beta * Math.PI) / 180;
    const g = (e.gamma * Math.PI) / 180;
    const [x] = toScreen(Math.cos(b) * Math.sin(g), -Math.sin(b));
    this.tiltX = Math.abs(x) > 0.04 ? x * 9 : 0;
  };

  /** Pointer has dragged the world by this much, in units. */
  pull(dx: number, dy: number): void {
    this.auto = 0;
    this.targetX = REACH * Math.tanh(dx / REACH / 1.6);
    this.targetY = REACH * 0.7 * Math.tanh(dy / REACH / 1.6);
  }

  letGo(): void {
    this.targetX = this.targetY = 0;
  }

  shake(): void {
    this.auto = 1.1;
  }

  /** Once per frame: has the browser window itself moved? */
  trackWindow(dt: number, unitsPerPixel: number): void {
    const dx = window.screenX - this.winX;
    const dy = window.screenY - this.winY;
    this.winX = window.screenX;
    this.winY = window.screenY;
    const jumped = Math.abs(dx) > 500 || Math.abs(dy) > 500 || dt <= 0;
    const vx = jumped ? 0 : (dx * unitsPerPixel) / dt;
    const vy = jumped ? 0 : (-dy * unitsPerPixel) / dt;
    const k = 1 - Math.exp(-dt * 30);
    const px = this.winVX;
    const py = this.winVY;
    this.winVX += (vx - px) * k;
    this.winVY += (vy - py) * k;
    this.extX = dt > 0 ? (this.winVX - px) / dt : 0;
    this.extY = dt > 0 ? (this.winVY - py) / dt : 0;
  }

  step(dt: number): void {
    if (this.auto > 0) {
      this.auto -= dt;
      const fade = Math.min(1, Math.max(0, this.auto) * 2.5);
      this.targetX = Math.sin(this.auto * 21) * 0.8 * fade;
      this.targetY = Math.sin(this.auto * 33 + 1) * 0.28 * fade;
    }
    const ax = STIFFNESS * (this.targetX - this.offsetX) - DAMPING * this.velX;
    const ay = STIFFNESS * (this.targetY - this.offsetY) - DAMPING * this.velY;
    this.velX += ax * dt;
    this.velY += ay * dt;
    this.offsetX += this.velX * dt;
    this.offsetY += this.velY * dt;

    const tx = -(ax + this.extX) - this.devX * 4;
    const ty = -(ay + this.extY) - this.devY * 4;
    const m = this.motion;
    m.ax = MAX_ACCEL * Math.tanh(tx / 190) + this.tiltX;
    m.ay = MAX_ACCEL * 0.55 * Math.tanh(ty / 190);
    const hard = Math.min(1, Math.hypot(tx, ty) / 230);
    m.energy += (hard - m.energy) * (1 - Math.exp(-dt * (hard > m.energy ? 14 : 3)));
  }
}

/** Rotates device axes to match how the screen is currently turned. */
function toScreen(x: number, y: number): [number, number] {
  switch (screen.orientation?.angle ?? 0) {
    case 90: return [-y, x];
    case 180: return [-x, -y];
    case 270: return [y, -x];
    default: return [x, y];
  }
}
