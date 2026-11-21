export const VIEW_WIDTH = 640;
export const VIEW_HEIGHT = 360;
export const LIGHTING_WIDTH = 768;
export const LIGHTING_HEIGHT = 480;
export const LIGHTING_MARGIN = 48;
export const LIGHTING_SNAP = 16;

export interface CameraView {
  cameraX: number;
  cameraY: number;
  cameraPixelX: number;
  cameraPixelY: number;
  zoneX: number;
  zoneY: number;
}

export class Camera {
  x = 0;
  y = 0;
  private previousX = 0;
  private previousY = 0;

  constructor(private readonly worldWidth: number, private readonly worldHeight: number) {}

  move(dx: number, dy: number): void {
    this.previousX = this.x;
    this.previousY = this.y;
    this.x = Math.max(0, Math.min(Math.max(0, this.worldWidth - VIEW_WIDTH), this.x + dx));
    this.y = Math.max(0, Math.min(Math.max(0, this.worldHeight - VIEW_HEIGHT), this.y + dy));
  }

  snap(x: number, y: number): void {
    this.move(x - this.x, y - this.y);
    this.previousX = this.x;
    this.previousY = this.y;
  }

  writeView(view: CameraView, alpha: number): void {
    view.cameraX = this.previousX + (this.x - this.previousX) * alpha;
    view.cameraY = this.previousY + (this.y - this.previousY) * alpha;
    view.cameraPixelX = Math.floor(view.cameraX);
    view.cameraPixelY = Math.floor(view.cameraY);
    view.zoneX = Math.floor((view.cameraPixelX - LIGHTING_MARGIN) / LIGHTING_SNAP) * LIGHTING_SNAP;
    view.zoneY = Math.floor((view.cameraPixelY - LIGHTING_MARGIN) / LIGHTING_SNAP) * LIGHTING_SNAP;
  }
}
