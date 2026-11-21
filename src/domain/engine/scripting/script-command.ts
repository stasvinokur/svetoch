import { LIGHTING_PRESETS, type LightingPreset } from "../lighting/cascade-config";
import { hsv, kelvin, linearColor, type LinearColor } from "../lighting/color";
import { CSS_COLORS } from "../lighting/css-colors";
import { clampScriptPosition, MAX_SCRIPT_COMMANDS, MAX_SCRIPT_EDIT_PIXELS, MAX_SCRIPT_LIGHTS } from "./script-limits";

const SCRIPT_LIGHT_UNIT_POWER = 14;
const MAX_SCRIPT_LIGHT_POWER = 4;

export const SCRIPT_VIEWS = ["scene", "jfa", "distance", "cascade", "indirect", "normals", "final"] as const;
export type ScriptView = (typeof SCRIPT_VIEWS)[number];

export type ScriptCommand =
  | { readonly type: "light"; readonly x: number | null; readonly y: number | null;
      readonly color: LinearColor; readonly radius: number; readonly power: number }
  | { readonly type: "flare"; readonly color: LinearColor }
  | { readonly type: "clear" }
  | { readonly type: "spawn"; readonly kind: "firefly" | "spark"; readonly count: number;
      readonly x: number | null; readonly y: number | null }
  | { readonly type: "dig"; readonly x: number; readonly y: number; readonly radius: number }
  | { readonly type: "fill"; readonly x: number; readonly y: number; readonly width: number;
      readonly height: number; readonly material: number }
  | { readonly type: "material"; readonly material: number; readonly color: LinearColor | null;
      readonly glow: LinearColor | null }
  | { readonly type: "sky"; readonly color: LinearColor }
  | { readonly type: "teleport"; readonly x: number; readonly y: number }
  | { readonly type: "speed"; readonly value: number }
  | { readonly type: "preset"; readonly value: LightingPreset }
  | { readonly type: "bounce"; readonly value: boolean }
  | { readonly type: "view"; readonly value: ScriptView };

function finite(value: unknown, arg: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${arg} должен быть конечным числом`);
  }
  return value;
}

function scriptColor(value: unknown): LinearColor {
  if (typeof value === "string") {
    const name = value.toLowerCase();
    const rgb = /^#[0-9a-f]{6}$/.test(name) ? Number.parseInt(name.slice(1), 16)
      : Object.hasOwn(CSS_COLORS, name) ? CSS_COLORS[name] : undefined;
    if (rgb !== undefined) {
      return linearColor((rgb >>> 16) / 255, ((rgb >>> 8) & 255) / 255, (rgb & 255) / 255);
    }
  }
  if (Array.isArray(value)) {
    if (value[0] === "hsv" && value.length === 4) {
      return hsv(finite(value[1], "h"), finite(value[2], "s"), finite(value[3], "v"));
    }
    if (value[0] === "kelvin" && value.length === 2) return kelvin(finite(value[1], "k"));
  }
  throw new Error("Цвет должен быть именем CSS, #rrggbb, hsv() или kelvin()");
}

/** Validates a whole cell or timer batch before it can reach the simulation. */
export function validateScriptBatch(
  batch: unknown, width: number, height: number, pixelsPerUnit: number, lightCount: number,
  materials: ReadonlyMap<string, number> = new Map(),
): { commands: ScriptCommand[]; lightCount: number } {
  const batchLimit = `В пачке допустимо до ${MAX_SCRIPT_COMMANDS} команд и порождённых объектов`;
  if (!Array.isArray(batch) || batch.length > MAX_SCRIPT_COMMANDS) throw new Error(batchLimit);
  const commands: ScriptCommand[] = [];
  let entities = batch.length;
  let editPixels = 0;
  const pixels = (value: unknown, name: string) => finite(finite(value, name) * pixelsPerUnit, name);
  const position = (value: unknown, axis: "x" | "y") =>
    clampScriptPosition(pixels(value, axis), axis === "x" ? width : height);
  const optionalPosition = (value: unknown, axis: "x" | "y") =>
    value === null ? null : position(value, axis);
  function size(value: unknown, name: string): number {
    const result = pixels(value, name);
    if (!(result > 0)) throw new Error(`Требуется ${name} > 0`);
    return result;
  }
  function edit(width: number, height: number): void {
    if (!(width > 0 && height > 0)) throw new Error("У правки должен быть ненулевой размер в пикселях");
    const area = width * height;
    editPixels += area;
    if (!Number.isFinite(area) || !Number.isFinite(editPixels) || editPixels > MAX_SCRIPT_EDIT_PIXELS) {
      throw new Error(`dig и fill могут изменить до ${MAX_SCRIPT_EDIT_PIXELS} пикселей за пачку`);
    }
  }
  function material(name: unknown): number {
    const id = typeof name === "string" ? materials.get(name) : undefined;
    if (id === undefined) throw new Error(`Неизвестный материал. Доступны ${[...materials.keys()].join(", ")}`);
    return id;
  }
  for (const value of batch as unknown[]) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Неверная команда");
    const v = value as Record<string, unknown>;
    switch (v.type) {
      case "clear":
        lightCount = 0;
        commands.push({ type: "clear" });
        break;
      case "flare":
        if (++entities > MAX_SCRIPT_COMMANDS) throw new Error(batchLimit);
        commands.push({ type: "flare", color: scriptColor(v.color) });
        break;
      case "light":
        if (++entities > MAX_SCRIPT_COMMANDS) throw new Error(batchLimit);
        if (++lightCount > MAX_SCRIPT_LIGHTS) {
          throw new Error(`Достигнут лимит ${MAX_SCRIPT_LIGHTS} огней. Используйте world.clear().`);
        }
        commands.push({
          type: "light", x: optionalPosition(v.x, "x"), y: optionalPosition(v.y, "y"),
          color: scriptColor(v.color),
          radius: Math.max(3, Math.min(Math.max(width, height), size(v.radius, "radius"))),
          power: SCRIPT_LIGHT_UNIT_POWER * Math.max(0, Math.min(MAX_SCRIPT_LIGHT_POWER, finite(v.power, "power"))),
        });
        break;
      case "spawn": {
        if (v.kind !== "firefly" && v.kind !== "spark") throw new Error('Используйте "firefly" или "spark"');
        const count = finite(v.count, "n");
        if (!Number.isSafeInteger(count) || count < 1) throw new Error("n должно быть положительным целым");
        entities += count;
        if (entities > MAX_SCRIPT_COMMANDS) throw new Error(batchLimit);
        commands.push({ type: "spawn", kind: v.kind, count,
          x: optionalPosition(v.x, "x"), y: optionalPosition(v.y, "y") });
        break;
      }
      case "dig": {
        const x = position(v.x, "x"), y = position(v.y, "y"), radius = size(v.radius, "r");
        edit(Math.ceil(x + radius) - Math.floor(x - radius), Math.ceil(y + radius) - Math.floor(y - radius));
        commands.push({ type: "dig", x, y, radius });
        break;
      }
      case "fill": {
        const x = position(v.x, "x"), y = position(v.y, "y");
        const w = size(v.width, "w"), h = size(v.height, "h");
        edit(Math.ceil(x + w) - Math.floor(x), Math.ceil(y + h) - Math.floor(y));
        commands.push({ type: "fill", x, y, width: w, height: h, material: material(v.material) });
        break;
      }
      case "material":
        commands.push({ type: "material", material: material(v.name),
          color: v.color === null ? null : scriptColor(v.color),
          glow: v.glow === null ? null : scriptColor(v.glow) });
        break;
      case "sky":
        commands.push({ type: "sky", color: scriptColor(v.color) });
        break;
      case "teleport":
        commands.push({ type: "teleport", x: position(v.x, "x"), y: position(v.y, "y") });
        break;
      case "speed": {
        const speed = finite(v.value, "game.speed");
        if (speed < 0.25 || speed > 2) throw new Error("game.speed должен быть от 0.25 до 2");
        commands.push({ type: "speed", value: speed });
        break;
      }
      case "preset":
        if (typeof v.value !== "string" || !Object.hasOwn(LIGHTING_PRESETS, v.value)) {
          throw new Error("Пресет должен быть high, medium, low или potato");
        }
        commands.push({ type: "preset", value: v.value as LightingPreset });
        break;
      case "bounce":
        if (typeof v.value !== "boolean") throw new Error("gi.bounce принимает True или False");
        commands.push({ type: "bounce", value: v.value });
        break;
      case "view":
        if (!SCRIPT_VIEWS.some((view) => view === v.value)) {
          throw new Error(`Доступные виды gi.view: ${SCRIPT_VIEWS.join(", ")}`);
        }
        commands.push({ type: "view", value: v.value as ScriptView });
        break;
      default:
        throw new Error("Неизвестная команда");
    }
  }
  return { commands, lightCount };
}
