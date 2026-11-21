import type { AudioMood } from "../ports/audio-output";
import type { LightSample } from "../ports/light-probe";

const STEPS = 48;
const MOODS: readonly AudioMood[] = buildMoods();

function buildMoods(): AudioMood[] {
  const moods: AudioMood[] = [];
  for (let state = 0; state < 4; state++) {
    const liquid = (state & 1) !== 0;
    const outdoors = (state & 2) !== 0;
    for (let i = 0; i <= STEPS; i++) {
      const open = i / STEPS;
      moods.push({
        cutoffHz: 560 * 19 ** open * (liquid ? 0.42 : 1),
        reverbMix: (outdoors ? 0.02 + 0.1 * open : 0.05 + 0.36 * open) * (liquid ? 0.65 : 1),
        musicGain: (0.24 + 0.16 * open) * (liquid ? 0.82 : 1),
        effectsGain: 0.63 + 0.24 * open,
        transitionSeconds: liquid ? 0.3 : 0.19,
      });
    }
  }
  return moods;
}

/** Map linear light to a bounded openness before smoothing on the fixed step. */
export function lightOpenness(light: LightSample | null): number {
  if (!light) return 0;
  const intensity = light.brightness / (light.brightness + 0.11);
  const tint = (light.b - light.r) / (light.r + light.g + light.b + 0.05);
  return Math.max(0, Math.min(1, intensity * (1 + 0.18 * tint)));
}

export function smoothOpenness(previous: number, target: number, dt: number): number {
  return previous + (target - previous) * -Math.expm1(-dt / 0.22);
}

export function audioMoodPolicy(openness: number, zone: string, inLiquid: boolean): AudioMood {
  const outdoors = zone === "zone4";
  const state = Number(inLiquid) + 2 * Number(outdoors);
  return MOODS[state * (STEPS + 1) + Math.round(openness * STEPS)];
}
