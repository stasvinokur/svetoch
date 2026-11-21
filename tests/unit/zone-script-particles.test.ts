import { expect, test } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { ZoneScriptLights } from "@app/game/zone-scripting";

test("expired sparks leave the draw queue empty and their slots can be reused", () => {
  const lights = new ZoneScriptLights(1);
  const frame = new RenderFrame(0, lights.particleCapacity);
  lights.spawn("spark", lights.particleCapacity, 300, 240, 0);
  lights.drawParticles(frame);
  expect(frame.emitterCount).toBe(lights.particleCapacity);

  frame.clear();
  frame.sceneTime = 3;
  lights.drawParticles(frame);
  expect(frame.emitterCount).toBe(0);
  expect(lights).toHaveProperty("firstParticle", -1);
  expect(lights).toHaveProperty("particleCount", 0);

  lights.spawn("spark", lights.particleCapacity, 300, 240, 3);
  lights.drawParticles(frame);
  expect(frame.emitterCount).toBe(lights.particleCapacity);
});

test("spawning reclaims expired slots before evicting the oldest live particle", () => {
  const lights = new ZoneScriptLights(1);
  const frame = new RenderFrame(0, lights.particleCapacity);
  lights.spawn("firefly", 1, 100, 240, 0);
  lights.spawn("spark", 1, 300, 240, 0);
  lights.spawn("firefly", lights.particleCapacity - 2, 300, 240, 0);

  frame.sceneTime = 3;
  lights.spawn("firefly", 1, 500, 240, 3);
  lights.drawParticles(frame);
  expect(frame.emitterCount).toBe(lights.particleCapacity);
  expect(frame.emitterX[0]).toBeLessThan(175);
  expect(frame.emitterX[frame.emitterCount - 1]).toBeGreaterThan(425);

  frame.clear();
  frame.sceneTime = 3;
  lights.spawn("firefly", 1, 650, 240, 3);
  lights.drawParticles(frame);
  expect(frame.emitterCount).toBe(lights.particleCapacity);
  expect(Math.min(...frame.emitterX)).toBeGreaterThan(175);
  expect(frame.emitterX[frame.emitterCount - 1]).toBeGreaterThan(575);
});
