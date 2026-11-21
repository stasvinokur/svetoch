import type { LinearColor } from "../lighting/color";

export class ScriptLights {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly radius: Float32Array;
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  readonly power: Float32Array;
  count = 0;

  constructor(capacity: number) {
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.radius = new Float32Array(capacity);
    this.r = new Float32Array(capacity);
    this.g = new Float32Array(capacity);
    this.b = new Float32Array(capacity);
    this.power = new Float32Array(capacity);
  }

  add(x: number, y: number, radius: number, color: LinearColor, power: number): void {
    if (this.count === this.x.length) return;
    const i = this.count++;
    this.x[i] = x;
    this.y[i] = y;
    this.radius[i] = radius;
    this.r[i] = color.r;
    this.g[i] = color.g;
    this.b[i] = color.b;
    this.power[i] = power;
  }

  clear(): void {
    this.count = 0;
  }
}
