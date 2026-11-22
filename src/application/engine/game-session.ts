import type { RendererState } from "../ports/renderer";

export type SessionEvent =
  | "title-shown" | "start-requested" | "title-dismissed"
  | "menu-opened" | "menu-closed"
  | "credits-opened" | "credits-closed"
  | "xray-opened" | "xray-closed" | "console-opened" | "console-closed"
  | "zone-loading" | "zone-load-ended" | "zone-started" | "zone-finished"
  | "tab-hidden" | "tab-visible"
  | "context-lost" | "context-restored" | "context-failed" | "render-failed"
  | "quality-auto" | "quality-fixed";

/** Gates for the session. The audio adapter still needs a trusted gesture. */
export class GameSession {
  private title = false;
  private startRequested = false;
  private menu = false;
  private credits = false;
  private xray = false;
  private consoleOpen = false;
  private loading = false;
  private finished = false;
  private hidden = false;
  private renderer: RendererState = "active";
  private automatic = false;

  get tabVisible(): boolean { return !this.hidden; }
  get render(): boolean { return this.renderer === "active" && this.tabVisible; }
  get overlaysAvailable(): boolean { return !this.title && !this.menu && !this.credits && !this.loading; }
  get gameInput(): boolean { return this.simulation && !this.consoleOpen; }
  get simulation(): boolean { return this.render && this.overlaysAvailable; }
  get sound(): boolean {
    return this.render && !this.menu && !this.credits && !this.loading && (!this.title || this.startRequested);
  }
  get calibration(): boolean { return this.render && !this.xray && !this.consoleOpen && !this.loading; }
  get autoQuality(): boolean { return this.automatic; }
  get quality(): boolean { return this.automatic && this.simulation && this.calibration && !this.finished; }
  get awaitingStart(): boolean { return this.title && this.startRequested; }
  get zoneFinished(): boolean { return this.finished; }

  /** Returns true at the start of a fresh quality measurement window. */
  handle(event: SessionEvent): boolean {
    const wasMeasuring = this.quality;
    switch (event) {
      case "title-shown": this.title = true; this.startRequested = false; break;
      case "start-requested": this.startRequested = true; break;
      case "title-dismissed": this.title = false; break;
      case "menu-opened": this.menu = true; break;
      case "menu-closed": this.menu = false; break;
      case "credits-opened": this.credits = true; break;
      case "credits-closed": this.credits = false; break;
      case "xray-opened": this.xray = true; break;
      case "xray-closed": this.xray = false; break;
      case "console-opened": this.consoleOpen = true; break;
      case "console-closed": this.consoleOpen = false; break;
      case "zone-loading": this.loading = true; break;
      case "zone-load-ended": this.loading = false; break;
      case "zone-started": this.finished = false; break;
      case "zone-finished": this.finished = true; break;
      case "tab-hidden": this.hidden = true; break;
      case "tab-visible": this.hidden = false; break;
      case "context-lost": this.renderer = "suspended"; break;
      case "context-restored": this.renderer = "active"; break;
      case "context-failed":
      case "render-failed": this.renderer = "failed"; break;
      case "quality-auto": this.automatic = true; break;
      case "quality-fixed": this.automatic = false; break;
    }
    return this.quality && (!wasMeasuring || event === "zone-started");
  }
}
