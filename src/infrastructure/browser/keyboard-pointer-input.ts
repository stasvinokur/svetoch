import { InputAction, type InputState } from "@app/dto/input-state";
import { actionForCode, shouldPreventDefault } from "@app/engine/key-bindings";
import type { InputSource } from "@app/ports/input-source";

export class KeyboardPointerInput implements InputSource {
  private readonly listeners = new AbortController();
  private readonly heldCodes = new Set<string>();
  private keyboardActions = 0;
  private pressed = 0;
  private throwPointerId: number | undefined;
  private pointerX = 0;
  private pointerY = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly isConsoleOpen: () => boolean = () => false,
  ) {
    const options = { signal: this.listeners.signal };
    window.addEventListener("keydown", this.onKeyDown, options);
    window.addEventListener("keyup", this.onKeyUp, options);
    window.addEventListener("blur", this.clearActions, options);
    canvas.addEventListener("blur", this.clearActions, options);
    document.addEventListener("visibilitychange", this.onVisibilityChange, options);
    canvas.addEventListener("pointerdown", this.onPointerDown, options);
    canvas.addEventListener("pointermove", this.onPointerMove, options);
    window.addEventListener("pointerup", this.onPointerEnd, options);
    window.addEventListener("pointercancel", this.onPointerEnd, options);
    canvas.addEventListener("lostpointercapture", this.onPointerEnd, options);
  }

  read(state: InputState): void {
    state.actions = this.keyboardActions | (this.throwPointerId === undefined ? 0 : InputAction.throw);
    state.pressed = this.pressed;
    this.pressed = 0;
    state.pointerX = this.pointerX;
    state.pointerY = this.pointerY;
  }

  dispose(): void {
    this.listeners.abort();
    this.clearActions();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const gameFocused = document.activeElement === this.canvas && document.hasFocus();
    const consoleOpen = this.isConsoleOpen();
    if (shouldPreventDefault(event.code, gameFocused, consoleOpen)) event.preventDefault();
    if (!gameFocused || consoleOpen) return;

    const action = actionForCode(event.code);
    if (action === undefined) return;
    this.heldCodes.add(event.code);
    this.keyboardActions |= action;
    if (!event.repeat) this.pressed |= action;
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (!this.heldCodes.delete(event.code)) return;
    // An action stays held while any of its physical keys are held.
    this.keyboardActions = 0;
    for (const code of this.heldCodes) {
      this.keyboardActions |= actionForCode(code) ?? 0;
    }
  };

  private readonly clearActions = (): void => {
    this.heldCodes.clear();
    this.keyboardActions = 0;
    this.throwPointerId = undefined;
    this.pressed = 0;
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) this.clearActions();
  };

  private updatePointer(event: PointerEvent): void {
    const bounds = this.canvas.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return;
    this.pointerX = (event.clientX - bounds.left) * this.canvas.width / bounds.width;
    this.pointerY = (event.clientY - bounds.top) * this.canvas.height / bounds.height;
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.updatePointer(event);
    if (event.button !== 0 || this.isConsoleOpen() || this.throwPointerId !== undefined) return;
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture(event.pointerId);
    this.throwPointerId = event.pointerId;
    this.pressed |= InputAction.throw;
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    this.updatePointer(event);
    if ((event.buttons & 1) === 0 && event.pointerId === this.throwPointerId) {
      this.throwPointerId = undefined;
    }
  };

  private readonly onPointerEnd = (event: PointerEvent): void => {
    if (event.pointerId !== this.throwPointerId) return;
    this.updatePointer(event);
    this.throwPointerId = undefined;
  };
}
