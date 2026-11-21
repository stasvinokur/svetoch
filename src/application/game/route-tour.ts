import type { LoadedZone } from "./load-zone";

export interface RouteTourSegment {
  readonly zone: LoadedZone;
  readonly fraction: number;
  readonly seconds: number;
}

export function planRouteTour(zones: readonly LoadedZone[], seconds: number): RouteTourSegment[] {
  const distances = zones.map(({ definition: { spawn, exit } }) => Math.abs(exit.x - spawn.x));
  const total = distances.reduce((sum, distance) => sum + distance, 0);
  return zones.map((zone, index) => {
    const fraction = distances[index] / total;
    return { zone, fraction, seconds: seconds * fraction };
  });
}
