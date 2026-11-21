import { expect, test } from "vitest";
import { MAX_VOICES, VoicePool } from "@infra/webaudio/voice-pool";

test("drops overflow across sustaining and transient effects and reuses expired slots", () => {
  const pool = new VoicePool();
  for (let i = 0; i < 8; i++) expect(pool.take(40, Infinity)).toBe(i);
  for (let i = 8; i < 24; i++) expect(pool.take(40, 40.5)).toBe(i);
  expect(MAX_VOICES).toBe(24);
  expect(pool.take(40.49, 41)).toBe(-1);
  expect(pool.take(40.5, 41)).toBe(8);
  expect(pool.take(40.5, 41)).toBe(9);

  pool.release(3, 40.71);
  expect(pool.take(40.7, 41)).toBe(10);
  expect(pool.take(40.72, 41)).toBe(3);
});
