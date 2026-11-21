export interface Clock {
  /** Returns the current clock reading in milliseconds. */
  now(): number;
}
