// @ts-expect-error Node built-in types are outside the project's browser type configuration.
import { Buffer } from "node:buffer";
// @ts-expect-error Node built-in types are outside the project's browser type configuration.
import { readFileSync } from "node:fs";
// @ts-expect-error Node built-in types are outside the project's browser type configuration.
import { constants, deflateSync, inflateSync } from "node:zlib";
import { expect, test, vi } from "vitest";
import { inflateZlib } from "@infra/browser/inflate";
import { decodeMaterialPng } from "@infra/browser/material-png";

// Run the same PNG filters over scanlines produced by an independent inflater.
class NodeZlibStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(format: string) {
    expect(format).toBe("deflate");
    const chunks: Uint8Array[] = [];
    super({
      transform(chunk) { chunks.push(chunk); },
      flush(controller) { controller.enqueue(inflateSync(Buffer.concat(chunks))); },
    });
  }
}

test("decodes zone 1 material IDs without DecompressionStream", async () => {
  const path = new URL("../../assets/zones/zone1/material.png", import.meta.url);
  const buffer = new Uint8Array(readFileSync(path)).buffer;
  try {
    vi.stubGlobal("DecompressionStream", NodeZlibStream);
    const reference = await decodeMaterialPng(buffer);
    vi.stubGlobal("DecompressionStream", undefined);
    const fallback = await decodeMaterialPng(buffer);
    expect([fallback.width, fallback.height]).toEqual([3200, 416]);
    expect([fallback.width, fallback.height]).toEqual([reference.width, reference.height]);
    expect(Buffer.compare(fallback.pixels, reference.pixels)).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each([
  { kind: 0, options: { level: 0 } },
  { kind: 1, options: { strategy: constants.Z_FIXED } },
  { kind: 2, options: { level: 6 } },
])("inflates DEFLATE block type $kind and bounds the output", ({ kind, options }) => {
  const input = Buffer.from("AABBCCAD".repeat(2000));
  const encoded = deflateSync(input, options);
  expect((encoded[2] >> 1) & 3).toBe(kind);
  expect(Buffer.compare(inflateZlib(encoded, input.length), input)).toBe(0);
  expect(() => inflateZlib(encoded, input.length - 1)).toThrow(/повреждён поток/);
  expect(() => inflateZlib(encoded, input.length + 1)).toThrow(/повреждён поток/);
  const corrupted = Buffer.from(encoded);
  corrupted[corrupted.length - 1] ^= 1;
  expect(() => inflateZlib(corrupted, input.length)).toThrow(/повреждён поток/);
});
