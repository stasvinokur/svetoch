/** Fixed storage with nearest-rank percentiles and optional time-based eviction. */
export class PercentileWindow {
  private readonly values: Float64Array;
  private readonly times: Float64Array;
  private readonly sorted: Float64Array;
  private head = 0;
  private length = 0;
  private needsSort = true;

  constructor(capacity: number, private readonly windowMs = Infinity) {
    this.values = new Float64Array(capacity);
    this.times = new Float64Array(capacity);
    this.sorted = new Float64Array(capacity);
  }

  get count(): number { return this.length; }

  push(value: number, time: number): void {
    const index = (this.head + this.length) % this.values.length;
    this.values[index] = value;
    this.times[index] = time;
    if (this.length === this.values.length) this.head = (this.head + 1) % this.values.length;
    else this.length++;
    this.needsSort = true;
  }

  expire(time: number): void {
    while (this.length > 0 && time - this.times[this.head] > this.windowMs) {
      this.head = (this.head + 1) % this.values.length;
      this.length--;
      this.needsSort = true;
    }
  }

  clear(): void {
    this.head = this.length = 0;
    this.needsSort = true;
  }

  percentile(fraction: number): number | null {
    if (!this.length) return null;
    if (this.needsSort) {
      for (let i = 0; i < this.length; i++) this.sorted[i] = this.values[(this.head + i) % this.values.length];
      this.sorted.fill(Infinity, this.length);
      this.sorted.sort();
      this.needsSort = false;
    }
    return this.sorted[Math.max(0, Math.ceil(fraction * this.length) - 1)];
  }

  shareAbove(threshold: number): number | null {
    if (!this.length) return null;
    let above = 0;
    for (let i = 0; i < this.length; i++) {
      if (this.values[(this.head + i) % this.values.length] > threshold) above++;
    }
    return above / this.length;
  }

  countBelow(threshold: number): number {
    let below = 0;
    for (let i = 0; i < this.length; i++) {
      if (this.values[(this.head + i) % this.values.length] < threshold) below++;
    }
    return below;
  }

  countBetween(min: number, max: number): number {
    let count = 0;
    for (let i = 0; i < this.length; i++) {
      const value = this.values[(this.head + i) % this.values.length];
      if (value >= min && value <= max) count++;
    }
    return count;
  }
}
