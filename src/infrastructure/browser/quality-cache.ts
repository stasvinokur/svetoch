import { parsePreset } from "@app/engine/quality-policy";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";

export class QualityCache {
  private readonly key: string;

  constructor(renderer: string, build: string) {
    this.key = `svetoch:quality:2:${JSON.stringify([renderer, build])}`;
  }

  read(): LightingPreset | null {
    try { return parsePreset(localStorage.getItem(this.key)); } catch { return null; }
  }

  write(preset: LightingPreset): void {
    try { localStorage.setItem(this.key, preset); } catch { /* Storage can be disabled. */ }
  }

  clear(): void {
    try { localStorage.removeItem(this.key); } catch { /* Storage can be disabled. */ }
  }
}
