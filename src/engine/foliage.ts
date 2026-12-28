import { type GL, QUAD_CORNER, QuadBatch, createProgram } from './gl';
import { LEAF_SHAPE } from './leaves';

const SIZE = 1024;
const COUNT = 1500;

const VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
out vec2 q; flat out vec4 k;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  vec2 c = q * b.x * vec2(1., a.w);
  vec2 r = vec2(c.x * cos(a.z) - c.y * sin(a.z), c.x * sin(a.z) + c.y * cos(a.z));
  k = b;
  gl_Position = vec4((a.xy + r) * 2. - 1., 0, 1);
}`;

const FS = `#version 300 es
precision highp float;
in vec2 q; flat in vec4 k; out vec4 o;
${LEAF_SHAPE}
void main() {
  vec2 l = leafShape(q, k.w);
  float a = smoothstep(-.02, .05, l.x);
  if (a < .02) discard;
  float shade = (.42 + .34 * smoothstep(0., .16, l.y)) * (.80 + .40 * smoothstep(-.6, .6, q.y)) * (.62 + .38 * smoothstep(0., .22, l.x));
  o = vec4(vec3(shade, k.y, k.z) * a, a);
}`;

/**
 * A tiling texture of overlapping leaves. r: shading, g: colour, b: rank, a: cover.
 * Leaves with a low rank lie on top, so showing only ranks below some density
 * thins the foliage out leaf by leaf.
 */
export function bakeFoliage(gl: GL): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, SIZE, SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.viewport(0, 0, SIZE, SIZE);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const program = createProgram(gl, VS, FS);
  const batch = new QuadBatch(gl, COUNT * 4, 2);
  let p = 0;
  for (let i = 0; i < COUNT; i++) {
    const x = Math.random();
    const y = Math.random();
    const r = 0.030 + Math.random() * 0.022;
    const angle = Math.random() * 6.283;
    const wide = 0.55 + Math.random() * 0.45;
    const tint = Math.random();
    const kind = Math.random();
    // Repeat whatever hangs over an edge, so the tiles join up.
    for (const dx of x < r ? [0, 1] : x > 1 - r ? [0, -1] : [0]) {
      for (const dy of y < r ? [0, 1] : y > 1 - r ? [0, -1] : [0]) {
        batch.data.set([x + dx, y + dy, angle, wide, r, tint, 1 - i / COUNT, kind], p);
        p += 8;
      }
    }
  }
  gl.useProgram(program.handle);
  batch.count = p / 8;
  batch.draw();
  batch.dispose();
  gl.deleteProgram(program.handle);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fbo);
  gl.disable(gl.BLEND);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return tex;
}
