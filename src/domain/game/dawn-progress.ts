import { createEnvironment } from "@domain/engine/lighting/environment";
import type { PixelWorld } from "@domain/engine/world/pixel-world";
import { SUNRISE_SECONDS, sunriseAt } from "./sunrise";

export class DawnProgress {
  readonly environment = createEnvironment();
  outdoors = false;
  private emergedAt = -1;

  constructor(private readonly world: PixelWorld, private readonly openAir: number) {
    this.reset();
  }

  reset(): void {
    this.outdoors = false;
    this.emergedAt = -1;
    sunriseAt(0, this.environment);
  }

  step(time: number, x: number, eyeY: number, tourEnd = 0): void {
    const col = Math.floor(x), row = Math.floor(eyeY);
    const material = col >= 0 && col < this.world.width && row >= 0 && row < this.world.height
      ? this.world.pixels[row * this.world.width + col] : 0;
    // Tree silhouettes occupy outdoor air without enclosing the player.
    this.outdoors = material === this.openAir || (this.emergedAt >= 0 && material !== 0);
    if (this.emergedAt < 0 && this.outdoors) this.emergedAt = time;
    if (this.emergedAt < 0) return;
    const elapsed = time - this.emergedAt;
    const sunrise = tourEnd <= 0 ? elapsed : time >= tourEnd ? SUNRISE_SECONDS
      : SUNRISE_SECONDS * elapsed / (tourEnd - this.emergedAt);
    sunriseAt(sunrise, this.environment);
  }
}
