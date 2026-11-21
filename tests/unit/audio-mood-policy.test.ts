import { expect, test } from "vitest";
import { audioMoodPolicy, lightOpenness, smoothOpenness } from "@app/engine/audio-mood-policy";

function light(brightness: number, r = brightness, g = brightness, b = brightness) {
  return { x: 41, y: 76, brightness, r, g, b, timeMs: 100 };
}

test("opens gradually through recorded light changes and closes after the flare dies", () => {
  // Sample-and-hold cadence of P12 at 60 fps, including a bright flare and its decay.
  const trace = [0.008, 0.01, 0.009, 0.39, 0.58, 0.57, 0.49, 0.44, 0.41, 0.34, 0.28, 0.18,
    0.07, 0.03, 0.016, 0.01, 0.009, 0.008, 0.008, 0.008];
  let openness = 0;
  const moods = trace.map((brightness) => {
    for (let step = 0; step < 4; step++) openness = smoothOpenness(openness, lightOpenness(light(brightness)), 1 / 60);
    return audioMoodPolicy(openness, "zone1", false);
  });
  expect(moods[3].cutoffHz / moods[2].cutoffHz).toBeLessThan(2);
  expect(moods[7].cutoffHz).toBeGreaterThan(3 * moods[2].cutoffHz);
  expect(moods[7].reverbMix).toBeGreaterThan(moods[2].reverbMix + 0.15);
  expect(moods[7].musicGain).toBeGreaterThan(moods[2].musicGain);
  expect(moods[7].effectsGain).toBeGreaterThan(moods[2].effectsGain);
  expect(moods.at(-1)!.cutoffHz).toBeLessThan(moods[7].cutoffHz / 2);
  expect(moods.every((mood) => mood.transitionSeconds > 0.1)).toBe(true);
});

test("uses hue, the cave acoustics and the liquid state and has a dark default", () => {
  const warm = lightOpenness(light(0.43, 1, 0.3, 0));
  const cool = lightOpenness(light(0.43, 0, 0.3, 1));
  expect(cool).toBeGreaterThan(warm);
  const cave = audioMoodPolicy(warm, "zone1", false);
  const water = audioMoodPolicy(warm, "zone1", true);
  expect(water.cutoffHz).toBeLessThan(cave.cutoffHz / 2);
  expect(audioMoodPolicy(warm, "zone4", false)).toBe(cave);
  expect(audioMoodPolicy(warm, "zone1", false, true).reverbMix).toBe(0);
  expect(audioMoodPolicy(lightOpenness(null), "zone1", false).cutoffHz).toBe(560);
});
