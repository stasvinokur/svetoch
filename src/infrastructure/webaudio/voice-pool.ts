export const MAX_VOICES = 24;

/** Audio-clock reservations shared by transients and persistent sounds. */
export class VoicePool {
  private readonly until = new Float64Array(MAX_VOICES);

  take(now: number, until: number): number {
    for (let i = 0; i < this.until.length; i++) {
      if (this.until[i] > now) continue;
      this.until[i] = until;
      return i;
    }
    return -1;
  }

  release(voice: number, until: number): void {
    this.until[voice] = until;
  }
}
