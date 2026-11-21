import { hsv, kelvin, linearColor, type LinearColor } from "../lighting/color";
import { CSS_COLORS } from "../lighting/css-colors";
import { clampScriptPosition, MAX_SCRIPT_COMMANDS, MAX_SCRIPT_LIGHTS } from "./script-limits";

const SCRIPT_LIGHT_UNIT_POWER = 14;
const MAX_SCRIPT_LIGHT_POWER = 4;

export type ScriptCommand =
  | { readonly type: "light"; readonly x: number | null; readonly y: number | null;
      readonly color: LinearColor; readonly radius: number; readonly power: number }
  | { readonly type: "flare"; readonly color: LinearColor }
  | { readonly type: "clear" };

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

/** Validates a whole cell before any of its commands can reach the simulation. */
export function validateScriptBatch(
  batch: unknown, width: number, height: number, pixelsPerUnit: number, lightCount: number,
): { commands: ScriptCommand[]; lightCount: number } {
  if (!Array.isArray(batch) || batch.length > MAX_SCRIPT_COMMANDS) {
    throw new Error(`В ячейке допустимо до ${MAX_SCRIPT_COMMANDS} команд`);
  }
  const commands: ScriptCommand[] = [];
  for (const value of batch as unknown[]) {
    if (!value || typeof value !== "object" || !("type" in value)) throw new Error("Неверная команда");
    if (value.type === "clear") {
      lightCount = 0;
      commands.push({ type: "clear" });
    } else if (value.type === "flare" && "color" in value) {
      commands.push({ type: "flare", color: scriptColor(value.color) });
    } else if (value.type === "light" && "x" in value && "y" in value && "color" in value
               && "radius" in value && "power" in value) {
      if (++lightCount > MAX_SCRIPT_LIGHTS) {
        throw new Error(`Достигнут лимит ${MAX_SCRIPT_LIGHTS} огней. Используйте world.clear().`);
      }
      const radius = finite(value.radius, "radius");
      const power = finite(value.power, "power");
      if (radius <= 0) throw new Error("Требуется radius > 0");
      commands.push({
        type: "light",
        x: value.x === null ? null : clampScriptPosition(finite(value.x, "x") * pixelsPerUnit, width),
        y: value.y === null ? null : clampScriptPosition(finite(value.y, "y") * pixelsPerUnit, height),
        color: scriptColor(value.color),
        radius: Math.max(3, Math.min(Math.max(width, height), radius * pixelsPerUnit)),
        power: SCRIPT_LIGHT_UNIT_POWER * Math.max(0, Math.min(MAX_SCRIPT_LIGHT_POWER, power)),
      });
    } else {
      throw new Error("Неизвестная команда");
    }
  }
  return { commands, lightCount };
}
