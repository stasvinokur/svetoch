import type { RenderFrame } from "@app/dto/render-frame";
import type { Renderer, RendererStateListener } from "@app/ports/renderer";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { Material } from "@domain/engine/world/material";
import type { PixelWorld } from "@domain/engine/world/pixel-world";
import type { GlContext } from "./gl-context";
import { RcPipeline } from "./rc/rc-pipeline";
import { IncompleteFramebuffer } from "./rc/rc-resources";
import { type RegisteredResource, ResourceRegistry } from "./resource-registry";

export class RadianceRenderer implements Renderer {
  private pipeline: RegisteredResource<RcPipeline>;

  constructor(
    private readonly context: GlContext,
    private readonly canvas: HTMLCanvasElement,
    private readonly world: PixelWorld,
    private readonly materials: readonly Material[],
    private readonly emitterCapacity: number,
    private preset: LightingPreset,
    private forceByte: boolean,
    private readonly benchmark: boolean,
  ) {
    this.pipeline = this.registerPipeline();
  }

  get format(): "RGBA8" | "RGBA16F" | null {
    const pipeline = this.pipeline.current;
    return pipeline ? (pipeline.byteFormat ? "RGBA8" : "RGBA16F") : null;
  }

  configure(preset: LightingPreset, forceByte: boolean): void {
    if (preset === this.preset && forceByte === this.forceByte) return;
    const previousPreset = this.preset;
    const previousFormat = this.forceByte;
    this.pipeline.release();
    this.preset = preset;
    this.forceByte = forceByte;
    try {
      this.pipeline = this.registerPipeline();
    } catch (error) {
      this.preset = previousPreset;
      this.forceByte = previousFormat;
      this.pipeline = this.registerPipeline();
      throw error;
    }
  }

  resize(width: number, height: number): void {
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    if (this.context.canRender) this.context.gl.disable(this.context.gl.DITHER);
  }

  onStateChange(listener: RendererStateListener): () => void {
    return this.context.onStateChange(listener);
  }

  render(frame: RenderFrame): void {
    if (this.context.canRender) this.pipeline.current?.render(frame);
  }

  measureBatch(frame: RenderFrame, rcOnly: boolean, repetitions: number): number {
    const pipeline = this.pipeline.current;
    if (!pipeline || !this.context.canRender) throw new Error("RC: контекст WebGL недоступен");
    return pipeline.measureBatch(frame, rcOnly, repetitions);
  }

  private registerPipeline(): RegisteredResource<RcPipeline> {
    return this.context.resources.register({
      create: () => {
        const caps = this.context.capabilities;
        const byte = this.forceByte || !(caps.colorBufferFloat || caps.colorBufferHalfFloat);
        try {
          return this.createPipeline(byte);
        } catch (error) {
          if (byte || !(error instanceof IncompleteFramebuffer)) throw error;
          return this.createPipeline(true);
        }
      },
      destroy: (pipeline) => pipeline.destroy(),
    });
  }

  private createPipeline(byte: boolean): RcPipeline {
    const resources = new ResourceRegistry();
    try {
      return new RcPipeline(this.context.gl, resources, this.world, this.materials,
                            this.emitterCapacity, this.preset, byte, this.benchmark);
    } catch (error) {
      resources.destroy();
      throw error;
    }
  }
}
