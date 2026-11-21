import { expect, test } from "vitest";
import { InputAction } from "@app/dto/input-state";
import { RenderFrame } from "@app/dto/render-frame";
import { ApplyScriptCommands } from "@app/engine/apply-script-commands";
import { ZoneScene } from "@app/game/zone-scene";
import type { InputSource } from "@app/ports/input-source";
import type { ScriptEvent, ScriptRuntime, ScriptRuntimeState } from "@app/ports/script-runtime";
import { hsv, kelvin } from "@domain/engine/lighting/color";
import { validateScriptBatch } from "@domain/engine/scripting/script-command";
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

test("applies accepted cells in FIFO order at the start of the next simulation step", () => {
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
