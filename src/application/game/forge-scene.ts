import { LIGHTING_HEIGHT, LIGHTING_MARGIN, LIGHTING_SNAP, LIGHTING_WIDTH } from "@domain/engine/world/camera";
import { ForgeLever } from "@domain/game/forge-lever";
import { interactionDistanceSquared, INTERACT_RANGE_SQUARED } from "@domain/game/interaction-range";
import { LAVA_CRUST_ID, LavaSurface, touchesForgeLava } from "@domain/game/lava";
import { Pendulums } from "@domain/game/pendulum";
import type { Player } from "@domain/game/player";
import { Sparks, SPARK_LIMIT, SPARK_RADIUS } from "@domain/game/sparks";
import type { ZonePoint } from "@domain/game/zone";
import type { RenderFrame } from "../dto/render-frame";
import type { LoadedZone } from "./load-zone";

export class ForgeScene {
  readonly sparks: Sparks;
  readonly emitterCapacity: number;
  private readonly surfaces: readonly LavaSurface[];
  private readonly pendulums: Pendulums;
  private readonly levers: readonly ForgeLever[];
  private time = 0;

  static create(zone: LoadedZone): ForgeScene | undefined {
    const { pendulums, levers } = zone.definition;
    const material = zone.materials[LAVA_CRUST_ID];
    const crust = material?.occluder && !material.solid && material.emissive.r > 0 ? LAVA_CRUST_ID : -1;
    if (pendulums?.length || levers?.length || zone.lava !== undefined && zone.world.pixels.includes(zone.lava)
        || crust >= 0 && zone.world.pixels.includes(crust)) {
      return new ForgeScene(zone, crust);
    }
  }

  private constructor(private readonly zone: LoadedZone, private readonly crust: number) {
    const { definition, terrain, world, materials, lava, iron } = zone;
    this.surfaces = lava === undefined ? [] : definition.pools.filter((pool) => pool.material === lava)
      .map((pool) => new LavaSurface(pool, lava, crust));
    for (const surface of this.surfaces) surface.seedDepth(world);
    this.pendulums = new Pendulums(definition.pendulums ?? [], world, materials, iron ?? -1, lava ?? -1, crust);
    this.levers = (definition.levers ?? []).map((origin) =>
      new ForgeLever(origin, world, materials, iron ?? -1, lava ?? -1, crust));
    this.sparks = new Sparks(terrain, (origin) => {
      for (let i = 0; i < this.levers.length; i++) {
        if (this.levers[i].origin === origin) this.levers[i].strike(this.time);
      }
    });
    this.emitterCapacity = this.levers.length ? SPARK_LIMIT : 0;
  }

  stepTerrain(time: number, cameraX: number): void {
    for (let i = 0; i < this.levers.length; i++) this.levers[i].step(time);
    this.time = time;
    // Include the probe grid outside the view and its full snap interval.
    const left = Math.floor(cameraX) - LIGHTING_MARGIN - LIGHTING_SNAP;
    const right = left + LIGHTING_WIDTH + LIGHTING_SNAP;
    for (let i = 0; i < this.surfaces.length; i++) this.surfaces[i].step(this.zone.world, time, left, right);
    this.pendulums.step(time, left, right);
  }

  /** Rebuild the initial pose after the baked map has been restored. */
  reset(cameraX: number): void {
    this.sparks.clear();
    this.pendulums.reset();
    for (const surface of this.surfaces) surface.reset(this.zone.world);
    for (const lever of this.levers) lever.reset();
    this.stepTerrain(0, cameraX);
  }

  readonly touchesLava = (player: Player, x = player.x, feet = player.y): boolean => {
    const { lava, world } = this.zone;
    return (lava !== undefined || this.crust >= 0)
      && touchesForgeLava(player, world, lava ?? -1, this.crust, this.isHotMetal, x, feet);
  };

  private readonly isHotMetal = (offset: number): boolean => {
    if (this.pendulums.hasHotPixel(offset)) return true;
    for (let i = 0; i < this.levers.length; i++) {
      if (this.levers[i].hasHotPixel(offset)) return true;
    }
    return false;
  };

  nearbyLever(player: Player): ZonePoint | undefined {
    let nearest: ZonePoint | undefined;
    let distance = Infinity;
    for (let i = 0; i < this.levers.length; i++) {
      const lever = this.levers[i].origin;
      const d = interactionDistanceSquared(player, lever.x, lever.y);
      if (d <= INTERACT_RANGE_SQUARED && d < distance) {
        nearest = lever;
        distance = d;
      }
    }
    return nearest;
  }

  strikeOnPassing(previousX: number, x: number): boolean {
    let struck = false;
    for (let i = 0; i < this.levers.length; i++) {
      const lever = this.levers[i].origin;
      if (previousX < lever.x && x >= lever.x && this.sparks.burst(lever)) struck = true;
    }
    return struck;
  }

  addEmitters(frame: RenderFrame): void {
    const sparks = this.sparks;
    if (!sparks.count) return;
    for (let i = 0; i < SPARK_LIMIT; i++) {
      const life = sparks.remaining[i];
      if (life <= 0) continue;
      const x = sparks.x[i], y = sparks.y[i];
      if (x + SPARK_RADIUS < frame.zoneX || x - SPARK_RADIUS >= frame.zoneX + LIGHTING_WIDTH
          || y + SPARK_RADIUS < frame.zoneY || y - SPARK_RADIUS >= frame.zoneY + LIGHTING_HEIGHT) continue;
      const heat = 0.45 + (i % 5) * 0.1;
      frame.addEmitter(x, y, SPARK_RADIUS, 1, heat, 0.12, 3.4 * Math.min(1, life * 2), true);
    }
  }
}
