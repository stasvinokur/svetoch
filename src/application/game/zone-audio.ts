import { FIXED_STEP_SECONDS } from "@domain/engine/sim/fixed-step";
import { Rng } from "@domain/engine/sim/rng";
import { VIEW_WIDTH } from "@domain/engine/world/camera";
import { CRYSTAL_VOICES, type Crystals, selectCrystalVoices } from "@domain/game/crystals";
import type { Fireflies } from "@domain/game/fireflies";
import { FLARE_LIMIT, type Flares } from "@domain/game/flares";
import type { Player } from "@domain/game/player";
import { AudioCue, AudioCues } from "../dto/audio-cues";
import { audioMoodPolicy, lightOpenness, smoothOpenness } from "../engine/audio-mood-policy";
import type { AudioOutput } from "../ports/audio-output";
import type { LightProbe } from "../ports/light-probe";

const STRIDE = 18;
const FLY_RANGE = 110;

function panAt(x: number, cameraX: number): number {
  return Math.max(-1, Math.min(1, (x - cameraX) / (VIEW_WIDTH * 0.5) - 1));
}

export class ZoneAudio {
  private readonly cues = new AudioCues(32, FLARE_LIMIT, CRYSTAL_VOICES);
  private readonly rng: Rng;
  private stride = 0;
  private flyIn = 0.8;
  private openness = 0;
  private muted = false;

  constructor(private readonly output: AudioOutput, private readonly probe: LightProbe,
              private zone: string, seed: number, previewDawn = false) {
    this.rng = new Rng(seed);
    output.setTrack(zone === "zone4" || previewDawn ? "dawn" : "cave");
  }

  get isMuted(): boolean { return this.muted; }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.output.setMuted(muted);
  }

  toggleMute(): void { this.setMuted(!this.muted); }

  setVolume(volume: number): void { this.output.setVolume(volume); }

  reset(): void {
    this.stride = this.openness = this.cues.count = 0;
    this.flyIn = 0.8;
    this.cues.crystalId.fill(-1);
    this.cues.crystalLevel.fill(0);
    this.cues.flareLevel.fill(0);
    this.output.playCues(this.cues);
  }

  setZone(id: string): void {
    this.zone = id;
    this.output.setTrack(id === "zone4" ? "dawn" : "cave");
    this.reset();
  }

  throwFlare(x: number, cameraX: number): void {
    this.cues.add(AudioCue.throwFlare, panAt(x, cameraX), 1);
  }

  hitCrystal(index: number, x: number, cameraX: number): void {
    this.cues.add(AudioCue.crystal, panAt(x, cameraX), 1, index);
  }

  strikeLever(x: number, cameraX: number): void {
    const pan = panAt(x, cameraX);
    this.cues.add(AudioCue.forgeLever, pan, 1);
    this.cues.add(AudioCue.forgeSparks, pan, 1);
  }

  lavaRespawn(x: number, cameraX: number): void {
    this.cues.add(AudioCue.lavaRespawn, panAt(x, cameraX), 1);
  }

  step(
    dt: number, player: Player, cameraX: number, flares: Flares, flies: Fireflies, finished: boolean,
    crystals: Crystals, outdoors = false,
  ): void {
    this.openness = smoothOpenness(this.openness,
      lightOpenness(this.probe.readLight(player.x, player.y - player.height / 2)), dt);
    this.output.setMood(audioMoodPolicy(outdoors ? Math.max(0.8, this.openness) : this.openness,
      this.zone, player.inLiquid, outdoors));

    if (!finished) {
      this.playerCues(player, cameraX);
      this.fireflyCue(dt, player, cameraX, flies);
    }
    for (let i = 0; i < FLARE_LIMIT; i++) {
      const x = flares.x[i];
      const distance = Math.hypot(x - player.x, flares.y[i] - player.y);
      this.cues.flarePan[i] = panAt(x, cameraX);
      this.cues.flareLevel[i] = finished ? 0 : flares.power[i] * Math.max(0, 1 - distance / 300);
    }
    const { crystalId, crystalLevel, crystalPan } = this.cues;
    if (finished) {
      crystalId.fill(-1);
      crystalLevel.fill(0);
    } else {
      selectCrystalVoices(crystals.charge, crystals.x, crystals.y, player.x, player.y - player.height / 2,
        crystalId, crystalLevel);
      for (let i = 0; i < crystalId.length; i++) {
        if (crystalId[i] >= 0) crystalPan[i] = panAt(crystals.x[crystalId[i]], cameraX);
      }
    }
    this.output.playCues(this.cues);
    this.cues.count = 0;
  }

  private playerCues(player: Player, cameraX: number): void {
    const pan = panAt(player.x, cameraX);
    if (player.jumped) this.cues.add(AudioCue.jump, pan, 0.8);
    if (player.landed) this.cues.add(AudioCue.land, pan, Math.min(1, 0.32 + player.impactSpeed / 300));
    if (player.walking && !player.landed) {
      this.stride += Math.abs(player.x - player.previousX);
      if (this.stride >= STRIDE) {
        this.stride -= STRIDE;
        this.cues.add(AudioCue.step, pan, 0.65, Number(player.inLiquid));
      }
    } else {
      this.stride = 0;
    }
  }

  private fireflyCue(dt: number, player: Player, cameraX: number, flies: Fireflies): void {
    this.flyIn -= dt;
    if (this.flyIn > 0) return;
    let nearest = -1;
    let closest = FLY_RANGE * FLY_RANGE;
    const listenerY = player.y - player.height / 2;
    for (let i = 0; i < flies.count; i++) {
      const dx = flies.x[i] - player.x;
      const dy = flies.y[i] - listenerY;
      const distance = dx * dx + dy * dy;
      if (distance < closest) {
        nearest = i;
        closest = distance;
      }
    }
    if (nearest < 0) {
      this.flyIn = 15 * FIXED_STEP_SECONDS;
      return;
    }
    this.cues.add(AudioCue.firefly, panAt(flies.x[nearest], cameraX),
      0.35 + 0.65 * (1 - Math.sqrt(closest) / FLY_RANGE), Math.floor(this.rng.next() * 5));
    this.flyIn = 1.6 + this.rng.next() * 2.4;
  }
}
