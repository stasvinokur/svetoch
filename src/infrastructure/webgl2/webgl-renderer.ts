import type { RenderFrame } from "@app/dto/render-frame";
import type { Renderer, RendererStateListener } from "@app/ports/renderer";
import type { GlContext } from "./gl-context";
import { PassGraph } from "./pass-graph";
import type { ResourceHandle } from "./resource-registry";
import { createProgram } from "./shader-program";
import fragmentSource from "./shaders/sprites.frag.glsl?raw";
import vertexSource from "./shaders/sprites.vert.glsl?raw";

const FLOATS_PER_INSTANCE = 8;
const INSTANCE_STRIDE = FLOATS_PER_INSTANCE * Float32Array.BYTES_PER_ELEMENT;
const QUAD_CORNERS = new Float32Array([0, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1]);

interface SpriteProgram {
  program: WebGLProgram;
  camera: WebGLUniformLocation;
  resolution: WebGLUniformLocation;
}

export class WebglRenderer implements Renderer {
  private readonly instances: Float32Array;
  private readonly program: ResourceHandle<SpriteProgram>;
  private readonly buffer: ResourceHandle<WebGLBuffer>;
  private readonly vertexArray: ResourceHandle<WebGLVertexArrayObject>;
  private readonly graph = new PassGraph();

  constructor(
    private readonly context: GlContext,
    private readonly canvas: HTMLCanvasElement,
    private readonly capacity: number,
  ) {
    this.instances = new Float32Array(capacity * FLOATS_PER_INSTANCE);
    const gl = context.gl;
    const registry = context.resources;

    this.program = registry.register({
      create: () => {
        const program = createProgram(gl, "sprites", vertexSource, fragmentSource);
        const camera = gl.getUniformLocation(program, "uCamera");
        const resolution = gl.getUniformLocation(program, "uResolution");
        if (!camera || !resolution) {
          gl.deleteProgram(program);
          throw new Error("sprites: не найдены uniform-переменные камеры и разрешения");
        }
        return { program, camera, resolution };
      },
      destroy: (resource) => gl.deleteProgram(resource.program),
    });

    this.buffer = registry.register({
      create: () => {
        const buffer = gl.createBuffer();
        if (!buffer) throw new Error("sprites: не удалось создать буфер экземпляров");
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, this.instances.byteLength, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        return buffer;
      },
      destroy: (buffer) => gl.deleteBuffer(buffer),
    });

    const quadBuffer = registry.register({
      create: () => {
        const buffer = gl.createBuffer();
        if (!buffer) throw new Error("sprites: не удалось создать буфер вершин");
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, QUAD_CORNERS, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        return buffer;
      },
      destroy: (buffer) => gl.deleteBuffer(buffer),
    });

    this.vertexArray = registry.register({
      create: () => {
        const vertexArray = gl.createVertexArray();
        if (!vertexArray) throw new Error("sprites: не удалось создать массив вершин");
        gl.bindVertexArray(vertexArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer.current);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, INSTANCE_STRIDE, 0);
        gl.vertexAttribDivisor(0, 1);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, INSTANCE_STRIDE, 4 * Float32Array.BYTES_PER_ELEMENT);
        gl.vertexAttribDivisor(1, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer.current);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        return vertexArray;
      },
      destroy: (vertexArray) => gl.deleteVertexArray(vertexArray),
    });

    this.graph.add("sprites", this.drawSprites);
  }

  resize(width: number, height: number): void {
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  onStateChange(listener: RendererStateListener): () => void {
    return this.context.onStateChange(listener);
  }

  render(frame: RenderFrame): void {
    if (this.context.canRender) this.graph.run(frame);
  }

  private readonly drawSprites = (frame: RenderFrame): void => {
    const gl = this.context.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.035, 0.048, 0.077, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const count = this.writeInstances(frame);
    const program = this.program.current;
    if (count === 0 || !program) return;

    gl.useProgram(program.program);
    gl.uniform2f(program.camera, frame.cameraX, frame.cameraY);
    gl.uniform2f(program.resolution, this.canvas.width, this.canvas.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vertexArray.current);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer.current);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.instances, 0, count * FLOATS_PER_INSTANCE);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    gl.bindVertexArray(null);
  };

  private writeInstances(frame: RenderFrame): number {
    const spriteCount = Math.min(frame.spriteCount, this.capacity);
    let offset = 0;
    for (let index = 0; index < spriteCount; index++) {
      const color = frame.spriteColor[index];
      this.instances[offset++] = frame.spriteX[index];
      this.instances[offset++] = frame.spriteY[index];
      this.instances[offset++] = frame.spriteWidth[index];
      this.instances[offset++] = frame.spriteHeight[index];
      this.instances[offset++] = (color >>> 24) / 255;
      this.instances[offset++] = ((color >>> 16) & 255) / 255;
      this.instances[offset++] = ((color >>> 8) & 255) / 255;
      this.instances[offset++] = (color & 255) / 255;
    }

    const emitterCount = Math.min(frame.emitterCount, this.capacity - spriteCount);
    for (let index = 0; index < emitterCount; index++) {
      // The preview shows each emitter's colored core ahead of the lighting passes.
      const radius = frame.emitterRadius[index];
      const power = frame.emitterPower[index];
      this.instances[offset++] = frame.emitterX[index] - radius;
      this.instances[offset++] = frame.emitterY[index] - radius;
      this.instances[offset++] = radius * 2;
      this.instances[offset++] = radius * 2;
      this.instances[offset++] = frame.emitterR[index] * power;
      this.instances[offset++] = frame.emitterG[index] * power;
      this.instances[offset++] = frame.emitterB[index] * power;
      this.instances[offset++] = 1;
    }

    return spriteCount + emitterCount;
  }
}
