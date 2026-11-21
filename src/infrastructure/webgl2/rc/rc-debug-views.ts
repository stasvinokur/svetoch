import type { RenderFrame } from "@app/dto/render-frame";
import type { SceneLayer } from "@app/ports/renderer-debug";
import type { CascadeLevel } from "@domain/engine/lighting/cascade-config";
import { LIGHTING_HEIGHT, LIGHTING_WIDTH, VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";
import { ResourceRegistry } from "../resource-registry";
import debugFragment from "../shaders/rc/debug.frag.glsl?raw";
import march from "../shaders/rc/march.glsl?raw";
import probeFragment from "../shaders/rc/debug-probe.frag.glsl?raw";
import raysVertex from "../shaders/rc/debug-rays.vert.glsl?raw";
import raysFragment from "../shaders/rc/debug-rays.frag.glsl?raw";
import meanFragment from "../shaders/rc/debug-mean.frag.glsl?raw";
import { RcResources } from "./rc-resources";

const ALBEDO = 0;
const EMISSION = 1;
const DISTANCE = 2;
const CASCADE = 3;
const JUMP = 4;
const NORMALS = 5;

export class RcDebugViews {
  private readonly registry = new ResourceRegistry();
  private readonly shader;
  private readonly probeShader;
  private readonly raysShader;
  private readonly endpoints;
  private readonly meanShader;
  private readonly indirect;

  constructor(private readonly gl: WebGL2RenderingContext, levels: readonly CascadeLevel[],
    private readonly sprites: boolean, private readonly byteFormat: boolean, jfaScale: number,
  ) {
    const resources = new RcResources(gl, this.registry, byteFormat, jfaScale);
    try {
      this.shader = resources.program("rc_debug", debugFragment, [
        "uTexture", "uOutput", "uViewOffset", "uMode", "uGrid",
      ]);
      this.probeShader = resources.program("rc_debug_probe", march + probeFragment, [
        "uGeometry", "uDistance", "uRaySide", "uSpacing", "uInterval", "uProbePhase", "uProbe",
      ]);
      this.raysShader = resources.program("rc_debug_rays", raysFragment, [
        "uTrace", "uEndpoint", "uGrid", "uProbe", "uRaySide", "uInterval", "uScale", "uOrigin", "uViewOffset",
        "uByte", "uMarkers",
      ], raysVertex);
      const side = levels[levels.length - 1].raySide;
      this.endpoints = resources.buffer(side, side, gl.NEAREST, gl.RGBA8);
      this.meanShader = resources.program("rc_debug_mean", meanFragment, ["uMerged", "uSide", "uDirections"]);
      this.indirect = levels.map(({ columns, rows }, index) => {
        if (index === 0) return null;
        const mean = resources.texture(columns, rows, resources.format, resources.filter);
        const directions = sprites
          ? Array.from({ length: 3 }, () => resources.texture(columns, rows, resources.format, resources.filter))
          : [];
        return { target: resources.target(columns, rows, [mean, ...directions]), directions };
      });
      const error = gl.getError();
      if (error !== gl.NO_ERROR) throw new Error(`RC: ошибка ресурсов рентгена (0x${error.toString(16)})`);
    } catch (error) {
      this.destroy();
      while (!gl.isContextLost() && gl.getError() !== gl.NO_ERROR) {}
      throw error;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  destroy(): void { this.registry.destroy(); }

  drawScene(texture: WebGLTexture, layer: SceneLayer, frame: RenderFrame): void {
    this.draw(texture, layer === "albedo" ? ALBEDO : EMISSION, frame);
  }

  drawDistance(texture: WebGLTexture, frame: RenderFrame): void {
    this.draw(texture, DISTANCE, frame);
  }

  drawJump(texture: WebGLTexture, frame: RenderFrame): void {
    this.draw(texture, JUMP, frame);
  }

  drawNormals(texture: WebGLTexture, frame: RenderFrame): void {
    this.draw(texture, NORMALS, frame);
  }

  drawCascade(texture: WebGLTexture, columns: number, rows: number): void {
    this.draw(texture, CASCADE, undefined, columns, rows);
  }

  assembleIndirect(index: number, merged: WebGLTexture, raySide: number) {
    const gl = this.gl;
    const { program, uniform: u } = this.meanShader;
    const destination = this.indirect[index]!;
    const target = destination.target;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.useProgram(program);
    this.bind(u.uMerged, 0, merged);
    gl.uniform1i(u.uSide, raySide / 2);
    gl.uniform1i(u.uDirections, Number(this.sprites));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return destination;
  }

  drawRays(frame: RenderFrame, level: CascadeLevel, phaseX: number, phaseY: number,
    cursorX: number, cursorY: number, geometry: WebGLTexture, distance: WebGLTexture, trace: WebGLTexture,
  ): void {
    const gl = this.gl;
    const { spacing, columns, rows, raySide, rays, start, end } = level;
    const viewX = frame.cameraX - frame.zoneX, viewY = frame.cameraY - frame.zoneY;
    const x = Math.min(columns - 1, Math.max(0, Math.floor((viewX + cursorX * VIEW_WIDTH - phaseX) / spacing)));
    const y = Math.min(rows - 1, Math.max(0, Math.floor((viewY + cursorY * VIEW_HEIGHT - phaseY) / spacing)));
    const originX = Math.min(LIGHTING_WIDTH - 0.5, Math.max(0, (x + 0.5) * spacing + phaseX));
    const originY = Math.min(LIGHTING_HEIGHT - 0.5, Math.max(0, (y + 0.5) * spacing + phaseY));

    const probe = this.probeShader.uniform;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.endpoints.framebuffer);
    gl.viewport(0, 0, raySide, raySide);
    gl.useProgram(this.probeShader.program);
    this.bind(probe.uGeometry, 0, geometry);
    this.bind(probe.uDistance, 1, distance);
    gl.uniform1i(probe.uRaySide, raySide);
    gl.uniform1f(probe.uSpacing, spacing);
    gl.uniform2f(probe.uInterval, start, end);
    gl.uniform2f(probe.uProbePhase, phaseX, phaseY);
    gl.uniform2i(probe.uProbe, x, y);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const u = this.raysShader.uniform;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(this.raysShader.program);
    this.bind(u.uTrace, 0, trace);
    this.bind(u.uEndpoint, 1, this.endpoints.texture);
    gl.uniform2i(u.uGrid, columns, rows);
    gl.uniform2i(u.uProbe, x, y);
    gl.uniform1i(u.uRaySide, raySide);
    gl.uniform2f(u.uInterval, start, end);
    gl.uniform1f(u.uScale, Math.min(5, 94 / end));
    gl.uniform2f(u.uOrigin, originX, originY);
    gl.uniform2f(u.uViewOffset, viewX, viewY);
    gl.uniform1i(u.uByte, Number(this.byteFormat));
    gl.uniform1i(u.uMarkers, 0);
    gl.drawArrays(gl.LINES, 0, 2 * rays);
    gl.uniform1i(u.uMarkers, 1);
    gl.drawArrays(gl.POINTS, 0, rays);
  }

  private bind(location: WebGLUniformLocation, unit: number, texture: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(location, unit);
  }

  private draw(texture: WebGLTexture, mode: number, frame?: RenderFrame, columns = 1, rows = 1): void {
    const gl = this.gl;
    const { program, uniform: u } = this.shader;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(program);
    this.bind(u.uTexture, 0, texture);
    gl.uniform2f(u.uOutput, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform2f(u.uViewOffset, frame ? frame.cameraX - frame.zoneX : 0, frame ? frame.cameraY - frame.zoneY : 0);
    gl.uniform1i(u.uMode, mode);
    gl.uniform2f(u.uGrid, columns, rows);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
