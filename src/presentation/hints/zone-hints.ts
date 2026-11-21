import type { HintPolicy } from "@app/game/hint-policy";
import type { RenderFrame } from "@app/dto/render-frame";
import { VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";
import type { HintKind } from "@domain/game/zone";
import "./hints.css";

const HINT_TEXT: Record<HintKind, string> = {
  throw: "ЛКМ или F — бросить огонь",
  color: "1–4 или колесо — цвет огня",
  jump: "Пробел — прыжок. Удерживайте для высокого прыжка.",
  crystal: "E — зажечь кристалл",
  lever: "E — рычаг",
  action: "E — выйти из пещеры",
};

// Reuse position strings when tracking the interpolated player in the render loop.
const LEFT = Array.from({ length: VIEW_WIDTH + 1 }, (_, x) => `${x * 100 / VIEW_WIDTH}%`);
const TOP = Array.from({ length: VIEW_HEIGHT + 1 }, (_, y) => `${y * 100 / VIEW_HEIGHT}%`);

export class ZoneHints {
  private readonly hint = document.createElement("p");
  private readonly direction = document.createElement("p");
  private active: HintKind | null = null;
  private x = -1;
  private y = -1;

  constructor(stage: HTMLElement) {
    this.hint.className = "zone-hint";
    this.direction.className = "zone-hint zone-direction";
    this.hint.setAttribute("aria-live", "polite");
    this.direction.setAttribute("aria-live", "polite");
    this.direction.textContent = "→ к выходу";
    this.hint.hidden = this.direction.hidden = true;
    stage.append(this.hint, this.direction);
  }

  update(policy: HintPolicy, visible: boolean): void {
    const active = visible ? policy.active : null;
    if (active !== this.active) {
      this.active = active;
      this.hint.hidden = active === null;
      this.hint.textContent = active === null ? "" : HINT_TEXT[active];
      this.hint.classList.toggle("zone-hint-pulse", active === "throw");
    }
    const hideDirection = !visible || !policy.showDirection;
    if (this.direction.hidden !== hideDirection) this.direction.hidden = hideDirection;
  }

  position(frame: RenderFrame): void {
    if (this.active === null) return;
    const x = Math.max(92, Math.min(VIEW_WIDTH - 92, Math.round(frame.probeX - frame.cameraX)));
    const y = Math.max(48, Math.min(VIEW_HEIGHT, Math.round(frame.probeY - frame.cameraY)));
    if (this.x !== x) {
      this.x = x;
      this.hint.style.left = LEFT[x];
    }
    if (this.y !== y) {
      this.y = y;
      this.hint.style.top = TOP[y];
    }
  }
}
