import type { Player } from "./player";
import type { ZoneDefinition, ZonePoint, ZoneRect } from "./zone";

const TOUCH_X = 12;
const TOUCH_Y = 12;
const EXIT_X = 20;
const EXIT_Y = 14;

function touches(player: Player, point: ZonePoint, width: number, height: number): boolean {
  return Math.abs(player.x - point.x) <= width && Math.abs(player.y - point.y) <= height;
}

export function overlaps(x: number, y: number, rect: ZoneRect): boolean {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

export class ZoneProgress {
  checkpoint: ZonePoint;
  finished = false;
  atExit = false;
  respawns = 0;

  constructor(private readonly zone: ZoneDefinition) {
    this.checkpoint = zone.spawn;
  }

  reset(): void {
    this.checkpoint = this.zone.spawn;
    this.atExit = this.finished = false;
    this.respawns = 0;
  }

  update(player: Player, interact: boolean): boolean {
    if (player.y > this.zone.height || player.blocked(player.x, player.y)) {
      player.reset(this.checkpoint);
      this.atExit = false;
      this.respawns++;
      return true;
    }
    for (let i = 0; i < this.zone.checkpoints.length; i++) {
      const point = this.zone.checkpoints[i];
      if (touches(player, point, TOUCH_X, TOUCH_Y)) this.checkpoint = point;
    }
    this.atExit = touches(player, this.zone.exit, EXIT_X, EXIT_Y);
    if (this.atExit && interact) this.finished = true;
    return false;
  }
}
