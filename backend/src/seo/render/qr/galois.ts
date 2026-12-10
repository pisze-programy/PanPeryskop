const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

function nextGaloisElement(x: number): number {
  const shifted = x << 1;
  return (shifted & 0x100) !== 0 ? shifted ^ 0x11d : shifted;
}

function initGaloisTables(): void {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x = nextGaloisElement(x);
  }
}

initGaloisTables();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function multiplyGeneratorTerm(poly: number[], rootExp: number): number[] {
  const factor = GF_EXP[rootExp];
  const next = new Array<number>(poly.length + 1).fill(0);
  for (let i = 0; i < poly.length; i++) {
    next[i] ^= poly[i];
    next[i + 1] ^= gfMul(poly[i], factor);
  }
  return next;
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    poly = multiplyGeneratorTerm(poly, i);
  }
  return poly;
}

function xorPolyStep(rem: Uint8Array, gen: number[], factor: number): void {
  if (factor === 0) return;
  for (let j = 0; j < rem.length; j++) {
    rem[j] ^= gfMul(gen[j + 1], factor);
  }
}

export function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    xorPolyStep(rem, gen, factor);
  }
  return rem;
}
