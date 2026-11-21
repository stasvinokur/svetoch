export const MAX_SCRIPT_COMMANDS = 500;
export const MAX_SCRIPT_LIGHTS = 64;

export function clampScriptPosition(value: number, size: number): number {
  return Math.max(0, Math.min(size - 1, value));
}

export const MAX_SCRIPT_PARTICLES = 500;
export const MAX_SCRIPT_EDIT_PIXELS = 16_384;
export const MAX_SCRIPT_TIMERS = 8;
export const MIN_SCRIPT_TIMER_SECONDS = 0.1;
