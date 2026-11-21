import { afterEach, expect, test, vi } from "vitest";
import { InputAction, InputState } from "@app/dto/input-state";
import { KeyboardPointerInput } from "@infra/browser/keyboard-pointer-input";

function setup(isConsoleOpen?: () => boolean) {
  const canvas = Object.assign(new EventTarget(), {
    width: 640,
    height: 360,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    focus() {},
    setPointerCapture() {},
  });
  const browserWindow = new EventTarget();
  const browserDocument = Object.assign(new EventTarget(), {
    activeElement: canvas,
    hasFocus: () => true,
    hidden: false,
  });
  vi.stubGlobal("window", browserWindow);
  vi.stubGlobal("document", browserDocument);

  const input = new KeyboardPointerInput(canvas as unknown as HTMLCanvasElement, isConsoleOpen);
  const state = new InputState();
  return { canvas, browserWindow, browserDocument, input, state };
}

function key(target: EventTarget, type: "keydown" | "keyup", code: string, repeat = false): void {
  target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code, repeat }));
}

function pointer(target: EventTarget, type: "pointerdown" | "pointerup"): void {
  target.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerId: 1, clientX: 10, clientY: 20 }));
}

afterEach(() => vi.unstubAllGlobals());

test("delivers a keyboard tap once while keeping the held actions intact", () => {
  const { browserWindow, input, state } = setup();
  key(browserWindow, "keydown", "KeyD");
  input.read(state);
  expect(state.actions).toBe(InputAction.moveRight);

  key(browserWindow, "keydown", "Space");
  key(browserWindow, "keyup", "Space");
  input.read(state);
  expect(state.wasPressed(InputAction.jump)).toBe(true);
  expect(state.actions).toBe(InputAction.moveRight);

  input.read(state);
  expect(state.wasPressed(InputAction.jump)).toBe(false);
  expect(state.actions).toBe(InputAction.moveRight);
});

test("opening the console discards held and pending game input and keeps the cursor position", () => {
  let opened = false;
  const { canvas, browserWindow, input, state } = setup(() => opened);
  key(browserWindow, "keydown", "KeyD");
  pointer(canvas, "pointerdown");
  opened = true;
  key(browserWindow, "keydown", "KeyF");
  input.read(state);
  expect(state.actions).toBe(0);
  expect(state.pressed).toBe(0);
  expect(state.cursorX).toBeCloseTo(10 / 640);
  expect(state.cursorY).toBeCloseTo(20 / 360);
  opened = false;
  input.read(state);
  expect(state.actions).toBe(0);
});

test("keeps a repeating key held without emitting another press", () => {
  const { browserWindow, input, state } = setup();
  key(browserWindow, "keydown", "Space");
  input.read(state);
  expect(state.wasPressed(InputAction.jump)).toBe(true);

  key(browserWindow, "keydown", "Space", true);
  input.read(state);
  expect(state.isDown(InputAction.jump)).toBe(true);
  expect(state.wasPressed(InputAction.jump)).toBe(false);
});

test("delivers a pointer tap once after release", () => {
  const { canvas, browserWindow, input, state } = setup();
  pointer(canvas, "pointerdown");
  pointer(browserWindow, "pointerup");
  input.read(state);
  expect(state.wasPressed(InputAction.throw)).toBe(true);
  expect(state.isDown(InputAction.throw)).toBe(false);

  input.read(state);
  expect(state.wasPressed(InputAction.throw)).toBe(false);
});

test.each(["window blur", "canvas blur", "hidden tab"])("clears held actions and pending presses on %s", (event) => {
  const { canvas, browserWindow, browserDocument, input, state } = setup();
  key(browserWindow, "keydown", "Space");
  pointer(canvas, "pointerdown");

  if (event === "hidden tab") {
    browserDocument.hidden = true;
    browserDocument.dispatchEvent(new Event("visibilitychange"));
  } else {
    const target = event === "canvas blur" ? canvas : browserWindow;
    target.dispatchEvent(new Event("blur"));
  }

  input.read(state);
  expect(state.actions).toBe(0);
  expect(state.pressed).toBe(0);
});

test("uses physical codes when the key value is Cyrillic", () => {
  const { browserWindow, input, state } = setup();
  browserWindow.dispatchEvent(Object.assign(new Event("keydown"), { code: "KeyD", key: "в" }));
  input.read(state);
  expect(state.isDown(InputAction.moveRight)).toBe(true);
});

test("accumulates wheel direction and consumes it in a single read", () => {
  const { canvas, input, state } = setup();
  const down = Object.assign(new Event("wheel", { cancelable: true }), { deltaY: 100 });
  expect(canvas.dispatchEvent(down)).toBe(false);
  canvas.dispatchEvent(Object.assign(new Event("wheel", { cancelable: true }), { deltaY: 20 }));
  canvas.dispatchEvent(Object.assign(new Event("wheel", { cancelable: true }), { deltaY: -100 }));
  input.read(state);
  expect(state.wheel).toBe(1);
  input.read(state);
  expect(state.wheel).toBe(0);
});

test("keeps the aim at the click position across pointer moves and backbuffer resize", () => {
  const { canvas, browserWindow, input, state } = setup();
  pointer(canvas, "pointerdown");
  canvas.width = 320;
  canvas.height = 180;
  browserWindow.dispatchEvent(Object.assign(new Event("pointerup"), {
    pointerId: 1, clientX: 30, clientY: 60,
  }));
  input.read(state);
  expect(state.pointerPressed).toBe(true);
  expect(state.aimX).toBeCloseTo(10 / 640);
  expect(state.aimY).toBeCloseTo(20 / 360);
  expect(state.pointerX).toBe(15);
  expect(state.pointerY).toBe(30);
  input.read(state);
  expect(state.pointerPressed).toBe(false);
});
