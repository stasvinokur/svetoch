import { InputAction } from "../dto/input-state";

const bindings = new Map<string, InputAction>([
  ["KeyA", InputAction.moveLeft],
  ["ArrowLeft", InputAction.moveLeft],
  ["KeyD", InputAction.moveRight],
  ["ArrowRight", InputAction.moveRight],
  ["Space", InputAction.jump],
  ["KeyW", InputAction.jump],
  ["ArrowUp", InputAction.jump],
  ["KeyF", InputAction.throw],
  ["Digit1", InputAction.color1],
  ["Digit2", InputAction.color2],
  ["Digit3", InputAction.color3],
  ["Digit4", InputAction.color4],
  ["KeyE", InputAction.interact],
  ["F1", InputAction.toggleXRay],
  ["KeyX", InputAction.toggleXRay],
  ["Backquote", InputAction.toggleConsole],
  ["IntlBackslash", InputAction.toggleConsole],
  ["Escape", InputAction.menu],
  ["KeyM", InputAction.mute],
]);

const gameOnlyDefaults = new Set(["Space", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "F1", "Backquote", "Tab"]);

export function actionForCode(code: string): InputAction | undefined {
  return bindings.get(code);
}

export function shouldPreventDefault(code: string, gameFocused: boolean, consoleOpen: boolean): boolean {
  return gameFocused && !consoleOpen && gameOnlyDefaults.has(code);
}
