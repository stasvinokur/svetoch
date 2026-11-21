import type { AudioCues } from "@app/dto/audio-cues";
import { audioMoodPolicy } from "@app/engine/audio-mood-policy";
import type { AudioMood, AudioOutput, MusicTrack } from "@app/ports/audio-output";
import { Rng } from "@domain/engine/sim/rng";
import { EffectVoices } from "./effect-voices";
import { MusicLoop } from "./music-loop";
import * as tracks from "./music-tracks";

function caveImpulse(context: AudioContext): AudioBuffer {
  const length = Math.floor(context.sampleRate * 1.4);
  const impulse = context.createBuffer(2, length, context.sampleRate);
  const rng = new Rng(379);
  for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
    const data = impulse.getChannelData(channel);
    const early = Math.floor(context.sampleRate * (0.023 + channel * 0.008));
    let filtered = 0;
    for (let i = early; i < length; i++) {
      const noise = rng.next() * 2 - 1;
      filtered += (noise - filtered) * 0.19;
      const age = (i - early) / context.sampleRate;
      data[i] = filtered * Math.min(1, age / 0.02) * Math.exp(-age * 5.5);
    }
    data[early] = 0.85;
    data[early * 3] += 0.35;
  }
  return impulse;
}

function peakGuard(context: AudioContext): WaveShaperNode {
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const x = 2 * i / (curve.length - 1) - 1;
    const magnitude = Math.abs(x);
    curve[i] = magnitude <= 0.8 ? x : Math.sign(x) * (0.8 + 0.18 * Math.tanh((magnitude - 0.8) / 0.18));
  }
  const guard = context.createWaveShaper();
  guard.curve = curve;
  return guard;
}

class AudioGraph {
  readonly music: MusicLoop;
  readonly voices: EffectVoices;
  readonly master: GainNode;
  private readonly musicBus: GainNode;
  private readonly effectsBus: GainNode;
  private readonly lowpass: BiquadFilterNode;
  private readonly wet: GainNode;
  private readonly dry: GainNode;

  constructor(
    context: AudioContext, url: string, mood: AudioMood, gain: number,
    players: readonly [HTMLAudioElement, HTMLAudioElement],
  ) {
    this.musicBus = context.createGain();
    this.effectsBus = context.createGain();
    this.lowpass = context.createBiquadFilter();
    this.lowpass.type = "lowpass";
    this.lowpass.Q.value = 0;
    this.wet = context.createGain();
    this.dry = context.createGain();
    const reverb = context.createConvolver();
    reverb.buffer = caveImpulse(context);
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.ratio.value = 20;
    limiter.knee.value = 2;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    this.master = context.createGain();
    this.master.gain.value = gain;

    this.musicBus.connect(this.lowpass);
    this.effectsBus.connect(this.lowpass);
    this.lowpass.connect(this.dry).connect(limiter);
    this.lowpass.connect(reverb).connect(this.wet).connect(limiter);
    limiter.connect(peakGuard(context)).connect(this.master).connect(context.destination);

    this.lowpass.frequency.value = mood.cutoffHz;
    this.wet.gain.value = mood.reverbMix;
    this.dry.gain.value = 1 - mood.reverbMix * 0.55;
    this.musicBus.gain.value = mood.musicGain;
    this.effectsBus.gain.value = mood.effectsGain;
    this.voices = new EffectVoices(context, this.effectsBus);
    this.music = new MusicLoop(context, this.musicBus, url, players);
  }

  setMood(mood: AudioMood, at: number): void {
    const tau = mood.transitionSeconds;
    this.lowpass.frequency.setTargetAtTime(mood.cutoffHz, at, tau);
    this.wet.gain.setTargetAtTime(mood.reverbMix, at, tau);
    this.dry.gain.setTargetAtTime(1 - mood.reverbMix * 0.55, at, tau);
    this.musicBus.gain.setTargetAtTime(mood.musicGain, at, tau);
    this.effectsBus.gain.setTargetAtTime(mood.effectsGain, at, tau);
  }
}

function ignoreAudioRejection(): void {}

export class BrowserAudioOutput implements AudioOutput {
  private graph: AudioGraph | undefined;
  private muted = false;
  private volume = 1;
  private paused = false;
  private unavailable = false;
  private mood = audioMoodPolicy(0, "zone1", false);
  private track: MusicTrack = "cave";

  constructor(
    private readonly context: AudioContext,
    private readonly players: readonly [HTMLAudioElement, HTMLAudioElement],
  ) {}

  start(): void {
    if (this.paused || this.unavailable) return;
    try {
      const context = this.context;
      if (context.state !== "running") void context.resume().catch(ignoreAudioRejection);
      this.graph ??= new AudioGraph(context, tracks[this.track], this.mood, this.muted ? 0 : this.volume, this.players);
      this.graph.music.start();
    } catch {
      this.unavailable = true;
      void this.context.close().catch(ignoreAudioRejection);
      this.graph = undefined;
    }
  }

  setTrack(track: MusicTrack): void {
    this.track = track;
    this.graph?.music.setUrl(tracks[track]);
  }

  setMood(mood: AudioMood): void {
    if (this.mood === mood) return;
    this.mood = mood;
    this.graph?.setMood(mood, this.context.currentTime);
  }

  playCues(cues: AudioCues): void {
    if (this.paused) return;
    this.graph?.voices.play(cues, this.context.currentTime);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.updateGain();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.updateGain();
  }

  private updateGain(): void {
    this.graph?.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.context.currentTime, 0.012);
  }

  pause(): void {
    this.paused = true;
    this.graph?.music.pause();
    if (!this.unavailable) void this.context.suspend().catch(ignoreAudioRejection);
  }

  resume(): void {
    this.paused = false;
    if (this.unavailable) return;
    void this.context.resume().catch(ignoreAudioRejection);
    this.graph?.music.resume();
  }
}
