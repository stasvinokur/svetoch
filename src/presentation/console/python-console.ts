import type { ApplyScriptCommands } from "@app/engine/apply-script-commands";
import type { ScriptEvent, ScriptRuntime, ScriptRuntimeState, ScriptSource } from "@app/ports/script-runtime";
import { EXAMPLES } from "./examples";
import { tokenizePython } from "./python-tokens";
import "./python-console.css";

const SOURCES: Record<ScriptSource, string> = {
  own: "свой сервер", "py-lite": "py-lite",
};

function button(label: string): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  return element;
}

function icon(d: string): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

export class PythonConsole {
  private readonly root = document.createElement("section");
  private readonly log = document.createElement("div");
  private readonly input = document.createElement("textarea");
  private readonly status = document.createElement("span");
  private readonly notice = document.createElement("div");
  private readonly details = document.createElement("div");
  private readonly progress = document.createElement("progress");
  private readonly stop = button("Стоп");
  private readonly retry = button("Повторить");
  private readonly run = button("Выполнить");
  private readonly examples: HTMLButtonElement[] = [];
  private readonly history: string[] = [];
  private historyIndex = 0;
  private draft = "";
  private running = false;
  private awaitingCell = false;
  private cellSuccess: string | null = null;
  private timers = 0;
  private started = false;
  private announcedSource: ScriptSource | null = null;

  constructor(
    stage: HTMLElement,
    private readonly runtime: ScriptRuntime,
    private readonly commands: ApplyScriptCommands,
    close: () => void,
  ) {
    this.root.id = "python-console";
    this.root.className = "python-console sv-glass";
    this.root.setAttribute("aria-label", "Консоль Python");
    this.root.hidden = true;

    const toolbar = document.createElement("div");
    toolbar.className = "python-console-toolbar";
    const identity = document.createElement("div");
    identity.className = "python-console-identity";
    const terminal = document.createElement("span");
    terminal.className = "python-console-icon";
    terminal.append(icon("M5 7l5 5-5 5M13 17h6"));
    const title = document.createElement("h2");
    title.textContent = "Python 3.14";
    const subtitle = document.createElement("p");
    subtitle.textContent = "Pyodide · настоящий CPython в браузере";
    const titleGroup = document.createElement("div");
    titleGroup.append(title, subtitle);
    identity.append(terminal, titleGroup);

    const actions = document.createElement("div");
    actions.className = "python-console-actions";
    this.stop.className = "sv-button sv-button--ghost python-console-stop";
    const closeButton = button("");
    closeButton.className = "sv-button sv-button--ghost python-console-close";
    closeButton.setAttribute("aria-label", "Закрыть");
    closeButton.append(icon("M6 6l12 12M18 6L6 18"));
    this.status.className = "python-console-state";
    this.status.setAttribute("aria-live", "polite");
    actions.append(this.status, this.stop, closeButton);
    toolbar.append(identity, actions);

    this.notice.className = "python-console-loading";
    this.progress.max = 100;
    this.progress.setAttribute("aria-label", "Загрузка Python");
    this.details.className = "python-console-details";
    this.details.setAttribute("aria-live", "polite");
    this.retry.className = "sv-button sv-button--ghost";
    this.notice.append(this.details, this.retry, this.progress);

    this.log.className = "python-console-log";
    this.log.setAttribute("role", "log");
    this.log.setAttribute("aria-label", "Вывод Python");
    this.log.tabIndex = 0;

    const prompt = document.createElement("label");
    prompt.className = "python-console-prompt";
    const prefix = document.createElement("span");
    prefix.textContent = ">>>";
    prefix.setAttribute("aria-hidden", "true");
    this.input.setAttribute("aria-label", "Код Python");
    this.input.autocapitalize = "off";
    this.input.spellcheck = false;
    this.input.rows = 2;
    this.input.placeholder = 'world.light(color="red")';
    this.input.addEventListener("keydown", this.onKeyDown);
    prompt.append(prefix, this.input);

    this.stop.addEventListener("click", () => {
      this.interrupt();
      this.input.focus();
    });
    this.retry.addEventListener("click", () => {
      this.runtime.load();
      this.input.focus();
    });
    closeButton.addEventListener("click", close);
    const examples = document.createElement("div");
    examples.className = "python-console-examples";
    examples.setAttribute("role", "group");
    examples.setAttribute("aria-label", "Примеры Python");
    for (const example of EXAMPLES) {
      const run = button(example.label);
      run.dataset.tone = example.tone;
      if (example.python) run.title = "Требуется загруженный Python";
      run.addEventListener("click", () => {
        this.input.value = example.source;
        this.execute();
        this.input.focus({ preventScroll: true });
      });
      this.examples.push(run);
      examples.append(run);
    }

    const key = document.createElement("kbd");
    key.textContent = "Enter";
    key.setAttribute("aria-hidden", "true");
    this.run.className = "sv-button python-console-run";
    this.run.setAttribute("aria-keyshortcuts", "Enter");
    this.run.append(key);
    this.run.addEventListener("click", () => {
      this.execute();
      this.input.focus({ preventScroll: true });
    });
    const inputRow = document.createElement("div");
    inputRow.className = "python-console-input-row";
    inputRow.append(prompt, this.run);
    const hints = document.createElement("p");
    hints.className = "python-console-hints";
    hints.textContent = "↑ ↓ — история · Ctrl+C — стоп · help(world) — справка · ⇧ Enter — новая строка";
    const composer = document.createElement("div");
    composer.className = "python-console-composer";
    composer.append(examples, inputRow, hints);

    this.root.append(toolbar, this.notice, this.log, composer);
    stage.append(this.root);
    commands.watchPending(this.updateStop);
    runtime.watch(this.updateState);
  }

  show(open: boolean): void {
    this.root.hidden = !open;
    if (!open) return;
    if (!this.started) {
      this.started = true;
      this.runtime.load();
    }
    this.input.focus({ preventScroll: true });
  }

  interrupt(): boolean {
    if (this.stop.disabled) return false;
    this.commands.interrupt();
    return true;
  }

  private readonly updateStop = (): void => {
    this.stop.disabled = !this.running && this.timers === 0 && !this.commands.hasPending;
  };

  private readonly updateState = (state: ScriptRuntimeState): void => {
    const loading = state.status === "loading";
    const wasRunning = this.running;
    this.running = state.status === "running";
    if (wasRunning && !this.running) this.finishCell(state.status === "ready");
    this.timers = state.timers ?? 0;
    this.updateStop();
    this.run.disabled = this.running;
    for (let i = 0; i < this.examples.length; i++) {
      this.examples[i].disabled = this.running || (EXAMPLES[i].python && state.status !== "ready");
    }
    this.retry.hidden = state.status !== "failed";
    this.progress.hidden = !loading;
    this.notice.hidden = !loading && state.status !== "failed" && this.timers === 0;
    this.status.dataset.state = state.status;
    this.details.classList.toggle("python-console-error", state.error !== undefined);
    let detail = "";
    const source = state.source ? SOURCES[state.source] : "";
    if (state.status === "idle") {
      this.status.textContent = "подготовка…";
    } else if (loading) {
      if (state.total > 0) {
        const percent = Math.min(100, Math.floor(100 * state.loaded / state.total));
        this.progress.value = percent;
        this.status.textContent = `загрузка ${percent}%`;
      } else {
        this.progress.removeAttribute("value");
        this.status.textContent = "загрузка…";
      }
      detail = "Доступен py-lite.";
    } else if (state.status === "failed") {
      this.status.textContent = "py-lite";
      detail = state.error ?? "Не удалось загрузить Python.";
    } else {
      this.status.textContent = this.running ? "выполняется…" : "готов";
      if (this.timers) detail = `Таймеры: ${this.timers}`;
    }
    this.details.textContent = detail;
    if (state.source && (state.status === "ready" || state.status === "failed")
        && state.source !== this.announcedSource) {
      this.announcedSource = state.source;
      this.append(state.source === "py-lite" ? "Используется py-lite." : `Python загружен · ${source}`);
    }
  };

  private append(text: string, kind = ""): void {
    const line = document.createElement("div");
    if (kind) line.className = `python-console-${kind}`;
    if (kind === "command") {
      for (const token of tokenizePython(text)) {
        const span = document.createElement("span");
        span.className = `python-token-${token.kind}`;
        span.textContent = token.text;
        line.append(span);
      }
    } else if (kind === "success") {
      line.append(icon("M5 12l5 5 9-10"), text);
    } else {
      line.textContent = text;
    }
    this.log.append(line);
    while (this.log.childElementCount > 400) this.log.firstElementChild?.remove();
    this.log.scrollTop = this.log.scrollHeight;
  }

  private readonly onEvent = (event: ScriptEvent): void => {
    if (event.type === "complete") {
      if (event.result !== undefined) this.append(event.result);
      if (this.awaitingCell) {
        const hasCommands = Array.isArray(event.commands) && event.commands.length > 0;
        this.cellSuccess = hasCommands ? "Команды приняты" : "Выполнено";
      }
    } else {
      if (this.awaitingCell && event.type === "error") this.cellSuccess = null;
      this.append(event.text, event.type);
    }
  };

  private finishCell(settled: boolean): void {
    if (settled && this.cellSuccess) this.append(this.cellSuccess, "success");
    this.cellSuccess = null;
    this.awaitingCell = false;
  }

  private execute(): void {
    if (this.running) return;
    const source = this.input.value.trimEnd();
    if (!source.trim()) return;
    this.append(source, "command");
    this.history.push(source);
    if (this.history.length > 50) this.history.shift();
    this.historyIndex = this.history.length;
    this.draft = this.input.value = "";
    // An active timer may finish before a queued cell. Announce the outcome at settlement.
    this.awaitingCell = true;
    this.commands.run(source, this.onEvent);
    if (!this.running) this.finishCell(true);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    event.stopPropagation();
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) this.execute();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const { value, selectionStart, selectionEnd } = this.input;
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || selectionStart !== selectionEnd) return;
      const up = event.key === "ArrowUp";
      const boundary = up ? !value.slice(0, selectionStart).includes("\n") : !value.slice(selectionEnd).includes("\n");
      if (!boundary) return;
      const next = this.historyIndex + (up ? -1 : 1);
      if (next < 0 || next > this.history.length) return;
      event.preventDefault();
      if (this.historyIndex === this.history.length) this.draft = value;
      this.historyIndex = next;
      this.input.value = this.history[next] ?? this.draft;
      const cursor = up ? this.input.value.indexOf("\n") : -1;
      const end = cursor < 0 ? this.input.value.length : cursor;
      this.input.setSelectionRange(end, end);
    }
  };
}
