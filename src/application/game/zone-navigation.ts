import type { LoadedZone } from "./load-zone";

export type PlayableZone = "zone1" | "zone2" | "zone3";

export function parsePlayableZone(id: string | null): PlayableZone {
  return id === "zone2" || id === "zone3" ? id : "zone1";
}

export function nextPlayableZone(id: string): PlayableZone | undefined {
  return id === "zone1" ? "zone2" : id === "zone2" ? "zone3" : undefined;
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
