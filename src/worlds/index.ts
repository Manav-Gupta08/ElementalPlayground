import type { WorldDef } from '../engine/world';
import { forest } from './forest';
import { ice } from './ice';
import { lava } from './lava';
import { sand } from './sand';

/** Add new elements here. The switcher appears once there are two or more. */
export const worlds: WorldDef[] = [lava, ice, sand, forest];
