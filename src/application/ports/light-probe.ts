export interface LightSample {
  readonly x: number;
  readonly y: number;
  readonly brightness: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly timeMs: number;
}

export interface LightProbe {
  /** Borrow the latest linear-light sample near a world-space point until the next render. */
  readLight(x: number, y: number): LightSample | null;
  /** Copy the latest incident samples by stable point index. Unmeasured points receive zero. */
  readPoints(destination: Float32Array, sceneTime: number): void;
}
