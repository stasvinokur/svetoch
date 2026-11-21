import type { LightingPreset } from "@domain/engine/lighting/cascade-config";

export interface ScriptPoint { readonly x: number; readonly y: number }

export interface ScriptSnapshot {
  readonly version: string;
  readonly player: ScriptPoint;
  readonly cursor: ScriptPoint | null;
  readonly cam: ScriptPoint;
  readonly lavaY: number | null;
  readonly speed: number;
  readonly gi: {
    readonly preset: LightingPreset;
    readonly format: "RGBA8" | "RGBA16F" | null;
    readonly rc_ms: number | null;
    readonly fps: number | null;
    readonly emitters: number;
    readonly bounce: boolean;
    readonly view: string;
  };
}

export const EMPTY_SCRIPT_SNAPSHOT: ScriptSnapshot = {
  version: "", player: { x: 0, y: 0 }, cursor: null, cam: { x: 0, y: 0 }, lavaY: null, speed: 1,
  gi: { preset: "medium", format: null, rc_ms: null, fps: null, emitters: 0, bounce: true, view: "final" },
};
