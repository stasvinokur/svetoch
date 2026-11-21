import type { LinearColor } from "@domain/engine/lighting/color";
import type { Material } from "@domain/engine/world/material";
import type { PixelWorld } from "@domain/engine/world/pixel-world";
import { ResourceRegistry } from "../resource-registry";
import { RcProgramCache, RcResources } from "./rc-resources";
import { RcSprites } from "./rc-sprites";

/** Resources independent of cascade layout and render target format. */
export class RcSceneResources {
  private readonly registry = new ResourceRegistry();
  readonly programs = new RcProgramCache(this.registry);
  readonly worldTexture: WebGLTexture;
  readonly palette: WebGLTexture;
  readonly sprites: RcSprites | null;
  readonly vao: WebGLVertexArrayObject;
  readonly lightVao: WebGLVertexArrayObject;
  readonly lightBuffer: WebGLBuffer;
  readonly lightData: Float32Array;
  private readonly basePalette: Float32Array;
  private readonly paletteData: Float32Array;
  private paletteDirty = false;

  constructor(
    private readonly gl: WebGL2RenderingContext, readonly world: PixelWorld, materials: readonly Material[],
    emitterCapacity: number, spriteCapacity: number,
  ) {
    const resources = new RcResources(gl, this.registry, false, 1, this.programs);
    try {
      this.worldTexture = resources.texture(world.width, world.height, gl.R8);
      this.uploadWorld(0, 0, world.width, world.height);
      this.palette = resources.texture(materials.length, 2, gl.RGBA32F);
      const palette = this.basePalette = new Float32Array(materials.length * 8);
      for (let i = 0; i < materials.length; i++) {
        const { albedo, emissive, bounce, occluder } = materials[i];
        palette.set([albedo.r, albedo.g, albedo.b, Math.max(0, Math.min(0.7, bounce))], i * 4);
        palette.set([emissive.r, emissive.g, emissive.b, Number(occluder)], (materials.length + i) * 4);
      }
      this.paletteData = new Float32Array(palette);
      this.uploadPalette();
      this.lightData = new Float32Array(emitterCapacity * 6);
      this.lightBuffer = resources.instanceBuffer(this.lightData.byteLength);
      this.vao = resources.vertexArray();
      this.lightVao = resources.vertexArray(this.lightBuffer);
      this.sprites = spriteCapacity ? new RcSprites(gl, resources, spriteCapacity) : null;
      this.checkAllocation();
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  uploadWorld(left: number, top: number, width: number, height: number): void {
    const { gl, world } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.worldTexture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, world.width);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, width, height, gl.RED, gl.UNSIGNED_BYTE,
      world.pixels, top * world.width + left);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    world.clearDirty();
  }

  setMaterial(id: number, color: LinearColor | null, glow: LinearColor | null): void {
    if (color) this.writeColor(id * 4, color);
    if (glow) this.writeColor(this.paletteData.length / 2 + id * 4, glow);
  }

  resetPalette(): void {
    this.paletteData.set(this.basePalette);
    this.paletteDirty = true;
  }

  uploadPaletteChanges(): void {
    if (this.paletteDirty) this.uploadPalette();
  }

  private writeColor(offset: number, color: LinearColor): void {
    const data = this.paletteData;
    data[offset] = color.r;
    data[offset + 1] = color.g;
    data[offset + 2] = color.b;
    this.paletteDirty = true;
  }

  private uploadPalette(): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.palette);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.paletteData.length / 8, 2, gl.RGBA, gl.FLOAT, this.paletteData);
    this.paletteDirty = false;
  }

  private checkAllocation(): void {
    const error = this.gl.getError();
    if (error !== this.gl.NO_ERROR) throw new Error(`RC: ошибка ресурсов сцены (0x${error.toString(16)})`);
  }

  destroy(): void { this.registry.destroy(); }
}
