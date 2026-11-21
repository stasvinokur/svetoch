import { expect, test } from "vitest";
import { InputAction } from "@app/dto/input-state";
import { RenderFrame } from "@app/dto/render-frame";
import { ApplyScriptCommands } from "@app/engine/apply-script-commands";
import { ZoneScene } from "@app/game/zone-scene";
import type { InputSource } from "@app/ports/input-source";
import type { ScriptEvent, ScriptRuntime, ScriptRuntimeState } from "@app/ports/script-runtime";
import { hsv, kelvin } from "@domain/engine/lighting/color";
import { validateScriptBatch, type ScriptCommand } from "@domain/engine/scripting/script-command";
import { MAX_SCRIPT_COMMANDS, MAX_SCRIPT_LIGHTS } from "@domain/engine/scripting/script-limits";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { BLOCK_SIZE } from "@domain/game/zone";
import { runPyLite } from "@infra/pyodide/py-lite";
import { config, terrainFixture, zoneFixture } from "./zone-helpers";

const light = { type: "light", x: 2, y: 4, color: "#ff0000", radius: 1, power: 2 };
const clear = { type: "clear" };
const flare = { type: "flare", color: ["kelvin", 5000] };
const validate = (commands: unknown, count = 0) => validateScriptBatch(commands, 240, 120, BLOCK_SIZE, count);

test("validates light colors and converts and clamps world coordinates in pixels", () => {
  const { commands, lightCount } = validate([
    { ...light, x: -4, y: 2e10, color: "Rebeccapurple" },
    { ...light, x: null, y: 2.5, color: ["hsv", 120, 1, 1] },
    light, flare,
  ]);
  expect(commands).toMatchObject([
    { type: "light", x: 0, y: 119, radius: 8, color: { b: expect.any(Number) } },
    { x: null, y: 20, color: hsv(120, 1, 1) },
    { color: { r: 1, g: 0, b: 0 } },
    { color: kelvin(5000) },
  ]);
  expect(lightCount).toBe(3);
});

test.each([
  [{ ...light, x: NaN }, "x"],
  [{ ...light, y: Infinity }, "y"],
  [{ ...light, radius: -1 }, "radius"],
  [{ ...light, power: NaN }, "power"],
  [{ ...light, power: -Infinity }, "power"],
  [{ ...light, color: ["hsv", 0, Infinity, 1] }, "s"],
  [{ ...flare, color: ["kelvin", NaN] }, "k"],
  [{ ...light, color: "constructor" }, "Цвет"],
  [{ type: "unknown" }, "команда"],
])("rejects invalid script commands", (command, error) => {
  expect(() => validate([command])).toThrow(error);
});

test("enforces both limits and accounts for clear in order", () => {
  expect(validate(Array(MAX_SCRIPT_COMMANDS).fill(clear)).commands).toHaveLength(MAX_SCRIPT_COMMANDS);
  expect(() => validate(Array(MAX_SCRIPT_COMMANDS + 1).fill(clear))).toThrow("500");
  expect(() => validate([light, clear], MAX_SCRIPT_LIGHTS)).toThrow("64");
  expect(validate([clear, light], MAX_SCRIPT_LIGHTS).lightCount).toBe(1);
});

test("clamps relative light power to 0…4 before converting to radiance", () => {
  const { commands } = validate([-1, 0, 0.25, 1, 4, 40].map((power) => ({ ...light, power })));
  const powers = commands.flatMap((command) => command.type === "light" ? [command.power] : []);
  expect(powers).toEqual([0, 0, 3.5, 14, 56, 56]);
});

class MemoryScriptRuntime implements ScriptRuntime {
  constructor(private readonly cells: Readonly<Record<string, unknown>>) {}
  watch(listener: (state: ScriptRuntimeState) => void): void {
    listener({ status: "ready", source: "py-lite", loaded: 0, total: 0 });
  }
  load(): void {}
  interrupt(): void {}
  run(source: string, emit: (event: ScriptEvent) => void): void {
    emit({ type: "complete", commands: this.cells[source] });
  }
}

function setup(runtime: ScriptRuntime, input: InputSource | null = null) {
  const { terrain, world } = terrainFixture();
  world.fillRect(0, 80, 240, 40, 1);
  const zone = new ZoneScene({
    definition: zoneFixture(), terrain, world, materials: [], liquid: 2, stone: 1,
  }, config, input, 1);
  const commands = new ApplyScriptCommands(runtime, world.width, world.height, BLOCK_SIZE, zone.applyScriptCommand);
  zone.beginScriptStep = commands.beginStep;
  const frame = new RenderFrame(zone.spriteCapacity, zone.emitterCapacity);
  function render(): void {
    frame.clear();
    zone.buildFrame(frame, 1);
  }
  return { zone, commands, frame, render };
}

test("world.light() is comparable to a fresh flare and supplies a visible disk", () => {
  const source = "world.light()";
  const { zone, commands, frame, render } = setup(
    new MemoryScriptRuntime({ [source]: runPyLite(source, 1).commands }),
    { read(state) { state.pressed = InputAction.throw; } },
  );
  commands.run(source, () => {});
  zone.simulate(dt);
  render();
  expect(frame.emitterCount).toBe(2);
  const [flarePower, scriptPower] = frame.emitterPower;
  expect(scriptPower).toBeGreaterThanOrEqual(flarePower / 2);
  expect(scriptPower).toBeLessThanOrEqual(flarePower * 2);
  expect(frame.emitterRadius[1]).toBe(10);
  expect([...frame.emitterVisibleDisk.slice(0, 2)]).toEqual([0, 1]);
});

test("a valid clear replaces older queued batches and runs with the rest of its cell", () => {
  const { zone, commands, frame, render } = setup(new MemoryScriptRuntime({
    first: [light, flare], second: [clear, { ...light, x: null, y: null }, flare], invalid: [clear, { ...light, x: NaN }],
  }));
  const events: ScriptEvent[] = [];
  const emit = (event: ScriptEvent) => events.push(event);
  zone.flares.throwFrom(15, 65, 1, 0, 0);
  commands.run("first", emit);
  commands.run("invalid", emit);
  commands.run("second", emit);
  expect(events.map((event) => event.type)).toEqual(["complete", "error", "complete"]);
  render();
  expect(frame.emitterCount).toBe(1);

  const fallbackY = zone.player.y - zone.player.height - 8;
  zone.simulate(dt);
  render();
  expect(zone.flares.count).toBe(2);
  expect(zone.flares.x[1]).toBeGreaterThan(zone.player.x);
  expect(frame.emitterCount).toBe(3);
  expect(frame.emitterX[2]).toBe(zone.player.x);
  expect(frame.emitterY[2]).toBeCloseTo(fallbackY);
  expect(frame.emitterRadius[2]).toBe(8);
  expect(frame.emitterR[2]).toBe(1);

  zone.simulate(dt);
  render();
  expect(frame.emitterCount).toBe(3);
});

test("uses the viewport cursor for each omitted coordinate at the start of the step", () => {
  const { zone, commands, frame, render } = setup(
    new MemoryScriptRuntime({ cursor: [{ ...light, x: null, y: null }] }),
    { read(state) { state.cursorX = 0.125; state.cursorY = 0.2; } },
  );
  commands.run("cursor", () => {});
  zone.simulate(dt);
  render();
  expect(frame.emitterCount).toBe(1);
  expect(frame.emitterX[0]).toBe(80);
  expect(frame.emitterY[0]).toBe(72);
});

test("keeps at most 64 lights across already accepted and pending batches", () => {
  const { zone, commands, frame, render } = setup(new MemoryScriptRuntime({
    full: Array(MAX_SCRIPT_LIGHTS).fill(light), overflow: [light], replace: [clear, light],
  }));
  const events: ScriptEvent[] = [];
  const emit = (event: ScriptEvent) => events.push(event);
  commands.run("full", emit);
  commands.run("overflow", emit);
  zone.simulate(dt);
  render();
  expect(frame.emitterCount).toBe(MAX_SCRIPT_LIGHTS);
  expect(frame.droppedEmitters).toBe(0);
  commands.run("overflow", emit);
  commands.run("replace", emit);
  expect(events.map((event) => event.type)).toEqual(["complete", "error", "error", "complete"]);
  zone.simulate(dt);
  render();
  expect(frame.emitterCount).toBe(1);
});

test("a zone restart discards queued and in-flight lights and restores the script light budget", () => {
  class DeferredScriptRuntime extends MemoryScriptRuntime {
    finish?: () => void;

    override run(source: string, emit: (event: ScriptEvent) => void): void {
      this.finish = () => super.run(source, emit);
    }
  }
  const runtime = new DeferredScriptRuntime({ full: Array(MAX_SCRIPT_LIGHTS).fill(light), flare: [flare] });
  const { zone, commands, frame, render } = setup(runtime);
  commands.run("full", () => {});
  runtime.finish?.();
  commands.run("flare", () => {});
  commands.reset();
  zone.restart();
  runtime.finish?.();
  zone.simulate(dt);
  render();
  expect(frame.emitterCount).toBe(0);
  expect(zone.flares.count).toBe(0);
  commands.run("full", () => {});
  runtime.finish?.();
  zone.simulate(dt);
  render();
  expect(frame.emitterCount).toBe(MAX_SCRIPT_LIGHTS);
});

const materials = new Map([["air", 0], ["stone", 1], ["iron", 7]]);
const spawn = { type: "spawn", kind: "firefly", count: 10, x: null, y: 5 };
const dig = { type: "dig", x: 5, y: 11, radius: 1 };
const fill = { type: "fill", x: 4, y: 4, width: 2, height: 2, material: "iron" };
const update = { type: "material", name: "stone", color: "red", glow: "#000066" };
const sky = { type: "sky", color: "#33aa00" };
const speed = { type: "speed", value: 0.25 };
const teleport = { type: "teleport", x: 8, y: 8 };
const preset = { type: "preset", value: "high" };
const bounce = { type: "bounce", value: false };
const view = { type: "view", value: "cascade" };
const validateWorld = (batch: unknown) => validateScriptBatch(batch, 240, 120, BLOCK_SIZE, 0, materials);

test.each([
  [{ ...dig, x: Number.MAX_VALUE }, "конечным числом"],
  [{ ...dig, radius: Number.MAX_VALUE }, "конечным числом"],
  [{ ...fill, width: Number.MAX_VALUE }, "конечным числом"],
  [{ ...light, radius: Number.MAX_VALUE }, "конечным числом"],
  [{ ...fill, width: 1e200, height: 1e200 }, "16384"],
  [{ ...fill, height: Number.MIN_VALUE }, "ненулевой размер"],
  [{ ...dig, radius: Number.MIN_VALUE }, "ненулевой размер"],
])("rejects invalid geometry after conversion and rounding", (command, error) => {
  expect(() => validateWorld([command])).toThrow(error);
});

test("only a valid clear discards older terrain edits, even when the queue is full", () => {
  const runtime = new MemoryScriptRuntime({ edit: [fill], invalid: [clear, light, { ...fill, height: Number.MIN_VALUE }],
    replace: [clear, dig] });
  const applied: ScriptCommand[] = [];
  const commands = new ApplyScriptCommands(runtime, 240, 120, BLOCK_SIZE, (command) => applied.push(command), materials);
  const events: string[] = [];
  const run = (source: string) => commands.run(source, ({ type }) => events.push(type));
  run("edit");
  run("invalid");
  commands.beginStep();
  expect(applied).toEqual(validateWorld([fill]).commands);
  applied.length = 0;
  events.length = 0;

  for (let i = 0; i < 5; i++) run("edit");
  expect(events).toEqual(["complete", "complete", "complete", "complete", "error"]);
  run("replace");
  commands.beginStep();
  expect(applied).toEqual(validateWorld([clear, dig]).commands);
});

test("Stop drops pending work and retains the budget of lights already in the world", () => {
  const runtime = new MemoryScriptRuntime({ full: Array(MAX_SCRIPT_LIGHTS).fill(light), replace: [clear, light],
    another: [light] });
  const { zone, commands, frame, render } = setup(runtime);
  const events: string[] = [];
  const run = (source: string) => commands.run(source, ({ type }) => events.push(type));
  run("full");
  zone.simulate(dt);
  run("replace");
  expect(commands.hasPending).toBe(true);
  commands.interrupt();
  expect(commands.hasPending).toBe(false);
  run("another");
  zone.simulate(dt);
  render();
  expect(frame.emitterCount).toBe(MAX_SCRIPT_LIGHTS);
  expect(events).toEqual(["complete", "complete", "error"]);
});

test("validates each world and control command in scene units", () => {
  expect(validateWorld([spawn, dig, fill, update, sky, speed, teleport, preset, bounce, view]).commands).toMatchObject([
    { type: "spawn", kind: "firefly", count: 10, x: null, y: 40 },
    { type: "dig", x: 40, y: 88, radius: 8 },
    { type: "fill", x: 32, y: 32, width: 16, height: 16, material: 7 },
    { type: "material", material: 1, color: { r: 1, g: 0, b: 0 }, glow: { b: expect.any(Number) } },
    { type: "sky", color: { r: expect.any(Number), g: expect.any(Number), b: 0 } },
    speed, { type: "teleport", x: 64, y: 64 }, preset, bounce, view,
  ]);
});

test.each([
  [{ ...spawn, kind: "bird" }, "firefly"],
  [{ ...spawn, count: 0 }, "положительным целым"],
  [{ ...spawn, count: 1.5 }, "положительным целым"],
  [{ ...spawn, x: Infinity }, "конечным числом"],
  [{ ...dig, radius: -1 }, "r > 0"],
  [{ ...fill, height: 0 }, "h > 0"],
  [{ ...fill, material: "violet" }, "Неизвестный материал"],
  [{ ...update, name: "unknown" }, "Неизвестный материал"],
  [{ ...update, glow: 4 }, "Цвет"],
  [{ ...sky, color: "transparent" }, "Цвет"],
  [{ ...speed, value: 0.24 }, "от 0.25 до 2"],
  [{ ...speed, value: 2.1 }, "от 0.25 до 2"],
  [{ ...teleport, x: NaN }, "конечным числом"],
  [{ ...preset, value: "__proto__" }, "Пресет"],
  [{ ...bounce, value: "False" }, "True или False"],
  [{ ...view, value: "other" }, "gi.view"],
])("rejects invalid world and control commands", (command, error) => {
  expect(() => validateWorld([command])).toThrow(error);
});

test("counts spawned objects along with commands and caps terrain edits per batch", () => {
  expect(() => validateWorld([{ ...spawn, count: 499 }])).not.toThrow();
  expect(() => validateWorld([{ ...spawn, count: 500 }])).toThrow("500");
  expect(() => validateWorld([{ ...spawn, count: 499 }, flare])).toThrow("500");
  expect(() => validateWorld([{ ...dig, radius: 8.1 }])).toThrow("16384");
  expect(() => validateWorld([{ ...fill, width: 17, height: 16 }])).toThrow("16384");
  expect(() => validateWorld([{ ...fill, width: 16, height: 16 }])).not.toThrow();
  expect(() => validateWorld([{ ...fill, width: 16, height: 16 }, dig])).toThrow("16384");
});

test("queues world, palette, sky and game updates together and rejects an invalid batch atomically", () => {
  const runtime = new MemoryScriptRuntime({
    accepted: [dig, fill, spawn, update, sky, speed],
    rejected: [update, { ...fill, width: 1000 }],
  });
  const expected = validateWorld([dig, fill, spawn, update, sky, speed]).commands;
  const { zone, frame, render } = setup(runtime);
  const fake = { material: null as unknown, sky: null as unknown, speed: 1 };
  const commands = new ApplyScriptCommands(runtime, 240, 120, BLOCK_SIZE, (command) => {
    switch (command.type) {
      case "material": fake.material = command; break;
      case "sky": fake.sky = command.color; break;
      case "speed": fake.speed = command.value; break;
      default: zone.applyScriptCommand(command);
    }
  }, materials);
  zone.beginScriptStep = commands.beginStep;
  zone.world.clearDirty();
  const events: ScriptEvent[] = [];
  commands.run("accepted", (event) => events.push(event));
  commands.run("rejected", (event) => events.push(event));
  expect(zone.world.dirty).toBeNull();
  expect(fake.speed).toBe(1);
  zone.simulate(dt);
  render();
  expect(zone.world.pixels[88 * 240 + 40]).toBe(0);
  expect(zone.world.pixels[32 * 240 + 32]).toBe(7);
  expect(zone.world.dirty).toMatchObject({ left: 32, top: 32, right: 48, bottom: 96 });
  expect(frame.emitterCount).toBe(10);
  expect(frame.droppedEmitters).toBe(0);
  expect(fake).toEqual({ material: expected[3], sky: expected[4].type === "sky" && expected[4].color, speed: 0.25 });
  expect(events.map(({ type }) => type)).toEqual(["complete", "error"]);
});
