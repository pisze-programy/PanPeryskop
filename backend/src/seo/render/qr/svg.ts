import { esc } from '../escape';
import { encodeQrMatrix, type QrEcLevel } from './matrix';

export interface QrSvgOptions {
  ecLevel?: QrEcLevel;
  quietZone?: number;
  sizePx?: number;
  label?: string;
  className?: string;
}

function stepRowRun(
  isDark: boolean,
  col: number,
  state: { start: number },
  runs: Array<{ start: number; width: number }>,
): void {
  if (isDark && state.start === -1) {
    state.start = col;
    return;
  }
  if (!isDark && state.start !== -1) {
    runs.push({ start: state.start, width: col - state.start });
    state.start = -1;
  }
}

function collectRowRuns(row: boolean[]): Array<{ start: number; width: number }> {
  const runs: Array<{ start: number; width: number }> = [];
  const state = { start: -1 };
  for (let c = 0; c < row.length; c++) {
    stepRowRun(row[c], c, state, runs);
  }
  if (state.start !== -1) runs.push({ start: state.start, width: row.length - state.start });
  return runs;
}

function formatRowRun(run: { start: number; width: number }, prevEnd: number, y: number, quietZone: number): string {
  if (prevEnd < 0) return `M${run.start + quietZone} ${y}.5h${run.width}`;
  return `m${run.start - prevEnd} 0h${run.width}`;
}

function rowToPath(row: boolean[], y: number, quietZone: number): string {
  const runs = collectRowRuns(row);
  let prevEnd = -1;
  let out = '';
  for (const run of runs) {
    out += formatRowRun(run, prevEnd, y, quietZone);
    prevEnd = run.start + run.width;
  }
  return out;
}

export function renderQrSvg(text: string, options: QrSvgOptions = {}): string {
  const ecLevel = options.ecLevel ?? 'L';
  const quietZone = options.quietZone ?? 2;
  const sizePx = options.sizePx ?? 144;
  const label = options.label ?? 'Kod QR do pobrania aplikacji Pan Peryskop';
  const matrix = encodeQrMatrix(text, ecLevel);
  const viewSize = matrix.size + quietZone * 2;
  const d = matrix.modules.map((row, r) => rowToPath(row, r + quietZone, quietZone)).join('');
  const classAttr = options.className ? ` class="${esc(options.className)}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg"${classAttr} viewBox="0 0 ${viewSize} ${viewSize}" width="${sizePx}" height="${sizePx}" role="img" aria-label="${esc(label)}" shape-rendering="crispEdges"><rect width="${viewSize}" height="${viewSize}" fill="#fff"/><path stroke="#000c1f" stroke-width="1" fill="none" d="${d}"/></svg>`;
}
