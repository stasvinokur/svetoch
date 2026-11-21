import type { Environment } from "@domain/engine/lighting/environment";
import type { CameraView } from "@domain/engine/world/camera";

export class RenderFrame implements CameraView {
  cameraX = 0;
  cameraY = 0;
  cameraPixelX = 0;
  cameraPixelY = 0;
  zoneX = 0;
  zoneY = 0;
  bounceEnabled = true;
  lightRevision = 0;
  sceneTime = 0;
  environment?: Environment;
  probeX = NaN;
  probeY = NaN;

  readonly probePoints: Float32Array;
  readonly probeIndices: Uint8Array;
  probeCount = 0;

  readonly spriteX: Float32Array;
  readonly spriteY: Float32Array;
  readonly spriteWidth: Float32Array;
  readonly spriteHeight: Float32Array;
  readonly spriteColor: Uint32Array;
  readonly spriteFlags: Uint32Array;
  spriteCount = 0;
  droppedSprites = 0;

  readonly emitterX: Float32Array;
  readonly emitterY: Float32Array;
  readonly emitterRadius: Float32Array;
  readonly emitterR: Float32Array;
  readonly emitterG: Float32Array;
  readonly emitterB: Float32Array;
  readonly emitterPower: Float32Array;
  readonly emitterVisibleDisk: Uint8Array;
  emitterCount = 0;
  droppedEmitters = 0;

  constructor(spriteCapacity: number, emitterCapacity: number, probeCapacity = 0) {
    this.probePoints = new Float32Array(probeCapacity * 3);
    this.probeIndices = new Uint8Array(probeCapacity);
    this.spriteX = new Float32Array(spriteCapacity);
    this.spriteY = new Float32Array(spriteCapacity);
    this.spriteWidth = new Float32Array(spriteCapacity);
    this.spriteHeight = new Float32Array(spriteCapacity);
    this.spriteColor = new Uint32Array(spriteCapacity);
    this.spriteFlags = new Uint32Array(spriteCapacity);

    this.emitterX = new Float32Array(emitterCapacity);
    this.emitterY = new Float32Array(emitterCapacity);
    this.emitterRadius = new Float32Array(emitterCapacity);
    this.emitterR = new Float32Array(emitterCapacity);
    this.emitterG = new Float32Array(emitterCapacity);
    this.emitterB = new Float32Array(emitterCapacity);
    this.emitterPower = new Float32Array(emitterCapacity);
    this.emitterVisibleDisk = new Uint8Array(emitterCapacity);
  }

  clear(): void {
    this.cameraX = 0;
    this.cameraY = 0;
    this.cameraPixelX = 0;
    this.cameraPixelY = 0;
    this.zoneX = 0;
    this.zoneY = 0;
    this.bounceEnabled = true;
    this.lightRevision = 0;
    this.sceneTime = 0;
    this.environment = undefined;
    this.probeX = this.probeY = NaN;
    this.probeCount = 0;
    this.spriteCount = 0;
    this.emitterCount = 0;
    this.droppedSprites = 0;
    this.droppedEmitters = 0;
  }

  setCamera(previousX: number, previousY: number, x: number, y: number, alpha: number): void {
    this.cameraX = previousX + (x - previousX) * alpha;
    this.cameraY = previousY + (y - previousY) * alpha;
    this.cameraPixelX = Math.floor(this.cameraX);
    this.cameraPixelY = Math.floor(this.cameraY);
  }

  addProbe(index: number, x: number, y: number, radius: number): void {
    if (this.probeCount === this.probeIndices.length) return;
    const slot = this.probeCount++;
    this.probeIndices[slot] = index;
    this.probePoints[slot * 3] = x;
    this.probePoints[slot * 3 + 1] = y;
    this.probePoints[slot * 3 + 2] = radius;
  }

  /** World-space top-left position and packed 0xRRGGBBAA color. */
  addSprite(x: number, y: number, width: number, height: number, color: number, flags = 0): void {
    if (this.spriteCount === this.spriteX.length) {
      this.droppedSprites++;
      return;
    }

    const index = this.spriteCount++;
    this.spriteX[index] = x;
    this.spriteY[index] = y;
    this.spriteWidth[index] = width;
    this.spriteHeight[index] = height;
    this.spriteColor[index] = color;
    this.spriteFlags[index] = flags;
  }

  addEmitter(x: number, y: number, radius: number, r: number, g: number, b: number, power: number,
             visibleDisk = false): void {
    if (this.emitterCount === this.emitterX.length) {
      this.droppedEmitters++;
      return;
    }

    const index = this.emitterCount++;
    this.emitterX[index] = x;
    this.emitterY[index] = y;
    this.emitterRadius[index] = radius;
    this.emitterR[index] = r;
    this.emitterG[index] = g;
    this.emitterB[index] = b;
    this.emitterPower[index] = power;
    this.emitterVisibleDisk[index] = Number(visibleDisk);
  }
}
