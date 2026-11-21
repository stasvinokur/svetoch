import type { InputState } from "../dto/input-state";

export interface InputSource {
  /** Copies held actions and canvas pointer position, and consumes presses since the last read. */
  read(state: InputState): void;
}
