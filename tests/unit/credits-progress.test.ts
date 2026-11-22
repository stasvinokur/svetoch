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
