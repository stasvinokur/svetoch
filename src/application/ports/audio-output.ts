import type { AudioCues } from "../dto/audio-cues";

export type MusicTrack = "cave" | "dawn";

export interface AudioMood {
  readonly cutoffHz: number;
  readonly reverbMix: number;
  readonly musicGain: number;
  readonly effectsGain: number;
  readonly transitionSeconds: number;
}

export interface AudioOutput {
  /** Request startup in a trusted user gesture. Loading may finish asynchronously. */
  start(): void;
  setTrack(track: MusicTrack): void;
  setMood(mood: AudioMood): void;
  /** Consume the reused batch synchronously. */
  playCues(cues: AudioCues): void;
  setMuted(muted: boolean): void;
  setVolume(volume: number): void;
  pause(): void;
  resume(): void;
}
