export const InputAction = {
  moveLeft: 1 << 0,
  moveRight: 1 << 1,
  jump: 1 << 2,
  throw: 1 << 3,
  color1: 1 << 4,
  color2: 1 << 5,
  color3: 1 << 6,
  color4: 1 << 7,
  interact: 1 << 8,
  toggleXRay: 1 << 9,
  toggleConsole: 1 << 10,
  menu: 1 << 11,
  mute: 1 << 12,
} as const;

export type InputAction = (typeof InputAction)[keyof typeof InputAction];

export class InputState {
  actions = 0;
  pressed = 0;
  pointerX = 0;
  pointerY = 0;
  cursorX = -1;
  cursorY = -1;
  aimX = 0;
  aimY = 0;
  pointerPressed = false;
  wheel = 0;

  isDown(action: InputAction): boolean {
    return (this.actions & action) !== 0;
  }

  wasPressed(action: InputAction): boolean {
    return (this.pressed & action) !== 0;
  }
}
