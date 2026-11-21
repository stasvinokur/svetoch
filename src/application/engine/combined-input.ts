import { InputState } from "../dto/input-state";
import type { InputSource } from "../ports/input-source";

/** The primary source owns the scene pointer. The secondary adds button actions and color steps. */
export class CombinedInput implements InputSource {
  private readonly buttons = new InputState();

  constructor(private readonly primary: InputSource, private readonly secondary: InputSource) {}

  read(state: InputState): void {
    this.primary.read(state);
    this.secondary.read(this.buttons);
    state.actions |= this.buttons.actions;
    state.pressed |= this.buttons.pressed;
    state.wheel = (state.wheel + this.buttons.wheel) % 4;
  }
}
