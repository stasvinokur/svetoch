import type { CascadeLevel, LightingPreset } from "@domain/engine/lighting/cascade-config";
import { SCRIPT_VIEWS } from "@domain/engine/scripting/script-command";
import type { PassMetrics } from "../dto/pass-metrics";
import type { TimerReliability } from "./frame-metrics";

export const DEBUG_VIEWS = SCRIPT_VIEWS;
export const JFA_JUMPS = [64, 32, 16, 8, 4, 2, 1] as const;
export type DebugView = (typeof DEBUG_VIEWS)[number];
export type SceneLayer = "albedo" | "emission";
export type DebugSelection =
  | { readonly view: "final"; readonly probe?: number }
  | { readonly view: "scene"; readonly layer: SceneLayer }
  | { readonly view: "jfa"; readonly step: number }
  | { readonly view: "distance" }
  | { readonly view: "normals" }
  | { readonly view: "cascade"; readonly index: number }
  | { readonly view: "indirect"; readonly index: number };

export interface RendererDebug {
  readonly views: readonly DebugView[];
  readonly cascadeLevels: readonly CascadeLevel[];
  readonly lightingPreset: LightingPreset;
  readonly format: "RGBA8" | "RGBA16F" | null;
  readonly timerReliability: TimerReliability;
  setDebugView(selection: DebugSelection): void;
  readPassTimings(): PassMetrics;
  setDebugOptions?(bounce: boolean | undefined, amortize: boolean | undefined): void;
  readonly sceneBounce?: boolean;
  readonly probeReadbackEvery?: number;
}
