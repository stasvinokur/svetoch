import type { RenderFrame } from "@app/dto/render-frame";
import type { FrameMetrics, TimerReliability } from "@app/ports/frame-metrics";
import type { Renderer, RendererStateListener } from "@app/ports/renderer";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { Material } from "@domain/engine/world/material";
import type { PixelWorld } from "@domain/engine/world/pixel-world";
import type { GlContext } from "./gl-context";
import { BASE_PASS_NAMES, GpuPassTimer, PASS_NAMES } from "./gpu-pass-timer";
import { RcPipeline } from "./rc/rc-pipeline";
import { IncompleteFramebuffer } from "./rc/rc-resources";
import { type RegisteredResource, ResourceRegistry } from "./resource-registry";

export class RadianceRenderer implements Renderer {
  private readonly timer: RegisteredResource<GpuPassTimer>;
  private pipeline: RegisteredResource<RcPipeline>;

  constructor(
    private readonly context: GlContext,
    private readonly canvas: HTMLCanvasElement,
    private readonly world: PixelWorld,
    private readonly materials: readonly Material[],
    private readonly emitterCapacity: number,
    private preset: LightingPreset,
    private forceByte: boolean,
    metrics: FrameMetrics,
    private readonly outsideMaterial = 0,
    private readonly spriteCapacity = 0,
    private readonly liquidMaterial?: number,
  ) {
    this.timer = context.resources.register({
      create: () => new GpuPassTimer(context.gl, context.capabilities.timerQuery, metrics,
        spriteCapacity ? PASS_NAMES.length : BASE_PASS_NAMES.length),
      destroy: (timer) => timer.destroy(),
    });
    this.pipeline = this.registerPipeline();
  }

  get timerReliability(): TimerReliability { return this.timer.current?.reliability ?? "unavailable"; }

  get gpuPasses(): Float64Array | null {
    const timer = this.timer.current;
    return timer?.hasAverages ? timer.averages : null;
  }

  resetGpuSamples(): void { this.timer.current?.resetLiveSamples(); }

  pollTimers(): void {
    if (this.context.canRender) this.timer.current?.poll();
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
    this.resetGpuSamples();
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

  render(frame: RenderFrame, timeMs?: number): void {
    if (!this.context.canRender) return;
    const timer = this.timer.current;
    if (timeMs !== undefined) {
      timer?.poll();
      timer?.beginFrame(timeMs, false);
    }
    try {
      this.pipeline.current?.render(frame);
    } finally {
      if (timeMs !== undefined) timer?.endFrame();
    }
  }

  private get activePipeline(): RcPipeline {
    const pipeline = this.pipeline.current;
    if (!pipeline || !this.context.canRender) throw new Error("RC: контекст WebGL недоступен");
    return pipeline;
  }

  measureBatch(frame: RenderFrame, rcOnly: boolean, repetitions: number): number {
    return this.activePipeline.measureBatch(frame, rcOnly, repetitions);
  }

  validateTimers(frame: RenderFrame, repetitions: number, measuredMs?: number): void {
    const timer = this.timer.current;
    if (!timer?.startCalibration()) return;
    const pipeline = this.activePipeline;
    const syncMs = measuredMs ?? pipeline.measureBatch(frame, false, repetitions);
    timer.finishCalibration(syncMs);
    pipeline.captureCalibration(frame, repetitions);
  }

  measurePasses(frame: RenderFrame, repetitions: number): Float64Array {
    return this.activePipeline.measurePasses(frame, repetitions);
  }

  measureSpritePass(frame: RenderFrame, repetitions: number): number | null {
    return this.activePipeline.measureSpritePass(frame, repetitions);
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
                            this.emitterCapacity, this.preset, byte, this.timer.current, this.outsideMaterial, this.spriteCapacity,
                            this.liquidMaterial);
    } catch (error) {
      resources.destroy();
      throw error;
    }
  }
}
