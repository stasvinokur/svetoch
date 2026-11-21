import { FIXED_STEP_SECONDS } from "@domain/engine/sim/fixed-step";
import { Player, type PlayerContent } from "@domain/game/player";
import { BLOCK_SIZE } from "@domain/game/zone";
import type { LoadedZone } from "./load-zone";

// Jump before the river gaps and the ascending ledges on the way out.
const JUMPS = [45, 59, 73, 90, 119.5, 144, 158, 172, 229.5, 249.5, 280.5];
const DT = FIXED_STEP_SECONDS;

/** Sample a real traversal at the requested wall-clock speed, without running terrain animation ahead. */
export class ForgeTour {
  private readonly x: Float32Array;
  private readonly feet: Float32Array;
  private readonly grounded: Uint8Array;
  private readonly steps: number;

  constructor(zone: LoadedZone, content: PlayerContent) {
    const { definition, terrain, liquid } = zone;
    const { spawn, exit } = definition;
    const player = new Player(content, spawn, terrain, liquid);
    const speed = content.run_speed * BLOCK_SIZE;
    this.steps = Math.ceil((exit.x - spawn.x) / (speed * DT));
    this.x = new Float32Array(this.steps + 1);
    this.feet = new Float32Array(this.steps + 1);
    this.grounded = new Uint8Array(this.steps + 1);
    this.x[0] = spawn.x;
    this.feet[0] = spawn.y;
    this.grounded[0] = Number(player.grounded);
    let next = 0;
    let jumpUntil = 0;
    for (let tick = 1; tick <= this.steps; tick++) {
      const jump = next < JUMPS.length && player.x >= JUMPS[next] * BLOCK_SIZE;
      if (jump) {
        next++;
        jumpUntil = tick + Math.ceil(content.jump_length / content.run_speed / DT);
      }
      player.step(DT, 1, tick < jumpUntil, jump);
      this.x[tick] = Math.min(player.x, exit.x);
      this.feet[tick] = player.y;
      this.grounded[tick] = Number(player.grounded);
    }
  }

  position(player: Player, fraction: number): void {
    const sample = fraction * this.steps;
    const first = Math.floor(sample);
    const next = Math.min(first + 1, this.steps);
    const alpha = sample - first;
    player.x = this.x[first] + (this.x[next] - this.x[first]) * alpha;
    player.y = this.feet[first] + (this.feet[next] - this.feet[first]) * alpha;
    player.grounded = this.grounded[first] !== 0;
    player.walking = player.grounded && fraction < 1;
  }
}
