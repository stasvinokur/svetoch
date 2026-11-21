import type { RenderFrame } from "../dto/render-frame";
import { hsv } from "@domain/engine/lighting/color";

export const XRAY_LIGHT_COUNT = 100;
const COLORS = Array.from({ length: XRAY_LIGHT_COUNT }, (_, i) => hsv(i * 360 / XRAY_LIGHT_COUNT, 0.8, 1));

export function drawXRayLights(frame: RenderFrame, x: number, y: number): void {
  for (let i = 0; i < XRAY_LIGHT_COUNT; i++) {
    const angle = i * 0.666 + frame.sceneTime * 0.34;
    const radius = 28 + i * 0.69 + 4 * Math.sin(frame.sceneTime * 2 + i);
    const { r, g, b } = COLORS[i];
    frame.addEmitter(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius * 0.66, 3, r, g, b, 3, true);
  }
}
