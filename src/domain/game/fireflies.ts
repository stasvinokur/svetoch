import { linearColor } from "@domain/engine/lighting/color";
import { Rng } from "@domain/engine/sim/rng";
import type { Terrain } from "./terrain";
import type { FireflySwarm, ZonePoint } from "./zone";

export const FIREFLY_RADIUS = 3.5;
export const FIREFLY_COLOR = linearColor(0.84, 1, 0.36);
const GUIDE_DISTANCE = 120;
const GUIDE_OFFSET = 38;

export class Fireflies {
  readonly count: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly power: Float32Array;
  private readonly phase: Float32Array;
  private readonly angle: Float32Array;
  private readonly orbit: Float32Array;
  private readonly speed: Float32Array;
  private readonly guide: Float32Array;

  constructor(
    private readonly swarms: readonly FireflySwarm[],
    private readonly exit: ZonePoint,
    private readonly terrain: Terrain,
    seed: number,
  ) {
    this.count = swarms.reduce((count, swarm) => count + swarm.count, 0);
    this.x = new Float32Array(this.count);
    this.y = new Float32Array(this.count);
    this.power = new Float32Array(this.count);
    this.phase = new Float32Array(this.count);
    this.angle = new Float32Array(this.count);
    this.orbit = new Float32Array(this.count);
    this.speed = new Float32Array(this.count);
    this.guide = new Float32Array(swarms.length);
    const rng = new Rng(seed);
    for (let i = 0; i < this.count; i++) {
      this.phase[i] = rng.next() * Math.PI * 2;
      this.angle[i] = rng.next() * Math.PI * 2;
      this.orbit[i] = Math.sqrt(rng.next());
      this.speed[i] = 0.35 + rng.next() * 0.55;
    }
    this.step(0, 0, Infinity, Infinity);
  }

  reset(): void {
    this.guide.fill(0);
    this.x.fill(0);
    this.y.fill(0);
    this.step(0, 0, Infinity, Infinity);
  }

  step(dt: number, time: number, playerX: number, playerY: number, guiding = false): void {
    const bounds = this.terrain.world;
    const guidePulse = guiding ? 0.08 * (1 + Math.sin(5 * time)) : 0;
    let i = 0;
    for (let s = 0; s < this.swarms.length; s++) {
      const swarm = this.swarms[s];
      const exitX = this.exit.x - swarm.x;
      const exitY = this.exit.y - swarm.y;
      const exitDistance = Math.hypot(exitX, exitY);
      const near = Math.max(0, 1 - Math.hypot(playerX - swarm.x, playerY - swarm.y) / GUIDE_DISTANCE);
      const highlight = guiding && swarm.towardsExit;
      const target = swarm.towardsExit ? Math.min(exitDistance, GUIDE_OFFSET * near + (highlight ? 14 : 0)) : 0;
      this.guide[s] += (target - this.guide[s]) * Math.min(1, 2.5 * dt);
      const drift = exitDistance > 0 ? this.guide[s] / exitDistance : 0;
      const centerX = swarm.x + exitX * drift;
      const centerY = swarm.y + exitY * drift;
      for (let j = 0; j < swarm.count; j++, i++) {
        const phase = this.phase[i] + time * this.speed[i];
        const angle = this.angle[i] + time * this.speed[i] * 0.34 + 0.3 * Math.sin(phase);
        const orbit = swarm.radius * this.orbit[i] * (0.76 + 0.24 * Math.cos(phase));
        let x = Math.max(FIREFLY_RADIUS, Math.min(bounds.width - FIREFLY_RADIUS, centerX + Math.cos(angle) * orbit));
        let y = Math.max(FIREFLY_RADIUS, Math.min(bounds.height - FIREFLY_RADIUS, centerY + Math.sin(angle) * orbit));
        if (this.terrain.blocked(x - 2, y - 2, x + 2, y + 2)) {
          x = this.x[i] || Math.max(FIREFLY_RADIUS, Math.min(bounds.width - FIREFLY_RADIUS, swarm.x));
          y = this.y[i] || Math.max(FIREFLY_RADIUS, Math.min(bounds.height - FIREFLY_RADIUS, swarm.y));
        }
        this.x[i] = x;
        this.y[i] = y;
        this.power[i] = 0.42 + 0.16 * Math.sin(2 * phase) + (swarm.towardsExit ? guidePulse : 0);
      }
    }
  }
}
