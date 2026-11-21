import { expect, test } from "vitest";
import { Camera, LIGHTING_HEIGHT, LIGHTING_WIDTH, VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";

function cameraView() {
  return { cameraX: 0, cameraY: 0, cameraPixelX: 0, cameraPixelY: 0, zoneX: 0, zoneY: 0 };
}

test("interpolates the camera, floors render pixels and snaps the lighting origin", () => {
  const camera = new Camera(1600, 900);
  const view = cameraView();
  camera.move(32.5, 31.75);
  camera.writeView(view, 0.5);
  expect(view).toEqual({ cameraX: 16.25, cameraY: 15.875, cameraPixelX: 16, cameraPixelY: 15, zoneX: -32, zoneY: -48 });
  camera.writeView(view, 1);
  expect(view).toEqual({ cameraX: 32.5, cameraY: 31.75, cameraPixelX: 32, cameraPixelY: 31, zoneX: -16, zoneY: -32 });
});

test("retains 48 pixels of lighting margin on every side, including at world edges", () => {
  const camera = new Camera(1600, 900);
  const view = cameraView();
  for (const dx of [0, 15.999, 0.001, 320, 9000, -9000]) {
    camera.move(dx, dx);
    camera.writeView(view, 1);
    expect(view.zoneX % 16).toBeCloseTo(0);
    expect(view.zoneY % 16).toBeCloseTo(0);
    expect(view.cameraX - view.zoneX).toBeGreaterThanOrEqual(48);
    expect(view.cameraY - view.zoneY).toBeGreaterThanOrEqual(48);
    expect(view.zoneX + LIGHTING_WIDTH - (view.cameraX + VIEW_WIDTH)).toBeGreaterThanOrEqual(48);
    expect(view.zoneY + LIGHTING_HEIGHT - (view.cameraY + VIEW_HEIGHT)).toBeGreaterThanOrEqual(48);
  }
  expect(view).toEqual({ cameraX: 0, cameraY: 0, cameraPixelX: 0, cameraPixelY: 0, zoneX: -48, zoneY: -48 });
});
