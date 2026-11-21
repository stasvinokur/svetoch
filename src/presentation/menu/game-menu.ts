import type { PlayableZone } from "@app/game/zone-navigation";
import type { DemoScreen } from "../demo-screen";
import "./menu.css";

function button(text: string, action: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = text;
  element.addEventListener("click", action);
  return element;
}

function group(title: string): HTMLFieldSetElement {
  const fieldset = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = title;
  fieldset.append(legend);
  return fieldset;
}

export class GameMenu {
  readonly settings = group("Качество");
  readonly mute = document.createElement("input");
  readonly volume = document.createElement("input");
  private readonly root = document.createElement("section");
  private readonly resume: HTMLButtonElement;
  private readonly toggle: HTMLButtonElement;

  constructor(
    screen: DemoScreen, openOrClose: () => void, restart: () => void,
    chooseZone: (zone: PlayableZone) => void,
  ) {
    this.root.id = "game-menu";
    this.root.className = "game-menu";
    this.root.hidden = true;
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-labelledby", "game-menu-heading");
    const card = document.createElement("div");
    card.className = "game-menu-card";
    const heading = document.createElement("h2");
    heading.id = "game-menu-heading";
    heading.textContent = "Меню";
    this.resume = button("Продолжить", openOrClose);
    this.resume.className = "menu-resume";
    const actions = document.createElement("div");
    actions.className = "game-menu-actions";
    actions.append(this.resume, button("Заново", restart));

    const zones = group("Выбор зоны");
    zones.append(button("I. Пещера", () => chooseZone("zone1")),
      button("II. Кристальный грот", () => chooseZone("zone2")));
    for (const title of ["III. Лавовая кузня", "IV. Рассвет"]) {
      const unavailable = document.createElement("button");
      unavailable.type = "button";
      unavailable.disabled = true;
      unavailable.textContent = `${title} · скоро`;
      zones.append(unavailable);
    }

    const sound = group("Громкость");
    this.volume.type = "range";
    this.volume.min = "0";
    this.volume.max = "100";
    this.volume.value = "100";
    this.volume.setAttribute("aria-label", "Громкость");
    this.mute.type = "checkbox";
    const muteLabel = document.createElement("label");
    muteLabel.append(this.mute, "Выключить звук (M)");
    sound.append(this.volume, muteLabel);

    if (document.fullscreenEnabled && screen.main.requestFullscreen) {
      const fullscreen = button("Во весь экран", () => {
        const request = document.fullscreenElement === screen.main ? document.exitFullscreen()
          : screen.main.requestFullscreen();
        void request.catch(() => { fullscreen.disabled = !document.fullscreenEnabled; });
      });
      document.addEventListener("fullscreenchange", () => {
        fullscreen.textContent = document.fullscreenElement === screen.main
          ? "Выйти из полноэкранного режима" : "Во весь экран";
      });
      actions.append(fullscreen);
    }
    this.toggle = button("Esc меню", openOrClose);
    this.toggle.setAttribute("aria-controls", this.root.id);
    this.toggle.setAttribute("aria-expanded", "false");
    const options = document.createElement("div");
    options.className = "game-menu-options";
    options.append(zones, this.settings, sound);
    card.append(heading, actions, options);
    this.root.append(card);
    screen.stage.append(this.root);
  }

  get isOpen(): boolean { return !this.root.hidden; }

  mountToggle(parent: HTMLElement): void { parent.append(this.toggle); }

  show(open: boolean): void {
    this.root.hidden = !open;
    this.toggle.setAttribute("aria-expanded", String(open));
    if (open) this.resume.focus({ preventScroll: true });
  }
}
