import type { DemoScreen } from "../demo-screen";
import "./title.css";

const CONTROLS = [
  ["A / D", "← / →", "Ходьба"],
  ["Пробел", "", "Прыжок"],
  ["ЛКМ", "F", "Бросок огня"],
  ["1–4", "Колесо", "Цвет огня"],
  ["E", "", "Действие"],
  ["F1", "", "Рентген"],
  ["Ё (~)", "", "Python"],
  ["Esc", "", "Меню"],
] as const;

export class TitleScreen {
  private readonly root = document.createElement("section");
  private readonly button = document.createElement("button");
  requested = false;

  constructor(private readonly screen: DemoScreen, version: string, private readonly startAudio: () => void) {
    this.root.className = "intro-overlay";
    this.root.setAttribute("aria-labelledby", "intro-title");
    const card = document.createElement("div");
    card.className = "intro-card";
    const heading = document.createElement("h2");
    heading.id = "intro-title";
    heading.textContent = "Светоч";
    const description = document.createElement("p");
    description.textContent = "Бросай огни — и пещера окрасится светом";
    const build = document.createElement("small");
    build.textContent = version;
    this.button.type = "button";
    this.button.textContent = "Начать";
    this.button.addEventListener("click", this.requestStart);
    const welcome = document.createElement("div");
    welcome.className = "intro-welcome";
    welcome.append(heading, description, this.button, build);

    const controls = document.createElement("dl");
    controls.className = "intro-controls";
    controls.setAttribute("aria-label", "Управление");
    for (const [key, alternative, action] of CONTROLS) {
      const keys = document.createElement("dd");
      const primary = document.createElement("kbd");
      primary.textContent = key;
      keys.append(primary);
      if (alternative) {
        const secondary = document.createElement("kbd");
        secondary.textContent = alternative;
        keys.append(" или ", secondary);
      }
      const label = document.createElement("dt");
      label.textContent = action;
      controls.append(label, keys);
    }
    card.append(welcome, controls);
    this.root.append(card);
    screen.stage.append(this.root);
    screen.canvas.tabIndex = -1;
    screen.main.classList.add("intro-active");
    window.addEventListener("keydown", this.onKeyDown, true);
  }

  get visible(): boolean { return this.root.isConnected; }

  dismiss(): void {
    this.root.remove();
    this.screen.canvas.tabIndex = 0;
    this.screen.main.classList.remove("intro-active");
    window.removeEventListener("keydown", this.onKeyDown, true);
  }

  private readonly requestStart = (event: Event): void => {
    if (this.requested || !event.isTrusted) return;
    this.requested = true;
    this.startAudio();
    this.button.disabled = true;
    this.button.textContent = "Загрузка пещеры…";
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.code !== "Enter" && event.code !== "Space") return;
    event.preventDefault();
    if (!event.repeat) this.requestStart(event);
  };
}
