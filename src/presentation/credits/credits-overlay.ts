import type { CreditsPhase, CreditsProgress } from "@app/game/credits-progress";
import "./credits.css";

const FOCUS_OPTIONS = { preventScroll: true };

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
  heading(parent, title);
  const list = document.createElement("ul");
  for (const entry of entries) {
    const row = document.createElement("li");
    row.append(creditLink(entry));
    list.append(row);
  }
  parent.append(list);
}

function button(text: string, action: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = text;
  element.addEventListener("click", action);
  return element;
}

export class CreditsOverlay {
  private readonly roll = document.createElement("section");
  private readonly viewport = document.createElement("div");
  private readonly thanks = document.createElement("section");
  private readonly skip: HTMLButtonElement;
  private readonly restart: HTMLButtonElement;
  private readonly reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  private phase: CreditsPhase = "waiting";

  constructor(
    stage: HTMLElement, content: CreditsContent, skip: () => void, restart: () => void,
    openXRay: () => void, openConsole: () => void,
  ) {
    this.skip = button("Пропустить", skip);
    this.restart = button("Начать сначала", restart);
    this.roll.className = "credits-panel credits-scroll";
    this.roll.setAttribute("aria-label", "Титры");
    this.roll.hidden = true;
    this.viewport.className = "credits-viewport";
    const text = document.createElement("div");
    text.className = "credits-text";
    const title = document.createElement("h2");
    title.textContent = content.title;
    text.append(title);
    paragraph(text, content.description);
    heading(text, "Автор");
    paragraph(text, content.author);
    paragraph(text, content.development);
    paragraph(text, content.tools);
    heading(text, "Музыка");
    paragraph(text, content.music);
    links(text, "Radiance Cascades", content.technique);
    links(text, "Сторонние компоненты", content.components);
    if (content.testers.length > 0) {
      heading(text, "Спасибо тестерам");
      paragraph(text, content.testers.join(", "));
    }
    if (content.sourceUrl) text.append(creditLink({ label: "Исходники", url: content.sourceUrl }));
    this.viewport.append(text);
    this.roll.append(this.skip, this.viewport);

    this.thanks.className = "credits-panel credits-thanks";
    this.thanks.hidden = true;
    this.thanks.setAttribute("aria-labelledby", "credits-thanks-title");
    const thanksTitle = document.createElement("h2");
    thanksTitle.id = "credits-thanks-title";
    thanksTitle.textContent = "Спасибо за игру";
    this.thanks.append(thanksTitle, this.restart,
      button("Открыть Рентген (F1)", openXRay), button("Python-консоль", openConsole));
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

  update(progress?: CreditsProgress, focus = true): void {
    const phase = progress?.phase ?? "waiting";
    if (phase !== this.phase) {
      this.phase = phase;
      this.roll.hidden = phase !== "rolling";
      this.thanks.hidden = phase !== "thanks";
      if (phase === "rolling") this.viewport.scrollTop = 0;
      if (focus) this.focus();
    }
    if (progress && phase === "rolling" && !this.reduceMotion.matches
        && !this.viewport.contains(document.activeElement)) {
      this.viewport.scrollTop = (this.viewport.scrollHeight - this.viewport.clientHeight)
        * progress.elapsed / progress.duration;
    }
  }
}
