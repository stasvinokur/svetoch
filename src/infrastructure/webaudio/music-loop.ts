const OVERLAP_SECONDS = 1.2;

class Deck {
  readonly gain: GainNode;
  url = "";

  constructor(context: AudioContext, output: AudioNode, readonly element: HTMLAudioElement) {
    this.element.preload = "metadata";
    this.gain = context.createGain();
    this.gain.gain.value = 0;
    context.createMediaElementSource(this.element).connect(this.gain).connect(output);
  }

  cue(url: string): void {
    if (this.url === url) return;
    this.url = url;
    this.element.src = url;
  }

  rewind(): void {
    this.element.pause();
    if (this.element.currentTime > 0) this.element.currentTime = 0;
  }
}

export class MusicLoop {
  private readonly decks: readonly [Deck, Deck];
  private activeIndex = 0;
  private primed = false;
  private paused = true;
  private switching = false;
  private needsGesture = false;
  private failed = false;
  private fadeEnd = 0;
  private timer: number | undefined;

  constructor(
    private readonly context: AudioContext, output: AudioNode, private url: string,
    players: readonly [HTMLAudioElement, HTMLAudioElement],
  ) {
    this.decks = [new Deck(context, output, players[0]), new Deck(context, output, players[1])];
    for (const deck of this.decks) deck.element.addEventListener("error", this.fail);
  }

  setUrl(url: string): void {
    if (url === this.url) return;
    this.url = url;
    if (this.failed) {
      this.failed = false;
      this.stopTimer();
      for (const deck of this.decks) deck.rewind();
      this.fadeEnd = 0;
      this.primed = false;
      if (!this.paused) this.start();
    }
  }

  /** Reuse the elements primed by the gesture for later crossfades. */
  start(): void {
    if (this.failed || (this.primed && !this.paused && !this.needsGesture)) return;
    const active = this.decks[this.activeIndex];
    const standby = this.decks[1 - this.activeIndex];
    this.needsGesture = false;
    this.paused = false;
    if (!this.primed) {
      active.cue(this.url);
      standby.cue(this.url);
      const now = this.context.currentTime;
      active.gain.gain.cancelScheduledValues(now);
      standby.gain.gain.cancelScheduledValues(now);
      active.gain.gain.setValueAtTime(1, now);
      standby.gain.gain.setValueAtTime(0, now);
      this.primed = true;
      this.switching = true;
      void active.element.play().catch(this.handlePlayError);
      void standby.element.play().then(() => {
        standby.rewind();
      }).catch(this.handlePlayError).finally(() => { this.switching = false; });
    } else {
      this.resumePlayback();
    }
    this.timer ??= window.setInterval(this.tick, 50);
  }

  pause(): void {
    this.paused = true;
    this.stopTimer();
    for (const deck of this.decks) deck.element.pause();
  }

  resume(): void {
    this.paused = false;
    if (!this.primed || this.failed) return;
    this.resumePlayback();
    this.timer ??= window.setInterval(this.tick, 50);
  }

  private stopTimer(): void {
    window.clearInterval(this.timer);
    this.timer = undefined;
  }

  private resumePlayback(): void {
    const active = this.decks[this.activeIndex].element;
    if (!active.ended && active.paused) void active.play().catch(this.handlePlayError);
    if (this.fadeEnd > this.context.currentTime) {
      const outgoing = this.decks[1 - this.activeIndex].element;
      if (!outgoing.ended && outgoing.paused) void outgoing.play().catch(this.handlePlayError);
    }
  }

  private readonly handlePlayError = (error: DOMException): void => {
    if (error.name === "AbortError") return;
    if (error.name === "NotAllowedError") {
      this.needsGesture = true;
      return;
    }
    this.fail();
  };

  private readonly fail = (): void => {
    this.failed = true;
    this.stopTimer();
    for (const deck of this.decks) deck.element.pause();
  };

  private readonly tick = (): void => {
    if (this.paused || this.failed || this.needsGesture || this.switching || this.context.state !== "running") return;
    const active = this.decks[this.activeIndex];
    const standby = this.decks[1 - this.activeIndex];
    const now = this.context.currentTime;
    if (this.fadeEnd > now) return;
    if (this.fadeEnd !== 0) {
      standby.rewind();
      standby.cue(this.url);
      this.fadeEnd = 0;
    }
    const remaining = active.element.duration - active.element.currentTime;
    if (active.url === this.url && !active.element.ended && !(remaining <= OVERLAP_SECONDS)) return;
    standby.cue(this.url);
    this.switching = true;
    void standby.element.play().then(() => {
      if (this.paused || this.failed || standby.url !== this.url) {
        standby.rewind();
        return;
      }
      const at = this.context.currentTime;
      const left = active.element.duration - active.element.currentTime;
      const duration = active.element.ended ? 0.05
        : active.url !== this.url ? OVERLAP_SECONDS : Math.max(0.05, Math.min(OVERLAP_SECONDS, left));
      this.fadeEnd = at + duration;
      active.gain.gain.setValueAtTime(1, at);
      standby.gain.gain.setValueAtTime(0, at);
      active.gain.gain.linearRampToValueAtTime(0, this.fadeEnd);
      standby.gain.gain.linearRampToValueAtTime(1, this.fadeEnd);
      this.activeIndex = 1 - this.activeIndex;
    }).catch(this.handlePlayError).finally(() => { this.switching = false; });
  };
}
