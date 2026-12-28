import '@fontsource/dela-gothic-one/latin.css';
import '@fontsource-variable/familjen-grotesk';
import './ui/style.css';
import { createGL } from './engine/gl';
import { MotionInput } from './engine/motion';
import { Post } from './engine/post';
import { Quality } from './engine/quality';
import { type Matter, type World, type WorldDef, VIEW_HEIGHT } from './engine/world';
import { createHud } from './ui/hud';
import { worlds } from './worlds';

/** Longest the physics may move in one go. */
const STEP = 1 / 120;
const MAX_STEPS = 6;
/** Matches the canvas fade in style.css. */
const FADE = 280;

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const gl = createGL(canvas);

if (!gl) {
  document.body.classList.add('unsupported');
} else {
  void start(gl);
}

async function start(gl: WebGL2RenderingContext): Promise<void> {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const post = new Post(gl);
  const input = new MotionInput();
  const quality = new Quality();
  let world: World | null = null;
  let current: WorldDef | null = null;
  let viewWidth = VIEW_HEIGHT;
  let unitsPerPixel = 0.01;
  /** What the pointer pours, if anything, and where. */
  let tool: Matter | null = null;
  let pourX = 0;
  let pourY = 0;

  const hud = createHud({
    worlds,
    needsPermission: MotionInput.needsPermission,
    onShake: () => input.shake(),
    onSelect: (def) => void open(def),
    onPour: (kind) => {
      tool = kind;
      canvas.classList.toggle('pouring', kind !== null);
    },
    onEnableMotion: () => input.enableDevice(),
  });
  const touch = matchMedia('(any-pointer: coarse)').matches;
  if (touch && !MotionInput.needsPermission) void input.enableDevice();

  function resize(): void {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    canvas.width = Math.round(w * quality.scale);
    canvas.height = Math.round(h * quality.scale);
    viewWidth = (VIEW_HEIGHT * w) / h;
    unitsPerPixel = VIEW_HEIGHT / h;
    post.resize(canvas.width, canvas.height);
    post.sharpen = quality.scale < Math.min(1.5, window.devicePixelRatio || 1);
    world?.resize(viewWidth);
  }

  async function open(def: WorldDef): Promise<void> {
    if (def === current) return;
    current = def;
    hud.show(def);
    document.body.classList.remove('ready');
    // Fade out first, so building the next world never shows as a stutter.
    if (world) await new Promise((done) => setTimeout(done, FADE));
    if (current !== def) return;
    const next = await def.create(gl);
    if (current !== def) return next.dispose();
    world?.dispose();
    world = next;
    world.resize(viewWidth);
    history.replaceState(null, '', `#${def.id}`);
    document.body.classList.add('ready');
  }

  /* ---- pointer: pour, grab an object, or grab the world itself ---- */
  let pointer = -1;
  let mode: 'object' | 'world' | 'pour' = 'world';
  let startX = 0, startY = 0, startAt = 0, travelled = 0;
  const toWorld = (e: PointerEvent): [number, number] => [
    e.offsetX * unitsPerPixel - input.offsetX,
    VIEW_HEIGHT - e.offsetY * unitsPerPixel - input.offsetY,
  ];
  canvas.addEventListener('pointerdown', (e) => {
    if (pointer !== -1 || e.button !== 0 || !world) return;
    pointer = e.pointerId;
    canvas.setPointerCapture(pointer);
    startX = e.offsetX;
    startY = e.offsetY;
    startAt = performance.now();
    travelled = 0;
    mode = tool ? 'pour' : world.grab(...toWorld(e)) ? 'object' : 'world';
    if (tool) [pourX, pourY] = toWorld(e);
    else canvas.classList.add('grabbing');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer || !world) return;
    const dx = e.offsetX - startX;
    const dy = e.offsetY - startY;
    travelled = Math.max(travelled, Math.hypot(dx, dy));
    if (mode === 'pour') [pourX, pourY] = toWorld(e);
    else if (mode === 'object') world.drag(...toWorld(e));
    else input.pull(dx * unitsPerPixel, -dy * unitsPerPixel);
    if (travelled > 30) hud.learned();
  });
  const end = (e: PointerEvent): void => {
    if (e.pointerId !== pointer) return;
    pointer = -1;
    canvas.classList.remove('grabbing');
    world?.release();
    input.letGo();
    if (mode === 'pour') return hud.learned();
    if (e.type === 'pointerup' && travelled < 6 && performance.now() - startAt < 300) {
      world?.tap(...toWorld(e));
    }
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  window.addEventListener('keydown', (e) => {
    const onControl = e.target instanceof HTMLElement && e.target.closest('button');
    if (e.code === 'Space' && !e.repeat && !onControl) {
      e.preventDefault();
      input.shake();
      hud.learned();
    }
  });

  new ResizeObserver(resize).observe(canvas);
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  resize();
  await open(worlds.find((w) => `#${w.id}` === location.hash) ?? worlds[0]);

  const showStats = new URLSearchParams(location.search).has('stats');
  let last = performance.now();
  let time = 0;
  let hudAt = 0;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dt = (now - last) / 1000;
    last = now;
    if (!world) return;
    if (quality.sample(dt)) resize();

    input.trackWindow(dt, unitsPerPixel);
    // Split each frame into equal steps, so what's drawn is always exactly up to date and never judders.
    const span = Math.min(Math.max(dt, 0), STEP * MAX_STEPS);
    const steps = Math.max(1, Math.round(span / STEP));
    const step = span / steps;
    for (let i = 0; i < steps && step > 0; i++) {
      input.step(step);
      if (tool && mode === 'pour' && pointer !== -1) world.pour(tool, pourX, pourY, step);
      world.step(step, input.motion);
      time += step;
    }

    // With reduced motion the lava still reacts, but the view stays put.
    const sway = reduced.matches ? 0 : 1;
    const view = {
      width: viewWidth, height: VIEW_HEIGHT, time,
      offsetX: input.offsetX * sway, offsetY: input.offsetY * sway,
    };
    world.render({ gl, target: post.scene, ...view });
    post.present(canvas.width, canvas.height, world.post, world.surface, view);

    if (now - hudAt > 200) {
      hudAt = now;
      hud.update(world.status());
      if (showStats) hud.stats(`${quality.fps.toFixed(0)} fps, ${canvas.width}×${canvas.height}`);
    }
  }
  requestAnimationFrame(frame);
}
