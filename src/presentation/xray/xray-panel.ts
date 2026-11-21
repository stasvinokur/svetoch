import { InputAction } from "@app/dto/input-state";
import { actionForCode } from "@app/engine/key-bindings";
import type { XRay } from "@app/engine/xray";
import { CADENCE_SOURCE, formatXRayReport, type XRayReport } from "@app/engine/xray-report";
import type { TimerReliability } from "@app/ports/frame-metrics";
import { JFA_JUMPS, type DebugView } from "@app/ports/renderer-debug";
import type { DemoScreen } from "../demo-screen";
import "./xray.css";

const LABELS: Record<DebugView, string> = {
  scene: "Сцена", jfa: "JFA по шагам", distance: "Поле расстояний", cascade: "Каскад",
  indirect: "Только каскады ≥ k", normals: "Нормали", final: "Итог",
};
const CAPTIONS = {
  albedo: "Альбедо показывает цвет материалов до расчёта освещения.",
  emission: "Эмиссия показывает, какие пиксели сами излучают свет.",
  distance: "Поле расстояний показывает, на сколько пикселей луч может шагнуть до стены.",
  normals: "Красный и зелёный кодируют X и Y нормали. Синий выделяет плоские участки без наклона.",
  final: "Материалы и спрайты освещены общим полем света. Наведите курсор на кадр, чтобы увидеть лучи пробы.",
  indirect: "Освещённость собрана из выбранного каскада и дальних. Сравните с итогом, чтобы увидеть вклад ближних лучей.",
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

function slider(label: string): HTMLInputElement {
  const element = document.createElement("input");
  element.type = "range";
  element.min = "0";
  element.setAttribute("aria-label", label);
  return element;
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
  private readonly closeButton = button("×");
  private readonly openError = document.createElement("span");
  private readonly viewButtons = new Map<DebugView, HTMLButtonElement>();
  private readonly layers = document.createElement("div");
  private readonly albedo = button("Альбедо");
  private readonly emission = button("Эмиссия");
  private readonly cascades = document.createElement("div");
  private readonly previous = button("‹");
  private readonly next = button("›");
  private readonly index = document.createElement("span");
  private readonly cascadeSlider = slider("Индекс каскада");
  private readonly jfaSlider = slider("Шаг прыжка JFA");
  private readonly bounce = button("Отскок");
  private readonly amortize = button("Амортизация верхних каскадов");
  private readonly stress = button("100 огней");
  private readonly stressTimes = document.createElement("p");
  private readonly caption = document.createElement("p");
  private readonly rayLegend = document.createElement("p");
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
  private returnFocus: HTMLButtonElement | null = null;

  constructor(
    private readonly screen: DemoScreen,
    hud: HTMLElement,
    private readonly xray: XRay,
    private readonly build: Pick<XRayReport, "version" | "browser" | "renderer">,
    private readonly changed: () => void,
    measure: () => void,
    private readonly available: () => boolean = () => true,
    measureStress?: () => void,
  ) {
    const panel = this.panel;
    panel.id = "xray-timing";
    panel.className = "xray-panel";
    panel.hidden = true;
    panel.setAttribute("aria-label", "Рентген движка");
    this.toggle.setAttribute("aria-controls", panel.id);
    this.toggle.setAttribute("aria-expanded", "false");
    this.toggle.addEventListener("click", () => { if (this.available()) this.togglePanel(); });
    this.openError.className = "xray-open-error";
    this.openError.setAttribute("role", "alert");
    hud.append(this.toggle, this.openError);

    const heading = document.createElement("h2");
    heading.textContent = "Рентген движка";
    this.closeButton.setAttribute("aria-label", "Закрыть рентген");
    this.closeButton.addEventListener("click", this.togglePanel);
    const header = document.createElement("div");
    header.className = "xray-heading";
    header.append(heading, this.closeButton);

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
    this.cascades.append(this.previous, this.index, this.next, this.cascadeSlider);
    this.cascadeSlider.addEventListener("input", () => this.choose(() => xray.selectCascade(this.cascadeSlider.valueAsNumber)));
    this.jfaSlider.max = String(JFA_JUMPS.length - 1);
    this.jfaSlider.addEventListener("input", () => this.choose(() => xray.selectJump(this.jfaSlider.valueAsNumber)));
    const toggles = document.createElement("div");
    toggles.className = "xray-options";
    this.bindOption(this.bounce, () => xray.toggleBounce());
    this.bindOption(this.amortize, () => xray.toggleAmortize());
    this.bindOption(this.stress, () => {
      xray.toggleStress();
      if (xray.stressEnabled) measureStress?.();
    });
    this.stress.hidden = !xray.canStress;
    this.stressTimes.setAttribute("aria-live", "polite");
    toggles.append(this.bounce, this.amortize, this.stress);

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
    this.rayLegend.textContent = "Точка — попадание, крест — вылет из зоны, рамка — конец интервала. Масштаб лучей зависит от каскада.";
    this.syncStatus.setAttribute("aria-live", "polite");
    this.copyStatus.setAttribute("aria-live", "polite");
    panel.append(header, views, this.layers, this.jfaSlider, this.cascades, this.caption, this.rayLegend, toggles, this.stressTimes, this.settings, this.cadence,
      this.timer, table, actions, this.syncStatus, this.reportField, this.copyStatus);
    screen.stage.append(panel);
    this.updateView();
    window.addEventListener("keydown", this.onKeyDown, true);
  }

  get isOpen(): boolean { return this.xray.isOpen; }

  close(): void { if (this.isOpen) this.togglePanel(); }

  showView(view: DebugView): void {
    this.xray.selectView(view);
    if (!this.isOpen) this.togglePanel(false);
    else {
      this.updateView();
      this.changed();
    }
  }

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
    this.stress.disabled = !canMeasure;
    this.refreshOptions();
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
      cells.source.textContent = pass.startsWith("P12") && renderer.probeReadbackEvery
        ? `Асинхронный readback · каждые ${renderer.probeReadbackEvery} кадра · без ожидания`
        : time === null ? "—" : timings.source;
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
      this.choose(apply);
    });
  }

  private choose(apply: () => void): void {
    apply();
    this.updateView();
    this.changed();
  }

  private readonly togglePanel = (focus: boolean | Event = true): void => {
    const trigger = document.activeElement;
    try {
      this.xray.toggle();
    } catch (error) {
      this.openError.textContent = "Не удалось открыть рентген. Игра продолжается.";
      console.warn(this.openError.textContent, error);
      return;
    }
    this.openError.textContent = "";
    this.panel.hidden = !this.isOpen;
    this.toggle.setAttribute("aria-expanded", String(this.isOpen));
    this.reportField.hidden = true;
    this.copyStatus.textContent = "";
    if (this.isOpen) {
      this.returnFocus = trigger instanceof HTMLButtonElement && trigger !== this.toggle
        && this.screen.stage.contains(trigger) ? trigger : null;
      if (this.returnFocus) this.closeButton.focus({ preventScroll: true });
      else if (focus !== false) this.focusCanvas();
    } else {
      this.returnFocus?.focus({ preventScroll: true });
      if (document.activeElement !== this.returnFocus) this.focusCanvas();
      this.returnFocus = null;
    }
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
    if (!this.isOpen || !["cascade", "indirect", "final"].includes(this.xray.view) || !hasFocus || editing) return;
    if (event.code === "BracketLeft" || event.code === "BracketRight") {
      event.preventDefault();
      this.xray.stepCascade(event.code === "BracketLeft" ? -1 : 1);
      this.updateView();
      this.changed();
    }
  };

  private focusCanvas(): void { this.screen.canvas.focus({ preventScroll: true }); }

  private refreshOptions(): void {
    this.bounce.setAttribute("aria-pressed", String(this.xray.bounce));
    this.amortize.setAttribute("aria-pressed", String(this.xray.amortize));
    this.stress.setAttribute("aria-pressed", String(this.xray.stressEnabled));
    this.stressTimes.hidden = !this.xray.stressEnabled && this.xray.rcBefore === null;
    this.stressTimes.textContent = `RC (sync) · без огней ${ms(this.xray.rcBefore)} · с огнями ${ms(this.xray.rcAfter)}`;
  }

  private updateView(): void {
    const { view, layer, cascadeIndex, renderer } = this.xray;
    const lastCascade = renderer.cascadeLevels.length - 1;
    for (const [name, option] of this.viewButtons) option.setAttribute("aria-pressed", String(name === view));
    this.layers.hidden = view !== "scene";
    this.albedo.setAttribute("aria-pressed", String(layer === "albedo"));
    this.emission.setAttribute("aria-pressed", String(layer === "emission"));
    this.cascades.hidden = view !== "cascade" && view !== "indirect" && view !== "final";
    this.cascadeSlider.max = String(lastCascade);
    this.cascadeSlider.value = String(cascadeIndex);
    this.cascadeSlider.setAttribute("aria-valuetext", `Каскад ${cascadeIndex}`);
    this.jfaSlider.hidden = view !== "jfa";
    this.jfaSlider.value = String(this.xray.jumpStep);
    this.rayLegend.hidden = view !== "cascade" && view !== "final";
    this.refreshOptions();
    this.index.textContent = `Каскад ${cascadeIndex} из 0–${lastCascade}`;
    this.previous.disabled = cascadeIndex === 0;
    this.next.disabled = cascadeIndex >= lastCascade;
    if (view === "cascade") {
      const { columns, rows, rays, start, end } = renderer.cascadeLevels[cascadeIndex];
      this.caption.textContent = `Каскад ${cascadeIndex}: ${columns}×${rows} проб, ${rays} направлений, `
        + `интервал [${start}, ${Number(end.toFixed(2))}) px. Блоки — направления, линии под курсором — лучи пробы.`;
    } else if (view === "jfa") {
      const jump = JFA_JUMPS[this.xray.jumpStep];
      const unit = jump === 1 ? "ячейка" : jump <= 4 || jump === 32 || jump === 64 ? "ячейки" : "ячеек";
      const label = `Прыжок ${jump} ${unit}`;
      this.jfaSlider.setAttribute("aria-valuetext", label);
      this.caption.textContent = `${label}. Цвет обозначает ближайшее найденное семя. Тёмные области ещё ждут семени.`;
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
      debug: { bounce: this.xray.bounce, amortize: this.xray.amortize,
        lights100: { enabled: this.xray.stressEnabled, beforeMs: this.xray.rcBefore, afterMs: this.xray.rcAfter },
        ...(renderer.probeReadbackEvery
          ? { probeReadback: { everyFrames: renderer.probeReadbackEvery, asynchronous: true } } : {}),
      },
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
