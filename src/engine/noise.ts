import { type GL, type Target, FULLSCREEN_VS, bindTarget, createProgram, createTarget } from './gl';

/** Baked once into a tiling texture so the per-pixel work stays tiny.
 *  r, g: two smooth noises. b: distance to the nearest plate edge. a: plate id. */
const NOISE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
vec2 hash(vec2 p, float per) {
  p = mod(p, per);
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
float value(vec2 p, float per, float seed) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  vec2 e = vec2(1, 0);
  float a = hash(i + seed, per).x, b = hash(i + e + seed, per).x;
  float c = hash(i + e.yx + seed, per).x, d = hash(i + e.xx + seed, per).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p, float per, float seed) {
  float s = 0., a = .5;
  for (int i = 0; i < 6; i++) { s += a * value(p, per, seed); p *= 2.; per *= 2.; a *= .5; }
  return s;
}
void main() {
  const float C = 8.;
  // Bent a little, so the edges wander the way cracks do instead of running straight.
  vec2 bend = vec2(fbm(uv * 5., 5., 11.), fbm(uv * 5., 5., 17.)) - .5;
  bend += (vec2(fbm(uv * 20., 20., 23.), fbm(uv * 20., 20., 29.)) - .5) * .28;
  vec2 p = uv * C + bend * 1.5, n = floor(p), f = fract(p);
  vec2 mg, mr; float md = 8.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(i, j), r = g + hash(n + g, C) - f;
    float d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = g; }
  }
  float edge = 8.;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 g = mg + vec2(i, j), r = g + hash(n + g, C) - f;
    if (dot(mr - r, mr - r) > 1e-5) edge = min(edge, dot(.5 * (mr + r), normalize(r - mr)));
  }
  o = vec4(fbm(uv * 6., 6., 0.), fbm(uv * 7., 7., 3.), edge, hash(n + mg, C).y);
}`;

/** Bakes the shared noise texture. Takes a millisecond or two, once per world. */
export function bakeNoise(gl: GL): Target {
  const target = createTarget(gl, 512, 512, gl.REPEAT);
  const bake = createProgram(gl, FULLSCREEN_VS, NOISE_FS);
  const vao = gl.createVertexArray();
  gl.disable(gl.BLEND);
  bindTarget(gl, target);
  gl.useProgram(bake.handle);
  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
  gl.deleteVertexArray(vao);
  gl.deleteProgram(bake.handle);
  return target;
}
