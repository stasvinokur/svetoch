import { RenderFrame } from "@app/dto/render-frame";
import { FrameOrchestrator } from "@app/engine/frame-orchestrator";
import { guessQuality } from "@app/engine/quality-calibration";
import { initialQuality, parsePreset, presetStep, QUALITY_STEPS, qualityPolicy, type QualityStep } from "@app/engine/quality-policy";
import { DemoScene, SCENE_HEIGHT, SCENE_WIDTH } from "@app/game/demo-scene";
import { MAX_EXTRA_LIGHTS, SandboxScene } from "@app/game/sandbox-scene";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import { FixedStep } from "@domain/engine/sim/fixed-step";
import { SANDBOX_MATERIALS } from "@domain/game/sandbox-materials";
import { formatVersion } from "@domain/game/version";
import { BenchmarkRun } from "@infra/browser/benchmark-run";
import { BrowserFrameMetrics } from "@infra/browser/browser-frame-metrics";
import { canvasResolution } from "@infra/browser/canvas-resolution";
import { KeyboardPointerInput } from "@infra/browser/keyboard-pointer-input";
import { PerformanceClock } from "@infra/browser/performance-clock";
import { QualityCache } from "@infra/browser/quality-cache";
import { RafScheduler } from "@infra/browser/raf-scheduler";
import { SandboxPointerInput } from "@infra/browser/sandbox-pointer-input";
import { GlContext } from "@infra/webgl2/gl-context";
import { RadianceRenderer } from "@infra/webgl2/radiance-renderer";
import { describePasses, measureSyncSummary } from "@infra/webgl2/rc/benchmark-report";
import { QualityCalibrator } from "@infra/webgl2/rc/quality-calibrator";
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

declare global {
  interface Window {
    __SVETOCH_BUILD__?: { version: string; commit: string; entry: string };
    __SVETOCH_BENCH__?: object;
  }
}

const build = window.__SVETOCH_BUILD__;
const buildVersion = build?.version ?? version;
const buildId = build ? `${build.commit}:${build.entry}` : import.meta.url;

function startCore(screen: DemoScreen, context: GlContext): void {
  const { canvas } = screen;
  screen.controls.textContent = "A / D или ← / → — ходьба · W, ↑ или пробел — прыжок";
  const frame = new RenderFrame(16, 8);
  const renderer = new WebglRenderer(context, canvas, frame.spriteX.length + frame.emitterX.length);
  renderer.resize(SCENE_WIDTH, SCENE_HEIGHT);
  renderer.onStateChange(screen.onStateChange);
  const scene = new DemoScene(new KeyboardPointerInput(canvas));
  const scheduler = new RafScheduler();
  new FrameOrchestrator(scheduler, new FixedStep(), renderer, frame, scene.simulate, scene.buildFrame).start();
}

function startSandbox(screen: DemoScreen, context: GlContext, params: URLSearchParams): void {
  const { canvas } = screen;
  const rendererName = context.capabilities.renderer;
  const browser = navigator.userAgent;
  const guess = guessQuality(rendererName, browser);
  const cache = new QualityCache(rendererName, `${buildVersion}:${buildId}`);
  if (params.get("qreset") === "1") cache.clear();
  const benchMode = params.get("bench");
  const fixedBenchmark = parsePreset(benchMode);
  const recording = benchMode === "auto" || fixedBenchmark !== null;
  const legacySync = benchMode === "sync";
  const forced = fixedBenchmark ?? parsePreset(params.get("q")) ?? parsePreset(params.get("preset"));
  const cached = forced || legacySync ? null : cache.read();
  let auto = forced === null && !legacySync;
  let selectAtStartup = auto && cached === null;
  let step = presetStep(forced ?? cached ?? (legacySync ? "medium" : guess.preset));
  let forceByte = params.get("fmt") === "8";
  const seed = recording ? 20261121 : readInteger(params, "seed", 20261121, 0, 0xffffffff);
  const extraLights = recording ? 19 : readInteger(params, "lights", 0, 0, MAX_EXTRA_LIGHTS);
  const scene = new SandboxScene(recording ? null : new SandboxPointerInput(canvas), seed, extraLights, recording);
  const seconds = Math.max(4, readInteger(params, "seconds", 60, 1, 60));
  const bench = recording ? new BenchmarkRun(seconds, scene) : null;
  const frame = new RenderFrame(0, scene.emitterCapacity);
  const clock = new PerformanceClock();
  const metrics = new BrowserFrameMetrics();
  const scheduler = new RafScheduler(metrics.observeRaf);
  const renderer = new RadianceRenderer(context, canvas, scene.world, SANDBOX_MATERIALS,
                                        scene.emitterCapacity, QUALITY_STEPS[step], forceByte, metrics);
  const hud = new SandboxHud(screen, QUALITY_STEPS[step], forceByte, guess.software, recording);
  let quality = initialQuality(step, clock.now());
  let active = false;
  let hasFrame = false;
  let prepared = legacySync;
  let published = false;
  let syncPasses: Float64Array | null = null;

  const loop = new FrameOrchestrator(
    scheduler, new FixedStep(), renderer, frame, scene.simulate,
    bench ? (destination, _alpha, time) => {
      if (bench.buildFrame(destination, time)) renderer.resetGpuSamples();
    } : scene.buildFrame,
    () => {
      hasFrame = true;
      hud.countFrame();
      if (bench) {
        bench.recordFrame(metrics.cpuMs);
        if (bench.completed) loop.stop();
      }
    },
    { clock, metrics },
  );
  const legacyBenchmark = legacySync
    ? new SyncBenchmark(renderer, frame, loop, readInteger(params, "k", 20, 1, 100), hud.showBenchmark)
    : null;

  const bounds = canvas.getBoundingClientRect();
  let width = recording ? 1920 : bounds.width;
  let height = recording ? 1080 : bounds.height;
  let size = canvasResolution(width, height, recording ? 1 : window.devicePixelRatio, QUALITY_STEPS[step], step === 3);
  const resize = () => {
    size = canvasResolution(width, height, recording ? 1 : window.devicePixelRatio, QUALITY_STEPS[step], step === 3);
    if (size.width === canvas.width && size.height === canvas.height) return;
    renderer.resize(size.width, size.height);
    metrics.resetCadence();
    renderer.resetGpuSamples();
    syncPasses = null;
  };
  const applyStep = (next: QualityStep, byte: boolean): boolean => {
    if (next === step && byte === forceByte) return true;
    try {
      renderer.configure(QUALITY_STEPS[next], byte);
    } catch (error) {
      console.warn(error);
      return false;
    }
    if (next !== step) bench?.recordChange(next);
    step = next;
    forceByte = byte;
    hud.setQuality(QUALITY_STEPS[step], step);
    scheduler.setPotatoCap(step === 4);
    resize();
    metrics.resetCadence();
    syncPasses = null;
    hud.showSyncStatus("");
    return true;
  };
  const calibrator = new QualityCalibrator(renderer, clock, (preset) => {
    const target = canvasResolution(width, height, recording ? 1 : window.devicePixelRatio, preset, false);
    return target.width * target.height;
  }, (preset) => applyStep(presetStep(preset), forceByte));

  const prepare = () => {
    try {
      if (selectAtStartup || renderer.timerReliability === "unverified") {
        loop.stop();
        const selected = calibrator.run(frame, QUALITY_STEPS[step], selectAtStartup);
        if (selected) cache.write(selected);
      }
    } catch (error) {
      console.warn(error);
    } finally {
      selectAtStartup = false;
      prepared = true;
      quality = initialQuality(step, clock.now());
      if (bench && !bench.started) bench.start(step);
      bench?.resetFrameTime();
      loop.start();
    }
  };

  const publish = (run: BenchmarkRun, refreshMs: number) => {
    renderer.pollTimers();
    const reliability = renderer.timerReliability;
    const gpuPasses = renderer.gpuPasses;
    let sync: { source: "sync-замер"; rcMs: number | null; frameMs: number | null } = {
      source: "sync-замер", rcMs: null, frameMs: null,
    };
    try {
      sync = measureSyncSummary(renderer, frame);
    } catch (error) {
      console.warn(error);
    }
    if (!gpuPasses) {
      try { syncPasses = renderer.measurePasses(frame, 4); } catch (error) { console.warn(error); }
    }
    const report = {
      ...run.summarize(refreshMs),
      gpu: { reliability, ...describePasses(gpuPasses, syncPasses) },
      sync,
      browser,
      renderer: rendererName,
      mode: benchMode,
      preset: QUALITY_STEPS[step],
      qualityStep: step,
      canvas: { ...size, width: canvas.width, height: canvas.height },
      scene: { seed, lights: frame.emitterCount },
      buildVersion,
      buildId,
    };
    published = true;
    window.__SVETOCH_BENCH__ = report;
    console.info(hud.showReport(report));
    renderer.render(frame);
  };

  const refresh = () => {
    if (document.hidden) return;
    if (active && hasFrame && !prepared) prepare();
    const now = clock.now();
    const reliability = renderer.timerReliability;
    const snapshot = metrics.snapshot(now, reliability === "reliable");
    if (active && bench?.completed && !published) publish(bench, snapshot.refreshMs);
    if (active && auto && prepared && !bench?.completed) {
      if (snapshot.frameP95 !== null) {
        const next = qualityPolicy(quality, snapshot, now);
        quality = next.step === step || applyStep(next.step, forceByte) ? next : initialQuality(step, now);
      } else if (quality.overSince !== null || quality.underSince !== null) {
        quality = { ...quality, overSince: null, underSince: null };
      }
    }
    hud.measure.disabled = !active || !hasFrame || (legacyBenchmark !== null && !legacyBenchmark.complete)
      || (recording && !published);
    hud.refresh(now, renderer.format, scene.selectedColor, scene.bounceEnabled);
    if (!hud.xray.hidden) {
      hud.showTimings(renderer.timerReliability, describePasses(renderer.gpuPasses, syncPasses),
                      snapshot.cpuP95, snapshot.frameP50, snapshot.frameP95, snapshot.frameP99);
    }
  };

  hud.setQuality(QUALITY_STEPS[step], step);
  hud.preset.addEventListener("change", () => {
    const next = parsePreset(hud.preset.value);
    if (next && applyStep(presetStep(next), forceByte)) {
      auto = selectAtStartup = false;
      legacyBenchmark?.restart();
    }
    hud.preset.value = QUALITY_STEPS[step];
    canvas.focus({ preventScroll: true });
  });
  hud.format.addEventListener("change", () => {
    if (applyStep(step, hud.format.value === "8")) legacyBenchmark?.restart();
    hud.format.value = forceByte ? "8" : "auto";
    canvas.focus({ preventScroll: true });
  });
  hud.material.addEventListener("change", () => {
    scene.selectedMaterial = Number(hud.material.value);
    canvas.focus({ preventScroll: true });
  });
  hud.measure.addEventListener("click", () => {
    if (hud.measure.disabled) return;
    loop.stop();
    try {
      syncPasses = renderer.measurePasses(frame, 4);
      hud.showSyncStatus("");
      renderer.render(frame);
    } catch (error) {
      hud.showSyncStatus("Не удалось выполнить sync-замер.");
      console.warn(error);
    } finally {
      if (!bench?.completed) loop.start();
    }
    refresh();
  });
  document.addEventListener("visibilitychange", () => {
    bench?.resetFrameTime();
    renderer.resetGpuSamples();
    quality = { ...quality, overSince: null, underSince: null };
  });
  if (!recording) {
    new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      resize();
    }).observe(canvas);
    window.addEventListener("resize", resize);
  }
  resize();
  scheduler.setPotatoCap(step === 4);
  renderer.onStateChange((state) => {
    const wasActive = active;
    active = state === "active";
    screen.onStateChange(state);
    if (legacyBenchmark) {
      legacyBenchmark.setAvailable(active);
    } else if (!active) {
      loop.stop();
      hasFrame = false;
      bench?.resetFrameTime();
      quality = { ...quality, overSince: null, underSince: null };
      syncPasses = null;
    } else if (!wasActive) {
      if (!bench?.started && !hasFrame) prepared = false;
      if (!bench?.completed) loop.start();
      else renderer.render(frame);
    }
    refresh();
  });
  window.setInterval(refresh, 250);
}

const params = new URLSearchParams(window.location.search);
// Keep the existing sprite-renderer recovery probe and expose GI recovery via ?sandbox&lose=1.
const core = params.get("demo") === "core" || window.location.search === "?lose=1";
const screen = new DemoScreen(formatVersion(buildVersion), !core);
const context = GlContext.create(screen.canvas);
if (!context) {
  screen.showWebglUnavailable();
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
