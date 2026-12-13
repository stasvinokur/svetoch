import { InputAction } from "@app/dto/input-state";
import type { ScriptSnapshot } from "@app/dto/script-snapshot";
import { RenderFrame } from "@app/dto/render-frame";
import { AdaptiveQuality } from "@app/engine/adaptive-quality";
import type { ApplyScriptCommands } from "@app/engine/apply-script-commands";
import { CombinedInput } from "@app/engine/combined-input";
import { FrameOrchestrator } from "@app/engine/frame-orchestrator";
import { FramePacing } from "@app/engine/frame-pacing";
import { GameSession, type SessionEvent } from "@app/engine/game-session";
import { actionForCode } from "@app/engine/key-bindings";
import { guessQuality, type CalibrationSamples } from "@app/engine/quality-calibration";
import { parsePreset, presetStep, QUALITY_STEPS, type QualityStep } from "@app/engine/quality-policy";
import type { RefreshInterval } from "@app/engine/refresh-interval";
import { isSlowOnPotato } from "@app/engine/touch-policy";
import { XRay } from "@app/engine/xray";
import { drawXRayLights, XRAY_LIGHT_COUNT } from "@app/engine/xray-lights";
import { buildScriptSnapshot } from "@app/game/build-script-snapshot";
import { DemoScene, SCENE_HEIGHT, SCENE_WIDTH } from "@app/game/demo-scene";
import { LoadZone, type LoadedZone } from "@app/game/load-zone";
import { planRouteTour, type RouteTourSegment } from "@app/game/route-tour";
import { ZoneAudio } from "@app/game/zone-audio";
import { parsePlayableZone, PLAYABLE_ZONES, ZoneNavigation, type PlayableZone } from "@app/game/zone-navigation";
import { ZoneScene } from "@app/game/zone-scene";
import { MAX_EXTRA_LIGHTS, SandboxScene } from "@app/game/sandbox-scene";
import type { AudioOutput } from "@app/ports/audio-output";
import type { DebugView } from "@app/ports/renderer-debug";
import type { RendererState } from "@app/ports/renderer";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { ScriptCommand } from "@domain/engine/scripting/script-command";
import { VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";
import { FixedStep } from "@domain/engine/sim/fixed-step";
import { SANDBOX_MATERIALS } from "@domain/game/sandbox-materials";
import { formatVersion } from "@domain/game/version";
import { BLOCK_SIZE } from "@domain/game/zone";
import { BrowserZoneAssets } from "@infra/browser/browser-zone-assets";
import { benchmarkBuildId, BenchmarkRun } from "@infra/browser/benchmark-run";
import { BrowserFrameMetrics } from "@infra/browser/browser-frame-metrics";
import { canvasResolution } from "@infra/browser/canvas-resolution";
import { GestureAudioOutput } from "@infra/browser/gesture-audio-output";
import { KeyboardPointerInput } from "@infra/browser/keyboard-pointer-input";
import { PerformanceClock } from "@infra/browser/performance-clock";
import { QualityCache } from "@infra/browser/quality-cache";
import { RafScheduler } from "@infra/browser/raf-scheduler";
import { SandboxPointerInput } from "@infra/browser/sandbox-pointer-input";
import { TouchInput } from "@infra/browser/touch-input";
import { TouchMode } from "@infra/browser/touch-mode";
import { GlContext } from "@infra/webgl2/gl-context";
import { RadianceRenderer, type RadianceScene } from "@infra/webgl2/radiance-renderer";
import { measureBenchmarkGpu } from "@infra/webgl2/rc/benchmark-report";
import { QualityCalibrator } from "@infra/webgl2/rc/quality-calibrator";
import { prepareRcPrograms } from "@infra/webgl2/rc/rc-programs";
import { SyncBenchmark } from "@infra/webgl2/rc/sync-benchmark";
import { WebglRenderer } from "@infra/webgl2/webgl-renderer";
import { CreditsOverlay } from "@ui/credits/credits-overlay";
import { DemoScreen } from "@ui/demo-screen";
import type { PythonConsole } from "@ui/console/python-console";
import { ZoneHints } from "@ui/hints/zone-hints";
import { fpsFromCadence } from "@ui/hud/performance-label";
import { setHudShortcut, ZoneHud } from "@ui/hud/zone-hud";
import { GameMenu, type GameFormat } from "@ui/menu/game-menu";
import { SandboxHud } from "@ui/sandbox-hud";
import { TitleScreen } from "@ui/title/title-screen";
import { TouchControls } from "@ui/touch/touch-controls";
import { XRayPanel } from "@ui/xray/xray-panel";
import zoneManifest from "../assets/zones/zone1/zone.json?url&no-inline";
import zoneMaterials from "../assets/zones/zone1/material.png?url&no-inline";
import grottoManifest from "../assets/zones/zone2/zone.json?url&no-inline";
import grottoMaterials from "../assets/zones/zone2/material.png?url&no-inline";
import forgeManifest from "../assets/zones/zone3/zone.json?url&no-inline";
import forgeMaterials from "../assets/zones/zone3/material.png?url&no-inline";
import dawnManifest from "../assets/zones/zone4/zone.json?url&no-inline";
import dawnMaterials from "../assets/zones/zone4/material.png?url&no-inline";
import creditsContent from "../content/credits.json";
import palette from "../content/materials.json";
import player from "../content/player.json";
import { version } from "../package.json";
import "@ui/theme.css";
import "./demo.css";

const zoneAssets = {
  zone1: [zoneManifest, zoneMaterials],
  zone2: [grottoManifest, grottoMaterials],
  zone3: [forgeManifest, forgeMaterials],
  zone4: [dawnManifest, dawnMaterials],
} as const;
const creditsDuration = 38 + creditsContent.testers.length * 1.5;
const FIRE_COLOR_ACTIONS = [InputAction.color1, InputAction.color2, InputAction.color3, InputAction.color4] as const;

function loadPlayableZone(id: PlayableZone): Promise<LoadedZone> {
  const [manifest, materials] = zoneAssets[id];
  const loader = new BrowserZoneAssets(manifest, materials);
  return new LoadZone(loader, palette).execute();
}

function renderScene(scene: ZoneScene | SandboxScene, readPlayerLight: boolean, extraCapacity = 0): RadianceScene {
  const game = scene instanceof ZoneScene ? scene : null;
  const zone = game?.zone;
  return {
    world: scene.world,
    worldEditsUseLightRevision: game !== null,
    materials: zone?.materials ?? SANDBOX_MATERIALS,
    emitterCapacity: scene.emitterCapacity + extraCapacity,
    outsideMaterial: zone?.stone,
    liquidMaterial: zone?.liquid,
    openAir: zone?.openAir,
    spriteCapacity: game?.spriteCapacity,
    probeCapacity: zone?.definition.crystals.length,
    readPlayerLight,
  };
}

function readInteger(params: URLSearchParams, key: string, fallback: number, min: number, max: number): number {
  const raw = params.get(key);
  if (raw === null || !/^\d+$/.test(raw)) return fallback;
  const value = Number(raw);
  return value >= min && value <= max ? value : fallback;
}

declare global {
  interface Window {
    __SVETOCH_BUILD__?: { version: string; commit: string; entry: string; hasVideo?: boolean };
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

function startCore(screen: DemoScreen, context: GlContext, startup: StartupGuard): void {
  const { canvas } = screen;
  screen.controls.textContent = "A / D или ← / → — ходьба · W, ↑ или пробел — прыжок";
  const frame = new RenderFrame(16, 8);
  const renderer = new WebglRenderer(context, canvas, frame.spriteX.length + frame.emitterX.length);
  renderer.resize(SCENE_WIDTH, SCENE_HEIGHT);
  renderer.onStateChange(screen.onStateChange);
  const scene = new DemoScene(new KeyboardPointerInput(canvas));
  const scheduler = new RafScheduler();
  const loop = new FrameOrchestrator(scheduler, new FixedStep(), renderer, frame, scene.simulate, scene.buildFrame,
    () => { if (startup.pending && context.canRender) startup.complete(); });
  startup.stop = () => loop.stop();
  loop.start();
}

function mountPythonConsole(
  screen: DemoScreen, hud: HTMLElement, getGame: () => ZoneScene,
  available: () => boolean, onOpenChange: (open: boolean) => void,
  snapshot: () => ScriptSnapshot, apply: (game: ZoneScene, command: ScriptCommand) => void,
  resetSettings: () => void,
) {
  const button = document.createElement("button");
  button.type = "button";
  setHudShortcut(button, "Ё", "Python", "violet");
  button.setAttribute("aria-label", "~ Python (~ Консоль)");
  button.setAttribute("aria-controls", "python-console");
  button.setAttribute("aria-expanded", "false");
  hud.append(button);
  let open = false;
  let loading = false;
  let panel: PythonConsole | undefined;
  let commands: ApplyScriptCommands | undefined;
  // Closing returns focus to whatever opened the console (e.g. the final card), else to the game.
  let opener: HTMLElement | null = null;

  const show = (next: boolean): void => {
    if (next && !open) {
      const active = document.activeElement;
      opener = active instanceof HTMLElement && active !== document.body && active !== button ? active : null;
    }
    open = next;
    onOpenChange(open);
    button.setAttribute("aria-expanded", String(open));
    panel?.show(open);
    if (!open) {
      const target = opener && opener.isConnected && opener.getClientRects().length > 0 ? opener : screen.canvas;
      opener = null;
      target.focus({ preventScroll: true });
      return;
    }
    if (loading || panel) return;
    loading = true;
    void Promise.all([
      import("@infra/pyodide/browser-script-runtime"),
      import("@app/engine/apply-script-commands"),
      import("@ui/console/python-console"),
    ]).then(([{ createScriptRuntime }, { ApplyScriptCommands }, { PythonConsole }]) => {
      const runtime = createScriptRuntime(snapshot);
      const game = getGame();
      commands = new ApplyScriptCommands(runtime, game.world.width, game.world.height,
        BLOCK_SIZE, (command) => apply(game, command), new Map(palette.map(({ name, id }) => [name, id])));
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
    open: () => { if (available()) show(true); },
    close: () => show(false),
    reset(): void {
      commands?.reset();
      resetSettings();
    },
    setGame(game: ZoneScene): void {
      if (!commands) return;
      commands.setTarget(game.world.width, game.world.height, (command) => apply(game, command));
      resetSettings();
      game.beginScriptStep = commands.beginStep;
    },
  };
}

interface RadianceStartup {
  readonly screen: DemoScreen;
  readonly context: GlContext;
  readonly params: URLSearchParams;
  readonly zone: LoadedZone | null;
  readonly audio: AudioOutput | null;
  readonly title: TitleScreen | null;
  readonly route: readonly RouteTourSegment[] | undefined;
  readonly session: GameSession;
  readonly syncSessionAudio: () => void;
  readonly touchMode: TouchMode;
  readonly startup: StartupGuard;
  readonly buildVersion: string;
  readonly displayVersion: string;
  readonly buildId: string;
  readonly programs: Awaited<ReturnType<typeof prepareRcPrograms>>;
}

function startRadiance({
  screen, context, params, zone, audio, title, route, session, syncSessionAudio, touchMode, startup,
  buildVersion, displayVersion, buildId, programs,
}: RadianceStartup): void {
  const { canvas } = screen;
  const rendererName = context.capabilities.renderer;
  const browser = navigator.userAgent;
  const guess = guessQuality(rendererName, browser, touchMode.active);
  const cache = new QualityCache(rendererName, `${buildVersion}:${buildId}${zone ? ":zone" : ""}`);
  if (params.get("qreset") === "1") cache.clear();
  const benchMode = params.get("bench");
  const fixedBenchmark = parsePreset(benchMode);
  const recording = benchMode === "auto" || fixedBenchmark !== null;
  const legacySync = !zone && benchMode === "sync";
  const forced = fixedBenchmark ?? parsePreset(params.get("q")) ?? parsePreset(params.get("preset"));
  const cached = forced || legacySync ? null : cache.read();
  const useAuto = forced === null && !legacySync;
  session.handle(useAuto ? "quality-auto" : "quality-fixed");
  let selectAtStartup = useAuto && cached === null;
  // Reuse a calibrated higher tier after drawing the first frame at a mobile-friendly tier.
  let deferredPreset = touchMode.active && cached && presetStep(cached) < presetStep("low") ? cached : null;
  let step = presetStep(forced ?? (deferredPreset ? guess.preset : cached) ?? (legacySync ? "medium" : guess.preset));
  let forceByte = params.get("fmt") === "8";
  const seed = recording ? 20261121 : readInteger(params, "seed", 20261121, 0, 0xffffffff);
  const extraLights = recording ? 19 : readInteger(params, "lights", 0, 0, MAX_EXTRA_LIGHTS);
  const requestedSeconds = readInteger(params, "seconds", 60, 1, 60);
  const seconds = zone ? requestedSeconds : Math.max(4, requestedSeconds);
  let consolePanel: ReturnType<typeof mountPythonConsole> | undefined;
  const overlaysAvailable = (): boolean => session.overlaysAvailable;
  let credits: CreditsOverlay | undefined;
  const keyboard = zone && !recording ? new KeyboardPointerInput(canvas,
    () => !session.gameInput, (target) => target instanceof Element && !!credits?.contains(target)) : null;
  const touchInput = keyboard ? new TouchInput() : null;
  const input = keyboard && touchInput ? new CombinedInput(keyboard, touchInput) : null;
  let game = zone ? new ZoneScene(zone, player, input, seed, recording ? route?.[0].seconds ?? seconds : 0,
    creditsDuration) : null;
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
  const bench = recording ? new BenchmarkRun(seconds, scene, game !== null, route) : null;
  const extraCapacity = sandbox && !recording ? XRAY_LIGHT_COUNT : 0;
  let frame = new RenderFrame(game?.spriteCapacity ?? 0, scene.emitterCapacity + extraCapacity, game?.crystals.entities.length);
  const clock = new PerformanceClock();
  const metrics = new BrowserFrameMetrics(bench?.recordGpu);
  const scheduler = new RafScheduler(metrics.observeRaf);
  const pacing = new FramePacing();
  const renderer = new RadianceRenderer(context, canvas, renderScene(scene, game !== null && !recording, extraCapacity),
    QUALITY_STEPS[step], forceByte, metrics, programs);
  step = presetStep(renderer.lightingPreset);
  forceByte = renderer.forcedByte;
  let formatSelection: GameFormat = forceByte ? "rgba8" : "auto";
  if (game) game.probe = renderer;
  let sandboxStress = false;
  const setStress = (enabled: boolean): void => {
    if (game) game.xrayLights = enabled;
    else sandboxStress = enabled;
    renderer.invalidateCascades();
  };
  const xrayState = new XRay(renderer, recording ? undefined : setStress);
  let cursorX = -1, cursorY = -1;
  const trackCursor = (event: PointerEvent): void => {
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    cursorX = x >= 0 && x < 1 && y >= 0 && y < 1 ? x : -1;
    cursorY = cursorX < 0 ? -1 : y;
    renderer.setDebugPointer(cursorX, cursorY);
  };
  const clearCursor = (): void => {
    cursorX = cursorY = -1;
    renderer.setDebugPointer(-1, -1);
  };
  canvas.addEventListener("pointermove", trackCursor);
  canvas.addEventListener("pointerdown", trackCursor);
  canvas.addEventListener("pointerleave", clearCursor);
  window.addEventListener("blur", clearCursor);
  const navigation = new ZoneNavigation(loadPlayableZone, activateZone);
  const menu = game && !params.has("bench") ? new GameMenu(screen, displayVersion, {
    toggle: toggleMenu, restart: restartZone, openCredits, chooseZone,
    choosePreset: setGamePreset, chooseFormat: setGameFormat,
  }) : null;
  const hud = menu ? null : new SandboxHud(screen, QUALITY_STEPS[step], forceByte, guess.software, recording, !game);
  const zoneHud = menu ? new ZoneHud(screen.stage, chooseZone, chooseFireColor, toggleSound) : null;
  const completedZones = new Set<PlayableZone>();
  if (zoneHud && game) {
    screen.controls.textContent = "";
    zoneHud.setZone(parsePlayableZone(game.zone.definition.id), completedZones);
    zoneHud.setBlocked(!!title?.visible);
  }
  const hints = menu ? new ZoneHints(screen.stage) : null;
  const zoneAudio = game && audio ? new ZoneAudio(audio, renderer, game.zone.definition.id, seed,
    params.get("music") === "dawn") : null;
  if (game && zoneAudio && audio) {
    game.audio = zoneAudio;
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
  const quality = new AdaptiveQuality(step, clock.now());
  if (game && !recording) quality.startWindow(clock.now());
  let calibrationSamples: CalibrationSamples = {};
  let hasFrame = false;
  let prepared = legacySync;
  let published = false;
  let touch: TouchControls | undefined;
  let slowSince: number | undefined;

  function syncTouch(): void {
    const creditsActive = game?.credits && game.credits.phase !== "waiting";
    touch?.show(touchMode.active && session.gameInput && !session.zoneFinished && !creditsActive && !xray.isOpen);
  }

  const fixedStep = new FixedStep();
  const buildLiveFrame = (destination: RenderFrame, alpha: number): void => {
    scene.buildFrame(destination, alpha);
    if (sandboxStress) drawXRayLights(destination, destination.cameraX + VIEW_WIDTH / 2, destination.cameraY + VIEW_HEIGHT / 2);
  };
  const loop = new FrameOrchestrator(
    scheduler, fixedStep, renderer, frame, (dt) => scene.simulate(dt),
    bench ? (destination, _alpha, time) => {
      if (bench.buildFrame(destination, time)) renderer.resetGpuSamples();
    } : buildLiveFrame,
    () => {
      if (!session.render || startup.failed) return;
      if (startup.pending) {
        if (!context.canRender) return;
        startup.complete();
      }
      hasFrame = true;
      if (game?.progress.finished && !session.zoneFinished) updateSession("zone-finished");
      hud?.countFrame();
      if (game && zoneHud) zoneHud.setColor(game.selectedColor);
      updateCredits();
      if (touch) syncTouch();
      if (bench) {
        bench.recordFrame(metrics.cpuMs, frame.emitterCount, game?.crystals.activeCount ?? 0);
        if (bench.completed) loop.stop();
        else if (bench.nextSegment) {
          loop.stop();
          queueMicrotask(advanceBenchmarkZone);
        }
      }
    },
    { clock, metrics },
  );
  const stopStartup = startup.stop;
  startup.stop = () => { loop.stop(); touch?.show(false); stopStartup?.(); };
  loop.setSimulationPaused(!session.simulation);

  function resetQualityAfterPause(): void {
    slowSince = undefined;
    pacing.resetEvidence();
    metrics.resetCadence();
    renderer.resetGpuSamples();
    quality.startWindow(clock.now());
    xray.resetMeasurements();
  }

  function updateSession(event: SessionEvent): void {
    const freshWindow = session.handle(event);
    syncSessionAudio();
    loop.setSimulationPaused(!session.simulation);
    if (freshWindow) resetQualityAfterPause();
    if (touch) syncTouch();
  }

  function syncLoop(): void {
    if (!startup.failed && session.render && !bench?.completed) loop.start();
    else {
      loop.stop();
      updateCredits();
    }
  }

  function updateGameHud(): void {
    if (!game || !zoneHud || !hints) return;
    const finished = game.progress.finished;
    const id = parsePlayableZone(game.zone.definition.id);
    if (finished && !completedZones.has(id)) {
      completedZones.add(id);
      zoneHud.setZone(id, completedZones);
    }
    zoneHud.setFinished(finished, game.time);
    zoneHud.setMuted(zoneAudio?.isMuted ?? false);
    if (touch) touch.setColor(game.selectedColor);
    const creditsActive = game.credits && game.credits.phase !== "waiting";
    hints.update(game.hints, !finished && !creditsActive && overlaysAvailable(), touchMode.active);
  }
  const legacyBenchmark = legacySync
    ? new SyncBenchmark(renderer, frame, loop, readInteger(params, "k", 20, 1, 100), hud!.showBenchmark)
    : null;

  const bounds = canvas.getBoundingClientRect();
  let width = recording ? 1920 : bounds.width;
  let height = recording ? 1080 : bounds.height;
  let size = canvasResolution(width, height, recording ? 1 : window.devicePixelRatio, QUALITY_STEPS[step], step === 3);
  const resize = () => {
    size = canvasResolution(width, height, recording ? 1 : window.devicePixelRatio, QUALITY_STEPS[step], step === 3);
    if (size.width === canvas.width && size.height === canvas.height) return;
    slowSince = undefined;
    pacing.resetEvidence();
    renderer.resize(size.width, size.height);
    metrics.resetCadence();
    renderer.resetGpuSamples();
    renderer.resetSyncTimings();
    xray.resetMeasurements();
  };
  const applyStep = (next: QualityStep, byte: boolean): boolean => {
    if (next === step && byte === forceByte) return true;
    try {
      renderer.configure(QUALITY_STEPS[next], byte, frame);
    } catch (error) {
      console.warn(error);
      return false;
    }
    adoptQuality(next, byte);
    return true;
  };
  function adoptQuality(next: QualityStep, byte: boolean): void {
    if (next !== step) bench?.recordChange(next);
    if ((next === 4) !== (step === 4)) {
      pacing.reset();
      scheduler.setVsyncStride(pacing.k);
      bench?.recordPacingChange(next === 4 ? null : pacing.k);
    } else pacing.resetEvidence();
    if (byte !== forceByte) {
      calibrationSamples = {};
      if (session.autoQuality && !bench?.completed) prepared = false;
    }
    step = next;
    slowSince = undefined;
    forceByte = byte;
    if (hud) hud.format.value = byte ? "8" : "auto";
    if (byte) formatSelection = "rgba8";
    else if (formatSelection === "rgba8" || renderer.format !== "RGBA16F") formatSelection = "auto";
    syncQualitySettings();
    syncFormatSettings();
    scheduler.setPotatoCap(step === 4);
    resize();
    metrics.resetCadence();
    renderer.resetSyncTimings();
    xray.resetMeasurements();
    xrayState.invalidateSync();
    xray.syncPreset();
  }
  const applyAdaptiveStep = (next: QualityStep): boolean => applyStep(next, forceByte);
  const pixelsFor = (preset: LightingPreset, half = false) => {
    const target = canvasResolution(width, height, recording ? 1 : window.devicePixelRatio, preset, half);
    return target.width * target.height;
  };
  const calibrator = new QualityCalibrator(renderer, clock, pixelsFor, (preset) => applyStep(presetStep(preset), forceByte));

  const prepare = () => {
    try {
      if (deferredPreset) {
        selectAtStartup = !applyStep(presetStep(deferredPreset), forceByte);
        deferredPreset = null;
      }
      if (session.autoQuality || renderer.timerReliability === "unverified") {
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
      quality.reset(step, clock.now());
      if (bench && !bench.started) bench.start(step, step === 4 ? null : pacing.k);
      bench?.resetFrameTime();
      syncLoop();
    }
  };

  const publish = (run: BenchmarkRun, refreshInterval: RefreshInterval) => {
    const gpu = measureBenchmarkGpu(renderer, frame, game !== null);
    renderer.pollTimers(); // The final sync readbacks make the queued live samples available.
    const report = {
      ...run.summarize(refreshInterval, game?.zone.definition.id),
      ...gpu,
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
      ...(game ? { tour: run.summarizeTour(game.zone.definition.id, game.tourProgress, refreshInterval) } : {}),
      buildVersion,
      buildId,
    };
    published = true;
    window.__SVETOCH_BENCH__ = report;
    console.info(hud!.showReport(report));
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
      syncLoop();
    }
  };

  const measureStress = (): void => {
    if (!hasFrame || !session.render) return;
    const alpha = fixedStep.alpha;
    loop.stop();
    const before = new Float64Array(3), after = new Float64Array(3);
    const sample = (enabled: boolean): number => {
      setStress(enabled);
      frame.clear();
      buildLiveFrame(frame, alpha);
      renderer.resetLightingHistory();
      return renderer.measureRcScene(frame, 4);
    };
    try {
      for (let i = 0; i < before.length; i++) {
        before[i] = sample(false);
        after[i] = sample(true);
      }
      xrayState.rcBefore = before.sort()[1];
      xrayState.rcAfter = after.sort()[1];
    } catch (error) {
      console.warn(error);
    } finally {
      setStress(xrayState.stressEnabled);
      frame.clear();
      buildLiveFrame(frame, alpha);
      renderer.resetLightingHistory();
      renderer.render(frame);
      syncLoop();
    }
  };

  const refresh = () => {
    if (startup.failed || !session.tabVisible) return;
    if (session.calibration && hasFrame && !prepared) prepare();
    if (session.render && hasFrame && prepared && title && session.awaitingStart && !navigation.loading) {
      title.dismiss();
      syncOverlayBlocking();
      updateSession("title-dismissed");
      canvas.focus({ preventScroll: true });
    }
    const now = clock.now();
    const publishBenchmark = session.render && bench?.completed && !published;
    const snapshot = session.render || xray.isOpen
      ? metrics.snapshot(now, renderer.timerReliability === "reliable", pacing.k) : null;
    if (touch && touchMode.active && prepared && session.gameInput && !session.zoneFinished
        && !xray.isOpen && isSlowOnPotato(QUALITY_STEPS[step], snapshot?.frameP50 ?? null)) {
      slowSince ??= now;
      if (now - slowSince >= 1500) touch.warnSlow();
    } else slowSince = undefined;
    if (publishBenchmark && snapshot) publish(bench, snapshot.refreshInterval);
    let pacingChanged = false;
    if (prepared && !bench?.completed && step !== 4 && session.calibration && snapshot) {
      pacingChanged = pacing.observe(snapshot, now);
      if (pacingChanged) {
        scheduler.setVsyncStride(pacing.k);
        bench?.recordPacingChange(pacing.k);
        metrics.resetFrameCadence();
        quality.startWindow(now);
      }
    } else pacing.resetEvidence();
    if (prepared && !bench?.completed && session.quality && snapshot && !pacingChanged) {
      const higher = Math.max(0, step - 1) as QualityStep;
      quality.observe(snapshot, now, {
        pixels: canvas.width * canvas.height,
        nextPixels: pixelsFor(QUALITY_STEPS[higher], higher === 3),
        samples: calibrationSamples,
      }, applyAdaptiveStep);
    }
    hud?.refresh(now, renderer.format, scene.selectedColor, xrayState.bounce);
    const fps = fpsFromCadence(snapshot?.frameP50 ?? null);
    zoneHud?.setPerformance(now, QUALITY_STEPS[step], renderer.format, fps);
    if (title?.visible) {
      if (prepared) title.setQuality(QUALITY_STEPS[step], fps);
      else title.setCalibrating();
    }
    updateGameHud();
    if (xray.isOpen && snapshot) {
      const canMeasure = session.render && hasFrame && (!legacyBenchmark || legacyBenchmark.complete) && (!recording || published);
      if (canMeasure && xrayState.needsAutoSync) measureXRay();
      xray.refresh(snapshot, canMeasure);
    }
  };

  const xray = new XRayPanel(screen, zoneHud?.panel ?? hud!.panel, xrayState,
    { version: buildVersion, browser, renderer: rendererName },
    () => {
      updateSession(xray.isOpen ? "xray-opened" : "xray-closed");
      if (session.render && hasFrame && bench?.completed) renderer.render(frame);
      if (xray.isOpen) refresh();
    },
    () => {
      measureXRay();
      refresh();
    }, () => overlaysAvailable() && !(consolePanel?.isOpen() ?? false), measureStress);
  const xrayToggle = zoneHud?.panel.querySelector<HTMLButtonElement>('button[aria-controls="xray-timing"]');
  if (xrayToggle) {
    setHudShortcut(xrayToggle, "F1", "Рентген", "cyan");
    xrayToggle.setAttribute("aria-label", "F1 Рентген");
  }

  function syncOverlayBlocking(): void {
    const viewing = credits?.viewing ?? false;
    const blocked = viewing || !!title?.visible || !!menu?.isOpen;
    canvas.inert = blocked;
    zoneHud?.setBlocked(blocked);
    credits?.setCovered(blocked);
    title?.setCovered(viewing);
    menu?.setCovered(viewing);
  }

  function updateCredits(): void {
    credits?.update(game?.credits, session.render && overlaysAvailable() && !consolePanel?.isOpen() && !xray.isOpen);
  }

  function openCredits(opener: HTMLButtonElement): void {
    if (!credits || credits.viewing || navigation.loading) return;
    updateSession("credits-opened");
    credits.openView(opener);
    syncOverlayBlocking();
    updateGameHud();
  }

  function closeCredits(): void {
    if (!credits?.viewing) return;
    const opener = credits.closeView();
    updateSession("credits-closed");
    syncOverlayBlocking();
    opener?.focus({ preventScroll: true });
    updateGameHud();
  }

  function setMenuOpen(open: boolean): void {
    if (!menu || !game) return;
    const fromTitle = !!title?.visible;
    const wasOpen = menu.isOpen;
    if (open) {
      menu.setRoute(parsePlayableZone(game.zone.definition.id), completedZones, game.time);
      menu.mute.checked = zoneAudio?.isMuted ?? false;
    }
    if (fromTitle && open) title!.setPickerOpen(true);
    menu.show(open, fromTitle);
    updateSession(open ? "menu-opened" : "menu-closed");
    syncOverlayBlocking();
    if (!open && fromTitle && wasOpen) title!.setPickerOpen(false);
    if (!open && !fromTitle) canvas.focus({ preventScroll: true });
    updateGameHud();
  }

  function restartZone(): void {
    if (!game || navigation.loading) return;
    consolePanel?.reset();
    game.restart();
    updateCredits();
    updateSession("zone-started");
    renderer.resetLightingHistory();
    setMenuOpen(false);
  }

  function activateZone(zone: LoadedZone, tourSeconds = 0): void {
    const next = new ZoneScene(zone, player, input, seed, tourSeconds, creditsDuration);
    const nextFrame = new RenderFrame(next.spriteCapacity, next.emitterCapacity, next.crystals.entities.length);
    next.buildFrame(nextFrame, 1);
    renderer.replaceScene(renderScene(next, !recording), nextFrame);
    pacing.resetEvidence();
    scene = game = next;
    updateSession("zone-started");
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
    zoneHud?.setZone(parsePlayableZone(zone.definition.id), completedZones);
    updateCredits();
    exposeZone(game);
  }

  function advanceBenchmarkZone(): void {
    const next = bench?.nextSegment;
    if (!next) return;
    try {
      renderer.pollTimers();
      activateZone(next.zone, next.seconds);
      bench!.switchZone(game!);
      syncLoop();
    } catch (error) {
      console.error(error);
      screen.showError("Не удалось загрузить следующую зону автотура.");
    }
  }

  function skipCredits(): void {
    game?.credits?.skip();
    updateCredits();
  }

  function chooseZone(id: PlayableZone): void {
    if (game?.zone.definition.id === id && !navigation.loading) {
      if (title?.visible) setMenuOpen(false);
      else restartZone();
      return;
    }
    updateSession("zone-loading");
    const transition = navigation.open(id);
    consolePanel?.close();
    xray.close();
    screen.controls.textContent = "Загрузка зоны…";
    void transition.then((changed) => {
      if (!changed) return;
      updateSession("zone-load-ended");
      screen.controls.textContent = "";
      setMenuOpen(false);
    }).catch((error) => {
      updateSession("zone-load-ended");
      console.error(error);
      screen.controls.textContent = "Не удалось загрузить зону.";
      setMenuOpen(menu?.isOpen ?? false);
    });
  }

  function toggleMenu(): void {
    if (credits?.viewing) closeCredits();
    else if (title?.visible) {
      if (menu?.isOpen) setMenuOpen(false);
    } else if (consolePanel?.isOpen()) consolePanel.close();
    else if (xray.isOpen) xray.close();
    else if (game?.credits?.phase === "rolling") skipCredits();
    else if (menu) setMenuOpen(!menu.isOpen);
  }

  function setManualPreset(preset: LightingPreset): void {
    if (applyStep(presetStep(preset), forceByte)) {
      updateSession("quality-fixed");
      selectAtStartup = false;
      deferredPreset = null;
      legacyBenchmark?.restart();
    }
    syncQualitySettings();
  }

  function syncQualitySettings(): void {
    hud?.setQuality(QUALITY_STEPS[step], step, session.autoQuality);
    menu?.setQuality(QUALITY_STEPS[step], step, session.autoQuality);
  }

  function setGamePreset(preset: LightingPreset | "auto"): void {
    if (preset !== "auto") {
      setManualPreset(preset);
    } else if (!session.autoQuality) {
      updateSession("quality-auto");
      selectAtStartup = true;
      prepared = false;
      title?.setCalibrating();
      syncQualitySettings();
    }
  }

  function syncFormatSettings(): void {
    const { colorBufferFloat, colorBufferHalfFloat } = context.capabilities;
    menu?.setFormat(formatSelection, renderer.format, !!(colorBufferFloat || colorBufferHalfFloat));
  }

  function setGameFormat(format: GameFormat): void {
    if (applyStep(step, format === "rgba8") && (format !== "rgba16f" || renderer.format === "RGBA16F")) {
      formatSelection = format;
    }
    syncFormatSettings();
  }

  function chooseFireColor(index: number): void {
    if (!touchInput || !session.gameInput || session.zoneFinished) return;
    touchInput.press(-1, FIRE_COLOR_ACTIONS[index]);
    touchInput.release(-1);
    canvas.focus({ preventScroll: true });
  }

  function toggleSound(event: MouseEvent): void {
    if (!zoneAudio || !overlaysAvailable()) return;
    zoneAudio.toggleMute();
    if (event.isTrusted && !zoneAudio.isMuted) audio?.start();
    zoneHud?.setMuted(zoneAudio.isMuted);
    canvas.focus({ preventScroll: true });
  }

  let pendingPreset: LightingPreset | undefined;
  let pendingView: DebugView | undefined;
  let scriptUiQueued = false;
  const flushScriptUi = (): void => {
    scriptUiQueued = false;
    if (pendingPreset) setManualPreset(pendingPreset);
    if (pendingView) xray.showView(pendingView);
    pendingPreset = pendingView = undefined;
  };

  const applyScript = (target: ZoneScene, command: ScriptCommand): void => {
    switch (command.type) {
      case "material": renderer.setMaterial(command.material, command.color, command.glow); break;
      case "sky": renderer.setSky(command.color); break;
      case "speed": fixedStep.timeScale = command.value; break;
      case "bounce":
        renderer.setScriptBounce(command.value);
        xrayState.useSceneBounce();
        break;
      case "preset":
      case "view":
        if (command.type === "preset") pendingPreset = command.value;
        else pendingView = command.value;
        if (!scriptUiQueued) {
          scriptUiQueued = true;
          queueMicrotask(flushScriptUi);
        }
        break;
      default:
        target.applyScriptCommand(command);
        if (command.type === "teleport") renderer.resetLightingHistory();
    }
  };

  const scriptSnapshot = (): ScriptSnapshot => {
    const target = game!;
    return buildScriptSnapshot({
      version: buildVersion,
      world: target.world, lava: target.zone.lava, player: target.player,
      cameraX: frame.cameraX, cameraY: frame.cameraY, cursorX, cursorY,
      speed: fixedStep.timeScale,
      frameP50: metrics.snapshot(clock.now(), renderer.timerReliability === "reliable").frameP50,
      passesMs: renderer.readPassTimings().passesMs,
      gi: {
        preset: renderer.lightingPreset, format: renderer.format,
        emitters: frame.emitterCount, bounce: xrayState.bounce, view: xray.isOpen ? xrayState.view : "final",
      },
    });
  };

  const resetScript = (): void => {
    fixedStep.timeScale = 1;
    pendingPreset = pendingView = undefined;
    renderer.resetScriptLighting();
  };

  if (game && zoneHud && menu) {
    consolePanel = mountPythonConsole(screen, zoneHud.panel, () => game!, overlaysAvailable,
      (open) => updateSession(open ? "console-opened" : "console-closed"), scriptSnapshot, applyScript, resetScript);
    credits = new CreditsOverlay(screen.stage, creditsContent, clock, skipCredits, () => chooseZone("zone1"),
      () => xray.showView("final"), () => consolePanel?.open(), openCredits, closeCredits);
    title?.bindCredits(openCredits);
    if (touchInput) {
      const syncTouchMode = (active: boolean): void => {
        screen.main.classList.toggle("touch-device", active);
        if (active && !touch) {
          touch = new TouchControls(screen.stage, touchInput, (event) => { if (event.isTrusted) audio?.start(); });
        }
        syncTouch();
        updateGameHud();
      };
      touchMode.onChange = syncTouchMode;
      syncTouchMode(touchMode.active);
      window.addEventListener("blur", touchInput.clear);
      const preventTouchMenu = (event: MouseEvent): void => { if (touchMode.active) event.preventDefault(); };
      canvas.addEventListener("contextmenu", preventTouchMenu);
      zoneHud.panel.addEventListener("contextmenu", preventTouchMenu);
    }
    menu.mountToggle(zoneHud.panel);
    menu.mute.addEventListener("change", () => {
      zoneAudio?.setMuted(menu.mute.checked);
      zoneHud.setMuted(menu.mute.checked);
    });
    menu.volume.addEventListener("input", () => zoneAudio?.setVolume(menu.volume.valueAsNumber / 100));
    window.addEventListener("keydown", (event) => {
      if (event.isComposing || event.defaultPrevented) return;
      const action = actionForCode(event.code);
      if (credits?.viewing && action !== InputAction.menu) return;
      if (title?.visible && !menu.isOpen && !credits?.viewing) return;
      if (event.code === "Tab" && document.activeElement === canvas && overlaysAvailable()
          && game?.credits && game.credits.phase !== "waiting") {
        event.preventDefault();
        credits?.focus();
      } else if (event.code === "KeyR" && !event.ctrlKey && !event.altKey && !event.metaKey
          && overlaysAvailable() && !consolePanel?.isOpen() && game?.credits && game.credits.phase !== "waiting") {
        event.preventDefault();
        if (!event.repeat) chooseZone("zone1");
      } else if (action === InputAction.menu) {
        event.preventDefault();
        if (!event.repeat) toggleMenu();
      } else if (action === InputAction.mute && menu.isOpen && !event.ctrlKey && !event.altKey && !event.metaKey
          && !event.repeat && zoneAudio) {
        event.preventDefault();
        zoneAudio.toggleMute();
        menu.mute.checked = zoneAudio.isMuted;
        zoneHud.setMuted(zoneAudio.isMuted);
      }
    }, true);
  }

  syncQualitySettings();
  syncFormatSettings();
  hud?.preset.addEventListener("change", () => {
    const next = parsePreset(hud.preset.value);
    if (next) setManualPreset(next);
    canvas.focus({ preventScroll: true });
  });
  hud?.format.addEventListener("change", () => {
    if (applyStep(step, hud.format.value === "8")) legacyBenchmark?.restart();
    hud.format.value = forceByte ? "8" : "auto";
    canvas.focus({ preventScroll: true });
  });
  hud?.material.addEventListener("change", () => {
    if (sandbox) sandbox.selectedMaterial = Number(hud.material.value);
    canvas.focus({ preventScroll: true });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearCursor();
    updateSession(document.hidden ? "tab-hidden" : "tab-visible");
    bench?.resetFrameTime();
    pacing.resetEvidence();
    renderer.resetGpuSamples();
    metrics.resetCadence();
    if (legacyBenchmark) legacyBenchmark.setAvailable(session.render);
    else syncLoop();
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
    if (startup.pending && state === "failed" && context.failureSource === "render") {
      startup.fail("Ошибка рендера WebGL 2 при запуске.");
      return;
    }
    updateSession(rendererEvent(state, context.failureSource));
    if (state === "failed") {
      closeCredits();
      title?.dismiss();
      syncOverlayBlocking();
      updateSession("title-dismissed");
    }
    screen.onStateChange(state);
    if (state === "failed") showRenderRetry(screen, () => {
      context.retry();
      if (context.canRender && !menu?.isOpen && !consolePanel?.isOpen()) canvas.focus({ preventScroll: true });
    });
    if (state !== "active") {
      renderer.resetSyncTimings();
      xray.resetMeasurements();
      xrayState.invalidateSync();
      hasFrame = false;
      bench?.resetFrameTime();
    } else {
      const restored = renderer.lightingPreset !== QUALITY_STEPS[step] || renderer.forcedByte !== forceByte;
      if (restored) {
        adoptQuality(presetStep(renderer.lightingPreset), renderer.forcedByte);
        quality.reset(step, clock.now());
      }
      syncFormatSettings();
      if (!legacySync && !bench?.started && !hasFrame) prepared = false;
      if (!hasFrame && context.canRender) {
        frame.clear();
        buildLiveFrame(frame, 1);
        try {
          renderer.warmUp(frame);
        } catch (error) {
          context.fail(error);
          return;
        }
      }
    }
    if (legacyBenchmark) legacyBenchmark.setAvailable(session.render);
    else syncLoop();
    if (session.render && bench?.completed) renderer.render(frame);
    refresh();
  });
  window.setInterval(refresh, 250);
  if (menu) title?.bindZonePicker(() => { if (!menu.isOpen) setMenuOpen(true); });
}

function rendererEvent(state: RendererState, failure: GlContext["failureSource"]): SessionEvent {
  if (state === "active") return "context-restored";
  if (state === "suspended") return "context-lost";
  return failure === "restore" ? "context-failed" : "render-failed";
}

function showRenderRetry(screen: DemoScreen, retryRender: () => void): void {
  screen.showError("Не удалось запустить рендер WebGL 2. ");
  const status = screen.stage.querySelector<HTMLElement>('[role="status"]')!;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Повторить";
  retry.addEventListener("click", retryRender);
  status.style.zIndex = "3";
  status.append(retry);
  retry.focus({ preventScroll: true });
}

class StartupGuard {
  pending = true;
  failed = false;
  stop?: () => void;

  constructor() {
    window.addEventListener("error", this.onError);
    window.addEventListener("unhandledrejection", this.onRejection);
  }

  complete(): void {
    if (!this.pending) return;
    this.pending = false;
    this.stop = undefined;
    window.removeEventListener("error", this.onError);
    window.removeEventListener("unhandledrejection", this.onRejection);
  }

  fail(reason: string, error?: unknown): void {
    if (!this.pending) return;
    const stop = this.stop;
    this.failed = true;
    this.complete();
    if (error !== undefined) console.error(error);

    const screen = document.createElement("section");
    screen.className = "startup-failure";
    screen.setAttribute("aria-labelledby", "startup-failure-title");
    const card = document.createElement("div");
    const title = document.createElement("h1");
    title.id = "startup-failure-title";
    title.textContent = "Не удалось запустить «Светоч» на этом устройстве";
    const detail = document.createElement("p");
    detail.textContent = reason;
    const advice = document.createElement("p");
    advice.textContent = "Попробуйте Chrome или Firefox на ПК";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Повторить";
    retry.addEventListener("click", () => window.location.reload());
    card.append(title, detail, advice, retry);
    screen.append(card);
    document.body.append(screen);
    const main = document.querySelector<HTMLElement>("body > main");
    if (main) main.hidden = true;
    retry.focus({ preventScroll: true });
    stop?.();
  }

  private readonly onError = (event: ErrorEvent): void => {
    this.fail("Ошибка во время запуска игры.", event.error ?? event.message);
  };

  private readonly onRejection = (event: PromiseRejectionEvent): void => {
    this.fail("Не удалось завершить запуск игры.", event.reason);
  };
}

function initialize(startup: StartupGuard): void {
  const build = window.__SVETOCH_BUILD__;
  const buildVersion = build?.version ?? version;
  const displayVersion = formatVersion(buildVersion) + (build?.commit ? ` · ${build.commit.slice(0, 7)}` : "");
  const buildId = benchmarkBuildId(buildVersion, build);
  const params = new URLSearchParams(window.location.search);
  // Keep the existing sprite-renderer recovery probe and expose GI recovery via ?sandbox&lose=1.
  const core = params.get("demo") === "core" || window.location.search === "?lose=1";
  const sandbox = params.has("sandbox");
  const screen = new DemoScreen(formatVersion(buildVersion), core ? "core" : sandbox ? "sandbox" : "zone");
  const hasZone = !core && !sandbox;
  if (hasZone && !params.has("bench")) {
    screen.main.classList.add("game-screen");
    screen.main.querySelector("header")?.remove();
    screen.controls.classList.add("game-message", "sv-glass");
    screen.controls.setAttribute("aria-live", "polite");
    screen.stage.append(screen.controls);
  }
  const touchMode = new TouchMode();
  const updateLayout = (active: boolean): void => { screen.main.classList.toggle("touch-device", active); };
  touchMode.onChange = updateLayout;
  updateLayout(touchMode.active);

  const benchMode = params.get("bench");
  const audio = hasZone && benchMode !== "auto" && parsePreset(benchMode) === null
    ? new GestureAudioOutput(async (context, players) => {
      const { BrowserAudioOutput } = await import("@infra/webaudio/browser-audio-output");
      return new BrowserAudioOutput(context, players);
    }) : null;
  audio?.setTrack(params.get("zone") === "zone4" || params.get("music") === "dawn" ? "dawn" : "cave");
  const session = new GameSession();
  if (document.hidden) session.handle("tab-hidden");
  const title = audio && !params.has("bench") && params.get("lose") !== "1" && params.get("skipintro") !== "1"
    ? new TitleScreen(screen, displayVersion, () => {
      session.handle("start-requested");
      syncSessionAudio();
      audio.start(true);
    }) : null;
  if (title) session.handle("title-shown");
  let audioAllowed = true;
  function syncSessionAudio(): void {
    if (audioAllowed === session.sound) return;
    audioAllowed = session.sound;
    if (audioAllowed) audio?.resume();
    else audio?.pause();
  }
  syncSessionAudio();
  startup.stop = () => { title?.dismiss(); audio?.pause(); };

  async function loadInitialZone() {
    const route = hasZone && benchMode === "auto" && params.get("zone") === "route"
      ? planRouteTour(await Promise.all(PLAYABLE_ZONES.map(loadPlayableZone)),
        readInteger(params, "seconds", 60, 1, 60))
      : undefined;
    const zone = route?.[0].zone ?? (hasZone ? await loadPlayableZone(parsePlayableZone(params.get("zone"))) : null);
    return { zone, route };
  }

  async function start(context: GlContext): Promise<void> {
    let loadingZone = hasZone;
    const onVisibility = (): void => {
      session.handle(document.hidden ? "tab-hidden" : "tab-visible");
      syncSessionAudio();
    };
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    const disconnect = context.onStateChange((state) => {
      session.handle(rendererEvent(state, context.failureSource));
      syncSessionAudio();
    });
    try {
      const [{ zone, route }, programs] = await Promise.all([
        loadInitialZone(), core ? undefined : prepareRcPrograms(context, hasZone),
      ]);
      if (startup.failed) return;
      loadingZone = false;
      if (core) startCore(screen, context, startup);
      else startRadiance({ screen, context, params, zone, audio, title, route, session, syncSessionAudio,
        touchMode, startup, buildVersion, displayVersion, buildId, programs });
      if (!title?.visible && context.canRender) screen.canvas.focus({ preventScroll: true });
      if (params.get("lose") === "1") context.debugLoseContext();
    } catch (error) {
      startup.fail(loadingZone ? "Не удалось загрузить данные пещеры."
        : "Не удалось подготовить ресурсы WebGL 2.", error);
      context.resources.destroy();
    } finally {
      disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    }
  }

  function boot(): void {
    if (startup.failed) return;
    try {
      const context = GlContext.create(screen.canvas);
      if (context) {
        if (hasZone && !title) screen.controls.textContent = "Загрузка пещеры…";
        void start(context);
        return;
      }
      // GlContext.create returns null both for unavailable WebGL and for a throwing getContext.
      // Probe only on failure so the startup screen can distinguish the exception.
      screen.canvas.getContext("webgl2");
      title?.dismiss();
      audio?.pause();
      screen.showWebglUnavailable(build?.hasVideo === true);
      startup.complete();
    } catch (error) {
      startup.fail("Ошибка при создании контекста WebGL 2.", error);
    }
  }

  if (title) window.requestAnimationFrame(() => { window.setTimeout(boot, 0); });
  else boot();
}

const startup = new StartupGuard();
try {
  initialize(startup);
} catch (error) {
  startup.fail("Ошибка при подготовке игрового экрана.", error);
}
