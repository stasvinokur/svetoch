import type { LightingPreset } from "@domain/engine/lighting/cascade-config";

const SLOW_FRAME_MS = 1000 / 30 * 1.1;

export function usesTouchControls(coarsePointer: boolean, finePointer: boolean, sawTouch: boolean): boolean {
  return sawTouch || (coarsePointer && !finePointer);
}

export function isSlowOnPotato(preset: LightingPreset, medianFrameMs: number | null): boolean {
  return preset === "potato" && medianFrameMs !== null && Number.isFinite(medianFrameMs)
    && medianFrameMs > SLOW_FRAME_MS;
}
