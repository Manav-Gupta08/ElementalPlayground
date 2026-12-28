import { type GL, type Program, type Target, FULLSCREEN_VS, bindTarget, createProgram, createTarget, deleteTarget } from './gl';
import type { Frame } from './world';

/**
 * Whatever is far behind the letters, drawn at half size and slightly soft,
 * the way a lens would. A quarter of the pixels leaves room for detail up front.
 */
export class Backdrop {
  private program: Program;
  private target: Target | null = null;
  private vao: WebGLVertexArrayObject;

  constructor(private gl: GL, shader: string) {
    this.program = createProgram(gl, FULLSCREEN_VS, shader);
    this.vao = gl.createVertexArray()!;
  }

  /** @param setup sets the shader's uniforms */
  render(f: Frame, setup: (p: Program) => void): WebGLTexture {
    const { gl } = this;
    const w = Math.round(f.target.w / 2);
    const h = Math.round(f.target.h / 2);
    if (this.target?.w !== w || this.target.h !== h) {
      deleteTarget(gl, this.target);
      this.target = createTarget(gl, w, h);
    }
    bindTarget(gl, this.target);
    gl.disable(gl.BLEND);
    gl.useProgram(this.program.handle);
    setup(this.program);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.target.tex;
  }

  dispose(): void {
    deleteTarget(this.gl, this.target);
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteProgram(this.program.handle);
  }
}
