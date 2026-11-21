export const SandboxAction = {
  left: 1,
  right: 2,
  up: 4,
  down: 8,
  orange: 16,
  cyan: 32,
  red: 64,
  purple: 128,
  clear: 256,
  bounce: 512,
} as const;

export const Brush = { idle: 0, paint: 1, erase: 2 } as const;
export type Brush = (typeof Brush)[keyof typeof Brush];

export class SandboxInputState {
  held = 0;
  pressed = 0;
  panX = 0;
  panY = 0;
  brush: Brush = Brush.idle;
  strokeStarted = false;
  strokeX = 0;
  strokeY = 0;
  pointerX = 0;
  pointerY = 0;
  placeLight = false;
  lightX = 0;
  lightY = 0;
}

export interface SandboxInput {
  read(state: SandboxInputState): void;
}
