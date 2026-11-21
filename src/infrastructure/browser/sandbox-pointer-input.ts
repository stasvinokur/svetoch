import { Brush, SandboxAction, type SandboxInput, type SandboxInputState } from "@app/ports/sandbox-input";
import { VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";

const KEY_ACTIONS: Readonly<Record<string, number | undefined>> = {
  KeyA: SandboxAction.left, ArrowLeft: SandboxAction.left,
  KeyD: SandboxAction.right, ArrowRight: SandboxAction.right,
  KeyW: SandboxAction.up, ArrowUp: SandboxAction.up,
  KeyS: SandboxAction.down, ArrowDown: SandboxAction.down,
  Digit1: SandboxAction.orange, Digit2: SandboxAction.cyan,
  Digit3: SandboxAction.red, Digit4: SandboxAction.purple,
  KeyC: SandboxAction.clear, KeyB: SandboxAction.bounce,
};

export class SandboxPointerInput implements SandboxInput {
  private readonly keys = new Set<string>();
  private held = 0;
  private pressed = 0;
  private panX = 0;
  private panY = 0;
  private pointerX = VIEW_WIDTH / 2;
  private pointerY = VIEW_HEIGHT / 2;
  private brushX = this.pointerX;
  private brushY = this.pointerY;
  private rawX = this.pointerX;
  private rawY = this.pointerY;
  private pointerId: number | undefined;
  private button = -1;
  private brush: Brush = Brush.idle;
  private pendingBrush: Brush = Brush.idle;
  private strokeStarted = false;
  private strokeX = 0;
  private strokeY = 0;
  private placeLight = false;
  private lightX = 0;
  private lightY = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.reset);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    canvas.addEventListener("blur", this.reset);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerCancel);
    canvas.addEventListener("lostpointercapture", this.onPointerCancel);
    canvas.addEventListener("contextmenu", this.preventDefault);
    canvas.addEventListener("auxclick", this.preventDefault);
  }

  read(state: SandboxInputState): void {
    state.held = this.held;
    state.pressed = this.pressed;
    state.panX = this.panX;
    state.panY = this.panY;
    state.pointerX = this.brushX;
    state.pointerY = this.brushY;
    state.brush = this.pendingBrush || this.brush;
    state.strokeStarted = this.strokeStarted;
    state.strokeX = this.strokeX;
    state.strokeY = this.strokeY;
    state.placeLight = this.placeLight;
    state.lightX = this.lightX;
    state.lightY = this.lightY;
    this.pressed = this.panX = this.panY = 0;
    this.pendingBrush = Brush.idle;
    this.strokeStarted = this.placeLight = false;
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (document.activeElement !== this.canvas || event.ctrlKey || event.metaKey) return;
    if (event.code === "KeyL") {
      event.preventDefault();
      if (!event.repeat) this.queueLight();
      return;
    }
    const action = KEY_ACTIONS[event.code];
    if (!action) return;
    event.preventDefault();
    this.keys.add(event.code);
    this.held |= action;
    if (!event.repeat) this.pressed |= action;
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (!this.keys.delete(event.code)) return;
    this.held = 0;
    for (const code of this.keys) this.held |= KEY_ACTIONS[code] ?? 0;
  };

  private readonly reset = (): void => {
    this.keys.clear();
    this.held = this.pressed = this.panX = this.panY = 0;
    this.brush = this.pendingBrush = Brush.idle;
    this.strokeStarted = this.placeLight = false;
    this.pointerId = undefined;
    this.button = -1;
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) this.reset();
  };

  private readonly preventDefault = (event: Event): void => { event.preventDefault(); };

  private updatePointer(event: PointerEvent): void {
    const bounds = this.canvas.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return;
    this.rawX = (event.clientX - bounds.left) * VIEW_WIDTH / bounds.width;
    this.rawY = (event.clientY - bounds.top) * VIEW_HEIGHT / bounds.height;
    this.pointerX = Math.max(0, Math.min(VIEW_WIDTH - 0.001, this.rawX));
    this.pointerY = Math.max(0, Math.min(VIEW_HEIGHT - 0.001, this.rawY));
  }

  private queueLight(): void {
    this.lightX = this.pointerX;
    this.lightY = this.pointerY;
    this.placeLight = true;
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.pointerId !== undefined || event.button < 0 || event.button > 2) return;
    event.preventDefault();
    this.canvas.focus({ preventScroll: true });
    this.updatePointer(event);
    if (event.button === 0 && event.altKey) {
      this.queueLight();
      return;
    }

    this.canvas.setPointerCapture(event.pointerId);
    this.pointerId = event.pointerId;
    this.button = event.button;
    if (this.button !== 1) {
      this.strokeStarted = true;
      this.strokeX = this.pointerX;
      this.strokeY = this.pointerY;
      this.updateBrush(event.shiftKey);
    }
  };

  private updateBrush(shift: boolean): void {
    this.brush = this.button === 2 || shift ? Brush.erase : Brush.paint;
    this.pendingBrush = this.brush;
    this.brushX = this.pointerX;
    this.brushY = this.pointerY;
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.pointerId !== undefined && this.pointerId !== event.pointerId) return;
    const beforeX = this.rawX;
    const beforeY = this.rawY;
    this.updatePointer(event);
    if (this.pointerId === undefined) return;
    if (this.button === 1) {
      this.panX += beforeX - this.rawX;
      this.panY += beforeY - this.rawY;
    } else {
      this.updateBrush(event.shiftKey);
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) return;
    this.onPointerMove(event);
    this.onPointerCancel(event);
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) return;
    this.pointerId = undefined;
    this.button = -1;
    this.brush = Brush.idle;
  };
}
