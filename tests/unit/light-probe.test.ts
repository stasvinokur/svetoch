import { expect, test } from "vitest";
import { averageProbePixels, ProbeReadback } from "@infra/webgl2/rc/probe-readback";

test("averages linear RGBA16F readback and decodes RGBA8 per texel before averaging", () => {
  const linear = new Float32Array(64);
  const bytes = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    const r = i < 8 ? 0 : 8;
    linear.set([r, 1, 0.25, 1], i * 4);
    bytes.set([r, 1, 0.25].map((value) => Math.round(255 * Math.sqrt(value / 16))), i * 4);
  }
  const sample = { x: 8, y: 7, timeMs: 150, r: 0, g: 0, b: 0, brightness: 0 };
  averageProbePixels(linear, sample);
  expect(sample).toMatchObject({ r: 4, g: 1, b: 0.25, x: 8, y: 7, timeMs: 150 });
  expect(sample.brightness).toBeCloseTo(1.58365, 5);
  const floatBrightness = sample.brightness;
  averageProbePixels(bytes, sample);
  expect(sample.r).toBeCloseTo(4, 1);
  expect(sample.g).toBeCloseTo(1, 1);
  expect(sample.b).toBeCloseTo(0.25, 1);
  expect(sample.brightness).toBeCloseTo(floatBrightness, 2);
});

class MemoryReadback {
  readonly PIXEL_PACK_BUFFER = 1;
  readonly STREAM_READ = 2;
  readonly UNSIGNED_BYTE = 3;
  readonly FLOAT = 4;
  readonly READ_FRAMEBUFFER = 5;
  readonly COLOR_ATTACHMENT0 = 6;
  readonly RGBA = 7;
  readonly SYNC_GPU_COMMANDS_COMPLETE = 8;
  readonly TIMEOUT_EXPIRED = 9;
  readonly CONDITION_SATISFIED = 10;
  readonly reads: number[][] = [];
  bound = false;
  ready = false;

  createBuffer() { return {}; }
  bindBuffer(_target: number, buffer: object | null): void { this.bound = buffer !== null; }
  bufferData(): void {}
  bindFramebuffer(): void {}
  readBuffer(): void {}
  readPixels(...args: number[]): void {
    expect(this.bound).toBe(true);
    this.reads.push(args);
  }
  fenceSync() { return {}; }
  clientWaitSync(_sync: object, flags: number, timeout: number): number {
    expect([flags, timeout]).toEqual([0, 0]);
    return this.ready ? this.CONDITION_SATISFIED : this.TIMEOUT_EXPIRED;
  }
  deleteSync(): void {}
  getBufferSubData(_target: number, _offset: number, pixels: Uint8Array): void {
    if (!this.ready || !this.bound) throw new Error("Readback before completion");
    pixels.fill(128);
  }
}

test("keeps the pack buffer reserved until the fence signals and publishes a timestamped local sample", () => {
  const gl = new MemoryReadback();
  const probe = new ProbeReadback(gl as unknown as WebGL2RenderingContext, true);
  const target = { width: 192, height: 120, framebuffer: {}, texture: {} };
  probe.issue(target, 191.7, 1.1, 400, 170, 50);
  expect(gl.reads).toEqual([[188, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, 0]]);
  expect(gl.bound).toBe(false);
  probe.poll();
  expect(probe.available).toBe(false);
  expect(probe.readLight(400, 170)).toBeNull();

  gl.ready = true;
  probe.poll();
  expect(probe.available).toBe(true);
  expect(probe.readLight(402, 170)).toMatchObject({ x: 400, y: 170, timeMs: 50 });
  expect(probe.readLight(400, 170)?.brightness).toBeCloseTo(4.0314);
  expect(probe.readLight(520, 170)).toBeNull();
});
