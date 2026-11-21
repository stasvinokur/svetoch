import type { RenderFrame } from "@app/dto/render-frame";
import type { LightSample } from "@app/ports/light-probe";
import type { RcTarget } from "./rc-resources";

const SIZE = 4;
export const PLAYER_PROBE_PIXELS = SIZE * SIZE;
const COMPONENTS = PLAYER_PROBE_PIXELS * 4;
const MAX_AGE_SECONDS = 0.55;
const MAX_DISTANCE = 40;

type Sample = { -readonly [Key in keyof LightSample]: LightSample[Key] };

function decodeByte(value: number): number {
  return 16 * (value / 255) ** 2;
}

/** Read RGB in linear light. Alpha holds transport data, not irradiance. */
export function averageProbePixels(pixels: Uint8Array | Float32Array, sample: Sample, components = pixels.length): void {
  const bytes = pixels instanceof Uint8Array;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < components; i += 4) {
    r += bytes ? decodeByte(pixels[i]) : pixels[i];
    g += bytes ? decodeByte(pixels[i + 1]) : pixels[i + 1];
    b += bytes ? decodeByte(pixels[i + 2]) : pixels[i + 2];
  }
  const scale = 4 / components;
  sample.r = r * scale;
  sample.g = g * scale;
  sample.b = b * scale;
  sample.brightness = sample.r * 0.2126 + sample.g * 0.7152 + sample.b * 0.0722;
}

export function playerProbeStart(coordinate: number, size: number): number {
  return Math.max(0, Math.min(size - SIZE, Math.round(coordinate) - SIZE / 2));
}

export class ProbeReadback {
  private readonly buffer: WebGLBuffer | null;
  private readonly pixels: Uint8Array | Float32Array;
  private readonly type: number;
  private readonly sample: Sample = { x: 0, y: 0, timeMs: -1, r: 0, g: 0, b: 0, brightness: 0 };
  private readonly pendingIndices: Uint8Array;
  private readonly pointValues: Float32Array;
  private pendingCount = 0;
  private pendingSceneTime = -Infinity;
  private sceneTime = -Infinity;
  private skipPending = false;
  private fence: WebGLSync | null = null;
  private pendingX = 0;
  private pendingY = 0;
  private pendingTime = 0;

  constructor(private readonly gl: WebGL2RenderingContext, byteFormat: boolean, pointCapacity = 0) {
    this.pendingIndices = new Uint8Array(pointCapacity);
    this.pointValues = new Float32Array(pointCapacity);
    const components = COMPONENTS + pointCapacity * 4;
    this.type = byteFormat ? gl.UNSIGNED_BYTE : gl.FLOAT;
    this.pixels = byteFormat ? new Uint8Array(components) : new Float32Array(components);
    this.buffer = gl.createBuffer();
    if (this.buffer) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, this.pixels.byteLength, gl.STREAM_READ);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    }
  }

  get available(): boolean { return this.buffer !== null && this.fence === null; }

  readLight(x: number, y: number): LightSample | null {
    const sample = this.sample;
    return sample.timeMs >= 0 && Math.hypot(sample.x - x, sample.y - y) <= MAX_DISTANCE ? sample : null;
  }

  readPoints(destination: Float32Array, sceneTime: number): void {
    destination.fill(0);
    if (sceneTime < this.sceneTime || sceneTime - this.sceneTime > MAX_AGE_SECONDS) return;
    const count = Math.min(destination.length, this.pointValues.length);
    for (let i = 0; i < count; i++) destination[i] = this.pointValues[i];
  }

  reset(): void {
    this.sample.timeMs = -1;
    this.sceneTime = -Infinity;
    this.skipPending = true;
  }

  poll(): void {
    const gl = this.gl;
    const fence = this.fence;
    if (!fence) return;
    const status = gl.clientWaitSync(fence, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return;
    gl.deleteSync(fence);
    this.fence = null;
    if (this.skipPending || (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED)) return;

    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.pixels, 0, COMPONENTS + this.pendingCount * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sample = this.sample;
    averageProbePixels(this.pixels, sample, COMPONENTS);
    sample.x = this.pendingX;
    sample.y = this.pendingY;
    sample.timeMs = this.pendingTime;
    this.pointValues.fill(0);
    for (let i = 0; i < this.pendingCount; i++) {
      const offset = COMPONENTS + i * 4;
      const r = this.pixels[offset];
      const g = this.pixels[offset + 1];
      const b = this.pixels[offset + 2];
      // The three channels have equal weight for excitation by colored light.
      this.pointValues[this.pendingIndices[i]] = this.type === gl.UNSIGNED_BYTE
        ? (decodeByte(r) + decodeByte(g) + decodeByte(b)) / 3
        : (r + g + b) / 3;
    }
    this.sceneTime = this.pendingSceneTime;
  }

  issue(target: RcTarget, x: number, y: number, worldX: number, worldY: number, timeMs: number): void {
    this.pendingCount = 0;
    this.issueRead(target, playerProbeStart(x, target.width), playerProbeStart(y, target.height),
      SIZE, SIZE, worldX, worldY, timeMs);
  }

  issueStrip(target: RcTarget, frame: RenderFrame, timeMs: number): void {
    const count = this.pendingCount = frame.probeCount;
    for (let i = 0; i < count; i++) this.pendingIndices[i] = frame.probeIndices[i];
    this.pendingSceneTime = frame.sceneTime;
    this.issueRead(target, 0, 0, PLAYER_PROBE_PIXELS + count, 1, frame.probeX, frame.probeY, timeMs);
  }

  private issueRead(
    target: RcTarget, x: number, y: number, width: number, height: number,
    worldX: number, worldY: number, timeMs: number,
  ): void {
    const gl = this.gl;
    this.skipPending = false;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.readPixels(x, y, width, height, gl.RGBA, this.type, 0);
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    this.pendingX = worldX;
    this.pendingY = worldY;
    this.pendingTime = timeMs;
  }

  destroy(): void {
    if (this.fence) this.gl.deleteSync(this.fence);
    this.gl.deleteBuffer(this.buffer);
  }
}
