import { InputAction } from "@app/dto/input-state";
import { actionForCode } from "@app/engine/key-bindings";
import type { XRay } from "@app/engine/xray";
import { CADENCE_SOURCE, formatXRayReport, type XRayReport } from "@app/engine/xray-report";
import type { TimerReliability } from "@app/ports/frame-metrics";
import { JFA_JUMPS, type DebugView } from "@app/ports/renderer-debug";
import type { DemoScreen } from "../demo-screen";
import { passBarWidth } from "./pass-bar-width";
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
const PROBE_PASS = "P12 probe";

interface PassCells {
  readonly bar: HTMLSpanElement;
  readonly time: HTMLSpanElement;
  readonly source: HTMLTableCellElement;
  readonly lighting: boolean;
}

interface Cadence {
  readonly cpuP95: number | null;
  readonly frameP50: number | null;
  readonly frameP95: number | null;
  readonly frameP99: number | null;
}

function ms(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(2)} мс`;
}

function timeText(value: number | null): string {
  return value === null ? "—" : value > 0 && value < 0.01 ? "<0.01" : value.toFixed(2);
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
  private readonly viewPanel = document.createElement("div");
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
  private readonly amortize = button("Амортизация");
  private readonly stress = button("100 огней");
  private readonly stressTimes = document.createElement("p");
  private readonly caption = document.createElement("p");
  private readonly rayLegend = document.createElement("p");
  private readonly settings = document.createElement("p");
  private readonly cadence = document.createElement("p");
  private readonly timer = document.createElement("p");
  private readonly rows = document.createElement("tbody");
  private readonly passCells = new Map<string, PassCells>();
  private readonly lightingTotal = document.createElement("span");
  private readonly frameTotal = document.createElement("span");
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
    this.closeButton.className = "sv-button sv-button--ghost xray-close";
    this.closeButton.setAttribute("aria-label", "Закрыть рентген");
    this.closeButton.addEventListener("click", this.togglePanel);
    const header = document.createElement("div");
    header.className = "xray-heading";
    header.append(heading, this.closeButton);

    const views = document.createElement("div");
    views.className = this.layers.className = "xray-options";
    views.setAttribute("role", "tablist");
    views.setAttribute("aria-label", "Вид рентгена");
    views.addEventListener("keydown", this.onTabKeyDown);
    this.viewPanel.className = "xray-view";
    this.viewPanel.id = "xray-view-panel";
    this.viewPanel.setAttribute("role", "tabpanel");
    for (const view of xray.renderer.views) {
      const option = button(LABELS[view]);
      option.id = `xray-view-${view}`;
      option.setAttribute("role", "tab");
      option.setAttribute("aria-controls", this.viewPanel.id);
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
    this.index.className = "xray-index";
    this.index.setAttribute("aria-live", "polite");
    this.bindOption(this.previous, () => xray.stepCascade(-1));
    this.bindOption(this.next, () => xray.stepCascade(1));
    const steps = document.createElement("div");
    steps.className = "xray-cascade-steps";
    steps.append(this.previous, this.next);
    this.cascades.className = "xray-cascades";
    this.cascades.append(this.index, steps, this.cascadeSlider);
    this.cascadeSlider.addEventListener("input", () => this.choose(() => xray.selectCascade(this.cascadeSlider.valueAsNumber)));
    this.jfaSlider.max = String(JFA_JUMPS.length - 1);
    this.jfaSlider.addEventListener("input", () => this.choose(() => xray.selectJump(this.jfaSlider.valueAsNumber)));
    const toggles = document.createElement("div");
    toggles.className = "xray-toggles";
    this.amortize.setAttribute("aria-label", "Амортизация верхних каскадов");
    this.bindOption(this.bounce, () => xray.toggleBounce());
    this.bindOption(this.amortize, () => xray.toggleAmortize());
    this.bindOption(this.stress, () => {
      xray.toggleStress();
      if (xray.stressEnabled) measureStress?.();
    });
    toggles.append(this.bounce, this.amortize);
    const stress = document.createElement("div");
    stress.className = "xray-stress";
    stress.hidden = !xray.canStress;
    this.stress.className = "sv-button sv-button--primary";
    this.stressTimes.setAttribute("aria-live", "polite");
    this.stressTimes.title = "Синхронный замер P3–P8 до и после включения огней";
    stress.append(this.stress, this.stressTimes);

    const timings = document.createElement("div");
    timings.className = "xray-timings";
    const timingsHeading = document.createElement("h3");
    timingsHeading.textContent = "Проходы кадра";
    const table = document.createElement("table");
    table.setAttribute("aria-label", "Тайминги проходов");
    const row = table.createTHead().insertRow();
    for (const label of ["Проход", "Время, мс", "Источник"]) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = label;
      row.append(cell);
    }
    table.append(this.rows);
    const totals = document.createElement("p");
    totals.className = "xray-totals";
    this.frameTotal.title = "Сумма измеренных проходов P1–P11";
    totals.append(this.lightingTotal, this.frameTotal);
    timings.append(timingsHeading, table, totals);
    this.settings.className = this.cadence.className = "xray-metadata";
    this.measure.className = "sv-button sv-button--ghost xray-measure";
    this.measure.disabled = true;
    this.measure.addEventListener("click", (event) => {
      if (event.detail > 0) this.focusCanvas();
      measure();
    });
    this.reportField.hidden = true;
    this.reportField.readOnly = true;
    this.reportField.className = "xray-report";
    this.reportField.setAttribute("aria-label", "Строка отчёта");
    const copy = button("Скопировать отчёт");
    copy.className = "sv-button sv-button--ghost xray-copy";
    copy.addEventListener("click", (event) => { void this.copyReport(event.detail > 0); });
    const actions = document.createElement("div");
    actions.className = "xray-actions";
    actions.append(copy, this.timer);
    this.caption.className = "xray-caption";
    this.rayLegend.className = "xray-ray-legend";
    this.rayLegend.textContent = "Точка — попадание, крест — вылет из зоны, рамка — конец интервала. Масштаб лучей зависит от каскада.";
    this.syncStatus.setAttribute("aria-live", "polite");
    this.copyStatus.setAttribute("aria-live", "polite");
    this.viewPanel.append(this.layers, this.jfaSlider, this.cascades, this.caption, this.rayLegend);
    panel.append(header, views, this.viewPanel, toggles, stress, timings, actions, this.measure,
      this.syncStatus, this.reportField, this.copyStatus, this.settings, this.cadence);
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
    const passes = timings.passesMs;
    let max = 0;
    let lighting: number | null = null;
    let frame: number | null = null;
    for (const pass in passes) {
      if (pass === PROBE_PASS) continue;
      const time = passes[pass];
      const cells = this.passCells.get(pass) ?? this.addPass(pass);
      cells.time.textContent = timeText(time);
      cells.source.textContent = time === null ? "—" : timings.source;
      if (time === null) continue;
      max = Math.max(max, time);
      frame = (frame ?? 0) + time;
      if (cells.lighting) lighting = (lighting ?? 0) + time;
    }
    for (const pass in passes) {
      if (pass === PROBE_PASS) continue;
      const bar = this.passCells.get(pass)!.bar;
      bar.style.width = `${passBarWidth(passes[pass], max)}%`;
    }
    const probe = this.passCells.get(PROBE_PASS) ?? this.addPass(PROBE_PASS);
    const every = renderer.probeReadbackEvery;
    probe.source.textContent = every ? `Асинхронный readback · каждые ${every} кадра` : "Не используется";
    this.lightingTotal.textContent = `Свет P3–P8 · ${ms(lighting)}`;
    this.frameTotal.textContent = `Кадр · ${ms(frame)}`;
  }

  private addPass(pass: string): PassCells {
    const row = this.rows.insertRow();
    const name = document.createElement("th");
    name.scope = "row";
    const space = pass.indexOf(" ");
    const number = document.createElement("span");
    number.textContent = pass.slice(0, space);
    name.append(number, pass.slice(space));
    row.append(name);
    const track = document.createElement("span");
    track.className = "xray-track";
    track.setAttribute("aria-hidden", "true");
    const bar = document.createElement("span");
    bar.className = "xray-bar";
    track.append(bar);
    const time = document.createElement("span");
    const value = document.createElement("div");
    value.className = "xray-time";
    value.append(track, time);
    row.insertCell().append(value);
    const passNumber = Number(pass.slice(1, space));
    const lighting = passNumber >= 3 && passNumber <= 8;
    if (lighting) row.className = "xray-lighting-pass";
    if (pass === PROBE_PASS) {
      row.className = "xray-async-pass";
      time.textContent = "async";
    }
    const cells = { bar, time, source: row.insertCell(), lighting };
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
      this.panel.scrollTop = 0;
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
    if (this.isOpen && focused === this.screen.canvas && event.code === "Tab" && !event.shiftKey) {
      event.preventDefault();
      this.closeButton.focus();
      return;
    }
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

  private readonly onTabKeyDown = (event: KeyboardEvent): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const { views } = this.xray.renderer;
    const index = views.indexOf(this.xray.view);
    let view: DebugView;
    switch (event.key) {
      case "ArrowLeft": view = views[(index + views.length - 1) % views.length]; break;
      case "ArrowRight": view = views[(index + 1) % views.length]; break;
      case "Home": view = views[0]; break;
      case "End": view = views[views.length - 1]; break;
      default: return;
    }
    event.preventDefault();
    this.choose(() => this.xray.selectView(view));
    this.viewButtons.get(view)?.focus();
  };

  private focusCanvas(): void { this.screen.canvas.focus({ preventScroll: true }); }

  private refreshOptions(): void {
    this.bounce.setAttribute("aria-pressed", String(this.xray.bounce));
    this.amortize.setAttribute("aria-pressed", String(this.xray.amortize));
    this.stress.setAttribute("aria-pressed", String(this.xray.stressEnabled));
    this.stressTimes.textContent = `RC ${timeText(this.xray.rcBefore)} → ${timeText(this.xray.rcAfter)} мс`;
  }

  private updateView(): void {
    const { view, layer, cascadeIndex, renderer } = this.xray;
    const lastCascade = renderer.cascadeLevels.length - 1;
    for (const [name, option] of this.viewButtons) {
      const selected = name === view;
      option.setAttribute("aria-selected", String(selected));
      option.tabIndex = selected ? 0 : -1;
      if (selected) this.viewPanel.setAttribute("aria-labelledby", option.id);
    }
    this.viewPanel.tabIndex = view === "distance" || view === "normals" ? 0 : -1;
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
      this.reportField.focus();
      this.reportField.select();
      this.copyStatus.textContent = "Строка выделена. Скопируйте её через Ctrl+C или ⌘C.";
    }
  }
}
