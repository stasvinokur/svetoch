import type { RendererState } from "@app/ports/renderer";

export class DemoScreen {
  readonly canvas = document.createElement("canvas");
  readonly main = document.createElement("main");
  readonly controls = document.createElement("p");
  private readonly status = document.createElement("p");

  constructor(version: string, sandbox: boolean) {
    const title = document.createElement("h1");
    title.textContent = "Светоч";
    const versionLine = document.createElement("span");
    versionLine.textContent = version;
    const header = document.createElement("header");
    header.append(title, versionLine);

    this.canvas.tabIndex = 0;
    this.canvas.setAttribute("aria-label", sandbox ? "Песочница освещения" : "Демонстрационная сцена «Светоча»");
    this.status.setAttribute("role", "status");
    this.status.hidden = true;
    const stage = document.createElement("div");
    stage.className = "stage";
    stage.append(this.canvas, this.status);

    this.controls.className = "controls";
    this.main.append(header, stage, this.controls);
    document.body.append(this.main);
  }

  readonly onStateChange = (state: RendererState): void => {
    if (state === "failed") {
      this.showError("Не удалось восстановить WebGL 2.");
      return;
    }
    this.status.hidden = state === "active";
    this.status.textContent = state === "suspended" ? "Видеокарта сброшена, восстанавливаем…" : "";
    this.controls.hidden = false;
  };

  showError(message: string): void {
    this.status.textContent = message;
    this.status.hidden = false;
    this.controls.hidden = true;
  }
}
