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
  // 4 bilinear taps plus the centre: a wide, flicker-free kernel for 5 reads.
  vec3 c = s(vec2(0)) * 4.0 + s(vec2(-1, -1)) + s(vec2(1, -1)) + s(vec2(-1, 1)) + s(vec2(1, 1));
  c *= 0.125;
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

const FINAL = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D scene, glow, surf;
uniform vec2 view, offset;
uniform float rest, time, haze, mirage, bloom, exposure;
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
  vec3 c = texture(scene, q).rgb + texture(glow, uv).rgb * bloom;
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.75;
  c = pow(aces(c * exposure), vec3(1.0 / 2.2));
  // A little noise hides banding in the dark gradients.
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  o = vec4(c + (n - 0.5) / 255.0, 1);
}`;

const LEVELS = 5;

/** HDR scene target, bloom chain, and the final pass to the canvas. */
export class Post {
  scene!: Target;
  private chain: Target[] = [];
  private down;
  private up;
  private final;
  private vao: WebGLVertexArrayObject;

  constructor(private gl: GL) {
    this.down = createProgram(gl, FULLSCREEN_VS, DOWN);
    this.up = createProgram(gl, FULLSCREEN_VS, UP);
    this.final = createProgram(gl, FULLSCREEN_VS, FINAL);
    this.vao = gl.createVertexArray()!;
  }

  resize(w: number, h: number): void {
    const gl = this.gl;
    deleteTarget(gl, this.scene ?? null);
    this.chain.forEach((t) => deleteTarget(gl, t));
    this.scene = createTarget(gl, w, h);
    this.chain = [];
    for (let i = 0; i < LEVELS; i++) {
      const k = 2 ** (i + 1);
      this.chain.push(createTarget(gl, Math.max(2, w / k), Math.max(2, h / k)));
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
}
