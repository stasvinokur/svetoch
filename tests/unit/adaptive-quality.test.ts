import { expect, test } from "vitest";
import { AdaptiveQuality } from "@app/engine/adaptive-quality";
import { GameSession, type SessionEvent } from "@app/engine/game-session";
import type { QualityStep } from "@app/engine/quality-policy";

test.each([
  ["xray-opened", "xray-closed"], ["console-opened", "console-closed"], ["menu-opened", "menu-closed"],
] as const)("starts fresh after %s", (opened, closed) => {
  const session = new GameSession();
  session.handle("quality-auto");
  const quality = new AdaptiveQuality(1, -3000);
  const steps: QualityStep[] = [];
  const capture = (step: QualityStep) => { steps.push(step); return true; };
  function tick(time: number, event?: SessionEvent) {
    if (event && session.handle(event)) quality.startWindow(time);
    if (session.quality) {
      quality.observe({ gpuP95: null, cpuP95: 2, frameP95: 24, rafP05: 20, rafP95: 24, rafP99: 25, refreshMs: 16.7, pacingK: 1 },
        time, { pixels: 100, nextPixels: 100, samples: {} }, capture);
    }
  }

  tick(0);
  tick(1000, opened);
  tick(8000);
  tick(10000, closed);
  tick(12499);
  tick(12500);
  tick(13999);
  expect(steps).toEqual([]);
  tick(14000);
  expect(steps).toEqual([2]);
});
