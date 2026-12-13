export interface DirtyRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export class PixelWorld {
  readonly pixels: Uint8Array;
  private readonly changed = { left: 0, top: 0, right: 0, bottom: 0 };
  private initialPixels?: Uint8Array;
  private temporaryOwners?: Uint8Array;
  private temporaryLayers = 0;

  constructor(readonly width: number, readonly height: number) {
    this.pixels = new Uint8Array(width * height);
    this.clearDirty();
  }

  /** Half-open bounds, reused until the upload consumes them. */
  get dirty(): DirtyRect | null {
    return this.changed.left < this.changed.right ? this.changed : null;
  }

  clearDirty(): void {
    this.changed.left = this.width;
    this.changed.top = this.height;
    this.changed.right = 0;
    this.changed.bottom = 0;
  }

  captureInitialPixels(): void {
    this.initialPixels ??= this.pixels.slice();
  }

  restoreInitialPixels(): void {
    if (!this.initialPixels) throw new Error("Initial world pixels have not been captured");
    this.pixels.set(this.initialPixels);
    this.temporaryOwners?.fill(0);
    this.changed.left = this.changed.top = 0;
    this.changed.right = this.width;
    this.changed.bottom = this.height;
  }

  restoreInitialRect(x: number, y: number, width: number, height: number): void {
    if (!this.initialPixels) throw new Error("Initial world pixels have not been captured");
    const left = Math.max(0, Math.floor(x));
    const top = Math.max(0, Math.floor(y));
    const right = Math.min(this.width, Math.ceil(x + width));
    const bottom = Math.min(this.height, Math.ceil(y + height));
    for (let py = top; py < bottom; py++) {
      for (let px = left; px < right; px++) this.write(px, py, this.initialPixels[py * this.width + px]);
    }
  }

  createTemporaryLayer(): number {
    if (this.temporaryLayers === 255) throw new RangeError("Too many temporary pixel layers");
    this.temporaryOwners ??= new Uint8Array(this.pixels.length);
    return ++this.temporaryLayers;
  }

  paintTemporary(x: number, y: number, material: number, layer: number): void {
    this.write(x, y, material);
    this.temporaryOwners![y * this.width + x] = layer;
  }

  ownsTemporary(offset: number, layer: number): boolean {
    return this.temporaryOwners?.[offset] === layer;
  }

  paint(x: number, y: number, radius: number, material: number): void {
    this.stamp(x, y, x, y, radius, material);
  }

  erase(x: number, y: number, radius: number): void {
    this.paint(x, y, radius, 0);
  }

  stroke(fromX: number, fromY: number, toX: number, toY: number, radius: number, material: number): void {
    this.stamp(fromX, fromY, toX, toY, radius, material);
  }

  fillRect(x: number, y: number, width: number, height: number, material: number): void {
    const left = Math.max(0, Math.floor(x));
    const top = Math.max(0, Math.floor(y));
    const right = Math.min(this.width, Math.ceil(x + width));
    const bottom = Math.min(this.height, Math.ceil(y + height));
    for (let py = top; py < bottom; py++) {
      for (let px = left; px < right; px++) this.write(px, py, material);
    }
  }

  private stamp(ax: number, ay: number, bx: number, by: number, radius: number, material: number): void {
    const left = Math.max(0, Math.floor(Math.min(ax, bx) - radius));
    const right = Math.min(this.width, Math.ceil(Math.max(ax, bx) + radius));
    const top = Math.max(0, Math.floor(Math.min(ay, by) - radius));
    const bottom = Math.min(this.height, Math.ceil(Math.max(ay, by) + radius));
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const radiusSquared = radius * radius;
    for (let y = top; y < bottom; y++) {
      const oy = y + 0.5 - ay;
      for (let x = left; x < right; x++) {
        const ox = x + 0.5 - ax;
        const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, (ox * dx + oy * dy) / lengthSquared));
        const ex = ox - t * dx;
        const ey = oy - t * dy;
        if (ex * ex + ey * ey <= radiusSquared) this.write(x, y, material);
      }
    }
  }

  private write(x: number, y: number, material: number): void {
    const index = y * this.width + x;
    // A permanent write replaces the temporary pixel even when the material ID matches.
    if (this.temporaryOwners) this.temporaryOwners[index] = 0;
    if (this.pixels[index] === material) return;
    this.pixels[index] = material;
    this.changed.left = Math.min(this.changed.left, x);
    this.changed.top = Math.min(this.changed.top, y);
    this.changed.right = Math.max(this.changed.right, x + 1);
    this.changed.bottom = Math.max(this.changed.bottom, y + 1);
  }
}
