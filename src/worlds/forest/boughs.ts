import { type GL, type Program, QuadBatch, createProgram } from '../../engine/gl';
import { LEAF_FS, LEAF_STEM, LEAF_VS } from '../../engine/leaves';
import { type Frame, VIEW_HEIGHT } from '../../engine/world';

const rand = (a: number, b: number) => a + Math.random() * (b - a);

interface Leaf {
  /** Where it hangs: which twig's root, and the way from there. */
  root: number; dx: number; dy: number;
  angle: number; size: number; tint: number; shade: number; kind: number;
  /** It drops once the trees have fewer leaves than this. */
  rank: number;
}

/** Twigs hanging into the top of the view, close to the eye, so the wood behind reads as deep. */
export class Boughs {
  private leaves: Leaf[] = [];
  private program: Program;
  private batch: QuadBatch;

  constructor(private gl: GL) {
    this.program = createProgram(gl, LEAF_VS, LEAF_FS);
    this.batch = new QuadBatch(gl, 1200, 2);
  }

  resize(width: number): void {
    this.leaves = [];
    const twigs = Math.round(width * 0.95);
    for (let t = 0; t < twigs; t++) {
      const root = ((t + rand(0.1, 0.9)) / twigs) * width;
      // Longer towards the sides, framing the word.
      const side = Math.abs(root / width - 0.5) * 2;
      const long = rand(0.5, 1.1) + side * side * rand(0.6, 1.9);
      const lean = rand(-0.7, 0.7);
      const tint = rand(0.05, 0.7);
      const parts = Math.ceil(long / 0.32);
      let x = 0;
      let y = 0;
      for (let i = 0; i < parts; i++) {
        const way = -Math.PI / 2 + lean * (1 - i / parts) + rand(-0.25, 0.25);
        const step = long / parts;
        const nx = x + Math.cos(way) * step;
        const ny = y + Math.sin(way) * step;
        this.leaves.push({
          root, dx: (x + nx) / 2, dy: (y + ny) / 2, angle: way, size: step * 0.56, tint: 1 - i / parts, shade: 0.45,
          kind: LEAF_STEM, rank: -1,
        });
        for (let k = 0; k < 6; k++) {
          const out = way + (k % 2 ? 1 : -1) * rand(0.1, 1.7);
          const size = rand(0.06, 0.15);
          const far = size * rand(0.7, 2.2);
          this.leaves.push({
            root, dx: nx + Math.cos(out) * far, dy: ny + Math.sin(out) * far, angle: out + rand(-0.7, 0.7), size,
            tint: Math.min(0.95, Math.max(0, tint + rand(-0.14, 0.14))), shade: rand(0.22, 0.62),
            kind: tint < 0.42 ? 0.2 : 0.8, rank: Math.random(),
          });
        }
        x = nx;
        y = ny;
      }
    }
    // Twigs first in each clump would hide behind leaves; draw them all underneath.
    this.leaves.sort((a, b) => a.rank - b.rank);
    this.leaves.length = Math.min(this.leaves.length, 1200);
  }

  draw(f: Frame, light: number, canopy: number, gust: number): void {
    const { gl, program, batch } = this;
    const to = batch.data;
    let p = 0;
    for (const q of this.leaves) {
      if (q.rank > canopy * 1.1) continue;
      // The whole twig swings from its root; each leaf flutters on top of that.
      const wind = Math.max(-9, Math.min(9, gust));
      const swing = Math.sin(f.time * 0.9 + q.root) * 0.035 + wind * 0.035 + Math.sin(f.time * 5 + q.root * 2) * wind * 0.008;
      const co = Math.cos(swing);
      const si = Math.sin(swing);
      const flutter = q.rank < 0 ? 0 : Math.sin(f.time * (1.6 + q.rank * 2) + q.rank * 40) * (0.08 + Math.abs(wind) * 0.05);
      to[p++] = q.root + q.dx * co - q.dy * si + f.offsetX * 0.5;
      to[p++] = VIEW_HEIGHT + 0.12 + q.dx * si + q.dy * co + f.offsetY * 0.5;
      to[p++] = q.angle + swing + flutter;
      to[p++] = q.rank < 0 ? 0.2 : 0.35 + flutter * 0.8 + ((q.rank * 7) % 1) * 0.65;
      to[p++] = q.size;
      to[p++] = q.tint;
      to[p++] = q.shade;
      to[p++] = q.kind;
    }
    gl.useProgram(program.handle);
    gl.uniform2f(program.u.view, f.width, f.height);
    gl.uniform2f(program.u.offset, f.offsetX, f.offsetY);
    gl.uniform1f(program.u.pixel, f.height / f.target.h);
    gl.uniform1f(program.u.light, light);
    batch.count = p / 8;
    batch.draw();
  }

  dispose(): void {
    this.batch.dispose();
    this.gl.deleteProgram(this.program.handle);
  }
}
