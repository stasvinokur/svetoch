import { InputAction } from "@app/dto/input-state";
import { RenderFrame } from "@app/dto/render-frame";
import type { ApplyScriptCommands } from "@app/engine/apply-script-commands";
import { FrameOrchestrator } from "@app/engine/frame-orchestrator";
import { actionForCode } from "@app/engine/key-bindings";
import { guessQuality, type CalibrationSamples } from "@app/engine/quality-calibration";
import { initialQuality, parsePreset, presetStep, QUALITY_STEPS, qualityPolicy, type QualityStep } from "@app/engine/quality-policy";
import type { RefreshInterval } from "@app/engine/refresh-interval";
import { XRay } from "@app/engine/xray";
import { DemoScene, SCENE_HEIGHT, SCENE_WIDTH } from "@app/game/demo-scene";
import { LoadZone, type LoadedZone } from "@app/game/load-zone";
import { ZoneAudio } from "@app/game/zone-audio";
import { ZoneNavigation, type PlayableZone } from "@app/game/zone-navigation";
import { ZoneScene } from "@app/game/zone-scene";
import { MAX_EXTRA_LIGHTS, SandboxScene } from "@app/game/sandbox-scene";
import type { AudioOutput } from "@app/ports/audio-output";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import { FixedStep } from "@domain/engine/sim/fixed-step";
import { SANDBOX_MATERIALS } from "@domain/game/sandbox-materials";
import { formatVersion } from "@domain/game/version";
import { BLOCK_SIZE } from "@domain/game/zone";
import { BrowserZoneAssets } from "@infra/browser/browser-zone-assets";
import { BenchmarkRun } from "@infra/browser/benchmark-run";
import { BrowserFrameMetrics } from "@infra/browser/browser-frame-metrics";
import { canvasResolution } from "@infra/browser/canvas-resolution";
import { GestureAudioOutput } from "@infra/browser/gesture-audio-output";
import { KeyboardPointerInput } from "@infra/browser/keyboard-pointer-input";
import { PerformanceClock } from "@infra/browser/performance-clock";
import { QualityCache } from "@infra/browser/quality-cache";
import { RafScheduler } from "@infra/browser/raf-scheduler";
import { SandboxPointerInput } from "@infra/browser/sandbox-pointer-input";
import { SPRITE_PASS } from "@infra/webgl2/gpu-pass-timer";
import { GlContext } from "@infra/webgl2/gl-context";
import { RadianceRenderer, type RadianceScene } from "@infra/webgl2/radiance-renderer";
import { describePasses, measureSyncSummary } from "@infra/webgl2/rc/benchmark-report";
import { QualityCalibrator } from "@infra/webgl2/rc/quality-calibrator";
import { SyncBenchmark } from "@infra/webgl2/rc/sync-benchmark";
import { WebglRenderer } from "@infra/webgl2/webgl-renderer";
import { DemoScreen } from "@ui/demo-screen";
import type { PythonConsole } from "@ui/console/python-console";
import { ZoneHints } from "@ui/hints/zone-hints";
import { ZoneHud } from "@ui/hud/zone-hud";
import { GameMenu } from "@ui/menu/game-menu";
import { SandboxHud } from "@ui/sandbox-hud";
import { TitleScreen } from "@ui/title/title-screen";
import { XRayPanel } from "@ui/xray/xray-panel";
import zoneManifest from "../assets/zones/zone1/zone.json?url&no-inline";
import zoneMaterials from "../assets/zones/zone1/material.png?url&no-inline";
import grottoManifest from "../assets/zones/zone2/zone.json?url&no-inline";
import grottoMaterials from "../assets/zones/zone2/material.png?url&no-inline";
import palette from "../content/materials.json";
import player from "../content/player.json";
import { version } from "../package.json";
import "./demo.css";

function loadPlayableZone(id: PlayableZone): Promise<LoadedZone> {
  const loader = id === "zone2" ? new BrowserZoneAssets(grottoManifest, grottoMaterials)
    : new BrowserZoneAssets(zoneManifest, zoneMaterials);
  return new LoadZone(loader, palette).execute();
}

function renderScene(scene: ZoneScene | SandboxScene, readPlayerLight: boolean): RadianceScene {
  const game = scene instanceof ZoneScene ? scene : null;
  const zone = game?.zone;
  return {
    world: scene.world,
    materials: zone?.materials ?? SANDBOX_MATERIALS,
    emitterCapacity: scene.emitterCapacity,
    outsideMaterial: zone?.stone,
    liquidMaterial: zone?.liquid,
    spriteCapacity: game?.spriteCapacity,
    probeCapacity: zone?.definition.crystals.length,
    readPlayerLight,
  };
}

const QUALITY_RESUME_DELAY_MS = 2500;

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
    __SVETOCH_ZONE__?: {
      readonly id: string;
      readonly cameraX: number;
      readonly cameraY: number;
      readonly playerX: number;
      readonly playerY: number;
      readonly activeFlares: number;
      readonly elapsed: number;
      materialAt(x: number, y: number): number | undefined;
    };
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

function mountPythonConsole(screen: DemoScreen, hud: HTMLElement, getGame: () => ZoneScene, available: () => boolean) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "~ Python";
  button.setAttribute("aria-label", "~ Python (~ Консоль)");
  button.setAttribute("aria-controls", "python-console");
  button.setAttribute("aria-expanded", "false");
  hud.append(button);
  let open = false;
  let loading = false;
  let panel: PythonConsole | undefined;
  let commands: ApplyScriptCommands | undefined;

  const show = (next: boolean): void => {
    open = next;
    button.setAttribute("aria-expanded", String(open));
    panel?.show(open);
    if (!open) {
      screen.canvas.focus({ preventScroll: true });
      return;
    }
    if (loading || panel) return;
    loading = true;
    void Promise.all([
      import("@infra/pyodide/browser-script-runtime"),
      import("@app/engine/apply-script-commands"),
      import("@ui/console/python-console"),
    ]).then(([{ createScriptRuntime }, { ApplyScriptCommands }, { PythonConsole }]) => {
      const runtime = createScriptRuntime();
      const game = getGame();
      commands = new ApplyScriptCommands(runtime, game.world.width, game.world.height,
        BLOCK_SIZE, game.applyScriptCommand);
      game.beginScriptStep = commands.beginStep;
      panel = new PythonConsole(screen.stage, runtime, commands, () => show(false));
      panel.show(open);
    }).catch((error) => {
      show(false);
      console.warn("Не удалось открыть консоль", error);
    }).finally(() => { loading = false; });
  };

  button.addEventListener("click", () => { if (available()) show(!open); });
  window.addEventListener("keydown", (event) => {
    if (event.isComposing || !available()) return;
    const action = actionForCode(event.code);
    const toggle = !event.ctrlKey && !event.altKey && !event.metaKey
      && (action === InputAction.toggleConsole || event.key === "ё" || event.key === "Ё");
    if (toggle) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) show(!open);
    } else if (open && event.ctrlKey && event.code === "KeyC" && panel?.interrupt()) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (open && event.code === "F1") {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  return {
    isOpen: () => open,
    close: () => show(false),
    reset: () => commands?.reset(),
    setGame(game: ZoneScene): void {
      if (!commands) return;
      commands.setTarget(game.world.width, game.world.height, game.applyScriptCommand);
      game.beginScriptStep = commands.beginStep;
    },
  };
}

function startRadiance(
  screen: DemoScreen, context: GlContext, params: URLSearchParams, zone: LoadedZone | null,
  audio: AudioOutput | null, title: TitleScreen | null,
): void {
  const { canvas } = screen;
  const rendererName = context.capabilities.renderer;
  const browser = navigator.userAgent;
  const guess = guessQuality(rendererName, browser);
  const cache = new QualityCache(rendererName, `${buildVersion}:${buildId}${zone ? ":zone" : ""}`);
  if (params.get("qreset") === "1") cache.clear();
  const benchMode = params.get("bench");
  const fixedBenchmark = parsePreset(benchMode);
  const recording = benchMode === "auto" || fixedBenchmark !== null;
  const legacySync = !zone && benchMode === "sync";
  const forced = fixedBenchmark ?? parsePreset(params.get("q")) ?? parsePreset(params.get("preset"));
  const cached = forced || legacySync ? null : cache.read();
  let auto = forced === null && !legacySync;
  let selectAtStartup = auto && cached === null;
  let step = presetStep(forced ?? cached ?? (legacySync ? "medium" : guess.preset));
  let forceByte = params.get("fmt") === "8";
  const seed = recording ? 20261121 : readInteger(params, "seed", 20261121, 0, 0xffffffff);
  const extraLights = recording ? 19 : readInteger(params, "lights", 0, 0, MAX_EXTRA_LIGHTS);
  const requestedSeconds = readInteger(params, "seconds", 60, 1, 60);
  const seconds = zone ? requestedSeconds : Math.max(4, requestedSeconds);
  let consolePanel: ReturnType<typeof mountPythonConsole> | undefined;
  const overlaysAvailable = (): boolean => !title?.visible && !menu?.isOpen && !navigation.loading;
  const input = zone && !recording ? new KeyboardPointerInput(canvas,
    () => !overlaysAvailable() || (consolePanel?.isOpen() ?? false)) : null;
  let game = zone ? new ZoneScene(zone, player, input, seed, recording ? seconds : 0) : null;
  const sandbox = game ? null
    : new SandboxScene(recording ? null : new SandboxPointerInput(canvas), seed, extraLights, recording);
  let scene = game ?? sandbox!;

  function exposeZone(game: ZoneScene): void {
    const world = game.world;
    window.__SVETOCH_ZONE__ = {
      id: game.zone.definition.id,
      get cameraX() { return game.camera.x; },
      get cameraY() { return game.camera.y; },
      get playerX() { return game.player.x; },
      get playerY() { return game.player.y; },
      get activeFlares() { return game.flares.count; },
      get elapsed() { return game.time; },
      materialAt(x, y) {
        return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < world.width && y >= 0 && y < world.height
          ? world.pixels[y * world.width + x] : undefined;
      },
    };
  }
  if (game) exposeZone(game);
  const bench = recording ? new BenchmarkRun(seconds, scene, game !== null) : null;
  let frame = new RenderFrame(game?.spriteCapacity ?? 0, scene.emitterCapacity, game?.crystals.entities.length);
  const clock = new PerformanceClock();
  const metrics = new BrowserFrameMetrics();
  const scheduler = new RafScheduler(metrics.observeRaf);
  const renderer = new RadianceRenderer(context, canvas, renderScene(scene, game !== null && !recording),
    QUALITY_STEPS[step], forceByte, metrics);
  if (game) game.probe = renderer;
  const xrayState = new XRay(renderer);
  const navigation = new ZoneNavigation(loadPlayableZone, activateZone);
  const menu = game && !recording ? new GameMenu(screen, toggleMenu, restartZone, chooseZone) : null;
  const hud = new SandboxHud(screen, QUALITY_STEPS[step], forceByte, guess.software, recording, !game, menu?.settings);
  const zoneHud = menu ? new ZoneHud(screen.stage, hud.panel, () => chooseZone("zone2")) : null;
  if (game) zoneHud?.setZone(game.zone.definition.id);
  const hints = menu ? new ZoneHints(screen.stage) : null;
  const zoneAudio = game && audio ? new ZoneAudio(audio, renderer, game.zone.definition.id, seed) : null;
  const syncAudioPause = (): void => {
    if (document.hidden || menu?.isOpen || navigation.loading) audio?.pause();
    else audio?.resume();
  };
  if (game && zoneAudio && audio) {
    game.audio = zoneAudio;
    if (!title) {
      window.addEventListener("keydown", (event) => {
        if (event.isTrusted && !event.repeat && !event.isComposing && document.activeElement === canvas) audio.start();
      }, true);
      canvas.addEventListener("pointerdown", (event) => {
        if (event.isTrusted && event.button === 0 && event.pointerType === "mouse") audio.start();
      });
      canvas.addEventListener("click", (event) => {
        if (event.isTrusted) audio.start();
      });
    }
    document.addEventListener("visibilitychange", syncAudioPause);
    syncAudioPause();
  }
  let quality = initialQuality(step, clock.now());
  let qualityReadyAt = 0;
  let calibrationSamples: CalibrationSamples = {};
  let active = false;
  let hasFrame = false;
  let prepared = legacySync;
  let published = false;

  const loop = new FrameOrchestrator(
    scheduler, new FixedStep(), renderer, frame, (dt) => scene.simulate(dt),
    bench ? (destination, _alpha, time) => {
      if (bench.buildFrame(destination, time)) renderer.resetGpuSamples();
    } : (destination, alpha) => scene.buildFrame(destination, alpha),
    () => {
      hasFrame = true;
      hud.countFrame();
      hints?.position(frame);
      if (bench) {
        bench.recordFrame(metrics.cpuMs, frame.emitterCount, game?.crystals.activeCount ?? 0);
        if (bench.completed) loop.stop();
      }
    },
    { clock, metrics },
  );
  loop.setSimulationPaused(title?.visible ?? false);

  function resetQualityAfterPause(): void {
    metrics.resetCadence();
    renderer.resetGpuSamples();
    quality = { ...quality, overSince: null, underSince: null };
    qualityReadyAt = clock.now() + QUALITY_RESUME_DELAY_MS;
  }

  function updateGameHud(): void {
    if (!game || !zoneHud || !hints) return;
    const finished = game.progress.finished;
    zoneHud.update(game.selectedColor, finished, game.time);
    hints.update(game.hints, !finished && overlaysAvailable());
    hints.position(frame);
  }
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
    renderer.resetSyncTimings();
    xray.resetMeasurements();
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
    if (byte !== forceByte) {
      calibrationSamples = {};
      if (auto && !bench?.completed) prepared = false;
    }
    step = next;
    forceByte = byte;
    hud.setQuality(QUALITY_STEPS[step], step, auto);
    scheduler.setPotatoCap(step === 4);
    resize();
    metrics.resetCadence();
    renderer.resetSyncTimings();
    xray.resetMeasurements();
    xrayState.invalidateSync();
    xray.syncPreset();
    return true;
  };
  const pixelsFor = (preset: LightingPreset, half = false) => {
    const target = canvasResolution(width, height, recording ? 1 : window.devicePixelRatio, preset, half);
    return target.width * target.height;
  };
  const calibrator = new QualityCalibrator(renderer, clock, pixelsFor, (preset) => applyStep(presetStep(preset), forceByte));

  const prepare = () => {
    try {
      if (auto || renderer.timerReliability === "unverified") {
        loop.stop();
        const result = calibrator.run(frame, QUALITY_STEPS[step], canvas.width * canvas.height, selectAtStartup);
        calibrationSamples = { ...calibrationSamples, ...result.samples };
        if (result.preset) cache.write(result.preset);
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

  const publish = (run: BenchmarkRun, refreshInterval: RefreshInterval) => {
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
    let syncPasses: Float64Array | null = null;
    if (!gpuPasses) {
      try { syncPasses = renderer.measurePasses(frame, 4); } catch (error) { console.warn(error); }
    }
    let spritePassMs: number | null = null;
    if (game) {
      try { spritePassMs = renderer.measureSpritePass(frame, 16); } catch (error) { console.warn(error); }
    }
    const report = {
      ...run.summarize(refreshInterval),
      gpu: { reliability, ...describePasses(gpuPasses, syncPasses, game !== null, true) },
      sync,
      browser,
      renderer: rendererName,
      mode: benchMode,
      preset: QUALITY_STEPS[step],
      qualityStep: step,
      canvas: { ...size, width: canvas.width, height: canvas.height },
      scene: game ? {
        id: game.zone.definition.id,
        seed,
        staticLights: game.zone.definition.lights.length,
        fireflies: game.fireflies.count,
        lights: frame.emitterCount,
        lightsScope: "finalLightingRegion",
      } : { seed, lights: frame.emitterCount },
      ...(game ? {
        tour: run.summarizeTour(game.zone.definition.id, game.tourProgress),
        spritePass: { name: SPRITE_PASS, source: "sync-замер", ms: spritePassMs },
      } : {}),
      buildVersion,
      buildId,
    };
    published = true;
    window.__SVETOCH_BENCH__ = report;
    console.info(hud.showReport(report));
    renderer.render(frame);
  };

  const measureXRay = (): void => {
    xrayState.markSyncAttempt();
    loop.stop();
    try {
      renderer.measurePasses(frame, 4);
      xray.showSyncStatus("Sync-замер завершён.");
      renderer.render(frame);
    } catch (error) {
      xray.showSyncStatus("Не удалось выполнить sync-замер.");
      console.warn(error);
    } finally {
      if (!bench?.completed) loop.start();
    }
  };

  const refresh = () => {
    if (document.hidden) return;
    if (active && hasFrame && !prepared) prepare();
    if (active && hasFrame && prepared && title?.visible && title.requested) {
      title.dismiss();
      loop.setSimulationPaused(false);
      resetQualityAfterPause();
      canvas.focus({ preventScroll: true });
    }
    const now = clock.now();
    const liveCadence = !loop.isSimulationPaused && !game?.progress.finished && now >= qualityReadyAt;
    const publishBenchmark = active && bench?.completed && !published;
    const snapshot = liveCadence || publishBenchmark || xray.isOpen
      ? metrics.snapshot(now, renderer.timerReliability === "reliable") : null;
    if (publishBenchmark && snapshot) publish(bench, snapshot.refreshInterval);
    if (active && auto && prepared && !bench?.completed && liveCadence && snapshot) {
      if (snapshot.frameP95 !== null) {
        const higher = Math.max(0, step - 1) as QualityStep;
        const next = qualityPolicy(quality, snapshot, now, {
          pixels: canvas.width * canvas.height,
          nextPixels: pixelsFor(QUALITY_STEPS[higher], higher === 3),
          samples: calibrationSamples,
        });
        quality = next.step === step || applyStep(next.step, forceByte) ? next : initialQuality(step, now);
      } else if (quality.overSince !== null || quality.underSince !== null) {
        quality = { ...quality, overSince: null, underSince: null };
      }
    }
    hud.refresh(now, renderer.format, scene.selectedColor, scene.bounceEnabled);
    updateGameHud();
    if (xray.isOpen && snapshot) {
      const canMeasure = active && hasFrame && (!legacyBenchmark || legacyBenchmark.complete) && (!recording || published);
      if (canMeasure && xrayState.needsAutoSync) measureXRay();
      xray.refresh(snapshot, canMeasure);
    }
  };

  const xray = new XRayPanel(screen, zoneHud?.panel ?? hud.panel, xrayState,
    { version: buildVersion, browser, renderer: rendererName },
    () => {
      if (active && hasFrame && bench?.completed) renderer.render(frame);
      if (xray.isOpen) refresh();
    },
    () => {
      measureXRay();
      refresh();
    }, () => overlaysAvailable() && !(consolePanel?.isOpen() ?? false));

  function setMenuOpen(open: boolean): void {
    if (!menu) return;
    menu.show(open);
    loop.setSimulationPaused(open || navigation.loading);
    if (!open) resetQualityAfterPause();
    syncAudioPause();
    if (open) menu.mute.checked = zoneAudio?.isMuted ?? false;
    else canvas.focus({ preventScroll: true });
    updateGameHud();
  }

  function restartZone(): void {
    if (!game || navigation.loading) return;
    consolePanel?.reset();
    game.restart();
    renderer.resetLightingHistory();
    setMenuOpen(false);
  }

  function activateZone(zone: LoadedZone): void {
    const next = new ZoneScene(zone, player, input, seed);
    const nextFrame = new RenderFrame(next.spriteCapacity, next.emitterCapacity, next.crystals.entities.length);
    renderer.replaceScene(renderScene(next, true));
    scene = game = next;
    frame = nextFrame;
    loop.setFrame(frame);
    game.probe = renderer;
    if (zoneAudio) {
      zoneAudio.setZone(zone.definition.id);
      game.audio = zoneAudio;
    }
    consolePanel?.setGame(game);
    xrayState.invalidateSync();
    xray.resetMeasurements();
    zoneHud?.setZone(zone.definition.id);
    exposeZone(game);
  }

  function chooseZone(id: PlayableZone): void {
    if (game?.zone.definition.id === id && !navigation.loading) {
      restartZone();
      return;
    }
    const transition = navigation.open(id);
    consolePanel?.close();
    xray.close();
    loop.setSimulationPaused(true);
    syncAudioPause();
    screen.controls.textContent = "Загрузка зоны…";
    void transition.then((changed) => {
      if (!changed) return;
      screen.controls.textContent = "";
      setMenuOpen(false);
    }).catch((error) => {
      console.error(error);
      screen.controls.textContent = "Не удалось загрузить зону.";
      setMenuOpen(menu?.isOpen ?? false);
    });
  }

  function toggleMenu(): void {
    if (title?.visible) return;
    if (consolePanel?.isOpen()) consolePanel.close();
    else if (xray.isOpen) xray.close();
    else if (menu) setMenuOpen(!menu.isOpen);
  }

  if (game && zoneHud && menu) {
    consolePanel = mountPythonConsole(screen, zoneHud.panel, () => game!, overlaysAvailable);
    menu.mountToggle(zoneHud.panel);
    zoneHud.addSeparators();
    menu.mute.addEventListener("change", () => zoneAudio?.setMuted(menu.mute.checked));
    menu.volume.addEventListener("input", () => zoneAudio?.setVolume(menu.volume.valueAsNumber / 100));
    window.addEventListener("keydown", (event) => {
      if (event.isComposing || event.defaultPrevented || title?.visible) return;
      const action = actionForCode(event.code);
      if (action === InputAction.menu) {
        event.preventDefault();
        if (!event.repeat) toggleMenu();
      } else if (action === InputAction.mute && menu.isOpen && !event.ctrlKey && !event.altKey && !event.metaKey
          && !event.repeat && zoneAudio) {
        event.preventDefault();
        zoneAudio.toggleMute();
        menu.mute.checked = zoneAudio.isMuted;
      }
    }, true);
  }

  hud.setQuality(QUALITY_STEPS[step], step, auto);
  hud.preset.addEventListener("change", () => {
    const next = parsePreset(hud.preset.value);
    if (menu && hud.preset.value === "auto" && !auto) {
      auto = selectAtStartup = true;
      prepared = false;
    } else if (next && applyStep(presetStep(next), forceByte)) {
      auto = selectAtStartup = false;
      legacyBenchmark?.restart();
    }
    hud.setQuality(QUALITY_STEPS[step], step, auto);
    if (!menu?.isOpen) canvas.focus({ preventScroll: true });
  });
  hud.format.addEventListener("change", () => {
    if (applyStep(step, hud.format.value === "8")) legacyBenchmark?.restart();
    hud.format.value = forceByte ? "8" : "auto";
    if (!menu?.isOpen) canvas.focus({ preventScroll: true });
  });
  hud.material.addEventListener("change", () => {
    if (sandbox) sandbox.selectedMaterial = Number(hud.material.value);
    canvas.focus({ preventScroll: true });
  });
  document.addEventListener("visibilitychange", () => {
    bench?.resetFrameTime();
    if (game && !recording && !document.hidden) resetQualityAfterPause();
    else {
      renderer.resetGpuSamples();
      quality = { ...quality, overSince: null, underSince: null };
    }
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
    if (state === "failed") title?.dismiss();
    screen.onStateChange(state);
    if (!active) {
      renderer.resetSyncTimings();
      xray.resetMeasurements();
      xrayState.invalidateSync();
    }
    if (legacyBenchmark) {
      legacyBenchmark.setAvailable(active);
    } else if (!active) {
      loop.stop();
      hasFrame = false;
      bench?.resetFrameTime();
      quality = { ...quality, overSince: null, underSince: null };
    } else if (!wasActive) {
      if (game && !recording) resetQualityAfterPause();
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
const sandbox = params.has("sandbox");
const screen = new DemoScreen(formatVersion(buildVersion), core ? "core" : sandbox ? "sandbox" : "zone");
const hasZone = !core && !sandbox;
const benchMode = params.get("bench");
const audio = hasZone && benchMode !== "auto" && parsePreset(benchMode) === null
  ? new GestureAudioOutput(async (context, players) => {
    const { BrowserAudioOutput } = await import("@infra/webaudio/browser-audio-output");
    return new BrowserAudioOutput(context, players);
  }) : null;
audio?.setTrack(params.get("music") === "dawn" ? "dawn" : "cave");
const title = audio && !params.has("bench") && params.get("lose") !== "1" && params.get("skipintro") !== "1"
  ? new TitleScreen(screen, formatVersion(buildVersion), () => audio.start()) : null;

async function start(context: GlContext): Promise<void> {
  let loadingZone = hasZone;
  try {
    const zone = loadingZone
      ? await loadPlayableZone(params.get("zone") === "zone2" ? "zone2" : "zone1")
      : null;
    loadingZone = false;
    if (core) startCore(screen, context);
    else startRadiance(screen, context, params, zone, audio, title);
    if (!title?.visible) screen.canvas.focus({ preventScroll: true });
    if (params.get("lose") === "1") context.debugLoseContext();
  } catch (error) {
    title?.dismiss();
    audio?.pause();
    context.resources.destroy();
    console.error(error);
    screen.showError(loadingZone ? "Не удалось загрузить пещеру." : "Не удалось запустить WebGL 2.");
  }
}

function boot(): void {
  const context = GlContext.create(screen.canvas);
  if (context) {
    if (hasZone && !title) screen.controls.textContent = "Загрузка пещеры…";
    void start(context);
  } else {
    title?.dismiss();
    audio?.pause();
    screen.showWebglUnavailable();
  }
}

if (title) window.requestAnimationFrame(() => { window.setTimeout(boot, 0); });
else boot();
