import type { CreditsPhase, CreditsProgress } from "@app/game/credits-progress";
import type { Clock } from "@app/ports/clock";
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
  private readonly rollContainer = document.createElement("div");
  private readonly roll = document.createElement("section");
  private readonly viewport = document.createElement("section");
  private readonly thanks = document.createElement("section");
  private readonly skip: HTMLButtonElement;
  private readonly restart: HTMLButtonElement;
  private readonly restartRoll: HTMLButtonElement;
  private readonly close: HTMLButtonElement;
  private readonly lastControl: HTMLElement;
  private readonly reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  private phase: CreditsPhase = "waiting";
  private progress: CreditsProgress | undefined;
  private opener: HTMLButtonElement | undefined;
  private liveScrollTop = 0;
  private appliedScrollTop = 0;
  private previousUpdate: number | undefined;
  private hovering = false;
  private touching = false;

  constructor(
    stage: HTMLElement, content: CreditsContent, private readonly clock: Clock,
    skip: () => void, restart: () => void, openXRay: () => void, openConsole: () => void,
    openView: (opener: HTMLButtonElement) => void, closeView: () => void,
  ) {
    this.skip = button("Пропустить", skip);
    this.skip.className = "sv-button sv-button--primary credits-primary";
    keycap(this.skip, "Esc", "Escape");
    this.restart = button("Начать сначала", restart);
    this.restart.className = "sv-button sv-button--primary credits-primary";
    this.restartRoll = button("Сначала", restart);
    this.restartRoll.setAttribute("aria-label", "Начать сначала");
    keycap(this.restartRoll, "R", "R");
    this.close = button("Закрыть титры", closeView);
    this.close.className = "sv-button sv-button--primary credits-primary";
    keycap(this.close, "Esc", "Escape");
    this.close.hidden = true;
    const actions = document.createElement("div");
    actions.className = "credits-actions";
    actions.append(this.restartRoll, this.skip, this.close);
    this.roll.className = "credits-panel credits-scroll";
    this.roll.setAttribute("aria-label", "Титры");
    this.roll.hidden = true;
    this.viewport.className = "credits-viewport";
    this.viewport.tabIndex = 0;
    this.viewport.setAttribute("aria-label", "Текст титров");
    this.viewport.addEventListener("wheel", this.pauseScroll, { passive: true });
    this.viewport.addEventListener("pointerdown", this.pauseScroll);
    this.viewport.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "touch") this.hovering = true;
    });
    this.viewport.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "touch") this.hovering = false;
    });
    this.viewport.addEventListener("touchstart", this.trackTouch, { passive: true });
    this.viewport.addEventListener("touchend", this.trackTouch);
    this.viewport.addEventListener("touchcancel", this.trackTouch);
    this.viewport.addEventListener("keydown", (event) => {
      if (!SCROLL_KEYS.has(event.code)) return;
      this.pauseScroll();
      event.stopPropagation();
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
    const anchors = text.querySelectorAll("a");
    this.lastControl = anchors[anchors.length - 1] ?? this.viewport;
    this.roll.append(actions, this.viewport);
    this.roll.addEventListener("keydown", this.trapTab);
    this.rollContainer.append(this.roll);

    this.thanks.className = "credits-panel credits-thanks sv-glass";
    this.thanks.hidden = true;
    this.thanks.setAttribute("aria-labelledby", "credits-thanks-title");
    const thanksTitle = document.createElement("h2");
    thanksTitle.id = "credits-thanks-title";
    thanksTitle.textContent = "Спасибо за игру";
    const thanksActions = document.createElement("div");
    thanksActions.className = "credits-thanks-actions";
    const replay = button("Титры", () => openView(replay));
    replay.setAttribute("aria-haspopup", "dialog");
    thanksActions.append(this.restart,
      button("Открыть Рентген (F1)", openXRay), button("Python-консоль", openConsole), replay);
    this.thanks.append(thanksTitle, thanksActions);
    stage.append(this.rollContainer, this.thanks);
  }

  get viewing(): boolean { return this.opener !== undefined; }

  contains(element: Element | null): boolean {
    return (!this.roll.hidden && this.roll.contains(element))
      || (!this.thanks.hidden && this.thanks.contains(element));
  }

  focus(): void {
    if (this.phase === "rolling") this.skip.focus(FOCUS_OPTIONS);
    if (this.phase === "thanks") this.restart.focus(FOCUS_OPTIONS);
  }

  setCovered(covered: boolean): void {
    this.roll.inert = covered && !this.viewing;
    this.thanks.inert = covered;
  }

  openView(opener: HTMLButtonElement): void {
    this.opener = opener;
    this.liveScrollTop = this.viewport.scrollTop;
    this.previousUpdate = undefined;
    this.showView(true);
    this.roll.inert = false;
    this.refreshPanels();
    this.setScrollTop(0);
    this.viewport.focus(FOCUS_OPTIONS);
  }

  closeView(): HTMLButtonElement | undefined {
    const opener = this.opener;
    this.opener = undefined;
    this.showView(false);
    this.refreshPanels();
    if (this.phase === "rolling") this.setScrollTop(this.liveScrollTop);
    return opener;
  }

  private showView(viewing: boolean): void {
    this.roll.classList.toggle("is-viewing", viewing);
    this.restartRoll.hidden = this.skip.hidden = viewing;
    this.close.hidden = !viewing;
    if (viewing) {
      this.rollContainer.setAttribute("role", "dialog");
      this.rollContainer.setAttribute("aria-label", "Титры");
      this.rollContainer.setAttribute("aria-modal", "true");
    } else {
      this.rollContainer.removeAttribute("role");
      this.rollContainer.removeAttribute("aria-label");
      this.rollContainer.removeAttribute("aria-modal");
    }
  }

  private refreshPanels(): void {
    this.roll.hidden = !this.viewing && this.phase !== "rolling";
    this.thanks.hidden = this.viewing || this.phase !== "thanks";
  }

  private showPhase(phase: CreditsPhase, focus: boolean): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.previousUpdate = undefined;
    if (this.viewing) return;
    this.refreshPanels();
    if (phase === "rolling") this.setScrollTop(0);
    if (focus) this.focus();
  }

  private setScrollTop(top: number): void {
    this.viewport.scrollTop = top;
    this.appliedScrollTop = this.viewport.scrollTop;
  }

  private readonly pauseScroll = (): void => {
    if (!this.viewing) this.progress?.pauseScroll();
  };

  private readonly trackTouch = (event: TouchEvent): void => {
    this.touching = event.targetTouches.length > 0;
    this.pauseScroll();
  };

  private readonly trapTab = (event: KeyboardEvent): void => {
    if (!this.viewing || event.key !== "Tab") return;
    if (event.shiftKey && document.activeElement === this.close) {
      event.preventDefault();
      this.lastControl.focus();
    } else if (!event.shiftKey && document.activeElement === this.lastControl) {
      event.preventDefault();
      this.close.focus();
    }
  };

  update(progress: CreditsProgress | undefined, available: boolean): void {
    this.progress = progress;
    this.showPhase(progress?.phase ?? "waiting", available);
    if (!available || this.viewing || progress?.phase !== "rolling") {
      this.previousUpdate = undefined;
      return;
    }

    const now = this.clock.now();
    const dt = Math.min(0.25, (now - (this.previousUpdate ?? now)) / 1000);
    this.previousUpdate = now;
    const height = this.viewport.clientHeight;
    if (height === 0) return;
    const top = this.viewport.scrollTop;
    if (top !== this.appliedScrollTop) {
      // Native scrolling, including momentum after a swipe, can outlast the input event.
      this.appliedScrollTop = top;
      progress.pauseScroll();
    }
    const reading = this.hovering || this.touching || this.viewport.contains(document.activeElement);
    const next = progress.scroll(dt, top, this.viewport.scrollHeight - height, reading, !this.reduceMotion.matches);
    if (next !== top) this.setScrollTop(next);
    this.showPhase(progress.phase, available);
  }
}
