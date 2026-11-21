export interface ZoneAssets {
  readonly manifest: unknown;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

export interface ZoneAssetLoader {
  load(): Promise<ZoneAssets>;
}
