import { VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";
import type { PixelWorld } from "@domain/engine/world/pixel-world";
import { BLOCK_SIZE } from "@domain/game/zone";
import type { PassMetrics } from "../dto/pass-metrics";
import type { ScriptPoint, ScriptSnapshot } from "../dto/script-snapshot";

interface ScriptReadings {
  readonly version: string;
  readonly world: Pick<PixelWorld, "pixels" | "width" | "height">;
  readonly lava?: number;
  readonly player: ScriptPoint;
  readonly cameraX: number;
  readonly cameraY: number;
  readonly cursorX: number;
  readonly cursorY: number;
  readonly speed: number;
  readonly frameP50: number | null;
  readonly passesMs: PassMetrics["passesMs"];
  readonly gi: Omit<ScriptSnapshot["gi"], "fps" | "rc_ms">;
}

function lavaDepth({ world, player, lava }: ScriptReadings): number | null {
  const x = Math.floor(player.x);
  if (lava === undefined || x < 0 || x >= world.width) return null;
  for (let y = Math.max(0, Math.floor(player.y)); y < world.height; y++) {
    if (world.pixels[y * world.width + x] === lava) return y / BLOCK_SIZE;
  }
  return null;
}

function rcTime(passes: ScriptReadings["passesMs"]): number | null {
  let sum = 0;
  let seen = 0;
  for (const [name, ms] of Object.entries(passes)) {
    const match = /^P([3-8]) /.exec(name);
    if (!match) continue;
    if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
    const bit = 1 << (Number(match[1]) - 3);
    if (seen & bit) return null;
    seen |= bit;
    sum += ms;
  }
  return seen === 0b111111 && Number.isFinite(sum) ? sum : null;
}

export function buildScriptSnapshot(readings: ScriptReadings): ScriptSnapshot {
  const { version, player, cameraX, cameraY, cursorX, cursorY, speed, gi, passesMs, frameP50 } = readings;
  const fps = frameP50 === null ? 0 : 1000 / frameP50;
  return {
    version,
    player: { x: player.x / BLOCK_SIZE, y: player.y / BLOCK_SIZE },
    cursor: cursorX < 0 || cursorY < 0 ? null : {
      x: (cameraX + cursorX * VIEW_WIDTH) / BLOCK_SIZE,
      y: (cameraY + cursorY * VIEW_HEIGHT) / BLOCK_SIZE,
    },
    cam: { x: cameraX / BLOCK_SIZE, y: cameraY / BLOCK_SIZE },
    lavaY: lavaDepth(readings),
    speed,
    gi: {
      ...gi,
      rc_ms: rcTime(passesMs),
      fps: Number.isFinite(fps) && fps > 0 ? fps : null,
    },
  };
}
