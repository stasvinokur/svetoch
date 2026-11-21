import { RenderFrame } from "@app/dto/render-frame";
import { FrameOrchestrator } from "@app/engine/frame-orchestrator";
import { DemoScene, SCENE_HEIGHT, SCENE_WIDTH } from "@app/game/demo-scene";
import { MAX_EXTRA_LIGHTS, SandboxScene } from "@app/game/sandbox-scene";
import { LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import { FixedStep } from "@domain/engine/sim/fixed-step";
import { SANDBOX_MATERIALS } from "@domain/game/sandbox-materials";
import { formatVersion } from "@domain/game/version";
import { KeyboardPointerInput } from "@infra/browser/keyboard-pointer-input";
import { PerformanceClock } from "@infra/browser/performance-clock";
import { RafScheduler } from "@infra/browser/raf-scheduler";
import { SandboxPointerInput } from "@infra/browser/sandbox-pointer-input";
import { GlContext } from "@infra/webgl2/gl-context";
import { RadianceRenderer } from "@infra/webgl2/radiance-renderer";
import { SyncBenchmark } from "@infra/webgl2/rc/sync-benchmark";
import { WebglRenderer } from "@infra/webgl2/webgl-renderer";
import { DemoScreen } from "@ui/demo-screen";
import { SandboxHud } from "@ui/sandbox-hud";
import { version } from "../package.json";
import "./demo.css";

function readInteger(params: URLSearchParams, key: string, fallback: number, min: number, max: number): number {
  const raw = params.get(key);
  if (raw === null || !/^\d+$/.test(raw)) return fallback;
  const value = Number(raw);
  return value >= min && value <= max ? value : fallback;
}

function readPreset(value: string | null): LightingPreset {
  return value && Object.hasOwn(LIGHTING_PRESETS, value) ? value as LightingPreset : "medium";
}

function startCore(screen: DemoScreen, context: GlContext): void {
  const { canvas } = screen;
  screen.controls.textContent = "A / D или ← / → — ходьба · W, ↑ или пробел — прыжок";
  const frame = new RenderFrame(16, 8);
  const renderer = new WebglRenderer(context, canvas, frame.spriteX.length + frame.emitterX.length);
  renderer.resize(SCENE_WIDTH, SCENE_HEIGHT);
  renderer.onStateChange(screen.onStateChange);
  const scene = new DemoScene(new KeyboardPointerInput(canvas));
  const scheduler = new RafScheduler(new PerformanceClock());
  new FrameOrchestrator(scheduler, new FixedStep(), renderer, frame, scene.simulate, scene.buildFrame).start();
}

function startSandbox(screen: DemoScreen, context: GlContext, params: URLSearchParams): void {
  const { canvas } = screen;
  let preset = readPreset(params.get("preset"));
  let forceByte = params.get("fmt") === "8";
  const seed = readInteger(params, "seed", 20261121, 0, 0xffffffff);
  const extraLights = readInteger(params, "lights", 0, 0, MAX_EXTRA_LIGHTS);
  const bench = params.get("bench") === "sync";
  const scene = new SandboxScene(new SandboxPointerInput(canvas), seed, extraLights);
  const frame = new RenderFrame(0, scene.emitterCapacity);
  const renderer = new RadianceRenderer(context, canvas, scene.world, SANDBOX_MATERIALS,
                                        scene.emitterCapacity, preset, forceByte, bench);
  const hud = new SandboxHud(screen, preset, forceByte);
  const clock = new PerformanceClock();
  const loop = new FrameOrchestrator(new RafScheduler(clock), new FixedStep(), renderer, frame,
                                    scene.simulate, scene.buildFrame, hud.countFrame);
  const benchmark = bench
    ? new SyncBenchmark(renderer, frame, loop, readInteger(params, "k", 20, 1, 100), hud.showBenchmark)
    : null;
  const refresh = () => { hud.refresh(clock.now(), renderer.format, scene.selectedColor, scene.bounceEnabled); };
  renderer.onStateChange((state) => {
    screen.onStateChange(state);
    benchmark?.setAvailable(state === "active");
    refresh();
  });
  window.setInterval(refresh, 500);

  const configure = () => {
    const nextPreset = readPreset(hud.preset.value);
    const nextForceByte = hud.format.value === "8";
    try {
      renderer.configure(nextPreset, nextForceByte);
      preset = nextPreset;
      forceByte = nextForceByte;
      refresh();
      benchmark?.restart();
    } catch (error) {
      hud.preset.value = preset;
      hud.format.value = forceByte ? "8" : "auto";
      console.error(error);
    }
    canvas.focus({ preventScroll: true });
  };
  hud.preset.addEventListener("change", configure);
  hud.format.addEventListener("change", configure);
  hud.material.addEventListener("change", () => {
    scene.selectedMaterial = Number(hud.material.value);
    canvas.focus({ preventScroll: true });
  });

  const resize = (width: number, height: number) => {
    const dpr = window.devicePixelRatio;
    renderer.resize(Math.max(1, Math.round(width * dpr)), Math.max(1, Math.round(height * dpr)));
  };
  const initial = canvas.getBoundingClientRect();
  resize(initial.width, initial.height);
  new ResizeObserver(([entry]) => { resize(entry.contentRect.width, entry.contentRect.height); }).observe(canvas);
  loop.start();
}

const params = new URLSearchParams(window.location.search);
// Keep the existing sprite-renderer recovery probe and expose GI recovery via ?sandbox&lose=1.
const core = params.get("demo") === "core" || window.location.search === "?lose=1";
const screen = new DemoScreen(formatVersion(version), !core);
const context = GlContext.create(screen.canvas);
if (!context) {
  screen.showError("Для запуска «Светоча» нужен браузер с поддержкой WebGL 2.");
} else {
  try {
    if (core) startCore(screen, context);
    else startSandbox(screen, context, params);
    screen.canvas.focus({ preventScroll: true });
    if (params.get("lose") === "1") context.debugLoseContext();
  } catch (error) {
    context.resources.destroy();
    console.error(error);
    screen.showError("Не удалось запустить WebGL 2.");
  }
}
