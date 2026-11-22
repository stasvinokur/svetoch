export type FrameCallback = (timeMs: number) => void;
export type PauseCallback = (paused: boolean) => void;

export interface FrameScheduler {
  /** Reports the initial pause state, then reports changes while running. */
  start(onFrame: FrameCallback, onPauseChange: PauseCallback): void;
  /** Delivers one frame for every k refresh callbacks, with k a positive integer. */
  setVsyncStride(k: number): void;
  stop(): void;
}
