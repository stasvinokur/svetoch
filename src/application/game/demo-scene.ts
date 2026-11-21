import { InputAction, InputState } from "../dto/input-state";
import type { RenderFrame } from "../dto/render-frame";
import type { InputSource } from "../ports/input-source";

export const SCENE_WIDTH = 640;
export const SCENE_HEIGHT = 360;
const FLOOR_Y = 304;
const PLAYER_SIZE = 26;
const GROUND_Y = FLOOR_Y - PLAYER_SIZE;
const MOVE_SPEED = 180;
const JUMP_SPEED = 280;
const GRAVITY = 780;

export class DemoScene {
  private readonly inputState = new InputState();
  private x = (SCENE_WIDTH - PLAYER_SIZE) / 2;
  private y = GROUND_Y;
  private previousX = this.x;
  private previousY = this.y;
  private velocityY = 0;

  constructor(private readonly input: InputSource) {}

  readonly simulate = (dt: number): void => {
    this.input.read(this.inputState);
    this.previousX = this.x;
    this.previousY = this.y;

    const move = Number(this.inputState.isDown(InputAction.moveRight)) - Number(this.inputState.isDown(InputAction.moveLeft));
    this.x = Math.min(SCENE_WIDTH - PLAYER_SIZE, Math.max(0, this.x + move * MOVE_SPEED * dt));

    if (this.inputState.wasPressed(InputAction.jump) && this.y === GROUND_Y) this.velocityY = -JUMP_SPEED;
    this.velocityY += GRAVITY * dt;
    this.y = Math.min(GROUND_Y, this.y + this.velocityY * dt);
    if (this.y === GROUND_Y) this.velocityY = 0;
  };

  readonly buildFrame = (frame: RenderFrame, alpha: number): void => {
    frame.addSprite(0, FLOOR_Y, SCENE_WIDTH, SCENE_HEIGHT - FLOOR_Y, 0x151e30ff);
    frame.addSprite(0, FLOOR_Y, SCENE_WIDTH, 2, 0x344862ff);

    frame.addSprite(136, 243, 32, 32, 0xe67b2926);
    frame.addSprite(302, 162, 36, 36, 0x25ccb32b);
    frame.addSprite(483, 219, 34, 34, 0x8760f22b);
    frame.addEmitter(152, 259, 6, 1, 0.59, 0.27, 1);
    frame.addEmitter(320, 180, 7, 0.3, 1, 0.82, 1);
    frame.addEmitter(500, 236, 6, 0.67, 0.49, 1, 1);

    const x = this.previousX + (this.x - this.previousX) * alpha;
    const y = this.previousY + (this.y - this.previousY) * alpha;
    frame.addSprite(x, y, PLAYER_SIZE, PLAYER_SIZE, 0xd8f9ffff);
  };
}
