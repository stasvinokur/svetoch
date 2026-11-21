import { expect, test } from "vitest";
import { AudioCue, type AudioCues } from "@app/dto/audio-cues";
import { InputAction, type InputState } from "@app/dto/input-state";
import { ZoneAudio } from "@app/game/zone-audio";
import { ZoneScene } from "@app/game/zone-scene";
import type { AudioMood, AudioOutput, MusicTrack } from "@app/ports/audio-output";
import type { InputSource } from "@app/ports/input-source";
import type { LightProbe, LightSample } from "@app/ports/light-probe";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { FLARE_LIFETIME } from "@domain/game/flares";
import { config, terrainFixture, zoneFixture } from "./zone-helpers";

class MemoryInput implements InputSource {
  held = 0;
  pressed = 0;

  read(state: InputState): void {
    state.actions = this.held;
    state.pressed = this.pressed;
    this.pressed = 0;
  }
}

class MemoryAudio implements AudioOutput {
  readonly events: { kind: AudioCue; pan: number; note: number }[] = [];
  mood: AudioMood | undefined;
  muted = false;
  volume = 1;
  track: MusicTrack = "cave";
  playing = false;
  firstFlare = 0;
  crystalVoice = -1;
  crystalLevel = 0;

  start(): void { this.playing = true; }
  pause(): void { this.playing = false; }
  resume(): void { this.playing = true; }
  setTrack(track: MusicTrack): void { this.track = track; }
  setMood(mood: AudioMood): void { this.mood = mood; }
  setMuted(muted: boolean): void { this.muted = muted; }
  setVolume(volume: number): void { this.volume = volume; }
  playCues(cues: AudioCues): void {
    for (let i = 0; i < cues.count; i++) {
      this.events.push({ kind: cues.kind[i], pan: cues.pan[i], note: cues.note[i] });
    }
    this.firstFlare = cues.flareLevel[0];
    this.crystalVoice = cues.crystalId[0];
    this.crystalLevel = cues.crystalLevel[0];
  }
}

class MemoryLight implements LightProbe {
  sample: LightSample | null = null;

  crystalLights = new Float32Array(0);

  readPoints(destination: Float32Array): void {
    destination.fill(0);
    destination.set(this.crystalLights);
  }

  readLight(x: number, y: number): LightSample | null {
    const sample = this.sample;
    return sample && Math.hypot(sample.x - x, sample.y - y) <= 16 ? sample : null;
  }
}

test("plans cues from actual scene steps and keeps fire proportional to distance and lifetime", () => {
  const { world, terrain, water } = terrainFixture();
  world.pixels.fill(1, world.width * 80);
  const definition = {
    ...zoneFixture(),
    fireflies: [{ x: 58, y: 66, radius: 5, count: 3, towardsExit: false }],
  };
  const input = new MemoryInput();
  const sound = new MemoryAudio();
  const light = new MemoryLight();
  const scene = new ZoneScene({ definition, world, terrain, materials: [], stone: 1, liquid: water },
    config, input, 2);
  scene.audio = new ZoneAudio(sound, light, definition.id, 13);
  scene.audio.setVolume(0.4);
  expect(sound.volume).toBe(0.4);

  input.pressed = InputAction.throw | InputAction.mute;
  scene.simulate(dt);
  expect(sound.muted).toBe(true);
  expect(scene.audio.isMuted).toBe(true);
  expect(sound.events.map(({ kind }) => kind)).toEqual([AudioCue.throwFlare]);
  expect(sound.events[0].pan).toBeLessThan(0);
  expect(sound.firstFlare).toBeGreaterThan(0.8);

  input.pressed = InputAction.mute;
  input.held = InputAction.moveRight;
  for (let tick = 0; tick < 40; tick++) scene.simulate(dt);
  expect(sound.muted).toBe(false);
  expect(sound.events.some(({ kind }) => kind === AudioCue.step)).toBe(true);

  input.held = input.pressed = InputAction.jump;
  scene.simulate(dt);
  // A fresh press in mid-air must not make a second jump sound.
  input.pressed = InputAction.jump;
  for (let tick = 0; tick < 96; tick++) scene.simulate(dt);
  expect(sound.events.filter(({ kind }) => kind === AudioCue.jump)).toHaveLength(1);
  expect(sound.events.filter(({ kind }) => kind === AudioCue.land)).toHaveLength(1);
  const chimes = sound.events.filter(({ kind }) => kind === AudioCue.firefly);
  expect(chimes).toHaveLength(1);
  expect(chimes[0].note).toBeLessThan(5);
  expect(sound.mood?.cutoffHz).toBe(560);

  light.sample = { x: scene.player.x, y: scene.player.y - 7, timeMs: 100, brightness: 0.4, r: 0.8, g: 0.3, b: 0.1 };
  for (let tick = 0; tick < 30; tick++) scene.simulate(dt);
  expect(sound.mood?.cutoffHz).toBeGreaterThan(2000);

  const beforeFade = sound.firstFlare;
  for (let tick = Math.ceil(scene.time / dt); tick < (FLARE_LIFETIME - 1) / dt; tick++) scene.simulate(dt);
  expect(sound.firstFlare).toBeLessThan(beforeFade);
  expect(sound.firstFlare).toBeGreaterThan(0);
  for (let tick = 0; tick < 90; tick++) scene.simulate(dt);
  expect(sound.firstFlare).toBe(0);
});

test("E plays the nearby crystal's note and singing follows charge from strikes and light", () => {
  const { world, terrain, water } = terrainFixture();
  world.pixels.fill(1, world.width * 80);
  const color = { r: 1, g: 0, b: 1 };
  const definition = { ...zoneFixture(), crystals: [
    { x: 80, y: 73, radius: 5, color },
    { x: 25, y: 73, radius: 5, color },
  ] };
  const input = new MemoryInput();
  const sound = new MemoryAudio();
  const light = new MemoryLight();
  const scene = new ZoneScene({ definition, world, terrain, materials: [], stone: 1, liquid: water },
    config, input, 2);
  scene.audio = new ZoneAudio(sound, light, definition.id, 13);
  scene.probe = light;
  scene.simulate(dt);
  expect(sound.crystalVoice).toBe(-1);

  input.pressed = InputAction.interact;
  scene.simulate(dt);
  expect(sound.events).toEqual([{ kind: AudioCue.crystal, note: 1, pan: -0.921875 }]);
  expect(scene.crystals.strength[1]).toBe(1);
  expect(scene.crystals.charge[1]).toBeCloseTo(0.85);
  expect(sound.crystalVoice).toBe(1);
  expect(sound.crystalLevel).toBeCloseTo(0.85 * (1 - 5 / 150));

  light.crystalLights = Float32Array.of(0, 1);
  for (let tick = 0; tick < 30; tick++) scene.simulate(dt);
  expect(sound.crystalVoice).toBe(1);
  expect(sound.crystalLevel).toBeCloseTo(1 - 5 / 150);
  scene.restart();
  expect(sound.crystalVoice).toBe(-1);
  expect(sound.crystalLevel).toBe(0);
});

test("one lever strike sends a hit and a crackle, even if E is pressed again during the burst", () => {
  const { world, terrain, water } = terrainFixture();
  world.pixels.fill(1, world.width * 80);
  const definition = { ...zoneFixture(), id: "zone3", levers: [{ x: 33, y: 66 }] };
  const sound = new MemoryAudio();
  const input = new MemoryInput();
  const scene = new ZoneScene({ definition, world, terrain, materials: [], stone: 1, liquid: water },
    config, input, 2);
  scene.audio = new ZoneAudio(sound, new MemoryLight(), definition.id, 13);
  for (let tick = 0; tick < 10; tick++) {
    input.pressed = InputAction.interact;
    scene.simulate(dt);
  }
  expect(sound.events.map(({ kind }) => kind)).toEqual([AudioCue.forgeLever, AudioCue.forgeSparks]);
});
