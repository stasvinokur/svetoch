import type { RenderFrame } from "@app/dto/render-frame";
import type { FrameMetrics, TimerReliability } from "@app/ports/frame-metrics";
import type { LightProbe } from "@app/ports/light-probe";
import type { Renderer, RendererStateListener } from "@app/ports/renderer";
import { DEBUG_VIEWS, type DebugSelection, type RendererDebug } from "@app/ports/renderer-debug";
import { CascadeConfig, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { Material } from "@domain/engine/world/material";
import type { PixelWorld } from "@domain/engine/world/pixel-world";
import type { GlContext } from "./gl-context";
import { BASE_PASS_NAMES, GpuPassTimer } from "./gpu-pass-timer";
import { describePasses } from "./rc/benchmark-report";
import { RcPipeline } from "./rc/rc-pipeline";
import { RcSceneResources } from "./rc/rc-scene-resources";
import { IncompleteFramebuffer } from "./rc/rc-resources";
import { type RegisteredResource, ResourceRegistry } from "./resource-registry";

export interface RadianceScene {
  readonly world: PixelWorld;
  readonly materials: readonly Material[];
  readonly emitterCapacity: number;
  readonly outsideMaterial?: number;
  readonly spriteCapacity?: number;
  readonly liquidMaterial?: number;
  readonly readPlayerLight?: boolean;
  readonly probeCapacity?: number;
}

interface ScenePipeline {
  readonly shared: RcSceneResources;
  pipeline: RcPipeline;
}

const MINIMAL_PRESET = "potato";

export class RadianceRenderer implements Renderer, RendererDebug, LightProbe {
  readonly views = DEBUG_VIEWS;
  private readonly timer: RegisteredResource<GpuPassTimer>;
  private resources: RegisteredResource<ScenePipeline> | null = null;
  private cascadeConfig: CascadeConfig;
  private debugView: Exclude<DebugSelection, { view: "final" }> | undefined;
  private syncPasses: Float64Array | null = null;

  constructor(
    private readonly context: GlContext,
    private readonly canvas: HTMLCanvasElement,
    private scene: RadianceScene,
    private preset: LightingPreset,
    private forceByte: boolean,
    metrics: FrameMetrics,
  ) {
    this.cascadeConfig = CascadeConfig.forPreset(preset);
    this.timer = context.resources.register({
      create: () => new GpuPassTimer(context.gl, context.capabilities.timerQuery, metrics,
        BASE_PASS_NAMES.length + Number(!!this.scene.spriteCapacity)
          + Number(!!(this.scene.readPlayerLight || this.scene.probeCapacity))),
      destroy: (timer) => timer.destroy(),
    });
    try {
      this.resources = this.registerScene(scene);
    } catch (error) {
      context.fail(error);
      this.resources = this.registerScene(scene);
    }
  }

  get timerReliability(): TimerReliability { return this.timer.current?.reliability ?? "unavailable"; }

  get forcedByte(): boolean { return this.forceByte; }
  get lightingPreset(): LightingPreset { return this.preset; }
  get cascadeLevels() { return this.cascadeConfig.levels; }

  setDebugView(selection: DebugSelection): void {
    if (selection.view === "final") {
      this.debugView = undefined;
    } else {
      this.pipeline?.prepareDebugViews();
      this.debugView = selection;
    }
  }

  readPassTimings() {
    return describePasses(this.timerReliability === "reliable" ? this.gpuPasses : null,
      this.syncPasses, !!this.scene.spriteCapacity);
  }

  resetSyncTimings(): void { this.syncPasses = null; }

  resetLightingHistory(): void { this.pipeline?.resetLightingHistory(); }

  readLight(x: number, y: number) {
    return this.pipeline?.probe?.readLight(x, y) ?? null;
  }

  readPoints(destination: Float32Array, sceneTime: number): void {
    const probe = this.pipeline?.probe;
    if (probe) probe.readPoints(destination, sceneTime);
    else destination.fill(0);
  }

  replaceScene(scene: RadianceScene): void {
    if (!this.context.canRender) throw new Error("RC: контекст WebGL недоступен");
    const replacement = this.registerScene(scene);
    this.resources?.release();
    this.resources = replacement;
    this.scene = scene;
    this.resetGpuSamples();
    this.resetSyncTimings();
  }

  get gpuPasses(): Float64Array | null {
    const timer = this.timer.current;
    return timer?.hasAverages ? timer.averages : null;
  }

  resetGpuSamples(): void { this.timer.current?.resetLiveSamples(); }

  pollTimers(): void {
    if (this.context.canRender) this.timer.current?.poll();
  }

  get format(): "RGBA8" | "RGBA16F" | null {
    const pipeline = this.pipeline;
    return pipeline ? (pipeline.byteFormat ? "RGBA8" : "RGBA16F") : null;
  }

  configure(preset: LightingPreset, forceByte: boolean): void {
    if (preset === this.preset && forceByte === this.forceByte) return;
    const current = this.resources?.current;
    if (!current || !this.context.canRender) throw new Error("RC: контекст WebGL недоступен");
    const config = preset === this.preset ? this.cascadeConfig : CascadeConfig.forPreset(preset);
    // The old graph remains usable if allocation of the new targets fails.
    const replacement = this.createPipeline(this.scene, current.shared, preset, config, forceByte);
    current.pipeline.destroy();
    current.pipeline = replacement;
    this.preset = preset;
    this.forceByte = forceByte;
    this.cascadeConfig = config;
    this.resetGpuSamples();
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
    const pipeline = this.pipeline;
    if (!pipeline || !this.context.canRender) return;
    const timer = this.timer.current;
    const debugView = this.debugView;
    try {
      if (timeMs !== undefined) {
        timer?.poll();
        // Live queries describe the standard graph, including its P11 pass.
        if (!debugView) timer?.beginFrame(timeMs, false);
      }
      try {
        pipeline.render(frame, undefined, debugView, timeMs);
      } finally {
        if (timeMs !== undefined) timer?.endFrame();
      }
    } catch (error) {
      this.context.fail(error);
    }
  }

  private get pipeline(): RcPipeline | null { return this.resources?.current?.pipeline ?? null; }

  private get activePipeline(): RcPipeline {
    const pipeline = this.pipeline;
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
    return this.syncPasses = this.activePipeline.measurePasses(frame, repetitions);
  }

  measureSpritePass(frame: RenderFrame, repetitions: number): number | null {
    return this.activePipeline.measureSpritePass(frame, repetitions);
  }

  private registerScene(scene: RadianceScene): RegisteredResource<ScenePipeline> {
    return this.context.resources.register({
      create: () => {
        const shared = new RcSceneResources(this.context.gl, scene.world, scene.materials,
          scene.emitterCapacity, scene.spriteCapacity ?? 0);
        try {
          try {
            return { shared, pipeline: this.createPipeline(scene, shared, this.preset, this.cascadeConfig, this.forceByte) };
          } catch (error) {
            // A new scene can fail without interrupting the current one. At startup
            // and restoration there is no working graph to retain.
            if (this.pipeline || (this.preset === MINIMAL_PRESET && this.forceByte)) throw error;
            const config = CascadeConfig.forPreset(MINIMAL_PRESET);
            const pipeline = this.createPipeline(scene, shared, MINIMAL_PRESET, config, true);
            this.preset = MINIMAL_PRESET;
            this.forceByte = true;
            this.cascadeConfig = config;
            return { shared, pipeline };
          }
        } catch (error) {
          shared.destroy();
          throw error;
        }
      },
      destroy: ({ pipeline, shared }) => {
        pipeline.destroy();
        shared.destroy();
      },
    });
  }

  private createPipeline(
    scene: RadianceScene, shared: RcSceneResources, preset: LightingPreset, config: CascadeConfig, forceByte: boolean,
  ): RcPipeline {
    const caps = this.context.capabilities;
    const byte = forceByte || !(caps.colorBufferFloat || caps.colorBufferHalfFloat);
    try {
      return this.buildPipeline(scene, shared, preset, config, byte);
    } catch (error) {
      if (byte || !(error instanceof IncompleteFramebuffer)) throw error;
      return this.buildPipeline(scene, shared, preset, config, true);
    }
  }

  private buildPipeline(
    scene: RadianceScene, shared: RcSceneResources, preset: LightingPreset, config: CascadeConfig, byte: boolean,
  ): RcPipeline {
    const resources = new ResourceRegistry();
    const gl = this.context.gl;
    try {
      const pipeline = new RcPipeline(gl, resources, shared, preset, config, byte, this.timer.current,
        scene.outsideMaterial ?? 0, scene.liquidMaterial, scene.readPlayerLight, scene.probeCapacity);
      if (this.debugView) pipeline.prepareDebugViews();
      const error = gl.getError();
      if (error !== gl.NO_ERROR) throw new Error(`RC: ошибка ресурсов конвейера (0x${error.toString(16)})`);
      return pipeline;
    } catch (error) {
      resources.destroy();
      // Allocation errors belong to the discarded graph.
      while (!gl.isContextLost() && gl.getError() !== gl.NO_ERROR) {}
      throw error;
    }
  }
}
