import { QUAD_CORNER } from '../../engine/gl';

/** Baked once into a tiling texture so the per-pixel work stays tiny.
 *  r, g: two smooth noises. b: distance to the nearest plate edge. a: plate id. */
export const NOISE_FS = `#version 300 es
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
  vec2 p = uv * C, n = floor(p), f = fract(p);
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

/** Splashes are soft blobs added into a small texture. Where they overlap
 *  each other or the pool, they pull together like real liquid. */
export const GOO_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset;
out vec2 q; out float heat;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  heat = b.y;
  float speed = length(a.zw);
  vec2 dir = speed > .01 ? a.zw / speed : vec2(1, 0);
  float stretch = 1. + min(speed * .045, .8);
  vec2 k = q * vec2(stretch, 1. / sqrt(stretch)) * b.x * 2.4;
  vec2 p = a.xy + offset + dir * k.x + vec2(-dir.y, dir.x) * k.y;
  gl_Position = vec4(p / view * 2. - 1., 0, 1);
}`;

export const GOO_FS = `#version 300 es
precision mediump float;
in vec2 q; in float heat; out vec4 o;
void main() {
  float u = max(0., 1. - dot(q, q));
  float f = 1.6 * u * u;
  o = vec4(f, f * heat, 0, 0);
}`;

/** Colour of glowing rock from cold (0) to white-hot (1+), in linear HDR. */
const RAMP = `
vec3 ramp(float t) {
  t = max(t, 0.);
  vec3 c = mix(vec3(.012, .007, .008), vec3(.20, .012, .006), smoothstep(.05, .34, t));
  c = mix(c, vec3(.95, .10, .012), smoothstep(.28, .56, t));
  c = mix(c, vec3(1.75, .33, .025), smoothstep(.52, .80, t));
  return mix(c, vec3(3.0, 1.15, .20), smoothstep(.80, 1.15, t));
}`;

export const SCENE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D surf, noise, goo;
uniform vec2 view, offset;
uniform float rest, time, glow, flash;
${RAMP}
float h1(float n) { return fract(sin(n * 91.345) * 47453.545); }

/** One row of hexagonal basalt columns. Returns rgb and coverage. */
vec4 columns(vec2 p, float w, float seed, float gap, float dim) {
  float c = p.x / w, id = floor(c), f = c - id;
  float r = h1(id + seed), r2 = h1(id * 1.7 + seed + 9.);
  // Taller towards the sides, so the middle opens into a cave.
  float side = abs((id + .5) * w / view.x - .5) * 2.;
  float open = mix(1., .42, smoothstep(.15, 1.05, side));
  float ceil_ = rest + gap * open + 1.5 + r * 1.7;
  float base = rest - 1.2 + (1. - open) * gap * .62 + r2 * 1.5;
  // Slanted caps, like broken columns.
  float slope = (f - .5) * w * (r - .5) * .9;
  float top = p.y - ceil_ - slope, low = base + slope - p.y;
  float d = max(top, low);
  float cover = smoothstep(-.012, .012, d);
  // Three visible faces, each catching the light differently.
  float face = f < .27 ? .55 : (f < .74 ? 1. : .38);
  float seam = smoothstep(0., .05, f) * smoothstep(1., .95, f);
  float grain = texture(noise, vec2(p.x * .09 + r, p.y * .035)).r;
  float grain2 = texture(noise, p * vec2(.23, .12) + r2).g;
  // Columns break across as well as along.
  float j = p.y / (w * 1.25) + r * 5. + (f - .5) * (r2 - .5) * .5;
  float joint = smoothstep(.0, .045, abs(fract(j) - .5));
  float block = .72 + .5 * h1(floor(j + .5) + id * 3.1);
  seam *= mix(.35, 1., joint) * block;
  float up = max(p.y - rest, 0.);
  float lit = glow * exp(-up * .36) * face * seam * (.12 + smoothstep(.25, .75, grain) * 1.15);
  vec3 col = vec3(1., .20, .045) * lit * .40 * dim;
  // Faint cold daylight from a gap overhead keeps the rock from going flat.
  col += vec3(.030, .036, .050) * face * seam * grain2 * smoothstep(1., 9., p.y) * dim;
  // Hot under-edge on hanging columns.
  col += vec3(1., .22, .04) * glow * exp(-max(top, 0.) * 7.) * step(low, top) * exp(-up * .3) * .32 * dim;
  return vec4(col, cover);
}

vec3 cavern(vec2 p, vec2 raw) {
  float up = max(p.y - rest, 0.);
  float x = p.x / view.x - .5;
  float n = texture(noise, vec2(raw.x * .045 + time * .004, raw.y * .06 - time * .018)).r;
  float n2 = texture(noise, vec2(raw.x * .10 - time * .006, raw.y * .13 - time * .035) + n * .3).g;
  float smoke = smoothstep(.25, .8, n * .55 + n2 * .5);
  vec3 c = vec3(.013, .010, .014);
  c += vec3(.95, .17, .035) * glow * exp(-up * .50) * (.07 + smoke * .55) * exp(-x * x * 2.);
  vec4 far = columns(raw + offset * .35, .62, 3., 5.2, .34);
  c = mix(c, far.rgb + c * .35, far.a);
  c += vec3(.8, .14, .03) * glow * smoke * exp(-up * .55) * .12;
  vec4 near = columns(raw + offset * .7, 1.05, 41., 6.6, 1.);
  c = mix(c, near.rgb, near.a);
  return c + vec3(.9, .2, .05) * flash * exp(-up * .25) * .35;
}

void main() {
  vec2 raw = uv * view, p = raw - offset;
  float tx = 1. / float(textureSize(surf, 0).x);
  vec4 s = texture(surf, vec2(p.x / view.x, .5));
  float l = texture(surf, vec2(p.x / view.x - tx, .5)).r;
  float r = texture(surf, vec2(p.x / view.x + tx, .5)).r;
  float slope = (r - l) / (2. * tx * view.x);
  float depth = (rest + s.r - p.y) / sqrt(1. + slope * slope);
  // A cooled skin is lumpy; molten rock is smooth.
  depth += (texture(noise, vec2((p.x - s.g) * .16, .31)).r - .5) * .30 * s.a;
  vec2 g = texture(goo, uv).rg;

  // Pool and splashes share one field, so they join with a neck.
  float field = exp(min(depth, 0.) * 5.) + g.r;
  float edge = fwidth(field) + 1e-4;
  float inside = depth > 0. ? 1. : smoothstep(1. - edge, 1. + edge, field);
  // Neighbouring pixels can disagree about depth's sign; soften that seam.
  float px = view.y / float(textureSize(goo, 0).y) * .33;
  if (depth < px && depth > -px) inside = max(inside, smoothstep(-px, px, depth));

  vec3 c = vec3(0);
  if (inside < 1.) c = cavern(p, raw);
  if (inside > 0.) {
    float heat = s.b, crust = s.a;
    float dd = max(depth, 0.);
    vec2 q = vec2(p.x - s.g * exp(-dd * .25), p.y - s.r * exp(-dd * .4));
    vec2 n1 = texture(noise, q * vec2(.05, .062) + vec2(time * .0035, -time * .008)).rg;
    float n2 = texture(noise, q * vec2(.085, .13) + (n1 - .5) * .75 + vec2(0, -time * .014)).r;
    float n3 = texture(noise, q * vec2(.31, .40) + (n1 - .5) * 1.1 - vec2(time * .01, time * .02)).g;
    // Bright rivers run where the noise crosses its midpoint.
    float vein = 1. - smoothstep(0., .16, abs(n2 - .5));
    float low = dd / (rest + s.r);
    float t = .27 + heat * .27 + (n1.r - .5) * .55 + vein * (.13 + heat * .15) + (n3 - .5) * .30;
    t -= low * low * .30;
    t += exp(-dd * 2.6) * (.10 + heat * .34) * (1. - crust * .7);
    float splash = depth < 0. ? 1. : 0.;
    t = mix(t, clamp(g.g / max(g.r, .01), 0., 1.2) * .56 + .10 + (n3 - .5) * .5 + .22 * smoothstep(1.7, 1., g.r), splash * smoothstep(0., .25, g.r));
    c = ramp(t);

    // Crust: plates riding on the surface, shrinking into islands as it heats.
    vec2 cu = q * vec2(.082, .19) + (n1 - .5) * .05;
    vec4 v = texture(noise, cu);
    float width = mix(.50, .018, smoothstep(.0, .72, crust)) + (n3 - .5) * .07;
    float thick = (.08 + crust * (.75 + v.a * 1.05)) + (n2 - .5) * .4;
    float plate = smoothstep(width, width + .035, v.b) * smoothstep(thick, thick - .12, dd) * smoothstep(-.05, .03, depth);
    plate *= smoothstep(.02, .2, crust);
    // Drowned slabs sinking through the melt.
    vec4 v2 = texture(noise, q * vec2(.045, .10) + vec2(.37, .11 + time * .0025) + (n1 - .5) * .06);
    float slab = smoothstep(.17, .23, v2.b) * step(.62, v2.a) * smoothstep(.7, 1.6, dd);
    float bump = texture(noise, cu * 4.7 + .013).r - texture(noise, cu * 4.7 - vec2(.004, .017)).r;
    vec3 rock = vec3(.034, .025, .026) * (.25 + n3 * 1.5) * (.7 + v.a * .7) + bump * vec3(.17, .085, .06);
    rock += vec3(.035, .040, .052) * smoothstep(.13, .0, dd);
    float ember = exp(-(v.b - width) * 17.) + exp(-(thick - dd) * 7.) * .7;
    rock = max(rock, 0.) + ramp(.30 + heat * .32) * ember * .85;
    c = mix(c, rock, plate * .96);
    vec3 sunk = ramp(.12 + heat * .20 + exp(-(v2.b - .17) * 14.) * .30 + (n3 - .5) * .22);
    c = mix(c, sunk, slab * .72 * (1. - plate));

    // Skin of light along the surface line.
    c += ramp(.5 + heat * .55) * exp(-dd * 26.) * (.30 + heat * .7) * (1. - plate * .75) * (1. - splash);
    c *= 1. + flash * .35;
    if (inside < 1.) c = mix(cavern(p, raw), c, inside);
  }
  o = vec4(c, 1);
}`;

export const BODY_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset; uniform float cells;
out vec2 q; out vec2 cellPos; out vec2 world;
flat out vec4 info; flat out vec2 rot;
${QUAD_CORNER}
void main() {
  vec2 c = quadCorner() * .5;
  q = c;
  cellPos = vec2((b.y + .5 + c.x) / cells, c.y + .5);
  rot = a.zw; info = b;
  vec2 r = vec2(c.x * a.z - c.y * a.w, c.x * a.w + c.y * a.z) * b.x;
  world = a.xy + r;
  gl_Position = vec4((world + offset) / view * 2. - 1., 0, 1);
}`;

export const BODY_FS = `#version 300 es
precision highp float;
in vec2 q; in vec2 cellPos; in vec2 world;
flat in vec4 info; flat in vec2 rot;
uniform sampler2D atlas, surf, noise;
uniform vec2 view; uniform float rest, glow, cells, flash;
out vec4 o;
${RAMP}
const float RANGE = 20. / 128.;
/** Signed distance in cell units, positive inside the stone. */
float sd(vec2 d) {
  vec2 k = q + d;
  if (abs(k.x) > .496 || abs(k.y) > .496) return -RANGE;
  return (texture(atlas, cellPos + vec2(d.x / cells, d.y)).r - .5) * 2. * RANGE;
}
vec2 turn(vec2 v) { return vec2(v.x * rot.x - v.y * rot.y, v.x * rot.y + v.y * rot.x); }
vec2 unturn(vec2 v) { return vec2(v.x * rot.x + v.y * rot.y, -v.x * rot.y + v.y * rot.x); }
void main() {
  float scale = info.x, heat = info.z;
  float px = fwidth(q.x) + fwidth(q.y);
  vec2 su = q * max(scale, 2.6) * .11 + info.w * 7.;
  float rough = texture(noise, su * 1.7).r;
  float d = sd(vec2(0)) + (rough - .5) * .022;
  // Thickness: the same outline swept away from the viewer.
  vec2 back = unturn(vec2(.020, .058));
  float deep = max(d, max(sd(back * .34), max(sd(back * .67), sd(back))) - .004);
  float cover = smoothstep(-px, px * .5, deep);
  if (cover <= .003) discard;
  float front = smoothstep(-px, px * .5, d);

  const float E = .012;
  vec2 grad = vec2(sd(vec2(E, 0)) - sd(vec2(-E, 0)), sd(vec2(0, E)) - sd(vec2(0, -E)));
  float bevel = 1. - smoothstep(.0, .055, d);
  float tone = texture(noise, su * 2.6 + .4).g;
  // Pitted surface: a height map read twice gives cheap relief.
  float pit = texture(noise, su * 4.3).r;
  vec2 relief = pit - vec2(texture(noise, su * 4.3 + vec2(.008, 0)).r, texture(noise, su * 4.3 + vec2(0, .008)).r);
  vec2 tilt = -turn(grad) / (2. * E) * bevel + turn(relief) * 9. + (vec2(rough, tone) - .5) * .8;
  vec3 n = normalize(vec3(tilt, .85));

  float level = rest + texture(surf, vec2(world.x / view.x, .5)).r;
  vec4 s = texture(surf, vec2(world.x / view.x, .5));
  float above = world.y - level;
  float near = exp(-max(above, 0.) * .42);
  // Lit from below by the lava, from above by a trace of daylight.
  float under = max(0., dot(n, normalize(vec3(.0, -.9, .45))));
  float sky = max(0., dot(n, normalize(vec3(-.35, .85, .4))));
  vec3 stone = vec3(.088, .070, .066) * (.30 + pit * 1.35);
  vec3 lava = vec3(2.3, .42, .08) * (glow + flash);
  vec3 c = stone * (lava * near * (.10 + under * 1.5) + vec3(.62, .70, .90) * (.05 + sky * .95));
  // The swept side faces the glow.
  vec3 side = stone * (lava * near * .34 + vec3(.05, .06, .08));
  c = mix(side, c, front);

  // Cracks light up as the stone soaks in heat.
  vec4 v = texture(noise, su * .62 + (rough - .5) * .03);
  float crack = exp(-v.b * mix(60., 22., heat)) * front;
  c += ramp(.30 + heat * .62) * crack * smoothstep(.12, .75, heat) * 1.1;
  c += ramp(.35 + heat * .3) * bevel * heat * .16 * front;

  // Below the surface the melt swallows it gradually.
  float depth = max(-above, 0.);
  float wet = smoothstep(.03, -.03, above);
  float lick = exp(-abs(above) * 9.);
  vec3 sunk = mix(vec3(.05, .012, .008), ramp(.44 + s.b * .2) * .55, 1. - smoothstep(0., .05, d));
  sunk += ramp(.35 + heat * .5) * crack * .5;
  c = mix(c, sunk, wet);
  c += ramp(.55 + s.b * .4) * lick * (.16 + s.b * .45);
  float alpha = cover * mix(1., .80 * exp(-depth * .34), wet);
  o = vec4(c * alpha, alpha);
}`;

export const EMBER_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset; uniform float pixel;
out vec2 q; out float heat;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  float speed = length(a.zw);
  vec2 dir = speed > .01 ? a.zw / speed : vec2(0, 1);
  float size = max(b.x, pixel * 1.1);
  // Fades out with life, flickers a little.
  heat = min(1., b.z * 1.4) * (b.x / size) * (.7 + .3 * sin(b.z * 23. + b.w * 40.));
  vec2 k = q * size * vec2(1. + min(speed * .16, 3.), 1.);
  vec2 p = a.xy + offset + dir * k.x + vec2(-dir.y, dir.x) * k.y;
  gl_Position = vec4(p / view * 2. - 1., 0, 1);
}`;

export const EMBER_FS = `#version 300 es
precision mediump float;
in vec2 q; in float heat; out vec4 o;
void main() {
  float u = max(0., 1. - dot(q, q));
  o = vec4(mix(vec3(1.6, .22, .03), vec3(4., 1.7, .5), heat * u) * u * u * heat, 0);
}`;
