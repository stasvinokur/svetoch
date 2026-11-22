import type { LinearColor } from "@domain/engine/lighting/color";
import type { Player } from "./player";
import { interactionDistanceSquared, INTERACT_RANGE_SQUARED } from "./interaction-range";
import type { ZonePoint } from "./zone";

export const MAX_CRYSTALS = 32;
export const CRYSTAL_VOICES = 3;
export const CRYSTAL_SING_RANGE = 150;
export const CRYSTAL_POWER = 4.5;
export const CRYSTAL_MIN_STRENGTH = 0.01;

const ATTACK = 0.45;
const HOLD = 3.6;
const RELEASE = 2.8;
const STRIKE_CHARGE = 0.85;
const STRIKE_HOLD = 1.6;
const PULSE = 0.32;
const DARK = 0.07;
const FULL_LIGHT = 0.65;

export interface Crystal extends ZonePoint {
  readonly color: LinearColor;
  readonly radius: number;
}

/** Excite from incident light above ambient. A weaker sample never shortens the hold. */
function excitation(brightness: number): number {
  return Math.max(0, Math.min(1, (brightness - DARK) / (FULL_LIGHT - DARK)));
}

export function crystalCharge(charge: number, brightness: number, hold: number, dt: number): number {
  const target = excitation(brightness);
  if (target >= charge) return Math.min(target, charge + dt / ATTACK);
  return Math.max(target, charge - Math.max(0, dt - hold) / RELEASE);
}

export function crystalHold(hold: number, brightness: number, charge: number, dt: number): number {
  const target = excitation(brightness);
  return target > 0 && target >= charge - 1e-6 ? HOLD : Math.max(0, hold - dt);
}

export function crystalStrikeCharge(charge: number): number {
  return Math.max(charge, STRIKE_CHARGE);
}

export function crystalPulse(age: number): number {
  return Math.max(0, 1 - age / PULSE) ** 2;
}

/** Select the loudest nearby crystals in descending order, breaking ties by entity order. */
export function selectCrystalVoices(
  strengths: Float32Array, x: Float32Array, y: Float32Array, listenerX: number, listenerY: number,
  indices: Int16Array, levels: Float32Array,
): void {
  indices.fill(-1);
  levels.fill(0);
  for (let i = 0; i < strengths.length; i++) {
    if (strengths[i] <= 0) continue;
    const level = strengths[i] * Math.max(0, 1 - Math.hypot(x[i] - listenerX, y[i] - listenerY) / CRYSTAL_SING_RANGE);
    for (let slot = 0; slot < levels.length; slot++) {
      if (level <= levels[slot]) continue;
      for (let next = levels.length - 1; next > slot; next--) {
        indices[next] = indices[next - 1];
        levels[next] = levels[next - 1];
      }
      indices[slot] = i;
      levels[slot] = level;
      break;
    }
  }
}

export class Crystals {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly charge: Float32Array;
  readonly strength: Float32Array;
  private readonly hold: Float32Array;
  private readonly pulseAge: Float64Array;
  activeCount = 0;

  constructor(readonly entities: readonly Crystal[]) {
    this.x = Float32Array.from(entities, (crystal) => crystal.x);
    this.y = Float32Array.from(entities, (crystal) => crystal.y);
    this.charge = new Float32Array(entities.length);
    this.strength = new Float32Array(entities.length);
    this.hold = new Float32Array(entities.length);
    this.pulseAge = new Float64Array(entities.length).fill(PULSE);
  }

  reset(): void {
    this.charge.fill(0);
    this.strength.fill(0);
    this.hold.fill(0);
    this.pulseAge.fill(PULSE);
    this.activeCount = 0;
  }

  interact(player: Pick<Player, "x" | "y" | "halfWidth" | "height">): number {
    let nearest = -1;
    let distanceSquared = INTERACT_RANGE_SQUARED;
    for (let i = 0; i < this.entities.length; i++) {
      const d = interactionDistanceSquared(player, this.x[i], this.y[i]);
      if (d <= INTERACT_RANGE_SQUARED && (nearest < 0 || d < distanceSquared)) {
        nearest = i;
        distanceSquared = d;
      }
    }
    if (nearest >= 0) {
      this.charge[nearest] = crystalStrikeCharge(this.charge[nearest]);
      this.hold[nearest] = Math.max(this.hold[nearest], STRIKE_HOLD);
      this.pulseAge[nearest] = 0;
    }
    return nearest;
  }

  /** Returns a bit mask of crystals whose charge is rising into the visible range or higher. */
  step(dt: number, incident: Float32Array): number {
    let charging = 0;
    this.activeCount = 0;
    for (let i = 0; i < this.entities.length; i++) {
      const previousCharge = this.charge[i];
      this.charge[i] = crystalCharge(previousCharge, incident[i], this.hold[i], dt);
      this.hold[i] = crystalHold(this.hold[i], incident[i], this.charge[i], dt);
      const charge = this.charge[i];
      this.strength[i] = charge + (1 - charge) * crystalPulse(this.pulseAge[i]);
      this.pulseAge[i] = Math.min(PULSE, this.pulseAge[i] + dt);
      this.activeCount += Number(this.strength[i] > CRYSTAL_MIN_STRENGTH);
      if (charge > CRYSTAL_MIN_STRENGTH && charge > previousCharge) charging |= 1 << i;
    }
    return charging;
  }
}
