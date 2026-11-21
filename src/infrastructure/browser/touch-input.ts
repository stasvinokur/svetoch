import type { InputAction, InputState } from "@app/dto/input-state";
import type { InputSource } from "@app/ports/input-source";

export class TouchInput implements InputSource {
  private readonly held = new Map<number, InputAction>();
  private actions = 0;
  private pressed = 0;
  private wheel = 0;

  press(pointerId: number, action: InputAction): void {
    if (this.held.has(pointerId)) return;
    this.held.set(pointerId, action);
    this.actions |= action;
    this.pressed |= action;
  }

  release(pointerId: number): void {
    if (!this.held.delete(pointerId)) return;
    this.actions = 0;
    for (const action of this.held.values()) this.actions |= action;
  }

  cycleColor(): void {
    this.wheel = (this.wheel + 1) % 4;
  }

  readonly clear = (): void => {
    this.held.clear();
    this.actions = this.pressed = this.wheel = 0;
  };

  read(state: InputState): void {
    state.actions = this.actions;
    state.pressed = this.pressed;
    state.wheel = this.wheel;
    this.pressed = this.wheel = 0;
  }
}
