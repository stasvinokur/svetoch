import type { RenderFrame } from "@app/dto/render-frame";
import spriteFragment from "../shaders/rc/sprite.frag.glsl?raw";
import spriteVertex from "../shaders/rc/sprite.vert.glsl?raw";
import { type RcResources, type RcTarget } from "./rc-resources";

const WIDTH = 8;
const HEIGHT = 16;
const STRIDE = 9;
const HERO = [
  [
    "..222...", ".22122..", ".211222.", ".13331..",
    ".13333..", "..1331..", "..4454..", ".444544.",
    ".344543.", ".344543.", "..4454..", "..4444..",
    "..11.1..", "..11.1..", "..11.11.", "..11.11.",
  ],
  [
    "........", "..222...", ".22122..", ".211222.",
    ".13331..", ".13333..", "..1331..", "..4454..",
    ".344544.", ".344543.", "..4454..", "..4444..",
    ".111.1..", ".11..11.", ".11...1.", ".11...11",
  ],
  [
    "..222...", ".22122..", ".211222.", ".13331..",
    ".13333..", "..1331..", "..44543.", "..44543.",
    ".344544.", ".344544.", "..4454..", "..4444..",
    ".11111..", ".11..11.", ".....11.", "........",
  ],
];

function atlasData(): Uint8Array {
  const data = new Uint8Array(WIDTH * HEIGHT * HERO.length * 4);
  for (let pose = 0; pose < HERO.length; pose++) {
    const rows = HERO[pose];
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        if (rows[y][x] === ".") continue;
        const offset = ((pose * HEIGHT + y) * WIDTH + x) * 4;
        const side = Math.max(-1, Math.min(1, (x - 3.5) / 2.5));
        data[offset] = Math.round(128 + side * 106);
        data[offset + 1] = rows[y - 1]?.[x] === "." || y === 0 ? 66 : rows[y + 1]?.[x] === "." ? 157 : 113;
        data[offset + 2] = Number(rows[y][x]);
        data[offset + 3] = 255;
      }
    }
  }
  return data;
}

export class RcSprites {
  private readonly atlas;
  private readonly instances: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private readonly data: Float32Array;

  static program(resources: RcResources) {
    return resources.program("sprites", spriteFragment, [
      "uAtlas", "uDirections0", "uDirections1", "uDirections2", "uSpacing", "uProbePhase", "uZone",
    ], spriteVertex);
  }

  constructor(private readonly gl: WebGL2RenderingContext, resources: RcResources, capacity: number) {
    this.atlas = resources.texture(WIDTH, HEIGHT * HERO.length, gl.RGBA8);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WIDTH, HEIGHT * HERO.length, gl.RGBA, gl.UNSIGNED_BYTE, atlasData());
    this.data = new Float32Array(capacity * STRIDE);
    this.instances = resources.instanceBuffer(this.data.byteLength);
    this.vao = resources.vertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, STRIDE * 4, 0);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, STRIDE * 4, 16);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, STRIDE * 4, 32);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
  }

  draw(
    shader: ReturnType<typeof RcSprites.program>, frame: RenderFrame, target: RcTarget, directions: readonly WebGLTexture[],
    spacing: number, phaseX: number, phaseY: number, restoreVao: WebGLVertexArrayObject,
  ): void {
    const count = Math.min(frame.spriteCount, this.data.length / STRIDE);
    if (count === 0) return;
    for (let i = 0, at = 0; i < count; i++) {
      const color = frame.spriteColor[i];
      this.data[at++] = frame.spriteX[i] - frame.zoneX;
      this.data[at++] = frame.spriteY[i] - frame.zoneY;
      this.data[at++] = frame.spriteWidth[i];
      this.data[at++] = frame.spriteHeight[i];
      this.data[at++] = (color >>> 24) / 255;
      this.data[at++] = ((color >>> 16) & 255) / 255;
      this.data[at++] = ((color >>> 8) & 255) / 255;
      this.data[at++] = (color & 255) / 255;
      this.data[at++] = frame.spriteFlags[i];
    }
    const gl = this.gl;
    const { program, uniform: u } = shader;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.useProgram(program);
    gl.uniform2f(u.uZone, target.width, target.height);
    gl.uniform1f(u.uSpacing, spacing);
    gl.uniform2f(u.uProbePhase, phaseX, phaseY);
    this.bind(0, u.uAtlas, this.atlas);
    this.bind(1, u.uDirections0, directions[0]);
    this.bind(2, u.uDirections1, directions[1]);
    this.bind(3, u.uDirections2, directions[2]);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, count * STRIDE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(restoreVao);
  }

  private bind(unit: number, uniform: WebGLUniformLocation, texture: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(uniform, unit);
  }
}
