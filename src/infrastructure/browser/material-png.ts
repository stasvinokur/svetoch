import { inflateZlib } from "./inflate";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const IHDR = 0x49484452;
const IDAT = 0x49444154;
const IEND = 0x49454e44;

function badPng(): never {
  throw new Error("material.png: требуется PNG grayscale 8-bit без чересстрочной развёртки");
}

function paeth(left: number, up: number, diagonal: number): number {
  const estimate = left + up - diagonal;
  const a = Math.abs(estimate - left);
  const b = Math.abs(estimate - up);
  const c = Math.abs(estimate - diagonal);
  return a <= b && a <= c ? left : b <= c ? up : diagonal;
}

async function inflate(chunks: Uint8Array<ArrayBuffer>[], length: number): Promise<Uint8Array> {
  const dataBlob = new Blob(chunks);
  if (typeof DecompressionStream !== "function") {
    return inflateZlib(new Uint8Array(await dataBlob.arrayBuffer()), length);
  }
  const stream = dataBlob.stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  const data = new Uint8Array(length);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > length) {
      await reader.cancel();
      badPng();
    }
    data.set(value, offset);
    offset += value.length;
  }
  if (offset !== length) badPng();
  return data;
}

/** Read samples as bytes. Image codecs and canvas color management never see the ID map. */
export async function decodeMaterialPng(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (!PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) badPng();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let width = 0;
  let height = 0;
  let ended = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const kind = view.getUint32(offset + 4);
    const data = offset + 8;
    const end = data + length;
    if (end + 4 > bytes.length) badPng();
    if (offset === 8 && kind !== IHDR) badPng();
    if (kind === IHDR) {
      if (offset !== 8 || length !== 13) badPng();
      width = view.getUint32(data);
      height = view.getUint32(data + 4);
      if (!width || !height || width > 4096 || height > 4096 || bytes[data + 8] !== 8
          || bytes[data + 9] !== 0 || bytes[data + 10] !== 0 || bytes[data + 11] !== 0
          || bytes[data + 12] !== 0) badPng();
    } else if (kind === IDAT) {
      chunks.push(bytes.subarray(data, end));
    } else if (kind === IEND) {
      ended = length === 0 && end + 4 === bytes.length;
      break;
    }
    offset = end + 4;
  }
  if (!ended || !chunks.length) badPng();
  const scanlines = await inflate(chunks, height * (width + 1));
  const pixels = new Uint8Array(width * height);
  for (let y = 0, src = 0, dst = 0; y < height; y++) {
    const filter = scanlines[src++];
    if (filter > 4) badPng();
    for (let x = 0; x < width; x++, dst++) {
      const left = x > 0 ? pixels[dst - 1] : 0;
      const up = y > 0 ? pixels[dst - width] : 0;
      const diagonal = x > 0 && y > 0 ? pixels[dst - width - 1] : 0;
      const predictor = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up
        : filter === 3 ? (left + up) >> 1 : paeth(left, up, diagonal);
      pixels[dst] = scanlines[src++] + predictor;
    }
  }
  return { width, height, pixels };
}
