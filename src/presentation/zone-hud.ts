import type { HintKind } from "@domain/game/zone";

const COLOR_NAMES = ["Оранжевый", "Циан", "Красный", "Фиолетовый"];
const HINT_TEXT: Record<HintKind, string> = {
  throw: "ЛКМ или F — бросить огонь",
  color: "1–4 или колесо — цвет огня",
  jump: "Пробел — прыжок. Удерживайте для высокого прыжка.",
  action: "E — выйти из пещеры",
};

export class ZoneHud {
  private readonly color = document.createElement("span");
  private readonly hint = document.createElement("p");
  private readonly finish = document.createElement("section");
  private readonly duration = document.createElement("p");
  private previousColor = -1;
  private previousHint: HintKind | null = null;

  constructor(stage: HTMLElement) {
    this.color.className = "zone-color light-color";
    this.hint.className = "zone-hint";
    this.hint.hidden = true;
    this.finish.className = "zone-finish";
    this.finish.hidden = true;
    this.finish.setAttribute("aria-live", "polite");
    const heading = document.createElement("h2");
    heading.textContent = "Зона пройдена";
    this.finish.append(heading, this.duration);
    stage.append(this.color, this.hint, this.finish);
    this.update(0, null, false, 0);
  }

  update(color: number, hint: HintKind | null, finished: boolean, seconds: number): void {
    if (color !== this.previousColor) {
      this.previousColor = color;
      this.color.dataset.color = String(color);
      this.color.title = COLOR_NAMES[color];
      this.color.setAttribute("aria-label", COLOR_NAMES[color]);
    }
    if (hint !== this.previousHint) {
      this.previousHint = hint;
      this.hint.hidden = hint === null;
      this.hint.textContent = hint === null ? "" : HINT_TEXT[hint];
    }
    if (finished && this.finish.hidden) {
      const whole = Math.floor(seconds);
      const time = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
      this.duration.textContent = `Время прохождения — ${time}`;
      this.finish.hidden = false;
    }
  }
}
