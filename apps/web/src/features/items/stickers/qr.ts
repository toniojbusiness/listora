// A QR code for a sticker: the text in byte mode at error correction level M, as the app's own
// stickers have it (`StickerSheet.qrImage`, correction level "M"). Written here because the web
// app's dependencies are fixed (docs/features/web.md) and a sticker's text is short: versions 1
// to 6 (up to 106 bytes) are all it needs. The app's own reader scans a sticker made here in a
// test (`WebStickerTests`), which is what holds this to the real thing.
//
// The steps are the standard's (ISO/IEC 18004): the bytes with their mode and count, padded;
// Reed-Solomon error correction per block; the function patterns; the codewords zigzagged into
// what is left; the mask with the lowest penalty; the format bits.

/** A QR code: `size` modules a side; `dark(x, y)` is one module, `x` across and `y` down. */
export interface QrCode {
  readonly size: number;
  readonly dark: (x: number, y: number) => boolean;
}

interface Version {
  /** Data codewords in all blocks together. */
  readonly dataCodewords: number;
  /** Error correction codewords in each block. */
  readonly ecPerBlock: number;
  readonly blocks: number;
}

// Level M, versions 1 to 6 (the standard's table 9). Every block of a version is the same size.
const VERSIONS: readonly Version[] = [
  { dataCodewords: 16, ecPerBlock: 10, blocks: 1 },
  { dataCodewords: 28, ecPerBlock: 16, blocks: 1 },
  { dataCodewords: 44, ecPerBlock: 26, blocks: 1 },
  { dataCodewords: 64, ecPerBlock: 18, blocks: 2 },
  { dataCodewords: 86, ecPerBlock: 24, blocks: 2 },
  { dataCodewords: 108, ecPerBlock: 16, blocks: 4 },
];

/** The most bytes a sticker's text can have here (version 6, level M). */
export const MAX_QR_BYTES = 106;

/** `text` as a QR code; throws a `RangeError` for more than `MAX_QR_BYTES` bytes of UTF-8. */
export function qrCode(text: string): QrCode {
  const bytes = new TextEncoder().encode(text);
  const index = VERSIONS.findIndex((version) => bytes.length <= version.dataCodewords - 2);
  const version = VERSIONS[index];
  if (version === undefined) {
    throw new RangeError(`too long for a sticker's QR code: ${String(bytes.length)} bytes`);
  }
  const number = index + 1;
  const size = 17 + 4 * number;
  const grid = new Grid(size);
  drawFunctionPatterns(grid, number);
  drawCodewords(grid, withErrorCorrection(dataCodewords(bytes, version), version));
  const mask = bestMask(grid);
  applyMask(grid, mask);
  drawFormatBits(grid, mask);
  return { size, dark: (x, y) => grid.get(x, y) };
}

/** The modules, and which of them are function patterns (never masked, never data). */
class Grid {
  readonly size: number;
  readonly #dark: Uint8Array;
  readonly #isFunction: Uint8Array;

  constructor(size: number) {
    this.size = size;
    this.#dark = new Uint8Array(size * size);
    this.#isFunction = new Uint8Array(size * size);
  }

  get(x: number, y: number): boolean {
    return this.#dark[y * this.size + x] === 1;
  }

  isFunction(x: number, y: number): boolean {
    return this.#isFunction[y * this.size + x] === 1;
  }

  set(x: number, y: number, dark: boolean): void {
    this.#dark[y * this.size + x] = dark ? 1 : 0;
  }

  setFunction(x: number, y: number, dark: boolean): void {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    this.set(x, y, dark);
    this.#isFunction[y * this.size + x] = 1;
  }
}

/** Mode, count, the bytes, the terminator, and the pad bytes, as the version's data codewords. */
function dataCodewords(bytes: Uint8Array, version: Version): Uint8Array {
  const bits: number[] = [];
  const push = (value: number, length: number): void => {
    for (let bit = length - 1; bit >= 0; bit -= 1) bits.push((value >>> bit) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, 8); // the count is 8 bits up to version 9
  for (const byte of bytes) push(byte, 8);
  const capacity = version.dataCodewords * 8;
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
  const codewords = new Uint8Array(version.dataCodewords);
  bits.forEach((bit, position) => {
    codewords[position >>> 3] = (codewords[position >>> 3] ?? 0) | (bit << (7 - (position & 7)));
  });
  return codewords;
}

/** The blocks' data codewords interleaved, then their error correction codewords interleaved. */
function withErrorCorrection(data: Uint8Array, version: Version): Uint8Array {
  const perBlock = version.dataCodewords / version.blocks;
  const divisor = reedSolomonDivisor(version.ecPerBlock);
  const blocks = Array.from({ length: version.blocks }, (_, block) => {
    const codewords = data.subarray(block * perBlock, (block + 1) * perBlock);
    return { data: codewords, ec: reedSolomonRemainder(codewords, divisor) };
  });
  const out: number[] = [];
  for (let position = 0; position < perBlock; position += 1) {
    for (const block of blocks) out.push(block.data[position] ?? 0);
  }
  for (let position = 0; position < version.ecPerBlock; position += 1) {
    for (const block of blocks) out.push(block.ec[position] ?? 0);
  }
  return Uint8Array.from(out);
}

/** A product in GF(2^8) modulo x^8 + x^4 + x^3 + x^2 + 1. */
function multiply(left: number, right: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((right >>> bit) & 1) * left;
  }
  return product & 0xff;
}

/** The generator polynomial of `degree`, highest power first, without its leading 1. */
function reedSolomonDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let step = 0; step < degree; step += 1) {
    for (let position = 0; position < degree; position += 1) {
      result[position] = multiply(result[position] ?? 0, root) ^ (result[position + 1] ?? 0);
    }
    root = multiply(root, 0x02);
  }
  return result;
}

/** What is left of `data` divided by the generator: a block's error correction codewords. */
function reedSolomonRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (const byte of data) {
    const factor = byte ^ (result[0] ?? 0);
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    divisor.forEach((coefficient, position) => {
      result[position] = (result[position] ?? 0) ^ multiply(coefficient, factor);
    });
  }
  return result;
}

/** The timing lines, the three finders, the alignment square, and room for the format bits. */
function drawFunctionPatterns(grid: Grid, version: number): void {
  const { size } = grid;
  for (let position = 0; position < size; position += 1) {
    grid.setFunction(6, position, position % 2 === 0);
    grid.setFunction(position, 6, position % 2 === 0);
  }
  for (const [centerX, centerY] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        grid.setFunction(centerX + dx, centerY + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  // Versions 2 to 6 have one alignment square, near the corner with no finder.
  if (version >= 2) {
    const center = size - 7;
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        grid.setFunction(center + dx, center + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  // The format bits' places, filled in once the mask is chosen.
  drawFormatBits(grid, 0);
}

/**
 * The 15 format bits (level M and the mask, with their own error correction), twice: around the
 * top left finder, and split between the other two. The module above the bottom left finder is
 * always dark.
 */
function drawFormatBits(grid: Grid, mask: number): void {
  const { size } = grid;
  const data = mask; // level M is 00, so the five data bits are the mask alone
  let remainder = data;
  for (let step = 0; step < 10; step += 1)
    remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  const bits = ((data << 10) | remainder) ^ 0x5412;
  const bit = (position: number): boolean => ((bits >>> position) & 1) === 1;

  for (let position = 0; position <= 5; position += 1) grid.setFunction(8, position, bit(position));
  grid.setFunction(8, 7, bit(6));
  grid.setFunction(8, 8, bit(7));
  grid.setFunction(7, 8, bit(8));
  for (let position = 9; position < 15; position += 1)
    grid.setFunction(14 - position, 8, bit(position));

  for (let position = 0; position < 8; position += 1)
    grid.setFunction(size - 1 - position, 8, bit(position));
  for (let position = 8; position < 15; position += 1)
    grid.setFunction(8, size - 15 + position, bit(position));
  grid.setFunction(8, size - 8, true);
}

/** The codewords' bits into the modules that are no function pattern, zigzagging up and down. */
function drawCodewords(grid: Grid, codewords: Uint8Array): void {
  const { size } = grid;
  let position = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // the vertical timing line takes a column of its own
    for (let step = 0; step < size; step += 1) {
      for (let column = 0; column < 2; column += 1) {
        const x = right - column;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - step : step;
        if (!grid.isFunction(x, y) && position < codewords.length * 8) {
          const byte = codewords[position >>> 3] ?? 0;
          grid.set(x, y, ((byte >>> (7 - (position & 7))) & 1) === 1);
          position += 1;
        }
      }
    }
  }
}

/** Whether mask `mask` flips the module at `x`, `y`. */
function masks(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

/** Flips the data modules the mask names. Applying the same mask again undoes it. */
function applyMask(grid: Grid, mask: number): void {
  for (let y = 0; y < grid.size; y += 1) {
    for (let x = 0; x < grid.size; x += 1) {
      if (!grid.isFunction(x, y) && masks(mask, x, y)) grid.set(x, y, !grid.get(x, y));
    }
  }
}

/** The mask whose code a scanner reads most easily: the lowest penalty of the eight. */
function bestMask(grid: Grid): number {
  let best = 0;
  let lowest = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    applyMask(grid, mask);
    drawFormatBits(grid, mask);
    const score = penalty(grid);
    if (score < lowest) {
      lowest = score;
      best = mask;
    }
    applyMask(grid, mask);
  }
  return best;
}

/** The standard's four penalties: long runs, 2 by 2 blocks, finder look-alikes, and imbalance. */
function penalty(grid: Grid): number {
  const { size } = grid;
  let score = 0;
  let darkCount = 0;
  for (let line = 0; line < size; line += 1) {
    score += linePenalty(size, (position) => grid.get(position, line));
    score += linePenalty(size, (position) => grid.get(line, position));
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dark = grid.get(x, y);
      if (dark) darkCount += 1;
      if (
        x + 1 < size &&
        y + 1 < size &&
        dark === grid.get(x + 1, y) &&
        dark === grid.get(x, y + 1) &&
        dark === grid.get(x + 1, y + 1)
      ) {
        score += 3;
      }
    }
  }
  // Ten points for each 5% the dark share is away from half.
  const total = size * size;
  score += (Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/** One row or column: runs of five or more of a color, and the finder's 1:1:3:1:1 with light beside it. */
function linePenalty(size: number, dark: (position: number) => boolean): number {
  let score = 0;
  let run = 0;
  let color = false;
  for (let position = 0; position < size; position += 1) {
    if (position > 0 && dark(position) === color) {
      run += 1;
      if (run === 5) score += 3;
      else if (run > 5) score += 1;
    } else {
      color = dark(position);
      run = 1;
    }
  }
  const finder = [true, false, true, true, true, false, true];
  const light = (position: number): boolean => position < 0 || position >= size || !dark(position);
  for (let start = 0; start + 7 <= size; start += 1) {
    if (!finder.every((expected, offset) => dark(start + offset) === expected)) continue;
    const before = [1, 2, 3, 4].every((offset) => light(start - offset));
    const after = [7, 8, 9, 10].every((offset) => light(start + offset));
    if (before || after) score += 40;
  }
  return score;
}
