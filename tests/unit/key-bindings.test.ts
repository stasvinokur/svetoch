import { expect, test } from "vitest";
import { InputAction } from "@app/dto/input-state";
import { actionForCode, shouldPreventDefault } from "@app/engine/key-bindings";

test.each([
  [InputAction.moveLeft, ["KeyA", "ArrowLeft"]],
  [InputAction.moveRight, ["KeyD", "ArrowRight"]],
  [InputAction.jump, ["Space", "KeyW", "ArrowUp"]],
  [InputAction.throw, ["KeyF"]],
  [InputAction.color1, ["Digit1"]],
  [InputAction.color2, ["Digit2"]],
  [InputAction.color3, ["Digit3"]],
  [InputAction.color4, ["Digit4"]],
  [InputAction.interact, ["KeyE"]],
  [InputAction.toggleXRay, ["F1", "KeyX"]],
  [InputAction.toggleConsole, ["Backquote", "IntlBackslash"]],
  [InputAction.menu, ["Escape"]],
  [InputAction.mute, ["KeyM"]],
] as const)("maps physical codes to action %i", (action, codes) => {
  for (const code of codes) expect(actionForCode(code)).toBe(action);
});

test("only maps bound physical codes", () => {
  expect(actionForCode("ф")).toBeUndefined();
  expect(actionForCode("a")).toBeUndefined();
  expect(actionForCode("KeyB")).toBeUndefined();
});

test.each(["Space", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "F1", "Backquote", "Tab"])(
  "blocks %s browser defaults only while the game is focused and the console is closed",
  (code) => {
    expect(shouldPreventDefault(code, true, false)).toBe(true);
    expect(shouldPreventDefault(code, false, false)).toBe(false);
    expect(shouldPreventDefault(code, true, true)).toBe(false);
    expect(shouldPreventDefault(code, false, true)).toBe(false);
  },
);

test("lets other codes keep their browser defaults", () => {
  expect(shouldPreventDefault("KeyA", true, false)).toBe(false);
  expect(shouldPreventDefault("Escape", true, false)).toBe(false);
});
