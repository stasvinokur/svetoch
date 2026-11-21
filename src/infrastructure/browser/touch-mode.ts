import { usesTouchControls } from "@app/engine/touch-policy";

export class TouchMode {
  private readonly coarse = window.matchMedia("(pointer: coarse)");
  private readonly fine = window.matchMedia("(any-pointer: fine)");
  private sawTouch = false;
  private enabled = false;
  onChange?: (active: boolean) => void;

  constructor() {
    this.update();
    this.coarse.addEventListener("change", this.update);
    this.fine.addEventListener("change", this.update);
    window.addEventListener("pointerdown", this.onPointerDown);
  }

  get active(): boolean { return this.enabled; }

  private readonly update = (): void => {
    const active = usesTouchControls(this.coarse.matches, this.fine.matches, this.sawTouch);
    if (active === this.enabled) return;
    this.enabled = active;
    this.onChange?.(active);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType !== "touch") return;
    this.sawTouch = true;
    this.coarse.removeEventListener("change", this.update);
    this.fine.removeEventListener("change", this.update);
    window.removeEventListener("pointerdown", this.onPointerDown);
    this.update();
  };
}
