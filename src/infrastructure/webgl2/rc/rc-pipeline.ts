import type { RenderFrame } from "@app/dto/render-frame";
import type { DebugSelection } from "@app/ports/renderer-debug";
import { type CascadeConfig, type CascadeLevel, LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import { LIGHTING_HEIGHT, LIGHTING_WIDTH } from "@domain/engine/world/camera";
import type { Material } from "@domain/engine/world/material";
import type { PixelWorld } from "@domain/engine/world/pixel-world";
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
import seedFragment from "../shaders/rc/seed.frag.glsl?raw";
import syncFragment from "../shaders/rc/sync.frag.glsl?raw";
import traceFragment from "../shaders/rc/trace.frag.glsl?raw";
import { RcDebugViews } from "./rc-debug-views";
import probeFragment from "../shaders/rc/probe.frag.glsl?raw";
import { PLAYER_PROBE_PIXELS, playerProbeStart, ProbeReadback } from "./probe-readback";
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

export class RcPipeline {
  readonly probe: ProbeReadback | null;
  private readonly sceneGraph: PassGraph;
  private readonly rcGraph: PassGraph;
  private readonly outputGraph: PassGraph;
  private readonly programs;
  private readonly resources: RcResources;
  private debugViews: RcDebugViews | null = null;
  private readonly worldTexture;
  private readonly palette;
  private readonly albedo;
  private readonly geometry;
  private readonly emission;
  private readonly scene;
  private readonly emitters;
  private readonly seedA;
  private readonly seedB;
  private readonly distance;
  private readonly lighting;
  private readonly sprites: RcSprites | null;
  private readonly directions: readonly WebGLTexture[];
  private readonly cascades: readonly CascadeTargets[];
  private readonly upperStart: number;
  private readonly upperPeriod: number;
  private readonly vao;
  private readonly lightVao;
  private readonly lightBuffer;
  private readonly lightData: Float32Array;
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

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly registry: ResourceRegistry,
    private readonly world: PixelWorld,
    materials: readonly Material[],
    emitterCapacity: number,
    preset: LightingPreset,
    private readonly config: CascadeConfig,
    readonly byteFormat: boolean,
    private readonly timing: GpuPassTimer | null,
    private readonly outsideMaterial: number,
    spriteCapacity: number,
    private readonly liquidMaterial?: number,
    readPlayerLight = false,
    probeCapacity = 0,
  ) {
    this.sceneGraph = new PassGraph(timing ?? undefined);
    this.rcGraph = new PassGraph(timing ?? undefined);
    this.outputGraph = new PassGraph(timing ?? undefined);
    const { jfaScale, upperPeriod } = LIGHTING_PRESETS[preset];
    this.upperStart = Math.ceil(config.levels.length / 2);
    this.upperPeriod = upperPeriod;
    const resources = this.resources = new RcResources(gl, registry, byteFormat, jfaScale);
    const cave = liquidMaterial !== undefined;
    const caveDefine = cave ? "#define CAVE_MATERIALS\n" : "";

    // Validate the mixed MRT before allocating the directional atlases.
    this.albedo = resources.texture(LIGHTING_WIDTH, LIGHTING_HEIGHT, gl.SRGB8_ALPHA8);
    this.geometry = resources.texture(LIGHTING_WIDTH, LIGHTING_HEIGHT, gl.RGBA8);
    this.emission = resources.texture(LIGHTING_WIDTH, LIGHTING_HEIGHT, resources.format);
    this.scene = resources.target(LIGHTING_WIDTH, LIGHTING_HEIGHT, [this.albedo, this.geometry, this.emission]);
    this.emitters = cave ? resources.target(LIGHTING_WIDTH, LIGHTING_HEIGHT, [this.geometry, this.emission]) : this.scene;

    this.worldTexture = resources.texture(world.width, world.height, gl.R8);
    this.uploadWorld(0, 0, world.width, world.height);
    this.palette = resources.texture(materials.length, 2, gl.RGBA32F);
    const palette = new Float32Array(materials.length * 8);
    for (let i = 0; i < materials.length; i++) {
      const { albedo, emissive, bounce, occluder } = materials[i];
      palette.set([albedo.r, albedo.g, albedo.b, Math.max(0, Math.min(0.7, bounce))], i * 4);
      palette.set([emissive.r, emissive.g, emissive.b, Number(occluder)], (materials.length + i) * 4);
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, materials.length, 2, gl.RGBA, gl.FLOAT, palette);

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
    this.directions = spriteCapacity ? [meanTexture(), meanTexture(), meanTexture()] : [];
    this.previous = resources.target(base.columns, base.rows, [meanTexture(), ...this.directions]);
    this.current = resources.target(base.columns, base.rows, [meanTexture(), ...this.directions]);
    const zero = new Float32Array(4);
    gl.clearBufferfv(gl.COLOR, 0, zero);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.previous.framebuffer);
    gl.clearBufferfv(gl.COLOR, 0, zero);

    const mergeUniforms = ["uNear", "uFar", "uGrid", "uFarGrid", "uRaySide", "uHasFar", "uFarOffset"] as const;
    const worldUniforms = ["uWorld", "uPalette", "uZoneOrigin"] as const;
    this.programs = {
      scene: resources.program("scene_mrt", caveDefine + sceneFragment, [
        ...worldUniforms, "uOutside", ...(cave ? ["uLiquid", "uTime"] as const : []),
      ]),
      light: resources.program("emissive_add", caveDefine + lightFragment, [
        "uZone", ...(cave ? worldUniforms : []),
      ], lightVertex),
      seed: resources.program("jfa_seed", seedFragment, ["uGeometry"]),
      jump: resources.program("jfa_jump", jumpFragment, ["uSeeds", "uJump"]),
      distance: resources.program("jfa_distance", distanceFragment, ["uSeeds", "uGeometry"]),
      trace: resources.program("rc_trace", traceFragment, [
        "uGeometry", "uAlbedo", "uEmission", "uDistance", "uPrevious", "uGrid", "uRaySide",
        "uSpacing", "uBaseSpacing", "uInterval", "uBounce", "uProbePhase", "uHistoryOffset", "uHistoryPhase",
      ]),
      merge: resources.program("rc_merge", mergeFragment, mergeUniforms),
      mean: spriteCapacity
        ? resources.program("irr_mean", "#define KEEP_DIRECTIONS\n" + mergeFragment, mergeUniforms) : null,
      lighting: resources.program("lighting", caveDefine + lightingFragment, [
        "uGeometry", "uAlbedo", "uEmission", "uIrradiance", "uDistance", "uSpacing", "uProbePhase",
        ...(cave ? ["uSeeds"] as const : []),
      ]),
      post: resources.program("post", postFragment, ["uColor", "uOutput", "uViewOffset"]),
    };
    this.lightData = new Float32Array(emitterCapacity * 6);
    this.lightBuffer = resources.instanceBuffer(this.lightData.byteLength);
    this.vao = resources.vertexArray();
    this.lightVao = resources.vertexArray(this.lightBuffer);
    this.sprites = spriteCapacity ? new RcSprites(gl, resources, spriteCapacity) : null;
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
    if (this.sprites) this.outputGraph.add(SPRITE_PASS, this.drawSprites);
    this.outputGraph.add(BASE_PASS_NAMES[9], this.drawPost);
    this.probe = readPlayerLight || probeCapacity ? registry.register({
      create: () => new ProbeReadback(gl, byteFormat, probeCapacity),
      destroy: (probe) => probe.destroy(),
    }).current : null;
  }

  destroy(): void { this.registry.destroy(); }

  prepareDebugViews(): void {
    this.debugViews ??= new RcDebugViews(this.gl, this.resources);
  }

  resetLightingHistory(): void {
    this.historyValid = false;
    this.probe?.reset();
  }

  render(frame: RenderFrame, benchmarkIndex?: number, debug?: DebugOutput, timeMs?: number): void {
    // Copy a completed readback before queuing the new frame's drawing commands.
    if (timeMs !== undefined) this.probe?.poll();
    const zoneMoved = !this.historyValid || frame.zoneX !== this.historyX || frame.zoneY !== this.historyY;
    const sceneChanged = zoneMoved || this.world.dirty !== null || frame.lightRevision !== this.lastLightRevision
      || frame.bounceEnabled !== this.lastBounceEnabled;
    if (zoneMoved) this.updateProbePhases(frame);
    this.activeCount = sceneChanged ? this.cascades.length : this.cascadeCount(benchmarkIndex ?? this.frameIndex);
    this.gl.bindVertexArray(this.vao);
    this.sceneGraph.run(frame);
    this.rcGraph.run(frame);
    if (debug) {
      this.outputGraph.runBeforeLast(frame);
      this.drawDebug(frame, debug);
    } else {
      this.outputGraph.run(frame);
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
    this.lastBounceEnabled = frame.bounceEnabled;
    this.frameIndex++;
  }

  private sampleProbe(frame: RenderFrame, timeMs: number): void {
    const probe = this.probe!;
    if (this.probeFrame++ % 4 !== 0 || !probe.available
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

  private drawDebug(frame: RenderFrame, debug: DebugOutput): void {
    const views = this.debugViews!;
    if (debug.view === "scene") {
      views.drawScene(debug.layer === "albedo" ? this.albedo : this.emission, debug.layer, frame);
    } else if (debug.view === "distance") {
      views.drawDistance(this.distance.texture, frame);
    } else {
      const index = Number.isInteger(debug.index) ? Math.max(0, Math.min(debug.index, this.cascades.length - 1)) : 0;
      const cascade = this.cascades[index];
      views.drawCascade(cascade.trace.texture, cascade.level.columns, cascade.level.rows);
    }
  }

  measureBatch(frame: RenderFrame, rcOnly: boolean, repetitions: number): number {
    this.gl.bindVertexArray(this.vao);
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
    if (this.sprites) targets.splice(9, 0, this.lighting.texture);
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
    if (!this.sprites) return null;
    this.gl.bindVertexArray(this.vao);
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
    return index % this.upperPeriod === 0 ? this.cascades.length : this.upperStart;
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

  private uploadWorld(left: number, top: number, width: number, height: number): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.worldTexture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, this.world.width);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, width, height, gl.RED, gl.UNSIGNED_BYTE,
                     this.world.pixels, top * this.world.width + left);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    this.world.clearDirty();
  }

  private readonly drawScene = (frame: RenderFrame): void => {
    const dirty = this.world.dirty;
    if (dirty) this.uploadWorld(dirty.left, dirty.top, dirty.right - dirty.left, dirty.bottom - dirty.top);
    const u = this.use(this.programs.scene, this.scene);
    this.bind(u.uWorld, 0, this.worldTexture);
    this.bind(u.uPalette, 1, this.palette);
    this.gl.uniform2i(u.uZoneOrigin, frame.zoneX, frame.zoneY);
    this.gl.uniform1i(u.uOutside, this.outsideMaterial);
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
      this.lightData[offset++] = x;
      this.lightData[offset++] = y;
      // The GPU instance uses the radius sign to mark a visible disk.
      this.lightData[offset++] = frame.emitterVisibleDisk[i] ? -radius : radius;
      this.lightData[offset++] = frame.emitterR[i] * power;
      this.lightData[offset++] = frame.emitterG[i] * power;
      this.lightData[offset++] = frame.emitterB[i] * power;
    }
    if (offset === 0) return;
    const u = this.use(this.programs.light, this.emitters);
    gl.uniform2f(u.uZone, LIGHTING_WIDTH, LIGHTING_HEIGHT);
    if (this.liquidMaterial !== undefined) {
      this.bind(u.uWorld, 0, this.worldTexture);
      this.bind(u.uPalette, 1, this.palette);
      gl.uniform2i(u.uZoneOrigin, frame.zoneX, frame.zoneY);
    }
    gl.bindVertexArray(this.lightVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lightBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.lightData, 0, offset);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, offset / 6);
    gl.bindVertexArray(this.vao);
  };

  private readonly drawSeed = (): void => {
    const u = this.use(this.programs.seed, this.seedA);
    this.bind(u.uGeometry, 0, this.geometry);
    this.draw();
  };

  private readonly drawJumps = (): void => {
    const gl = this.gl;
    let source = this.seedA;
    let target = this.seedB;
    for (let jump = 64; jump >= 1; jump /= 2) {
      const u = this.use(this.programs.jump, target);
      this.bind(u.uSeeds, 0, source.texture);
      gl.uniform1i(u.uJump, jump);
      this.draw();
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
      gl.uniform1i(u.uBounce, Number(frame.bounceEnabled && this.historyValid));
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

  private readonly drawLighting = (): void => {
    const u = this.use(this.programs.lighting, this.lighting);
    this.bind(u.uGeometry, 0, this.geometry);
    this.bind(u.uAlbedo, 1, this.albedo);
    this.bind(u.uEmission, 2, this.emission);
    this.bind(u.uIrradiance, 3, this.current.texture);
    this.bind(u.uDistance, 4, this.distance.texture);
    if (this.liquidMaterial !== undefined) this.bind(u.uSeeds, 5, this.seedB.texture);
    this.gl.uniform1f(u.uSpacing, this.config.baseSpacing);
    this.gl.uniform2f(u.uProbePhase, this.cascades[0].phaseX, this.cascades[0].phaseY);
    this.draw();
  };

  private readonly drawSprites = (frame: RenderFrame): void => {
    const base = this.cascades[0];
    this.sprites?.draw(frame, this.lighting, this.directions, this.config.baseSpacing, base.phaseX, base.phaseY, this.vao);
  };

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
