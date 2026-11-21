import { expect, test } from "vitest";
import { buildScriptSnapshot } from "@app/game/build-script-snapshot";
import { PixelWorld } from "@domain/engine/world/pixel-world";

function readings() {
  const world = new PixelWorld(32, 32);
  world.fillRect(8, 2, 1, 1, 7);
  world.fillRect(9, 11, 1, 1, 7);
  world.fillRect(8, 12, 1, 1, 7);
  world.fillRect(8, 24, 1, 1, 7);
  return {
    version: "0.6.0", world, lava: 7, player: { x: 8.5, y: 9 },
    cameraX: 16, cameraY: 8, cursorX: 0.25, cursorY: 0.5, speed: 0.5, frameP50: 20,
    passesMs: { "P2 emission": 100, "P3 seed": 1, "P4 jump": 2, "P5 distance": 1,
      "P6 trace": 3, "P7 merge": 0.5, "P8 mean": 0.5, "P9 light": 200 },
    gi: { preset: "high", format: "RGBA16F", emitters: 3, bounce: false, view: "cascade" } as const,
  };
}

test("builds a block-space snapshot with the first lava pixel below the player and the RC total", () => {
  const state = readings();
  expect(buildScriptSnapshot(state)).toEqual({
    version: state.version, player: { x: 8.5 / 8, y: 9 / 8 }, cursor: { x: 22, y: 23.5 },
    cam: { x: 2, y: 1 }, lavaY: 1.5, speed: 0.5,
    gi: { ...state.gi, rc_ms: 8, fps: 50 },
  });
  state.world.fillRect(8, 12, 1, 1, 0);
  expect(buildScriptSnapshot(state).lavaY).toBe(3);
});

test("returns null for missing or invalid measurements and lava outside the column", () => {
  const state = readings();
  expect(buildScriptSnapshot({ ...state, lava: undefined }).lavaY).toBeNull();
  const snapshot = buildScriptSnapshot({ ...state, player: { x: 32, y: 1 }, cursorX: -1, frameP50: 0,
    passesMs: { ...state.passesMs, "P4 jump": null } });
  expect(snapshot).toMatchObject({ lavaY: null, cursor: null, gi: { rc_ms: null, fps: null } });
  expect(buildScriptSnapshot({ ...state, passesMs: { "P3 seed": 1 } }).gi.rc_ms).toBeNull();
});
