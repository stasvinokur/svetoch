import { LIGHTING_HEIGHT, LIGHTING_WIDTH } from "../world/camera";

export const LIGHTING_PRESETS = {
  high: { baseSpacing: 1, count: 6, jfaScale: 1, upperPeriod: 1 },
  medium: { baseSpacing: 4, count: 5, jfaScale: 1, upperPeriod: 1 },
  low: { baseSpacing: 4, count: 4, jfaScale: 2, upperPeriod: 1 },
  potato: { baseSpacing: 4, count: 4, jfaScale: 2, upperPeriod: 4 },
} as const;

export type LightingPreset = keyof typeof LIGHTING_PRESETS;

export interface CascadeLevel {
  readonly start: number;
  readonly end: number;
  readonly spacing: number;
  readonly columns: number;
  readonly rows: number;
  readonly raySide: number;
  readonly rays: number;
  readonly traceWidth: number;
  readonly traceHeight: number;
  readonly mergeWidth: number;
  readonly mergeHeight: number;
  /** Number of directional radiance samples in the trace atlas. */
  readonly capacity: number;
}

export class CascadeConfig {
  readonly levels: readonly CascadeLevel[];
  readonly capacity: number;

  static forPreset(preset: LightingPreset): CascadeConfig {
    const { baseSpacing, count } = LIGHTING_PRESETS[preset];
    return new CascadeConfig(baseSpacing, count, LIGHTING_WIDTH, LIGHTING_HEIGHT);
  }

  constructor(readonly baseSpacing: number, count: number, width: number, height: number) {
    const edge = Math.hypot(width, height) + 1;
    const levels: CascadeLevel[] = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
      const start = baseSpacing * (4 ** i - 1) / 3;
      const end = i + 1 === count ? Math.max(start + 1, edge) : baseSpacing * (4 ** (i + 1) - 1) / 3;
      const spacing = baseSpacing * 2 ** i;
      const columns = Math.ceil(width / spacing);
      const rows = Math.ceil(height / spacing);
      const raySide = 2 ** (i + 1);
      const rays = raySide * raySide;
      const capacity = columns * rows * rays;

      levels.push({
        start, end, spacing, columns, rows, raySide, rays, capacity,
        traceWidth: columns * raySide,
        traceHeight: rows * raySide,
        mergeWidth: columns * raySide / 2,
        mergeHeight: rows * raySide / 2,
      });
      total += capacity;
    }
    this.levels = levels;
    this.capacity = total;
  }
}
