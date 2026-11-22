import { expect, test } from "vitest";
import { GameSession } from "@app/engine/game-session";

function autoSession() {
  const session = new GameSession();
  session.handle("quality-auto");
  return session;
}

test("closing a menu during context loss keeps sound and simulation paused until restoration", () => {
  const session = autoSession();
  session.handle("menu-opened");
  expect(session).toMatchObject({ simulation: false, sound: false, quality: false, render: true });
  session.handle("context-lost");
  expect(session.handle("menu-closed")).toBe(false);
  expect(session).toMatchObject({ simulation: false, sound: false, quality: false, render: false });
  expect(session.handle("context-restored")).toBe(true);
  expect(session).toMatchObject({ simulation: true, sound: true, quality: true });
});

test("restoration leaves an open menu in control of simulation and audio", () => {
  const session = autoSession();
  session.handle("context-lost");
  session.handle("menu-opened");
  expect(session.handle("context-restored")).toBe(false);
  expect(session).toMatchObject({ simulation: false, sound: false, quality: false, render: true });
  expect(session.handle("menu-closed")).toBe(true);
});

test("F1 freezes only quality and starts a fresh window once on close", () => {
  const session = autoSession();
  expect(session.handle("xray-opened")).toBe(false);
  expect(session).toMatchObject({ simulation: true, sound: true, quality: false, render: true });
  expect(session.handle("xray-closed")).toBe(true);
  expect(session.handle("xray-closed")).toBe(false);
});

test("a hidden tab and an open console each keep quality frozen", () => {
  const session = autoSession();
  session.handle("console-opened");
  expect(session).toMatchObject({ simulation: true, sound: true, quality: false, gameInput: false });
  session.handle("tab-hidden");
  expect(session).toMatchObject({ simulation: false, sound: false, quality: false, render: false });
  expect(session.handle("tab-visible")).toBe(false);
  expect(session).toMatchObject({ simulation: true, sound: true, quality: false });
  session.handle("tab-hidden");
  expect(session.handle("console-closed")).toBe(false);
  expect(session.handle("tab-visible")).toBe(true);
});

test("the title enables audio at the gesture and simulation once the game is ready", () => {
  const session = autoSession();
  session.handle("title-shown");
  expect(session).toMatchObject({ simulation: false, sound: false, quality: false, calibration: true, render: true });
  expect(session.handle("start-requested")).toBe(false);
  expect(session).toMatchObject({ simulation: false, sound: true, awaitingStart: true });
  expect(session.handle("title-dismissed")).toBe(true);
});

test.each(["title-shown", "menu-opened"] as const)("closing credits preserves the pause from %s", (source) => {
  const session = autoSession();
  session.handle(source);
  session.handle("credits-opened");
  expect(session.handle("credits-closed")).toBe(false);
  expect(session).toMatchObject({ simulation: false, sound: false, gameInput: false, render: true });
});

test("viewing credits from the game pauses it until the viewer is closed", () => {
  const session = autoSession();
  session.handle("credits-opened");
  expect(session).toMatchObject({ simulation: false, sound: false, gameInput: false, render: true });
  expect(session.handle("credits-closed")).toBe(true);
  expect(session).toMatchObject({ simulation: true, sound: true, gameInput: true });
});

test("the zone ending freezes quality while audio cues still step", () => {
  const session = autoSession();
  session.handle("zone-finished");
  expect(session).toMatchObject({ simulation: true, sound: true, quality: false });
  session.handle("zone-loading");
  expect(session).toMatchObject({ simulation: false, sound: false, quality: false, render: true });
  expect(session.handle("zone-started")).toBe(false);
  expect(session.handle("zone-load-ended")).toBe(true);
  session.handle("quality-fixed");
  expect(session.handle("zone-started")).toBe(false);
  expect(session).toMatchObject({ simulation: true, sound: true, quality: false });
});

test.each(["context-failed", "render-failed"] as const)("stops the session on %s", (event) => {
  const session = autoSession();
  session.handle(event);
  session.handle("tab-visible");
  expect(session).toMatchObject({ simulation: false, sound: false, quality: false, render: false });
});
