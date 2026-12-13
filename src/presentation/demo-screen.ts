import type { RendererState } from "@app/ports/renderer";

export class DemoScreen {
  readonly canvas = document.createElement("canvas");
  readonly main = document.createElement("main");
  readonly stage = document.createElement("div");
  readonly controls = document.createElement("p");
  private readonly status = document.createElement("p");

  constructor(version: string, scene: "core" | "sandbox" | "zone") {
    const title = document.createElement("h1");
    title.textContent = "Светоч";
    const versionLine = document.createElement("span");
    versionLine.textContent = version;
    const header = document.createElement("header");
    header.append(title, versionLine);

    this.canvas.tabIndex = 0;
    this.canvas.setAttribute("aria-label", scene === "zone" ? "Пещера Светоча"
      : scene === "sandbox" ? "Песочница освещения" : "Демонстрационная сцена «Светоча»");
    this.status.setAttribute("role", "status");
    this.status.hidden = true;
    this.stage.className = "stage";
    this.stage.append(this.canvas, this.status);

    this.controls.className = "controls";
    this.main.append(header, this.stage, this.controls);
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

  showWebglUnavailable(hasVideo: boolean): void {
    this.canvas.hidden = true;
    this.showError("Нет WebGL2. Браузер или видеодрайвер не предоставил контекст для запуска «Светоча». ");
    this.status.classList.add("webgl-unavailable");
    this.status.append("Попробуйте другой браузер или включите аппаратное ускорение в настройках браузера.");
    if (!hasVideo) return;
    const video = document.createElement("a");
    video.id = "video";
    video.href = "svetoch-video.mp4";
    video.textContent = "Видео демоверсии";
    this.status.append(" ", video);
  }
}
