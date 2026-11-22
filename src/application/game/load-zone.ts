import { linearColor, type LinearColor } from "@domain/engine/lighting/color";
import { PixelWorld } from "@domain/engine/world/pixel-world";
import { MAX_CRYSTALS } from "@domain/game/crystals";
import { Terrain } from "@domain/game/terrain";
import { BLOCK_SIZE, MAX_FORGE_ENTITIES, type HintKind, type ZoneDefinition, type ZoneMaterial,
  type ZoneExit, type ZonePoint, type ZoneRect } from "@domain/game/zone";
import type { ZoneAssetLoader } from "../ports/zone-assets";

const HINTS: readonly HintKind[] = ["throw", "color", "jump", "action", "exitApproach", "crystal", "lever"];
const MAX_WORLD_SIZE = 4096;
const MAX_FIREFLIES = 1024;

interface MaterialContent {
  readonly id: number;
  readonly name: string;
  readonly albedo: string;
  readonly emissive: { readonly color: string; readonly strength: number };
  readonly solid: boolean;
  readonly occluder: boolean;
  readonly bounce: number;
}

export interface LoadedZone {
  readonly definition: ZoneDefinition;
  readonly world: PixelWorld;
  readonly terrain: Terrain;
  readonly materials: readonly ZoneMaterial[];
  readonly stone: number;
  readonly liquid: number;
  readonly lava?: number;
  readonly iron?: number;
  readonly openAir?: number;
}

function invalid(field: string): never {
  throw new Error(`zone.json: неверное поле ${field}`);
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid(field);
  return value as Record<string, unknown>;
}

function array(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) invalid(field);
  return value;
}

function forgeEntities(value: unknown, field: string): unknown[] {
  const entries = value === undefined ? [] : array(value, field);
  if (entries.length > MAX_FORGE_ENTITIES) invalid(field);
  return entries;
}

function number(value: unknown, field: string, min: number, max = Infinity): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) invalid(field);
  return value;
}

function integer(value: unknown, field: string, min: number, max: number): number {
  const parsed = number(value, field, min, max);
  if (!Number.isInteger(parsed)) invalid(field);
  return parsed;
}

function string(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) invalid(field);
  return value;
}

function color(value: unknown, field: string, strength = 1): LinearColor {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) invalid(field);
  const hex = Number.parseInt(value.slice(1), 16);
  const { r, g, b } = linearColor((hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
  return { r: r * strength, g: g * strength, b: b * strength };
}

function point(value: unknown, field: string, width: number, height: number): ZonePoint {
  const source = object(value, field);
  const x = number(source.x, `${field}.x`, 0);
  const y = number(source.y, `${field}.y`, 0);
  if (x >= width || y >= height) invalid(field);
  return { x, y };
}

function exitPoint(value: unknown, width: number, height: number): ZoneExit {
  const source = object(value, "exit");
  const p = point(source, "exit", width, height);
  if (source.halfWidth === undefined) return p;
  return { ...p, halfWidth: number(source.halfWidth, "exit.halfWidth", Number.MIN_VALUE, width) };
}

function rect(value: unknown, field: string, width: number, height: number): ZoneRect {
  const source = object(value, field);
  const p = point(source, field, width, height);
  const w = number(source.width, `${field}.width`, 1, width - p.x);
  const h = number(source.height, `${field}.height`, 1, height - p.y);
  return { ...p, width: w, height: h };
}

function parseZone(value: unknown, materials: ReadonlySet<number>): ZoneDefinition {
  const source = object(value, "manifest");
  if (source.version !== 1) invalid("version");
  const id = string(source.id, "id");
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(id)) invalid("id");
  const title = string(source.title, "title");
  string(source.materials, "materials");
  const width = integer(source.width, "width", 1, MAX_WORLD_SIZE);
  const height = integer(source.height, "height", 1, MAX_WORLD_SIZE);
  const spawn = point(source.spawn, "spawn", width, height);
  const exit = exitPoint(source.exit, width, height);
  const checkpoints = array(source.checkpoints, "checkpoints").map((entry, i) =>
    point(entry, `checkpoints[${i}]`, width, height));
  const lights = array(source.lights, "lights").map((entry, i) => {
    const field = `lights[${i}]`;
    const light = object(entry, field);
    const flicker = object(light.flicker, `${field}.flicker`);
    return {
      ...point(light, field, width, height),
      color: color(light.color, `${field}.color`),
      radius: number(light.radius, `${field}.radius`, Number.MIN_VALUE, MAX_WORLD_SIZE),
      power: number(light.power, `${field}.power`, 0),
      flicker: {
        amount: number(flicker.amount, `${field}.flicker.amount`, 0, 1),
        hz: number(flicker.hz, `${field}.flicker.hz`, 0),
      },
    };
  });
  const crystals = (source.crystals === undefined ? [] : array(source.crystals, "crystals")).map((entry, i) => {
    if (i >= MAX_CRYSTALS) invalid("crystals");
    const field = `crystals[${i}]`;
    const crystal = object(entry, field);
    return {
      ...point(crystal, field, width, height),
      color: color(crystal.color, `${field}.color`),
      radius: number(crystal.radius, `${field}.radius`, Number.MIN_VALUE, MAX_WORLD_SIZE),
    };
  });
  const pools = array(source.pools, "pools").map((entry, i) => {
    const field = `pools[${i}]`;
    const pool = object(entry, field);
    const material = integer(pool.material, `${field}.material`, 0, 255);
    if (!materials.has(material)) invalid(`${field}.material`);
    return { ...rect(pool, field, width, height), material };
  });
  const pendulums = forgeEntities(source.pendulums, "pendulums").map((entry, i) => {
    const field = `pendulums[${i}]`;
    const p = object(entry, field);
    const length = number(p.length, `${field}.length`, 4 * BLOCK_SIZE, 24 * BLOCK_SIZE);
    const amplitude = number(p.amplitude, `${field}.amplitude`, Number.MIN_VALUE, 60);
    const period = number(p.period, `${field}.period`, 1, 30);
    return { ...point(p, field, width, height), length, amplitude, period };
  });
  const levers = forgeEntities(source.levers, "levers").map((entry, i) =>
    point(entry, `levers[${i}]`, width, height));
  let total = 0;
  const fireflies = array(source.fireflies, "fireflies").map((entry, i) => {
    const field = `fireflies[${i}]`;
    const swarm = object(entry, field);
    if (typeof swarm.towards_exit !== "boolean") invalid(`${field}.towards_exit`);
    const count = integer(swarm.count, `${field}.count`, 1, MAX_FIREFLIES);
    total += count;
    if (total > MAX_FIREFLIES) invalid("fireflies");
    return {
      ...point(swarm, field, width, height),
      radius: number(swarm.radius, `${field}.radius`, Number.MIN_VALUE, MAX_WORLD_SIZE),
      count, towardsExit: swarm.towards_exit,
    };
  });
  const hints = array(source.hints, "hints").map((entry, i) => {
    const field = `hints[${i}]`;
    const hint = object(entry, field);
    const kind = HINTS.find((known) => known === hint.kind);
    if (!kind) invalid(`${field}.kind`);
    return { ...rect(hint, field, width, height), kind };
  });
  return { id, title, width, height, spawn, exit, checkpoints, lights, crystals, pools, fireflies, hints,
    pendulums, levers };
}

export class LoadZone {
  constructor(private readonly loader: ZoneAssetLoader, private readonly palette: readonly MaterialContent[]) {}

  async execute(): Promise<LoadedZone> {
    const assets = await this.loader.load();
    const ids = new Set(this.palette.map((entry) => entry.id));
    const definition = parseZone(assets.manifest, ids);
    const { width, height } = definition;
    if (assets.width !== width || assets.height !== height || assets.pixels.length !== width * height) {
      throw new Error("material.png: размер карты не совпадает с zone.json");
    }
    for (const id of assets.pixels) {
      if (!ids.has(id)) throw new Error(`material.png: неизвестный ID материала ${id}`);
    }

    const stone = this.palette.find((entry) => entry.name === "stone")?.id;
    const openAir = definition.id === "zone4"
      ? this.palette.find((entry) => entry.name === "open_air")?.id : undefined;
    if (definition.id === "zone4" && openAir === undefined) invalid("open_air");
    const liquid = this.palette.find((entry) => entry.name === "glowing_liquid")?.id;
    const lava = this.palette.find((entry) => entry.name === "lava")?.id;
    const iron = this.palette.find((entry) => entry.name === "iron" && entry.occluder && !entry.solid)?.id;
    if (stone === undefined || liquid === undefined || !ids.has(0)) {
      throw new Error("В палитре зоны отсутствуют воздух, камень или светящаяся жидкость");
    }
    if (definition.pendulums?.length && iron === undefined) {
      throw new Error("Для маятника требуется железо, перекрывающее свет без коллизии");
    }
    const materials: ZoneMaterial[] = [];
    for (const entry of this.palette) {
      materials[entry.id] = {
        albedo: color(entry.albedo, "albedo"),
        emissive: color(entry.emissive.color, "emissive.color", entry.emissive.strength),
        solid: entry.solid, occluder: entry.occluder, bounce: entry.bounce,
      };
    }
    // A sparse palette still needs one texel per possible ID up to the highest entry.
    for (let i = 0; i < materials.length; i++) materials[i] ??= materials[stone];
    const world = new PixelWorld(width, height);
    world.pixels.set(assets.pixels);
    world.captureInitialPixels();
    return { definition, world, terrain: new Terrain(world, materials), materials, stone, liquid, lava, iron, openAir };
  }
}
