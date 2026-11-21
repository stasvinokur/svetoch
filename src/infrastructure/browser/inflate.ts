// RFC 1951 symbol tables. Lengths start at symbol 257, distances at symbol 0.
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59,
  67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3,
  4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function badDeflate(): never {
  throw new Error("material.png: повреждён поток zlib/DEFLATE");
}

class BitReader {
  private bitOffset = 0;

  constructor(private readonly bytes: Uint8Array) {}

  read(count: number): number {
    if (this.bitOffset + count > this.bytes.length * 8) badDeflate();
    let index = Math.floor(this.bitOffset / 8);
    const shift = this.bitOffset & 7;
    let value = this.bytes[index] >>> shift;
    for (let filled = 8 - shift; filled < count; filled += 8) {
      value |= this.bytes[++index] << filled;
    }
    this.bitOffset += count;
    return value & ((1 << count) - 1);
  }

  alignByte(): number {
    const offset = Math.ceil(this.bitOffset / 8);
    this.bitOffset = offset * 8;
    return offset;
  }

  readBytes(length: number): Uint8Array {
    const offset = this.alignByte();
    const end = offset + length;
    if (end > this.bytes.length) badDeflate();
    this.bitOffset = end * 8;
    return this.bytes.subarray(offset, end);
  }
}

class Huffman {
  private readonly counts = new Uint16Array(16);
  private readonly symbols: Uint16Array;
  private readonly maxBits: number;

  constructor(lengths: Uint8Array, allowSingle = true) {
    let maxBits = 0;
    for (const length of lengths) {
      if (length === 0) continue;
      this.counts[length]++;
      maxBits = Math.max(maxBits, length);
    }
    this.maxBits = maxBits;
    const offsets = new Uint16Array(16);
    let slots = 1;
    for (let length = 1; length <= maxBits; length++) {
      slots = (slots << 1) - this.counts[length];
      if (slots < 0) badDeflate();
      offsets[length] = offsets[length - 1] + this.counts[length - 1];
    }
    // A literal or distance tree may have a single one-bit symbol.
    // An empty distance tree can only be used in a block without matches.
    if (slots > 0 && (!allowSingle || maxBits > 1)) badDeflate();
    this.symbols = new Uint16Array(lengths.length);
    for (let symbol = 0; symbol < lengths.length; symbol++) {
      const length = lengths[symbol];
      if (length !== 0) this.symbols[offsets[length]++] = symbol;
    }
  }

  read(bits: BitReader): number {
    let code = 0;
    let first = 0;
    let offset = 0;
    // Canonical Huffman codes arrive most significant bit first.
    for (let length = 1; length <= this.maxBits; length++) {
      code = (code << 1) | bits.read(1);
      const count = this.counts[length];
      if (code < first + count) return this.symbols[offset + code - first];
      first = (first + count) << 1;
      offset += count;
    }
    return badDeflate();
  }
}

const FIXED_LITERALS = new Huffman(new Uint8Array(288).fill(8).fill(9, 144, 256).fill(7, 256, 280));
const FIXED_DISTANCES = new Huffman(new Uint8Array(32).fill(5));

function dynamicTrees(bits: BitReader): [Huffman, Huffman] {
  const literals = bits.read(5) + 257;
  const distances = bits.read(5) + 1;
  const codeLengths = bits.read(4) + 4;
  if (literals > 286) badDeflate();
  const alphabet = new Uint8Array(19);
  for (let i = 0; i < codeLengths; i++) alphabet[CODE_LENGTH_ORDER[i]] = bits.read(3);
  const codes = new Huffman(alphabet, false);
  const lengths = new Uint8Array(literals + distances);
  for (let i = 0; i < lengths.length;) {
    const symbol = codes.read(bits);
    if (symbol <= 15) {
      lengths[i++] = symbol;
      continue;
    }
    if (symbol === 16 && i === 0) badDeflate();
    const count = symbol === 16 ? 3 + bits.read(2) : symbol === 17 ? 3 + bits.read(3) : 11 + bits.read(7);
    if (i + count > lengths.length) badDeflate();
    if (symbol === 16) lengths.fill(lengths[i - 1], i, i + count);
    i += count;
  }
  if (!lengths[256]) badDeflate();
  return [new Huffman(lengths.subarray(0, literals)), new Huffman(lengths.subarray(literals))];
}

function adler32(bytes: Uint8Array): number {
  const modulus = 65_521;
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a += byte;
    if (a >= modulus) a -= modulus;
    b += a;
    if (b >= modulus) b -= modulus;
  }
  return b * 65_536 + a;
}

/** Decode a PNG zlib stream (RFC 1950) into the scanline size declared by IHDR. */
export function inflateZlib(bytes: Uint8Array, length: number): Uint8Array {
  const [cmf, flags] = bytes;
  if (bytes.length < 6 || (cmf & 15) !== 8 || (cmf >> 4) > 7 || (flags & 32)
      || ((cmf << 8) | flags) % 31 !== 0) badDeflate();
  const windowSize = 1 << ((cmf >> 4) + 8);
  const trailer = bytes.length - 4;
  const deflate = bytes.subarray(2, trailer);
  const bits = new BitReader(deflate);
  const output = new Uint8Array(length);
  let offset = 0;
  let last: number;
  do {
    last = bits.read(1);
    const kind = bits.read(2);
    if (kind === 0) {
      bits.alignByte();
      const count = bits.read(16);
      if ((count ^ bits.read(16)) !== 0xffff || offset + count > output.length) badDeflate();
      output.set(bits.readBytes(count), offset);
      offset += count;
      continue;
    }
    if (kind === 3) badDeflate();
    const [literals, distances] = kind === 1 ? [FIXED_LITERALS, FIXED_DISTANCES] : dynamicTrees(bits);
    for (;;) {
      const symbol = literals.read(bits);
      if (symbol === 256) break;
      if (symbol < 256) {
        if (offset === output.length) badDeflate();
        output[offset++] = symbol;
        continue;
      }
      const lengthCode = symbol - 257;
      if (lengthCode >= LENGTH_BASE.length) badDeflate();
      const count = LENGTH_BASE[lengthCode] + bits.read(LENGTH_EXTRA[lengthCode]);
      const distanceCode = distances.read(bits);
      if (distanceCode >= DISTANCE_BASE.length) badDeflate();
      const extra = Math.max(0, (distanceCode >> 1) - 1);
      const distance = DISTANCE_BASE[distanceCode] + bits.read(extra);
      if (distance > offset || distance > windowSize || offset + count > output.length) badDeflate();
      // The source can overlap the output as a match repeats within itself.
      for (let i = 0; i < count; i++, offset++) output[offset] = output[offset - distance];
    }
  } while (!last);
  const checksum = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(trailer);
  if (offset !== length || bits.alignByte() !== deflate.length || adler32(output) !== checksum) badDeflate();
  return output;
}
