import type { Player } from "./player";
import type { Terrain } from "./terrain";
import { BLOCK_SIZE, type ZoneDefinition, type ZonePoint, type ZoneRect } from "./zone";

const TOUCH_X = 12;
const TOUCH_Y = 12;
const EXIT_X = 20;
const EXIT_Y = 14;
const SEARCH_RADIUS = 8 * BLOCK_SIZE;
const SEARCH_HEIGHT = 4 * BLOCK_SIZE;

function touches(player: Player, point: ZonePoint, width: number, height: number): boolean {
  return Math.abs(player.x - point.x) <= width && Math.abs(player.y - point.y) <= height;
}

export function overlaps(x: number, y: number, rect: ZoneRect): boolean {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

export function touchesLava(player: Player, terrain: Terrain, material: number, x = player.x, feet = player.y): boolean {
  return terrain.contains(x - player.halfWidth, feet - player.height,
    x + player.halfWidth, feet + 0.05, material);
}

export class ZoneProgress {
  checkpoint: ZonePoint;
  private readonly exitHalfWidth: number;
  private previousCheckpoint?: ZonePoint;
  finished = false;
  atExit = false;
  respawns = 0;

  constructor(
    private readonly zone: ZoneDefinition,
    private readonly hazardAt?: (player: Player, x: number, feet: number) => boolean,
  ) {
    this.checkpoint = zone.spawn;
    this.exitHalfWidth = zone.exit.halfWidth ?? EXIT_X;
  }

  reset(): void {
    this.checkpoint = this.zone.spawn;
    this.previousCheckpoint = undefined;
    this.atExit = this.finished = false;
    this.respawns = 0;
  }

  update(player: Player, interact: boolean, inHazard = false): boolean {
    if (inHazard || player.y > this.zone.height || player.blocked(player.x, player.y)) {
      this.atExit = false;
      this.respawn(player);
      this.respawns++;
      return true;
    }
    for (let i = 0; i < this.zone.checkpoints.length; i++) {
      const point = this.zone.checkpoints[i];
      if (point !== this.checkpoint && touches(player, point, TOUCH_X, TOUCH_Y)) {
        this.previousCheckpoint = this.checkpoint;
        this.checkpoint = point;
      }
    }
    this.atExit = touches(player, this.zone.exit, this.exitHalfWidth, EXIT_Y);
    if (this.atExit && interact) this.finished = true;
    return false;
  }

  private respawn(player: Player): void {
    const { spawn } = this.zone;
    const previous = this.previousCheckpoint;
    if (this.tryColumn(player, this.checkpoint)) return;
    if (previous && previous !== spawn && this.tryPosition(player, previous.x, previous.y)) return;
    if (this.checkpoint !== spawn && this.tryColumn(player, spawn)) return;
    if (this.tryNearby(player, this.checkpoint)) return;
    if (previous && previous !== spawn && this.tryNearby(player, previous)) return;
    if (this.checkpoint !== spawn && this.tryNearby(player, spawn)) return;
    player.resetOnOriginalTerrain(spawn);
  }

  private tryNearby(player: Player, point: ZonePoint): boolean {
    const top = Math.max(player.height, Math.ceil(point.y - SEARCH_HEIGHT));
    const bottom = Math.min(this.zone.height - 1, Math.floor(point.y + SEARCH_HEIGHT));
    for (let dx = 1; dx <= SEARCH_RADIUS; dx++) {
      for (let side = 1; side >= -1; side -= 2) {
        const x = point.x + side * dx;
        if (x < player.halfWidth || x > this.zone.width - player.halfWidth) continue;
        for (let feet = bottom; feet >= top; feet--) {
          // Require a floor so an empty hitbox over lava or a pit is not a respawn point.
          if (player.blocked(x, feet + 1) && this.tryPosition(player, x, feet)) return true;
        }
      }
    }
    return false;
  }

  private tryColumn(player: Player, point: ZonePoint): boolean {
    if (this.tryPosition(player, point.x, point.y)) return true;
    // An unobstructed position starts at the upper edge of a pixel.
    for (let feet = Math.ceil(point.y) - 1; feet > player.height; feet--) {
      if (this.tryPosition(player, point.x, feet)) return true;
    }
    return point.y > player.height && this.tryPosition(player, point.x, player.height);
  }

  private tryPosition(player: Player, x: number, feet: number): boolean {
    if (player.blocked(x, feet) || this.hazardAt?.(player, x, feet)) return false;
    player.resetAt(x, feet);
    return true;
  }
}
