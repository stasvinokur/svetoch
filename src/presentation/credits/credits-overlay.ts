import type { CreditsPhase, CreditsProgress } from "@app/game/credits-progress";
import "./credits.css";

const FOCUS_OPTIONS = { preventScroll: true };
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", "Space"]);

interface CreditLink {
  readonly label: string;
  readonly url: string;
}

export interface CreditsContent {
  readonly title: string;
  readonly description: string;
  readonly author: string;
  readonly development: string;
  readonly tools: string;
  readonly music: string;
  readonly technique: readonly CreditLink[];
  readonly components: readonly CreditLink[];
  readonly testers: readonly string[];
  readonly sourceUrl: string;
}

function paragraph(parent: HTMLElement, text: string): void {
  const p = document.createElement("p");
  p.textContent = text;
  parent.append(p);
}

function heading(parent: HTMLElement, text: string): void {
  const h = document.createElement("h3");
  h.textContent = text;
  parent.append(h);
}

function section(parent: HTMLElement, label: string, text: string, className = ""): void {
  const group = document.createElement("div");
  group.className = className;
  heading(group, label);
  paragraph(group, text);
  parent.append(group);
}

function parseUrl(url: string): URL | null {
  try { return new URL(url); }
  catch { return null; }
}

export function creditLink({ label, url }: CreditLink): HTMLAnchorElement | Text {
  const target = parseUrl(url);
  if (target?.protocol !== "https:" && target?.protocol !== "http:") return document.createTextNode(label);
  const a = document.createElement("a");
  a.textContent = label;
  a.href = target.href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function links(parent: HTMLElement, title: string, entries: readonly CreditLink[]): void {
  const group = document.createElement("div");
  heading(group, title);
  const list = document.createElement("ul");
  for (const entry of entries) {
    const row = document.createElement("li");
    row.append(creditLink(entry));
    list.append(row);
  }
  group.append(list);
  parent.append(group);
}

function button(text: string, action: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = text;
  element.className = "sv-button sv-button--ghost";
  element.addEventListener("click", action);
  return element;
}

function keycap(element: HTMLButtonElement, key: string, shortcut: string): void {
  const kbd = document.createElement("kbd");
  kbd.className = "sv-key";
  kbd.textContent = key;
  kbd.setAttribute("aria-hidden", "true");
  element.setAttribute("aria-keyshortcuts", shortcut);
  element.append(kbd);
}

export class CreditsOverlay {
  private readonly roll = document.createElement("section");
  private readonly viewport = document.createElement("section");
  private readonly thanks = document.createElement("section");
  private readonly skip: HTMLButtonElement;
  private readonly restart: HTMLButtonElement;
  private readonly reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  private phase: CreditsPhase = "waiting";
  private manualScroll = false;

  constructor(
    stage: HTMLElement, content: CreditsContent, skip: () => void, restart: () => void,
    openXRay: () => void, openConsole: () => void,
  ) {
    this.skip = button("Пропустить", skip);
    this.skip.className = "sv-button sv-button--primary credits-primary";
    keycap(this.skip, "Esc", "Escape");
    this.restart = button("Начать сначала", restart);
    this.restart.className = "sv-button sv-button--primary credits-primary";
    const restartRoll = button("Сначала", restart);
    restartRoll.setAttribute("aria-label", "Начать сначала");
    keycap(restartRoll, "R", "R");
    const actions = document.createElement("div");
    actions.className = "credits-actions";
    actions.append(restartRoll, this.skip);
    this.roll.className = "credits-panel credits-scroll";
    this.roll.setAttribute("aria-label", "Титры");
    this.roll.hidden = true;
    this.viewport.className = "credits-viewport";
    this.viewport.tabIndex = 0;
    this.viewport.setAttribute("aria-label", "Текст титров");
    this.viewport.addEventListener("focusin", this.useManualScroll);
    this.viewport.addEventListener("wheel", this.useManualScroll, { passive: true });
    this.viewport.addEventListener("pointerdown", this.useManualScroll);
    this.viewport.addEventListener("keydown", (event) => {
      if (SCROLL_KEYS.has(event.code)) event.stopPropagation();
    });
    const text = document.createElement("div");
    text.className = "credits-text";
    const intro = document.createElement("div");
    intro.className = "credits-intro";
    const title = document.createElement("h2");
    title.textContent = content.title;
    intro.append(title);
    paragraph(intro, content.description);
    text.append(intro);
    section(text, "Автор", content.author, "credits-author");
    section(text, "Как сделано", content.development);
    section(text, "Музыка", content.music);
    section(text, "Инструменты", content.tools.replace(/^Инструменты:\s*/, ""), "credits-tools");
    links(text, "Техника", content.technique);
    links(text, "Сторонние компоненты", content.components);
    if (content.testers.length > 0) section(text, "Спасибо тестерам", content.testers.join(", "));
    if (content.sourceUrl) text.append(creditLink({ label: "Исходники", url: content.sourceUrl }));
    this.viewport.append(text);
    this.roll.append(actions, this.viewport);

    this.thanks.className = "credits-panel credits-thanks sv-glass";
    this.thanks.hidden = true;
    this.thanks.setAttribute("aria-labelledby", "credits-thanks-title");
    const thanksTitle = document.createElement("h2");
    thanksTitle.id = "credits-thanks-title";
    thanksTitle.textContent = "Спасибо за игру";
    const thanksActions = document.createElement("div");
    thanksActions.className = "credits-thanks-actions";
    thanksActions.append(this.restart,
      button("Открыть Рентген (F1)", openXRay), button("Python-консоль", openConsole));
    this.thanks.append(thanksTitle, thanksActions);
    stage.append(this.roll, this.thanks);
  }

  contains(element: Element | null): boolean {
    return (this.phase === "rolling" && this.roll.contains(element))
      || (this.phase === "thanks" && this.thanks.contains(element));
  }

  focus(): void {
    if (this.phase === "rolling") this.skip.focus(FOCUS_OPTIONS);
    if (this.phase === "thanks") this.restart.focus(FOCUS_OPTIONS);
  }

  private readonly useManualScroll = (): void => { this.manualScroll = true; };

  update(progress?: CreditsProgress, focus = true): void {
    const phase = progress?.phase ?? "waiting";
    if (phase !== this.phase) {
      this.phase = phase;
      this.roll.hidden = phase !== "rolling";
      this.thanks.hidden = phase !== "thanks";
      if (phase === "rolling") {
        this.manualScroll = false;
        this.viewport.scrollTop = 0;
      }
      if (focus) this.focus();
    }
    if (progress && phase === "rolling" && !this.reduceMotion.matches && !this.manualScroll) {
      this.viewport.scrollTop = (this.viewport.scrollHeight - this.viewport.clientHeight)
        * progress.elapsed / progress.duration;
    }
  }
}
