import type { GL, Target } from './gl';

/** World space is always this many units tall, y up, origin at the bottom-left. */
export const VIEW_HEIGHT = 11.4;

/** What each world has to offer the others. */
export type Matter = 'lava' | 'water' | 'sand' | 'leaves';

export interface Motion {
  /** Apparent acceleration felt inside the world, units/s². */
  ax: number;
  ay: number;
  /** 0..1, how hard the world is being shaken right now. */
  energy: number;
}

export interface Frame {
  gl: GL;
  target: Target;
  width: number;
  height: number;
  time: number;
  /** Offset of the world on screen while it's being shaken, in units. */
  offsetX: number;
  offsetY: number;
}

export interface PostSettings {
  bloom: number;
  /** Strength of the heat shimmer above the surface. 0 turns it off. */
  haze: number;
  /** Shimmer that's there even when the surface is calm, 0..1. */
  mirage?: number;
  exposure: number;
  /** Shafts of light fanning out from a bright spot, in screen fractions (y up). */
  rays?: { x: number; y: number; strength: number };
  /** Above 1 for richer colour, below for paler. */
  saturation?: number;
  /** Above 1 deepens the darks and lifts the lights. */
  contrast?: number;
}

export interface Status {
  value: string;
  label: string;
  /** 0..1, drives the small meter. */
  level: number;
}

/**
 * Everything the app needs from an element. Implement this and add the
 * factory to `src/worlds/index.ts` to add a new world.
 */
export interface World {
  readonly post: PostSettings;
  resize(width: number): void;
  /** Fixed 120 Hz step. */
  step(dt: number, motion: Motion): void;
  render(frame: Frame): void;
  /** Return true to take the pointer (an object was grabbed). */
  grab(x: number, y: number): boolean;
  drag(x: number, y: number): void;
  release(): void;
  tap(x: number, y: number): void;
  /** Something from another world being poured in at a point. Called every step while it runs. */
  pour(kind: Matter, x: number, y: number, dt: number): void;
  status(): Status;
  /** Surface height texture, used by the heat shimmer. */
  readonly surface: { tex: WebGLTexture; rest: number };
  dispose(): void;
}

export interface WorldDef {
  id: string;
  name: string;
  /** Tints the text, buttons and meter. */
  accent: string;
  tapHint: string;
  /** What can be poured in from the other worlds. */
  pours: Matter[];
  /** What the scene shows, for screen readers. */
  description: string;
  create(gl: GL): Promise<World>;
}
