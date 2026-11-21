import "./hud.css";

const COLOR_NAMES = ["Оранжевый", "Циан", "Красный", "Фиолетовый"];

export class ZoneHud {
  readonly panel = document.createElement("nav");
  private readonly color = document.createElement("span");
  private readonly finish = document.createElement("section");
  private readonly duration = document.createElement("p");
  private previousColor = -1;

  constructor(stage: HTMLElement, parent: HTMLElement) {
    this.panel.className = "zone-hud";
    this.panel.setAttribute("aria-label", "Управление игрой");
    this.color.className = "zone-color light-color";
    this.finish.className = "zone-finish";
    this.finish.hidden = true;
    this.finish.setAttribute("aria-live", "polite");
    const heading = document.createElement("h2");
    heading.textContent = "Зона пройдена";
    this.finish.append(heading, this.duration);
    stage.append(this.finish);
    parent.prepend(this.color, this.panel);
    this.update(0, false, 0);
  }

  addSeparators(): void {
    for (const button of this.panel.querySelectorAll("button + button")) {
      const separator = document.createElement("span");
      separator.className = "zone-hud-separator";
      separator.setAttribute("aria-hidden", "true");
      separator.textContent = "·";
      button.before(separator);
    }
  }

  update(color: number, finished: boolean, seconds: number): void {
    if (color !== this.previousColor) {
      this.previousColor = color;
      this.color.dataset.color = String(color);
      this.color.title = COLOR_NAMES[color];
      this.color.textContent = COLOR_NAMES[color];
    }
    if (!finished) this.finish.hidden = true;
    if (finished && this.finish.hidden) {
      const whole = Math.floor(seconds);
      const time = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
      this.duration.textContent = `Время прохождения — ${time}`;
      this.finish.hidden = false;
    }
  }
}
