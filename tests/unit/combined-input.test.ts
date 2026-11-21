import { expect, test } from "vitest";
import { InputAction, InputState } from "@app/dto/input-state";
import { CombinedInput } from "@app/engine/combined-input";
import type { InputSource } from "@app/ports/input-source";

class MemoryInput implements InputSource {
  private pointers = new Map<number, InputAction>();
  pressed = 0;
  aimX = 0;
  aimY = 0;
  pointerPressed = false;
  wheel = 0;

  press(id: number, action: InputAction): void {
    this.pointers.set(id, action);
    this.pressed |= action;
  }

  release(id: number): void { this.pointers.delete(id); }

  read(state: InputState): void {
    state.actions = 0;
    for (const action of this.pointers.values()) state.actions |= action;
    state.pressed = this.pressed;
    state.aimX = this.aimX;
    state.aimY = this.aimY;
    state.pointerPressed = this.pointerPressed;
    state.wheel = this.wheel;
    this.pressed = this.wheel = 0;
    this.pointerPressed = false;
  }
}

test("combines held keyboard and multitouch actions and consumes each press once", () => {
  const keyboard = new MemoryInput();
  const touch = new MemoryInput();
  const input = new CombinedInput(keyboard, touch);
  const state = new InputState();

  keyboard.press(1, InputAction.moveRight);
  touch.press(10, InputAction.moveRight);
  touch.press(11, InputAction.jump);
  touch.press(12, InputAction.interact);
  touch.release(12);
  input.read(state);
  expect(state.actions).toBe(InputAction.moveRight | InputAction.jump);
  expect(state.pressed).toBe(InputAction.moveRight | InputAction.jump | InputAction.interact);

  keyboard.release(1);
  input.read(state);
  expect(state.actions).toBe(InputAction.moveRight | InputAction.jump);
  expect(state.pressed).toBe(0);

  touch.release(10);
  input.read(state);
  expect(state.actions).toBe(InputAction.jump);

  touch.release(11);
  input.read(state);
  expect(state.actions).toBe(0);
});

test("keeps scene aim and combines pending color steps from both sources", () => {
  const keyboard = new MemoryInput();
  const touch = new MemoryInput();
  const input = new CombinedInput(keyboard, touch);
  const state = new InputState();

  keyboard.aimX = 0.5;
  keyboard.aimY = 0.3;
  keyboard.pointerPressed = true;
  keyboard.pressed = InputAction.throw;
  keyboard.wheel = 3;
  touch.wheel = 2;
  input.read(state);
  expect(state.wasPressed(InputAction.throw)).toBe(true);
  expect(state.pointerPressed).toBe(true);
  expect(state.aimX).toBe(0.5);
  expect(state.aimY).toBe(0.3);
  expect(state.wheel).toBe(1);

  input.read(state);
  expect(state.pointerPressed).toBe(false);
  expect(state.pressed).toBe(0);
  expect(state.wheel).toBe(0);
});
