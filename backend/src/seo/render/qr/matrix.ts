import { rsRemainder } from './galois';

export type QrEcLevel = 'L' | 'M';

export interface QrMatrix {
  version: number;
  size: number;
  ecLevel: QrEcLevel;
  mask: number;
  modules: boolean[][];
}

interface VersionEcSpec {
  version: number;
  totalCodewords: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  remainderBits: number;
}

interface GridState {
  size: number;
  modules: boolean[][];
  isFunc: boolean[][];
}

interface BitCursor {
  index: number;
  bits: number[];
}

const ALIGNMENT_COORDS: readonly (readonly number[])[] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const VERSION_SPECS_L: readonly VersionEcSpec[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 7, g1Blocks: 1, g1Data: 19, g2Blocks: 0, g2Data: 0, remainderBits: 0 },
  { version: 2, totalCodewords: 44, ecPerBlock: 10, g1Blocks: 1, g1Data: 34, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 3, totalCodewords: 70, ecPerBlock: 15, g1Blocks: 1, g1Data: 55, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 4, totalCodewords: 100, ecPerBlock: 20, g1Blocks: 1, g1Data: 80, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 5, totalCodewords: 134, ecPerBlock: 26, g1Blocks: 1, g1Data: 108, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 6, totalCodewords: 172, ecPerBlock: 18, g1Blocks: 2, g1Data: 68, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 7, totalCodewords: 196, ecPerBlock: 20, g1Blocks: 2, g1Data: 78, g2Blocks: 0, g2Data: 0, remainderBits: 0 },
  { version: 8, totalCodewords: 242, ecPerBlock: 24, g1Blocks: 2, g1Data: 97, g2Blocks: 0, g2Data: 0, remainderBits: 0 },
  { version: 9, totalCodewords: 292, ecPerBlock: 30, g1Blocks: 2, g1Data: 116, g2Blocks: 0, g2Data: 0, remainderBits: 0 },
  { version: 10, totalCodewords: 346, ecPerBlock: 18, g1Blocks: 2, g1Data: 68, g2Blocks: 2, g2Data: 69, remainderBits: 0 },
];

const VERSION_SPECS_M: readonly VersionEcSpec[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, remainderBits: 0 },
  { version: 2, totalCodewords: 44, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 3, totalCodewords: 70, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 4, totalCodewords: 100, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 5, totalCodewords: 134, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 6, totalCodewords: 172, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, remainderBits: 7 },
  { version: 7, totalCodewords: 196, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, remainderBits: 0 },
  { version: 8, totalCodewords: 242, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, remainderBits: 0 },
  { version: 9, totalCodewords: 292, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, remainderBits: 0 },
  { version: 10, totalCodewords: 346, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, remainderBits: 0 },
];

const FINDER_PATTERN_A = [true, false, true, true, true, false, true, false, false, false, false];
const FINDER_PATTERN_B = [false, false, false, false, true, false, true, true, true, false, true];

function totalDataCodewords(spec: VersionEcSpec): number {
  return spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
}

function byteCountBits(version: number): number {
  return version >= 10 ? 16 : 8;
}

function fitsBytePayload(spec: VersionEcSpec, byteLen: number): boolean {
  const neededBits = 4 + byteCountBits(spec.version) + byteLen * 8;
  return neededBits <= totalDataCodewords(spec) * 8;
}

function selectVersionSpec(byteLen: number, ecLevel: QrEcLevel): VersionEcSpec {
  const table = ecLevel === 'M' ? VERSION_SPECS_M : VERSION_SPECS_L;
  const spec = table.find((entry) => fitsBytePayload(entry, byteLen));
  if (!spec) throw new Error(`QR payload too long (${byteLen} bytes) for EC ${ecLevel}`);
  return spec;
}

function appendBits(bits: number[], value: number, width: number): void {
  for (let i = width - 1; i >= 0; i--) {
    bits.push((value >>> i) & 1);
  }
}

function packByte(bits: number[], offset: number): number {
  let value = 0;
  for (let b = 0; b < 8; b++) {
    value = (value << 1) | bits[offset + b];
  }
  return value;
}

function fillPadBytes(out: Uint8Array, startIndex: number): void {
  const pads = [0xec, 0x11];
  for (let i = startIndex; i < out.length; i++) {
    out[i] = pads[(i - startIndex) & 1];
  }
}

function bitsToBytes(bits: number[], totalBytes: number): Uint8Array {
  const out = new Uint8Array(totalBytes);
  const limit = Math.min(totalBytes, Math.floor(bits.length / 8));
  for (let i = 0; i < limit; i++) {
    out[i] = packByte(bits, i * 8);
  }
  fillPadBytes(out, limit);
  return out;
}

function encodeDataCodewords(payload: Uint8Array, spec: VersionEcSpec): Uint8Array {
  const capacityBits = totalDataCodewords(spec) * 8;
  const bits: number[] = [];
  appendBits(bits, 0b0100, 4);
  appendBits(bits, payload.length, byteCountBits(spec.version));
  for (const byte of payload) {
    appendBits(bits, byte, 8);
  }
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  appendBits(bits, 0, terminatorLen);
  const padZeroLen = (8 - (bits.length % 8)) % 8;
  appendBits(bits, 0, padZeroLen);
  return bitsToBytes(bits, totalDataCodewords(spec));
}

function splitGroup(
  data: Uint8Array,
  startOffset: number,
  blockCount: number,
  blockSize: number,
  ecPerBlock: number,
  dataBlocks: Uint8Array[],
  ecBlocks: Uint8Array[],
): number {
  let offset = startOffset;
  for (let i = 0; i < blockCount; i++) {
    const slice = data.subarray(offset, offset + blockSize);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecPerBlock));
    offset += blockSize;
  }
  return offset;
}

function splitBlocks(data: Uint8Array, spec: VersionEcSpec): { dataBlocks: Uint8Array[]; ecBlocks: Uint8Array[] } {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  const nextOffset = splitGroup(data, 0, spec.g1Blocks, spec.g1Data, spec.ecPerBlock, dataBlocks, ecBlocks);
  splitGroup(data, nextOffset, spec.g2Blocks, spec.g2Data, spec.ecPerBlock, dataBlocks, ecBlocks);
  return { dataBlocks, ecBlocks };
}

function pushByteIfPresent(block: Uint8Array, index: number, out: number[]): void {
  if (index < block.length) out.push(block[index]);
}

function appendColumnByte(blocks: Uint8Array[], index: number, out: number[]): void {
  for (const block of blocks) {
    pushByteIfPresent(block, index, out);
  }
}

function interleaveCodewords(dataBlocks: Uint8Array[], ecBlocks: Uint8Array[], spec: VersionEcSpec): number[] {
  const out: number[] = [];
  const maxData = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxData; i++) {
    appendColumnByte(dataBlocks, i, out);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    appendColumnByte(ecBlocks, i, out);
  }
  return out;
}

function codewordsToBitStream(codewords: number[], remainderBits: number): number[] {
  const bits: number[] = [];
  for (const cw of codewords) {
    appendBits(bits, cw, 8);
  }
  appendBits(bits, 0, remainderBits);
  return bits;
}

function createGrid(size: number): GridState {
  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const isFunc = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  return { size, modules, isFunc };
}

function setFunc(grid: GridState, r: number, c: number, dark: boolean): void {
  if (r < 0 || c < 0 || r >= grid.size || c >= grid.size) return;
  grid.modules[r][c] = dark;
  grid.isFunc[r][c] = true;
}

function finderDark(dr: number, dc: number): boolean {
  const dist = Math.max(Math.abs(dr), Math.abs(dc));
  return dist !== 2 && dist !== 4;
}

function placeFinderRow(grid: GridState, cr: number, cc: number, dr: number): void {
  for (let dc = -4; dc <= 4; dc++) {
    setFunc(grid, cr + dr, cc + dc, finderDark(dr, dc));
  }
}

function placeFinder(grid: GridState, cr: number, cc: number): void {
  for (let dr = -4; dr <= 4; dr++) {
    placeFinderRow(grid, cr, cc, dr);
  }
}

function placeAlignmentRow(grid: GridState, cr: number, cc: number, dr: number): void {
  for (let dc = -2; dc <= 2; dc++) {
    const dist = Math.max(Math.abs(dr), Math.abs(dc));
    setFunc(grid, cr + dr, cc + dc, dist !== 1);
  }
}

function placeAlignment(grid: GridState, cr: number, cc: number): void {
  if (grid.isFunc[cr][cc]) return;
  for (let dr = -2; dr <= 2; dr++) {
    placeAlignmentRow(grid, cr, cc, dr);
  }
}

function placeAlignmentsForRow(grid: GridState, centers: readonly number[], r: number): void {
  for (const c of centers) {
    placeAlignment(grid, r, c);
  }
}

function placeTimingPatterns(grid: GridState): void {
  for (let i = 8; i < grid.size - 8; i++) {
    const dark = (i & 1) === 0;
    setFunc(grid, 6, i, dark);
    setFunc(grid, i, 6, dark);
  }
}

function reserveFormatCell(grid: GridState, index: number): void {
  if (index === 6) return;
  setFunc(grid, 8, index, false);
  setFunc(grid, index, 8, false);
}

function reserveFormatAreas(grid: GridState): void {
  for (let i = 0; i <= 8; i++) {
    reserveFormatCell(grid, i);
  }
  for (let i = 0; i < 8; i++) {
    setFunc(grid, 8, grid.size - 1 - i, false);
    setFunc(grid, grid.size - 1 - i, 8, false);
  }
  setFunc(grid, grid.size - 8, 8, true);
}

function bchStep(rem: number, generator: number, shift: number, checkBit: number): number {
  return ((rem >>> checkBit) & 1) !== 0 ? rem ^ (generator << shift) : rem;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 5; i >= 0; i--) {
    rem = bchStep(rem, 0x1f25, i, i + 12);
  }
  return (version << 12) | rem;
}

function placeVersionInfo(grid: GridState, version: number): void {
  if (version < 7) return;
  const bits = computeVersionBits(version);
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) === 1;
    const a = grid.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunc(grid, a, b, dark);
    setFunc(grid, b, a, dark);
  }
}

function placeFunctionPatterns(grid: GridState, version: number): void {
  placeFinder(grid, 3, 3);
  placeFinder(grid, 3, grid.size - 4);
  placeFinder(grid, grid.size - 4, 3);
  const centers = ALIGNMENT_COORDS[version];
  for (const r of centers) {
    placeAlignmentsForRow(grid, centers, r);
  }
  placeTimingPatterns(grid);
  reserveFormatAreas(grid);
  placeVersionInfo(grid, version);
}

function placeDataCell(grid: GridState, row: number, col: number, cursor: BitCursor): void {
  if (grid.isFunc[row][col]) return;
  const bit = cursor.index < cursor.bits.length ? cursor.bits[cursor.index] : 0;
  grid.modules[row][col] = bit === 1;
  cursor.index++;
}

function placeColumnPair(grid: GridState, rightCol: number, upward: boolean, cursor: BitCursor): void {
  for (let step = 0; step < grid.size; step++) {
    const row = upward ? grid.size - 1 - step : step;
    placeDataCell(grid, row, rightCol, cursor);
    placeDataCell(grid, row, rightCol - 1, cursor);
  }
}

function dataRightColumns(size: number): number[] {
  const cols: number[] = [];
  let col = size - 1;
  while (col >= 1) {
    col = col === 6 ? 5 : col;
    cols.push(col);
    col -= 2;
  }
  return cols;
}

function placeDataBits(grid: GridState, bits: number[]): void {
  const cursor: BitCursor = { index: 0, bits };
  const cols = dataRightColumns(grid.size);
  for (let idx = 0; idx < cols.length; idx++) {
    placeColumnPair(grid, cols[idx], (idx & 1) === 0, cursor);
  }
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

function computeFormatBits(ecLevel: QrEcLevel, mask: number): number {
  const ecBits = ecLevel === 'L' ? 0b01 : 0b00;
  const data = (ecBits << 3) | mask;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    rem = bchStep(rem, 0x537, i, i + 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function writeFormatInfo(modules: boolean[][], ecLevel: QrEcLevel, mask: number): void {
  const size = modules.length;
  const bits = computeFormatBits(ecLevel, mask);
  const bitAt = (pos: number) => ((bits >>> pos) & 1) === 1;
  const topLeftRows = [8, 8, 8, 8, 8, 8, 8, 8, 7, 5, 4, 3, 2, 1, 0];
  const topLeftCols = [0, 1, 2, 3, 4, 5, 7, 8, 8, 8, 8, 8, 8, 8, 8];
  for (let i = 0; i < 15; i++) {
    modules[topLeftRows[i]][topLeftCols[i]] = bitAt(14 - i);
  }
  for (let i = 0; i < 7; i++) {
    modules[size - 1 - i][8] = bitAt(14 - i);
  }
  for (let i = 0; i < 8; i++) {
    modules[8][size - 8 + i] = bitAt(7 - i);
  }
}

function maskRow(grid: GridState, r: number, mask: number): boolean[] {
  const row = new Array<boolean>(grid.size);
  for (let c = 0; c < grid.size; c++) {
    const flip = !grid.isFunc[r][c] && maskMatches(mask, r, c);
    row[c] = flip ? !grid.modules[r][c] : grid.modules[r][c];
  }
  return row;
}

function buildMaskedModules(grid: GridState, ecLevel: QrEcLevel, mask: number): boolean[][] {
  const modules = Array.from({ length: grid.size }, (_, r) => maskRow(grid, r, mask));
  writeFormatInfo(modules, ecLevel, mask);
  return modules;
}

function runPenaltyDelta(runLen: number): number {
  if (runLen === 5) return 3;
  return runLen > 5 ? 1 : 0;
}

function lineRunPenalty(line: boolean[]): number {
  let penalty = 0;
  let runLen = 1;
  for (let i = 1; i < line.length; i++) {
    runLen = line[i] === line[i - 1] ? runLen + 1 : 1;
    penalty += runPenaltyDelta(runLen);
  }
  return penalty;
}

function matchesSequence(line: boolean[], start: number, pattern: readonly boolean[]): boolean {
  return pattern.every((bit, offset) => line[start + offset] === bit);
}

function finderHitPenalty(line: boolean[], start: number): number {
  const hit = matchesSequence(line, start, FINDER_PATTERN_A) || matchesSequence(line, start, FINDER_PATTERN_B);
  return hit ? 40 : 0;
}

function lineFinderPenalty(line: boolean[]): number {
  let penalty = 0;
  for (let i = 0; i <= line.length - 11; i++) {
    penalty += finderHitPenalty(line, i);
  }
  return penalty;
}

function isUniformBox(modules: boolean[][], r: number, c: number): boolean {
  const v = modules[r][c];
  return v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1];
}

function boxPenaltyRow(modules: boolean[][], r: number): number {
  if (r >= modules.length - 1) return 0;
  let penalty = 0;
  for (let c = 0; c < modules.length - 1; c++) {
    penalty += isUniformBox(modules, r, c) ? 3 : 0;
  }
  return penalty;
}

function countDarkRow(row: boolean[]): number {
  return row.reduce((sum, cell) => sum + (cell ? 1 : 0), 0);
}

function penaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;
  let darkCount = 0;
  for (let i = 0; i < size; i++) {
    const row = modules[i];
    const col = Array.from({ length: size }, (_, r) => modules[r][i]);
    score += lineRunPenalty(row) + lineRunPenalty(col);
    score += lineFinderPenalty(row) + lineFinderPenalty(col);
    score += boxPenaltyRow(modules, i);
    darkCount += countDarkRow(row);
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  return score + k * 10;
}

function pickBestMask(grid: GridState, ecLevel: QrEcLevel): { mask: number; modules: boolean[][] } {
  const candidates = Array.from({ length: 8 }, (_, mask) => {
    const modules = buildMaskedModules(grid, ecLevel, mask);
    return { mask, modules, score: penaltyScore(modules) };
  });
  candidates.sort((a, b) => a.score - b.score || a.mask - b.mask);
  return { mask: candidates[0].mask, modules: candidates[0].modules };
}

export function encodeQrMatrix(text: string, ecLevel: QrEcLevel = 'L'): QrMatrix {
  const payload = new TextEncoder().encode(text);
  const spec = selectVersionSpec(payload.length, ecLevel);
  const dataCodewords = encodeDataCodewords(payload, spec);
  const { dataBlocks, ecBlocks } = splitBlocks(dataCodewords, spec);
  const interleaved = interleaveCodewords(dataBlocks, ecBlocks, spec);
  const bits = codewordsToBitStream(interleaved, spec.remainderBits);
  const size = 17 + 4 * spec.version;
  const grid = createGrid(size);
  placeFunctionPatterns(grid, spec.version);
  placeDataBits(grid, bits);
  const { mask, modules } = pickBestMask(grid, ecLevel);
  return { version: spec.version, size, ecLevel, mask, modules };
}
