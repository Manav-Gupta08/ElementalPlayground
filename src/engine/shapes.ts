import { type GL, setSampling } from './gl';

/**
 * Turns letters and polygons into signed distance fields (for crisp, lit
 * rendering at any size) and into circles (for collisions and buoyancy).
 */
export const CELL = 128;
/** Half-width, in cell pixels, of the distance range stored in the atlas. */
export const SDF_RANGE = 20;

export interface Shape {
  /** Column in the atlas. */
  slot: number;
  /** Half extents of the solid part, in cell units (cell = 1). */
  hw: number;
  hh: number;
  /** Centre of mass relative to the cell centre, in cell units. */
  cx: number;
  cy: number;
  /** x, y, r triplets relative to the centre of mass, in cell units. */
  circles: Float32Array;
}

export type ShapeSource = { letter: string } | { polygon: [number, number][] };

export interface Atlas {
  tex: WebGLTexture;
  shapes: Shape[];
  count: number;
}

const INF = 1e12;

/** Felzenszwalb & Huttenlocher squared distance transform, one row. */
function edt1d(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, n: number): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s: number;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (2 * (q - r));
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) ** 2 + f[v[k]];
  }
}

function edt(grid: Float64Array, n: number): void {
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) f[y] = grid[y * n + x];
    edt1d(f, d, v, z, n);
    for (let y = 0; y < n; y++) grid[y * n + x] = d[y];
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) f[x] = grid[y * n + x];
    edt1d(f, d, v, z, n);
    for (let x = 0; x < n; x++) grid[y * n + x] = Math.sqrt(d[x]);
  }
}

function draw(ctx: CanvasRenderingContext2D, src: ShapeSource, font: string): void {
  ctx.clearRect(0, 0, CELL, CELL);
  ctx.fillStyle = '#fff';
  if ('letter' in src) {
    const box = CELL - SDF_RANGE * 1.5;
    ctx.font = `100px ${font}`;
    const m = ctx.measureText(src.letter);
    const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const size = 100 * Math.min(box / w, box / h);
    const k = size / 100;
    ctx.font = `${size}px ${font}`;
    ctx.fillText(
      src.letter,
      CELL / 2 + ((m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2) * k,
      CELL / 2 + ((m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2) * k,
    );
  } else {
    ctx.beginPath();
    for (const [x, y] of src.polygon) ctx.lineTo((0.5 + x) * CELL, (0.5 - y) * CELL);
    ctx.closePath();
    ctx.fill();
  }
}

/** Greedily packs the biggest circles that fit until the shape is covered. */
function pack(sdf: Float64Array): Float32Array {
  const left = Float64Array.from(sdf);
  const out: number[] = [];
  for (let c = 0; c < 26; c++) {
    let best = 0;
    let at = -1;
    for (let i = 0; i < left.length; i++) if (left[i] > best) (best = left[i]), (at = i);
    if (at < 0 || best < 4) break;
    const cx = at % CELL;
    const cy = (at / CELL) | 0;
    const r = sdf[at];
    out.push((cx + 0.5) / CELL - 0.5, 0.5 - (cy + 0.5) / CELL, r / CELL);
    const clear = r * 0.95;
    for (let y = 0; y < CELL; y++) {
      for (let x = 0; x < CELL; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const i = y * CELL + x;
        if (d < clear) left[i] = 0;
        else left[i] = Math.min(left[i], Math.max(0, d - clear) + 2);
      }
    }
  }
  return new Float32Array(out);
}

export function buildAtlas(gl: GL, sources: ShapeSource[], font: string): Atlas {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = CELL;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const count = sources.length;
  const pixels = new Uint8Array(CELL * count * CELL);
  const shapes = sources.map((src, slot): Shape => {
    draw(ctx, src, font);
    const img = ctx.getImageData(0, 0, CELL, CELL).data;
    const inside = new Float64Array(CELL * CELL);
    const outside = new Float64Array(CELL * CELL);
    let minX = CELL, maxX = 0, minY = CELL, maxY = 0;
    for (let i = 0; i < inside.length; i++) {
      const a = img[i * 4 + 3] / 255;
      // Sub-pixel edges: partial coverage becomes a fractional distance.
      inside[i] = a >= 1 ? INF : Math.max(0, a - 0.5) ** 2;
      outside[i] = a <= 0 ? INF : Math.max(0, 0.5 - a) ** 2;
      if (a > 0.5) {
        const x = i % CELL;
        const y = (i / CELL) | 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    edt(inside, CELL);
    edt(outside, CELL);
    for (let i = 0; i < inside.length; i++) {
      const d = inside[i] - outside[i];
      const row = CELL - 1 - ((i / CELL) | 0); // y up
      pixels[row * CELL * count + slot * CELL + (i % CELL)] =
        Math.max(0, Math.min(255, Math.round((0.5 + d / (2 * SDF_RANGE)) * 255)));
    }
    const circles = pack(inside);
    let area = 0, cx = 0, cy = 0;
    for (let i = 0; i < circles.length; i += 3) {
      const a = circles[i + 2] ** 2;
      area += a;
      cx += circles[i] * a;
      cy += circles[i + 1] * a;
    }
    cx /= area;
    cy /= area;
    for (let i = 0; i < circles.length; i += 3) {
      circles[i] -= cx;
      circles[i + 1] -= cy;
    }
    return {
      slot,
      cx,
      cy,
      hw: (maxX - minX + 1) / 2 / CELL,
      hh: (maxY - minY + 1) / 2 / CELL,
      circles,
    };
  });
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, CELL * count, CELL, 0, gl.RED, gl.UNSIGNED_BYTE, pixels);
  setSampling(gl, gl.LINEAR, gl.CLAMP_TO_EDGE);
  return { tex, shapes, count };
}
