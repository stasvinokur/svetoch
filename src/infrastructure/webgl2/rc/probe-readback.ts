import type { LightSample } from "@app/ports/light-probe";
import type { RcTarget } from "./rc-resources";

const SIZE = 4;
const COMPONENTS = SIZE * SIZE * 4;
const MAX_DISTANCE = 40;

type Sample = { -readonly [Key in keyof LightSample]: LightSample[Key] };

function decodeByte(value: number): number {
  return 16 * (value / 255) ** 2;
}

/** Read RGB in linear light. Alpha holds transport data, not irradiance. */
export function averageProbePixels(pixels: Uint8Array | Float32Array, sample: Sample): void {
  const bytes = pixels instanceof Uint8Array;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    r += bytes ? decodeByte(pixels[i]) : pixels[i];
    g += bytes ? decodeByte(pixels[i + 1]) : pixels[i + 1];
    b += bytes ? decodeByte(pixels[i + 2]) : pixels[i + 2];
  }
  const scale = 4 / pixels.length;
  sample.r = r * scale;
  sample.g = g * scale;
  sample.b = b * scale;
  sample.brightness = sample.r * 0.2126 + sample.g * 0.7152 + sample.b * 0.0722;
}

export class ProbeReadback {
  private readonly buffer: WebGLBuffer | null;
  private readonly pixels: Uint8Array | Float32Array;
  private readonly type: number;
  private readonly sample: Sample = { x: 0, y: 0, timeMs: -1, r: 0, g: 0, b: 0, brightness: 0 };
  private fence: WebGLSync | null = null;
  private pendingX = 0;
  private pendingY = 0;
  private pendingTime = 0;

  constructor(private readonly gl: WebGL2RenderingContext, byteFormat: boolean) {
    this.type = byteFormat ? gl.UNSIGNED_BYTE : gl.FLOAT;
    this.pixels = byteFormat ? new Uint8Array(COMPONENTS) : new Float32Array(COMPONENTS);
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

  poll(): void {
    const gl = this.gl;
    const fence = this.fence;
    if (!fence) return;
    const status = gl.clientWaitSync(fence, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return;
    gl.deleteSync(fence);
    this.fence = null;
    if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED) return;

    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.pixels);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sample = this.sample;
    averageProbePixels(this.pixels, sample);
    sample.x = this.pendingX;
    sample.y = this.pendingY;
    sample.timeMs = this.pendingTime;
  }

  issue(target: RcTarget, x: number, y: number, worldX: number, worldY: number, timeMs: number): void {
    const gl = this.gl;
    const left = Math.max(0, Math.min(target.width - SIZE, Math.round(x) - SIZE / 2));
    const top = Math.max(0, Math.min(target.height - SIZE, Math.round(y) - SIZE / 2));
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.readPixels(left, top, SIZE, SIZE, gl.RGBA, this.type, 0);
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
