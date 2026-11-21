import { nextPlayableZone, PLAYABLE_ZONES, ZONE_TITLES, type PlayableZone } from "@app/game/zone-navigation";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import { formatPerformance } from "./performance-label";
import { formatRunTime, ROUTE_DISPLAY } from "./route-display";
import "./hud.css";

export const FIRE_COLOR_NAMES = ["Оранжевый", "Циан", "Красный", "Фиолетовый"] as const;

export function setHudShortcut(button: HTMLButtonElement, key: string, label: string, accent = ""): void {
  button.classList.add("hud-shortcut", "sv-glass");
  if (accent) button.classList.add(`hud-shortcut--${accent}`);
  const keycap = document.createElement("kbd");
  keycap.className = accent ? `sv-key sv-key--${accent}` : "sv-key";
  keycap.textContent = key;
  const name = document.createElement("span");
  name.textContent = label;
  button.replaceChildren(keycap, " ", name);
}

export class ZoneHud {
  readonly panel = document.createElement("nav");
  private readonly root = document.createElement("div");
  private readonly roman = document.createElement("span");
  private readonly name = document.createElement("h2");
  private readonly goal = document.createElement("span");
  private readonly route = document.createElement("span");
  private readonly segments: HTMLSpanElement[] = [];
  private readonly stats = document.createElement("span");
  private readonly buttons: HTMLButtonElement[] = [];
  private readonly color = document.createElement("span");
  private readonly sound = document.createElement("button");
  private readonly finish = document.createElement("section");
  private readonly duration = document.createElement("p");
  private readonly next = document.createElement("button");
  private previousColor = -1;
  private muted: boolean | undefined;
  private nextZone: PlayableZone | undefined;
  private lastStatsUpdate = -Infinity;
  private lastPreset: LightingPreset | undefined;
  private lastFormat: string | null = null;
  private lastFps: number | null = null;

  constructor(stage: HTMLElement, goNext: (id: PlayableZone) => void, chooseColor: (index: number) => void,
              toggleSound: (event: MouseEvent) => void) {
    this.root.className = "zone-overlay";
    this.panel.className = "zone-hud";
    this.panel.setAttribute("aria-label", "Управление игрой");

    const zone = document.createElement("section");
    zone.className = "hud-zone sv-glass";
    zone.setAttribute("aria-labelledby", "hud-zone-name");
    this.roman.className = "hud-zone-roman";
    this.roman.setAttribute("aria-hidden", "true");
    this.name.id = "hud-zone-name";
    this.goal.className = "hud-zone-goal";
    this.route.className = "hud-route";
    this.route.setAttribute("role", "img");
    for (const id of PLAYABLE_ZONES) {
      const segment = document.createElement("span");
      segment.dataset.zone = id;
      this.segments.push(segment);
      this.route.append(segment);
    }
    const zoneText = document.createElement("div");
    zoneText.append(this.name, this.route);
    zone.append(this.roman, zoneText, this.goal);

    this.stats.className = "hud-performance render-stats sv-glass";
    const dock = document.createElement("div");
    dock.className = "hud-dock sv-glass";
    dock.setAttribute("role", "group");
    dock.setAttribute("aria-label", "Цвет огня");
    this.color.className = "zone-color sv-visually-hidden";
    this.color.setAttribute("aria-live", "polite");
    for (const [index, name] of FIRE_COLOR_NAMES.entries()) {
      const button = document.createElement("button");
      const number = document.createElement("span");
      number.textContent = String(index + 1);
      button.type = "button";
      button.className = "fire-swatch";
      button.dataset.color = String(index);
      button.setAttribute("aria-label", `${name}, клавиша ${index + 1}`);
      button.setAttribute("aria-pressed", "false");
      button.append(number);
      button.addEventListener("click", () => chooseColor(index));
      this.buttons.push(button);
      dock.append(button);
    }

    this.sound.type = "button";
    this.sound.className = "hud-sound sv-glass";
    this.sound.setAttribute("aria-label", "Выключить звук (M)");
    this.sound.innerHTML = `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 9h4l5-4v14l-5-4H4z"/><path class="hud-sound-waves" d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>
      <path class="hud-sound-cross" d="m16 10 5 5m0-5-5 5"/></svg>`;
    this.sound.addEventListener("click", toggleSound);

    this.finish.className = "zone-finish sv-glass";
    this.finish.hidden = true;
    this.finish.setAttribute("aria-live", "polite");
    const heading = document.createElement("h2");
    heading.textContent = "Зона пройдена";
    this.next.type = "button";
    this.next.className = "sv-button sv-button--primary";
    this.next.addEventListener("click", () => { if (this.nextZone) goNext(this.nextZone); });
    this.finish.append(heading, this.duration, this.next);
    this.root.append(zone, this.stats, dock, this.color, this.panel, this.sound, this.finish);
    stage.append(this.root);
    this.setColor(0);
    this.setMuted(false);
  }

  setBlocked(blocked: boolean): void {
    this.root.inert = blocked;
  }

  setZone(id: PlayableZone, completed: ReadonlySet<PlayableZone>): void {
    const data = ROUTE_DISPLAY[id];
    this.roman.textContent = data.roman;
    this.name.textContent = data.name;
    this.goal.textContent = data.goal;
    this.route.setAttribute("aria-label",
      `Зона ${PLAYABLE_ZONES.indexOf(id) + 1} из ${PLAYABLE_ZONES.length}, пройдено ${completed.size}`);
    for (let i = 0; i < PLAYABLE_ZONES.length; i++) {
      const zone = PLAYABLE_ZONES[i];
      this.segments[i].dataset.state = zone === id ? "current" : completed.has(zone) ? "done" : "";
    }
    this.nextZone = nextPlayableZone(id);
    this.next.hidden = this.nextZone === undefined;
    this.next.textContent = this.nextZone ? `Дальше → ${ZONE_TITLES[this.nextZone]}` : "";
  }

  setPerformance(now: number, preset: LightingPreset, format: string | null, fps: number | null): void {
    if (now - this.lastStatsUpdate < 250) return;
    if (preset === this.lastPreset && format === this.lastFormat && fps === this.lastFps) return;
    this.lastStatsUpdate = now;
    this.lastPreset = preset;
    this.lastFormat = format;
    this.lastFps = fps;
    this.stats.textContent = formatPerformance(preset, format, fps);
  }

  setColor(color: number): void {
    if (color === this.previousColor) return;
    this.buttons[this.previousColor]?.setAttribute("aria-pressed", "false");
    this.previousColor = color;
    this.buttons[color].setAttribute("aria-pressed", "true");
    this.color.textContent = FIRE_COLOR_NAMES[color];
  }

  setMuted(muted: boolean): void {
    if (muted === this.muted) return;
    this.muted = muted;
    this.sound.setAttribute("aria-pressed", String(muted));
    this.sound.title = muted ? "Включить звук (M)" : "Выключить звук (M)";
  }

  setFinished(finished: boolean, seconds: number): void {
    if (finished === !this.finish.hidden) return;
    if (finished) this.duration.textContent = `Время прохождения — ${formatRunTime(seconds)}`;
    this.finish.hidden = !finished;
  }
}
