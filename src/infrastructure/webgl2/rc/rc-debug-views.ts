import type { RenderFrame } from "@app/dto/render-frame";
import type { SceneLayer } from "@app/ports/renderer-debug";
import debugFragment from "../shaders/rc/debug.frag.glsl?raw";
import type { RcResources } from "./rc-resources";

const ALBEDO = 0;
const EMISSION = 1;
const DISTANCE = 2;
const CASCADE = 3;

export class RcDebugViews {
  private readonly shader;

  constructor(private readonly gl: WebGL2RenderingContext, resources: RcResources) {
    this.shader = resources.program("rc_debug", debugFragment, [
      "uTexture", "uOutput", "uViewOffset", "uMode", "uGrid",
    ]);
  }

  drawScene(texture: WebGLTexture, layer: SceneLayer, frame: RenderFrame): void {
    this.draw(texture, layer === "albedo" ? ALBEDO : EMISSION, frame);
  }

  drawDistance(texture: WebGLTexture, frame: RenderFrame): void {
    this.draw(texture, DISTANCE, frame);
  }

  drawCascade(texture: WebGLTexture, columns: number, rows: number): void {
    this.draw(texture, CASCADE, undefined, columns, rows);
  }

  private draw(texture: WebGLTexture, mode: number, frame?: RenderFrame, columns = 1, rows = 1): void {
    const gl = this.gl;
    const { program, uniform: u } = this.shader;
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(u.uTexture, 0);
    gl.uniform2f(u.uOutput, width, height);
    gl.uniform2f(u.uViewOffset, frame ? frame.cameraX - frame.zoneX : 0, frame ? frame.cameraY - frame.zoneY : 0);
    gl.uniform1i(u.uMode, mode);
    gl.uniform2f(u.uGrid, columns, rows);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
