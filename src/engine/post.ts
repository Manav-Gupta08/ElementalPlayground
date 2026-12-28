import {
  type GL, type Target, FULLSCREEN_VS, bindTarget, bindTexture, createProgram, createTarget, deleteTarget,
} from './gl';
import type { PostSettings } from './world';

const DOWN = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D src; uniform vec2 px; uniform float first;
vec3 s(vec2 d) { return texture(src, uv + d * px).rgb; }
void main() {
  // 4 bilinear taps, plus the centre once it's small: wide and flicker-free for few reads.
  vec3 c = s(vec2(-1, -1)) + s(vec2(1, -1)) + s(vec2(-1, 1)) + s(vec2(1, 1));
  c = first > 0.5 ? c * 0.25 : (c + s(vec2(0)) * 4.0) * 0.125;
  if (first > 0.5) {
    float l = max(c.r, max(c.g, c.b));
    c *= max(0.0, l - 0.55) / (l + 0.35);
  }
  o = vec4(c, 1);
}`;

const UP = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D src; uniform vec2 px; uniform float gain;
vec3 s(vec2 d) { return texture(src, uv + d * px).rgb; }
void main() {
  vec3 c = s(vec2(-1, 0)) + s(vec2(1, 0)) + s(vec2(0, -1)) + s(vec2(0, 1));
  c += (s(vec2(-.7, -.7)) + s(vec2(.7, -.7)) + s(vec2(-.7, .7)) + s(vec2(.7, .7))) * 2.0;
  o = vec4(c / 12.0 * gain, 1);
}`;

/** Smears the bright parts of the picture away from a light, one pass wide, one fine. */
const RAYS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D src; uniform vec2 light; uniform float reach, first;
void main() {
  vec2 d = (light - uv) * reach / 12.0;
  // Starting each pixel at a slightly different spot hides the steps.
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 p = uv + d * n * first;
  vec3 c = vec3(0);
  float w = 1.0, sum = 0.0;
  for (int i = 0; i < 12; i++) {
    c += texture(src, p).rgb * w;
    sum += w;
    w *= 0.90;
    p += d;
  }
  o = vec4(c / sum, 1);
}`;

const FINAL = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D scene, glow, surf, shafts;
uniform vec2 view, offset;
uniform vec2 px;
uniform float rest, time, haze, mirage, bloom, exposure, rays, sharp, saturation, contrast;
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec2 p = uv * view - offset;
  vec4 s = texture(surf, vec2(p.x / view.x, 0.5));
  float above = p.y - rest - s.r;
  // Hot air: strongest just above the surface, fading out with height.
  float k = haze * max(s.b, mirage) * smoothstep(-0.05, 0.35, above) * exp(-above * 0.55);
  vec2 w = vec2(
    sin(p.y * 7.0 - time * 5.0 + sin(p.x * 3.1 + time)) + sin(p.y * 13.0 - time * 8.3 + p.x * 4.0) * 0.5,
    sin(p.x * 6.0 + time * 3.0 + p.y * 5.0) * 0.4);
  vec2 q = uv + w * k * 0.02 / view;
  vec3 c = texture(scene, q).rgb;
  if (sharp > 0.0) {
  // Drawn below the screen's resolution, so sharpen, but never past what the neighbours show.
  vec3 n0 = texture(scene, q + vec2(px.x, 0)).rgb, n1 = texture(scene, q - vec2(px.x, 0)).rgb;
  vec3 n2 = texture(scene, q + vec2(0, px.y)).rgb, n3 = texture(scene, q - vec2(0, px.y)).rgb;
  vec3 lo = min(c, min(min(n0, n1), min(n2, n3))), hi = max(c, max(max(n0, n1), max(n2, n3)));
  c = clamp(c + (c - (n0 + n1 + n2 + n3) * 0.25) * sharp, lo, hi);
  }
  c += texture(glow, uv).rgb * bloom;
  if (rays > 0.0) c += texture(shafts, uv).rgb * rays;
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.75;
  c = pow(aces(c * exposure), vec3(1.0 / 2.2));
  float grey = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(grey), c, saturation);
  c = mix(c, c * c * (3.0 - 2.0 * c), contrast);
  // A little noise hides banding in the dark gradients.
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  o = vec4(c + (n - 0.5) / 255.0, 1);
}`;

const LEVELS = 5;

/** HDR scene target, bloom chain, and the final pass to the canvas. */
export class Post {
  scene!: Target;
  /** Set when the picture will be stretched to fit the screen. */
  sharpen = false;
  private chain: Target[] = [];
  private down;
  private up;
  private rays;
  private shafts: Target[] = [];
  private final;
  private vao: WebGLVertexArrayObject;

  constructor(private gl: GL) {
    this.down = createProgram(gl, FULLSCREEN_VS, DOWN);
    this.up = createProgram(gl, FULLSCREEN_VS, UP);
    this.rays = createProgram(gl, FULLSCREEN_VS, RAYS);
    this.final = createProgram(gl, FULLSCREEN_VS, FINAL);
    this.vao = gl.createVertexArray()!;
  }

  resize(w: number, h: number): void {
    const gl = this.gl;
    deleteTarget(gl, this.scene ?? null);
    this.chain.forEach((t) => deleteTarget(gl, t));
    this.scene = createTarget(gl, w, h);
    this.chain = [];
    this.shafts.forEach((t) => deleteTarget(gl, t));
    this.shafts = [0, 1].map(() => createTarget(gl, Math.max(2, w / 8), Math.max(2, h / 8), undefined, true));
    for (let i = 0; i < LEVELS; i++) {
      const k = 2 ** (i + 1);
      this.chain.push(createTarget(gl, Math.max(2, w / k), Math.max(2, h / k), undefined, true));
    }
  }

  present(
    cw: number, ch: number, settings: PostSettings, surface: { tex: WebGLTexture; rest: number },
    view: { width: number; height: number; offsetX: number; offsetY: number; time: number },
  ): void {
    const { gl, chain, down, up, final } = this;
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);

    gl.useProgram(down.handle);
    let src = this.scene;
    for (let i = 0; i < LEVELS; i++) {
      bindTarget(gl, chain[i]);
      bindTexture(gl, 0, src.tex, down.u.src);
      gl.uniform2f(down.u.px, 1 / src.w, 1 / src.h);
      gl.uniform1f(down.u.first, i === 0 ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      src = chain[i];
    }
    if (settings.rays) this.cast(settings.rays);
    gl.useProgram(up.handle);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = LEVELS - 1; i > 0; i--) {
      bindTarget(gl, chain[i - 1]);
      bindTexture(gl, 0, chain[i].tex, up.u.src);
      gl.uniform2f(up.u.px, 1 / chain[i].w, 1 / chain[i].h);
      gl.uniform1f(up.u.gain, 0.85);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    gl.useProgram(final.handle);
    bindTexture(gl, 0, this.scene.tex, final.u.scene);
    bindTexture(gl, 1, chain[0].tex, final.u.glow);
    bindTexture(gl, 2, surface.tex, final.u.surf);
    bindTexture(gl, 3, this.shafts[1].tex, final.u.shafts);
    gl.uniform2f(final.u.px, 1 / this.scene.w, 1 / this.scene.h);
    gl.uniform1f(final.u.sharp, this.sharpen ? 0.6 : 0);
    gl.uniform1f(final.u.rays, settings.rays?.strength ?? 0);
    gl.uniform1f(final.u.saturation, settings.saturation ?? 1);
    gl.uniform1f(final.u.contrast, (settings.contrast ?? 1) - 1);
    gl.uniform2f(final.u.view, view.width, view.height);
    gl.uniform2f(final.u.offset, view.offsetX, view.offsetY);
    gl.uniform1f(final.u.rest, surface.rest);
    gl.uniform1f(final.u.time, view.time % 600);
    gl.uniform1f(final.u.haze, settings.haze);
    gl.uniform1f(final.u.mirage, settings.mirage ?? 0);
    gl.uniform1f(final.u.bloom, settings.bloom);
    gl.uniform1f(final.u.exposure, settings.exposure);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  /** Two short passes reach as far as one of 144 steps would. */
  private cast(light: { x: number; y: number }): void {
    const { gl, rays, shafts, chain } = this;
    gl.useProgram(rays.handle);
    gl.uniform2f(rays.u.light, light.x, light.y);
    for (let i = 0; i < 2; i++) {
      bindTarget(gl, shafts[i]);
      bindTexture(gl, 0, i === 0 ? chain[2].tex : shafts[0].tex, rays.u.src);
      gl.uniform1f(rays.u.reach, i === 0 ? 0.9 : 0.075);
      gl.uniform1f(rays.u.first, i === 0 ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }
}
