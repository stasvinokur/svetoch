import type { RenderFrame } from "../dto/render-frame";

export type RendererState = "active" | "suspended" | "failed";
export type RendererStateListener = (state: RendererState) => void;

export interface Renderer {
  render(frame: RenderFrame, timeMs?: number): void;
  resize(width: number, height: number): void;
  onStateChange(listener: RendererStateListener): () => void;
}
