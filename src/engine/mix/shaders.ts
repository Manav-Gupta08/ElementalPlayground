import { QUAD_CORNER } from '../gl';
import { SURFACE_AT } from '../surface';
import { RAMP } from '../ramp';

const HEADER = `
uniform sampler2D surf, noise;${SURFACE_AT}
uniform vec2 view, offset; uniform vec3 light;
uniform float rest, time, sea;`;

/** Lava drops go in red (green carries their heat), water drops in blue. */
export const GOO_FS = `#version 300 es
precision mediump float;
in vec2 q; in float heat; out vec4 o;
uniform float water;
void main() {
  float u = max(0., 1. - dot(q, q));
  float f = 1.6 * u * u;
  o = water > .5 ? vec4(0, 0, f, 0) : vec4(f, f * heat, 0, 0);
}`;

/** Stone, glass, sand, molten lava, standing water, damp earth and new grass. */
export const GROUND_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D layers; uniform float film;
${HEADER}
${RAMP}
float h1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
void put(inout vec3 c, inout float a, vec3 with_, float k) { c = mix(c, with_, k); a = mix(a, 1., k); }
void main() {
  vec2 p = uv * view - offset;
  float cx = p.x / view.x;
  float level = rest + surfaceAt(cx).r;
  float base = sea > .5 ? 0. : level;
  float y = p.y - base;
  vec4 m = texture(layers, vec2(cx, .25));
  float total = m.r + m.g + m.b + m.a;
  if (y > total + .72 || y < -1.3) discard;
  vec4 k = texture(layers, vec2(cx, .75));
  float px = fwidth(p.y) * 1.2;
  vec4 n = texture(noise, p * vec2(.11, .13));
  vec4 v = texture(noise, p * vec2(.115, .150) + (n.rg - .5) * .05);
  float fine = texture(noise, p * vec2(.60, .72)).r;
  vec3 c = vec3(0), glow = vec3(0); float a = 0.;

  // Damp earth, darkest at the top.
  float earth = smoothstep(px, -px, y);
  put(c, a, vec3(.010, .012, .016), earth * k.b * .62 * exp(y * 2.1) * (1. - sea));

  float bump = (n.r - .5) * .16 + (v.b - .12) * .22;
  float rockTop = m.r, sandTop = m.r + m.g + (n.g - .5) * .16 * smoothstep(.05, .5, m.g), meltTop = sandTop + m.b;
  float into = sea > .5 ? 0. : .05 + n.g * .10;
  // Sand thrown on lava melts into a skin of glass.
  if (film > .5) {
    float thick = k.g * (.16 + n.r * .30);
    float cover = smoothstep(.0, .12, k.g - fine * .35) * smoothstep(px, -px, y) * smoothstep(thick, thick * .55, -y);
    vec3 pane = mix(vec3(.10, .26, .15), vec3(.62, .46, .12), smoothstep(.3, .7, n.g)) * .5;
    pane += vec3(.9, 1., .75) * (smoothstep(.030, .0, abs(v.b - .10)) * .20 + smoothstep(.05, .0, abs(n.g - .5)) * .12);
    pane += vec3(1., .95, .8) * exp(y * 28.) * .8;
    o = vec4(pane * cover, cover * .62);
    if (cover < .003) discard;
    return;
  }
  // Stone: rounded lumps, still lit from inside while it's hot.
  float lump = bump * smoothstep(.05, .5, m.r);
  float inRock = smoothstep(-px, px, rockTop + lump - y) * smoothstep(-into - px, -into + px, y) * smoothstep(.012, .05, m.r);
  if (inRock > 0.) {
    float dd = max(rockTop + lump - y, 0.);
    float relief = texture(noise, p * .34 + .02).g - texture(noise, p * .34 + vec2(-.006, .014)).g;
    vec3 stone = vec3(.052, .046, .050) * (.45 + fine * 1.2) * (.55 + smoothstep(.0, .14, v.b) * .75);
    stone += relief * vec3(.20, .17, .16) + light * .16 * exp(-dd * 6.) * (.4 + fine);
    // Glass: dark green-gold, with light caught inside it and a hard shine on top.
    vec3 clear_ = mix(vec3(.05, .16, .10), vec3(.55, .42, .13), smoothstep(.3, .7, n.g)) * (.35 + light * .55);
    clear_ += light * (vec3(.75, .95, .60) * smoothstep(.10, .0, abs(v.b - .16 + relief * .3)) * .35 + exp(-dd * 20.) * .7);
    clear_ += light * smoothstep(.66, .74, fine) * .55;
    stone = mix(max(stone, 0.), clear_, k.g);
    put(c, a, stone, inRock * mix(1., .86, k.g));
    float crack = exp(-v.b * mix(70., 20., clamp(k.r, 0., 1.)));
    glow += ramp(.26 + k.r * .75) * crack * smoothstep(.02, .30, k.r) * inRock * 1.1;
  }
  // Sand, laid down in fine lines.
  float inSand = smoothstep(-px, px, sandTop - y) * smoothstep(-px, px, y - rockTop - lump * step(.02, m.r) + .02) * smoothstep(.0, .015, m.g);
  if (inSand > 0.) {
    float dd = sandTop - y;
    float line = texture(noise, vec2(p.x * .012, (p.y + sin(p.x * .7) * .06) * .85)).r;
    vec3 grit = mix(vec3(.62, .36, .14), vec3(.86, .56, .25), line) * (.62 + fine * .55);
    grit *= .84 + .32 * h1(dot(floor(p * 58.), vec2(1., 57.)));
    grit *= (light * .75 + .22) * (1. - .45 * k.b);
    grit += light * vec3(.55, .40, .20) * exp(-dd * 22.) * .5;
    put(c, a, grit, inSand);
  }
  // Molten lava, skinning over as it cools.
  float inMelt = smoothstep(-px, px, meltTop - y) * smoothstep(-px, px, y - sandTop + .05) * smoothstep(.0, .02, m.b);
  if (inMelt > 0.) {
    float dd = meltTop - y;
    vec2 q = vec2(p.x * .16, p.y * .22 - time * .012);
    float swirl = texture(noise, q + n.rg * .35).r;
    float t = .10 + k.r * .52 + (swirl - .5) * .95 + exp(-dd * 9.) * .12;
    float wide = .26 - (1. - k.r) * .34 - sea * step(p.y, level) * .16;
    float skin = smoothstep(wide, wide + .12, v.b + (fine - .5) * .16) * exp(-dd * mix(1.6, .5, sea));
    vec3 hot = ramp(t);
    put(c, a, vec3(.03, .02, .02), inMelt);
    glow = mix(glow, mix(hot, vec3(.030, .022, .022) * (.5 + fine) + ramp(t * .42) * .5, skin * .95), inMelt);
  }
  if (sea > .5) {
    // Under water: blue-green, dimmer with depth. Heat still shines through.
    float deep = max(level - p.y, 0.);
    float under = smoothstep(-px, px, level - p.y);
    vec3 sunk = c * vec3(.48, .76, .84) + a * vec3(.0, .020, .030);
    float ray = texture(noise, vec2((p.x + deep * .55) * .055 + time * .003, time * .01)).r;
    sunk *= 1. + smoothstep(.45, .7, ray) * exp(-deep * .4) * 1.1;
    sunk = mix(sunk, vec3(.003, .030, .070) * a, (1. - exp(-deep * .42)) * .82);
    c = mix(c, sunk, under);
    glow *= mix(vec3(1), vec3(1., .82, .70) * exp(-deep * .16), under);
    // A wet line and a little surf where the land comes out.
    c += vec3(.55, .66, .70) * smoothstep(.07, .0, abs(p.y - level - .02 - fine * .05)) * inRock * .5;
  } else {
    // Standing water, clear at the edges and bright along the top.
    float inPool = smoothstep(-px, px, total - y) * smoothstep(-px, px, y - meltTop + .015) * smoothstep(.003, .02, m.a);
    float dd = total - y;
    float ripple = texture(noise, vec2(p.x * .20 + time * .02, p.y * .5 - time * .015)).g;
    vec3 wave = mix(vec3(.10, .34, .42), vec3(.020, .11, .19), smoothstep(.0, .7, dd)) * (.35 + light * .75);
    wave += light * (vec3(.8, .95, 1.) * exp(-dd * 26.) * .55 + smoothstep(.04, .0, abs(ripple - .5)) * .16);
    put(c, a, wave, inPool * .84);

    // Grass and flowers where water has soaked in.
    float solid = max(meltTop, m.a > .05 ? total - .02 : 0.);
    float up = y - meltTop;
    if (k.a > .02 && up > -.05 && up < .7) {
      for (int j = 0; j < 2; j++) {
        float z = float(j), w = .062 + z * .021;
        float bend = (sin(time * 1.5 + p.x * 1.3 + z) * .07) * up * 2.;
        float x = p.x - bend, id = floor(x / w), r = h1(id + z * 31.), r2 = h1(id * 1.7 + z * 11.);
        float tall = k.a * (.16 + r * .46) * smoothstep(.0, .3, k.a - r2 * .55);
        float off = abs((x / w - id - .5) * w + (r2 - .5) * .24 * up);
        float half_ = w * .40 * (1. - up / max(tall, .001));
        float blade = smoothstep(half_ + px * .7, half_ - px * .7, off) * step(up, tall) * step(.01, tall);
        vec3 leaf = mix(vec3(.030, .085, .018), vec3(.26, .47, .080), clamp(up / .5, 0., 1.)) * (.55 + r * .8) * (.30 + light * .85);
        put(c, a, leaf, blade);
        if (r2 > .80 && k.a > .55) {
          vec2 e = vec2((x / w - id - .5) * w + (r2 - .5) * .24 * up, up - tall);
          float ang = atan(e.y, e.x), petal = .050 * (.72 + .28 * cos(ang * 5.));
          float bloom_ = smoothstep(petal + px, petal - px, length(e)) * smoothstep(.55, .8, k.a);
          vec3 tint = r > .5 ? vec3(.90, .20, .34) : vec3(.95, .88, .72);
          put(c, a, mix(tint, vec3(.95, .62, .08), smoothstep(.022, .010, length(e))) * (.25 + light * .8), bloom_);
        }
      }
    }
  }
  if (a < .003) discard;
  o = vec4(c * a + glow, a);
}`;

/** Streams and drops, merged where they touch. */
export const AIR_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D goo;
${HEADER}
${RAMP}
void main() {
  vec4 g = texture(goo, uv);
  if (g.r + g.b < .4) discard;
  vec2 p = uv * view - offset;
  vec2 t = 1.5 / vec2(textureSize(goo, 0));
  vec4 gx = texture(goo, uv + vec2(t.x, 0)) - texture(goo, uv - vec2(t.x, 0));
  vec4 gy = texture(goo, uv + vec2(0, t.y)) - texture(goo, uv - vec2(0, t.y));
  float level = rest + surfaceAt(p.x / view.x).r;
  float deep = sea * max(level - p.y, 0.);
  float e = fwidth(g.r) + .02, e2 = fwidth(g.b) + .02;
  float hot = smoothstep(.72 - e, .72 + e, g.r), cool = smoothstep(.72 - e2, .72 + e2, g.b) * (1. - hot);
  float n = texture(noise, p * vec2(.30, .22) + vec2(0, time * .25)).r;
  float heat = g.g / max(g.r, .01);
  vec3 c = ramp(heat * .72 + (n - .5) * .5 + .10 * smoothstep(.7, 1.8, g.r)) * (1. + clamp(gy.r, -.5, .5) * .5);
  c *= mix(vec3(1), vec3(1., .80, .66) * exp(-deep * .16), step(.001, deep));
  vec3 nor = normalize(vec3(-gx.b * 1.6, -gy.b * 1.6, .7));
  float glint = pow(max(dot(nor, normalize(vec3(.35, .75, .55))), 0.), 40.);
  float rim = pow(1. - nor.z, 2.5);
  // Clear in the middle, so what's behind shows through. Only the edges and the highlight add light.
  vec3 w = light * (vec3(.030, .095, .125) + vec3(.16, .30, .37) * rim * (.7 - .5 * nor.y) + glint * 1.1);
  o = vec4(c * hot + w * cool, hot + cool * (.20 + rim * .30));
}`;

/** Sprites share one draw. The heat slot picks which. */
export const PUFF = { grain: 0, steam: 1, smoke: 2, flame: 3, spark: 4, bubble: 5 } as const;

export const PUFF_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset; uniform float pixel;
out vec2 q; flat out vec4 k;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  float kind = b.y, size = max(b.x, pixel * .9);
  vec2 c = q * size;
  float turn = 0.;
  if (kind < .5 || (kind > 3.5 && kind < 4.5)) {
    // Grains and sparks streak along their path.
    turn = atan(a.w, a.z);
    c.x *= 1. + min(length(a.zw) * .14, 2.6);
  } else if (kind > 2.5 && kind < 3.5) c *= vec2(.80, 1.30);
  else if (kind < 2.5) turn = b.w * 6.28 + b.z * (b.w - .5);
  vec2 r = vec2(c.x * cos(turn) - c.y * sin(turn), c.x * sin(turn) + c.y * cos(turn));
  k = vec4(kind, b.z, b.w, min(1., b.x / size + .15));
  gl_Position = vec4((a.xy + r + offset) / view * 2. - 1., 0, 1);
}`;

export const PUFF_FS = `#version 300 es
precision mediump float;
in vec2 q; flat in vec4 k; out vec4 o;
uniform vec3 light; uniform sampler2D noise;
void main() {
  float u = max(0., 1. - dot(q, q));
  if (k.x < .5) {
    float a = min(1., u * 2.2) * k.w;
    o = vec4(mix(vec3(.60, .34, .13), vec3(1., .70, .36), k.z) * (light * .7 + .25) * a, a);
  } else if (k.x < 2.5) {
    // Lumpy at the rim, so overlapping puffs read as one cloud.
    float lump = texture(noise, q * .11 + k.z * 7. + k.y * .02).r;
    float a = u * smoothstep(.30, .72, lump * .8 + u * .35) * min(1., k.y * .7) * (k.x < 1.5 ? .20 : .26);
    vec3 c = k.x < 1.5 ? vec3(.86, .90, .94) * (light * .75 + .25) : vec3(.075, .065, .065) + light * .05;
    c *= .55 + lump * .8 + q.y * .15;
    o = vec4(c * a, a);
  } else if (k.x < 3.5) {
    // Wide at the foot, drawn to a point that wavers.
    float y = q.y * .5 + .5;
    float x = q.x + sin(y * 5. + k.y * 13. + k.z * 20.) * .22 * y;
    float body = (1. - y) * sqrt(y + .04) * 1.75 - abs(x);
    float a = smoothstep(0., .75, body) * min(1., k.y * 3.2);
    o = vec4(mix(vec3(.95, .10, .008), vec3(1.7, .62, .08), smoothstep(.15, .85, body)) * a * .42, a * .10);
  } else if (k.x < 4.5) o = vec4(mix(vec3(1.6, .25, .03), vec3(4., 1.8, .5), u) * u * u * min(1., k.y * 1.6), 0.);
  else {
    float r = length(q);
    float ring = smoothstep(1., .86, r) * smoothstep(.55, .92, r) + smoothstep(.3, 0., length(q - vec2(-.35, .4)));
    o = vec4(vec3(.50, .82, .88) * ring * .5, ring * .2);
  }
}`;
