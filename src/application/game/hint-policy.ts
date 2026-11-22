import type { HintKind, ZoneDefinition } from "@domain/game/zone";
import { overlaps } from "@domain/game/zone-progress";

export type ActiveHint = HintKind | "highCrystal";
type HintPart = string | { readonly key: string };
type HintCopy = Record<ActiveHint, readonly HintPart[]>;

const KEYBOARD_HINTS: HintCopy = {
  throw: [{ key: "ЛКМ" }, " или ", { key: "F" }, " — бросить огонь"],
  color: [{ key: "1–4" }, " или ", { key: "колесо" }, " — цвет огня"],
  jump: [{ key: "Пробел" }, " — прыжок. Удерживайте для высокого прыжка."],
  crystal: ["Кристалл загорается от огня рядом или удара ", { key: "E" }, " вплотную"],
  highCrystal: ["Высокие кристаллы зажигает брошенный огонь"],
  lever: [{ key: "E" }, " — рычаг"],
  action: [{ key: "E" }, " — выход"],
  exitApproach: ["Выход справа. Встаньте в светящийся проём"],
};

const TOUCH_HINTS: HintCopy = {
  ...KEYBOARD_HINTS,
  throw: ["Коснитесь сцены — бросить огонь"],
  color: ["Кнопка ", { key: "Цвет" }, " — сменить цвет огня"],
  jump: ["Кнопка ", { key: "Прыжок" }, ". Удерживайте для высокого прыжка."],
};

export function hintText(kind: ActiveHint, touch: boolean): readonly HintPart[] {
  return (touch ? TOUCH_HINTS : KEYBOARD_HINTS)[kind];
}

export const HintEvent = {
  move: 1,
  throw: 2,
  color: 4,
  jump: 8,
  action: 16,
  exitApproach: 16, // Retired together with the exit action.
  crystal: 32,
  lever: 64,
} as const;

const THROW_DELAY = 1;
const COLOR_DELAY = 2;
const IDLE_DELAY = 20;
const STALL_DELAY = 18;
const TIME_EPSILON = 1e-8;

export class HintPolicy {
  active: ActiveHint | null = null;
  showDirection = false;
  private readonly regionalThrow: boolean;
  private readonly regionalColor: boolean;
  private used = 0;
  private firstThrowAt = Infinity;
  private idleSince = 0;
  private furthestX = -Infinity;
  private stallSince = Infinity;
  private stalled = false;

  constructor(private readonly hints: ZoneDefinition["hints"], regional = false) {
    this.regionalThrow = regional && hints.some((hint) => hint.kind === "throw");
    this.regionalColor = regional && hints.some((hint) => hint.kind === "color");
  }

  get crystalHintUsed(): boolean { return (this.used & HintEvent.crystal) !== 0; }

  reset(): void {
    this.active = null;
    this.showDirection = false;
    this.used = 0;
    this.firstThrowAt = Infinity;
    this.idleSince = 0;
    this.furthestX = -Infinity;
    this.stallSince = Infinity;
    this.stalled = false;
  }

  update(
    time: number, x: number, y: number, events: number, atExit: boolean,
    nearLever = false, belowDarkCrystal = false,
  ): void {
    if (events & HintEvent.throw && !(this.used & HintEvent.throw)) this.firstThrowAt = time;
    this.used |= events;
    const idle = time - this.idleSince + TIME_EPSILON >= IDLE_DELAY;
    if (x > this.furthestX || idle) {
      this.furthestX = Math.max(this.furthestX, x);
      this.stallSince = Infinity;
      this.stalled = false;
    }
    // A lit crystal can come from an earlier throw. Only current input counts as activity.
    if (events & ~HintEvent.crystal) {
      this.idleSince = time;
      this.stallSince = Math.min(this.stallSince, time);
      if (time - this.stallSince + TIME_EPSILON >= STALL_DELAY) this.stalled = true;
    }
    this.active = this.choose(time, x, y, atExit, nearLever, belowDarkCrystal);
    this.showDirection = !atExit && this.active !== "exitApproach"
      && (this.stalled || time - this.idleSince + TIME_EPSILON >= IDLE_DELAY);
  }

  private choose(
    time: number, x: number, y: number, atExit: boolean, nearLever: boolean, belowDarkCrystal: boolean,
  ): ActiveHint | null {
    if (atExit && !(this.used & HintEvent.action)) return "action";
    const canThrow = !(this.used & HintEvent.throw) && time + TIME_EPSILON >= THROW_DELAY;
    const canColor = !(this.used & HintEvent.color)
      && (this.regionalColor || time - this.firstThrowAt + TIME_EPSILON >= COLOR_DELAY);
    for (let i = 0; i < this.hints.length; i++) {
      const hint = this.hints[i];
      if (!overlaps(x, y, hint) || this.used & HintEvent[hint.kind]) continue;
      if (hint.kind === "throw" && (!this.regionalThrow || !canThrow)) continue;
      if (hint.kind === "color" && (!this.regionalColor || !canColor)) continue;
      if (hint.kind === "lever" && !nearLever) continue;
      return hint.kind;
    }
    if (belowDarkCrystal) return "highCrystal";
    if (!this.regionalThrow && canThrow) return "throw";
    if (!this.regionalColor && canColor) return "color";
    return null;
  }
}
