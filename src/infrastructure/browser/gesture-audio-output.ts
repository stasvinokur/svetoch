import { AudioCues } from "@app/dto/audio-cues";
import type { AudioMood, AudioOutput, MusicTrack } from "@app/ports/audio-output";
import { CRYSTAL_VOICES } from "@domain/game/crystals";
import { FLARE_LIMIT } from "@domain/game/flares";

// Silent PCM primes each media element on the gesture before the track URLs arrive.
const SILENCE = "data:audio/wav;base64,UklGRkQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";
type LoadAudio = (context: AudioContext, players: readonly [HTMLAudioElement, HTMLAudioElement]) => Promise<AudioOutput>;

function ignoreRejection(): void {}

function primePlayer(): HTMLAudioElement {
  const player = new Audio(SILENCE);
  void player.play().catch(ignoreRejection);
  return player;
}

export class GestureAudioOutput implements AudioOutput {
  private output?: AudioOutput;
  private pending?: AudioCues;
  private loadingContext?: AudioContext;
  private track: MusicTrack = "cave";
  private mood?: AudioMood;
  private muted = false;
  private volume = 1;
  private paused = false;

  constructor(private readonly load: LoadAudio) {}

  start(primeWhilePaused = false): void {
    if (this.paused && !primeWhilePaused) return;
    if (this.output) {
      if (!this.paused) this.output.start();
      return;
    }
    if (this.pending || typeof AudioContext === "undefined") return;

    let context: AudioContext;
    try { context = new AudioContext(); } catch { return; }
    void context.resume().catch(ignoreRejection);
    const players = [primePlayer(), primePlayer()] as const;
    this.loadingContext = context;
    if (this.paused) void context.suspend().catch(ignoreRejection);
    this.pending = new AudioCues(32, FLARE_LIMIT, CRYSTAL_VOICES);
    void this.load(context, players).then((output) => {
      this.loadingContext = undefined;
      this.output = output;
      output.setTrack(this.track);
      if (this.mood) output.setMood(this.mood);
      output.setMuted(this.muted);
      output.setVolume(this.volume);
      if (this.paused) output.pause();
      else this.startLoaded(output);
    }).catch(() => {
      this.output = undefined;
      this.pending = undefined;
      this.loadingContext = undefined;
      void context.close().catch(ignoreRejection);
    });
  }

  setTrack(track: MusicTrack): void {
    this.track = track;
    this.output?.setTrack(track);
  }

  setMood(mood: AudioMood): void {
    this.mood = mood;
    this.output?.setMood(mood);
  }

  playCues(cues: AudioCues): void {
    if (this.paused) return;
    const pending = this.pending;
    if (!pending) {
      this.output?.playCues(cues);
      return;
    }
    for (let i = 0; i < cues.count; i++) pending.add(cues.kind[i], cues.pan[i], cues.level[i], cues.note[i]);
    pending.flarePan.set(cues.flarePan);
    pending.flareLevel.set(cues.flareLevel);
    pending.crystalId.fill(-1);
    pending.crystalId.set(cues.crystalId);
    pending.crystalPan.set(cues.crystalPan);
    pending.crystalLevel.set(cues.crystalLevel);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.output?.setMuted(muted);
  }

  setVolume(volume: number): void {
    this.volume = volume;
    this.output?.setVolume(volume);
  }

  pause(): void {
    this.paused = true;
    if (this.pending) {
      this.pending.count = 0;
      this.pending.flareLevel.fill(0);
      this.pending.crystalId.fill(-1);
      this.pending.crystalLevel.fill(0);
    }
    void this.loadingContext?.suspend().catch(ignoreRejection);
    this.output?.pause();
  }

  resume(): void {
    this.paused = false;
    void this.loadingContext?.resume().catch(ignoreRejection);
    if (!this.output) return;
    this.output.resume();
    if (this.pending) this.startLoaded(this.output);
  }

  private startLoaded(output: AudioOutput): void {
    output.start();
    if (this.pending) output.playCues(this.pending);
    this.pending = undefined;
  }
}
