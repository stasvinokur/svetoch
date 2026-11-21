import { AudioCue, type AudioCues } from "@app/dto/audio-cues";
import { CRYSTAL_VOICES } from "@domain/game/crystals";
import { Rng } from "@domain/engine/sim/rng";
import { MAX_VOICES, VoicePool } from "./voice-pool";

const NOTES = [523.25, 587.33, 659.25, 783.99, 880];

const PENTATONIC = [0, 2, 4, 7, 9];

function crystalFrequency(index: number): number {
  return 82.41 * 2 ** (Math.floor(index / PENTATONIC.length) + PENTATONIC[index % PENTATONIC.length] / 12);
}

class CrystalVoice {
  private readonly tone: OscillatorNode;
  private readonly gain: GainNode;
  private readonly panner: StereoPannerNode;
  id = -1;
  private level = 0;
  private pan = 0;

  constructor(context: AudioContext, output: AudioNode) {
    this.tone = context.createOscillator();
    this.tone.type = "sine";
    this.gain = context.createGain();
    this.gain.gain.value = 0;
    this.panner = context.createStereoPanner();
    this.tone.connect(this.gain).connect(this.panner).connect(output);
    this.tone.start();
  }

  update(id: number, pan: number, level: number, now: number): void {
    if (id >= 0 && id !== this.id) this.tone.frequency.setTargetAtTime(crystalFrequency(id), now, 0.015);
    if (Math.abs(pan - this.pan) > 0.012) {
      this.panner.pan.setTargetAtTime(pan, now, 0.05);
      this.pan = pan;
    }
    if (Math.abs(level - this.level) > 0.006 || (level === 0 && this.level !== 0)) {
      this.gain.gain.setTargetAtTime(0.033 * level, now, 0.08);
      this.level = level;
    }
    this.id = id;
  }
}

class EffectVoice {
  private readonly filter: BiquadFilterNode;
  private readonly noiseGain: GainNode;
  private readonly toneGain: GainNode;
  private readonly tone: OscillatorNode;
  private readonly gain: GainNode;
  private readonly panner: StereoPannerNode;
  private pan = 0;
  private level = 0;

  constructor(context: AudioContext, noise: AudioBufferSourceNode, output: AudioNode) {
    this.filter = context.createBiquadFilter();
    this.filter.type = "bandpass";
    this.noiseGain = context.createGain();
    this.toneGain = context.createGain();
    this.tone = context.createOscillator();
    this.gain = context.createGain();
    this.panner = context.createStereoPanner();
    this.gain.gain.value = 0;
    this.toneGain.gain.value = 0;
    this.noiseGain.gain.value = 0;
    noise.connect(this.filter).connect(this.noiseGain).connect(this.gain);
    this.tone.connect(this.toneGain).connect(this.gain);
    this.gain.connect(this.panner).connect(output);
    this.tone.start();
  }

  private source(tone: boolean, now: number): AudioParam {
    this.toneGain.gain.setValueAtTime(Number(tone), now);
    this.noiseGain.gain.setValueAtTime(Number(!tone), now);
    const frequency = tone ? this.tone.frequency : this.filter.frequency;
    frequency.cancelScheduledValues(now);
    return frequency;
  }

  hit(kind: AudioCue, pan: number, level: number, note: number, now: number): number {
    let duration: number, volume: number, peak: number, end: number, q: number;
    switch (kind) {
      case AudioCue.throwFlare: duration = 0.3; volume = 0.49; peak = 2300; end = 320; q = 1.3; break;
      case AudioCue.step: duration = 0.10; volume = 0.43; peak = note ? 720 : 230; end = 110; q = 0.9; break;
      case AudioCue.jump: duration = 0.17; volume = 0.17; peak = 140; end = 310; q = 0; break;
      case AudioCue.land: duration = 0.21; volume = 0.60; peak = 270; end = 95; q = 0.65; break;
      case AudioCue.crystal: duration = 0.46; volume = 0.27; peak = end = crystalFrequency(note) * 2; q = 0; break;
      case AudioCue.firefly: duration = 0.53; volume = 0.10; peak = end = NOTES[note]; q = 0; break;
      case AudioCue.forgeLever: duration = 0.18; volume = 0.64; peak = 1850; end = 320; q = 4.8; break;
      case AudioCue.forgeSparks: duration = 0.47; volume = 0.49; peak = 5200; end = 1350; q = 1.7; break;
      case AudioCue.lavaRespawn: duration = 0.30; volume = 0.42; peak = 1150; end = 180; q = 0.8; break;
    }
    const frequency = this.source(q === 0, now);
    frequency.setValueAtTime(peak, now);
    if (end !== peak) frequency.exponentialRampToValueAtTime(end, now + duration * 0.8);
    if (q > 0) this.filter.Q.setValueAtTime(q, now);
    this.panner.pan.cancelScheduledValues(now);
    this.panner.pan.setValueAtTime(pan, now);
    const gain = this.gain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(0, now);
    gain.linearRampToValueAtTime(volume * level, now + 0.012);
    gain.exponentialRampToValueAtTime(0.0001, now + duration);
    gain.setValueAtTime(0, now + duration + 0.01);
    return now + duration + 0.012;
  }

  beginFlare(now: number): void {
    this.source(false, now).setValueAtTime(620, now);
    this.filter.Q.setValueAtTime(0.8, now);
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setValueAtTime(0, now);
    this.panner.pan.cancelScheduledValues(now);
    this.pan = Infinity;
    this.level = -1;
  }

  flare(pan: number, level: number, now: number): void {
    if (Math.abs(pan - this.pan) > 0.012) {
      this.panner.pan.setTargetAtTime(pan, now, 0.035);
      this.pan = pan;
    }
    if (Math.abs(level - this.level) > 0.006 || (level === 0 && this.level !== 0)) {
      this.gain.gain.setTargetAtTime(0.19 * level, now, 0.036);
      this.level = level;
    }
  }
}

export class EffectVoices {
  private readonly voices: EffectVoice[] = [];
  private readonly crystals: CrystalVoice[] = [];
  private readonly pool = new VoicePool();
  private readonly flareVoices = new Int8Array(MAX_VOICES).fill(-1);

  constructor(context: AudioContext, output: AudioNode) {
    const rng = new Rng(7763);
    const buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
    const data = buffer.getChannelData(0);
    let crackle = 0;
    for (let i = 0; i < data.length; i++) {
      if (rng.next() < 0.00065) crackle = 1;
      data[i] = (rng.next() * 2 - 1) * (0.55 + 0.45 * crackle);
      crackle *= 0.996;
    }
    const noise = context.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    for (let i = 0; i < MAX_VOICES; i++) this.voices.push(new EffectVoice(context, noise, output));
    noise.start();
    for (let i = 0; i < CRYSTAL_VOICES; i++) this.crystals.push(new CrystalVoice(context, output));
  }

  play(cues: AudioCues, now: number): void {
    // Keep a crystal on its oscillator even if its rank changes.
    for (let i = 0; i < this.crystals.length; i++) {
      const voice = this.crystals[i];
      const slot = cues.crystalId.indexOf(voice.id);
      if (voice.id >= 0 && slot >= 0) voice.update(voice.id, cues.crystalPan[slot], cues.crystalLevel[slot], now);
      else voice.update(-1, 0, 0, now);
    }
    for (let slot = 0; slot < cues.crystalId.length; slot++) {
      const id = cues.crystalId[slot];
      if (id < 0) continue;
      let free: CrystalVoice | undefined;
      let alreadyPlaying = false;
      for (let i = 0; i < this.crystals.length; i++) {
        const voice = this.crystals[i];
        if (voice.id === id) alreadyPlaying = true;
        if (voice.id < 0) free ??= voice;
      }
      if (!alreadyPlaying) free?.update(id, cues.crystalPan[slot], cues.crystalLevel[slot], now);
    }
    const flareCount = Math.min(this.flareVoices.length, cues.flareLevel.length);
    for (let i = 0; i < flareCount; i++) {
      const voice = this.flareVoices[i];
      if (voice >= 0 && cues.flareLevel[i] <= 0) {
        this.voices[voice].flare(0, 0, now);
        this.pool.release(voice, now + 0.21);
        this.flareVoices[i] = -1;
      }
    }
    for (let i = 0; i < cues.count; i++) {
      const voice = this.pool.take(now, Infinity);
      if (voice < 0) break;
      const until = this.voices[voice].hit(cues.kind[i], cues.pan[i], cues.level[i], cues.note[i], now);
      this.pool.release(voice, until);
    }
    for (let i = 0; i < flareCount; i++) {
      const level = cues.flareLevel[i];
      if (level <= 0) continue;
      let voice = this.flareVoices[i];
      if (voice < 0) {
        voice = this.pool.take(now, Infinity);
        if (voice < 0) continue;
        this.flareVoices[i] = voice;
        this.voices[voice].beginFlare(now);
      }
      this.voices[voice].flare(cues.flarePan[i], level, now);
    }
  }
}
