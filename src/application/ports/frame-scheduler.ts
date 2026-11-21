export type FrameCallback = (timeMs: number) => void;
export type PauseCallback = (paused: boolean) => void;

export interface FrameScheduler {
  /** Reports the initial pause state, then reports changes while running. */
  start(onFrame: FrameCallback, onPauseChange: PauseCallback): void;
  stop(): void;
}
