import type { LoadedZone } from "./load-zone";

export const PLAYABLE_ZONES = ["zone1", "zone2", "zone3", "zone4"] as const;
export type PlayableZone = typeof PLAYABLE_ZONES[number];

export const ZONE_TITLES: Readonly<Record<PlayableZone, string>> = {
  zone1: "I. Пещера",
  zone2: "II. Кристальный грот",
  zone3: "III. Лавовая кузня",
  zone4: "IV. Рассвет",
};

export function parsePlayableZone(id: string | null): PlayableZone {
  return PLAYABLE_ZONES.find((zone) => zone === id) ?? "zone1";
}

export function nextPlayableZone(id: string): PlayableZone | undefined {
  const index = PLAYABLE_ZONES.findIndex((zone) => zone === id);
  return index < 0 ? undefined : PLAYABLE_ZONES[index + 1];
}

/** Commit only the latest selection after its assets have loaded. */
export class ZoneNavigation {
  private selection = 0;
  loading = false;

  constructor(
    private readonly load: (id: PlayableZone) => Promise<LoadedZone>,
    private readonly activate: (zone: LoadedZone) => void,
  ) {}

  async open(id: PlayableZone): Promise<boolean> {
    const selection = ++this.selection;
    this.loading = true;
    try {
      const zone = await this.load(id);
      if (selection !== this.selection) return false;
      this.activate(zone);
      return true;
    } catch (error) {
      if (selection === this.selection) throw error;
      return false;
    } finally {
      if (selection === this.selection) this.loading = false;
    }
  }
}
