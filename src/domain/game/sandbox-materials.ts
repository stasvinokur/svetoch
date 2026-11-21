import { linearColor } from "../engine/lighting/color";
import type { Material } from "../engine/world/material";

export const SandboxMaterial = { air: 0, stone: 1, moss: 2, crystal: 3, glow: 4 } as const;

const dark = { r: 0, g: 0, b: 0 };

export const SANDBOX_MATERIALS: readonly Material[] = [
  { albedo: linearColor(0.42, 0.45, 0.53), emissive: dark, occluder: false, bounce: 0 },
  { albedo: linearColor(0.72, 0.71, 0.78), emissive: dark, occluder: true, bounce: 0.57 },
  { albedo: linearColor(0.55, 0.82, 0.43), emissive: dark, occluder: true, bounce: 0.7 },
  { albedo: linearColor(0.66, 0.56, 0.88), emissive: dark, occluder: true, bounce: 0.64 },
  { albedo: linearColor(0.48, 0.75, 0.8), emissive: { r: 0.19, g: 2.2, b: 3.6 }, occluder: true, bounce: 0.46 },
];
