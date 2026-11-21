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
  private cursorX = -1;
  private cursorY = -1;
  private aimX = 0;
  private aimY = 0;
  private pointerPressed = false;
  private wheel = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly isBlocked: () => boolean = () => false,
    private readonly isOverlayFocused?: (target: EventTarget | null) => boolean,
  ) {
    const options = { signal: this.listeners.signal };
    window.addEventListener("keydown", this.onKeyDown, options);
    window.addEventListener("keyup", this.onKeyUp, options);
    window.addEventListener("blur", this.clearActions, options);
    canvas.addEventListener("blur", this.onCanvasBlur, options);
    document.addEventListener("visibilitychange", this.onVisibilityChange, options);
    canvas.addEventListener("wheel", this.onWheel, { ...options, passive: false });
    canvas.addEventListener("pointerdown", this.onPointerDown, options);
    canvas.addEventListener("pointermove", this.onPointerMove, options);
    canvas.addEventListener("pointerleave", this.clearCursor, options);
    window.addEventListener("pointerup", this.onPointerEnd, options);
    window.addEventListener("pointercancel", this.onPointerEnd, options);
    canvas.addEventListener("lostpointercapture", this.onPointerEnd, options);
  }

  read(state: InputState): void {
    if (this.isBlocked() && (this.keyboardActions || this.throwPointerId !== undefined
        || this.pressed || this.wheel)) this.clearActions();
    state.actions = this.keyboardActions | (this.throwPointerId === undefined ? 0 : InputAction.throw);
    state.pressed = this.pressed;
    this.pressed = 0;
    state.pointerX = this.pointerX;
    state.pointerY = this.pointerY;
    state.cursorX = this.cursorX;
    state.cursorY = this.cursorY;
    state.aimX = this.aimX;
    state.aimY = this.aimY;
    state.pointerPressed = this.pointerPressed;
    state.wheel = this.wheel;
    this.pointerPressed = false;
    this.wheel = 0;
  }

  dispose(): void {
    this.listeners.abort();
    this.clearActions();
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const gameFocused = document.activeElement === this.canvas && document.hasFocus();
    const blocked = this.isBlocked();
    const overlayControls = document.hasFocus() && this.isOverlayFocused?.(document.activeElement)
      && event.code !== "Space" && event.code !== "Tab";
    if (shouldPreventDefault(event.code, gameFocused || !!overlayControls, blocked)) event.preventDefault();
    if ((!gameFocused && !overlayControls) || blocked) return;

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

  private readonly onCanvasBlur = (event: FocusEvent): void => {
    if (!this.isOverlayFocused?.(event.relatedTarget)) this.clearActions();
  };

  private readonly clearActions = (): void => {
    this.heldCodes.clear();
    this.keyboardActions = 0;
    this.throwPointerId = undefined;
    this.pressed = 0;
    this.pointerPressed = false;
    this.wheel = 0;
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.clearActions();
      this.clearCursor();
    }
  };

  private readonly clearCursor = (): void => {
    this.cursorX = this.cursorY = -1;
  };

  private updatePointer(event: PointerEvent): boolean {
    const bounds = this.canvas.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return false;
    const x = (event.clientX - bounds.left) / bounds.width;
    const y = (event.clientY - bounds.top) / bounds.height;
    this.pointerX = x * this.canvas.width;
    this.pointerY = y * this.canvas.height;
    if (x >= 0 && x < 1 && y >= 0 && y < 1) {
      this.cursorX = x;
      this.cursorY = y;
    } else this.clearCursor();
    return true;
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.updatePointer(event)) return;
    if (event.button !== 0 || this.isBlocked() || this.throwPointerId !== undefined) return;
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture(event.pointerId);
    this.throwPointerId = event.pointerId;
    this.aimX = this.pointerX / this.canvas.width;
    this.aimY = this.pointerY / this.canvas.height;
    this.pointerPressed = true;
    this.pressed |= InputAction.throw;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (document.activeElement !== this.canvas || this.isBlocked() || event.ctrlKey || event.deltaY === 0) return;
    event.preventDefault();
    this.wheel = (this.wheel + Math.sign(event.deltaY)) % 4;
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
