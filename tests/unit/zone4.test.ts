import { expect, test } from "vitest";
import { InputAction, type InputState } from "@app/dto/input-state";
import { RenderFrame } from "@app/dto/render-frame";
import { DEFAULT_REFRESH_INTERVAL } from "@app/engine/refresh-interval";
import { planRouteTour } from "@app/game/route-tour";
import { ZoneAudio } from "@app/game/zone-audio";
import { nextPlayableZone, parsePlayableZone, ZoneNavigation } from "@app/game/zone-navigation";
import { ZoneScene } from "@app/game/zone-scene";
import type { AudioMood, AudioOutput, MusicTrack } from "@app/ports/audio-output";
import type { InputSource } from "@app/ports/input-source";
import type { LightProbe } from "@app/ports/light-probe";
import { environmentRadiance } from "@domain/engine/lighting/environment";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { SUNRISE_SECONDS, sunriseAt } from "@domain/game/sunrise";
import { BenchmarkRun } from "@infra/browser/benchmark-run";
import { decodeMaterialPng } from "@infra/browser/material-png";
import { config, loadMemoryZone } from "./zone-helpers";
import cave from "../../assets/zones/zone1/zone.json";
import grotto from "../../assets/zones/zone2/zone.json";
import forge from "../../assets/zones/zone3/zone.json";
import dawn from "../../assets/zones/zone4/zone.json";
// @ts-expect-error Node built-in types are outside the browser type configuration.
import { readFileSync } from "node:fs";

async function loadBaked(manifest: { id: string } = dawn) {
  const path = new URL(`../../assets/zones/${manifest.id}/material.png`, import.meta.url);
  const { width, height, pixels } = await decodeMaterialPng(new Uint8Array(readFileSync(path)).buffer);
  return loadMemoryZone(manifest, width, height, pixels);
}

class GhostInput implements InputSource {
  actions = 0;
  pressed = 0;
  read(state: InputState): void {
    state.actions = this.actions;
    state.pressed = this.pressed;
    this.pressed = 0;
  }
}

class MemorySound implements AudioOutput, LightProbe {
  playing = false;
  muted = false;
  volume = 1;
  track?: MusicTrack;
  mood?: AudioMood;
  start(): void { this.playing = true; }
  pause(): void { this.playing = false; }
  resume(): void { this.playing = true; }
  setMuted(muted: boolean): void { this.muted = muted; }
  setVolume(volume: number): void { this.volume = volume; }
  setTrack(track: MusicTrack): void { this.track = track; }
  setMood(mood: AudioMood): void { this.mood = mood; }
  playCues(): void {}
  readLight() { return null; }
  readPoints(destination: Float32Array): void { destination.fill(0); }
}

function frameFor(scene: ZoneScene): RenderFrame {
  return new RenderFrame(scene.spriteCapacity, scene.emitterCapacity, scene.crystals.entities.length);
}

function brightness({ r, g, b }: Readonly<{ r: number; g: number; b: number }>): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test("sunrise reaches 35 degrees in 30 seconds and brightens from blue to orange to warm daylight", () => {
  const from = sunriseAt(0);
  const orange = sunriseAt(10);
  const day = sunriseAt(SUNRISE_SECONDS);
  expect(from.sunAngle * 180 / Math.PI).toBeCloseTo(2);
  expect(orange.sunAngle * 180 / Math.PI).toBeCloseTo(13);
  expect(day.sunAngle * 180 / Math.PI).toBeCloseTo(35);
  expect(from.horizon.b).toBeGreaterThan(from.horizon.r * 4);
  expect(orange.horizon.r).toBeGreaterThan(orange.horizon.g * 2);
  expect(orange.horizon.g).toBeGreaterThan(orange.horizon.b * 2);
  expect(day.horizon.r).toBeGreaterThan(day.horizon.g);
  expect(day.horizon.g).toBeGreaterThan(day.horizon.b);
  expect(day.sun.g / day.sun.r).toBeGreaterThan(orange.sun.g / orange.sun.r);
  expect(orange.sun.g / orange.sun.r).toBeGreaterThan(from.sun.g / from.sun.r);
  for (const key of ["horizon", "zenith", "sun"] as const) {
    expect(brightness(from[key])).toBeLessThan(brightness(orange[key]));
    expect(brightness(orange[key])).toBeLessThan(brightness(day[key]));
  }
  expect(sunriseAt(-1)).toEqual(from);
  expect(sunriseAt(31)).toEqual(day);
});

test("directional environment has a narrow sun, a gradient and a dark lower hemisphere", () => {
  const env = sunriseAt(15);
  const x = Math.cos(env.sunAngle), y = -Math.sin(env.sunAngle);
  const facingSun = environmentRadiance(env, x, y);
  const opposite = environmentRadiance(env, -x, y);
  expect(brightness(facingSun)).toBeGreaterThan(8 * brightness(opposite));
  const zenith = environmentRadiance(env, 0, -1);
  for (const channel of ["r", "g", "b"] as const) expect(zenith[channel]).toBeCloseTo(env.zenith[channel]);
  const aboveHorizon = environmentRadiance(env, -Math.cos(0.0001), -Math.sin(0.0001));
  expect(aboveHorizon.r).toBeCloseTo(env.horizon.r, 3);
  expect(environmentRadiance(env, x, -y)).toEqual({ r: 0, g: 0, b: 0 });
});

test("ghost input exits the tunnel and reaches the credits without respawning in 30–45 seconds", async () => {
  const input = new GhostInput();
  const game = new ZoneScene(await loadBaked(), config, input, 0);
  const frame = frameFor(game);
  const jumps = [312, 400, 496, 736, 832, 920, 1184, 1280, 1384, 1592];
  let jumpIndex = 0;
  let jumpThrough = 0;
  let emerged = 0;
  const credits = game.credits!;
  const firstSunAngle = sunriseAt(0).sunAngle;
  for (let tick = 0; tick < 45 / dt && credits.phase === "waiting"; tick++) {
    input.actions = InputAction.moveRight;
    if (game.player.x >= jumps[jumpIndex]) {
      jumpIndex++;
      jumpThrough = tick + 64;
      input.pressed = InputAction.jump;
    }
    if (tick < jumpThrough) input.actions |= InputAction.jump;
    game.simulate(dt);
    if (!emerged && game.dawn?.outdoors) emerged = game.time;
    if (!emerged) expect(game.dawn?.environment.sunAngle).toBe(firstSunAngle);
  }
  expect(game.progress.respawns).toBe(0);
  expect(emerged).toBeGreaterThan(5);
  expect(emerged).toBeLessThan(6);
  expect(credits.phase, `player at ${game.player.x},${game.player.y}`).toBe("rolling");
  expect(game.time).toBeCloseTo(37.1833, 3);
  expect(game.time).toBeGreaterThanOrEqual(30);
  expect(game.time).toBeLessThanOrEqual(45);
  // Verified durations from the baked ghost runs in zone-scene.test.ts, zone2.test.ts and zone3.test.ts.
  const routeSeconds = 77.9333 + 51.5667 + 52.2 + game.time;
  expect(routeSeconds).toBeGreaterThanOrEqual(3 * 60);
  expect(routeSeconds).toBeLessThanOrEqual(5 * 60);
  game.buildFrame(frame, 1);
  expect(frame.environment?.sunAngle).toBeCloseTo(sunriseAt(SUNRISE_SECONDS).sunAngle);
  expect(frame.environment).toBe(game.dawn?.environment);

  const x = game.player.x;
  input.actions = InputAction.moveLeft;
  game.simulate(dt);
  expect(game.player.x).toBeLessThan(x);
  expect(game.progress.finished).toBe(false);
  credits.skip();
  expect(credits.phase).toBe("thanks");
  game.restart();
  expect(credits.phase).toBe("waiting");
  expect(game.dawn?.environment.sunAngle).toBe(sunriseAt(0).sunAngle);

  // The same cliff trigger also reaches the final card when the roll plays through.
  game.player.reset(game.zone.definition.exit);
  input.actions = 0;
  game.simulate(dt);
  expect(credits.phase).toBe("rolling");
  credits.scroll(0, 900, 900, false, true);
  expect(credits.phase).toBe("thanks");
});

test("the next zone from the forge is Dawn, with its own track and outdoor acoustics", async () => {
  const sound = new MemorySound();
  const forgeZone = await loadBaked(forge);
  const dawnZone = await loadBaked();
  let game = new ZoneScene(forgeZone, config, null, 0);
  game.player.reset(forgeZone.definition.exit);
  game.progress.update(game.player, true);
  expect(game.progress.finished).toBe(true);
  const audio = new ZoneAudio(sound, sound, game.zone.definition.id, 0);
  expect(sound.track).toBe("cave");
  const navigation = new ZoneNavigation(async (id) => id === "zone4" ? dawnZone : forgeZone, (zone) => {
    game = new ZoneScene(zone, config, null, 0);
    audio.setZone(zone.definition.id);
    game.audio = audio;
  });
  const next = nextPlayableZone(game.zone.definition.id);
  expect(next).toBe("zone4");
  expect(parsePlayableZone(next!)).toBe("zone4");
  await expect(navigation.open(next!)).resolves.toBe(true);
  expect(game.player.x).toBe(dawnZone.definition.spawn.x);
  expect(sound.track).toBe("dawn");
  game.simulate(dt);
  expect(sound.mood?.reverbMix).toBeGreaterThan(0);
  game.player.reset(dawnZone.definition.checkpoints[0]);
  game.simulate(dt);
  expect(sound.mood?.reverbMix).toBe(0);
  expect(sound.mood?.cutoffHz).toBeGreaterThan(5000);
  expect(nextPlayableZone(game.zone.definition.id)).toBeUndefined();
  await navigation.open("zone3");
  expect(sound.track).toBe("cave");
  expect(new ZoneAudio(sound, sound, "zone4", 0).isMuted).toBe(false);
  expect(sound.track).toBe("dawn");
});

test("an eight-second Dawn tour reaches the cliff with full sunrise", async () => {
  const game = new ZoneScene(await loadBaked(), config, null, 0, 8);
  const frame = frameFor(game);
  const run = new BenchmarkRun(8, game, true);
  run.start(0);
  for (let tick = 0; tick <= 480; tick++) {
    frame.clear();
    run.buildFrame(frame, tick * (1000 * dt));
    run.recordFrame(2, frame.emitterCount);
    expect(game.player.blocked(game.player.x, game.player.y), `tour tick ${tick}`).toBe(false);
  }
  expect(game.player.x).toBe(dawn.exit.x);
  expect(frame.environment?.sunAngle).toBeCloseTo(sunriseAt(SUNRISE_SECONDS).sunAngle);
  expect(game.credits).toBeUndefined();
  expect(run.summarizeTour("zone4", game.tourProgress, DEFAULT_REFRESH_INTERVAL)).toMatchObject({
    zone: "zone4", progress: 1, emitters: { p50: expect.any(Number), max: expect.any(Number) },
  });
  expect(run.completed).toBe(true);
});

test("the four-zone tour uses distance weights and excludes scene loading from cadence", async () => {
  const route = planRouteTour(await Promise.all([cave, grotto, forge, dawn].map(loadBaked)), 8);
  let game = new ZoneScene(route[0].zone, config, null, 0, route[0].seconds);
  let frame = frameFor(game);
  const run = new BenchmarkRun(8, game, true, route);
  run.start(0);
  const visited = [];
  let delayedTime = -1;
  for (let time = 0; !run.completed && time < 20_000; time += 20) {
    frame.clear();
    run.buildFrame(frame, time);
    run.recordGpu(time - 20, 4 + visited.length);
    run.recordGpu(delayedTime, 100); // A result from before the last zone switch.
    run.recordFrame(2 + visited.length, frame.emitterCount);
    const next = run.nextSegment;
    if (!next && !run.completed) continue;
    expect(game.tourProgress).toBe(1);
    expect(game.player.x).toBe(game.zone.definition.exit.x);
    visited.push(game.zone.definition.id);
    if (next) {
      delayedTime = time;
      if (visited.length === 2) run.recordPacingChange(2);
      game = new ZoneScene(next.zone, config, null, 0, next.seconds);
      frame = frameFor(game);
      time += 2000;
      run.switchZone(game);
    }
  }
  expect(visited).toEqual(["zone1", "zone2", "zone3", "zone4"]);
  const tour = run.summarizeTour("zone4", game.tourProgress, DEFAULT_REFRESH_INTERVAL);
  const distance = [cave, grotto, forge, dawn].reduce((sum, zone) => sum + zone.exit.x - zone.spawn.x, 0);
  expect(tour.zone).toBe("route");
  expect(tour.progress).toBe(1);
  expect(tour.zones).toMatchObject([cave, grotto, forge, dawn].map((zone) => ({
    id: zone.id, fraction: (zone.exit.x - zone.spawn.x) / distance,
    emitters: { p50: expect.any(Number), max: expect.any(Number) },
  })));
  expect(tour.zones![0]).toMatchObject({
    fps: null, cpuP95Ms: { value: null }, gpuFrameMs: { source: null, p50: null, p95: null }, pacingK: 1,
  });
  for (let i = 1; i < tour.zones!.length; i++) {
    expect(tour.zones![i]).toMatchObject({
      fps: 50, frameIntervalMs: { p50: 20, p95: 20, p99: 20 },
      onTimeFrameShareTarget60: { value: 0 }, onTimeFrameShareTarget60Strict: { value: 0 },
      cpuP95Ms: { value: 2 + i }, gpuFrameMs: { source: "GPU-замер", p50: 4 + i, p95: 4 + i },
      pacingK: i < 2 ? 1 : 2,
    });
  }
  expect(tour.loading).toEqual({ count: 3, excludedMs: 6060 });
  expect(run.summarize(DEFAULT_REFRESH_INTERVAL)).toMatchObject({
    frameIntervalMs: { p50: 20, p95: 20, p99: 20 },
    longFrameShareTarget60: { value: 0 },
  });
});
