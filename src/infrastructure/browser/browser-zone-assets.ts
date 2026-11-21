import type { ZoneAssetLoader, ZoneAssets } from "@app/ports/zone-assets";
import { decodeMaterialPng } from "./material-png";

async function fetchAsset(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Не удалось загрузить ассет зоны (HTTP ${response.status})`);
  return response;
}

export class BrowserZoneAssets implements ZoneAssetLoader {
  constructor(private readonly manifestUrl: string, private readonly materialUrl: string) {}

  async load(): Promise<ZoneAssets> {
    const [manifest, map] = await Promise.all([
      fetchAsset(this.manifestUrl).then((response): Promise<unknown> => response.json()),
      fetchAsset(this.materialUrl).then((response) => response.arrayBuffer()).then(decodeMaterialPng),
    ]);
    return { manifest, ...map };
  }
}
