import { LIGHTING_PRESETS } from "@domain/engine/lighting/cascade-config";
import { JFA_JUMPS, type DebugView, type RendererDebug, type SceneLayer } from "../ports/renderer-debug";

const FINAL = { view: "final" } as const;

export class XRay {
  private open = false;
  private selectedView: DebugView = "final";
  private selectedLayer: SceneLayer = "albedo";
  private index = 0;
  private jump = 0;
  private bounceOverride?: boolean;
  private amortizeOverride?: boolean;
  private stress = false;
  private syncPending = false;
  rcBefore: number | null = null;
  rcAfter: number | null = null;

  constructor(readonly renderer: RendererDebug, private readonly setStress?: (enabled: boolean) => void) {}

  get isOpen(): boolean { return this.open; }
  get view(): DebugView { return this.selectedView; }
  get layer(): SceneLayer { return this.selectedLayer; }
  get cascadeIndex(): number { return this.index; }
  get jumpStep(): number { return this.jump; }
  get bounce(): boolean { return this.bounceOverride ?? this.renderer.sceneBounce ?? true; }
  get amortize(): boolean {
    return this.amortizeOverride ?? (LIGHTING_PRESETS[this.renderer.lightingPreset].upperPeriod > 1);
  }
  get canStress(): boolean { return this.setStress !== undefined; }
  get stressEnabled(): boolean { return this.stress; }
  get needsAutoSync(): boolean {
    return this.open && this.syncPending && this.renderer.timerReliability !== "reliable";
  }

  toggle(): void {
    if (!this.open) {
      this.applySelection();
      this.open = true;
      this.invalidateSync();
      return;
    }
    this.renderer.setDebugView(FINAL);
    this.open = false;
    this.bounceOverride = this.amortizeOverride = undefined;
    this.applyOptions();
    if (this.stress) this.toggleStress();
  }

  invalidateSync(): void { this.syncPending = this.open; }

  markSyncAttempt(): void { this.syncPending = false; }

  toggleBounce(): void {
    this.bounceOverride = !this.bounce;
    this.applyOptions();
  }

  useSceneBounce(): void {
    this.bounceOverride = undefined;
    this.applyOptions();
  }

  toggleAmortize(): void {
    this.amortizeOverride = !this.amortize;
    this.applyOptions();
  }

  toggleStress(): void {
    if (!this.setStress) return;
    this.stress = !this.stress;
    this.setStress(this.stress);
  }

  private applyOptions(): void {
    this.renderer.setDebugOptions?.(this.bounceOverride, this.amortizeOverride);
    this.rcBefore = this.rcAfter = null;
    this.invalidateSync();
  }

  selectView(view: DebugView): void {
    if (!this.renderer.views.includes(view)) return;
    this.selectedView = view;
    this.apply();
  }

  selectLayer(layer: SceneLayer): void {
    this.selectedLayer = layer;
    if (this.view === "scene") this.apply();
  }

  selectJump(step: number): void {
    this.jump = Number.isInteger(step) ? Math.max(0, Math.min(step, JFA_JUMPS.length - 1)) : 0;
    if (this.view === "jfa") this.apply();
  }

  selectCascade(index: number): void {
    this.index = Number.isInteger(index) ? Math.max(0, Math.min(index, this.renderer.cascadeLevels.length - 1)) : 0;
    this.apply();
  }

  stepCascade(step: -1 | 1): void { this.selectCascade(this.index + step); }

  syncPreset(): void {
    this.selectCascade(this.index);
    if (this.stress) this.toggleStress();
    this.rcBefore = this.rcAfter = null;
  }

  private apply(): void {
    if (this.open) this.applySelection();
  }

  private applySelection(): void {
    const view = this.view;
    if (view === "final") this.renderer.setDebugView({ view, probe: this.index });
    else if (view === "scene") this.renderer.setDebugView({ view, layer: this.layer });
    else if (view === "jfa") this.renderer.setDebugView({ view, step: this.jump });
    else if (view === "cascade" || view === "indirect") this.renderer.setDebugView({ view, index: this.index });
    else this.renderer.setDebugView({ view });
  }
}
