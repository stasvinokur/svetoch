import type { ScriptCommand } from "@domain/engine/scripting/script-command";
import { ScriptLights } from "@domain/engine/scripting/script-lights";
import { clampScriptPosition, MAX_SCRIPT_PARTICLES } from "@domain/engine/scripting/script-limits";
import { LIGHTING_HEIGHT, LIGHTING_WIDTH, VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";
import type { PixelWorld } from "@domain/engine/world/pixel-world";
import { FIREFLY_COLOR, FIREFLY_RADIUS } from "@domain/game/fireflies";
import type { Player } from "@domain/game/player";
import type { RenderFrame } from "../dto/render-frame";
import type { InputState } from "../dto/input-state";

const SPARK_SECONDS = 2.8;
const TWO_PI = 2 * Math.PI;

export class ZoneScriptLights extends ScriptLights {
  readonly particleCapacity: number;
  private readonly originsX: Float32Array;
  private readonly originsY: Float32Array;
  private readonly bornAt: Float32Array;
  private readonly sparks: Uint8Array;
  // Active slots form a FIFO. The same links chain the free slots separately.
  private readonly particleLinks: Int16Array;
  private particleCount = 0;
  private firstParticle = -1;
  private lastParticle = -1;
  private freeParticle = -1;
  private particlesCheckedAt = -Infinity;

  constructor(lightCapacity: number) {
    super(lightCapacity);
    this.particleCapacity = lightCapacity ? MAX_SCRIPT_PARTICLES : 0;
    this.originsX = new Float32Array(this.particleCapacity);
    this.originsY = new Float32Array(this.particleCapacity);
    this.bornAt = new Float32Array(this.particleCapacity);
    this.sparks = new Uint8Array(this.particleCapacity);
    this.particleLinks = new Int16Array(this.particleCapacity);
    this.resetParticles();
  }

  override clear(): void {
    super.clear();
    this.resetParticles();
  }

  private resetParticles(): void {
    this.particleCount = 0;
    this.firstParticle = this.lastParticle = -1;
    this.freeParticle = this.particleCapacity ? 0 : -1;
    this.particlesCheckedAt = -Infinity;
    for (let i = 0; i < this.particleCapacity; i++) {
      this.particleLinks[i] = i + 1 < this.particleCapacity ? i + 1 : -1;
    }
  }

  private releaseParticle(index: number, previous: number, next: number): void {
    if (previous === -1) this.firstParticle = next;
    else this.particleLinks[previous] = next;
    if (next === -1) this.lastParticle = previous;
    this.particleLinks[index] = this.freeParticle;
    this.freeParticle = index;
    this.particleCount--;
  }

  spawn(kind: "firefly" | "spark", count: number, x: number, y: number, time: number): void {
    if (!this.particleCapacity) return;
    // A batch can arrive before the next draw has reclaimed expired sparks.
    if (time !== this.particlesCheckedAt && count > this.particleCapacity - this.particleCount) {
      this.visitParticles(time);
    }
    for (let j = 0; j < count; j++) {
      if (this.freeParticle === -1) {
        this.releaseParticle(this.firstParticle, -1, this.particleLinks[this.firstParticle]);
      }
      const i = this.freeParticle;
      this.freeParticle = this.particleLinks[i];
      if (this.lastParticle === -1) this.firstParticle = i;
      else this.particleLinks[this.lastParticle] = i;
      this.particleLinks[i] = -1;
      this.lastParticle = i;
      this.originsX[i] = x;
      this.originsY[i] = y;
      this.bornAt[i] = time;
      this.sparks[i] = Number(kind === "spark");
      this.particleCount++;
    }
  }

  drawParticles(frame: RenderFrame): void {
    this.visitParticles(frame.sceneTime, frame);
  }

  private visitParticles(time: number, frame?: RenderFrame): void {
    this.particlesCheckedAt = time;
    let previous = -1;
    let i = this.firstParticle;
    while (i !== -1) {
      const next = this.particleLinks[i];
      const age = Math.max(0, time - this.bornAt[i]);
      const spark = this.sparks[i] === 1;
      if (spark && age >= SPARK_SECONDS) this.releaseParticle(i, previous, next);
      else {
        if (frame) this.drawParticle(frame, i, age, spark);
        previous = i;
      }
      i = next;
    }
  }

  private drawParticle(frame: RenderFrame, i: number, age: number, spark: boolean): void {
    const angle = i * TWO_PI * 0.381966 + age * (spark ? 0.1 : 0.67);
    const ring = 9 + (i * 17 % 63);
    const orbit = spark ? 6 + age * ring : ring * (0.86 + 0.14 * Math.cos(i + age));
    const x = this.originsX[i] + Math.cos(angle) * orbit;
    const y = this.originsY[i] + Math.sin(angle) * orbit * 0.65 + (spark ? age * (9 * age - 17) : 0);
    if (x < frame.zoneX || x >= frame.zoneX + LIGHTING_WIDTH
        || y < frame.zoneY || y >= frame.zoneY + LIGHTING_HEIGHT) return;
    if (spark) frame.addEmitter(x, y, 3, 1, 0.32, 0.04, 2.3 * (1 - age / SPARK_SECONDS), true);
    else frame.addEmitter(x, y, FIREFLY_RADIUS, FIREFLY_COLOR.r, FIREFLY_COLOR.g, FIREFLY_COLOR.b,
      0.72 + 0.24 * Math.sin(i * 1.37 + age * 3.1), true);
  }
}

const teleport = { x: 0, y: 0 };

export function applyZoneScript(
  command: ScriptCommand, world: PixelWorld, player: Player, lights: ZoneScriptLights,
  input: InputState, cameraX: number, cameraY: number, time: number,
): boolean {
  switch (command.type) {
    case "clear": lights.clear(); return true;
    case "dig": world.erase(command.x, command.y, command.radius); return true;
    case "fill": world.fillRect(command.x, command.y, command.width, command.height, command.material); return true;
    case "teleport":
      teleport.x = Math.max(player.halfWidth, Math.min(world.width - player.halfWidth, command.x));
      teleport.y = Math.max(player.height, command.y);
      // Move up through a platform if the target cuts into it.
      while (teleport.y > player.height && player.blocked(teleport.x, teleport.y)) {
        teleport.y = Math.max(player.height, teleport.y - 1);
      }
      if (player.blocked(teleport.x, teleport.y)) return false;
      player.reset(teleport);
      return true;
    case "light":
    case "spawn": {
      const x = clampScriptPosition(command.x ?? (input.cursorX < 0 ? player.x : cameraX + input.cursorX * VIEW_WIDTH),
        world.width);
      const y = clampScriptPosition(command.y ?? (input.cursorY < 0 ? player.y - player.height - 8
        : cameraY + input.cursorY * VIEW_HEIGHT), world.height);
      if (command.type === "light") lights.add(x, y, command.radius, command.color, command.power);
      else lights.spawn(command.kind, command.count, x, y, time);
      return true;
    }
    default: return false;
  }
}
