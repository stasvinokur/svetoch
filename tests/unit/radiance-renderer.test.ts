import { expect, test, vi } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { XRay } from "@app/engine/xray";
import { ZoneScene } from "@app/game/zone-scene";
import type { RendererState } from "@app/ports/renderer";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import { PixelWorld } from "@domain/engine/world/pixel-world";
import { SANDBOX_MATERIALS } from "@domain/game/sandbox-materials";
import { BrowserFrameMetrics } from "@infra/browser/browser-frame-metrics";
import { GlContext } from "@infra/webgl2/gl-context";
import { RadianceRenderer, type RadianceScene } from "@infra/webgl2/radiance-renderer";
import { prepareRcPrograms } from "@infra/webgl2/rc/rc-programs";
import { config, loadMemoryZone, zoneFixture } from "./zone-helpers";

interface FakeProgram { sources: string[] }

class FakeGl {
  readonly liveBuffers = new Set<object>();
  readonly liveTextures = new Set<object>();
  readonly liveFramebuffers = new Set<object>();
  readonly livePrograms = new Set<object>();
  readonly uploads: number[][] = [];
  readonly commands: string[] = [];
  programs = 0;
  draws = 0;
  parallel = false;
  compilationComplete = false;
  completionChecks = 0;
  linkStatusChecks = 0;
  lost = false;
  maxAllocationWidth = Infinity;
  framebuffersBeforeFailure = Infinity;
  rejectDebug = false;
  private rejectedTarget = false;
  private readonly constants = new Map<string, number>();
  private activeProgram: FakeProgram | null = null;

  private readonly handle = () => ({});

  readonly api = new Proxy<Record<string, unknown>>({
    getExtension: (name: string) => this.parallel && name === "KHR_parallel_shader_compile"
      ? { COMPLETION_STATUS_KHR: this.constant("COMPLETION_STATUS_KHR") } : null,
    getParameter: () => 4096,
    getError: () => this.constant("NO_ERROR"),
    isContextLost: () => this.lost,
    createTexture: () => {
      const handle = this.handle();
      this.liveTextures.add(handle);
      return handle;
    },
    texStorage2D: (_target: number, _levels: number, _format: number, width: number) => {
      this.rejectedTarget = width > this.maxAllocationWidth;
    },
    deleteTexture: (handle: object) => this.liveTextures.delete(handle),
    texSubImage2D: (_target: number, _level: number, _x: number, _y: number, width: number, height: number) => {
      this.uploads.push([width, height]);
    },
    createFramebuffer: () => {
      if (this.framebuffersBeforeFailure === 0) return null;
      this.framebuffersBeforeFailure--;
      const handle = this.handle();
      this.liveFramebuffers.add(handle);
      return handle;
    },
    deleteFramebuffer: (handle: object) => this.liveFramebuffers.delete(handle),
    checkFramebufferStatus: () => this.constant(this.rejectedTarget ? "FRAMEBUFFER_UNSUPPORTED" : "FRAMEBUFFER_COMPLETE"),
    createBuffer: () => {
      const handle = this.handle();
      this.liveBuffers.add(handle);
      return handle;
    },
    deleteBuffer: (buffer: object) => this.liveBuffers.delete(buffer),
    createVertexArray: this.handle,
    createShader: () => ({ source: "" }),
    shaderSource: (shader: { source: string }, source: string) => { shader.source = source; },
    getShaderParameter: (shader: { source: string }) => !this.rejectDebug || !shader.source.includes("uMode"),
    getShaderInfoLog: () => "debug unavailable",
    createProgram: () => {
      this.programs++;
      const handle: FakeProgram = { sources: [] };
      this.livePrograms.add(handle);
      return handle;
    },
    deleteProgram: (handle: object) => this.livePrograms.delete(handle),
    attachShader: (program: FakeProgram, shader: { source: string }) => { program.sources.push(shader.source); },
    getProgramParameter: (program: FakeProgram, status: number) => {
      if (status === this.constant("COMPLETION_STATUS_KHR")) {
        this.completionChecks++;
        return this.compilationComplete;
      }
      this.linkStatusChecks++;
      return !this.rejectDebug || !program.sources.some((source) => source.includes("uMode"));
    },
    getUniformLocation: this.handle,
    useProgram: (program: FakeProgram) => { this.activeProgram = program; },
    drawArrays: () => {
      this.draws++;
      const fragment = this.activeProgram?.sources[1] ?? "";
      this.commands.push(fragment.includes("uniform bool uBounce") ? "trace"
        : fragment.includes("uniform int uMode") ? "debug"
        : fragment.includes("uPoints[MAX_POINTS]") ? "probe" : "draw");
    },
    drawArraysInstanced: () => {
      this.commands.push(this.activeProgram?.sources[1]?.includes("uAtlas") ? "sprites" : "lights");
    },
    readPixels: (_x: number, _y: number, width: number, height: number) => {
      this.commands.push(width === 1 && height === 1 ? "sync" : "read-probe");
    },
  }, {
    get: (target, key: string) => target[key] ?? (/^[A-Z_0-9]+$/.test(key) ? this.constant(key) : this.noop),
  }) as unknown as WebGL2RenderingContext;

  private readonly noop = () => {};

  private constant(key: string): number {
    const previous = this.constants.get(key);
    if (previous !== undefined) return previous;
    const value = this.constants.size;
    this.constants.set(key, value);
    return value;
  }

  lose(): void {
    this.lost = true;
    this.liveBuffers.clear();
    this.liveTextures.clear();
    this.liveFramebuffers.clear();
    this.livePrograms.clear();
  }
}

function setup(preset: LightingPreset = "medium", options: Partial<RadianceScene> = {}) {
  const gl = new FakeGl();
  const events = new EventTarget();
  const canvas = Object.assign(events, { getContext: () => gl.api, width: 640, height: 360 }) as unknown as HTMLCanvasElement;
  const context = GlContext.create(canvas)!;
  const scene = {
    world: new PixelWorld(32, 24),
    materials: SANDBOX_MATERIALS,
    emitterCapacity: 8,
    spriteCapacity: 1,
    readPlayerLight: true,
    ...options,
  };
  const renderer = new RadianceRenderer(context, canvas, scene, preset, false, new BrowserFrameMetrics());
  const states: RendererState[] = [];
  renderer.onStateChange((state) => states.push(state));
  return { gl, canvas, context, renderer, states, world: scene.world, scene };
}

test("Potato uploads animated terrain each frame and traces upper cascades every fourth frame", async () => {
  const definition = zoneFixture();
  const { width, height } = definition;
  const zone = await loadMemoryZone({ ...definition, version: 1, materials: "material.png" },
    width, height, new Uint8Array(width * height));
  const game = new ZoneScene(zone, config, null, 0);
  const { gl, renderer, world } = setup("potato", {
    world: zone.world, materials: zone.materials, worldEditsUseLightRevision: true,
    spriteCapacity: game.spriteCapacity, emitterCapacity: game.emitterCapacity,
  });
  const frame = new RenderFrame(game.spriteCapacity, game.emitterCapacity);
  const draws = () => {
    frame.clear();
    game.buildFrame(frame, 1);
    gl.draws = 0;
    renderer.render(frame);
    return gl.draws;
  };
  const full = draws();
  const animated = [];
  for (let i = 1; i <= 8; i++) {
    world.fillRect(5, 5, 1, 1, i % 2);
    animated.push(draws());
    expect(world.dirty).toBeNull();
  }
  const near = animated[0];
  expect(near).toBeLessThan(full);
  expect(animated).toEqual([near, near, near, full, near, near, near, full]);

  game.applyScriptCommand({ type: "fill", x: 6, y: 6, width: 2, height: 2, material: zone.stone });
  expect(draws()).toBe(full);
  expect(draws()).toBe(near);
  game.applyScriptCommand({ type: "dig", x: 7, y: 7, radius: 2 });
  expect(draws()).toBe(full);
  expect(draws()).toBe(full); // The regular fourth-frame update.
  renderer.setMaterial(zone.stone, { r: 1, g: 0, b: 0 }, null);
  expect(draws()).toBe(full);
});

test("Potato traces all cascades in the same frame as a sandbox brush edit", () => {
  const { gl, renderer, world } = setup("potato");
  const frame = new RenderFrame(1, 8);
  renderer.render(frame);
  const full = gl.draws;
  gl.draws = 0;
  renderer.render(frame);
  expect(gl.draws).toBeLessThan(full);
  world.paint(5, 5, 2, 1);
  gl.draws = 0;
  renderer.render(frame);
  expect(gl.draws).toBe(full);
});

test("switching presets reuses the map, sprite atlas and compatible programs", () => {
  const { gl, renderer } = setup();
  const uploads = gl.uploads.slice();
  const programs = gl.programs;
  expect(uploads).toContainEqual([32, 24]);
  expect(uploads).toContainEqual([8, 48]);

  renderer.configure("high", false);
  expect(gl.programs).toBe(programs); // High and Medium share the same JFA scale.
  renderer.configure("low", false);
  expect(gl.programs - programs).toBe(5); // Only the JFA-dependent programs need variants.
  const lowPrograms = gl.programs;
  renderer.configure("medium", false);
  expect(gl.programs).toBe(lowPrograms);
  expect(gl.uploads).toEqual(uploads);
});

test("zone and preset changes warm all cascades, instances and probes before returning", () => {
  const { gl, renderer, scene } = setup("potato", { probeCapacity: 1 });
  const frame = new RenderFrame(1, 8, 1);
  frame.addSprite(4, 8, 8, 16, 0xffffffff, 1);
  const replacement = { ...scene, world: new PixelWorld(32, 24) };
  const programs = gl.programs;
  const checkWarmup = (cascades: number) => {
    expect(gl.commands.filter((command) => command === "trace")).toHaveLength(cascades);
    expect(gl.commands.filter((command) => command !== "draw" && command !== "trace"))
      .toEqual(["lights", "sprites", "probe", "read-probe", "sync"]);
    expect(renderer.readLight(frame.probeX, frame.probeY)).toBeNull();
    gl.commands.length = 0;
  };
  renderer.warmUp(frame);
  checkWarmup(4);
  renderer.replaceScene(replacement, frame);
  checkWarmup(4);
  expect(gl.programs).toBe(programs);
  renderer.render(frame);
  expect(gl.commands.filter((command) => command === "trace")).toHaveLength(4);
  expect(gl.commands).not.toContain("sync");
  gl.commands.length = 0;
  renderer.configure("medium", false, frame);
  checkWarmup(5);
});

test("parallel startup submits the full batch before polling and defers blocking validation", async () => {
  const gl = new FakeGl();
  gl.parallel = true;
  const canvas = Object.assign(new EventTarget(), { getContext: () => gl.api }) as unknown as HTMLCanvasElement;
  const context = GlContext.create(canvas)!;
  let tick: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { tick = callback; });
  try {
    const pending = prepareRcPrograms(context, true);
    const submitted = gl.programs;
    expect(submitted).toBeGreaterThan(10);
    expect(gl.completionChecks).toBe(1);
    expect(gl.linkStatusChecks).toBe(0);
    gl.compilationComplete = true;
    tick!(16);
    const programs = await pending;
    expect(gl.completionChecks).toBe(submitted + 1);
    expect(gl.linkStatusChecks).toBe(0);
    const renderer = new RadianceRenderer(context, canvas, {
      world: new PixelWorld(32, 24), materials: SANDBOX_MATERIALS,
      emitterCapacity: 8, spriteCapacity: 1, liquidMaterial: 2, probeCapacity: 1,
    }, "low", false, new BrowserFrameMetrics(), programs);
    renderer.configure("medium", false);
    expect(gl.programs).toBe(submitted);
    expect(gl.linkStatusChecks).toBeGreaterThan(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("repeatable first-open failures roll back F1 and leave the game rendering", () => {
  const { gl, renderer, states } = setup();
  const xray = new XRay(renderer);
  const frame = new RenderFrame(1, 8);
  const live = [gl.liveTextures, gl.liveFramebuffers, gl.livePrograms, gl.liveBuffers];
  const counts = live.map((handles) => handles.size);
  renderer.render(frame);
  const drawsPerFrame = gl.draws;

  // Fail on the first framebuffer, partway through the graph, then on the first framebuffer again.
  for (const limit of [0, 2, 0]) {
    gl.framebuffersBeforeFailure = limit;
    expect(() => xray.toggle()).toThrow("не удалось создать кадровый буфер");
    expect(xray.isOpen).toBe(false);
    expect(xray.needsAutoSync).toBe(false);
    expect(live.map((handles) => handles.size)).toEqual(counts);
    gl.draws = 0;
    renderer.render(frame);
    expect(gl.draws).toBe(drawsPerFrame);
    expect(states).toEqual(["active"]);
  }

  gl.framebuffersBeforeFailure = Infinity;
  xray.toggle();
  expect(xray.isOpen).toBe(true);
  renderer.render(frame);
  expect(states).toEqual(["active"]);
});

test("a failure creating a debug variant frees the new PBO and keeps rendering the original preset", () => {
  const { gl, renderer, states } = setup();
  renderer.setDebugView({ view: "distance" });
  const buffers = new Set(gl.liveBuffers);
  const textures = new Set(gl.liveTextures);
  gl.rejectDebug = true;

  expect(() => renderer.configure("low", false)).toThrow("debug unavailable");
  expect(gl.liveBuffers).toEqual(buffers);
  expect(gl.liveTextures).toEqual(textures);
  expect(renderer.lightingPreset).toBe("medium");
  renderer.render(new RenderFrame(1, 8));
  expect(gl.draws).toBeGreaterThan(0);
  expect(states).toEqual(["active"]);
});

test.each([false, true])("F1 defers the latest selection until WebGL recovers (closed: %s)", (close) => {
  const { gl, canvas, renderer, states } = setup();
  const xray = new XRay(renderer);
  xray.toggle();
  gl.lose();
  canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  xray.selectView("cascade");
  xray.selectCascade(2);
  xray.selectView("jfa");
  xray.selectJump(3);
  if (close) xray.toggle();
  expect(xray.isOpen).toBe(!close);
  expect(gl.livePrograms.size).toBe(0);

  gl.lost = false;
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  renderer.render(new RenderFrame(1, 8));
  expect(states).toEqual(["active", "suspended", "active"]);
  expect(gl.commands).toContain("trace");
  if (close) expect(gl.commands).not.toContain("debug");
  else {
    // The JFA step is displayed before tracing, a cascade would be displayed afterwards.
    expect(gl.commands).toContain("debug");
    expect(gl.commands.indexOf("debug")).toBeLessThan(gl.commands.indexOf("trace"));
  }
});

test("a restore that cannot allocate High recovers in Potato RGBA8", () => {
  const { gl, canvas, renderer, states } = setup("high");
  gl.lose();
  canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  expect(renderer.format).toBeNull();

  gl.lost = false;
  gl.maxAllocationWidth = 1000;
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  expect(states).toEqual(["active", "suspended", "active"]);
  expect(renderer.lightingPreset).toBe("potato");
  expect(renderer.forcedByte).toBe(true);
  expect(renderer.format).toBe("RGBA8");
  renderer.render(new RenderFrame(1, 8));
  expect(gl.draws).toBeGreaterThan(0);
});

test("a restore that cannot allocate the minimum graph publishes failed and leaves no textures or PBO", () => {
  const { gl, canvas, context, renderer, states } = setup();
  gl.lose();
  canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  gl.lost = false;
  gl.maxAllocationWidth = 32;
  canvas.dispatchEvent(new Event("webglcontextrestored"));

  expect(states).toEqual(["active", "suspended", "failed"]);
  expect(gl.liveBuffers.size).toBe(0);
  expect(gl.liveTextures.size).toBe(0);
  renderer.render(new RenderFrame(1, 8));
  expect(gl.draws).toBe(0);

  gl.maxAllocationWidth = Infinity;
  context.retry();
  expect(states.at(-1)).toBe("active");
  renderer.render(new RenderFrame(1, 8));
  expect(gl.draws).toBeGreaterThan(0);
});
