import type { CascadeLevel, LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { PassMetrics } from "../dto/pass-metrics";
import type { TimerReliability } from "./frame-metrics";

export const DEBUG_VIEWS = ["scene", "distance", "cascade", "final"] as const;
export type DebugView = (typeof DEBUG_VIEWS)[number];
export type SceneLayer = "albedo" | "emission";
export type DebugSelection =
  | { readonly view: "final" }
  | { readonly view: "scene"; readonly layer: SceneLayer }
  | { readonly view: "distance" }
  | { readonly view: "cascade"; readonly index: number };

export interface RendererDebug {
  readonly views: readonly DebugView[];
  readonly cascadeLevels: readonly CascadeLevel[];
  readonly lightingPreset: LightingPreset;
  readonly format: "RGBA8" | "RGBA16F" | null;
  readonly timerReliability: TimerReliability;
  setDebugView(selection: DebugSelection): void;
  readPassTimings(): PassMetrics;
}
