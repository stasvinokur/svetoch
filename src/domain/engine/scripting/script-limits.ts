export const MAX_SCRIPT_COMMANDS = 500;
export const MAX_SCRIPT_LIGHTS = 64;

export function clampScriptPosition(value: number, size: number): number {
  return Math.max(0, Math.min(size - 1, value));
}
