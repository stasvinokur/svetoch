import type { DebugView, RendererDebug, SceneLayer } from "../ports/renderer-debug";

const FINAL = { view: "final" } as const;

export class XRay {
  private open = false;
  private selectedView: DebugView = "final";
  private selectedLayer: SceneLayer = "albedo";
  private index = 0;
  private syncPending = false;

  constructor(readonly renderer: RendererDebug) {}

  get isOpen(): boolean { return this.open; }
  get view(): DebugView { return this.selectedView; }
  get layer(): SceneLayer { return this.selectedLayer; }
  get cascadeIndex(): number { return this.index; }
  get needsAutoSync(): boolean {
    return this.open && this.syncPending && this.renderer.timerReliability !== "reliable";
  }

  toggle(): void {
    this.open = !this.open;
    this.invalidateSync();
    this.apply();
  }

  invalidateSync(): void { this.syncPending = this.open; }

  markSyncAttempt(): void { this.syncPending = false; }

  selectView(view: DebugView): void {
    if (!this.renderer.views.includes(view)) return;
    this.selectedView = view;
    this.apply();
  }

  selectLayer(layer: SceneLayer): void {
    this.selectedLayer = layer;
    if (this.view === "scene") this.apply();
  }

  stepCascade(step: -1 | 1): void {
    this.index = this.clampCascade(this.index + step);
    if (this.view === "cascade") this.apply();
  }

  syncPreset(): void {
    const index = this.clampCascade(this.index);
    if (this.index === index) return;
    this.index = index;
    if (this.view === "cascade") this.apply();
  }

  private clampCascade(index: number): number {
    return Math.max(0, Math.min(index, this.renderer.cascadeLevels.length - 1));
  }

  private apply(): void {
    if (!this.open || this.view === "final") this.renderer.setDebugView(FINAL);
    else if (this.view === "scene") this.renderer.setDebugView({ view: "scene", layer: this.layer });
    else if (this.view === "cascade") this.renderer.setDebugView({ view: "cascade", index: this.index });
    else this.renderer.setDebugView({ view: "distance" });
  }
}
