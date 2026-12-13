import type { Terrain } from "./terrain";
import { BLOCK_SIZE, type ZonePoint } from "./zone";

const COYOTE_SECONDS = 0.1;
const BUFFER_SECONDS = 0.12;
const GROUND_PROBE = 0.05;
const LIQUID_SPEED = 0.58;

export interface PlayerContent {
  readonly run_speed: number;
  readonly jump_height: number;
  readonly jump_length: number;
  readonly hitbox: { readonly width: number; readonly height: number };
}

export class Player {
  readonly halfWidth: number;
  readonly height: number;
  private readonly speed: number;
  private readonly gravity: number;
  private readonly launchSpeed: number;
  x: number;
  y: number;
  previousX: number;
  previousY: number;
  velocityY = 0;
  facing = 1;
  grounded = false;
  walking = false;
  inLiquid = false;
  jumped = false;
  landed = false;
  impactSpeed = 0;
  private coyote = 0;
  private jumpBuffer = 0;

  constructor(
    content: PlayerContent, spawn: ZonePoint, private readonly terrain: Terrain,
    private readonly liquidMaterial: number,
  ) {
    this.halfWidth = content.hitbox.width * BLOCK_SIZE / 2;
    this.height = content.hitbox.height * BLOCK_SIZE;
    this.speed = content.run_speed * BLOCK_SIZE;
    const height = content.jump_height * BLOCK_SIZE;
    const duration = content.jump_length / content.run_speed;
    this.gravity = 8 * height / (duration * duration);
    this.launchSpeed = 4 * height / duration;
    this.x = this.previousX = spawn.x;
    this.y = this.previousY = spawn.y;
    this.reset(spawn);
  }

  reset(point: ZonePoint): void {
    this.resetAt(point.x, point.y);
  }

  resetOnOriginalTerrain(spawn: ZonePoint): void {
    // Restore the floor and a block of clearance around the hitbox, keeping other edits intact.
    const halfWidth = this.halfWidth + BLOCK_SIZE;
    this.terrain.world.restoreInitialRect(spawn.x - halfWidth, spawn.y - this.height - BLOCK_SIZE,
      2 * halfWidth, this.height + 2 * BLOCK_SIZE);
    this.reset(spawn);
  }

  resetAt(x: number, y: number): void {
    this.x = this.previousX = x;
    this.y = this.previousY = y;
    this.velocityY = this.coyote = this.jumpBuffer = 0;
    this.grounded = this.blocked(this.x, this.y + GROUND_PROBE);
    this.inLiquid = this.sampleLiquid();
    this.walking = false;
    this.jumped = this.landed = false;
    this.impactSpeed = 0;
  }

  blocked(x: number, feet: number): boolean {
    return this.terrain.blocked(x - this.halfWidth, feet - this.height, x + this.halfWidth, feet);
  }

  step(dt: number, direction: number, jumpDown: boolean, jumpPressed: boolean): void {
    const wasGrounded = this.grounded;
    this.jumped = false;
    this.previousX = this.x;
    this.previousY = this.y;
    if (direction !== 0) this.facing = direction;
    this.coyote = this.grounded ? COYOTE_SECONDS : Math.max(0, this.coyote - dt);
    this.jumpBuffer = jumpPressed ? BUFFER_SECONDS : Math.max(0, this.jumpBuffer - dt);
    this.inLiquid = this.sampleLiquid();

    this.moveHorizontal(direction * this.speed * (this.inLiquid ? LIQUID_SPEED : 1) * dt);
    if (this.jumpBuffer > 0 && (this.coyote > 0 || this.inLiquid)) {
      this.velocityY = -this.launchSpeed;
      this.coyote = this.jumpBuffer = 0;
      this.grounded = false;
      this.jumped = true;
    }
    if (!jumpDown) this.velocityY = Math.max(this.velocityY, -this.launchSpeed * 0.46);

    const acceleration = this.gravity * (this.inLiquid && this.velocityY >= 0 ? 0.48 : 1);
    const dy = (this.velocityY + 0.5 * acceleration * dt) * dt;
    this.velocityY += acceleration * dt;
    const impactSpeed = this.velocityY;
    this.moveVertical(dy);
    this.landed = !wasGrounded && this.grounded && impactSpeed > 20;
    this.impactSpeed = this.landed ? impactSpeed : 0;
    this.walking = this.grounded && Math.abs(this.x - this.previousX) > 0.01;
  }

  private sampleLiquid(): boolean {
    return this.terrain.contains(this.x - this.halfWidth, this.y - 5, this.x + this.halfWidth,
                                 this.y - 1, this.liquidMaterial);
  }

  private moveHorizontal(distance: number): void {
    const steps = Math.ceil(Math.abs(distance));
    const dx = distance / Math.max(1, steps);
    for (let i = 0; i < steps; i++) {
      const next = this.x + dx;
      if (!this.blocked(next, this.y)) {
        this.x = next;
      } else if (this.grounded && this.stepUp(next)) {
        this.x = next;
      } else {
        // Substeps cover at most one pixel, so the current leading edge bounds the contact.
        const contact = dx > 0 ? Math.ceil(this.x + this.halfWidth) - this.halfWidth
          : Math.floor(this.x - this.halfWidth) + this.halfWidth;
        if (!this.blocked(contact, this.y)) this.x = contact;
        return;
      }
    }
  }

  private stepUp(nextX: number): boolean {
    for (let rise = 1; rise <= 2; rise++) {
      if (this.blocked(this.x, this.y - rise)) return false;
      if (!this.blocked(nextX, this.y - rise)) {
        this.y -= rise;
        return true;
      }
    }
    return false;
  }

  private moveVertical(distance: number): void {
    const steps = Math.ceil(Math.abs(distance));
    const dy = distance / Math.max(1, steps);
    this.grounded = false;
    for (let i = 0; i < steps; i++) {
      const next = this.y + dy;
      if (this.blocked(this.x, next)) {
        const contact = dy > 0 ? Math.ceil(this.y) : Math.floor(this.y - this.height) + this.height;
        if (!this.blocked(this.x, contact)) this.y = contact;
        this.grounded = dy > 0;
        this.velocityY = 0;
        return;
      }
      this.y = next;
    }
    if (distance >= 0 && this.blocked(this.x, this.y + GROUND_PROBE)) {
      this.grounded = true;
      this.velocityY = 0;
    }
  }
}
