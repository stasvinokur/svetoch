import { LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { DemoScreen } from "./demo-screen";

const MATERIAL_LABELS = ["Камень", "Мох", "Кристалл", "Светящийся камень"];
const COLORS = ["Оранжевый", "Циан", "Красный", "Фиолетовый"];

export class SandboxHud {
  readonly preset = document.createElement("select");
  readonly format = document.createElement("select");
  readonly material = document.createElement("select");
  private readonly stats = document.createElement("span");
  private readonly color = document.createElement("span");
  private readonly bounce = document.createElement("span");
  private readonly benchmark = document.createElement("p");
  private frames = 0;
  private previousTick = 0;

  constructor(screen: DemoScreen, preset: LightingPreset, forceByte: boolean) {
    const panel = document.createElement("div");
    panel.className = "sandbox-panel";
    for (const key of Object.keys(LIGHTING_PRESETS)) {
      this.preset.add(new Option(key[0].toUpperCase() + key.slice(1), key));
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
    panel.append(this.label("Пресет", this.preset), this.label("Формат", this.format),
                 this.label("Кисть", this.material), this.color, this.bounce, this.stats);
    screen.controls.before(panel);
    screen.controls.textContent = "WASD / стрелки / СКМ — камера · ЛКМ — рисовать · ПКМ / Shift+ЛКМ — стереть · "
      + "1–4 — цвет · L / Alt+ЛКМ — поставить свет · C — убрать источники · B — отскок";
    this.benchmark.className = "bench-result";
    this.benchmark.hidden = true;
    screen.main.append(this.benchmark);
  }

  readonly countFrame = (): void => { this.frames++; };

  refresh(time: number, format: string | null, color: number, bounce: boolean): void {
    const elapsed = time - this.previousTick;
    const fps = this.previousTick && elapsed > 0 ? Math.round(1000 * this.frames / elapsed) : 0;
    this.previousTick = time;
    this.frames = 0;
    this.stats.textContent = `${format ?? "—"} · ${format ? fps : 0} FPS`;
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
