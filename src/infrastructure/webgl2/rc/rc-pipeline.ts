import type { RenderFrame } from "@app/dto/render-frame";
import { JFA_JUMPS, type DebugSelection } from "@app/ports/renderer-debug";
import { type CascadeConfig, type CascadeLevel, LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import { SUN_INNER_COSINE, SUN_OUTER_COSINE } from "@domain/engine/lighting/environment";
import type { LinearColor } from "@domain/engine/lighting/color";
import { LIGHTING_HEIGHT, LIGHTING_WIDTH } from "@domain/engine/world/camera";
import { BASE_PASS_NAMES, type GpuPassTimer, PASS_NAMES, SPRITE_PASS } from "../gpu-pass-timer";
import { PassGraph } from "../pass-graph";
import type { ResourceRegistry } from "../resource-registry";
import distanceFragment from "../shaders/rc/distance.frag.glsl?raw";
import jumpFragment from "../shaders/rc/jump.frag.glsl?raw";
import lightFragment from "../shaders/rc/light.frag.glsl?raw";
import lightVertex from "../shaders/rc/light.vert.glsl?raw";
import lightingFragment from "../shaders/rc/lighting.frag.glsl?raw";
import mergeFragment from "../shaders/rc/merge.frag.glsl?raw";
import postFragment from "../shaders/rc/post.frag.glsl?raw";
import sceneFragment from "../shaders/rc/scene.frag.glsl?raw";
import skyShader from "../shaders/rc/sky.glsl?raw";
import seedFragment from "../shaders/rc/seed.frag.glsl?raw";
import syncFragment from "../shaders/rc/sync.frag.glsl?raw";
import march from "../shaders/rc/march.glsl?raw";
import traceFragment from "../shaders/rc/trace.frag.glsl?raw";
import { RcDebugViews } from "./rc-debug-views";
import probeFragment from "../shaders/rc/probe.frag.glsl?raw";
import { PLAYER_PROBE_PIXELS, playerProbeStart, ProbeReadback } from "./probe-readback";
import type { RcSceneResources } from "./rc-scene-resources";
import { RcSprites } from "./rc-sprites";
import { RcResources, type RcProgram, type RcTarget } from "./rc-resources";

interface CascadeTargets {
  readonly level: CascadeLevel;
  readonly trace: RcTarget;
  readonly merged: RcTarget | null;
  phaseX: number;
  phaseY: number;
}

type DebugOutput = Exclude<DebugSelection, { view: "final" }>;

export const PROBE_READBACK_FRAMES = 4;
const SKY_UNIFORMS = ["uSky", "uDirectionalSky", "uZenith", "uSunRadiance", "uSunDirection"] as const;
const OUTDOOR_DEFINE = `#define OUTDOOR_SKY
#define SUN_OUTER ${SUN_OUTER_COSINE}
#define SUN_INNER ${SUN_INNER_COSINE}
`;
const DEFAULT_SKY: LinearColor = { r: 0.010, g: 0.014, b: 0.022 };

export class RcPipeline {
  readonly probe: ProbeReadback | null;
  private readonly sceneGraph: PassGraph;
  private readonly rcGraph: PassGraph;
  private readonly outputGraph: PassGraph;
  private readonly programs;
  private readonly jfaScale: number;
  private debugViews: RcDebugViews | null = null;
  private readonly albedo;
  private readonly geometry;
  private readonly emission;
  private readonly scene;
  private readonly emitters;
  private readonly seedA;
  private readonly seedB;
  private readonly distance;
  private readonly lighting;
  private readonly spriteProgram: ReturnType<typeof RcSprites.program> | null;
  private readonly directions: readonly WebGLTexture[];
  private readonly cascades: readonly CascadeTargets[];
  private readonly upperStart: number;
  private readonly upperPeriod: number;
  private readonly sync;
  private readonly probeStrip;
  private previous: RcTarget;
  private current: RcTarget;
  private historyX = 0;
  private historyY = 0;
  private historyPhaseX = 0;
  private historyPhaseY = 0;
  private historyValid = false;
  private lastLightRevision = -1;
  private lastBounceEnabled = false;
  private frameIndex = 0;
  private probeFrame = 0;
  private activeCount = 0;
  private debugBounce?: boolean;
  private scriptBounce?: boolean;
  private amortize?: boolean;
  private bounceEnabled = false;
  private skyOverride?: LinearColor;
  private jfaStep = -1;
  private refreshCascades = false;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly registry: ResourceRegistry,
    private readonly shared: RcSceneResources,
    preset: LightingPreset,
    private readonly config: CascadeConfig,
    readonly byteFormat: boolean,
    private readonly timing: GpuPassTimer | null,
    private readonly outsideMaterial: number,
    private readonly liquidMaterial?: number,
    readPlayerLight = false,
    probeCapacity = 0,
    private readonly openAir?: number,
    private readonly worldEditsUseLightRevision = false,
  ) {
    this.sceneGraph = new PassGraph(timing ?? undefined);
    this.rcGraph = new PassGraph(timing ?? undefined);
    this.outputGraph = new PassGraph(timing ?? undefined);
    const { jfaScale, upperPeriod } = LIGHTING_PRESETS[preset];
    this.jfaScale = jfaScale;
    this.upperStart = Math.ceil(config.levels.length / 2);
    this.upperPeriod = upperPeriod;
    const resources = new RcResources(gl, registry, byteFormat, jfaScale, shared.programs);
    const sprites = shared.sprites;
    const cave = liquidMaterial !== undefined;
    const caveDefine = cave ? "#define CAVE_MATERIALS\n" : "";
    const outdoor = openAir !== undefined;
    const outdoorDefine = outdoor ? OUTDOOR_DEFINE : "";

    // Validate the mixed MRT before allocating the directional atlases.
    this.albedo = resources.texture(LIGHTING_WIDTH, LIGHTING_HEIGHT, gl.SRGB8_ALPHA8);
    this.geometry = resources.texture(LIGHTING_WIDTH, LIGHTING_HEIGHT, gl.RGBA8);
    this.emission = resources.texture(LIGHTING_WIDTH, LIGHTING_HEIGHT, resources.format);
    this.scene = resources.target(LIGHTING_WIDTH, LIGHTING_HEIGHT, [this.albedo, this.geometry, this.emission]);
    this.emitters = cave ? resources.target(LIGHTING_WIDTH, LIGHTING_HEIGHT, [this.geometry, this.emission]) : this.scene;

    this.seedA = resources.buffer(LIGHTING_WIDTH / jfaScale, LIGHTING_HEIGHT / jfaScale);
    this.seedB = resources.buffer(this.seedA.width, this.seedA.height);
    this.distance = resources.buffer(this.seedA.width, this.seedA.height);
    this.lighting = resources.buffer(LIGHTING_WIDTH, LIGHTING_HEIGHT, resources.filter);
    this.cascades = this.config.levels.map((level, index) => ({
      level,
      trace: resources.buffer(level.traceWidth, level.traceHeight),
      merged: index === 0 ? null : resources.buffer(level.mergeWidth, level.mergeHeight, resources.filter),
      phaseX: 0,
      phaseY: 0,
    }));

    const base = this.config.levels[0];
    const meanTexture = () => resources.texture(base.columns, base.rows, resources.format, resources.filter);
    this.directions = sprites ? [meanTexture(), meanTexture(), meanTexture()] : [];
    this.previous = resources.target(base.columns, base.rows, [meanTexture(), ...this.directions]);
    this.current = resources.target(base.columns, base.rows, [meanTexture(), ...this.directions]);
    const zero = new Float32Array(4);
    gl.clearBufferfv(gl.COLOR, 0, zero);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.previous.framebuffer);
    gl.clearBufferfv(gl.COLOR, 0, zero);

    const mergeUniforms = ["uNear", "uFar", "uGrid", "uFarGrid", "uRaySide", "uHasFar", "uFarOffset"] as const;
    const worldUniforms = ["uWorld", "uPalette", "uZoneOrigin"] as const;
    this.programs = {
      scene: resources.program("scene_mrt", caveDefine + outdoorDefine + sceneFragment, [
        ...worldUniforms, "uOutside", ...(outdoor ? ["uOpenAir"] as const : []), ...(cave ? ["uLiquid", "uTime"] as const : []),
      ]),
      light: resources.program("emissive_add", caveDefine + outdoorDefine + lightFragment, [
        "uZone", ...(cave ? worldUniforms : []), ...(cave && outdoor ? ["uOpenAir"] as const : []),
      ], lightVertex),
      seed: resources.program("jfa_seed", seedFragment, ["uGeometry"]),
      jump: resources.program("jfa_jump", jumpFragment, ["uSeeds", "uJump"]),
      distance: resources.program("jfa_distance", distanceFragment, ["uSeeds", "uGeometry"]),
      trace: resources.program("rc_trace", outdoorDefine + skyShader + march + traceFragment, [
        "uGeometry", "uAlbedo", "uEmission", "uDistance", "uPrevious", "uGrid", "uRaySide",
        "uSpacing", "uBaseSpacing", "uInterval", "uBounce", "uProbePhase", "uHistoryOffset", "uHistoryPhase", ...(outdoor ? SKY_UNIFORMS : ["uSky"] as const),
      ]),
      merge: resources.program("rc_merge", mergeFragment, mergeUniforms),
      mean: sprites
        ? resources.program("irr_mean", "#define KEEP_DIRECTIONS\n" + mergeFragment, mergeUniforms) : null,
      lighting: resources.program("lighting", caveDefine + outdoorDefine + (outdoor ? skyShader : "") + lightingFragment, [
        "uGeometry", "uAlbedo", "uEmission", "uIrradiance", "uDistance", "uSpacing", "uProbePhase",
        ...(cave ? ["uSeeds"] as const : []),
        ...(outdoor ? [...SKY_UNIFORMS, "uSkyView"] as const : []),
      ]),
      post: resources.program("post", postFragment, ["uColor", "uOutput", "uViewOffset"]),
    };
    this.spriteProgram = sprites ? RcSprites.program(resources) : null;
    this.sync = {
      program: resources.program("sync", syncFragment, ["uIrradiance"]),
      target: resources.buffer(1, 1, gl.NEAREST, gl.RGBA8),
      pixel: new Uint8Array(4),
    };
    this.probeStrip = probeCapacity ? {
      target: resources.buffer(PLAYER_PROBE_PIXELS + probeCapacity, 1),
      program: resources.program("probe_gather", `#define MAX_POINTS ${probeCapacity}\n` + probeFragment, [
        "uMean", "uDirections0", "uDirections1", "uDirections2", "uGeometry", "uPlayer", "uOrigin", "uPhase",
        "uSpacing", "uPoints[0]",
      ]),
    } : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DITHER);

    this.sceneGraph.add(PASS_NAMES[0], this.drawScene);
    this.sceneGraph.add(PASS_NAMES[1], this.drawLights);
    this.rcGraph.add(PASS_NAMES[2], this.drawSeed);
    this.rcGraph.add(PASS_NAMES[3], this.drawJumps);
    this.rcGraph.add(PASS_NAMES[4], this.drawDistance);
    this.rcGraph.add(PASS_NAMES[5], this.drawTrace);
    this.rcGraph.add(PASS_NAMES[6], this.drawUpperMerge);
    this.rcGraph.add(PASS_NAMES[7], this.drawMean);
    this.outputGraph.add(PASS_NAMES[8], this.drawLighting);
    if (this.spriteProgram) this.outputGraph.add(SPRITE_PASS, this.drawSprites);
    this.outputGraph.add(BASE_PASS_NAMES[9], this.drawPost);
    this.probe = readPlayerLight || probeCapacity ? registry.register({
      create: () => new ProbeReadback(gl, byteFormat, probeCapacity),
      destroy: (probe) => probe.destroy(),
    }).current : null;
  }

  destroy(): void { this.registry.destroy(); }

  prepareDebugViews(): void {
    if (this.debugViews) return;
    this.debugViews = this.registry.register({
      create: () => new RcDebugViews(this.gl, this.config.levels, !!this.spriteProgram, this.byteFormat, this.jfaScale),
      destroy: (views) => views.destroy(),
    }).current!;
  }

  setLightingOptions(debugBounce: boolean | undefined, scriptBounce: boolean | undefined,
    amortize: boolean | undefined, sky: LinearColor | undefined): void {
    if (sky !== this.skyOverride || amortize !== this.amortize) this.invalidateCascades();
    this.debugBounce = debugBounce;
    this.scriptBounce = scriptBounce;
    this.amortize = amortize;
    this.skyOverride = sky;
  }

  invalidateCascades(): void { this.refreshCascades = true; }

  resetLightingHistory(): void {
    this.historyValid = false;
    this.probe?.reset();
  }

  render(frame: RenderFrame, benchmarkIndex?: number, debug?: DebugSelection, timeMs?: number,
    cursorX = -1, cursorY = -1,
  ): void {
    // Copy a completed readback before queuing the new frame's drawing commands.
    if (timeMs !== undefined) this.probe?.poll();
    const zoneMoved = !this.historyValid || frame.zoneX !== this.historyX || frame.zoneY !== this.historyY;
    const bounce = this.bounceEnabled = this.debugBounce ?? this.scriptBounce ?? frame.bounceEnabled;
    // Game terrain animates through the material map. Its explicit edits also bump lightRevision.
    const editedWorld = !this.worldEditsUseLightRevision && this.shared.world.dirty !== null;
    const sceneChanged = zoneMoved || editedWorld || frame.lightRevision !== this.lastLightRevision
      || bounce !== this.lastBounceEnabled || this.refreshCascades;
    this.refreshCascades = false;
    if (zoneMoved) this.updateProbePhases(frame);
    this.activeCount = sceneChanged ? this.cascades.length : this.cascadeCount(benchmarkIndex ?? this.frameIndex);
    this.gl.bindVertexArray(this.shared.vao);
    this.sceneGraph.run(frame);
    this.jfaStep = debug?.view === "jfa" ? debug.step : -1;
    this.rcGraph.run(frame);
    this.jfaStep = -1;
    if (!debug || debug.view === "final") this.outputGraph.run(frame);
    else this.drawDebug(frame, debug);
    const probeIndex = debug?.view === "final" ? debug.probe : debug?.view === "cascade" ? debug.index : undefined;
    if (probeIndex !== undefined && cursorX >= 0 && cursorY >= 0) {
      const cascade = this.cascades[this.validIndex(probeIndex)];
      this.debugViews!.drawRays(frame, cascade.level, cascade.phaseX, cascade.phaseY, cursorX, cursorY,
        this.geometry, this.distance.texture, cascade.trace.texture);
    }
    if (timeMs !== undefined && this.probe) this.sampleProbe(frame, timeMs);

    const previous = this.previous;
    this.previous = this.current;
    this.current = previous;
    this.historyX = frame.zoneX;
    this.historyY = frame.zoneY;
    this.historyPhaseX = this.cascades[0].phaseX;
    this.historyPhaseY = this.cascades[0].phaseY;
    this.historyValid = true;
    this.lastLightRevision = frame.lightRevision;
    this.lastBounceEnabled = bounce;
    this.frameIndex++;
  }

  private sampleProbe(frame: RenderFrame, timeMs: number): void {
    const probe = this.probe!;
    if (this.probeFrame++ % PROBE_READBACK_FRAMES !== 0 || !probe.available
        || !Number.isFinite(frame.probeX) || !Number.isFinite(frame.probeY)) return;
    const { level, phaseX, phaseY } = this.cascades[0];
    // Matches P9: world Y down is also increasing texel Y in the RC targets.
    const x = (frame.probeX - frame.zoneX - phaseX) / level.spacing;
    const y = (frame.probeY - frame.zoneY - phaseY) / level.spacing;
    this.timing?.begin();
    try {
      const strip = this.probeStrip;
      if (!strip) {
        probe.issue(this.current, x, y, frame.probeX, frame.probeY, timeMs);
      } else {
        const gl = this.gl;
        const u = this.use(strip.program, strip.target);
        gl.viewport(0, 0, PLAYER_PROBE_PIXELS + frame.probeCount, 1);
        this.bind(u.uMean, 0, this.current.texture);
        this.bind(u.uDirections0, 1, this.directions[0]);
        this.bind(u.uDirections1, 2, this.directions[1]);
        this.bind(u.uDirections2, 3, this.directions[2]);
        this.bind(u.uGeometry, 4, this.geometry);
        gl.uniform2f(u.uPlayer, playerProbeStart(x, this.current.width), playerProbeStart(y, this.current.height));
        gl.uniform2f(u.uOrigin, frame.zoneX, frame.zoneY);
        gl.uniform2f(u.uPhase, phaseX, phaseY);
        gl.uniform1f(u.uSpacing, level.spacing);
        if (frame.probeCount > 0) gl.uniform3fv(u["uPoints[0]"], frame.probePoints, 0, frame.probeCount * 3);
        this.draw();
        probe.issueStrip(strip.target, frame, timeMs);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      }
    } finally {
      this.timing?.end();
    }
  }

  private validIndex(index: number): number {
    return Number.isInteger(index) ? Math.max(0, Math.min(index, this.cascades.length - 1)) : 0;
  }

  private drawDebug(frame: RenderFrame, debug: DebugOutput): void {
    const views = this.debugViews!;
    switch (debug.view) {
      case "jfa": break; // The selected jump is shown before its target is reused.
      case "scene":
        views.drawScene(debug.layer === "albedo" ? this.albedo : this.emission, debug.layer, frame);
        break;
      case "distance": views.drawDistance(this.distance.texture, frame); break;
      case "normals": views.drawNormals(this.geometry, frame); break;
      case "cascade": {
        const cascade = this.cascades[this.validIndex(debug.index)];
        views.drawCascade(cascade.trace.texture, cascade.level.columns, cascade.level.rows);
        break;
      }
      case "indirect": {
        const index = this.validIndex(debug.index);
        if (index === 0) {
          this.outputGraph.run(frame);
          break;
        }
        const cascade = this.cascades[index];
        const { target, directions } = views.assembleIndirect(index, cascade.merged!.texture, cascade.level.raySide);
        this.lightWith(target.texture, cascade, frame);
        this.drawSpritesWith(frame, directions, cascade);
        this.drawPost(frame);
        break;
      }
    }
  }

  measureRcScene(frame: RenderFrame, repetitions: number): number {
    this.render(frame);
    return this.measureBatch(frame, true, repetitions);
  }

  measureBatch(frame: RenderFrame, rcOnly: boolean, repetitions: number): number {
    this.gl.bindVertexArray(this.shared.vao);
    const texture = rcOnly ? this.current.texture : null;

    // The last live frame (and the full-frame batches) ends with P11 bound.
    this.readSync(texture);
    let start = performance.now();
    this.readSync(texture);
    const baseline = performance.now() - start;
    start = performance.now();
    for (let i = 0; i < repetitions; i++) {
      if (rcOnly) {
        this.activeCount = this.cascadeCount(i);
        this.rcGraph.run(frame);
      } else {
        this.render(frame, i);
      }
    }
    this.readSync(texture);
    const elapsed = performance.now() - start;
    this.checkSync();
    return Math.max(0, elapsed - baseline) / repetitions;
  }

  captureCalibration(frame: RenderFrame, repetitions: number): void {
    for (let i = 0; i < repetitions; i++) {
      this.timing?.beginFrame(0, true);
      try {
        this.render(frame, i);
      } finally {
        this.timing?.endFrame();
      }
    }
  }

  measurePasses(frame: RenderFrame, repetitions: number): Float64Array {
    this.render(frame, 0);
    this.activeCount = this.cascades.length;
    const targets = [
      this.geometry, this.emission, this.seedA.texture, this.seedB.texture, this.distance.texture,
      this.cascades[this.activeCount - 1].trace.texture, this.cascades[1].merged!.texture,
      this.current.texture, this.lighting.texture, null,
    ];
    if (this.spriteProgram) targets.splice(9, 0, this.lighting.texture);
    const samples = new Float64Array(targets.length);
    for (let i = 0; i < samples.length; i++) {
      const graph = i < 2 ? this.sceneGraph : i < 8 ? this.rcGraph : this.outputGraph;
      const index = i < 2 ? i : i < 8 ? i - 2 : i - 8;
      if (i === 3) {
        // JFA ping-pongs through seedA. Restore the same input before each timed run.
        for (let run = 0; run < repetitions; run++) {
          this.drawSeed();
          this.readSync(this.seedA.texture);
          samples[i] += this.measurePassBatch(graph, index, frame, targets[i], 1) / repetitions;
        }
      } else {
        samples[i] = this.measurePassBatch(graph, index, frame, targets[i], repetitions);
      }
    }
    this.checkSync();
    return samples;
  }

  measureSpritePass(frame: RenderFrame, repetitions: number): number | null {
    if (!this.spriteProgram) return null;
    this.gl.bindVertexArray(this.shared.vao);
    const ms = this.measurePassBatch(this.outputGraph, 1, frame, this.lighting.texture, repetitions);
    this.checkSync();
    return ms;
  }

  private measurePassBatch(
    graph: PassGraph, index: number, frame: RenderFrame, target: WebGLTexture | null, repetitions: number,
  ): number {
    this.readSync(target);
    let start = performance.now();
    this.readSync(target);
    const baseline = performance.now() - start;
    start = performance.now();
    for (let run = 0; run < repetitions; run++) graph.runPass(index, frame);
    this.readSync(target);
    return Math.max(0, performance.now() - start - baseline) / repetitions;
  }

  private checkSync(): void {
    const error = this.gl.getError();
    if (this.gl.isContextLost() || error !== this.gl.NO_ERROR) {
      throw new Error(`RC: ошибка sync-замера (0x${error.toString(16)})`);
    }
  }

  private readSync(texture: WebGLTexture | null): void {
    const gl = this.gl;
    const sync = this.sync;
    if (texture) {
      const uniform = this.use(sync.program, sync.target);
      this.bind(uniform.uIrradiance, 0, texture);
      this.draw();
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sync.pixel);
  }

  private cascadeCount(index: number): number {
    const period = this.amortize === undefined ? this.upperPeriod : this.amortize ? 4 : 1;
    return index % period === 0 ? this.cascades.length : this.upperStart;
  }

  private updateProbePhases(frame: RenderFrame): void {
    for (let i = 0; i < this.cascades.length; i++) {
      const cascade = this.cascades[i];
      const spacing = cascade.level.spacing;
      cascade.phaseX = Math.floor(frame.zoneX / spacing) * spacing - frame.zoneX;
      cascade.phaseY = Math.floor(frame.zoneY / spacing) * spacing - frame.zoneY;
    }
  }

  private use<U extends string>(program: RcProgram<U>, target: RcTarget): RcProgram<U>["uniform"] {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.useProgram(program.program);
    return program.uniform;
  }

  private bind(location: WebGLUniformLocation, unit: number, texture: WebGLTexture): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(location, unit);
  }

  private draw(): void {
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  private readonly drawScene = (frame: RenderFrame): void => {
    this.shared.uploadPaletteChanges();
    const dirty = this.shared.world.dirty;
    if (dirty) this.shared.uploadWorld(dirty.left, dirty.top, dirty.right - dirty.left, dirty.bottom - dirty.top);
    const u = this.use(this.programs.scene, this.scene);
    this.bind(u.uWorld, 0, this.shared.worldTexture);
    this.bind(u.uPalette, 1, this.shared.palette);
    this.gl.uniform2i(u.uZoneOrigin, frame.zoneX, frame.zoneY);
    this.gl.uniform1i(u.uOutside, this.outsideMaterial);
    if (this.openAir !== undefined) this.gl.uniform1i(u.uOpenAir, this.openAir);
    if (this.liquidMaterial !== undefined) {
      this.gl.uniform1i(u.uLiquid, this.liquidMaterial);
      this.gl.uniform1f(u.uTime, frame.sceneTime);
    }
    this.draw();
  };

  private readonly drawLights = (frame: RenderFrame): void => {
    const gl = this.gl;
    let offset = 0;
    for (let i = 0; i < frame.emitterCount; i++) {
      const x = frame.emitterX[i] - frame.zoneX;
      const y = frame.emitterY[i] - frame.zoneY;
      const radius = Math.max(3, frame.emitterRadius[i]);
      if (x + radius < 0 || y + radius < 0 || x - radius >= LIGHTING_WIDTH || y - radius >= LIGHTING_HEIGHT) continue;
      const power = frame.emitterPower[i];
      this.shared.lightData[offset++] = x;
      this.shared.lightData[offset++] = y;
      // The GPU instance uses the radius sign to mark a visible disk.
      this.shared.lightData[offset++] = frame.emitterVisibleDisk[i] ? -radius : radius;
      this.shared.lightData[offset++] = frame.emitterR[i] * power;
      this.shared.lightData[offset++] = frame.emitterG[i] * power;
      this.shared.lightData[offset++] = frame.emitterB[i] * power;
    }
    if (offset === 0) return;
    const u = this.use(this.programs.light, this.emitters);
    gl.uniform2f(u.uZone, LIGHTING_WIDTH, LIGHTING_HEIGHT);
    if (this.liquidMaterial !== undefined) {
      this.bind(u.uWorld, 0, this.shared.worldTexture);
      this.bind(u.uPalette, 1, this.shared.palette);
      gl.uniform2i(u.uZoneOrigin, frame.zoneX, frame.zoneY);
      if (this.openAir !== undefined) gl.uniform1i(u.uOpenAir, this.openAir);
    }
    gl.bindVertexArray(this.shared.lightVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.shared.lightBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.shared.lightData, 0, offset);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, offset / 6);
    gl.bindVertexArray(this.shared.vao);
  };

  private readonly drawSeed = (): void => {
    const u = this.use(this.programs.seed, this.seedA);
    this.bind(u.uGeometry, 0, this.geometry);
    this.draw();
  };

  private readonly drawJumps = (frame?: RenderFrame): void => {
    const gl = this.gl;
    let source = this.seedA;
    let target = this.seedB;
    for (let step = 0; step < JFA_JUMPS.length; step++) {
      const u = this.use(this.programs.jump, target);
      this.bind(u.uSeeds, 0, source.texture);
      gl.uniform1i(u.uJump, JFA_JUMPS[step]);
      this.draw();
      if (step === this.jfaStep && frame) this.debugViews!.drawJump(target.texture, frame);
      const swap = source;
      source = target;
      target = swap;
    }
  };

  private readonly drawDistance = (): void => {
    const u = this.use(this.programs.distance, this.distance);
    this.bind(u.uSeeds, 0, this.seedB.texture); // Seven jumps starting from seedA.
    this.bind(u.uGeometry, 1, this.geometry);
    this.draw();
  };

  private readonly drawTrace = (frame: RenderFrame): void => {
    const gl = this.gl;
    for (let i = 0; i < this.activeCount; i++) {
      const { level, trace, phaseX, phaseY } = this.cascades[i];
      const u = this.use(this.programs.trace, trace);
      this.bind(u.uGeometry, 0, this.geometry);
      this.bind(u.uAlbedo, 1, this.albedo);
      this.bind(u.uEmission, 2, this.emission);
      this.bind(u.uDistance, 3, this.distance.texture);
      this.bind(u.uPrevious, 4, this.previous.texture);
      gl.uniform2i(u.uGrid, level.columns, level.rows);
      gl.uniform1i(u.uRaySide, level.raySide);
      gl.uniform1f(u.uSpacing, level.spacing);
      gl.uniform1f(u.uBaseSpacing, this.config.baseSpacing);
      gl.uniform2f(u.uInterval, level.start, level.end);
      gl.uniform1i(u.uBounce, Number(this.bounceEnabled && this.historyValid));
      this.bindSky(u, frame);
      gl.uniform2f(u.uProbePhase, phaseX, phaseY);
      gl.uniform2f(u.uHistoryOffset, frame.zoneX - this.historyX, frame.zoneY - this.historyY);
      gl.uniform2f(u.uHistoryPhase, this.historyPhaseX, this.historyPhaseY);
      this.draw();
    }
  };

  private readonly drawUpperMerge = (): void => {
    for (let i = this.activeCount - 1; i >= 1; i--) this.merge(i, this.cascades[i].merged!);
  };

  private readonly drawMean = (): void => { this.merge(0, this.current); };

  private merge(index: number, target: RcTarget): void {
    const gl = this.gl;
    const near = this.cascades[index];
    const far = this.cascades[index + 1];
    const u = this.use((index === 0 && this.programs.mean) || this.programs.merge, target);
    this.bind(u.uNear, 0, near.trace.texture);
    this.bind(u.uFar, 1, far?.merged?.texture ?? this.previous.texture);
    gl.uniform2i(u.uGrid, near.level.columns, near.level.rows);
    gl.uniform2i(u.uFarGrid, far?.level.columns ?? 1, far?.level.rows ?? 1);
    gl.uniform1i(u.uRaySide, near.level.raySide);
    gl.uniform1i(u.uHasFar, Number(far !== undefined));
    gl.uniform2f(u.uFarOffset,
      far ? (near.phaseX - far.phaseX) / far.level.spacing : 0,
      far ? (near.phaseY - far.phaseY) / far.level.spacing : 0);
    this.draw();
  }

  private bindSky(u: Record<typeof SKY_UNIFORMS[number], WebGLUniformLocation>, frame: RenderFrame): void {
    const gl = this.gl;
    const environment = this.skyOverride ? undefined : frame.environment;
    const sky = this.skyOverride ?? environment?.horizon ?? DEFAULT_SKY;
    gl.uniform3f(u.uSky, sky.r, sky.g, sky.b);
    if (this.openAir === undefined) return;
    gl.uniform1i(u.uDirectionalSky, Number(environment !== undefined));
    if (!environment) return;
    const { zenith, sun, sunAngle } = environment;
    gl.uniform3f(u.uZenith, zenith.r, zenith.g, zenith.b);
    gl.uniform3f(u.uSunRadiance, sun.r, sun.g, sun.b);
    gl.uniform2f(u.uSunDirection, Math.cos(sunAngle), -Math.sin(sunAngle));
  }

  private readonly drawLighting = (frame: RenderFrame): void => {
    this.lightWith(this.current.texture, this.cascades[0], frame);
  };

  private lightWith(irradiance: WebGLTexture, cascade: CascadeTargets, frame: RenderFrame): void {
    const u = this.use(this.programs.lighting, this.lighting);
    this.bind(u.uGeometry, 0, this.geometry);
    this.bind(u.uAlbedo, 1, this.albedo);
    this.bind(u.uEmission, 2, this.emission);
    this.bind(u.uIrradiance, 3, irradiance);
    this.bind(u.uDistance, 4, this.distance.texture);
    if (this.liquidMaterial !== undefined) this.bind(u.uSeeds, 5, this.seedB.texture);
    if (this.openAir !== undefined) {
      this.bindSky(u, frame);
      this.gl.uniform3f(u.uSkyView, frame.zoneX, frame.zoneY, frame.cameraPixelX);
    }
    this.gl.uniform1f(u.uSpacing, cascade.level.spacing);
    this.gl.uniform2f(u.uProbePhase, cascade.phaseX, cascade.phaseY);
    this.draw();
  }

  private readonly drawSprites = (frame: RenderFrame): void => {
    this.drawSpritesWith(frame, this.directions, this.cascades[0]);
  };

  private drawSpritesWith(frame: RenderFrame, directions: readonly WebGLTexture[], cascade: CascadeTargets): void {
    if (!this.spriteProgram) return;
    this.shared.sprites!.draw(this.spriteProgram, frame, this.lighting, directions,
      cascade.level.spacing, cascade.phaseX, cascade.phaseY, this.shared.vao);
  }

  private readonly drawPost = (frame: RenderFrame): void => {
    const gl = this.gl;
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const { program, uniform: u } = this.programs.post;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    this.bind(u.uColor, 0, this.lighting.texture);
    gl.uniform2f(u.uOutput, width, height);
    gl.uniform2f(u.uViewOffset,
      frame.cameraPixelX - frame.zoneX + (frame.cameraX - frame.cameraPixelX),
      frame.cameraPixelY - frame.zoneY + (frame.cameraY - frame.cameraPixelY));
    this.draw();
  };
}
