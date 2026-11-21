import type { Player } from "./player";
import { BLOCK_SIZE } from "./zone";

export const INTERACT_RANGE_SQUARED = (2 * BLOCK_SIZE) ** 2;

export function interactionDistanceSquared(
  player: Pick<Player, "x" | "y" | "halfWidth" | "height">, x: number, y: number,
): number {
  const dx = Math.max(0, Math.abs(player.x - x) - player.halfWidth);
  const dy = Math.max(0, player.y - player.height - y, y - player.y);
  return dx * dx + dy * dy;
}
