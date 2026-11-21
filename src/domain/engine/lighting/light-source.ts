import type { LinearColor } from "./color";

export class LightSource {
  constructor(
    public x: number,
    public y: number,
    public radius: number,
    public color: LinearColor,
    public power: number,
  ) {}
}
