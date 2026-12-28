import { QUAD_CORNER } from '../../engine/gl';
import { SHADE_AT } from '../../engine/floaters';
import { SURFACE_AT } from '../../engine/surface';

const COMMON = `
float h1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 sky(vec2 p, vec2 view, float rest, float storm) {
  float up = max(p.y - rest, 0.);
  vec2 sun = vec2(p.x - view.x * .27, up - 3.35);
  float d = length(sun);
  vec3 c = mix(vec3(.92, .60, .33), vec3(.36, .47, .45), smoothstep(.2, 2.9, up));
  c = mix(c, vec3(.045, .185, .27), smoothstep(1.8, 6.2, up));
  c += vec3(1., .62, .30) * exp(-d * .85) * .50 + vec3(1.3, .85, .45) * exp(-d * 2.6) * .55;
  c += vec3(4., 3., 1.9) * smoothstep(.52, .40, d) * (1. - storm * .75);
  return mix(c, vec3(.52, .27, .115) * (1.05 - up * .055), storm * .86);
}`;

/** Sky, rock towers and far dunes. */
export const BACK_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D noise;
uniform vec2 view, offset;
uniform float rest, time, storm;
${COMMON}

/** Sharp-crested dunes: a long windward rise, then a short lee slope.
 *  Returns height, and where we are along the dune. */
vec2 dune(float x, float w, float seed) {
  float a = x / w, id = floor(a), f = a - id;
  float tall = .45 + .55 * h1(id + seed);
  float r = f < .64 ? f / .64 : (1. - f) / .36;
  float y = f < .64 ? r * r * (2.2 - 1.2 * r) : pow(r, 1.35);
  return vec2(y * tall, f);
}

vec4 dunes(vec2 p, float w, float seed, float tall, float far) {
  vec2 d = dune(p.x, w, seed);
  float swell = texture(noise, vec2(p.x * .012 + seed, .2)).r - .4;
  float top = tall * d.x + swell * 1.6;
  float y = p.y - rest;
  float below = top - y;
  float cover = smoothstep(-.010, .010, below);
  // The crest wanders down the face, splitting sun from shade.
  float split = .64 + below * .16 / tall + sin(below * 2.6 / tall + seed) * .05;
  float shade = smoothstep(-.012, .030, d.y - split) * smoothstep(1.04, .80, d.y);
  float n = texture(noise, vec2(p.x * .06, p.y * .16) + seed).r;
  // Wind ripples: close-set lines that bend with the face and fade in and out.
  vec2 rq = vec2(p.x * .55 + below * 1.1, below * 5.2 + p.x * .7) + n * 2.4;
  float ripple = sin(rq.y * 3.1 + sin(rq.x * 1.7) * .9) * smoothstep(.35, .65, texture(noise, p * vec2(.07, .19) + seed).g);
  float lee = smoothstep(.0, .6, d.y / .64);
  vec3 lit = mix(vec3(.70, .335, .135), vec3(.98, .51, .215), lee) * (.86 + n * .28 + ripple * .045 * (1. - far));
  vec3 dark = mix(vec3(.25, .115, .085), vec3(.40, .20, .13), smoothstep(.0, 1.2, below / tall)) * (.85 + n * .3);
  vec3 c = mix(lit, dark, shade * .92);
  c += vec3(.34, .19, .08) * exp(-max(below, 0.) * 8.) * (1. - shade);
  vec3 air = sky(vec2(p.x, rest + .5), view, rest, storm);
  return vec4(mix(c, air, far), cover);
}

/** Flat-topped rock towers standing far off. */
vec4 mesas(vec2 p) {
  const float W = 4.6;
  float a = p.x / W + .35, id = floor(a), f = a - id;
  float r = h1(id + 71.), r2 = h1(id * 3.7 + 5.);
  float rough = (texture(noise, vec2(p.x * .12, p.y * .05)).r - .5) * .10;
  float side = (.18 + r2 * .20) - abs(f - .5) + rough;
  // A sheer cliff standing on a long slope of fallen rock.
  float cliff = smoothstep(.0, .055, side), skirt = smoothstep(-.02, 1., side * 2.4 + .55);
  float top = smoothstep(.30, .34, r) * mix(skirt * .95, 1.35 + r * 1.9, cliff);
  top -= cliff * (.55 * smoothstep(.45, .60, texture(noise, vec2(p.x * .085, .6)).r) + .12 * texture(noise, vec2(p.x * .28, .1)).g);
  float below = top - (p.y - rest);
  if (below < -.02 || top <= .02) return vec4(0);
  // Gullies worn down the cliffs, lit from the left, across level beds of harder and softer rock.
  vec2 gq = vec2(p.x * .23 + p.y * .028, p.y * .050 - p.x * .030);
  float gully = texture(noise, gq).r;
  float relief = (gully - texture(noise, gq - vec2(.012, 0.)).r) * 3.2 + (texture(noise, gq * 2.9).g - texture(noise, gq * 2.9 - vec2(.014, 0.)).g) * 1.5;
  float band = texture(noise, vec2(.4 + p.x * .004, p.y * .16)).r, thin = texture(noise, vec2(.7 + p.x * .006, p.y * .52)).g;
  float faceL = smoothstep(.30, -.28, f - .5);
  vec3 c = mix(vec3(.21, .095, .085), vec3(.66, .30, .155), clamp(faceL * .75 + relief * .45, 0., 1.));
  c *= .62 + smoothstep(.40, .56, band) * .42 + (thin - .3) * .40;
  c = mix(c, vec3(.60, .31, .17), smoothstep(.9, .1, p.y - rest) * .45);
  return vec4(mix(c, sky(vec2(p.x, rest + .9), view, rest, storm), .36), smoothstep(-.01, .01, below) * step(.02, top));
}

vec3 above(vec2 raw) {
  vec2 q = raw - offset * .15;
  vec3 c = sky(q, view, rest, storm);
  float wisp = texture(noise, vec2(q.x * .022 + time * .0015, q.y * .15)).r;
  c += vec3(.42, .30, .22) * smoothstep(.52, .80, wisp) * smoothstep(1.5, 4., q.y - rest) * .42 * (1. - storm);
  // A pair of buzzards riding the warm air.
  if (q.y > rest + 3. && q.y < rest + 5.2 && q.x > view.x * .5) for (int i = 0; i < 2; i++) {
    float k = float(i), t = time * (.10 + k * .03) + k * 2.4;
    vec2 b = q - vec2(view.x * (.66 + .10 * k) + cos(t) * 1.7, rest + 3.7 + k * .6 + sin(t) * .35);
    float flap = .30 + .16 * sin(time * 3.1 + k * 2.) * smoothstep(.2, .9, sin(time * .37 + k * 3.));
    float ax = abs(b.x);
    float wing = abs(b.y - ax * flap * (1. - ax * 2.6)) - .030 * (1. - ax * 3.2);
    c = mix(c, vec3(.10, .07, .06), smoothstep(.014, 0., wing) * step(ax, .30) * .8 * (1. - storm));
  }
  float veil = 1. - storm * .82;
  vec4 m = mesas(raw - offset * .28);
  c = mix(c, m.rgb, m.a * veil);
  m = dunes(raw - offset * .40, 6.8, 3., 1.5, .42);
  c = mix(c, m.rgb, m.a * veil);
  m = dunes(raw - offset * .62 + vec2(2.6, .25), 9.7, 17., 1.55, .12);
  c = mix(c, m.rgb, m.a * (1. - storm * .6));
  return c;
}

void main() { o = vec4(above(uv * view), 1); }`;

/** The dune in front, cut away to show the beds under it. */
export const SCENE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D surf, noise, back;${SURFACE_AT}
uniform vec2 view, offset;
uniform float rest, time, storm, drift;
${SHADE_AT}
${COMMON}

/** A coiled shell, long since turned to stone. */
vec2 shell(vec2 p, float r, float spin) {
  float d = length(p);
  if (d > r) return vec2(0);
  float th = atan(p.y, p.x) + spin;
  float w = fract(log(d / r + .001) * 1.45 - th / 6.2832);
  float rib = sin(th * 19. + w * 2.4) * .5 + .5;
  float groove = smoothstep(.0, .13, w) * smoothstep(1., .87, w);
  float light = .45 + .55 * sin(w * 3.1416) * (.65 + rib * .5) + dot(p / r, vec2(-.35, .45)) * .6;
  return vec2(light * mix(.35, 1., groove), smoothstep(r, r - .03, d));
}

void main() {
  vec2 raw = uv * view, p = raw - offset;
  float tx = 1. / float(textureSize(surf, 0).x);
  vec4 s = surfaceAt(p.x / view.x);
  float l = surfaceAt(p.x / view.x - tx).r;
  float r = surfaceAt(p.x / view.x + tx).r;
  float slope = (r - l) / (2. * tx * view.x);
  float dd = rest + s.r - p.y;
  // A steep face is nearer than what's straight up, but only close to it.
  dd /= sqrt(1. + slope * slope * exp(-max(dd, 0.) * .9));
  float px = fwidth(p.y);
  // Loose grains blur the line while the surface is moving.
  float fuzz = (h2(floor(p * 58.)) - .5) * (.006 + s.b * .07);
  float inside = smoothstep(-px, px, dd + fuzz);

  vec3 c = vec3(0);
  if (inside < 1.) c = texture(back, uv).rgb;
  vec3 behind = c;
  if (inside > 0.) {
    dd = max(dd, 0.);
    float carry = exp(-dd * .9);
    vec2 q = vec2(p.x - s.g * carry, p.y - s.r * exp(-dd * .55));
    vec2 n = texture(noise, q * vec2(.045, .070)).rg;
    float fine = texture(noise, q * vec2(.33, .47)).r;

    // Beds laid down over ages: they follow the dunes up top, then flatten out.
    float t = q.y + (n.r - .5) * .9 + sin(q.x * .23) * .22;
    float bed = texture(noise, vec2(.13, t * .105)).r;
    float bed2 = texture(noise, vec2(.71, t * .37)).g;
    // Sloping lines within each bed, left by old lee faces.
    float lean = t * 1.05 + q.x * .16 * (h1(floor(t * .85)) - .35);
    float line = texture(noise, vec2(q.x * .008, lean * .93)).r;
    vec3 rock = mix(vec3(.60, .30, .125), vec3(.36, .125, .060), smoothstep(.40, .62, bed));
    rock = mix(rock, vec3(.72, .47, .245), smoothstep(.56, .70, bed2) * .75);
    rock *= .66 + line * .72;
    rock = mix(rock, vec3(.105, .042, .032), smoothstep(1.2, 4.4, dd) * .80);

    // Pebbles and shells down in the old beds.
    vec2 pc = q * vec2(1.05, 1.5), pi = floor(pc);
    float ph = h2(pi), ps = h2(pi + 31.);
    if (ph > .80) {
      // Round stones, each squashed and tilted its own way.
      vec2 e = (fract(pc) - .5 - (vec2(ps, h2(pi + 7.)) - .5) * .45) / vec2(1.05, 1.5);
      float ang = ps * 3.1;
      e = vec2(e.x * cos(ang) - e.y * sin(ang), e.x * sin(ang) + e.y * cos(ang));
      float size = .055 + .085 * ps;
      float dist = length(e * vec2(1., 1.35 + ph)) + (fine - .5) * .035;
      float peb = smoothstep(size, size - .02, dist) * smoothstep(.9, 1.5, dd);
      float lightp = .70 + .75 * dot(e, vec2(-.6, .8)) / size;
      vec3 tint = mix(vec3(.42, .25, .17), vec3(.30, .24, .22), h2(pi + 3.));
      rock = mix(rock, tint * lightp * (.7 + fine * .6), peb * .9);
      rock *= 1. - .35 * smoothstep(.05, .0, abs(dist - size - .01)) * smoothstep(.9, 1.5, dd);
    }
    for (int i = 0; i < 3; i++) {
      float k = float(i);
      vec2 at = vec2(view.x * (.17 + k * .34) + sin(k * 5.) * .4, .95 + h1(k + 2.) * .9);
      vec2 a = shell(p - at, .30 + h1(k + 8.) * .22, k * 2.1);
      rock = mix(rock, vec3(.62, .44, .29) * a.x, a.y * .82 * smoothstep(.25, .7, dd));
    }

    // Fresh dune sand on top; thicker and paler where it has just moved.
    float cover = .34 + smoothstep(0., 1., s.a) * .32 + (n.g - .5) * .45;
    float top = smoothstep(cover, cover - .30, dd);
    float comb = texture(noise, vec2(q.x * .010, (p.y - s.r) * 1.25 + q.x * .05)).g;
    // Fine laminae laid down by the wind, soft where the sand is on the move.
    float lam = texture(noise, vec2(q.x * .020, (p.y - s.r) * 3.1 + q.x * .11 + fine * .10)).r;
    vec3 loose = vec3(.88, .430, .165) * (.86 + ((comb - .5) * .50 + (lam - .5) * .34) * (1. - s.b) + (fine - .5) * .20);
    loose = mix(loose, vec3(.94, .50, .21), s.b * .5);
    c = mix(rock, loose, top);

    // Every grain catches the light a little differently.
    // Turned off-axis, and never finer than the screen can show.
    vec2 gq = mat2(.788, -.616, .616, .788) * q * min(52., .42 / px);
    gq += (texture(noise, q * .9).rg - .5) * 5.;
    float g = h2(floor(gq)), g2 = h2(floor(gq * .5) + 9.);
    c *= .93 + g * .12 + (g2 - .5) * .07;
    c += vec3(1., .78, .5) * step(.992, g) * .22 * exp(-dd * .8);

    // Sun from the left: slopes facing it glow, lee sides fall into shade.
    float sun = clamp(.62 + slope * .95, .18, 1.25);
    // Letters shade the sand on their far side.
    if (dd < 1.5) sun *= 1. - shadeAt(p + vec2(0, dd), vec2(-1.9, 1.35)) * .75 * (1. - storm);
    c = mix(c, c * sun * 1.18, exp(-dd * 1.6));
    c += vec3(.95, .62, .30) * exp(-dd * 24.) * max(sun - .35, 0.) * .55 * (1. - storm * .6);
    c = mix(c, c * vec3(.80, .66, .55), storm * .5);
    c = mix(behind, c, inside);
  }
  o = vec4(c, 1);
}`;

export const BODY_FS = `#version 300 es
precision highp float;
in vec2 q; in vec2 cellPos; in vec2 world;
flat in vec4 info; flat in vec2 rot;
uniform sampler2D atlas, surf, noise;${SURFACE_AT}
uniform vec2 view, offset;
uniform float rest, time, storm, cells;
out vec4 o;
const float RANGE = 20. / 128.;
float sd(vec2 d) {
  vec2 k = q + d;
  if (abs(k.x) > .496 || abs(k.y) > .496) return -RANGE;
  return (texture(atlas, cellPos + vec2(d.x / cells, d.y)).r - .5) * 2. * RANGE;
}
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 turn(vec2 v) { return vec2(v.x * rot.x - v.y * rot.y, v.x * rot.y + v.y * rot.x); }
vec2 unturn(vec2 v) { return vec2(v.x * rot.x + v.y * rot.y, -v.x * rot.y + v.y * rot.x); }
void main() {
  float scale = info.x, dust = info.z;
  float px = fwidth(q.x) + fwidth(q.y);
  float k = max(scale, 2.6);
  vec2 su = q * k * .11 + info.w * 7.;
  float rough = texture(noise, su * 1.6).r;
  // Beds in the stone, worn back unevenly by the wind.
  float t = q.y * k + (rough - .5) * .35 + info.w * 9. + q.x * .18;
  float bed = texture(noise, vec2(.3, t * .21)).r;
  float bed2 = texture(noise, vec2(.8, t * .80)).g;
  float d = sd(vec2(0)) + (rough - .5) * .022 - smoothstep(.52, .68, bed2) * .012;
  vec2 back = unturn(vec2(-.024, .050));
  float deep = d;
  for (int i = 1; i <= 7; i++) deep = max(deep, sd(back * float(i) / 7.) - .005);
  float cover = smoothstep(-px, px * .5, deep);
  if (cover <= .003) discard;
  float front = smoothstep(-px, px * .5, d);

  const float E = .012;
  vec2 grad = vec2(sd(vec2(E, 0)) - sd(vec2(-E, 0)), sd(vec2(0, E)) - sd(vec2(0, -E))) / (2. * E);
  float bevel = 1. - smoothstep(.0, .048, d);
  vec2 face = -turn(grad);
  float pit = texture(noise, su * 4.1).r;
  vec2 relief = pit - vec2(texture(noise, su * 4.1 + vec2(.008, 0)).r, texture(noise, su * 4.1 + vec2(0, .008)).r);
  vec3 n = normalize(vec3(face * bevel + turn(relief) * 8. + turn(vec2(0, bed2 - .5)) * .7, .85));

  vec3 stone = mix(vec3(.62, .315, .155), vec3(.40, .150, .085), smoothstep(.40, .60, bed));
  stone = mix(stone, vec3(.76, .53, .32), smoothstep(.55, .68, bed2) * .55);
  stone *= (.60 + pit * .75) * (.90 + h2(floor(q * k * 46.)) * .18);
  float sun = max(0., dot(n, normalize(vec3(-.62, .62, .48))));
  float air = max(0., dot(n, normalize(vec3(.3, .7, .6))));
  float open = 1. - storm * .65;
  vec3 c = stone * (vec3(1.75, 1.32, .86) * sun * open + vec3(.24, .30, .33) * air + vec3(.20, .105, .05));
  c = mix(stone * vec3(.30, .19, .16) * (.8 + rough * .5), c, front);

  float level = rest + surfaceAt(world.x / view.x).r;
  float over = world.y - level;
  // Sand collects on ledges, and banks up at the foot.
  float ledge = smoothstep(.35, .85, face.y) * smoothstep(.014 + dust * .055 * (.5 + rough), .002, d) * front;
  float bank = smoothstep(.34 * (.4 + rough), .0, over) * .75;
  vec3 grain = vec3(.90, .46, .18) * (.82 + h2(floor(world * 52.)) * .30);
  c = mix(c, grain, clamp(ledge * smoothstep(.1, .5, dust) + bank * step(0., over), 0., 1.));

  // Underground only a pale trace is left, like a fossil in the bank.
  float dd = max(-over, 0.);
  float under = smoothstep(.02, -.02, over);
  vec3 trace = stone * (.50 + bevel * .55 + pit * .2);
  c = mix(c, trace, under);
  c = mix(c, vec3(.52, .27, .115), storm * .30 * (1. - under));
  float a = cover * mix(1., (.16 + .50 * exp(-dd * 1.1)) * mix(.55, 1., front), under);
  o = vec4(c * a, a);
}`;

/** Grains and dust puffs share one draw. The heat slot picks which. */
export const BIT = { grain: 0, dust: 1 } as const;

export const BIT_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset; uniform float pixel;
out vec2 q; flat out vec4 k;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  float size = max(b.x, pixel * .9);
  vec2 c = q * size;
  float turn = 0.;
  if (b.y < .5) {
    turn = atan(a.w, a.z);
    c.x *= 1. + min(length(a.zw) * .13, 3.);
  }
  vec2 r = vec2(c.x * cos(turn) - c.y * sin(turn), c.x * sin(turn) + c.y * cos(turn));
  k = vec4(b.y, min(1., b.z * 1.6), b.w, min(1., b.x / size + .15));
  gl_Position = vec4((a.xy + r + offset) / view * 2. - 1., 0, 1);
}`;

export const BIT_FS = `#version 300 es
precision mediump float;
in vec2 q; flat in vec4 k; out vec4 o;
void main() {
  float u = max(0., 1. - dot(q, q));
  if (k.x < .5) {
    float a = min(1., u * 2.2) * k.y * k.w * .9;
    o = vec4(mix(vec3(.52, .25, .09), vec3(1., .66, .32), k.z) * a, a);
  } else {
    float a = u * u * k.y * (.10 + k.z * .12);
    o = vec4(vec3(.80, .50, .25) * a, a);
  }
}`;

/** Sheets of blown sand passing in front of everything. */
export const VEIL_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D noise; uniform vec2 view; uniform float storm, drift, rest;
void main() {
  vec2 p = uv * view;
  vec2 w = texture(noise, vec2(p.x * .022 + drift * .035, p.y * .05)).rg - .5;
  float a = texture(noise, vec2(p.x * .040 + drift * .10, p.y * .125 + p.x * .010) + w * .16).r;
  float b = texture(noise, vec2(p.x * .075 + drift * .26, p.y * .36 - p.x * .012) + w * .10).g;
  float body = smoothstep(.34, .74, a) * .75 + smoothstep(.45, .72, b) * .5;
  float high = smoothstep(rest - 2.6, rest + .3, p.y);
  float alpha = clamp(body * storm * high * .78 + storm * high * .16, 0., .86);
  vec3 c = mix(vec3(.42, .20, .085), vec3(.86, .53, .26), a * .8 + b * .35);
  o = vec4(c * alpha, alpha);
}`;
