import type { LinearColor } from "../lighting/color";

export interface Material {
  readonly albedo: LinearColor;
  readonly emissive: LinearColor;
  readonly occluder: boolean;
  /** Fraction of incident radiance returned before multiplication by albedo. */
  readonly bounce: number;
}
