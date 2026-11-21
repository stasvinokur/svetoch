import { expect, test } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";

test("stores sprite and emitter components in fixed-capacity arrays and counts dropped entries", () => {
  const frame = new RenderFrame(1, 1);
  frame.setCamera(2, 4, 12, 24, 0.5);
  frame.addSprite(1, 2, 3, 4, 0xff8020ff, 0x80000000);
  frame.addSprite(9, 9, 9, 9, 0);
  frame.addEmitter(5, 6, 7, 0.25, 0.5, 1, 8);
  frame.addEmitter(9, 9, 9, 0, 0, 0, 0);
  frame.addEmitter(9, 9, 9, 0, 0, 0, 0);

  expect([frame.cameraX, frame.cameraY]).toEqual([7, 14]);
  expect([frame.spriteCount, frame.droppedSprites]).toEqual([1, 1]);
  expect([frame.emitterCount, frame.droppedEmitters]).toEqual([1, 2]);
  expect(frame.spriteX).toEqual(new Float32Array([1]));
  expect(frame.spriteY).toEqual(new Float32Array([2]));
  expect(frame.spriteWidth).toEqual(new Float32Array([3]));
  expect(frame.spriteHeight).toEqual(new Float32Array([4]));
  expect(frame.spriteColor).toEqual(new Uint32Array([0xff8020ff]));
  expect(frame.spriteFlags).toEqual(new Uint32Array([0x80000000]));
  expect([frame.emitterX[0], frame.emitterY[0], frame.emitterRadius[0]]).toEqual([5, 6, 7]);
  expect([frame.emitterR[0], frame.emitterG[0], frame.emitterB[0], frame.emitterPower[0]]).toEqual([0.25, 0.5, 1, 8]);
});

test("clears counters without replacing or growing any backing arrays", () => {
  const frame = new RenderFrame(1, 1, 1);
  const arrays = Object.entries(frame).filter(([, value]) => ArrayBuffer.isView(value));
  frame.addProbe(3, 12, 32, 4);
  frame.addProbe(4, 8, 24, 5);
  expect(frame.probeCount).toBe(1);
  expect([...frame.probePoints]).toEqual([12, 32, 4]);
  expect(frame.probeIndices[0]).toBe(3);
  frame.addSprite(1, 2, 3, 4, 0xffffffff, 15);
  frame.addSprite(0, 0, 0, 0, 0);
  frame.addEmitter(1, 2, 3, 1, 0, 0, 2, true);
  expect(frame.emitterVisibleDisk[0]).toBe(1);
  frame.addEmitter(0, 0, 0, 0, 0, 0, 0);

  frame.clear();
  expect(frame.probeCount).toBe(0);
  expect([frame.spriteCount, frame.droppedSprites, frame.emitterCount, frame.droppedEmitters]).toEqual([0, 0, 0, 0]);
  frame.addSprite(7, 8, 9, 10, 0x12345678);
  frame.addEmitter(11, 12, 13, 0, 0, 1, 5);
  expect(frame.spriteX[0]).toBe(7);
  expect(frame.spriteFlags[0]).toBe(0);
  expect(frame.emitterX[0]).toBe(11);
  expect(frame.emitterVisibleDisk[0]).toBe(0);

  for (const [name, array] of arrays) {
    expect(Reflect.get(frame, name)).toBe(array);
    expect(array.length).toBe(name === "probePoints" ? 3 : 1);
  }
});
