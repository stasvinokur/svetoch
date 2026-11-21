import type { LightingPreset } from "@domain/engine/lighting/cascade-config";

export const PRESET_LABELS: Record<LightingPreset, string> = {
  high: "High", medium: "Med", low: "Low", potato: "Potato",
};

export function fpsFromCadence(frameMs: number | null): number | null {
  return frameMs !== null && Number.isFinite(frameMs) && frameMs > 0
    ? Math.round(1000 / frameMs) : null;
}

export function formatPerformance(preset: LightingPreset, format: string | null, fps: number | null): string {
  return `${PRESET_LABELS[preset]} · ${format ?? "—"} · ${fps ?? "—"} FPS`;
}
