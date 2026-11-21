import { InputAction } from "@app/dto/input-state";
import "./touch.css";

interface TouchControlInput {
  press(pointerId: number, action: InputAction): void;
  release(pointerId: number): void;
  cycleColor(): void;
  clear(): void;
}

export class TouchControls {
  private readonly root = document.createElement("div");
  private readonly color = document.createElement("button");
  private readonly warning = document.createElement("div");
  private shownColor = 0;
  private warned = false;

  constructor(stage: HTMLElement, private readonly input: TouchControlInput, onGesture: (event: Event) => void) {
    this.root.className = "touch-controls";
    this.root.hidden = true;
    this.root.setAttribute("role", "group");
    this.root.setAttribute("aria-label", "Сенсорное управление");
    const walk = document.createElement("div");
    walk.className = "touch-buttons touch-walk";
    walk.append(this.action("←", InputAction.moveLeft), this.action("→", InputAction.moveRight));
    const actions = document.createElement("div");
    actions.className = "touch-buttons touch-actions";
    this.color.type = "button";
    this.color.className = "fire-swatch touch-color";
    this.color.setAttribute("aria-label", "Цвет");
    this.color.dataset.color = "0";
    this.color.addEventListener("pointerdown", (event) => event.preventDefault());
    this.color.addEventListener("click", () => this.input.cycleColor());
    const jump = this.action("Прыжок", InputAction.jump);
    jump.className = "sv-button sv-button--primary touch-jump";
    actions.append(this.color, this.action("E", InputAction.interact), jump);
    this.root.append(walk, actions);
    this.root.addEventListener("pointerup", onGesture);
    this.root.addEventListener("contextmenu", (event) => event.preventDefault());

    const rotate = document.createElement("p");
    rotate.className = "touch-rotate";
    rotate.textContent = "Поверните телефон горизонтально";
    this.warning.className = "touch-warning";
    this.warning.hidden = true;
    const message = document.createElement("span");
    message.setAttribute("aria-live", "polite");
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = "Понятно";
    dismiss.addEventListener("click", () => { this.warning.hidden = true; });
    this.warning.append(message, dismiss);
    this.root.append(rotate, this.warning);
    stage.append(this.root);
  }

  show(visible: boolean): void {
    if (visible === !this.root.hidden) return;
    this.root.hidden = !visible;
    if (!visible) this.input.clear();
  }

  setColor(color: number): void {
    if (color === this.shownColor) return;
    this.shownColor = color;
    this.color.dataset.color = String(color);
  }

  warnSlow(): void {
    if (this.warned) return;
    this.warned = true;
    this.warning.hidden = false;
    this.warning.firstElementChild!.textContent = "На этом устройстве демка идёт медленно — лучше открыть на ПК";
  }

  private action(label: string, action: InputAction): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      this.input.press(event.pointerId, action);
    });
    const release = (event: PointerEvent): void => this.input.release(event.pointerId);
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
    button.addEventListener("click", (event) => {
      if (event.detail !== 0) return;
      this.input.press(-1, action);
      this.input.release(-1);
    });
    return button;
  }
}
