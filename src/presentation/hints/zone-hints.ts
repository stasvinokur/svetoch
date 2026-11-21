import { hintText, type HintPolicy } from "@app/game/hint-policy";
import type { HintKind } from "@domain/game/zone";
import "./hints.css";

export class ZoneHints {
  private readonly hint = document.createElement("p");
  private readonly direction = document.createElement("p");
  private active: HintKind | null = null;
  private touch = false;

  constructor(stage: HTMLElement) {
    this.hint.className = "zone-hint sv-glass";
    this.direction.className = "zone-hint zone-direction sv-glass";
    this.hint.setAttribute("aria-live", "polite");
    this.direction.setAttribute("aria-live", "polite");
    this.direction.textContent = "→ к выходу";
    this.hint.hidden = this.direction.hidden = true;
    stage.append(this.hint, this.direction);
  }

  update(policy: HintPolicy, visible: boolean, touch: boolean): void {
    const active = visible ? policy.active : null;
    if (active !== this.active || touch !== this.touch) {
      this.active = active;
      this.touch = touch;
      this.hint.hidden = active === null;
      this.hint.classList.toggle("zone-hint-pulse", active === "throw");
      if (active !== null) {
        this.hint.replaceChildren();
        for (const part of hintText(active, touch)) {
          if (typeof part === "string") this.hint.append(part);
          else {
            const key = document.createElement("kbd");
            key.className = "sv-key sv-key--amber";
            key.textContent = part.key;
            this.hint.append(key);
          }
        }
      }
    }
    const hideDirection = !visible || !policy.showDirection;
    if (this.direction.hidden !== hideDirection) this.direction.hidden = hideDirection;
  }
}
