import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { DemoScreen } from "../demo-screen";
import { PRESET_LABELS } from "../hud/performance-label";
import "./title.css";

const CONTROLS = [
  ["Ходьба", "A", "D", "← →"],
  ["Прыжок", "Пробел"],
  ["Бросок огня", "ЛКМ", "F"],
  ["Цвет огня", "1–4", "Колесо"],
  ["Действие", "E"],
  ["Рентген", "F1"],
  ["Python", "Ё"],
  ["Меню", "Esc"],
] as const;

const CONTROL_ACCENTS: Record<string, string> = { "ЛКМ": "amber", F: "amber", F1: "cyan", "Ё": "violet" };

export class TitleScreen {
  private readonly root = document.createElement("section");
  private readonly button: HTMLButtonElement;
  private readonly picker: HTMLButtonElement;
  private readonly credits: HTMLButtonElement;
  private readonly qualityLabel: HTMLElement;
  private readonly quality: HTMLElement;
  private openPicker?: () => void;
  private openCredits?: (opener: HTMLButtonElement) => void;
  private pickerRequested = false;
  private pickerOpen = false;
  private covered = false;
  private preset: LightingPreset | undefined;
  private hasFps = false;
  requested = false;

  constructor(private readonly screen: DemoScreen, version: string, private readonly startAudio: () => void) {
    this.root.className = "intro-overlay";
    this.root.setAttribute("aria-labelledby", "intro-title");
    this.root.innerHTML = `
      <div class="intro-card">
        <div class="intro-welcome">
          <p class="intro-eyebrow">Собственный движок · Radiance Cascades · WebGL2</p>
          <h1 id="intro-title">Светоч</h1>
          <p class="intro-description">Брось огонь — и пещера окрасится отражённым светом. Каждый пиксель светит и отбрасывает тень.</p>
          <div class="intro-actions">
            <button type="button" class="sv-button sv-button--primary intro-start" aria-label="Начать"
              aria-keyshortcuts="Enter"><span>Начать</span><kbd aria-hidden="true" class="sv-key">Enter</kbd></button>
            <button type="button" class="sv-button sv-button--ghost intro-picker" aria-controls="game-menu"
              aria-expanded="false">Выбрать зону</button>
            <button type="button" class="sv-button sv-button--ghost intro-credits" aria-haspopup="dialog"
              disabled>Титры</button>
          </div>
          <ul class="intro-features">
            <li class="sv-glass">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3c2 3 5 5 5 9a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3 0-5 1-8z"/></svg>
              <strong>Свет из всего</strong><span>Сто огней стоят как один</span>
            </li>
            <li class="sv-glass">
              <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 3v18"/></svg>
              <strong>F1 — рентген движка</strong><span>Каждый проход и его цена</span>
            </li>
            <li class="sv-glass">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 7 5 5-5 5m8 0h6"/></svg>
              <strong>Ё — живой Python</strong><span>Меняй мир кодом</span>
            </li>
          </ul>
        </div>
        <section class="intro-controls sv-glass" aria-labelledby="intro-controls-heading">
          <h2 id="intro-controls-heading">Управление</h2>
          <dl></dl>
        </section>
        <footer class="intro-footer">
          <span class="intro-version"></span>
          <div class="intro-quality">
            <span class="intro-quality-label" aria-live="polite">Подбираем качество…</span>
            <span class="intro-quality-bar" aria-hidden="true"></span>
          </div>
          <span>Звук включится после «Начать»</span>
        </footer>
      </div>`;
    this.root.querySelector(".intro-version")!.textContent = version;
    this.quality = this.root.querySelector(".intro-quality")!;
    this.qualityLabel = this.root.querySelector(".intro-quality-label")!;
    this.button = this.root.querySelector(".intro-start")!;
    this.picker = this.root.querySelector(".intro-picker")!;
    this.credits = this.root.querySelector(".intro-credits")!;
    this.button.addEventListener("click", this.requestStart);
    this.picker.addEventListener("click", () => {
      this.pickerRequested = true;
      this.openPicker?.();
    });
    this.credits.addEventListener("click", () => this.openCredits?.(this.credits));

    const controls = this.root.querySelector("dl")!;
    for (const [action, ...bindings] of CONTROLS) {
      const row = document.createElement("div");
      const label = document.createElement("dt");
      label.textContent = action;
      const keys = document.createElement("dd");
      for (const [index, binding] of bindings.entries()) {
        if (action === "Бросок огня" && index === 1 || action === "Ходьба" && index === 2) keys.append("или");
        const key = document.createElement("kbd");
        const accent = CONTROL_ACCENTS[binding];
        key.className = accent ? `sv-key sv-key--${accent}` : "sv-key";
        key.textContent = binding;
        keys.append(key);
      }
      row.append(label, keys);
      controls.append(row);
    }
    screen.stage.append(this.root);
    screen.canvas.inert = true;
    screen.main.classList.add("intro-active");
    window.addEventListener("keydown", this.onKeyDown, true);
  }

  get visible(): boolean { return this.root.isConnected; }

  bindZonePicker(open: () => void): void {
    this.openPicker = open;
    if (this.pickerRequested && !this.requested && this.visible) open();
  }

  bindCredits(open: (opener: HTMLButtonElement) => void): void {
    this.openCredits = open;
    this.credits.disabled = this.requested;
  }

  setCovered(covered: boolean): void {
    this.covered = covered;
    this.root.inert = covered || this.pickerOpen;
  }

  setPickerOpen(open: boolean): void {
    this.pickerOpen = open;
    this.root.inert = open || this.covered;
    this.picker.setAttribute("aria-expanded", String(open));
    if (!open) this.picker.focus({ preventScroll: true });
  }

  setCalibrating(): void {
    if (!this.quality.classList.contains("is-ready")) return;
    this.preset = undefined;
    this.hasFps = false;
    this.quality.classList.remove("is-ready");
    this.qualityLabel.textContent = "Подбираем качество…";
  }

  setQuality(preset: LightingPreset, fps: number | null): void {
    if (this.preset === preset && (this.hasFps || fps === null)) return;
    this.preset = preset;
    this.hasFps = fps !== null;
    this.quality.classList.add("is-ready");
    this.qualityLabel.textContent = fps === null ? PRESET_LABELS[preset] : `${PRESET_LABELS[preset]} · ${fps} FPS`;
  }

  dismiss(): void {
    if (!this.visible) return;
    this.root.remove();
    this.screen.canvas.inert = false;
    this.screen.main.classList.remove("intro-active");
    window.removeEventListener("keydown", this.onKeyDown, true);
  }

  private readonly requestStart = (event: Event): void => {
    if (this.requested || !event.isTrusted) return;
    this.requested = true;
    this.startAudio();
    this.button.disabled = this.picker.disabled = this.credits.disabled = true;
    this.button.setAttribute("aria-label", "Загрузка пещеры…");
    this.button.firstElementChild!.textContent = "Загрузка пещеры…";
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.root.inert || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.code !== "Enter" && event.code !== "Space") return;
    if (event.target instanceof HTMLButtonElement && event.target !== this.button) return;
    event.preventDefault();
    if (!event.repeat) this.requestStart(event);
  };
}
