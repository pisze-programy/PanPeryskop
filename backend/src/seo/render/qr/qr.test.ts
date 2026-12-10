import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeQrMatrix, renderQrSvg, type QrEcLevel, type QrMatrix } from './index';

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

function initGf(): void {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
  }
}

initGf();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function evalSyndromeAt(block: number[], root: number): number {
  let val = 0;
  for (const cw of block) {
    val = gfMul(val, root) ^ cw;
  }
  return val;
}

function rsSyndromeZero(block: number[], ecCount: number): boolean {
  return Array.from({ length: ecCount }, (_, i) => evalSyndromeAt(block, GF_EXP[i])).every((val) => val === 0);
}

function maskMatches(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

const ALIGN: readonly (readonly number[])[] = [
  [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
];

const BLOCKS_L: Record<number, { ec: number; g1: [number, number]; g2: [number, number] }> = {
  1: { ec: 7, g1: [1, 19], g2: [0, 0] },
  2: { ec: 10, g1: [1, 34], g2: [0, 0] },
  3: { ec: 15, g1: [1, 55], g2: [0, 0] },
  4: { ec: 20, g1: [1, 80], g2: [0, 0] },
  5: { ec: 26, g1: [1, 108], g2: [0, 0] },
  6: { ec: 18, g1: [2, 68], g2: [0, 0] },
  7: { ec: 20, g1: [2, 78], g2: [0, 0] },
  8: { ec: 24, g1: [2, 97], g2: [0, 0] },
  9: { ec: 30, g1: [2, 116], g2: [0, 0] },
  10: { ec: 18, g1: [2, 68], g2: [2, 69] },
};

const BLOCKS_M: Record<number, { ec: number; g1: [number, number]; g2: [number, number] }> = {
  1: { ec: 10, g1: [1, 16], g2: [0, 0] },
  2: { ec: 16, g1: [1, 28], g2: [0, 0] },
  3: { ec: 26, g1: [1, 44], g2: [0, 0] },
  4: { ec: 18, g1: [2, 32], g2: [0, 0] },
  5: { ec: 24, g1: [2, 43], g2: [0, 0] },
  6: { ec: 16, g1: [4, 27], g2: [0, 0] },
  7: { ec: 18, g1: [4, 31], g2: [0, 0] },
  8: { ec: 22, g1: [2, 38], g2: [2, 39] },
  9: { ec: 22, g1: [3, 36], g2: [2, 37] },
  10: { ec: 26, g1: [4, 43], g2: [1, 44] },
};

function isFinderRegion(size: number, r: number, c: number): boolean {
  if (r <= 8 && c <= 8) return true;
  if (r <= 8 && c >= size - 8) return true;
  return r >= size - 8 && c <= 8;
}

function isVersionRegion(version: number, size: number, r: number, c: number): boolean {
  if (version < 7) return false;
  if (r < 6 && c >= size - 11 && c <= size - 9) return true;
  return c < 6 && r >= size - 11 && r <= size - 9;
}

function matchesAlignmentCenter(size: number, ar: number, ac: number, r: number, c: number): boolean {
  if (isFinderRegion(size, ar, ac)) return false;
  return Math.abs(r - ar) <= 2 && Math.abs(c - ac) <= 2;
}

function isAlignmentCell(version: number, size: number, r: number, c: number): boolean {
  const centers = ALIGN[version];
  return centers.some((ar) => centers.some((ac) => matchesAlignmentCenter(size, ar, ac, r, c)));
}

function isFunctionModule(version: number, size: number, r: number, c: number): boolean {
  if (r === 6 || c === 6) return true;
  if (isFinderRegion(size, r, c)) return true;
  if (isVersionRegion(version, size, r, c)) return true;
  return isAlignmentCell(version, size, r, c);
}

function readFormatBitsCopy1(modules: boolean[][]): number {
  const rows = [8, 8, 8, 8, 8, 8, 8, 8, 7, 5, 4, 3, 2, 1, 0];
  const cols = [0, 1, 2, 3, 4, 5, 7, 8, 8, 8, 8, 8, 8, 8, 8];
  let bits = 0;
  for (let i = 0; i < 15; i++) {
    bits = (bits << 1) | (modules[rows[i]][cols[i]] ? 1 : 0);
  }
  return bits ^ 0x5412;
}

function readFormatBitsCopy2(modules: boolean[][]): number {
  const size = modules.length;
  let bits = 0;
  for (let i = 0; i < 7; i++) {
    bits = (bits << 1) | (modules[size - 1 - i][8] ? 1 : 0);
  }
  for (let i = 0; i < 8; i++) {
    bits = (bits << 1) | (modules[8][size - 8 + i] ? 1 : 0);
  }
  return bits ^ 0x5412;
}

function readCellBit(qr: QrMatrix, r: number, c: number, bits: number[]): void {
  if (isFunctionModule(qr.version, qr.size, r, c)) return;
  const dark = qr.modules[r][c];
  const unmasked = maskMatches(qr.mask, r, c) ? !dark : dark;
  bits.push(unmasked ? 1 : 0);
}

function readColumnPairBits(qr: QrMatrix, rightCol: number, upward: boolean, bits: number[]): void {
  for (let step = 0; step < qr.size; step++) {
    const r = upward ? qr.size - 1 - step : step;
    readCellBit(qr, r, rightCol, bits);
    readCellBit(qr, r, rightCol - 1, bits);
  }
}

function dataColumns(size: number): number[] {
  const cols: number[] = [];
  let col = size - 1;
  while (col >= 1) {
    col = col === 6 ? 5 : col;
    cols.push(col);
    col -= 2;
  }
  return cols;
}

function packByte(bits: number[], offset: number): number {
  let val = 0;
  for (let b = 0; b < 8; b++) {
    val = (val << 1) | bits[offset + b];
  }
  return val;
}

function readUnmaskedCodewords(qr: QrMatrix): number[] {
  const bits: number[] = [];
  const cols = dataColumns(qr.size);
  for (let idx = 0; idx < cols.length; idx++) {
    readColumnPairBits(qr, cols[idx], (idx & 1) === 0, bits);
  }
  const codewords: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    codewords.push(packByte(bits, i));
  }
  return codewords;
}

function fillDataColumn(blocks: number[][], index: number, codewords: number[], cursor: { pos: number }): void {
  for (const block of blocks.filter((entry) => index < entry.length)) {
    block[index] = codewords[cursor.pos++];
  }
}

function fillEcColumn(blocks: number[][], index: number, codewords: number[], cursor: { pos: number }): void {
  for (const block of blocks) {
    block[index] = codewords[cursor.pos++];
  }
}

function appendByteBits(byte: number, bitStream: number[]): void {
  for (let i = 7; i >= 0; i--) {
    bitStream.push((byte >>> i) & 1);
  }
}

function decodeBytePayload(qr: QrMatrix, ecLevel: QrEcLevel): string {
  const codewords = readUnmaskedCodewords(qr);
  const spec = (ecLevel === 'M' ? BLOCKS_M : BLOCKS_L)[qr.version];
  const blockCount = spec.g1[0] + spec.g2[0];
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  for (let i = 0; i < spec.g1[0]; i++) {
    dataBlocks.push(new Array<number>(spec.g1[1]).fill(0));
    ecBlocks.push(new Array<number>(spec.ec).fill(0));
  }
  for (let i = 0; i < spec.g2[0]; i++) {
    dataBlocks.push(new Array<number>(spec.g2[1]).fill(0));
    ecBlocks.push(new Array<number>(spec.ec).fill(0));
  }
  const cursor = { pos: 0 };
  const maxData = Math.max(spec.g1[1], spec.g2[1]);
  for (let i = 0; i < maxData; i++) {
    fillDataColumn(dataBlocks, i, codewords, cursor);
  }
  for (let i = 0; i < spec.ec; i++) {
    fillEcColumn(ecBlocks, i, codewords, cursor);
  }
  for (let b = 0; b < blockCount; b++) {
    assert.equal(rsSyndromeZero([...dataBlocks[b], ...ecBlocks[b]], spec.ec), true, `RS syndrome failed for block ${b}`);
  }
  const stream = dataBlocks.flat();
  const bitStream: number[] = [];
  for (const byte of stream) {
    appendByteBits(byte, bitStream);
  }
  const readBits = (start: number, len: number) => {
    let val = 0;
    for (let i = 0; i < len; i++) val = (val << 1) | bitStream[start + i];
    return val;
  };
  const mode = readBits(0, 4);
  assert.equal(mode, 0b0100, 'QR mode must be byte mode');
  const lenBits = qr.version >= 10 ? 16 : 8;
  const length = readBits(4, lenBits);
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    bytes[i] = readBits(4 + lenBits + i * 8, 8);
  }
  return new TextDecoder().decode(bytes);
}

test('QR encoder produces spec-compliant matrices that round-trip with zero Reed-Solomon errors', () => {
  const samples: Array<{ text: string; ec: QrEcLevel; expectedVersion: number }> = [
    { text: 'panperyskop.app', ec: 'L', expectedVersion: 1 },
    { text: 'https://panperyskop.app/', ec: 'L', expectedVersion: 2 },
    {
      text: 'https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=seo_wakacje&mt=8',
      ec: 'L',
      expectedVersion: 4,
    },
    {
      text: 'https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=seo_wakacje&mt=8',
      ec: 'M',
      expectedVersion: 5,
    },
    {
      text: `https://panperyskop.app/wakacje/egipt?ref=${'a'.repeat(75)}`,
      ec: 'M',
      expectedVersion: 7,
    },
    {
      text: `https://panperyskop.app/wakacje/egipt?ref=${'a'.repeat(100)}`,
      ec: 'M',
      expectedVersion: 8,
    },
    {
      text: `https://panperyskop.app/wakacje/egipt?ref=${'a'.repeat(130)}`,
      ec: 'M',
      expectedVersion: 9,
    },
    {
      text: `https://panperyskop.app/city-break/barcelona?tag=${'x'.repeat(200)}`,
      ec: 'L',
      expectedVersion: 10,
    },
  ];

  for (const sample of samples) {
    const qr = encodeQrMatrix(sample.text, sample.ec);
    assert.equal(qr.version, sample.expectedVersion);
    assert.equal(qr.size, 17 + 4 * sample.expectedVersion);
    assert.equal(qr.modules[qr.size - 8][8], true, 'dark module must be set');
    assert.equal(readFormatBitsCopy1(qr.modules), readFormatBitsCopy2(qr.modules), 'both format copies must match');
    const decoded = decodeBytePayload(qr, sample.ec);
    assert.equal(decoded, sample.text);
  }
});

test('renderQrSvg outputs compact valid inline SVG under 3 KB for App Store campaign URLs', () => {
  const url = 'https://apps.apple.com/pl/app/pan-peryskop/id6803138750?ct=seo_wakacje&mt=8';
  const svg = renderQrSvg(url, { ecLevel: 'L', quietZone: 2, sizePx: 136 });
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(svg.includes('viewBox="0 0 37 37"'));
  assert.ok(svg.includes('shape-rendering="crispEdges"'));
  assert.ok(Buffer.byteLength(svg, 'utf8') < 3000, `expected <3000 bytes, got ${Buffer.byteLength(svg, 'utf8')}`);
  assert.equal(svg, renderQrSvg(url, { ecLevel: 'L', quietZone: 2, sizePx: 136 }));
});
