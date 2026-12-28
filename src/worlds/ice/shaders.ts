import { QUAD_CORNER } from '../../engine/gl';
import { SHADE_AT } from '../../engine/floaters';
import { SURFACE_AT } from '../../engine/surface';

const SCENE_HEADER = `
uniform sampler2D surf, noise;${SURFACE_AT}
uniform vec2 view, offset;
uniform float rest, time, storm;`;

/** Everything above the waterline, and the light it throws into the water. */
const SKY = `
vec3 sky(vec2 p) {
  float up = max(p.y - rest, 0.);
  float x = p.x / view.x - .62;
  vec3 c = mix(vec3(.085, .165, .36), vec3(.014, .032, .095), smoothstep(1.2, 6.2, up));
  // Last light sitting on the horizon.
  c += vec3(1.05, .36, .20) * exp(-up * .72) * (.42 + .75 * exp(-x * x * 9.));
  c += vec3(1.3, .72, .42) * exp(-up * 1.7) * exp(-x * x * 26.) * .55;
  vec3 white = vec3(.30, .36, .46) * (.75 + .25 * exp(-up * .3));
  return mix(c, white, storm * .78);
}`;

/** How far above the waterline the horizon sits: we look slightly down on the sea. */
const HORIZON = `
const float HORIZON = .66;`;

/** Sky, stars, lights and icebergs. */
export const BACK_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
${SCENE_HEADER}
uniform float aurora;
${SKY}
float h1(float n) { return fract(sin(n * 78.233) * 43758.545); }

/** One range of snowy mountains, fading into the air with distance. */
vec4 bergs(vec2 p, float w, float seed, float tall, float far) {
  // Broad peaks, broken up by finer and finer crags.
  float a = p.x / w, i = floor(a), f = a - i;
  float peak = mix(h1(i + seed), h1(i + 1. + seed), f * f * (3. - 2. * f));
  float crag = texture(noise, vec2(p.x * .045, seed * .13)).r - .5;
  float jag = texture(noise, vec2(p.x * .16, seed * .29)).g - .5;
  // Leave a gap in the middle for the sun.
  float gap = smoothstep(.02, .42, abs(p.x / view.x - .60));
  float top = tall * (peak * peak * .85 + crag * 1.05 + jag * .34 + .04) * gap;
  float y = p.y - rest;
  float cover = smoothstep(-.02, .02, top - y) * smoothstep(.0, .08, top);
  if (cover <= 0.) return vec4(0);
  float below = max(top - y, 0.);
  // Ridges run down and outward from the peaks. Which way they lean decides the light they catch.
  vec2 fp = vec2(p.x * .085 + below * .035, p.y * .060 - p.x * .02) + seed * .37;
  float toSun = p.x / view.x < .6 ? 1. : -1.;
  vec2 dl = vec2(.012 * toSun, .007);
  float h = texture(noise, fp).r, h2 = texture(noise, fp * 2.7 + .3).g;
  float lit = (h - texture(noise, fp + dl).r) * 7. + (h2 - texture(noise, fp * 2.7 + .3 + dl).g) * 2.6;
  lit = smoothstep(-.55, .65, lit);
  vec3 snow = mix(vec3(.085, .140, .27), vec3(.36, .33, .43), lit);
  // Bare rock where it's too steep for snow to lie.
  float bare = smoothstep(.54, .66, h2 + (1. - lit) * .10) * smoothstep(.05, .5, below);
  vec3 c = mix(snow, vec3(.055, .065, .115) * (.6 + lit), bare * .7);
  c += vec3(.95, .42, .30) * exp(-below * 7.) * .22;
  // Mist gathers at their feet.
  float mist = far * .8 + (1. - far) * exp(-max(y, 0.) * 2.2) * .6;
  return vec4(mix(c, sky(vec2(p.x, rest + .5)), mist), cover);
}

vec3 above(vec2 raw) {
  vec3 c = sky(raw - offset * .2);
  vec2 q = raw - offset * .2;
  // First stars.
  vec2 s = q * 2.6, i = floor(s);
  float star = h1(i.x * 17.3 + i.y * 91.7);
  vec2 d = fract(s) - .5 - (vec2(h1(star * 91.), h1(star * 37.)) - .5) * .7;
  c += vec3(.8, .9, 1.) * step(.86, star) * smoothstep(.055, .0, length(d)) *
    smoothstep(2.6, 5.5, q.y - rest) * (.35 + .3 * sin(time * 1.4 + star * 80.)) * (1. - storm);
  if (aurora > .01) {
    // Two hanging curtains. Each folds sideways, with fine upright threads in it.
    for (int k = 0; k < 2; k++) {
      float z = float(k);
      float fold = texture(noise, vec2(q.x * .020 + z * .37 + time * .0035, .21 + z * .4 + time * .002)).r;
      float foot = rest + 2.0 + z * .9 + (fold - .5) * 5.5;
      float hang = q.y - foot;
      float thread = texture(noise, vec2(q.x * .19 + fold * 1.6 - time * .012, .6 + z * .2)).g;
      float glow = smoothstep(-.10, .35, hang) * exp(-max(hang, 0.) * (.62 + thread * .7)) * smoothstep(.22, .72, thread);
      glow *= .35 + .65 * smoothstep(.30, .62, texture(noise, vec2(q.x * .012 - time * .005, .87 + z * .3)).r);
      c += mix(vec3(.06, .95, .50), vec3(.42, .16, .85), smoothstep(.3, 2.6, hang)) * glow * aurora * (1.05 - z * .35);
    }
  }
  float cloud = texture(noise, vec2(q.x * .030 + time * .0022, q.y * .10)).r;
  c += vec3(.55, .24, .24) * smoothstep(.48, .78, cloud) * exp(-abs(q.y - rest - 2.4) * .7) * .42 * (1. - storm);
  vec4 b = bergs(raw - offset * .55, 3.4, 5., 2.9, .62);
  c = mix(c, b.rgb, b.a * (1. - storm * .75));
  b = bergs(raw - offset * .28 + vec2(1.7, 0), 5.2, 23., 4.3, .18);
  c = mix(c, b.rgb, b.a * (1. - storm * .5));
  // Driving snow, as streaks too fine to be single flakes.
  float gust = texture(noise, vec2(raw.x * .05 - time * .55, raw.y * .16 + raw.x * .03 + time * .06)).r;
  return c + vec3(.42, .50, .62) * storm * smoothstep(.42, .72, gust) * .34;
}

void main() {
  // Everything back here stands on the horizon, not on the waterline in front.
  vec2 raw = uv * view - vec2(0, .66);
  o = raw.y < rest - 1.6 ? vec4(0, 0, 0, 1) : vec4(above(raw), 1);
}`;

/** The sea, cut away at the front. */
export const SCENE_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
${SCENE_HEADER}
uniform sampler2D goo, back;
uniform float stress, flash;
${SHADE_AT}
${SKY}
${HORIZON}
float h1(float n) { return fract(sin(n * 78.233) * 43758.545); }

/** Bright nets of light, focused by the ripples above. Two of them drifting apart. */
float caustic(vec2 q) {
  vec2 w = texture(noise, q * .16 + time * vec2(.004, .003)).rg - .5;
  float a = texture(noise, q * vec2(.105, .135) + w * .17 + time * vec2(.0065, .002)).b;
  float b = texture(noise, q * vec2(.085, .115) - w * .19 - time * vec2(.0050, .003) + .37).b;
  float net = exp(-a * 13.) * .55 + exp(-b * 11.) * .55;
  return net * net + exp(-(a + b) * 9.) * .7;
}

/** The top of the sea, running back to the horizon and mirroring what's there. */
vec3 seaTop(vec2 raw, float ice) {
  float t = max(rest + HORIZON - raw.y, 0.);
  float z = 1. / (t + .05), mid = view.x * .5;
  vec2 w = vec2((raw.x - mid) * z * .055 + 3., z * .42);
  // Ripples flatten out with distance, or they would shimmer.
  float calm = 1. / (1. + z * .11);
  vec2 n1 = texture(noise, w * vec2(.55, .50) + time * vec2(.006, .013)).rg - .5;
  vec2 n2 = texture(noise, w * vec2(1.35, 1.05) + time * vec2(-.011, .017)).gr - .5;
  vec2 n = (n1 * 1.3 + n2 * .9) * calm;
  vec2 up = vec2(raw.x + n.x * 1.6, rest + HORIZON + t * 1.9 + abs(n.y) * 2.2 + .04);
  vec3 mirror = texture(back, up / view).rgb;
  // Nearer water is seen more steeply, so it shows its own colour.
  float steep = smoothstep(.02, .75, t + n.y * .8);
  vec3 c = mix(mirror * .92, vec3(.012, .125, .175) + mirror * .22, steep * .85);
  // The sun's path.
  float dx = raw.x - view.x * .62;
  float glint = smoothstep(.16, .42, n.x + n.y * .8 + .10) * exp(-dx * dx * (.10 + t * .6));
  c += vec3(1.9, .92, .55) * glint * (1. - storm) * (1. - steep * .4);
  // Frozen: a snowy plain with faint pressure lines.
  float drift = texture(noise, w * vec2(.40, .8)).r;
  vec3 snow = mix(vec3(.44, .50, .70), vec3(.86, .80, .90), smoothstep(.3, .7, drift)) * mix(.95, .62, steep) + mirror * .10;
  snow -= vec3(.16, .11, .06) * exp(-texture(noise, w * .55).b * 30.) * calm;
  return mix(c, snow, smoothstep(.45, .85, ice));
}

/** Looking into the sea. dd is depth below the surface. */
vec3 water(vec2 p, vec2 raw, float dd, float ice, float foam, float slope) {
  // Things in the water stand in the light's way and leave long shadows below them.
  float dark = shadeAt(p, vec2(1.35, 2.45));
  float lid = (1. - ice * .45) * (1. - dark * .80);
  vec2 q = raw - offset * .55;
  // Down deep the light stays put. Only the upper water moves with the waves.
  float still = rest - p.y, skin = dd;
  dd = mix(dd, max(still, 0.) + .35, smoothstep(.0, 3.6, dd) * .85);
  q.x += clamp(slope, -1.5, 1.5) * .22 * exp(-dd * .8);
  // Clear near the top, then the red goes, then the green.
  vec3 c = vec3(.003, .022, .062) + vec3(.012, .105, .150) * exp(-dd * .36) + vec3(.034, .175, .175) * exp(-dd * .80);
  c *= 1. - dark * .34;
  // Undersides of the icebergs, soft with distance.
  float k = texture(noise, vec2(q.x * .030 + .3, .37)).r;
  float body = smoothstep(.75, -.75, dd - (k - .36) * 9.);
  float facet = texture(noise, vec2(q.x * .05 - still * .025, still * .07)).r;
  c += vec3(.018, .100, .125) * body * (.4 + facet) * exp(-dd * .42) * lid;
  // Shafts of low sun, leaning away from it and swaying with the swell.
  float lean = q.x + still * .55 + sin(time * .32 + q.x * .4) * .10;
  float ray = texture(noise, vec2(lean * .055 + time * .0025, time * .009)).r * .62 + texture(noise, vec2(lean * .15 - time * .004, .4)).g * .38;
  c += vec3(.10, .40, .40) * smoothstep(.42, .74, ray) * exp(-dd * .40) * .85 * lid * (1. - storm * .7);
  // Light dancing in the upper water.
  float net = caustic(vec2(p.x + still * .35, still * 1.5 + p.x * .12));
  c += vec3(.24, .58, .54) * net * exp(-dd * .95) * smoothstep(.0, .5, skin) * .50 * lid * (1. - storm * .5);
  // The bright skin seen from just underneath.
  c += vec3(.16, .40, .42) * exp(-skin * 7.) * .55 * lid;
  // Motes hanging in the water give it depth.
  vec2 g = (p + vec2(sin(time * .2 + p.y) * .1, -time * .02)) * 3.2, gi = floor(g);
  float m = h1(gi.x * 13.7 + gi.y * 71.3);
  c += vec3(.25, .45, .48) * step(.86, m) * smoothstep(.07, .0, length(fract(g) - .5 - (vec2(h1(m * 71.), h1(m * 33.)) - .5) * .7)) * exp(-dd * .3) * .22;

  // Air beaten into the water: a white crest, then clouds of tiny bubbles thinning with depth.
  float cloud = texture(noise, vec2(p.x * .16, p.y * .20 - time * .035)).g;
  float fizz = texture(noise, vec2(p.x * .85 + cloud * .4, p.y * .95 - time * .10)).r;
  float lace = texture(noise, vec2(p.x * .42 + cloud * .25, p.y * .60 - time * .05)).b;
  float crest = smoothstep(.10, .75, foam * 1.10 - skin * 3.4 + (fizz - .5) * 1.1);
  crest *= .60 + .40 * smoothstep(.22, .02, lace);
  float haze = smoothstep(.05, .95, foam * 1.1 - skin * .55 + (cloud - .5) * 1.5) * (.35 + fizz * .55);
  c = mix(c, vec3(.13, .42, .48) + c * .4, haze * .62);
  return mix(c, vec3(.74, .84, .90), crest * .52);
}

void main() {
  vec2 raw = uv * view, p = raw - offset;
  float tx = 1. / float(textureSize(surf, 0).x);
  vec4 s = surfaceAt(p.x / view.x);
  float l = surfaceAt(p.x / view.x - tx).r;
  float r = surfaceAt(p.x / view.x + tx).r;
  float slope = (r - l) / (2. * tx * view.x);
  float depth = rest + s.r - p.y;
  // The nearest surface is off to the side of a steep wave, but only close to it.
  depth /= sqrt(1. + slope * slope * exp(-max(depth, 0.) * .9));
  float ice = s.a;
  // Snow drifted over the frozen surface.
  float drift = texture(noise, vec2((p.x - s.g) * .11, .77)).r;
  depth += smoothstep(.35, .9, ice) * (.05 + (drift - .35) * .34);
  float field = exp(min(depth, 0.) * 5.) + texture(goo, uv).r;
  float edge = fwidth(field) + 1e-4;
  float inside = depth > 0. ? 1. : smoothstep(1. - edge, 1. + edge, field);
  float px = view.y / float(textureSize(goo, 0).y) * .33;
  if (depth < px && depth > -px) inside = max(inside, smoothstep(-px, px, depth));

  vec3 c = vec3(0);
  if (inside < 1. || depth <= 0.) {
    c = texture(back, uv).rgb;
    float line = smoothstep(-.012, .012, rest + HORIZON - (raw.y - offset.y * .5));
    if (line > 0.) c = mix(c, seaTop(raw - vec2(0, offset.y * .5), s.a), line);
  }
  if (inside > 0.) {
    vec3 w;
    if (depth <= 0.) {
      // Airborne water: a lens. It bends the sky behind it and catches the light on one side.
      vec2 t = 1.5 / vec2(textureSize(goo, 0));
      vec2 grad = vec2(texture(goo, uv + vec2(t.x, 0)).r - texture(goo, uv - vec2(t.x, 0)).r,
        texture(goo, uv + vec2(0, t.y)).r - texture(goo, uv - vec2(0, t.y)).r);
      float thin = smoothstep(2.0, 1., field);
      vec3 n = normalize(vec3(-grad * 1.6, .55 + (1. - thin) * .6));
      // What's behind it, seen upside down and squeezed, as through a glass bead.
      vec2 at = uv - n.xy * vec2(.07, .20);
      at.y = max(at.y, (rest + HORIZON + .15) / view.y);
      vec3 seen = texture(back, at).rgb;
      float glint = pow(max(dot(n, normalize(vec3(.35, .75, .55))), 0.), 40.);
      float fres = pow(1. - n.z, 3.);
      // Mostly clear: a cool tint in the body, light gathered along the lower edge.
      w = mix(c, seen * vec3(.80, .97, 1.02), .62) + vec3(.02, .07, .09);
      w += vec3(.30, .42, .50) * (fres * .30 + smoothstep(.15, .8, -n.y) * .22) + vec3(1.6, 1.45, 1.3) * glint;
    } else {
      float dd = depth;
      w = water(p, raw, dd, ice, s.b, slope);
      vec2 q = vec2(p.x - s.g * exp(-dd * .25), p.y - s.r * exp(-dd * .4));
      vec2 n = texture(noise, q * vec2(.09, .12)).rg;
      vec2 fine = texture(noise, q * vec2(.42, .55)).rg;

      // Ice: plates that spread, meet and thicken.
      vec4 v = texture(noise, q * vec2(.066, .115) + (n - .5) * .035);
      float width = mix(.52, -.03, smoothstep(.05, .80, ice)) + (fine.r - .5) * .06;
      float thick = ice * (.62 + n.g * .70) + (fine.g - .5) * .26 * ice;
      float hang = smoothstep(thick, thick - .07, dd);
      float plate = smoothstep(width, width + .03, v.b) * hang * smoothstep(.02, .10, ice);
      float down = dd / max(thick, .05);
      vec3 solid = mix(vec3(.50, .70, .82), vec3(.045, .30, .43), smoothstep(.0, 1., down));
      solid *= .62 + fine.g * .75;
      solid += vec3(.42, .20, .13) * exp(-dd * 5.) * (1. - storm);
      // Trapped air, and light leaking through the thin underside.
      solid += vec3(.40, .55, .60) * smoothstep(.56, .72, texture(noise, q * vec2(.67, .49) + n * .4).r) * smoothstep(.42, .62, n.r) * .5;
      solid += vec3(.10, .42, .46) * exp(-(thick - dd) * 9.) * .7;
      // Old seams show faintly. Under stress they whiten and spread.
      float seam = exp(-v.b * mix(95., 26., stress));
      vec2 q2 = q * vec2(.21, .30) + (fine - .5) * .02;
      float web = exp(-texture(noise, q2).b * mix(140., 30., stress)) * stress;
      solid += vec3(.80, .92, 1.) * (seam * (.16 + stress * 1.1) + web * .85);
      w = mix(w, solid, plate * .90);

      // Snow cap once it can bear one, otherwise a bright waterline.
      float cap = smoothstep(.45, .9, ice) * smoothstep(.13 + drift * .10, .03, dd);
      w = mix(w, vec3(.66, .72, .86) * (.80 + fine.r * .4) + vec3(.22, .07, .0) * (1. - storm), cap);
      // Where the surface meets the glass: a thin bright edge.
      w += vec3(.62, .72, .76) * exp(-dd * 34.) * (.42 + s.b * .4) * (1. - cap);
    }
    w += vec3(.35, .45, .5) * flash * exp(-max(depth, 0.) * 1.6);
    c = mix(c, w, inside);
  }
  o = vec4(c, 1);
}`;

export const BODY_FS = `#version 300 es
precision highp float;
in vec2 q; in vec2 cellPos; in vec2 world;
flat in vec4 info; flat in vec2 rot;
uniform sampler2D atlas, back;
${SCENE_HEADER}
uniform float cells, flash;
out vec4 o;
${SKY}
const float RANGE = 20. / 128.;
vec2 bend;
float sd(vec2 d) {
  vec2 k = q + d + bend;
  if (abs(k.x) > .496 || abs(k.y) > .496) return -RANGE;
  return (texture(atlas, cellPos + vec2((d.x + bend.x) / cells, d.y + bend.y)).r - .5) * 2. * RANGE;
}
vec2 turn(vec2 v) { return vec2(v.x * rot.x - v.y * rot.y, v.x * rot.y + v.y * rot.x); }
vec2 unturn(vec2 v) { return vec2(v.x * rot.x + v.y * rot.y, -v.x * rot.y + v.y * rot.x); }
void main() {
  float scale = info.x, frost = info.z;
  vec4 s = surfaceAt(world.x / view.x);
  float over = world.y - rest - s.r;
  float wet = smoothstep(.03, -.03, over);
  // Water bends the outline a little.
  bend = vec2(sin(world.y * 5. + time * 1.8), cos(world.x * 4. + time * 1.5)) * .005 * wet;
  float px = fwidth(q.x) + fwidth(q.y);
  vec2 su = q * max(scale, 2.6) * .11 + info.w * 7.;
  float rough = texture(noise, su * 1.4).r;
  float d = sd(vec2(0)) + (rough - .5) * .014;
  vec2 sweep = unturn(vec2(.022, .055));
  float deep = d;
  for (int i = 1; i <= 7; i++) deep = max(deep, sd(sweep * float(i) / 7.) - .003);
  float cover = smoothstep(-px, px * .5, deep);
  if (cover <= .003) discard;
  float front = smoothstep(-px, px * .5, d);

  const float E = .012;
  vec2 grad = vec2(sd(vec2(E, 0)) - sd(vec2(-E, 0)), sd(vec2(0, E)) - sd(vec2(0, -E))) / (2. * E);
  float bevel = 1. - smoothstep(0., .060, d);
  vec2 out2 = -turn(grad);
  float pit = texture(noise, su * 3.1).g;
  vec2 relief = pit - vec2(texture(noise, su * 3.1 + vec2(.008, 0)).g, texture(noise, su * 3.1 + vec2(0, .008)).g);
  vec3 n = normalize(vec3(out2 * bevel * 1.1 + turn(relief) * 4. + (rough - .5) * .35, .8));

  // Clear at the rim, glacier blue in the thick of it.
  float core = smoothstep(0., .13, d);
  // You see through it: the view behind, bent, and split a little into colours at the rim.
  vec2 bent = n.xy * vec2(.045, .075), at = (world + offset) / view;
  float low = (rest + .72) / view.y;
  vec2 a1 = at - bent, a2 = at - bent * 1.35;
  vec3 seen = vec3(texture(back, vec2(a2.x, max(a2.y, low))).r, texture(back, vec2(a1.x, max(a1.y, low))).gb);
  // Light is lost on the way through, red first.
  vec3 c = seen * mix(vec3(.78, .90, .98), vec3(.17, .46, .66), core) + vec3(.006, .070, .115) * core;
  c *= .80 + pit * .36;
  // Cloudy veins and trapped air, denser in the heart.
  float milk = smoothstep(.44, .74, rough * .55 + texture(noise, su * .8 + .2).g * .55) * core;
  c = mix(c, vec3(.36, .55, .70), milk * .22);
  // Fractures at two depths, so they slide past each other as it turns.
  vec2 par = turn(vec2(.0, .035));
  float c1 = exp(-texture(noise, su * .62 + (rough - .5) * .02).b * 60.);
  float c2 = exp(-texture(noise, su * .95 + .37 + par).b * 46.);
  c += vec3(.55, .78, .90) * (c1 * .50 + c2 * .20);
  c += vec3(.5, .65, .72) * smoothstep(.60, .72, texture(noise, su * 5.2).r) * .22;
  // Low sun from behind on the right, cold sky from above.
  float sun = pow(max(0., dot(n, normalize(vec3(.75, .12, .45)))), 5.);
  float top = max(0., dot(n, normalize(vec3(-.25, .9, .35))));
  c += vec3(1.25, .56, .32) * sun * (.12 + bevel * .85) * (1. - storm * .8);
  c += vec3(.26, .38, .55) * top * top * .42;
  // Wet shine: small, hard highlights.
  float shine = pow(max(dot(n, normalize(vec3(.42, .62, .66))), 0.), 60.);
  c += vec3(1.5, 1.25, 1.15) * shine * (1. - storm * .7);
  c += vec3(.50, .72, .84) * exp(-abs(d - .012) * 85.) * .34;
  vec3 side = mix(vec3(.018, .10, .19), vec3(.06, .25, .36), rough);
  c = mix(side, c, front);
  // Snow settles on whatever currently faces up.
  float ledge = smoothstep(.30, .85, out2.y) * smoothstep(.030 + .055 * frost * (.4 + rough), .004, d) * front;
  float dust = smoothstep(.62 - frost * .22, .80, rough * .6 + pit * .5) * frost * .55 * front;
  c = mix(c, vec3(.74, .79, .92) * (.75 + pit * .4), clamp(ledge * smoothstep(.05, .5, frost) + dust, 0., 1.) * (1. - wet));

  float dd = max(-over, 0.);
  vec3 sunk = c * vec3(.20, .60, .72) + vec3(.0, .035, .05);
  sunk = mix(sunk, vec3(.005, .05, .10), 1. - exp(-dd * .55));
  c = mix(c, sunk, wet);
  // Behind the frozen sheet it fades to a shape.
  float sheet = wet * smoothstep(.5, .95, s.a) * smoothstep(s.a * .95, s.a * .6, dd);
  c += vec3(.55, .70, .76) * exp(-abs(over) * 24.) * .45 + vec3(.3, .4, .45) * flash * (1. - wet) * .5;
  float a = cover * mix(1., .90 * exp(-dd * .18), wet) * (1. - sheet * .62);
  o = vec4(c * a, a);
}`;

/** Snow, bubbles and ice chips share one draw. The heat slot picks which. */
export const BIT = { snow: 0, bubble: 1, chip: 2 } as const;

export const BIT_VS = `#version 300 es
layout(location = 0) in vec4 a; layout(location = 1) in vec4 b;
uniform vec2 view, offset; uniform float pixel;
out vec2 q; flat out vec4 k;
${QUAD_CORNER}
void main() {
  q = quadCorner();
  float kind = b.y;
  float size = max(b.x, pixel * 1.2);
  vec2 c = q * size;
  float turn = 0.;
  if (kind > 1.5) turn = b.w * 6.28 + b.z * (b.w - .5) * 16.;
  else if (kind < .5) {
    // Flakes stretch into streaks when the wind takes them.
    float v = length(a.zw);
    turn = atan(a.w, a.z);
    c.x *= 1. + min(v * .10, 2.6);
  }
  vec2 r = vec2(c.x * cos(turn) - c.y * sin(turn), c.x * sin(turn) + c.y * cos(turn));
  k = vec4(kind, min(1., b.z * 1.5) * min(1., b.x / size + .25), b.w, turn);
  // Nearer flakes move more with the view.
  gl_Position = vec4((a.xy + r + offset * (kind < .5 ? .5 + b.w : 1.)) / view * 2. - 1., 0, 1);
}`;

export const BIT_FS = `#version 300 es
precision mediump float;
in vec2 q; flat in vec4 k; out vec4 o;
void main() {
  float r = length(q);
  if (k.x < .5) {
    float u = max(0., 1. - r * r);
    float a = u * u * k.y * (.45 + k.z * .5);
    o = vec4(vec3(.80, .87, 1.) * a, a * .8);
  } else if (k.x < 1.5) {
    float ring = smoothstep(1., .86, r) * smoothstep(.55, .92, r);
    float spot = smoothstep(.30, .0, length(q - vec2(-.35, .40)));
    float a = (ring * .55 + spot * .8) * k.y;
    o = vec4(vec3(.50, .82, .88) * a, a * .3);
  } else {
    // A splinter: a few straight cuts, different for each one.
    float d = 1.;
    for (int i = 0; i < 4; i++) {
      float t = float(i) * 1.57 + k.z * 9. + sin(k.z * 40. + float(i) * 2.4) * .6;
      d = min(d, .42 + .28 * sin(k.z * 63. + float(i) * 4.) - dot(q, vec2(cos(t), sin(t))));
    }
    float a = smoothstep(.0, .10, d) * k.y;
    float glint = .5 + .5 * sin(k.w * 2. + k.z * 20.);
    vec3 c = mix(vec3(.10, .36, .50), vec3(.80, .92, 1.), glint * .7 + smoothstep(.22, .04, d) * .5);
    o = vec4(c * a, a * .92);
  }
}`;

/** Frost creeping in over the glass. */
export const FROST_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D noise; uniform vec2 view; uniform float amount;
void main() {
  vec2 p = uv * view;
  vec2 e = min(p, view - p);
  float edge = min(e.x, e.y) - .55 * exp(-length(e) * .8);
  if (edge > amount * 2.6) discard;
  vec4 a = texture(noise, p * .085);
  vec4 b = texture(noise, p * .23 + a.rg * .12);
  // Feathers: ridges that branch off larger ridges.
  float fern = exp(-a.b * 15.) * .75 + exp(-b.b * 12.) * .6 + (b.r - .5) * .9;
  float grow = amount * (.55 + fern * 1.05) * 1.35 - edge;
  float cover = smoothstep(0., .55, grow);
  float spark = smoothstep(.66, .80, texture(noise, p * .9).r);
  float alpha = cover * (.30 + fern * .42);
  o = vec4(vec3(.62, .76, .92) * alpha + spark * cover * .22, clamp(alpha, 0., .92));
}`;
