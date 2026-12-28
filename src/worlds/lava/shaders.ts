import { QUAD_CORNER } from '../../engine/gl';
import { SURFACE_AT } from '../../engine/surface';
import { RAMP } from '../../engine/ramp';

/** The cave behind the pool. */
export const BACK_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D noise;
uniform vec2 view, offset;
uniform float rest, time, glow, flash;
${RAMP}

/** Rough rock above and below, lit from underneath by the pool. Returns rgb and coverage. */
vec4 crags(vec2 p, float size, float seed, float gap, float dim) {
  // Closes in towards the sides, so the middle opens into a cave.
  float side = p.x / view.x - .5;
  float open = mix(1., .42, smoothstep(.15, 1.05, abs(side) * 2.));
  float a = p.x / size;
  float n = texture(noise, vec2(a * .050, seed * .13)).r, m = texture(noise, vec2(a * .050 + .5, seed * .27)).r;
  float j = texture(noise, vec2(a * .13, seed * .19)).g, j2 = texture(noise, vec2(a * .13, seed * .19 + .5)).g;
  // Stone drips into points where the roof hangs lowest.
  float spike = pow(max(1. - abs(j - .5) * 3.2, 0.), 3.);
  float ceil_ = rest + gap * open + 1.1 + n * 3.4 - spike * 1.5 * size;
  float base = rest - 1.9 + (1. - open) * gap * .66 + m * 2.6 + (j2 - .5) * 1.7 * size;
  float top = p.y - ceil_, low = base - p.y;
  float d = max(top, low);
  float cover = smoothstep(-.03, .03, d);
  if (cover <= 0.) return vec4(0);
  // Relief: whatever leans towards the light below catches it.
  vec2 fp = vec2(p.x * .115, p.y * .060) / size + seed * .23;
  vec2 to = vec2(-sign(side) * .009, -.010);
  float h = texture(noise, fp).r, h2 = texture(noise, fp * 3.1 + .4).g;
  float lean = (h - texture(noise, fp + to).r) * 7. + (h2 - texture(noise, fp * 3.1 + .4 + to).g) * 3.2;
  float face = smoothstep(-.35, .85, lean);
  float hollow = smoothstep(.25, .55, h) * (.55 + h2 * .9);
  float up = max(p.y - rest, 0.);
  vec3 col = vec3(1., .20, .045) * glow * exp(-up * .30) * (.04 + face * .62) * hollow * .52 * dim;
  // Faint cold daylight from a gap overhead keeps the rock from going flat.
  col += vec3(.034, .040, .055) * (1.2 - face) * hollow * smoothstep(1., 9., p.y) * dim;
  // Hot rims on whatever faces the pool.
  col += vec3(1., .22, .04) * glow * exp(-max(top, 0.) * 6.) * step(low, top) * exp(-up * .22) * .30 * dim;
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
  vec4 far = crags(raw + offset * .35, .62, 3., 5.2, .40);
  c = mix(c, far.rgb + c * .35, far.a);
  c += vec3(.8, .14, .03) * glow * smoke * exp(-up * .55) * .12;
  // Lava pouring from cracks in the roof, spreading and breaking up as it falls.
  for (int i = 0; i < 2; i++) {
    float k = float(i), at = view.x * (k < .5 ? .135 : .845) - offset.x * .35;
    if (abs(raw.x - at) > 2.6) continue;
    float drop = max(rest + 7. - raw.y, 0.);
    float dx = raw.x - at - (texture(noise, vec2(.3 + k * .4, raw.y * .045)).r - .5) * .55;
    float wide = .09 + .04 * k + drop * .022;
    c += vec3(1., .22, .04) * max(exp(-abs(dx) * 1.3) - .05, 0.) * (.10 + .10 * smoothstep(4., 7., drop)) * (.7 + glow * .5);
    if (abs(dx) > wide * 2.) continue;
    float run = texture(noise, vec2(dx * .55 / wide * .25 + k * .4, raw.y * .055 + time * .085)).r;
    float run2 = texture(noise, vec2(dx * 1.3 + k * .7, raw.y * .13 + time * .19)).g;
    float body = 1. - abs(dx) / wide + (run - .5) * 1.5 + (run2 - .5) * .8;
    float stream = smoothstep(.0, .55, body);
    c = mix(c, ramp(.20 + run * .48 + run2 * .22 + .16 * smoothstep(.4, 1.2, body)) * .70, stream * .92);
  }
  vec4 near = crags(raw + offset * .7, 1.1, 41., 6.6, 1.);
  c = mix(c, near.rgb, near.a);
  return c + vec3(.9, .2, .05) * flash * exp(-up * .25) * .35;
}

void main() {
  vec2 raw = uv * view - vec2(0, .62);
  o = raw.y < rest - 1.6 ? vec4(0, 0, 0, 1) : vec4(cavern(raw - offset, raw), 1);
}`;

/** The pool, cut away at the front. */
export const SCENE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D surf, noise, goo, back;${SURFACE_AT}
uniform vec2 view, offset;
uniform float rest, time, glow, flash;
${RAMP}

/** The top of the pool, running back into the cave: dark rafts with fire between them. */
vec3 poolTop(vec2 raw, float heat, float crust) {
  const float FAR = .62;
  float t = max(rest + FAR - raw.y, 0.);
  float z = 1. / (t + .07);
  vec2 w = vec2((raw.x - view.x * .5) * z * .034 + 2., z * .22 + time * .0025);
  vec2 n = texture(noise, w * .8).rg - .5;
  vec4 v = texture(noise, w * vec2(.62, .85) + n * .07);
  float fine = texture(noise, w * 2.6).g;
  float gap = mix(.34, .050, smoothstep(.0, .7, crust)) + n.x * .06;
  float raft = smoothstep(gap, gap + .05, v.b);
  vec3 hot = ramp(.44 + heat * .34 + n.y * .5 - v.b * .3);
  vec3 rock = vec3(.040, .028, .027) * (.4 + fine * 1.3) + ramp(.30 + heat * .30) * exp(-(v.b - gap) * 20.) * .55;
  vec3 c = mix(hot, rock, raft);
  // It melts into its own glow with distance.
  vec3 far = vec3(.62, .115, .024) * (.35 + glow * .65);
  return mix(c, far, exp(-t * 5.5) * .80) * mix(1., .80, smoothstep(.1, .8, t));
}

void main() {
  vec2 raw = uv * view, p = raw - offset;
  float tx = 1. / float(textureSize(surf, 0).x);
  vec4 s = surfaceAt(p.x / view.x);
  float l = surfaceAt(p.x / view.x - tx).r;
  float r = surfaceAt(p.x / view.x + tx).r;
  float slope = (r - l) / (2. * tx * view.x);
  float depth = rest + s.r - p.y;
  // A steep face is nearer than what's straight up, but only close to it.
  depth /= sqrt(1. + slope * slope * exp(-max(depth, 0.) * .9));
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
  if (inside < 1.) {
    c = texture(back, uv).rgb;
    float line = smoothstep(-.03, .03, rest + .62 - raw.y + offset.y * .5);
    if (line > 0.) c = mix(c, poolTop(raw - vec2(0, offset.y * .5), s.b, s.a), line);
  }
  vec3 behind = c;
  if (inside > 0.) {
    float heat = s.b, crust = s.a;
    float dd = max(depth, 0.);
    vec2 q = vec2(p.x - s.g * exp(-dd * .25), p.y - s.r * exp(-dd * .4));
    // Slow, folding currents: each layer of noise is carried along by the one below it.
    // Two layers drifting apart make it churn and fold rather than just slide past.
    vec2 n0 = (texture(noise, q * vec2(.021, .027) + time * vec2(.0034, -.0020)).rg + texture(noise, q * vec2(.026, .022) + .4 - time * vec2(.0030, .0024)).gr - 1.) * .72;
    vec2 n1 = texture(noise, q * vec2(.042, .056) + n0 * .34 + vec2(time * .0028, -time * .0052)).rg;
    float n2 = texture(noise, q * vec2(.070, .105) + (n1 - .5) * .62 + n0 * .3 + vec2(0, -time * .0095)).r;
    float n3 = texture(noise, q * vec2(.20, .27) + (n1 - .5) * .85 - vec2(time * .006, time * .013)).g;
    // Bright rivers run where the noise crosses its midpoint, soft at the edges.
    float vein = 1. - smoothstep(0., .24, abs(n2 - .5));
    vein *= vein;
    float low = dd / (rest + s.r);
    float t = .36 + heat * .24 + (n1.r - .5) * .50 + vein * (.13 + heat * .14) + (n3 - .5) * .16;
    t -= low * low * .22;
    t += exp(-dd * 2.6) * (.10 + heat * .34) * (1. - crust * .7);
    float splash = depth < 0. ? 1. : 0.;
    t = mix(t, clamp(g.g / max(g.r, .01), 0., 1.2) * .56 + .10 + (n3 - .5) * .3 + .22 * smoothstep(1.7, 1., g.r), splash * smoothstep(0., .25, g.r));
    c = ramp(t);

    // Crust: plates riding on the surface, shrinking into islands as it heats.
    vec2 cu = q * vec2(.082, .19) + (n1 - .5) * .09 + (n3 - .5) * .022;
    vec4 v = texture(noise, cu);
    float width = mix(.50, .018, smoothstep(.0, .72, crust)) + (n3 - .5) * .07;
    float thick = (.08 + crust * (.75 + n1.g * 1.05)) + (n2 - .5) * .4;
    float plate = smoothstep(width, width + .035, v.b) * smoothstep(thick, thick - .12, dd) * smoothstep(-.05, .03, depth);
    plate *= smoothstep(.02, .2, crust);
    // Drowned slabs sinking through the melt.
    vec4 v2 = texture(noise, q * vec2(.045, .10) + vec2(.37, .11 + time * .0025) + (n1 - .5) * .06);
    float slab = smoothstep(.12, .30, v2.b + (n3 - .5) * .25) * smoothstep(.50, .64, v2.r) * smoothstep(.7, 1.6, dd);
    float bump = texture(noise, cu * 4.7 + .013).r - texture(noise, cu * 4.7 - vec2(.004, .017)).r;
    vec3 rock = vec3(.034, .025, .026) * (.25 + n3 * 1.5) * (.7 + v.a * .7) + bump * vec3(.17, .085, .06);
    rock += vec3(.035, .040, .052) * smoothstep(.13, .0, dd);
    float ember = exp(-(v.b - width) * 17.) + exp(-(thick - dd) * 7.) * .7;
    rock = max(rock, 0.) + ramp(.30 + heat * .32) * ember * .85;
    c = mix(c, rock, plate * .96);
    vec3 sunk = ramp(.12 + heat * .20 + exp(-(v2.b - .17) * 14.) * .30 + (n3 - .5) * .22);
    c = mix(c, sunk, slab * .72 * (1. - plate));

    if (depth <= 0.) {
      // Flying drops: a dark skin forming on the cool side, the hot side still bright.
      vec2 px2 = 1.5 / vec2(textureSize(goo, 0));
      vec2 grad = vec2(texture(goo, uv + vec2(px2.x, 0)).r - texture(goo, uv - vec2(px2.x, 0)).r,
        texture(goo, uv + vec2(0, px2.y)).r - texture(goo, uv - vec2(0, px2.y)).r);
      float up = clamp(-grad.y * 1.5, -1., 1.);
      c *= 1. - .42 * max(up, 0.) + .35 * max(-up, 0.);
    }

    // Skin of light along the surface line.
    c += ramp(.5 + heat * .55) * exp(-dd * 26.) * (.30 + heat * .7) * (1. - plate * .75) * (1. - splash);
    c *= 1. + flash * .35;
    c = mix(behind, c, inside);
  }
  o = vec4(c, 1);
}`;

export const BODY_FS = `#version 300 es
precision highp float;
in vec2 q; in vec2 cellPos; in vec2 world;
flat in vec4 info; flat in vec2 rot;
uniform sampler2D atlas, surf, noise;${SURFACE_AT}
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
  float deep = d;
  for (int i = 1; i <= 7; i++) deep = max(deep, sd(back * float(i) / 7.) - .004);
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

  float level = rest + surfaceAt(world.x / view.x).r;
  vec4 s = surfaceAt(world.x / view.x);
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
