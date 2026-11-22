import { expect, test } from "vitest";
import { InputAction } from "@app/dto/input-state";
import { RenderFrame } from "@app/dto/render-frame";
import { FrameOrchestrator } from "@app/engine/frame-orchestrator";
import { DemoScene } from "@app/game/demo-scene";
import type { FrameCallback, FrameScheduler, PauseCallback } from "@app/ports/frame-scheduler";
import type { Renderer, RendererStateListener } from "@app/ports/renderer";
import { FIXED_STEP_SECONDS, FixedStep } from "@domain/engine/sim/fixed-step";

class MemoryScheduler implements FrameScheduler {
  private onFrame: FrameCallback | undefined;
  private onPauseChange: PauseCallback | undefined;
  private stride = 1;
  private refreshes = 0;

  constructor(private paused = false) {}

  start(onFrame: FrameCallback, onPauseChange: PauseCallback): void {
    this.onFrame = onFrame;
    this.onPauseChange = onPauseChange;
    onPauseChange(this.paused);
  }

  setVsyncStride(k: number): void { this.stride = k; }

  stop(): void {
    this.onFrame = undefined;
    this.onPauseChange = undefined;
    this.refreshes = 0;
  }

  frameAt(timeMs: number): void {
    if (this.onFrame && this.refreshes++ % this.stride === 0) this.onFrame(timeMs);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.onPauseChange?.(paused);
  }
}

class MemoryRenderer implements Renderer {
  readonly frames: RenderFrame[] = [];
  readonly cameraPositions: number[] = [];
  readonly spriteCounts: number[] = [];
  width = 0;
  height = 0;

  render(frame: RenderFrame): void {
    this.frames.push(frame);
    this.cameraPositions.push(frame.cameraX);
    this.spriteCounts.push(frame.spriteCount);
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  onStateChange(listener: RendererStateListener): () => void {
    listener("active");
    return () => {};
  }
}

const STEP_MS = FIXED_STEP_SECONDS * 1000;

function setup(initiallyPaused = false) {
  const scheduler = new MemoryScheduler(initiallyPaused);
  const renderer = new MemoryRenderer();
  const frame = new RenderFrame(4, 0);
  const fixedStep = new FixedStep();
  const steps: number[] = [];
  let previous = 0;
  let current = 0;
  const orchestrator = new FrameOrchestrator(scheduler, fixedStep, renderer, frame, (dt) => {
    steps.push(dt);
    previous = current;
    current += 1;
  }, (destination, alpha) => {
    destination.setCamera(previous, 0, current, 0, alpha);
    destination.addSprite(current, 0, 1, 1, 0xffffffff);
  });
  orchestrator.start();
  return { scheduler, renderer, frame, fixedStep, steps, orchestrator };
}

test("simulates before interpolation, renders once per frame, and always reuses the same DTO", () => {
  const { scheduler, renderer, frame, steps } = setup();

  scheduler.frameAt(0);
  scheduler.frameAt(STEP_MS * 0.5);
  expect(steps).toHaveLength(0);
  scheduler.frameAt(STEP_MS * 2.5);
  expect(steps).toEqual([FIXED_STEP_SECONDS, FIXED_STEP_SECONDS]);
  expect(renderer.cameraPositions[2]).toBeCloseTo(1.5);
  scheduler.frameAt(1000);
  expect(steps).toHaveLength(7);
  expect(renderer.cameraPositions[3]).toBe(6);

  expect(renderer.frames).toHaveLength(4);
  expect(renderer.spriteCounts).toEqual([1, 1, 1, 1]);
  for (const rendered of renderer.frames) expect(rendered).toBe(frame);
});

test("ignores frames while paused, then drops elapsed time and the prior fraction", () => {
  const { scheduler, renderer, fixedStep, steps } = setup();
  scheduler.frameAt(0);
  scheduler.frameAt(STEP_MS * 0.75);
  expect(fixedStep.alpha).toBeCloseTo(0.75);

  scheduler.setPaused(true);
  scheduler.frameAt(1000);
  expect(steps).toHaveLength(0);
  expect(renderer.frames).toHaveLength(2);

  scheduler.setPaused(false);
  scheduler.frameAt(2000);
  expect(fixedStep.alpha).toBe(0);
  scheduler.frameAt(2000 + STEP_MS * 0.5);
  expect(steps).toHaveLength(0);
  expect(fixedStep.alpha).toBeCloseTo(0.5);
  scheduler.frameAt(2000 + STEP_MS * 1.25);
  expect(steps).toEqual([FIXED_STEP_SECONDS]);
  expect(renderer.frames).toHaveLength(5);
});

test("respects initial visibility and starts a fresh timeline after a stop", () => {
  const { scheduler, renderer, steps, orchestrator } = setup(true);
  scheduler.frameAt(0);
  expect(renderer.frames).toHaveLength(0);

  scheduler.setPaused(false);
  scheduler.frameAt(100);
  orchestrator.stop();
  scheduler.frameAt(1000);
  orchestrator.start();
  scheduler.frameAt(2000);

  expect(renderer.frames).toHaveLength(2);
  expect(steps).toHaveLength(0);
});

test("a menu pause preserves the scene and never catches up time spent in the menu", () => {
  const { scheduler, renderer, steps, orchestrator } = setup();
  scheduler.frameAt(0);
  scheduler.frameAt(STEP_MS * 1.5);
  const before = renderer.cameraPositions.at(-1);

  orchestrator.setSimulationPaused(true);
  scheduler.frameAt(1000);
  scheduler.frameAt(20_000);
  expect(steps).toHaveLength(1);
  expect(renderer.cameraPositions.slice(-2)).toEqual([before, before]);

  orchestrator.setSimulationPaused(false);
  scheduler.frameAt(30_000);
  expect(steps).toHaveLength(1);
  scheduler.frameAt(30_000 + STEP_MS);
  expect(steps).toHaveLength(2);
});

test("keeps a jump tap pending through render frames without simulation steps", () => {
  const scheduler = new MemoryScheduler();
  const renderer = new MemoryRenderer();
  const frame = new RenderFrame(8, 4);
  let pressed = 0;
  const scene = new DemoScene({
    read(state) {
      state.actions = 0;
      state.pressed = pressed;
      pressed = 0;
      state.pointerX = 0;
      state.pointerY = 0;
    },
  });
  const orchestrator = new FrameOrchestrator(scheduler, new FixedStep(), renderer, frame, scene.simulate, scene.buildFrame);
  orchestrator.start();
  scheduler.frameAt(0);
  const groundY = frame.spriteY[frame.spriteCount - 1];

  pressed = InputAction.jump;
  scheduler.frameAt(STEP_MS * 0.25);
  scheduler.frameAt(STEP_MS * 0.75);
  expect(renderer.frames).toHaveLength(3);
  expect(frame.spriteY[frame.spriteCount - 1]).toBe(groundY);

  scheduler.frameAt(STEP_MS * 1.5);
  expect(frame.spriteY[frame.spriteCount - 1]).toBeLessThan(groundY);
});
