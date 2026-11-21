import { expect, test } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { XRay } from "@app/engine/xray";
import type { RendererState } from "@app/ports/renderer";
import { PixelWorld } from "@domain/engine/world/pixel-world";
import { SANDBOX_MATERIALS } from "@domain/game/sandbox-materials";
import { BrowserFrameMetrics } from "@infra/browser/browser-frame-metrics";
import { GlContext } from "@infra/webgl2/gl-context";
import { RadianceRenderer } from "@infra/webgl2/radiance-renderer";

class FakeGl {
  readonly liveBuffers = new Set<object>();
  readonly liveTextures = new Set<object>();
  readonly liveFramebuffers = new Set<object>();
  readonly livePrograms = new Set<object>();
  readonly uploads: number[][] = [];
  programs = 0;
  draws = 0;
  lost = false;
  maxAllocationWidth = Infinity;
  framebuffersBeforeFailure = Infinity;
  rejectDebug = false;
  private rejectedTarget = false;
  private readonly constants = new Map<string, number>();

  private readonly handle = () => ({});

  readonly api = new Proxy<Record<string, unknown>>({
    getExtension: () => null,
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
      const handle = this.handle();
      this.livePrograms.add(handle);
      return handle;
    },
    deleteProgram: (handle: object) => this.livePrograms.delete(handle),
    getProgramParameter: () => true,
    getUniformLocation: this.handle,
    drawArrays: () => { this.draws++; },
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

function setup(preset: "high" | "medium" | "low" = "medium") {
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
  };
  const renderer = new RadianceRenderer(context, canvas, scene, preset, false, new BrowserFrameMetrics());
  const states: RendererState[] = [];
  renderer.onStateChange((state) => states.push(state));
  return { gl, canvas, context, renderer, states };
}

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
