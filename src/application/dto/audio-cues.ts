export const enum AudioCue {
  throwFlare,
  step,
  jump,
  land,
  firefly,
  crystal,
  forgeLever,
  forgeSparks,
  lavaRespawn,
}

/** One fixed step. Flare arrays use stable slots and zero level for silence. */
export class AudioCues {
  readonly kind: Uint8Array;
  readonly pan: Float32Array;
  readonly level: Float32Array;
  readonly note: Uint8Array;
  readonly flarePan: Float32Array;
  readonly flareLevel: Float32Array;
  readonly crystalId: Int16Array;
  readonly crystalPan: Float32Array;
  readonly crystalLevel: Float32Array;
  count = 0;

  constructor(eventCapacity: number, flareCapacity: number, crystalCapacity = 0) {
    this.crystalId = new Int16Array(crystalCapacity).fill(-1);
    this.crystalPan = new Float32Array(crystalCapacity);
    this.crystalLevel = new Float32Array(crystalCapacity);
    this.kind = new Uint8Array(eventCapacity);
    this.pan = new Float32Array(eventCapacity);
    this.level = new Float32Array(eventCapacity);
    this.note = new Uint8Array(eventCapacity);
    this.flarePan = new Float32Array(flareCapacity);
    this.flareLevel = new Float32Array(flareCapacity);
  }

  add(kind: AudioCue, pan: number, level: number, note = 0): void {
    if (this.count === this.kind.length) return;
    const index = this.count++;
    this.kind[index] = kind;
    this.pan[index] = pan;
    this.level[index] = level;
    this.note[index] = note;
  }
}
