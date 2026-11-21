import type { LinearColor } from "@domain/engine/lighting/color";
import type { Material } from "@domain/engine/world/material";

import type { Crystal } from "./crystals";

export const BLOCK_SIZE = 8;

export interface ZonePoint {
  readonly x: number;
  readonly y: number;
}

export interface ZoneRect extends ZonePoint {
  readonly width: number;
  readonly height: number;
}

export interface ZoneLight extends ZonePoint {
  readonly color: LinearColor;
  readonly radius: number;
  readonly power: number;
  readonly flicker: { readonly amount: number; readonly hz: number };
}

export interface FireflySwarm extends ZonePoint {
  readonly count: number;
  readonly radius: number;
  readonly towardsExit: boolean;
}

export type HintKind = "throw" | "color" | "jump" | "action" | "crystal";

export interface ZoneDefinition {
  readonly id: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly spawn: ZonePoint;
  readonly exit: ZonePoint;
  readonly checkpoints: readonly ZonePoint[];
  readonly lights: readonly ZoneLight[];
  readonly pools: readonly (ZoneRect & { readonly material: number })[];
  readonly fireflies: readonly FireflySwarm[];
  readonly crystals: readonly Crystal[];
  readonly hints: readonly (ZoneRect & { readonly kind: HintKind })[];
}

export interface ZoneMaterial extends Material {
  readonly solid: boolean;
}
