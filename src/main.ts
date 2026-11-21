import { RenderFrame } from "@app/dto/render-frame";
import { FrameOrchestrator } from "@app/engine/frame-orchestrator";
import { DemoScene, SCENE_HEIGHT, SCENE_WIDTH } from "@app/game/demo-scene";
import type { Renderer } from "@app/ports/renderer";
import { FixedStep } from "@domain/engine/sim/fixed-step";
import { formatVersion } from "@domain/game/version";
import { KeyboardPointerInput } from "@infra/browser/keyboard-pointer-input";
import { PerformanceClock } from "@infra/browser/performance-clock";
import { RafScheduler } from "@infra/browser/raf-scheduler";
import { GlContext } from "@infra/webgl2/gl-context";
import { WebglRenderer } from "@infra/webgl2/webgl-renderer";
import { version } from "../package.json";
import "./demo.css";

const title = document.createElement("h1");
title.textContent = "Светоч";

const versionLine = document.createElement("span");
versionLine.textContent = formatVersion(version);

const header = document.createElement("header");
header.append(title, versionLine);

const canvas = document.createElement("canvas");
canvas.tabIndex = 0;
canvas.setAttribute("aria-label", "Демонстрационная сцена «Светоча»");

const status = document.createElement("p");
status.setAttribute("role", "status");
status.hidden = true;

const stage = document.createElement("div");
stage.className = "stage";
stage.append(canvas, status);

const controls = document.createElement("p");
controls.textContent = "A / D или ← / → — ходьба · W, ↑ или пробел — прыжок";

const screen = document.createElement("main");
screen.append(header, stage, controls);
document.body.append(screen);

function showError(message: string): void {
  status.textContent = message;
  status.hidden = false;
  controls.hidden = true;
}

function startDemo(): void {
  const context = GlContext.create(canvas);
  if (!context) {
    showError("Для запуска «Светоча» нужен браузер с поддержкой WebGL 2.");
    return;
  }

  const frame = new RenderFrame(16, 8);
  let renderer: Renderer;
  try {
    renderer = new WebglRenderer(context, canvas, frame.spriteX.length + frame.emitterX.length);
  } catch (error) {
    context.resources.destroy();
    console.error(error);
    showError("Не удалось запустить WebGL 2.");
    return;
  }

  renderer.resize(SCENE_WIDTH, SCENE_HEIGHT);
  renderer.onStateChange((state) => {
    if (state === "failed") {
      showError("Не удалось восстановить WebGL 2.");
      return;
    }
    status.hidden = state === "active";
    status.textContent = state === "suspended" ? "Видеокарта сброшена, восстанавливаем…" : "";
    controls.hidden = false;
  });

  const scene = new DemoScene(new KeyboardPointerInput(canvas));
  const scheduler = new RafScheduler(new PerformanceClock());
  const orchestrator = new FrameOrchestrator(scheduler, new FixedStep(), renderer, frame, scene.simulate, scene.buildFrame);
  canvas.focus({ preventScroll: true });
  orchestrator.start();

  if (new URLSearchParams(window.location.search).get("lose") === "1") context.debugLoseContext();
}

startDemo();
