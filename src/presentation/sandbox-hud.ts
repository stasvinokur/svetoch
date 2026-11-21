import type { PassMetrics } from "@app/dto/pass-metrics";
import type { QualityStep } from "@app/engine/quality-policy";
import type { TimerReliability } from "@app/ports/frame-metrics";
import { LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { DemoScreen } from "./demo-screen";

const MATERIAL_LABELS = ["Камень", "Мох", "Кристалл", "Светящийся камень"];
const COLORS = ["Оранжевый", "Циан", "Красный", "Фиолетовый"];
const TIMER_LABELS: Record<TimerReliability, string> = {
  unavailable: "GPU-таймеры недоступны",
  unverified: "GPU-таймеры ещё не проверены",
  unreliable: "GPU-таймеры ненадёжны по сравнению с sync-замером",
  reliable: "GPU-таймеры проверены sync-замером",
};

function ms(value: number | null): string { return value === null ? "—" : value.toFixed(2); }

export class SandboxHud {
  readonly panel = document.createElement("div");
  readonly preset = document.createElement("select");
  readonly format = document.createElement("select");
  readonly material = document.createElement("select");
  readonly measure = document.createElement("button");
  readonly xray = document.createElement("section");
  private readonly lowOption = new Option("Low", "low");
  private readonly stats = document.createElement("span");
  private readonly color = document.createElement("span");
  private readonly bounce = document.createElement("span");
  private readonly benchmark = document.createElement("section");
  private readonly timing = document.createElement("pre");
  private readonly syncStatus = document.createElement("span");
  private frames = 0;
  private previousTick = 0;

  constructor(screen: DemoScreen, preset: LightingPreset, forceByte: boolean, software: boolean, benchmark: boolean, sandbox: boolean) {
    const panel = this.panel;
    panel.className = "sandbox-panel";
    for (const key of Object.keys(LIGHTING_PRESETS)) {
      this.preset.add(key === "low" ? this.lowOption : new Option(key[0].toUpperCase() + key.slice(1), key));
    }
    this.preset.value = preset;
    this.format.add(new Option("Авто", "auto"));
    this.format.add(new Option("RGBA8", "8"));
    this.format.value = forceByte ? "8" : "auto";
    for (let i = 0; i < MATERIAL_LABELS.length; i++) {
      this.material.add(new Option(MATERIAL_LABELS[i], String(i + 1)));
    }
    this.color.className = "light-color";
    this.stats.className = "render-stats";
    const xrayButton = document.createElement("button");
    xrayButton.textContent = "F1 Рентген";
    xrayButton.setAttribute("aria-controls", "xray-timing");
    xrayButton.setAttribute("aria-expanded", "false");
    const toggle = () => {
      this.xray.hidden = !this.xray.hidden;
      xrayButton.setAttribute("aria-expanded", String(!this.xray.hidden));
    };
    xrayButton.addEventListener("click", toggle);
    window.addEventListener("keydown", (event) => {
      if (event.code !== "F1" && (event.code !== "KeyX" || document.activeElement !== screen.canvas)) return;
      event.preventDefault();
      if (!event.repeat) toggle();
    });
    panel.append(this.label("Пресет", this.preset), this.label("Формат", this.format));
    if (sandbox && !benchmark) panel.append(this.label("Кисть", this.material), this.color, this.bounce);
    panel.append(xrayButton);
    if (sandbox || benchmark) panel.append(this.stats);
    screen.controls.before(panel);
    screen.controls.textContent = "WASD / стрелки / СКМ — камера · ЛКМ — рисовать · ПКМ / Shift+ЛКМ — стереть · "
      + "1–4 — цвет · L / Alt+ЛКМ — поставить свет · C — убрать источники · B — отскок";
    if (!sandbox) screen.controls.textContent = "A / D — ходьба · Пробел — прыжок · ЛКМ / F — бросок · 1–4 / колесо — цвет";
    if (benchmark) {
      this.preset.disabled = this.format.disabled = true;
      screen.controls.textContent = "Бенчмарк · автоматическая прокрутка камеры";
    }
    if (software) {
      const warning = document.createElement("p");
      warning.textContent = "Обнаружен программный рендеринг. Проверьте аппаратное ускорение в настройках браузера.";
      screen.controls.after(warning);
    }
    this.xray.id = "xray-timing";
    this.xray.hidden = true;
    this.measure.textContent = "Замерить проходы (с синхронизацией)";
    if (!sandbox && !benchmark) this.xray.append(this.stats);
    this.xray.append(this.timing, this.measure, this.syncStatus);
    screen.main.append(this.xray);
    this.benchmark.className = "bench-result";
    this.benchmark.hidden = true;
    screen.main.append(this.benchmark);
  }

  showTimings(
    reliability: TimerReliability, timing: PassMetrics, cpu: number | null,
    p50: number | null, p95: number | null, p99: number | null,
  ): void {
    const lines = [
      TIMER_LABELS[reliability],
      `CPU p95 ${ms(cpu)} мс · приблизительно (CPU/интервал)`,
      `Интервал кадров p50 / p95 / p99 ${ms(p50)} / ${ms(p95)} / ${ms(p99)} мс · приблизительно (CPU/интервал)`,
    ];
    for (const [pass, value] of Object.entries(timing.passesMs)) {
      lines.push(value === null ? `${pass} · —` : `${pass} · ${ms(value)} мс · ${timing.source}`);
    }
    this.timing.textContent = lines.join("\n");
  }

  showSyncStatus(message: string): void { this.syncStatus.textContent = message; }

  setQuality(preset: LightingPreset, step: QualityStep): void {
    this.preset.value = preset;
    this.preset.dataset.step = String(step);
    this.lowOption.text = step === 3 ? "Low · ½ DPR" : "Low";
  }

  showReport(report: object): string {
    const copy = JSON.stringify(report);
    const label = document.createElement("label");
    label.textContent = "JSON в одну строку";
    const line = document.createElement("input");
    line.value = copy;
    line.readOnly = true;
    label.append(line);
    const button = document.createElement("button");
    button.textContent = "Скопировать JSON";
    button.addEventListener("click", async () => {
      line.select();
      try { await navigator.clipboard.writeText(copy); } catch { /* The selected line can be copied manually. */ }
    });
    const details = document.createElement("pre");
    details.textContent = JSON.stringify(report, null, 2);
    this.benchmark.replaceChildren(label, button, details);
    this.benchmark.hidden = false;
    return copy;
  }

  readonly countFrame = (): void => { this.frames++; };

  refresh(time: number, format: string | null, color: number, bounce: boolean): void {
    const elapsed = time - this.previousTick;
    const fps = this.previousTick && elapsed > 0 ? Math.round(1000 * this.frames / elapsed) : 0;
    this.previousTick = time;
    this.frames = 0;
    this.stats.textContent = `${format ?? "—"} · ${format ? fps : 0} FPS (приблизительно)`;
    this.color.dataset.color = String(color);
    this.color.textContent = COLORS[color];
    this.bounce.textContent = bounce ? "Отскок вкл" : "Отскок выкл";
  }

  readonly showBenchmark = (text: string): void => {
    this.benchmark.textContent = text;
    this.benchmark.hidden = false;
  };

  private label(text: string, input: HTMLSelectElement): HTMLLabelElement {
    const label = document.createElement("label");
    label.append(text, input);
    return label;
  }
}
