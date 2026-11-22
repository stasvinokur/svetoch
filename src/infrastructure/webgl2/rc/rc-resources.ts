import { LIGHTING_HEIGHT, LIGHTING_WIDTH, VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";
import type { ResourceRegistry } from "../resource-registry";
import { linkProgram } from "../shader-program";
import fullscreen from "../shaders/rc/fullscreen.vert.glsl?raw";
import radiance from "../shaders/rc/radiance.glsl?raw";
import jfa from "../shaders/rc/jfa.glsl?raw";

export interface RcTarget {
  readonly framebuffer: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

export interface RcProgram<Uniform extends string> {
  readonly program: WebGLProgram;
  readonly uniform: Record<Uniform, WebGLUniformLocation>;
}

export class IncompleteFramebuffer extends Error {}

interface CachedProgram {
  readonly resource: RcProgram<string>;
  readonly finish: () => void;
  readonly release: () => void;
}

/** Gameplay variants share a cache for the lifetime of the GL context. */
export class RcProgramCache {
  private readonly programs = new Map<string, CachedProgram>();
  private batch: WebGLProgram[] | null = null;

  constructor(private readonly registry: ResourceRegistry) {}

  submitBatch(submit: () => void): WebGLProgram[] {
    const batch: WebGLProgram[] = [];
    this.batch = batch;
    try {
      submit();
      return batch;
    } finally {
      this.batch = null;
    }
  }

  get<const Uniform extends string>(
    gl: WebGL2RenderingContext, name: string, vertex: string, fragment: string, names: readonly Uniform[],
  ): RcProgram<Uniform> {
    const key = JSON.stringify([name, vertex, fragment, names]);
    let entry = this.programs.get(key);
    if (!entry) {
      const link = this.registry.register({
        create: () => linkProgram(gl, name, vertex, fragment),
        destroy: (link) => link.destroy(),
      });
      const { program, finish } = link.current!;
      const uniform: Record<string, WebGLUniformLocation> = {};
      let ready = false;
      entry = {
        resource: { program, uniform },
        finish: () => {
          if (ready) return;
          finish();
          for (const nameOfUniform of names) {
            const location = gl.getUniformLocation(program, nameOfUniform);
            if (location === null) throw new Error(`${name}: отсутствует uniform ${nameOfUniform}`);
            uniform[nameOfUniform] = location;
          }
          ready = true;
        },
        release: link.release,
      };
      this.programs.set(key, entry);
      this.batch?.push(program);
    }
    if (!this.batch) {
      try {
        entry.finish();
      } catch (error) {
        entry.release();
        this.programs.delete(key);
        throw error;
      }
    }
    return entry.resource;
  }
}

export class RcResources {
  readonly format: number;
  readonly filter: number;
  private readonly header: string;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly registry: ResourceRegistry,
    byteFormat: boolean,
    private readonly jfaScale: number,
    private readonly programs = new RcProgramCache(registry),
  ) {
    this.format = byteFormat ? gl.RGBA8 : gl.RGBA16F;
    this.filter = byteFormat ? gl.NEAREST : gl.LINEAR;
    this.header = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define BYTE_FORMAT ${byteFormat ? 1 : 0}
const vec2 ZONE = vec2(${LIGHTING_WIDTH}.0, ${LIGHTING_HEIGHT}.0);
const vec2 VIEW = vec2(${VIEW_WIDTH}.0, ${VIEW_HEIGHT}.0);
`;
  }

  program<const Uniform extends string>(
    name: string, fragment: string, names: readonly Uniform[], vertex = fullscreen,
  ): RcProgram<Uniform> {
    const scale = fragment.includes("JFA_SCALE") ? `#define JFA_SCALE ${this.jfaScale}\n` : "";
    return this.programs.get(this.gl, name, vertex, this.header + scale + radiance + jfa + fragment, names);
  }

  texture(width: number, height: number, format: number, filter: number = this.gl.NEAREST): WebGLTexture {
    const gl = this.gl;
    return this.registry.register({
      create: () => {
        const texture = gl.createTexture();
        if (!texture) throw new Error("RC: не удалось создать текстуру");
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return texture;
      },
      destroy: (texture) => gl.deleteTexture(texture),
    }).current!;
  }

  buffer(width: number, height: number, filter: number = this.gl.NEAREST, format = this.format): RcTarget {
    return this.target(width, height, [this.texture(width, height, format, filter)]);
  }

  target(width: number, height: number, textures: readonly WebGLTexture[]): RcTarget {
    const gl = this.gl;
    const framebuffer = this.registry.register({
      create: () => {
        const handle = gl.createFramebuffer();
        if (!handle) throw new Error("RC: не удалось создать кадровый буфер");
        gl.bindFramebuffer(gl.FRAMEBUFFER, handle);
        const attachments: number[] = [];
        for (let i = 0; i < textures.length; i++) {
          const slot = gl.COLOR_ATTACHMENT0 + i;
          gl.framebufferTexture2D(gl.FRAMEBUFFER, slot, gl.TEXTURE_2D, textures[i], 0);
          attachments.push(slot);
        }
        gl.drawBuffers(attachments);
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (status !== gl.FRAMEBUFFER_COMPLETE) {
          gl.deleteFramebuffer(handle);
          throw new IncompleteFramebuffer(`RC: кадровый буфер ${width}×${height}, статус 0x${status.toString(16)}`);
        }
        return handle;
      },
      destroy: (handle) => gl.deleteFramebuffer(handle),
    }).current!;
    return { framebuffer, texture: textures[0], width, height };
  }

  instanceBuffer(byteLength: number): WebGLBuffer {
    const gl = this.gl;
    return this.registry.register({
      create: () => {
        const buffer = gl.createBuffer();
        if (!buffer) throw new Error("RC: не удалось создать буфер источников");
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, byteLength, gl.DYNAMIC_DRAW);
        return buffer;
      },
      destroy: (buffer) => gl.deleteBuffer(buffer),
    }).current!;
  }

  vertexArray(instances?: WebGLBuffer): WebGLVertexArrayObject {
    const gl = this.gl;
    return this.registry.register({
      create: () => {
        const vao = gl.createVertexArray();
        if (!vao) throw new Error("RC: не удалось создать массив вершин");
        if (instances) {
          gl.bindVertexArray(vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, instances);
          for (let i = 0; i < 2; i++) {
            gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, 12 * i);
            gl.enableVertexAttribArray(i);
            gl.vertexAttribDivisor(i, 1);
          }
          gl.bindVertexArray(null);
          gl.bindBuffer(gl.ARRAY_BUFFER, null);
        }
        return vao;
      },
      destroy: (vao) => gl.deleteVertexArray(vao),
    }).current!;
  }
}
