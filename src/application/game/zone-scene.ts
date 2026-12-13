import { linearToSrgb, type LinearColor } from "@domain/engine/lighting/color";
import type { ScriptCommand } from "@domain/engine/scripting/script-command";
import { MAX_SCRIPT_LIGHTS } from "@domain/engine/scripting/script-limits";
import { FIXED_STEP_SECONDS } from "@domain/engine/sim/fixed-step";
import { Camera, LIGHTING_HEIGHT, LIGHTING_WIDTH, VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";
import { CRYSTAL_MIN_STRENGTH, CRYSTAL_POWER, Crystals } from "@domain/game/crystals";
import { DawnProgress } from "@domain/game/dawn-progress";
import { Fireflies, FIREFLY_COLOR, FIREFLY_RADIUS } from "@domain/game/fireflies";
import { FLARE_COLORS, FLARE_LIMIT, FLARE_LIGHT_RADIUS, Flares, selectFlareColor } from "@domain/game/flares";
import { LAVA_CRUST_ID } from "@domain/game/lava";
import { Player, type PlayerContent } from "@domain/game/player";
import { touchesLava, ZoneProgress } from "@domain/game/zone-progress";
import { BLOCK_SIZE } from "@domain/game/zone";
import { InputAction, InputState } from "../dto/input-state";
import type { RenderFrame } from "../dto/render-frame";
import { RcSprite } from "../dto/rc-sprite";
import type { LightProbe } from "../ports/light-probe";
import type { InputSource } from "../ports/input-source";
import { CreditsProgress } from "./credits-progress";
import { ForgeScene } from "./forge-scene";
import { ForgeTour } from "./forge-tour";
import { HintEvent, HintPolicy } from "./hint-policy";
import type { LoadedZone } from "./load-zone";
import type { ZoneAudio } from "./zone-audio";
import { applyZoneScript, ZoneScriptLights } from "./zone-scripting";
import { drawXRayLights, XRAY_LIGHT_COUNT } from "../engine/xray-lights";

const COLOR_ACTIONS = [InputAction.color1, InputAction.color2, InputAction.color3, InputAction.color4];
const MOVEMENT = InputAction.moveLeft | InputAction.moveRight | InputAction.jump;
const FIRST_THROW = 39;
const THROW_INTERVAL = 210;
const FLARE_INTENSITY = 14;
const CRYSTAL_HINT_FLARE_RANGE_SQUARED = (8 * BLOCK_SIZE) ** 2;
const HIGH_CRYSTAL_HINT_HALF_WIDTH = 5 * BLOCK_SIZE;
// Six blocks is above the combined 3.25-block jump and 2-block strike reach.
const HIGH_CRYSTAL_HINT_MIN_HEIGHT = 6 * BLOCK_SIZE;
const FIREFLY_SPRITE_RGB = 0xd6ff5c;

function inLighting(frame: RenderFrame, x: number, y: number, radius: number): boolean {
  return x + radius >= frame.zoneX && x - radius < frame.zoneX + LIGHTING_WIDTH
    && y + radius >= frame.zoneY && y - radius < frame.zoneY + LIGHTING_HEIGHT;
}

function packedTint(color: LinearColor): number {
  return (Math.round(linearToSrgb(color.r) * 255) << 24)
    | (Math.round(linearToSrgb(color.g) * 255) << 16)
    | (Math.round(linearToSrgb(color.b) * 255) << 8);
}

export class ZoneScene {
  readonly player: Player;
  readonly progress: ZoneProgress;
  readonly flares: Flares;
  readonly fireflies: Fireflies;
  readonly crystals: Crystals;
  readonly dawn?: DawnProgress;
  readonly credits?: CreditsProgress;
  private readonly forge?: ForgeScene;
  private readonly forgeTour?: ForgeTour;
  readonly emitterCapacity: number;
  readonly spriteCapacity: number;
  readonly camera: Camera;
  readonly bounceEnabled = true;
  beginScriptStep?: () => void;
  audio?: ZoneAudio;
  probe?: LightProbe;
  selectedColor = 0;
  readonly hints: HintPolicy;
  time = 0;
  tourProgress = 0;
  private readonly crystalTints: Uint32Array;
  private readonly incident: Float32Array;
  private readonly lightTints: Uint32Array;
  private readonly inputState = new InputState();
  private readonly scriptLights: ZoneScriptLights;
  xrayLights = false;
  private renderedX = 0;
  private renderedY = 0;
  private tourStep = 0;
  private nextTourThrow = FIRST_THROW;
  private readonly crystalTourThrow: number;
  private lightRevision = 0;

  constructor(
    readonly zone: LoadedZone, player: PlayerContent, private readonly input: InputSource | null,
    seed: number, private readonly tourSeconds = 0, creditsDuration = 38,
  ) {
    const { definition, terrain, liquid, world } = zone;
    world.captureInitialPixels();
    this.player = new Player(player, definition.spawn, terrain, liquid);
    this.hints = new HintPolicy(definition.hints, definition.crystals.length > 0);
    this.flares = new Flares(terrain);
    this.fireflies = new Fireflies(definition.fireflies, definition.exit, terrain, seed);
    this.crystals = new Crystals(definition.crystals);
    this.forge = ForgeScene.create(zone);
    // Scripts can paint lava even in zones without forge machinery.
    this.progress = new ZoneProgress(definition, this.forge?.touchesLava ?? ((player, x, feet) =>
      (zone.lava !== undefined && touchesLava(player, terrain, zone.lava, x, feet))
      || touchesLava(player, terrain, LAVA_CRUST_ID, x, feet)));
    if (zone.openAir !== undefined) {
      this.dawn = new DawnProgress(world, zone.openAir);
      if (!tourSeconds) this.credits = new CreditsProgress(creditsDuration);
    }
    if (tourSeconds && definition.id === "zone3") this.forgeTour = new ForgeTour(zone, player);
    this.incident = new Float32Array(definition.crystals.length);
    const first = definition.crystals[0];
    this.crystalTourThrow = tourSeconds && first
      ? Math.max(1, Math.round(tourSeconds / FIXED_STEP_SECONDS * (first.x - definition.spawn.x)
        / (definition.exit.x - definition.spawn.x))) : -1;
    if (this.crystalTourThrow > 0) this.nextTourThrow = this.crystalTourThrow;
    this.scriptLights = new ZoneScriptLights(tourSeconds ? 0 : MAX_SCRIPT_LIGHTS);
    this.spriteCapacity = definition.lights.length + this.fireflies.count + FLARE_LIMIT + definition.crystals.length + 1;
    this.emitterCapacity = this.spriteCapacity - 1 + this.scriptLights.x.length + this.scriptLights.particleCapacity
      + XRAY_LIGHT_COUNT;
    this.emitterCapacity += this.forge?.emitterCapacity ?? 0;
    this.lightTints = Uint32Array.from(definition.lights, ({ color }) => packedTint(color));
    this.crystalTints = Uint32Array.from(definition.crystals, ({ color }) => packedTint(color));
    this.camera = new Camera(world.width, world.height);
    this.snapCamera();
    this.forge?.stepTerrain(0, this.camera.x);
  }

  get world() { return this.zone.world; }

  restart(): void {
    this.world.restoreInitialPixels();
    this.player.reset(this.zone.definition.spawn);
    this.player.facing = 1;
    this.progress.reset();
    this.dawn?.reset();
    this.credits?.reset();
    this.flares.clear();
    this.scriptLights.clear();
    this.fireflies.reset();
    this.crystals.reset();
    this.incident.fill(0);
    this.hints.reset();
    this.audio?.reset();
    this.time = this.selectedColor = 0;
    this.tourStep = this.tourProgress = 0;
    this.nextTourThrow = this.crystalTourThrow > 0 ? this.crystalTourThrow : FIRST_THROW;
    this.snapCamera();
    this.forge?.reset(this.camera.x);
    this.renderedX = this.camera.x;
    this.renderedY = this.camera.y;
    this.lightRevision++;
  }

  private throwFlare(aimed: boolean, color: number | LinearColor = this.selectedColor): boolean {
    const { x, y, facing } = this.player;
    const originY = y - 8;
    let dx = facing;
    let dy = -0.68;
    if (aimed) {
      dx = this.renderedX + this.inputState.aimX * VIEW_WIDTH - x;
      dy = this.renderedY + this.inputState.aimY * VIEW_HEIGHT - originY;
      if (Math.abs(dx) > 0.1) this.player.facing = Math.sign(dx);
    }
    return this.emitFlare(dx, dy, color);
  }

  private emitFlare(dx: number, dy: number, color: number | LinearColor): boolean {
    const { x, y } = this.player;
    if (!this.flares.throwFrom(x, y - 8, dx, dy, color)) return false;
    this.audio?.throwFlare(x, this.camera.x);
    this.lightRevision++;
    return true;
  }

  readonly applyScriptCommand = (command: ScriptCommand): void => {
    if (command.type === "flare") {
      this.throwFlare(false, command.color);
      return;
    }
    if (command.type === "clear") this.flares.clearScripted();
    if (applyZoneScript(command, this.world, this.player, this.scriptLights,
      this.inputState, this.renderedX, this.renderedY, this.time)) {
      if (command.type === "teleport") this.snapCamera();
      this.lightRevision++;
    }
  };

  readonly simulate = (dt: number): void => {
    if (this.tourSeconds) return;
    const input = this.inputState;
    this.input?.read(input);
    if (input.wasPressed(InputAction.mute)) this.audio?.toggleMute();
    this.beginScriptStep?.();
    if (this.progress.finished) {
      this.stepAudio(dt);
      return;
    }
    this.time += dt;
    this.forge?.stepTerrain(this.time, this.camera.x);
    const interact = input.wasPressed(InputAction.interact);
    let events = ((input.actions | input.pressed) & MOVEMENT) || interact ? HintEvent.move : 0;
    const direction = Number(input.isDown(InputAction.moveRight)) - Number(input.isDown(InputAction.moveLeft));
    this.player.step(dt, direction, input.isDown(InputAction.jump), input.wasPressed(InputAction.jump));
    if (this.player.jumped) events |= HintEvent.jump;
    const lava = this.forge?.touchesLava(this.player) ?? false;
    if (this.progress.update(this.player, interact && !this.dawn, lava)) {
      this.snapCamera();
      this.lightRevision++;
      if (lava) this.audio?.lavaRespawn(this.player.x, this.camera.x);
    } else this.followPlayer();
    this.dawn?.step(this.time, this.player.x, this.player.y - this.player.height / 2);
    this.credits?.step(dt, this.progress.atExit);
    const lever = this.forge?.nearbyLever(this.player);
    if (this.progress.finished) events |= HintEvent.action;
    else if (interact) {
      if (lever && !lava && this.forge?.sparks.burst(lever)) {
        events |= HintEvent.lever;
        this.lightRevision++;
        this.audio?.strikeLever(lever.x, this.camera.x);
      }
      const crystal = this.crystals.interact(this.player);
      if (crystal >= 0) {
        events |= HintEvent.crystal;
        this.lightRevision++;
        this.audio?.hitCrystal(crystal, this.crystals.x[crystal], this.camera.x);
      }
    }

    let color = -1;
    for (let i = 0; i < COLOR_ACTIONS.length; i++) {
      if (input.wasPressed(COLOR_ACTIONS[i])) color = i;
    }
    this.selectedColor = selectFlareColor(this.selectedColor, color, input.wheel);
    if (color >= 0 || input.wheel !== 0) events |= HintEvent.color;
    if (input.wasPressed(InputAction.throw)) {
      events |= this.throwFlare(input.pointerPressed) ? HintEvent.throw : HintEvent.move;
    }
    const charging = this.stepCrystals(dt);
    if (!this.hints.crystalHintUsed && this.hasFlareNearChargingCrystal(charging)) events |= HintEvent.crystal;
    this.hints.update(this.time, this.player.x, this.player.y - this.player.height / 2,
      events, this.progress.atExit && !this.dawn, lever !== undefined, this.isBelowDarkCrystal());
    this.advanceLights(dt);
    this.stepAudio(dt);
  };

  private stepAudio(dt: number): void {
    this.audio?.step(dt, this.player, this.camera.x, this.flares, this.fireflies, this.progress.finished,
      this.crystals, this.dawn?.outdoors);
  }

  private snapCamera(): void {
    this.camera.snap(this.player.x - 236, this.player.y - 285);
  }

  private followPlayer(): void {
    const { x, y, facing } = this.player;
    const viewX = x + facing * 76 - this.camera.x;
    const viewY = y - this.camera.y;
    this.camera.move(viewX - Math.max(275, Math.min(358, viewX)),
                     viewY - Math.max(178, Math.min(302, viewY)));
  }

  private stepCrystals(dt: number): number {
    if (!this.incident.length) return 0;
    this.probe?.readPoints(this.incident, this.time);
    return this.crystals.step(dt, this.incident);
  }

  private hasFlareNearChargingCrystal(charging: number): boolean {
    if (!charging || !this.flares.count) return false;
    const { crystals, flares } = this;
    for (let i = 0; i < crystals.entities.length; i++) {
      if (!(charging & (1 << i))) continue;
      for (let j = 0; j < FLARE_LIMIT; j++) {
        if (flares.power[j] <= 0) continue;
        const dx = flares.x[j] - crystals.x[i];
        const dy = flares.y[j] - crystals.y[i];
        if (dx * dx + dy * dy <= CRYSTAL_HINT_FLARE_RANGE_SQUARED) return true;
      }
    }
    return false;
  }

  private isBelowDarkCrystal(): boolean {
    const { crystals, player } = this;
    const head = player.y - player.height;
    for (let i = 0; i < crystals.entities.length; i++) {
      if (crystals.strength[i] <= CRYSTAL_MIN_STRENGTH
        && Math.abs(crystals.x[i] - player.x) <= HIGH_CRYSTAL_HINT_HALF_WIDTH
        && head - crystals.y[i] >= HIGH_CRYSTAL_HINT_MIN_HEIGHT) return true;
    }
    return false;
  }

  private advanceLights(dt: number): void {
    this.forge?.sparks.step(dt);
    this.flares.step(dt);
    this.fireflies.step(dt, this.time, this.player.x, this.player.y, this.hints.showDirection);
  }

  private positionTourPlayer(fraction: number): void {
    const { spawn, exit, height } = this.zone.definition;
    const player = this.player;
    if (this.forgeTour) {
      this.forgeTour.position(player, fraction);
      this.snapCamera();
      return;
    }
    player.x = spawn.x + (exit.x - spawn.x) * fraction;
    let feet = height;
    while (feet > player.height && player.blocked(player.x, feet)) feet--;
    if (feet > player.height) player.y = feet;
    player.grounded = player.walking = fraction < 1;
    const maxX = Math.max(0, this.world.width - VIEW_WIDTH);
    const from = Math.max(0, Math.min(maxX, spawn.x - 236));
    const to = Math.max(0, Math.min(maxX, exit.x - 236));
    this.camera.snap(from + (to - from) * fraction, player.y - 285);
  }

  /** The wall-clock tour advances the same fixed ticks regardless of render cadence. */
  seekBenchmarkCamera(elapsedMs: number): void {
    if (this.tourSeconds === 0) return;
    const length = Math.round(this.tourSeconds / FIXED_STEP_SECONDS);
    const tick = elapsedMs >= this.tourSeconds * 1000 - 1e-8 ? length
      : Math.min(length, Math.floor(elapsedMs / (1000 * FIXED_STEP_SECONDS) + 1e-8));
    while (this.tourStep < tick) {
      this.tourStep++;
      this.time = this.tourStep * FIXED_STEP_SECONDS;
      const previousX = this.player.x;
      this.positionTourPlayer(this.tourStep / length);
      this.dawn?.step(this.time, this.player.x, this.player.y - this.player.height / 2,
        length * FIXED_STEP_SECONDS);
      this.forge?.stepTerrain(this.time, this.camera.x);
      if (this.forge?.strikeOnPassing(previousX, this.player.x)) this.lightRevision++;
      if (this.tourStep === this.nextTourThrow) {
        // Drop the first grotto flare beneath the crystal in the divider's shadow.
        if (this.tourStep === this.crystalTourThrow) this.emitFlare(0, 1, this.selectedColor);
        else this.throwFlare(false);
        this.selectedColor = (this.selectedColor + 1) % FLARE_COLORS.length;
        this.nextTourThrow += THROW_INTERVAL;
      }
      this.stepCrystals(FIXED_STEP_SECONDS);
      this.advanceLights(FIXED_STEP_SECONDS);
    }
    this.tourProgress = tick / length;
  }

  readonly buildFrame = (frame: RenderFrame, alpha: number): void => {
    this.camera.writeView(frame, alpha);
    this.renderedX = frame.cameraX;
    this.renderedY = frame.cameraY;
    frame.bounceEnabled = this.bounceEnabled;
    frame.lightRevision = this.lightRevision;
    frame.sceneTime = this.time;
    frame.environment = this.dawn?.environment;
    this.forge?.addEmitters(frame);
    const { lights } = this.zone.definition;
    for (let i = 0; i < lights.length; i++) {
      const { x, y, radius, color, power, flicker } = lights[i];
      if (!inLighting(frame, x, y, radius)) continue;
      const wave = Math.sin(this.time * flicker.hz * (2 * Math.PI) + i * 1.17);
      const pulse = 1 + flicker.amount * wave;
      frame.addEmitter(x, y, radius, color.r, color.g, color.b, power * pulse);
      const tint = this.lightTints[i] | Math.round(Math.min(1, 0.82 * pulse) * 255);
      if (i === 0) {
        frame.addSprite(Math.floor(x) - 2, Math.floor(y) - 2, 5, 14, tint, RcSprite.candle);
      } else {
        frame.addSprite(Math.floor(x) - 1, Math.floor(y) - 2, 3, 5, tint, RcSprite.beacon);
      }
    }
    const flies = this.fireflies;
    for (let i = 0; i < flies.count; i++) {
      const x = flies.x[i], y = flies.y[i];
      if (inLighting(frame, x, y, FIREFLY_RADIUS)) {
        const power = flies.power[i];
        frame.addEmitter(x, y, FIREFLY_RADIUS, FIREFLY_COLOR.r, FIREFLY_COLOR.g, FIREFLY_COLOR.b, power);
        frame.addSprite(Math.floor(x), Math.floor(y), 2, 2,
          (FIREFLY_SPRITE_RGB << 8) | Math.round(power * 255), RcSprite.firefly);
      }
    }
    const crystals = this.crystals;
    for (let i = 0; i < crystals.entities.length; i++) {
      const { x, y, radius, color } = crystals.entities[i];
      if (!inLighting(frame, x, y, radius)) continue;
      const strength = crystals.strength[i];
      if (strength > CRYSTAL_MIN_STRENGTH) {
        frame.addEmitter(x, y, radius, color.r, color.g, color.b, strength * CRYSTAL_POWER);
      }
      if (x + radius < frame.cameraX || x - radius >= frame.cameraX + VIEW_WIDTH
          || y + radius < frame.cameraY || y - radius >= frame.cameraY + VIEW_HEIGHT) continue;
      frame.addProbe(i, x, y, radius);
      const alpha = Math.min(255, Math.round(20 + 235 * strength));
      frame.addSprite(Math.round(x) - 5, Math.round(y) - 7, 11, 15, this.crystalTints[i] | alpha, RcSprite.crystal);
    }
    const flares = this.flares;
    for (let i = 0; i < FLARE_LIMIT; i++) {
      const x = flares.x[i], y = flares.y[i], power = flares.power[i];
      if (power <= 0 || !inLighting(frame, x, y, FLARE_LIGHT_RADIUS)) continue;
      const { r, g, b } = flares.lightColor[i];
      frame.addEmitter(x, y, FLARE_LIGHT_RADIUS, r, g, b, power * FLARE_INTENSITY);
      frame.addSprite(Math.floor(x) - 1, Math.floor(y) - 1, 3, 3,
        (flares.spriteRgb[i] << 8) | Math.ceil(power * 255), RcSprite.flare);
    }

    const scripted = this.scriptLights;
    scripted.drawParticles(frame);
    if (this.xrayLights) drawXRayLights(frame, this.player.x, this.player.y - this.player.height / 2);
    for (let i = 0; i < scripted.count; i++) {
      const x = scripted.x[i], y = scripted.y[i], radius = scripted.radius[i], power = scripted.power[i];
      if (power > 0 && inLighting(frame, x, y, radius)) {
        frame.addEmitter(x, y, radius, scripted.r[i], scripted.g[i], scripted.b[i], power, true);
      }
    }

    const player = this.player;
    const pose = !player.grounded ? 2 : player.walking ? Math.floor(this.time * 8) % 2 : 0;
    const x = this.tourSeconds ? player.x : player.previousX + (player.x - player.previousX) * alpha;
    const y = this.tourSeconds ? player.y : player.previousY + (player.y - player.previousY) * alpha;
    frame.probeX = x;
    frame.probeY = y - player.height / 2;
    frame.addSprite(Math.round(x) - 4, Math.round(y) - 16, 8, 16, 0xffffffff,
      (pose + RcSprite.standing) | (player.facing < 0 ? RcSprite.flip : 0));
  };
}
