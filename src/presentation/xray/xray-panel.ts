import { InputAction } from "@app/dto/input-state";
import { actionForCode } from "@app/engine/key-bindings";
import type { XRay } from "@app/engine/xray";
import { CADENCE_SOURCE, formatXRayReport, type XRayReport } from "@app/engine/xray-report";
import type { TimerReliability } from "@app/ports/frame-metrics";
import type { DebugView } from "@app/ports/renderer-debug";
import type { DemoScreen } from "../demo-screen";
import "./xray.css";

const LABELS: Record<DebugView, string> = {
  scene: "Сцена", distance: "Поле расстояний", cascade: "Каскад", final: "Итог",
};
const CAPTIONS = {
  albedo: "Альбедо показывает цвет материалов до расчёта освещения.",
  emission: "Эмиссия показывает, какие пиксели сами излучают свет.",
  distance: "Поле расстояний показывает, на сколько пикселей луч может шагнуть до стены.",
  final: "В итоговом кадре материалы и спрайты освещены общим полем света.",
} as const;
const TIMER_LABELS: Record<TimerReliability, string> = {
  unavailable: "GPU-таймеры недоступны",
  unverified: "GPU-таймеры ещё не проверены",
  unreliable: "GPU-таймеры ненадёжны по сравнению с sync-замером",
  reliable: "GPU-таймеры проверены sync-замером",
};

interface Cadence {
  readonly cpuP95: number | null;
  readonly frameP50: number | null;
  readonly frameP95: number | null;
  readonly frameP99: number | null;
}

function ms(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(2)} мс`;
}

function button(label: string): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  return element;
}

export class XRayPanel {
  private readonly panel = document.createElement("section");
  private readonly toggle = button("F1 Рентген");
  private readonly viewButtons = new Map<DebugView, HTMLButtonElement>();
  private readonly layers = document.createElement("div");
  private readonly albedo = button("Альбедо");
  private readonly emission = button("Эмиссия");
  private readonly cascades = document.createElement("div");
  private readonly previous = button("‹");
  private readonly next = button("›");
  private readonly index = document.createElement("span");
  private readonly caption = document.createElement("p");
  private readonly settings = document.createElement("p");
  private readonly cadence = document.createElement("p");
  private readonly timer = document.createElement("p");
  private readonly rows = document.createElement("tbody");
  private readonly passCells = new Map<string, { time: HTMLTableCellElement; source: HTMLTableCellElement }>();
  private readonly measure = button("Замерить проходы (с синхронизацией)");
  private readonly syncStatus = document.createElement("p");
  private readonly copyStatus = document.createElement("p");
  private readonly reportField = document.createElement("input");
  private frameP95: number | null = null;

  constructor(
    private readonly screen: DemoScreen,
    hud: HTMLElement,
    private readonly xray: XRay,
    private readonly build: Pick<XRayReport, "version" | "browser" | "renderer">,
    private readonly changed: () => void,
    measure: () => void,
    private readonly available: () => boolean = () => true,
  ) {
    const panel = this.panel;
    panel.id = "xray-timing";
    panel.className = "xray-panel";
    panel.hidden = true;
    panel.setAttribute("aria-label", "Рентген движка");
    this.toggle.setAttribute("aria-controls", panel.id);
    this.toggle.setAttribute("aria-expanded", "false");
    this.toggle.addEventListener("click", () => { if (this.available()) this.togglePanel(); });
    hud.append(this.toggle);

    const heading = document.createElement("h2");
    heading.textContent = "Рентген движка";
    const close = button("×");
    close.setAttribute("aria-label", "Закрыть рентген");
    close.addEventListener("click", this.togglePanel);
    const header = document.createElement("div");
    header.className = "xray-heading";
    header.append(heading, close);

    const views = document.createElement("div");
    views.className = this.layers.className = this.cascades.className = "xray-options";
    views.setAttribute("role", "group");
    views.setAttribute("aria-label", "Вид рентгена");
    for (const view of xray.renderer.views) {
      const option = button(LABELS[view]);
      this.bindOption(option, () => xray.selectView(view));
      this.viewButtons.set(view, option);
      views.append(option);
    }
    this.layers.setAttribute("role", "group");
    this.layers.setAttribute("aria-label", "Буферы сцены");
    this.bindOption(this.albedo, () => xray.selectLayer("albedo"));
    this.bindOption(this.emission, () => xray.selectLayer("emission"));
    this.layers.append(this.albedo, this.emission);
    this.previous.setAttribute("aria-label", "Предыдущий каскад");
    this.next.setAttribute("aria-label", "Следующий каскад");
    this.index.setAttribute("aria-live", "polite");
    this.bindOption(this.previous, () => xray.stepCascade(-1));
    this.bindOption(this.next, () => xray.stepCascade(1));
    this.cascades.append(this.previous, this.index, this.next);

    const table = document.createElement("table");
    table.setAttribute("aria-label", "Тайминги проходов");
    const row = table.createTHead().insertRow();
    for (const label of ["Проход", "Время", "Источник"]) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = label;
      row.append(cell);
    }
    table.append(this.rows);
    this.measure.disabled = true;
    this.measure.addEventListener("click", (event) => {
      if (event.detail > 0) this.focusCanvas();
      measure();
    });
    this.reportField.hidden = true;
    this.reportField.readOnly = true;
    this.reportField.setAttribute("aria-label", "Строка отчёта");
    const copy = button("Скопировать отчёт");
    copy.addEventListener("click", (event) => { void this.copyReport(event.detail > 0); });
    const actions = document.createElement("div");
    actions.className = "xray-options";
    actions.append(this.measure, copy);
    this.caption.className = "xray-caption";
    this.syncStatus.setAttribute("aria-live", "polite");
    this.copyStatus.setAttribute("aria-live", "polite");
    panel.append(header, views, this.layers, this.cascades, this.caption, this.settings, this.cadence,
      this.timer, table, actions, this.syncStatus, this.reportField, this.copyStatus);
    screen.stage.append(panel);
    this.updateView();
    window.addEventListener("keydown", this.onKeyDown, true);
  }

  get isOpen(): boolean { return this.xray.isOpen; }

  close(): void { if (this.isOpen) this.togglePanel(); }

  syncPreset(): void {
    this.xray.syncPreset();
    if (this.isOpen) this.updateView();
  }

  showSyncStatus(message: string): void { this.syncStatus.textContent = message; }

  resetMeasurements(): void {
    this.frameP95 = null;
    this.showSyncStatus("");
  }

  refresh(cadence: Cadence, canMeasure: boolean): void {
    const { renderer, view } = this.xray;
    this.measure.disabled = !canMeasure;
    // A sync measurement briefly resets the rolling cadence window.
    this.frameP95 = cadence.frameP95 ?? this.frameP95;
    this.settings.textContent = `Пресет ${renderer.lightingPreset} · ${renderer.format ?? "—"} · ${this.build.version}`;
    this.cadence.textContent = `CPU p95 ${ms(cadence.cpuP95)}. Интервал кадров p50 / p95 / p99 `
      + `${ms(cadence.frameP50)} / ${ms(cadence.frameP95)} / ${ms(cadence.frameP99)} · ${CADENCE_SOURCE}`;
    const timings = renderer.readPassTimings();
    this.timer.textContent = TIMER_LABELS[renderer.timerReliability]
      + (view !== "final" && renderer.timerReliability === "reliable" && timings.source !== "sync-замер"
        ? ". GPU-замеры обновляются в виде «Итог»." : "");
    for (const [pass, time] of Object.entries(timings.passesMs)) {
      const cells = this.passCells.get(pass) ?? this.addPass(pass);
      cells.time.textContent = ms(time);
      cells.source.textContent = time === null ? "—" : timings.source;
    }
  }

  private addPass(pass: string): { time: HTMLTableCellElement; source: HTMLTableCellElement } {
    const row = this.rows.insertRow();
    const name = document.createElement("th");
    name.scope = "row";
    name.textContent = pass;
    row.append(name);
    const cells = { time: row.insertCell(), source: row.insertCell() };
    this.passCells.set(pass, cells);
    return cells;
  }

  private bindOption(element: HTMLButtonElement, apply: () => void): void {
    element.addEventListener("click", (event) => {
      if (event.detail > 0) this.focusCanvas();
      apply();
      this.updateView();
      this.changed();
    });
  }

  private readonly togglePanel = (): void => {
    this.xray.toggle();
    this.panel.hidden = !this.isOpen;
    this.toggle.setAttribute("aria-expanded", String(this.isOpen));
    this.reportField.hidden = true;
    this.copyStatus.textContent = "";
    this.focusCanvas();
    this.updateView();
    this.changed();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || !this.available()) return;
    const focused = document.activeElement;
    const hasFocus = focused === this.screen.canvas || focused === this.toggle || this.panel.contains(focused);
    const editing = focused?.closest("input, textarea, select, [contenteditable]");
    const action = actionForCode(event.code);
    if (action === InputAction.toggleXRay && (event.code === "F1" || (hasFocus && !editing))) {
      event.preventDefault();
      if (!event.repeat) this.togglePanel();
      return;
    }
    if (!this.isOpen || this.xray.view !== "cascade" || !hasFocus || editing) return;
    if (event.code === "BracketLeft" || event.code === "BracketRight") {
      event.preventDefault();
      this.xray.stepCascade(event.code === "BracketLeft" ? -1 : 1);
      this.updateView();
      this.changed();
    }
  };

  private focusCanvas(): void { this.screen.canvas.focus({ preventScroll: true }); }

  private updateView(): void {
    const { view, layer, cascadeIndex, renderer } = this.xray;
    const lastCascade = renderer.cascadeLevels.length - 1;
    for (const [name, option] of this.viewButtons) option.setAttribute("aria-pressed", String(name === view));
    this.layers.hidden = view !== "scene";
    this.albedo.setAttribute("aria-pressed", String(layer === "albedo"));
    this.emission.setAttribute("aria-pressed", String(layer === "emission"));
    this.cascades.hidden = view !== "cascade";
    this.index.textContent = `Каскад ${cascadeIndex} из 0–${lastCascade}`;
    this.previous.disabled = cascadeIndex === 0;
    this.next.disabled = cascadeIndex >= lastCascade;
    if (view === "cascade") {
      const { columns, rows, rays, start, end } = renderer.cascadeLevels[cascadeIndex];
      this.caption.textContent = `Каскад ${cascadeIndex}: ${columns}×${rows} проб, ${rays} направлений, `
        + `интервал [${start}, ${Number(end.toFixed(2))}) px. Каждый блок показывает свет одного направления.`;
    } else {
      this.caption.textContent = CAPTIONS[view === "scene" ? layer : view];
    }
  }

  private async copyReport(restoreFocus: boolean): Promise<void> {
    const { canvas } = this.screen;
    const { renderer } = this.xray;
    const report = formatXRayReport({
      ...this.build,
      preset: renderer.lightingPreset,
      format: renderer.format,
      canvas: { width: canvas.width, height: canvas.height },
      timings: renderer.readPassTimings(),
      frameP95: this.frameP95,
    });
    this.reportField.hidden = true;
    try {
      await navigator.clipboard.writeText(report);
      if (!this.isOpen) return;
      this.copyStatus.textContent = "Отчёт скопирован.";
      if (restoreFocus) this.focusCanvas();
    } catch {
      if (!this.isOpen) return;
      this.reportField.value = report;
      this.reportField.hidden = false;
      this.reportField.focus({ preventScroll: true });
      this.reportField.select();
      this.copyStatus.textContent = "Строка выделена. Скопируйте её через Ctrl+C или ⌘C.";
    }
  }
}
