import { expect, test } from "vitest";
import { CreditsProgress } from "@app/game/credits-progress";

test("the cliff starts the roll and simulation time alone cannot finish it", () => {
  const credits = new CreditsProgress(40);
  credits.step(60, false);
  expect(credits.phase).toBe("waiting");
  credits.step(1 / 60, true);
  credits.step(60, false);
  expect(credits.phase).toBe("rolling");

  expect(credits.scroll(40, 0, 1_000, false, true)).toBe(1_000);
  expect(credits.phase).toBe("rolling");
  credits.scroll(1 / 60, 1_000, 1_000, false, true);
  expect(credits.phase).toBe("thanks");
});

test.each([0, 1])("fitting credits finish after a full duration of active reading time (end %i)", (end) => {
  const credits = new CreditsProgress(5);
  credits.step(0, true);
  credits.scroll(2, end, end, false, true);
  credits.scroll(60, end, end, true, true);
  credits.scroll(2.5, end, end, false, true); // Two seconds of grace after reading.
  credits.scroll(2, end, end, false, true);
  expect(credits.phase).toBe("rolling");
  credits.scroll(0.5, end, end, false, true);
  expect(credits.phase).toBe("thanks");

  credits.reset();
  credits.step(0, true);
  credits.scroll(60, 0, end, false, false);
  credits.scroll(1, 0, end, false, true);
  expect(credits.phase).toBe("rolling");
});

test("a zero range before layout does not skip a scrollable roll", () => {
  const credits = new CreditsProgress(10);
  credits.step(0, true);
  credits.scroll(1 / 60, 0, 0, false, true);
  expect(credits.scroll(1, 0, 500, false, true)).toBe(50);
  expect(credits.phase).toBe("rolling");
});

test("manual scrolling keeps the roll at the reader's position until idle", () => {
  const credits = new CreditsProgress(40);
  credits.step(1 / 60, true);
  credits.pauseScroll();
  expect(credits.scroll(1, 200, 1_000, false, true)).toBe(200);
  expect(credits.scroll(1, 300, 1_000, false, true)).toBe(300);
  expect(credits.scroll(1, 300, 1_000, false, true)).toBe(325);

  for (let i = 0; i < 60; i++) {
    expect(credits.scroll(1, 1_000, 1_000, true, true)).toBe(1_000);
  }
  expect(credits.scroll(1, 1_000, 1_000, false, true)).toBe(1_000);
  expect(credits.phase).toBe("rolling");
  credits.scroll(1, 1_000, 1_000, false, true);
  credits.scroll(1 / 60, 1_000, 1_000, false, true);
  expect(credits.phase).toBe("thanks");
});

test("reduced motion leaves scrolling manual and the end still completes the roll", () => {
  const credits = new CreditsProgress(40);
  credits.step(1 / 60, true);
  expect(credits.scroll(60, 700, 1_000, false, false)).toBe(700);
  expect(credits.phase).toBe("rolling");
  credits.scroll(1 / 60, 1_000, 1_000, false, false);
  expect(credits.phase).toBe("thanks");
});
