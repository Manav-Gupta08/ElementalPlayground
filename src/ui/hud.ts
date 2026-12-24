import type { Status, WorldDef } from '../engine/world';

interface Options {
  worlds: WorldDef[];
  needsPermission: boolean;
  onShake: () => void;
  onSelect: (def: WorldDef) => void;
  onEnableMotion: () => Promise<boolean>;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function createHud(o: Options) {
  const value = $('value');
  const label = $('label');
  const meter = $('meter');
  const hint = $('hint');
  const nav = $('worlds');
  const stats = $('stats');
  const touch = matchMedia('(pointer: coarse)').matches;

  $('shake').addEventListener('click', () => {
    o.onShake();
    hint.classList.add('gone');
  });

  if (o.needsPermission) {
    const button = $<HTMLButtonElement>('motion');
    button.hidden = false;
    button.addEventListener('click', async () => {
      const ok = await o.onEnableMotion();
      if (ok) button.hidden = true;
      else hint.textContent = 'Motion access is off. Drag to shake instead.';
      hint.classList.remove('gone');
    });
  }

  if (o.worlds.length > 1) {
    nav.hidden = false;
    for (const def of o.worlds) {
      const b = document.createElement('button');
      b.textContent = def.name;
      b.dataset.id = def.id;
      b.addEventListener('click', () => o.onSelect(def));
      nav.append(b);
    }
  }

  return {
    show(def: WorldDef): void {
      document.documentElement.style.setProperty('--accent', def.accent);
      document.getElementById('stage')!.setAttribute('aria-label', def.description);
      hint.classList.remove('gone');
      document.title = `${def.name} · Elemental Playground`;
      hint.textContent = touch
        ? `Shake your phone, or drag anywhere. ${def.tapHint}.`
        : `Grab anywhere and shake. Throw the letters. ${def.tapHint.replace('Tap', 'Click')}.`;
      nav.querySelectorAll('button').forEach((b) =>
        b.setAttribute('aria-pressed', String(b.dataset.id === def.id)));
    },
    update(s: Status): void {
      if (value.textContent !== s.value) value.textContent = s.value;
      if (label.textContent !== s.label) label.textContent = s.label;
      meter.style.transform = `scaleX(${s.level.toFixed(3)})`;
    },
    /** The visitor has worked it out, so the hint can step aside. */
    learned(): void {
      hint.classList.add('gone');
    },
    stats(text: string): void {
      stats.hidden = false;
      stats.textContent = text;
    },
  };
}
