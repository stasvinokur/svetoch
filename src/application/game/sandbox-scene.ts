import { hsv } from "@domain/engine/lighting/color";
import { LightSource } from "@domain/engine/lighting/light-source";
import { Rng } from "@domain/engine/sim/rng";
import { Camera, VIEW_HEIGHT, VIEW_WIDTH } from "@domain/engine/world/camera";
import { PixelWorld } from "@domain/engine/world/pixel-world";
import { SandboxMaterial as Material } from "@domain/game/sandbox-materials";
import type { RenderFrame } from "../dto/render-frame";
import { Brush, SandboxAction as Action, type SandboxInput, SandboxInputState } from "../ports/sandbox-input";

export const MAX_EXTRA_LIGHTS = 4096;
const USER_LIGHTS = 256;
const BRUSH_RADIUS = 7;
const CAMERA_SPEED = 275;
const COLORS = [hsv(28, 0.9, 1), hsv(182, 0.91, 1), hsv(355, 0.85, 1), hsv(271, 0.76, 1)];

export class SandboxScene {
  readonly world = new PixelWorld(1600, 900);
  readonly emitterCapacity: number;
  bounceEnabled = true;
  selectedColor = 0;
  selectedMaterial: number = Material.stone;
  private readonly camera = new Camera(this.world.width, this.world.height);
  private readonly inputState = new SandboxInputState();
  private readonly lights: LightSource[];
  private lightCount = 0;
  private lightRevision = 0;
  private previousBrush: Brush = Brush.idle;
  private previousBrushX = 0;
  private previousBrushY = 0;
  private visibleX = 0;
  private visibleY = 0;

  constructor(private readonly input: SandboxInput | null, seed: number, extraLights: number, benchmark = false) {
    this.emitterCapacity = 1 + extraLights + USER_LIGHTS;
    this.lights = Array.from({ length: this.emitterCapacity }, () => new LightSource(0, 0, 0, COLORS[0], 0));
    const random = new Rng(seed);
    this.buildWorld(random);
    this.addLight(166, 164, 13, 0, 14);
    for (let i = 0; i < extraLights; i++) {
      this.addLight(22 + random.next() * (benchmark ? this.world.width - 44 : 686),
                    26 + random.next() * (benchmark ? this.world.height - 52 : 372),
                    3 + random.next(), i % COLORS.length, 1.8 + random.next() * 1.2);
    }
  }

  private buildWorld(random: Rng): void {
    const world = this.world;
    world.fillRect(20, 26, 392, 14, Material.stone);
    world.fillRect(464, 26, 365, 14, Material.stone);
    world.fillRect(20, 40, 14, 279, Material.stone);
    world.fillRect(20, 319, 220, 25, Material.moss);
    world.fillRect(297, 319, 316, 25, Material.stone);
    world.fillRect(613, 269, 18, 75, Material.stone);

    world.fillRect(227, 106, 18, 138, Material.moss);
    world.fillRect(243, 227, 50, 17, Material.moss);
    world.paint(439, 252, 33, Material.crystal);
    world.paint(472, 257, 24, Material.crystal);
    world.fillRect(490, 106, 107, 14, Material.stone);
    world.fillRect(559, 120, 13, 43, Material.crystal);
    world.paint(547, 91, 9, Material.glow);
    world.paint(92, 273, 8, Material.glow);
    world.paint(677, 177, 15, Material.glow);

    world.fillRect(680, 301, 295, 20, Material.moss);
    world.fillRect(940, 87, 23, 214, Material.stone);
    world.fillRect(770, 528, 539, 26, Material.stone);
    world.fillRect(338, 692, 420, 19, Material.moss);
    world.paint(1018, 408, 17, Material.glow);
    world.paint(1301, 617, 35, Material.crystal);

    for (let i = 0; i < 35; i++) {
      const x = 68 + Math.floor(random.next() * 1440);
      const y = 383 + Math.floor(random.next() * 460);
      const radius = 7 + Math.floor(random.next() * 21);
      world.paint(x, y, radius, i % 11 === 0 ? Material.glow : 1 + i % 3);
    }
  }

  readonly simulate = (dt: number): void => {
    if (!this.input) return;
    const state = this.inputState;
    this.input.read(state);
    const dx = Number((state.held & Action.right) !== 0) - Number((state.held & Action.left) !== 0);
    const dy = Number((state.held & Action.down) !== 0) - Number((state.held & Action.up) !== 0);
    const speed = dx !== 0 && dy !== 0 ? CAMERA_SPEED * Math.SQRT1_2 : CAMERA_SPEED;
    this.camera.move(dx * speed * dt + state.panX, dy * speed * dt + state.panY);

    if (state.pressed & Action.orange) this.selectedColor = 0;
    if (state.pressed & Action.cyan) this.selectedColor = 1;
    if (state.pressed & Action.red) this.selectedColor = 2;
    if (state.pressed & Action.purple) this.selectedColor = 3;
    if (state.pressed & Action.bounce) this.bounceEnabled = !this.bounceEnabled;
    if (state.pressed & Action.clear) {
      this.lightCount = 0;
      this.lightRevision++;
    }
    if (state.placeLight) this.addLight(this.visibleX + state.lightX, this.visibleY + state.lightY, 10, this.selectedColor, 14);

    if (state.brush !== Brush.idle) {
      const x = this.visibleX + state.pointerX;
      const y = this.visibleY + state.pointerY;
      const material = state.brush === Brush.erase ? Material.air : this.selectedMaterial;
      if (state.strokeStarted) {
        this.world.stroke(this.visibleX + state.strokeX, this.visibleY + state.strokeY, x, y, BRUSH_RADIUS, material);
      } else if (this.previousBrush === state.brush) {
        this.world.stroke(this.previousBrushX, this.previousBrushY, x, y, BRUSH_RADIUS, material);
      } else {
        this.world.paint(x, y, BRUSH_RADIUS, material);
      }
      this.previousBrushX = x;
      this.previousBrushY = y;
    }
    this.previousBrush = state.brush;
  };

  seekBenchmarkCamera(timeMs: number): void {
    const progress = 1 - Math.abs((timeMs % 12000) / 6000 - 1);
    this.camera.move(progress * (this.world.width - VIEW_WIDTH) - this.camera.x,
                     progress * (this.world.height - VIEW_HEIGHT) - this.camera.y);
  }

  readonly buildFrame = (frame: RenderFrame, alpha: number): void => {
    this.camera.writeView(frame, alpha);
    this.visibleX = frame.cameraX;
    this.visibleY = frame.cameraY;
    frame.bounceEnabled = this.bounceEnabled;
    frame.lightRevision = this.lightRevision;
    for (let i = 0; i < this.lightCount; i++) {
      const { x, y, radius, color, power } = this.lights[i];
      frame.addEmitter(x, y, radius, color.r, color.g, color.b, power);
    }
  };

  private addLight(x: number, y: number, radius: number, color: number, power: number): void {
    if (this.lightCount === this.lights.length) return;
    const light = this.lights[this.lightCount++];
    light.x = x;
    light.y = y;
    light.radius = radius;
    light.color = COLORS[color];
    light.power = power;
    this.lightRevision++;
  }
}
