import { QUAD_CORNER } from '../../engine/gl';
import { SHADE_AT } from '../../engine/floaters';
import { AUTUMN } from '../../engine/leaves';
import { SURFACE_AT } from '../../engine/surface';

const HEADER = `
uniform sampler2D surf, noise;${SURFACE_AT}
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
  // On a narrow screen the glow would fill the view.
  day += vec3(1.25, .62, .18) * mix(.45, .80, smoothstep(5., 14., view.x)) * exp(-d * .72) + vec3(5., 3.3, 1.5) * exp(-d * d * 6.);
  vec3 eve = mix(vec3(.20, .30, .30), vec3(.030, .070, .125), smoothstep(.0, 5.5, up));
  eve += vec3(.42, .26, .16) * exp(-d * .8) * .55;
  return mix(day, eve, dusk) * (1. - gale * .25);
}
${AUTUMN}`;

/** The wood behind the letters. Drawn at half size: it's misty anyway, and costs a quarter as much. */
export const WOOD_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
${HEADER}

uniform sampler2D leaves;
uniform float low;
float px;

/** Leaves hanging in the air. rgb: colour before light, a: cover. Denser means more of them. */
vec4 spray(vec2 q, float tile, float dense, float tone) {
  // The level is worked out here because this runs inside branches.
  vec4 f = textureLod(leaves, q / tile, log2(max(1024. * px / tile, 1.)) + .7);
  f.rgb /= max(f.a, .01);
  // Far enough back to be a little out of focus.
  float on = smoothstep(.05, .95, f.a) * smoothstep(-.045, .075, dense - f.b);
  return vec4(autumn(clamp(tone + (f.g - .5) * .42, .0, .95)) * f.r * 1.9, on);
}

/** One row of trees: trunks, boughs, and the leaves they carry. */
vec4 trees(vec2 p, float w, float seed, float girth, float far, float tile) {
  float y = p.y - rest;
  float sway = sin(time * (.5 + seed * .01) + p.x * .3) * (.012 + gale * .09) * max(y, 0.) * .4;
  float x = p.x + sway;
  float id = floor(x / w);
  // Foliage hangs from above in heavy clumps and thins out lower down.
  vec2 lp = p + vec2(sway * 2.4, sin(time * 1.1 + p.x * 1.7) * (.010 + gale * .05));
  vec2 cq = lp * vec2(.150, .190) + seed * .17;
  float mass = texture(noise, lp * vec2(.060, .085) + seed * .31).r;
  float clump = texture(noise, cq).g;
  float dense = (mass - .5) * 1.9 + (clump - .5) * 1.5 + smoothstep(1.0, 6.4, y) * .80 - .30 - canopy * .55;
  float tone = texture(noise, lp * vec2(.040, .045) + seed * .7).r;
  tone = clamp((tone - .30) * 1.5, .02, .85);
  vec2 to = sunAt() - p;
  float near = exp(-length(to * vec2(.55, .75)) * .55);
  // Clumps are round: bright on the side facing the light, dark underneath and within.
  float round_ = (clump - texture(noise, cq + normalize(to + vec2(0, 2.5)) * .028).g) * 5.;
  float body = clamp(.62 + round_, .16, 1.5) * mix(1.15, .55, smoothstep(.1, .9, dense));
  vec4 f = dense > 0. ? spray(lp + seed, tile, dense, tone) : vec4(0);
  vec4 g = f.a < .99 && dense > -.10 ? spray(lp * 1.31 + seed * 2.3 + 1.7, tile, dense + .10, tone + .06) : vec4(0);
  vec3 fol = mix(g.rgb * .50, f.rgb, f.a) * body;
  float leaf = f.a + g.a * (1. - f.a);
  // Leaves let light through, so they burn gold towards the sun.
  fol = fol * mix(1.05 + near * 2.6, .20, dusk) + fol * fol * near * 9. * (1. - dusk);
  vec3 air = sky(vec2(p.x, max(p.y, rest + .8))) * mix(.92, .8, dusk);
  if (leaf > .99) return vec4(mix(fol, air, far), 1.);

  float cover = 0., ang = 0., grain = 0., high = 0.;
  for (int k = -1; k <= 1; k++) {
    float i = id + float(k), r = h1(i + seed), r2 = h1(i * 1.9 + seed + 4.);
    // Nothing of this tree reaches here.
    float span = 2.9 * (.55 + girth * 1.3) + girth;
    if (abs(x - (i + .25 + r * .5) * w - (r2 - .5) * .12 * y) > (y > 1.3 ? span : girth * 4.5)) continue;
    float bow = (texture(noise, vec2(y * .035, r)).r - .5) * girth * 3.2;
    float at = (i + .25 + r * .5) * w + (r2 - .5) * .12 * y + bow;
    // Roots swell the foot of the trunk.
    float foot = exp(-max(y, 0.) * 2.0);
    float wide = girth * (.55 + r2 * .75) * (1. + foot * (1.1 + .5 * sin(r * 30. + sign(x - at) * 2.))) * (1. - y * .040);
    float d = (x - at) / wide, soft = px * 1.6 / wide;
    float t = smoothstep(1. + soft, 1. - soft, abs(d));
    float tilt = d;
    // Boughs rise out to either side, thinning and dividing as they go.
    if (y > 1.3 && t < .99) for (int b = 0; b < 4; b++) {
      float fb = float(b), s = mod(fb, 2.) < .5 ? 1. : -1.;
      float from = 1.5 + h1(i * 3.1 + fb * 7. + seed) * 4.2;
      float out_ = (x - at) * s, reach = (1.2 + h1(i * 5.3 + fb) * 1.7) * (.55 + girth * 1.3);
      if (out_ < 0. || out_ > reach) continue;
      float u = out_ / reach;
      float rise = from + out_ * (.35 + r * .5) + out_ * u * .55 + (texture(noise, vec2(x * .12, fb * .21 + r)).g - .5) * 1.0 * u;
      float thick = wide * .34 * pow(1. - u, .75) * (1. + exp(-out_ / wide) * .9);
      float e = (y - rise) / max(thick, .004), se = px * 1.6 / max(thick, .004);
      float m = smoothstep(1. + se, 1. - se, abs(e));
      if (m > t) { t = m; tilt = -e * .8; }
    }
    if (t > cover) { cover = t; ang = clamp(tilt, -1., 1.); grain = r; high = wide; }
  }
  vec3 bark = vec3(0);
  if (cover > 0.) {
    // Bark wraps round, so it bunches up towards the edges.
    float turn_ = asin(ang) * high;
    vec2 bq = vec2(turn_ * .62 / (girth * 2.2) + grain * 3., p.y * .085 / (girth * 2.2));
    float rib = texture(noise, bq).r, fine = texture(noise, bq * vec2(2.6, 2.1) + .4).g;
    float furrow = smoothstep(.0, .11, abs(rib - .5) + (fine - .5) * .10);
    bark = mix(vec3(.022, .015, .012), vec3(.145, .098, .066), furrow) * (.45 + fine * 1.1);
    float side = ang * sign(to.x), face = sqrt(1. - ang * ang);
    bark *= (.35 + .75 * face + .55 * max(side, 0.)) * mix(1., .55, dusk);
    // The sun is behind, so it catches the rim that faces it.
    bark += mix(vec3(1.05, .50, .16), vec3(.10, .17, .19), dusk) * smoothstep(.45, 1., side) * (.25 + furrow * .5) * exp(-abs(to.x) * .16);
    float mossy = smoothstep(.42, .62, texture(noise, p * vec2(.21, .13) + seed).g + (fine - .5) * .3) * smoothstep(2.6, 0., y);
    bark = mix(bark, vec3(.085, .125, .028) * (.4 + fine) * mix(1., .35, dusk), mossy * .75);
  }

  // Undergrowth along the ground.
  float bush = .22 + texture(noise, vec2(p.x * .10 + seed, .3)).r * 1.25 - y * .95;
  if (bush > .3 && y < 2.) {
    vec4 b = spray(p * 1.25 + seed * 3.1, tile, (bush - .42) * 1.5, tone * .5);
    vec3 shrub = mix(b.rgb, b.rgb * vec3(.55, 1.05, .45), .6) * mix(.75, .18, dusk) * clamp(.35 + y * .8, .3, 1.1);
    bark = mix(bark, shrub, b.a);
    cover = max(cover, b.a);
  }
  vec3 c = mix(bark, fol, leaf / max(leaf + cover * (1. - leaf), .001));
  cover = leaf + cover * (1. - leaf);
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
    vec4 t = trees(raw - offset * .70 + vec2(2.1, 0), 6.3, 41., .40, .04, 3.4);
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
    vec4 t = trees(raw - offset * .42 + vec2(.8, 0), 2.7, 17., .19, .34, 2.1);
    c += t.rgb * t.a * left;
    left *= 1. - t.a;
  }
  if (left > .004) {
    float mist = texture(noise, vec2(raw.x * .035 + time * .004, raw.y * .11 - time * .001)).r;
    mist = smoothstep(.28, .72, mist) * exp(-max(up, 0.) * .55) * (.42 + dusk * .20);
    c += air * mist * left;
    left *= 1. - mist;
    vec4 t = trees(raw - offset * .22, 1.55, 3., .10, .66, 1.25);
    c += mix(sky(raw - offset * .12), t.rgb, t.a) * left;
  }
  return c;
}

void main() {
  vec2 raw = uv * view;
  px = fwidth(raw.y);
  // Nothing below the lowest point of the ground will ever show.
  o = raw.y < low ? vec4(0, 0, 0, 1) : vec4(above(raw), 1);
}`;

/** The ground, cut away to show what's in it. */
export const SCENE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D wood, leaves;
${HEADER}
${SHADE_AT}
void main() {
  vec2 raw = uv * view, p = raw - offset;
  float tx = 1. / float(textureSize(surf, 0).x);
  vec4 s = surfaceAt(p.x / view.x);
  float px = fwidth(p.y);
  if (p.y > rest + s.r + .1) {
    o = vec4(texture(wood, uv).rgb, 1);
    return;
  }
  float l = surfaceAt(p.x / view.x - tx).r;
  float r = surfaceAt(p.x / view.x + tx).r;
  float slope = (r - l) / (2. * tx * view.x);
  float dd = rest + s.r - p.y;
  // A steep face is nearer than what's straight up, but only close to it.
  dd /= sqrt(1. + slope * slope * exp(-max(dd, 0.) * .9));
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
    // Crumbs of earth, lit from above.
    vec2 cq = q * vec2(1.05, 1.25) + n * .4;
    float crumb = texture(noise, cq).r - texture(noise, cq + vec2(-.006, .016)).r;
    c2 *= clamp(.50 + fine * .85 + crumb * 2.1 + (grit - .5) * .35, .12, 2.2);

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
    float rn = texture(noise, rq + .2).r - .5, run = 1.;
    if (abs(rn) < .07) {
      // Divided by how fast it changes, so a root keeps its width where the noise is flat.
      vec2 grow = vec2(texture(noise, rq + vec2(.204, .2)).r, texture(noise, rq + vec2(.2, .204)).r) - .5 - rn;
      run = abs(rn) / max(length(grow / .004 * vec2(.085, .034)), .02);
    }
    float thick = .058 * exp(-dd * .40) * smoothstep(.05, .4, dd) + .004;
    float root = smoothstep(thick, thick * .6, run) * smoothstep(.10, .3, dd);
    c2 = mix(c2, vec3(.27, .155, .082) * (.55 + fine * .8) * (1.25 - min(run / thick, 1.) * .8), root * .92);
    // Fungus threads the soil, and glows a little once the light has gone.
    if (dd < 5.) {
    float web = abs(texture(noise, q * vec2(.13, .15) + n * .16).g - .5);
    float web2 = abs(texture(noise, q * vec2(.29, .33) - n.yx * .2).r - .5);
    float pulse = .55 + .45 * sin(time * .7 - dd * 2.1 + n.r * 13.);
    float hypha = (exp(-web * 150.) + exp(-web2 * 120.) * .45) * smoothstep(.25, .9, dd) * exp(-dd * .36);
    c2 += (vec3(.10, .075, .055) * (1. - dusk) + vec3(.05, .80, .62) * dusk * dusk * pulse * .75) * hypha;
    }

    // Fallen leaves on top, thinning into the mould below.
    float pile = max(.07, .13 + s.a * .32 + (fine - .5) * .12);
    if (dd < pile * 1.6) {
      vec2 lq = vec2(q.x, q.y * 1.7);
      float lod = log2(max(1024. * px / 1.7, 1.));
      vec4 f = textureLod(leaves, lq / 1.7, lod), g = textureLod(leaves, lq / 1.45 + .43, lod);
      f.rgb /= max(f.a, .01); g.rgb /= max(g.a, .01);
      float full = (1. - dd / (pile * 1.25)) * .75;
      float on = f.a * smoothstep(-.02, .03, full - f.b), on2 = g.a * smoothstep(-.02, .03, full + .10 - g.b);
      vec3 lay = autumn(.16 + g.g * .72) * g.r * .75;
      c2 = mix(c2, lay, on2);
      c2 = mix(c2, autumn(.12 + f.g * .74) * f.r * 1.7 * (1. - .5 * min(dd / pile, 1.)), on);
    }

    // Sun from the right, evening from everywhere.
    float sun = clamp(.72 - slope * .8, .25, 1.35);
    if (dd < 1.4) {
      float dark = shadeAt(p + vec2(0, dd), vec2(1.5, 1.5)) * exp(-dd * 1.5);
      sun *= 1. - dark * .8;
      c2 *= 1. - dark * .55;
    }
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
  vec4 s = surfaceAt(cx);
  float y = p.y - rest - s.r;
  if (y > .95 || y < -.16) discard;
  vec3 c = vec3(0); float a = 0.;
  float wind = sin(time * 1.6 + p.x * 1.1) * .05 + gale * (.55 + .18 * sin(time * 9. + p.x * 2.));
  float patch_ = texture(noise, vec2(p.x * .055, .13)).r;
  float light = mix(1., .30, dusk);
  // Smaller letters get shorter grass.
  float small = clamp(view.x / 13., .45, 1.);
  // Blades: two rows of thin, bent triangles.
  for (int k = 0; k < 2; k++) {
    float w = k == 0 ? .070 : .052, z = float(k);
    float bend = wind * max(y, 0.) * (1.6 + max(y, 0.) * 2.);
    float x = p.x - s.g * .9 - bend;
    float id = floor(x / w), r = h1(id + z * 57.), r2 = h1(id * 2.3 + z * 13.);
    float tall = (.10 + r * .36) * small * smoothstep(.40, .62, patch_ + (r2 - .5) * .10) * (1. - s.b * .75);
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
    float size = clamp(grown * 1.5 - r2 * .5, 0., 1.) * (.12 + r * .13) * small * step(.56, h1(i * 1.3 + 8.));
    if (size < .02) continue;
    vec2 e = vec2(p.x - s.g * .9 - (i + .25 + r * .5) * mw, y);
    float at = rest + surfaceAt((p.x - e.x) / view.x).r;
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
  float scale = info.x, moss = max(info.z, 0.), char_ = max(-info.z, 0.);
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

  // A plank: long grain that flows round a knot.
  vec2 knot = vec2(info.w - .5, fract(info.w * 7.3) - .5) * .62;
  vec2 kv = (q - knot) * vec2(1., 1.9);
  float kd = length(kv);
  vec2 g = q * k + info.w * 13.;
  float wave = texture(noise, su * vec2(.42, .30)).g - .5;
  float gy = g.y + wave * .55 + sign(kv.y) * exp(-kd * kd * 60.) * .16;
  float band = smoothstep(.36, .66, texture(noise, vec2(g.x * .012, gy * .30)).r);
  float fibre = texture(noise, vec2(g.x * .045, gy * 1.15)).g;
  float pore = texture(noise, vec2(g.x * .11, gy * 3.1)).r;
  vec3 wood = mix(vec3(.60, .335, .150), vec3(.33, .150, .062), band);
  wood *= (.70 + fibre * .62) * (.84 + pore * .34);
  float ring = sin(kd * 95. + wave * 5.) * .5 + .5;
  wood = mix(wood, vec3(.17, .070, .030) * (.65 + ring * .7), smoothstep(.085, .045, kd + (rough - .5) * .03));
  // Weather splits run with the grain.
  float split = smoothstep(.022, .0, abs(texture(noise, vec2(g.x * .030, gy * .42) + .3).r - .5)) * smoothstep(.5, .68, texture(noise, su * .9).g);
  wood *= 1. - split * .75;
  // Bark clings to the rim.
  float rim = smoothstep(.034, .018, d + (rough - .5) * .030);
  float plate = texture(noise, su * vec2(2.4, 1.3)).b;
  vec3 bark = vec3(.135, .080, .048) * (.35 + smoothstep(0., .22, plate) * 1.1) * (.7 + rough * .6);
  vec3 c = mix(wood, bark, rim);

  vec2 relief = rough - vec2(texture(noise, su * 1.7 + vec2(.01, 0)).r, texture(noise, su * 1.7 + vec2(0, .01)).r);
  vec3 n = normalize(vec3(face * bevel * 1.1 + turn(relief) * 2.2 + turn(vec2(0., fibre - .5)) * .45, .85));
  vec2 to = sunAt() + vec2(0, 1.5) - world;
  float sun = max(0., dot(n, normalize(vec3(to * .35, 1.1))));
  float air = max(0., dot(n, normalize(vec3(-.2, .85, .5))));
  vec3 lit = mix(vec3(2.1, 1.35, .72) * sun + vec3(.34, .30, .20) * air + .08,
    vec3(.34, .40, .42) * sun + vec3(.22, .33, .40) * air + vec3(.05, .07, .08), dusk);
  // Burnt wood goes black and cracks into little squares, with embers in the gaps.
  float tile = texture(noise, su * 2.3).b;
  c = mix(c, vec3(.018, .015, .015) * (.5 + smoothstep(.0, .12, tile) * 1.4), clamp(char_ * 1.3 - rough * .3, 0., .94));
  // Light from behind catches the far edge.
  float edge = pow(1. - smoothstep(0., .022, d), 2.) * max(0., dot(face, normalize(to)));
  c = c * lit + mix(vec3(1.4, .72, .22), vec3(.12, .20, .22), dusk) * edge * .55;
  c = mix(vec3(.105, .058, .034) * (.35 + rough * .8) * mix(1.4, .6, dusk), c, front);

  c += vec3(1.7, .30, .03) * exp(-tile * 34.) * smoothstep(.45, .95, char_) * front * (.6 + .4 * sin(time * 3. + rough * 30.));

  // Moss creeps over whatever faces up.
  float tuft = texture(noise, su * 4.6).g;
  float ledge = smoothstep(.10, .75, face.y) * smoothstep(moss * .095 * (.35 + rough), .0, d - .004);
  float spot = smoothstep(.70 - moss * .16, .80, rough * .62 + tuft * .45) * .8;
  float green = clamp(ledge + spot * moss, 0., 1.) * smoothstep(.05, .35, moss) * front;
  c = mix(c, mix(vec3(.050, .095, .016), vec3(.27, .36, .055), tuft * tuft * 1.8) * (lit * .55 + .12), green);

  float over = world.y - rest - surfaceAt(world.x / view.x).r;
  c *= .55 + .45 * smoothstep(-.05, .55, over);
  float under = smoothstep(.02, -.02, over), dd = max(-over, 0.);
  c = mix(c, wood * mix(.42, .22, dusk) + bevel * .04, under);
  float a = cover * mix(1., (.10 + .42 * exp(-dd * 1.6)) * mix(.4, 1., front), under);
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
