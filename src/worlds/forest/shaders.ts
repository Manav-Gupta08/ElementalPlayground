import { QUAD_CORNER } from '../../engine/gl';

const HEADER = `
uniform sampler2D surf, noise;
uniform vec2 view, offset;
uniform float rest, time, dusk, gale, canopy;
float h1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 sunAt() { return vec2(view.x * .66, rest + 3.0); }

/** Low sun through haze by day, a green-blue afterglow by evening. */
vec3 sky(vec2 p) {
  float up = max(p.y - rest, 0.);
  float d = length((p - sunAt()) * vec2(.8, 1.));
  vec3 day = mix(vec3(.74, .40, .13), vec3(.26, .33, .27), smoothstep(.3, 5.0, up));
  day += vec3(1.25, .62, .18) * exp(-d * .72) + vec3(5., 3.3, 1.5) * exp(-d * d * 6.);
  vec3 eve = mix(vec3(.20, .30, .30), vec3(.030, .070, .125), smoothstep(.0, 5.5, up));
  eve += vec3(.42, .26, .16) * exp(-d * .8) * .55;
  return mix(day, eve, dusk) * (1. - gale * .25);
}
/** Autumn colours, from gold to deep red. */
vec3 autumn(float t) {
  vec3 c = mix(vec3(.80, .50, .07), vec3(.82, .27, .035), smoothstep(.15, .5, t));
  c = mix(c, vec3(.52, .075, .030), smoothstep(.5, .8, t));
  return mix(c, vec3(.30, .34, .06), smoothstep(.16, .0, t));
}`;

/** The wood behind the letters. Drawn at half size: it's misty anyway, and costs a quarter as much. */
export const WOOD_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
${HEADER}

/** One row of trees: trunks, a few boughs, and the leaves they carry. */
vec4 trees(vec2 p, float w, float seed, float girth, float far) {
  float y = p.y - rest;
  float sway = sin(time * (.5 + seed * .01) + p.x * .3) * (.012 + gale * .09) * max(y, 0.) * .4;
  float x = p.x + sway;
  float id = floor(x / w);
  // Foliage hangs from above and thins out lower down.
  vec2 lp = p + vec2(sway * 2.4, 0.);
  float mass = texture(noise, lp * vec2(.075, .10) + seed * .31).r;
  float fine = texture(noise, lp * vec2(.62, .74) + seed).g;
  // Each small plate is a spray of leaves, with its own shade and a dark gap round it.
  vec4 v = texture(noise, lp * vec2(.62, .78) + (fine - .5) * .05 + seed * .13);
  float leaf = mass * .92 + v.b * .55 + fine * .20 + smoothstep(1.4, 6.4, y) * .44 - .42 - canopy * .30;
  float thick = smoothstep(.40, .78, leaf);
  leaf = smoothstep(.40, .425, leaf);
  float tone = texture(noise, lp * vec2(.045, .05) + seed * .7).r;
  vec3 fol = autumn(clamp((tone - .30) * 1.9 + (v.a - .5) * .42 + .02, .03, 1.));
  fol *= (.22 + smoothstep(.0, .16, v.b) * .27) * (.55 + v.a * .7) * (1.15 - thick * .75);
  // Backlit leaves glow.
  float near = exp(-length((p - sunAt()) * vec2(.55, .75)) * .62);
  fol *= mix(.95 + near * 5.5, .17, dusk);
  vec3 air = sky(vec2(p.x, max(p.y, rest + .8))) * mix(.92, .8, dusk);
  if (leaf > .996) return vec4(mix(fol, air, far), 1.);
  float cover = 0., lit = 0., grain = 0.;
  for (int k = -1; k <= 1; k++) {
    float i = id + float(k), r = h1(i + seed), r2 = h1(i * 1.9 + seed + 4.);
    float at = (i + .25 + r * .5) * w + (r2 - .5) * .10 * y + sin(y * .8 + r * 9.) * .05;
    float wide = girth * (.55 + r2 * .75) * (1. + .9 * exp(-max(y, 0.) * 2.4)) * (1. - y * .035);
    float d = (x - at) / wide;
    float t = smoothstep(1., .93, abs(d));
    // Two boughs, each rising out to one side.
    for (int b = 0; b < 2; b++) {
      float s = b == 0 ? 1. : -1., from = 1.7 + h1(i * 3.1 + float(b) * 7. + seed) * 3.4;
      float out_ = (x - at) * s, reach = 1.5 + r * 1.2;
      float rise = from + out_ * .55 + out_ * out_ * .13;
      float thick = wide * .30 * (1. - out_ / reach);
      t = max(t, smoothstep(thick, thick * .55, abs(y - rise)) * step(0., out_) * step(out_, reach));
    }
    if (t > cover) { cover = t; lit = d; grain = r; }
  }
  float toSun = sign(sunAt().x - p.x);
  float n = texture(noise, vec2(x * .55 / (girth * 3.), p.y * .07) + seed).r;
  vec3 bark = mix(vec3(.060, .040, .030), vec3(.125, .080, .050), n) * mix(1., .55, dusk);
  // Light wraps round the edge that faces the sun.
  bark += mix(vec3(1.05, .46, .13), vec3(.10, .17, .19), dusk) * smoothstep(.45, 1., lit * toSun) * .55 * exp(-abs(p.x - sunAt().x) * .16);
  bark += vec3(.05, .085, .02) * smoothstep(.45, .7, texture(noise, p * .21 + seed).g) * smoothstep(2.2, 0., y);

  // Bushes along the ground.
  float bush = .30 + texture(noise, vec2(p.x * .10 + seed, .3)).r * 1.15 + fine * .30 - y * 1.05;
  bush = smoothstep(.62, .68, bush) * step(y, 2.);
  vec3 shrub = mix(vec3(.075, .105, .030), vec3(.23, .13, .035), tone) * (.5 + fine) * mix(1.1, .35, dusk);

  vec3 c = mix(bark, shrub, bush);
  cover = max(cover, bush);
  c = mix(c, fol, leaf);
  cover = max(cover, leaf);
  return vec4(mix(c, air, far), cover);
}

/** Front to back, stopping as soon as something solid is in the way. */
vec3 above(vec2 raw) {
  float up = raw.y - rest;
  vec3 c = vec3(0);
  float left = 1.;
  // Keep the front row to the sides, so the word has room.
  float side = smoothstep(.26, .40, abs(raw.x / view.x - .5) + smoothstep(3.6, 6., up) * .3);
  if (side > 0.) {
    vec4 t = trees(raw - offset * .70 + vec2(2.1, 0), 6.3, 41., .40, .04);
    c = t.rgb * t.a * side;
    left = 1. - t.a * side;
  }
  // Mist lies between the rows.
  vec3 air = mix(vec3(.86, .47, .17), vec3(.13, .215, .24), dusk);
  if (left > .004) {
    float mist = texture(noise, vec2(raw.x * .052 - time * .006, raw.y * .16 + .4)).g;
    mist = smoothstep(.34, .74, mist) * exp(-max(up, 0.) * .9) * (.34 + dusk * .22);
    c += air * .9 * mist * left;
    left *= 1. - mist;
    vec4 t = trees(raw - offset * .42 + vec2(.8, 0), 2.7, 17., .19, .34);
    c += t.rgb * t.a * left;
    left *= 1. - t.a;
  }
  if (left > .004) {
    float mist = texture(noise, vec2(raw.x * .035 + time * .004, raw.y * .11 - time * .001)).r;
    mist = smoothstep(.28, .72, mist) * exp(-max(up, 0.) * .55) * (.42 + dusk * .20);
    c += air * mist * left;
    left *= 1. - mist;
    vec4 t = trees(raw - offset * .22, 1.55, 3., .10, .66);
    c += mix(sky(raw - offset * .12), t.rgb, t.a) * left;
  }
  return c;
}

void main() {
  vec2 raw = uv * view;
  // Nothing below the lowest point of the ground will ever show.
  o = raw.y < rest - 2.5 ? vec4(0, 0, 0, 1) : vec4(above(raw), 1);
}`;

/** The ground, cut away to show what's in it. */
export const SCENE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D wood;
${HEADER}
void main() {
  vec2 raw = uv * view, p = raw - offset;
  float tx = 1. / float(textureSize(surf, 0).x);
  vec4 s = texture(surf, vec2(p.x / view.x, .5));
  float l = texture(surf, vec2(p.x / view.x - tx, .5)).r;
  float r = texture(surf, vec2(p.x / view.x + tx, .5)).r;
  float slope = (r - l) / (2. * tx * view.x);
  float dd = (rest + s.r - p.y) / sqrt(1. + slope * slope);
  float px = fwidth(p.y);
  float inside = smoothstep(-px, px, dd);
  vec3 c = vec3(0);
  if (inside < 1.) c = texture(wood, uv).rgb;
  if (inside > 0.) {
    dd = max(dd, 0.);
    vec2 q = vec2(p.x - s.g * exp(-dd * .9), p.y - s.r * exp(-dd * .5));
    vec2 n = texture(noise, q * vec2(.052, .075)).rg;
    float fine = texture(noise, q * vec2(.42, .50)).r, grit = texture(noise, q * 1.3).g;
    float deep = dd + (n.r - .5) * .9;
    // Leaf mould, then dark humus, then clay.
    vec3 c2 = mix(vec3(.060, .034, .022), vec3(.150, .072, .036), smoothstep(.5, 1.9, deep));
    c2 = mix(c2, vec3(.215, .105, .050), smoothstep(1.7, 3.6, deep + (n.g - .5)));
    c2 *= .55 + fine * .75 + (grit - .5) * .55;

    // Stones, each squashed and turned its own way.
    vec2 pc = q * vec2(.72, .95), pi = floor(pc);
    float ph = h2(pi), ps = h2(pi + 31.);
    if (ph > .62) {
      vec2 e = (fract(pc) - .5 - (vec2(ps, h2(pi + 7.)) - .5) * .4) / vec2(.72, .95);
      float a = ps * 3.1;
      e = vec2(e.x * cos(a) - e.y * sin(a), (e.x * sin(a) + e.y * cos(a)) * (1.2 + ph * .5));
      float size = .09 + .20 * ps * ph, far = length(e) + (fine - .5) * .07;
      float st = smoothstep(size, size - .025, far) * smoothstep(.7, 1.2, dd);
      vec3 rock = mix(vec3(.19, .17, .16), vec3(.27, .21, .16), h2(pi + 3.)) * (.35 + .75 * grit) * (1. + dot(e, vec2(.5, .9)) / size);
      c2 = mix(c2, rock, st);
      c2 *= 1. - .5 * smoothstep(.06, 0., abs(far - size - .015)) * smoothstep(.7, 1.2, dd);
    }
    // Roots thread down from the trees, thinner the deeper they go.
    vec2 rq = vec2(q.x * .085 + (n.g - .5) * .06, q.y * .034 + n.r * .05);
    float run = abs(texture(noise, rq + .2).r - .5);
    float thick = max(.0004, .020 * exp(-dd * .42) * smoothstep(.12, .5, dd));
    float root = smoothstep(thick, thick * .55, run) * step(.13, dd);
    c2 = mix(c2, vec3(.27, .155, .082) * (.55 + fine * .8) * (1.25 - min(run / thick, 1.) * .8), root * .92);
    // Fungus threads the soil, and glows a little once the light has gone.
    if (dd < 5.) {
    float web = abs(texture(noise, q * vec2(.13, .15) + n * .16).g - .5);
    float web2 = abs(texture(noise, q * vec2(.29, .33) - n.yx * .2).r - .5);
    float pulse = .55 + .45 * sin(time * .7 - dd * 2.1 + n.r * 13.);
    float hypha = (exp(-web * 150.) + exp(-web2 * 120.) * .45) * smoothstep(.25, .9, dd) * exp(-dd * .36);
    c2 += (vec3(.10, .075, .055) * (1. - dusk) + vec3(.05, .80, .62) * dusk * dusk * pulse * .75) * hypha;
    }

    // Fallen leaves on top: overlapping plates, curling at the rims.
    float pile = max(.05, .10 + s.a * .30 + (fine - .5) * .10);
    float top = smoothstep(pile, pile - .06, dd);
    if (top > 0.) {
    vec4 v = texture(noise, vec2(q.x * .21, q.y * .30) + (n - .5) * .03);
    vec4 v2 = texture(noise, vec2(q.x * .30 + .37, q.y * .41));
    vec3 lit = autumn(.18 + fract(v.a * 7.3) * .62) * (.30 + smoothstep(.0, .16, v.b) * .55);
    lit = mix(lit, autumn(.25 + fract(v2.a * 5.1) * .6) * .5, step(.5, fract(v.a * 3.7)) * smoothstep(.02, .10, v2.b));
    lit *= (.65 + fine * .6) * (1. - min(dd / pile, 1.) * .55);
    c2 = mix(c2, lit * .85, top);
    }

    // Sun from the right, evening from everywhere.
    float sun = clamp(.72 - slope * .8, .25, 1.35);
    c2 += mix(vec3(1.1, .56, .17), vec3(.12, .20, .22), dusk) * exp(-dd * 17.) * sun * .34;
    c2 *= mix(1.35, .72, dusk);
    c = mix(c, c2, inside);
  }
  o = vec4(c, 1);
}`;

/** Grass, moss and mushrooms, drawn over the foot of the letters so they sit in it. */
export const FRINGE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
${HEADER}
uniform float grown;
void main() {
  vec2 raw = uv * view, p = raw - offset;
  float cx = p.x / view.x;
  vec4 s = texture(surf, vec2(cx, .5));
  float y = p.y - rest - s.r;
  if (y > .95 || y < -.16) discard;
  vec3 c = vec3(0); float a = 0.;
  float wind = sin(time * 1.6 + p.x * 1.1) * .05 + gale * (.55 + .18 * sin(time * 9. + p.x * 2.));
  float patch_ = texture(noise, vec2(p.x * .055, .13)).r;
  float light = mix(1., .30, dusk);
  // Blades: two rows of thin, bent triangles.
  for (int k = 0; k < 2; k++) {
    float w = k == 0 ? .070 : .052, z = float(k);
    float bend = wind * max(y, 0.) * (1.6 + max(y, 0.) * 2.);
    float x = p.x - s.g * .9 - bend;
    float id = floor(x / w), r = h1(id + z * 57.), r2 = h1(id * 2.3 + z * 13.);
    float tall = (.10 + r * .36) * smoothstep(.40, .62, patch_ + (r2 - .5) * .10) * (1. - s.b * .75);
    float lean = (r2 - .5) * .22 * max(y, 0.);
    float f = abs((x / w - id - .5) * w + lean);
    float half_ = w * .40 * (1. - y / max(tall, .001));
    float px = fwidth(p.x);
    float m = smoothstep(half_ + px, half_ - px, f) * step(y, tall);
    vec3 g = mix(vec3(.045, .075, .018), vec3(.34, .38, .075), clamp(y / .42, 0., 1.)) * (.6 + r * .7);
    g += vec3(.8, .52, .12) * smoothstep(.1, .45, y) * .28 * (1. - dusk);
    c = mix(c, g * light, m); a = max(a, m);
  }
  // Mushrooms push up in clumps while it's quiet.
  float mw = .62, mi = floor((p.x - s.g * .9) / mw);
  for (int k = -1; k <= 1; k++) {
    float i = mi + float(k), r = h1(i * 4.7 + 2.), r2 = h1(i * 9.1 + 5.);
    float size = clamp(grown * 1.5 - r2 * .5, 0., 1.) * (.12 + r * .13) * step(.56, h1(i * 1.3 + 8.));
    if (size < .02) continue;
    vec2 e = vec2(p.x - s.g * .9 - (i + .25 + r * .5) * mw, y);
    float at = rest + texture(surf, vec2((p.x - e.x) / view.x, .5)).r;
    e.y = p.y - at;
    float stem = smoothstep(.012, -.004, abs(e.x) - size * .20 - max(.05 - e.y, 0.) * .3) * step(-.1, e.y) * step(e.y, size * 1.15);
    vec2 h = (e - vec2(0, size * 1.02)) / size;
    float dome = length(h * vec2(1., h.y > 0. ? 1.25 : 4.)) - 1.;
    float cap = smoothstep(.06, -.06, dome);
    vec3 sc = vec3(.62, .52, .40) * (.55 + .45 * smoothstep(-size * .2, size * .2, e.x)) * light;
    vec3 cc = mix(vec3(.58, .075, .035), vec3(.72, .34, .10), step(.5, r2)) * (.55 + .55 * h.y + .30 * h.x) * light;
    float dots = smoothstep(.20, .13, length(fract(h * vec2(1.7, 2.1) + r * 3.) - .5)) * step(h.y, .8);
    cc = mix(cc, vec3(.85, .78, .66) * light, dots * step(0., h.y));
    // Gills glow after dark.
    vec3 glow = vec3(.10, .95, .70) * dusk * dusk * smoothstep(.05, -.22, h.y) * 1.1;
    c = mix(c, sc + glow * .25, stem); a = max(a, stem);
    c = mix(c, cc + glow, cap); a = max(a, cap);
    c += vec3(.02, .20, .15) * dusk * dusk * exp(-length(h) * 1.5) * .6;
  }
  a *= smoothstep(-.16, -.02, y);
  o = vec4(c * max(a, .0), a);
}`;

export const BODY_FS = `#version 300 es
precision highp float;
in vec2 q; in vec2 cellPos; in vec2 world;
flat in vec4 info; flat in vec2 rot;
uniform sampler2D atlas; uniform float cells;
out vec4 o;
${HEADER}
const float RANGE = 20. / 128.;
float sd(vec2 d) {
  vec2 k = q + d;
  if (abs(k.x) > .496 || abs(k.y) > .496) return -RANGE;
  return (texture(atlas, cellPos + vec2(d.x / cells, d.y)).r - .5) * 2. * RANGE;
}
vec2 turn(vec2 v) { return vec2(v.x * rot.x - v.y * rot.y, v.x * rot.y + v.y * rot.x); }
vec2 unturn(vec2 v) { return vec2(v.x * rot.x + v.y * rot.y, -v.x * rot.y + v.y * rot.x); }
void main() {
  float scale = info.x, moss = info.z;
  float px = fwidth(q.x) + fwidth(q.y);
  float k = max(scale, 2.0);
  vec2 su = q * k * .11 + info.w * 7.;
  float rough = texture(noise, su * 1.7).r;
  float d = sd(vec2(0)) + (rough - .5) * .014;
  vec2 back = unturn(vec2(.026, .052));
  float deep = d;
  for (int i = 1; i <= 7; i++) deep = max(deep, sd(back * float(i) / 7.) - .004);
  float cover = smoothstep(-px, px * .5, deep);
  if (cover <= .003) discard;
  float front = smoothstep(-px, px * .5, d);

  const float E = .012;
  vec2 grad = vec2(sd(vec2(E, 0)) - sd(vec2(-E, 0)), sd(vec2(0, E)) - sd(vec2(0, -E))) / (2. * E);
  float bevel = 1. - smoothstep(0., .050, d);
  vec2 face = -turn(grad);

  // A slab sawn from a trunk: rings around an off-centre heart, stretched into long grain.
  vec2 heart = q - vec2(info.w - .5, -.75 - info.w * .4);
  float ring = length(heart * vec2(1., .42)) * k * 2.1 + (rough - .5) * .55 + texture(noise, su * .5).g * 1.1;
  float saw = fract(ring * 2.2);
  float band = smoothstep(0., .72, saw) * smoothstep(1., .90, saw);
  float fibre = texture(noise, vec2(ring * .30, dot(normalize(heart), vec2(1., 0)) * .22)).g;
  vec3 wood = mix(vec3(.56, .295, .125), vec3(.27, .115, .045), band * .75);
  wood *= .62 + fibre * .78;
  // Weather splits run with the grain.
  float split = smoothstep(.030, .0, abs(texture(noise, su * vec2(.85, .22) + .3).r - .5)) * smoothstep(.5, .68, texture(noise, su * .9).g);
  wood *= 1. - split * .75;
  // Bark clings to the rim.
  float rim = smoothstep(.034, .018, d + (rough - .5) * .030);
  float plate = texture(noise, su * vec2(2.4, 1.3)).b;
  vec3 bark = vec3(.135, .080, .048) * (.35 + smoothstep(0., .22, plate) * 1.1) * (.7 + rough * .6);
  vec3 c = mix(wood, bark, rim);

  vec2 relief = rough - vec2(texture(noise, su * 1.7 + vec2(.01, 0)).r, texture(noise, su * 1.7 + vec2(0, .01)).r);
  vec3 n = normalize(vec3(face * bevel * 1.1 + turn(relief) * 6. + turn(vec2(band - .5, 0.)) * .16, .85));
  vec2 to = sunAt() + vec2(0, 1.5) - world;
  float sun = max(0., dot(n, normalize(vec3(to * .35, 1.1))));
  float air = max(0., dot(n, normalize(vec3(-.2, .85, .5))));
  vec3 lit = mix(vec3(2.1, 1.35, .72) * sun + vec3(.34, .30, .20) * air + .08,
    vec3(.34, .40, .42) * sun + vec3(.22, .33, .40) * air + vec3(.05, .07, .08), dusk);
  // Light from behind catches the far edge.
  float edge = pow(1. - smoothstep(0., .022, d), 2.) * max(0., dot(face, normalize(to)));
  c = c * lit + mix(vec3(1.4, .72, .22), vec3(.12, .20, .22), dusk) * edge * .55;
  c = mix(vec3(.105, .058, .034) * (.35 + rough * .8) * mix(1.4, .6, dusk), c, front);

  // Moss creeps over whatever faces up.
  float tuft = texture(noise, su * 4.6).g;
  float ledge = smoothstep(.10, .75, face.y) * smoothstep(moss * .095 * (.35 + rough), .0, d - .004);
  float spot = smoothstep(.70 - moss * .16, .80, rough * .62 + tuft * .45) * .8;
  float green = clamp(ledge + spot * moss, 0., 1.) * smoothstep(.05, .35, moss) * front;
  c = mix(c, mix(vec3(.050, .095, .016), vec3(.27, .36, .055), tuft * tuft * 1.8) * (lit * .55 + .12), green);

  float over = world.y - rest - texture(surf, vec2(world.x / view.x, .5)).r;
  c *= .55 + .45 * smoothstep(-.05, .55, over);
  float under = smoothstep(.02, -.02, over), dd = max(-over, 0.);
  c = mix(c, wood * mix(.42, .22, dusk) + bevel * .04, under);
  float a = cover * mix(1., (.10 + .42 * exp(-dd * 1.6)) * mix(.4, 1., front), under);
  o = vec4(c * a, a);
}`;

export const LEAF_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset; uniform float pixel;
out vec2 q; flat out vec4 k; flat out float wide;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  float size = max(b.x, pixel * 1.1);
  // Seen edge-on, a leaf is a sliver.
  wide = max(a.w, .16);
  vec2 c = q * size * vec2(1., wide);
  vec2 r = vec2(c.x * cos(a.z) - c.y * sin(a.z), c.x * sin(a.z) + c.y * cos(a.z));
  k = b;
  gl_Position = vec4((a.xy + r + offset) / view * 2. - 1., 0, 1);
}`;

export const LEAF_FS = `#version 300 es
precision mediump float;
in vec2 q; flat in vec4 k; flat in float wide; out vec4 o;
uniform float dusk;
vec3 autumn(float t) {
  vec3 c = mix(vec3(.86, .56, .08), vec3(.86, .28, .035), smoothstep(.15, .5, t));
  c = mix(c, vec3(.56, .075, .030), smoothstep(.5, .8, t));
  return mix(c, vec3(.36, .40, .07), smoothstep(.16, .0, t));
}
void main() {
  float d, vein;
  float x = q.x * 1.05;
  if (k.w < .62) {
    // A plain pointed leaf with a stalk.
    float half_ = .58 * (1. - x * x) * (1. - x * .28);
    d = half_ - abs(q.y);
    if (x < -.80) d = max(d, .055 - abs(q.y));
    vein = min(abs(q.y), abs(fract((x + abs(q.y) * .8) * 3.6) - .5) * .28 + .02);
  } else {
    // Five lobes, like a maple.
    float t = atan(q.y, q.x + .25), r = length(q + vec2(.25, 0));
    float lobe = .52 + .30 * abs(cos(t * 2.5)) * (1. - abs(t) * .16) + .07 * abs(sin(t * 9.));
    d = lobe * smoothstep(3.2, 2.4, abs(t)) - r;
    if (q.x < -.25) d = max(d, .05 - abs(q.y));
    vein = abs(sin(t * 2.5)) * r * .5;
  }
  float px = fwidth(d) + .02;
  float a = smoothstep(-px, px, d);
  if (a < .02) discard;
  vec3 c = autumn(k.y) * (.62 + .5 * smoothstep(0., .10, vein)) * (.75 + .35 * q.y * wide);
  c *= mix(1.15, .34, dusk) * k.z;
  o = vec4(c * a, a);
}`;

export const BIRD_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset;
out vec2 q; flat out vec4 k; flat out float seed;
${QUAD_CORNER}
void main() {
  // a: place, wing beat, how far the wings are open. b: size, facing, pitch, seed.
  q = quadCorner() * 1.9;
  vec2 c = q * b.x;
  c = vec2(c.x * cos(b.z) - c.y * sin(b.z), c.x * sin(b.z) + c.y * cos(b.z));
  c.x *= b.y;
  k = vec4(a.zw, b.yz); seed = b.w;
  gl_Position = vec4((a.xy + c + offset) / view * 2. - 1., 0, 1);
}`;

export const BIRD_FS = `#version 300 es
precision highp float;
in vec2 q; flat in vec4 k; flat in float seed; out vec4 o;
uniform float dusk;
float ell(vec2 p, vec2 r) { return (length(p / r) - 1.) * min(r.x, r.y); }
float bone(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 e = b - a; float t = clamp(dot(p - a, e) / dot(e, e), 0., 1.);
  return length(p - a - e * t) - mix(ra, rb, t);
}
float join(float a, float b, float r) { float h = clamp(.5 + .5 * (b - a) / r, 0., 1.); return mix(b, a, h) - r * h * (1. - h); }
void main() {
  float open = k.y, flap = sin(k.x);
  float perch = 1. - open;
  // Upright and round when sitting, stretched out in flight.
  vec2 head = mix(vec2(.52, .16), vec2(.30, .40), perch);
  float body = ell(q - vec2(-.02, -.02), mix(vec2(.52, .25), vec2(.40, .37), perch));
  body = join(body, length(q - head) - .225, .16);
  float tail = bone(q, vec2(-.32, .0), mix(vec2(-1.02, .04), vec2(-.86, -.30), perch), .12, .085);
  float d = join(body, tail, .10);
  float beak = bone(q, head + vec2(.18, -.01), head + vec2(.40, -.05), .060, .006);
  float leg = perch > .6 ? min(bone(q, vec2(.02, -.3), vec2(.05, -.56), .018, .018), bone(q, vec2(-.10, -.3), vec2(-.08, -.56), .018, .018)) : 9.;
  // The wing swings from the shoulder and trails its tip.
  vec2 tip = mix(vec2(-.62, -.10), vec2(-.30 - .25 * abs(flap), 1.25 * flap), open);
  float wing = bone(q, vec2(.10, .08), mix(tip, vec2(.10, .08), .45), .15, .19);
  wing = join(wing, bone(q, mix(tip, vec2(.10, .08), .45), tip, .19, .02), .06);
  float px = fwidth(q.x) + .012;
  float all = min(min(d, beak), min(wing, leg));
  float a = smoothstep(px, -px, all);
  if (a < .02) discard;

  vec3 back = mix(vec3(.18, .125, .080), vec3(.13, .15, .17), step(.6, seed));
  vec3 chest = mix(vec3(.86, .25, .05), vec3(.78, .60, .25), step(.6, seed));
  float breast = smoothstep(.02, .22, q.x * .9 - q.y * .55 + .02) * smoothstep(-.42, -.18, q.y + .1);
  vec3 c = mix(back, chest, breast);
  c = mix(c, vec3(.66, .58, .48), smoothstep(-.12, -.32, q.y) * .75);
  c = mix(c, vec3(.88, .52, .13), smoothstep(px, -px, beak) * smoothstep(-px, px, d));
  c = mix(c, vec3(.20, .12, .07), smoothstep(px, -px, leg) * smoothstep(-px, px, d));
  float feather = .75 + .30 * sin((q.x * .8 + q.y) * 26.);
  c = mix(c, back * 1.25 * feather, smoothstep(px, -px, wing));
  c *= .72 + .5 * smoothstep(-.4, .5, q.y);
  float eye = length(q - head - vec2(.075, .05));
  c = mix(c, vec3(.01), smoothstep(.055, .035, eye));
  c += smoothstep(.022, .0, length(q - head - vec2(.092, .072))) * .8;
  c *= mix(1.5, .45, dusk);
  o = vec4(c * a, a);
}`;

/** Fireflies and drifting seeds. */
export const FLY_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset; uniform float pixel;
out vec2 q; flat out vec2 k;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  k = b.yz;
  float size = b.x * (b.z > .5 ? 7. : 1.);
  gl_Position = vec4((a.xy + q * max(size, pixel * 1.2) + offset * .9) / view * 2. - 1., 0, 1);
}`;

export const FLY_FS = `#version 300 es
precision mediump float;
in vec2 q; flat in vec2 k; out vec4 o;
void main() {
  float u = max(0., 1. - dot(q, q));
  if (k.y > .5) {
    float core = smoothstep(.028, .006, dot(q, q));
    o = vec4((vec3(.55, .85, .12) * u * u * u * .30 + vec3(2.6, 3.0, .9) * core) * k.x, 0.);
  } else o = vec4(vec3(1.2, .80, .38) * u * u * k.x, 0.);
}`;
