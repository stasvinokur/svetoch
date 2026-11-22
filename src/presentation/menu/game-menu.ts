import type { QualityStep } from "@app/engine/quality-policy";
import { PLAYABLE_ZONES, ZONE_TITLES, type PlayableZone } from "@app/game/zone-navigation";
import { LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { DemoScreen } from "../demo-screen";
import { PRESET_LABELS } from "../hud/performance-label";
import { formatRunTime, ROUTE_DISPLAY } from "../hud/route-display";
import { setHudShortcut } from "../hud/zone-hud";
import "./menu.css";

export type GameFormat = "auto" | "rgba16f" | "rgba8";
type GamePreset = LightingPreset | "auto";

interface MenuActions {
  readonly toggle: () => void;
  readonly restart: () => void;
  readonly openCredits: (opener: HTMLButtonElement) => void;
  readonly chooseZone: (zone: PlayableZone) => void;
  readonly choosePreset: (preset: GamePreset) => void;
  readonly chooseFormat: (format: GameFormat) => void;
}

function button(label: string, action: () => void, className: string): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.className = className;
  element.addEventListener("click", action);
  return element;
}

function segments<T extends string>(fieldset: HTMLFieldSetElement, name: string,
                                    choices: Record<T, string>, onChange: (value: T) => void): Record<T, HTMLInputElement> {
  const inputs = {} as Record<T, HTMLInputElement>;
  const group = document.createElement("div");
  group.className = `menu-segments menu-segments--${name}`;
  for (const value of Object.keys(choices) as T[]) {
    const input = document.createElement("input");
    input.type = "radio";
    input.name = name;
    input.value = value;
    input.addEventListener("change", () => { if (input.checked) onChange(value); });
    const text = document.createElement("span");
    text.textContent = choices[value];
    const label = document.createElement("label");
    label.append(input, text);
    inputs[value] = input;
    group.append(label);
  }
  fieldset.append(group);
  return inputs;
}

export class GameMenu {
  readonly mute: HTMLInputElement;
  readonly volume: HTMLInputElement;
  private readonly root = document.createElement("section");
  private readonly toggle: HTMLButtonElement;
  private readonly resume: HTMLButtonElement;
  private readonly restart: HTMLButtonElement;
  private readonly heading: HTMLElement;
  private readonly subtitle: HTMLElement;
  private readonly presetSettings: HTMLFieldSetElement;
  private readonly formatNote: HTMLElement;
  private readonly qualityNote: HTMLElement;
  private readonly presets: Record<GamePreset, HTMLInputElement>;
  private readonly formats: Record<GameFormat, HTMLInputElement>;
  private readonly zoneButtons: HTMLButtonElement[] = [];
  private readonly badges: HTMLElement[] = [];

  constructor(screen: DemoScreen, version: string, actions: MenuActions) {
    this.root.id = "game-menu";
    this.root.className = "game-menu";
    this.root.hidden = true;
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-modal", "true");
    this.root.setAttribute("aria-label", "Меню");
    this.root.innerHTML = `
      <div class="game-menu-card sv-glass">
        <div class="game-menu-header">
          <div><h2>Пауза</h2><p class="menu-progress"></p></div>
          <div class="game-menu-actions"></div>
        </div>
        <div class="game-menu-options">
          <section aria-label="Выбор зоны">
            <h3>Зоны</h3>
            <div class="menu-zones"></div>
          </section>
          <section class="menu-settings" aria-label="Настройки">
            <fieldset aria-label="Пресет"><legend>Качество света</legend></fieldset>
            <fieldset><legend>Формат света</legend></fieldset>
            <div class="menu-sound">
              <h3>Звук</h3>
              <label class="menu-mute">
                Музыка и эффекты
                <input type="checkbox" aria-label="Выключить звук (M)">
                <span aria-hidden="true"></span>
              </label>
              <label class="menu-volume">Громкость <input type="range" min="0" max="100" value="100"></label>
            </div>
          </section>
        </div>
        <footer class="game-menu-footer">
          <span><kbd class="sv-key">Esc</kbd> <span class="menu-escape">— продолжить</span></span>
          <span></span>
        </footer>
      </div>`;
    this.root.querySelector(".game-menu-footer > span:last-child")!.textContent = version;
    this.heading = this.root.querySelector("h2")!;
    this.subtitle = this.root.querySelector(".menu-progress")!;
    this.resume = button("Продолжить", actions.toggle, "sv-button sv-button--primary");
    this.restart = button("Заново", actions.restart, "sv-button sv-button--ghost");
    const credits = button("Титры", () => actions.openCredits(credits), "sv-button sv-button--ghost");
    credits.setAttribute("aria-haspopup", "dialog");
    this.root.querySelector(".game-menu-actions")!.append(credits, this.restart, this.resume);

    const zones = this.root.querySelector(".menu-zones")!;
    for (const id of PLAYABLE_ZONES) {
      const card = button("", () => actions.chooseZone(id), "menu-zone");
      card.dataset.zone = id;
      card.innerHTML = `<span class="menu-zone-thumbnail" aria-hidden="true"></span>
        <span class="menu-zone-heading"><span id="menu-name-${id}"></span><span class="menu-zone-badge" hidden></span></span>
        <span class="menu-zone-detail" id="menu-detail-${id}"></span>`;
      card.querySelector(".menu-zone-heading > span")!.textContent = ZONE_TITLES[id];
      card.querySelector(".menu-zone-detail")!.textContent = ROUTE_DISPLAY[id].detail;
      card.setAttribute("aria-labelledby", `menu-name-${id}`);
      card.setAttribute("aria-describedby", `menu-detail-${id}`);
      this.zoneButtons.push(card);
      this.badges.push(card.querySelector(".menu-zone-badge")!);
      zones.append(card);
    }

    const [presets, formats] = this.root.querySelectorAll("fieldset");
    this.presetSettings = presets;
    this.presets = segments(presets, "preset", { auto: "Авто", ...PRESET_LABELS }, actions.choosePreset);
    this.formats = segments(formats, "format", { auto: "Авто", "rgba16f": "RGBA16F", rgba8: "RGBA8" }, actions.chooseFormat);
    this.qualityNote = document.createElement("p");
    this.qualityNote.className = "menu-setting-note";
    presets.append(this.qualityNote);
    this.formatNote = document.createElement("p");
    this.formatNote.className = "menu-setting-note";
    formats.append(this.formatNote);
    this.mute = this.root.querySelector('input[type="checkbox"]')!;
    this.volume = this.root.querySelector('input[type="range"]')!;

    if (document.fullscreenEnabled && screen.main.requestFullscreen) {
      const fullscreen = button("Во весь экран", () => {
        const request = document.fullscreenElement === screen.main ? document.exitFullscreen()
          : screen.main.requestFullscreen();
        void request.catch(() => { fullscreen.disabled = !document.fullscreenEnabled; });
      }, "sv-button sv-button--ghost menu-fullscreen");
      document.addEventListener("fullscreenchange", () => {
        fullscreen.textContent = document.fullscreenElement === screen.main
          ? "Выйти из полноэкранного режима" : "Во весь экран";
      });
      this.root.querySelector(".menu-sound")!.append(fullscreen);
    }

    this.toggle = button("", actions.toggle, "");
    setHudShortcut(this.toggle, "Esc", "Меню");
    this.toggle.classList.add("hud-shortcut--menu");
    this.toggle.insertAdjacentHTML("beforeend", `<svg class="hud-menu-icon" aria-hidden="true" width="18" height="18"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="M4 7h16M4 12h16M4 17h16"/></svg>`);
    this.toggle.setAttribute("aria-label", "Esc меню");
    this.toggle.setAttribute("aria-controls", this.root.id);
    this.toggle.setAttribute("aria-expanded", "false");
    this.root.addEventListener("keydown", this.trapTab);
    screen.stage.append(this.root);
  }

  get isOpen(): boolean { return !this.root.hidden; }

  mountToggle(parent: HTMLElement): void { parent.append(this.toggle); }

  setCovered(covered: boolean): void { this.root.inert = covered; }

  setQuality(preset: LightingPreset, step: QualityStep, auto: boolean): void {
    this.presets[auto ? "auto" : preset].checked = true;
    this.presetSettings.dataset.step = String(step);
    const scale = step === 3 ? " · ½ DPR" : "";
    const explanation = auto
      ? "Авто подбирает качество под частоту кадров."
      : "Ручной выбор качества.";
    this.qualityNote.textContent = `Сейчас ${PRESET_LABELS[preset]}${scale} · ${LIGHTING_PRESETS[preset].count} каскадов. ${explanation}`;
  }

  setFormat(selection: GameFormat, active: string | null, canUseFloat: boolean): void {
    this.formats[selection].checked = true;
    this.formats["rgba16f"].disabled = !canUseFloat;
    this.formatNote.textContent = canUseFloat ? `Сейчас ${active ?? "—"}` : "RGBA16F недоступен на этом устройстве";
  }

  setRoute(zone: PlayableZone, completed: ReadonlySet<PlayableZone>, seconds: number): void {
    this.subtitle.textContent = `Зона ${ROUTE_DISPLAY[zone].roman} из IV · в пути ${formatRunTime(seconds)}`;
    for (let i = 0; i < PLAYABLE_ZONES.length; i++) {
      const current = PLAYABLE_ZONES[i] === zone;
      const done = completed.has(PLAYABLE_ZONES[i]);
      const badge = this.badges[i];
      if (current) this.zoneButtons[i].setAttribute("aria-current", "true");
      else this.zoneButtons[i].removeAttribute("aria-current");
      this.zoneButtons[i].dataset.completed = String(done);
      badge.hidden = !current && !done;
      badge.textContent = current ? "сейчас" : done ? "пройдена" : "";
      badge.id = `menu-badge-${PLAYABLE_ZONES[i]}`;
      this.zoneButtons[i].setAttribute("aria-describedby",
        `menu-detail-${PLAYABLE_ZONES[i]}${!current && done ? ` ${badge.id}` : ""}`);
    }
  }

  show(open: boolean, fromTitle = false): void {
    const wasOpen = this.isOpen;
    this.root.hidden = !open;
    this.toggle.setAttribute("aria-expanded", String(open));
    if (!open || wasOpen) return;
    this.root.scrollTop = 0;
    this.restart.hidden = fromTitle;
    this.heading.textContent = fromTitle ? "Выбор зоны" : "Пауза";
    this.resume.textContent = fromTitle ? "Назад к титулу" : "Продолжить";
    this.root.querySelector(".menu-escape")!.textContent = fromTitle ? "— назад" : "— продолжить";
    const button = fromTitle ? this.root.querySelector<HTMLButtonElement>(".menu-zone[aria-current]") : this.resume;
    (button ?? this.resume).focus({ preventScroll: true });
  }

  private readonly trapTab = (event: KeyboardEvent): void => {
    if (event.key !== "Tab") return;
    const controls = Array.from(this.root.querySelectorAll<HTMLElement>("button, input"))
      .filter((element) => !element.matches(":disabled, [hidden], input[type=radio]:not(:checked)"));
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };
}
