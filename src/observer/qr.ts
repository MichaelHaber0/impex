// A QR code made on this computer (ADR-0186). The existing `qr_code` tool sends its text to a third-party service, which is
// fine for a public link and wrong for a one-time pairing link: this encoder keeps the link here. Byte mode, error
// correction level M, versions 1 to 10 (up to 213 bytes), the eight masks scored by the standard's four penalty rules.
// Checked against an independent encoder in test/unit/observer-qr.test.ts (fixed matrices from `segno`).

/** Data codewords, error-correction codewords per block and block layout for level M, versions 1..10 (ISO 18004 table 9). */
const M_BLOCKS: ReadonlyArray<{ ecc: number; groups: ReadonlyArray<readonly [count: number, data: number]> }> = [
  { ecc: 10, groups: [[1, 16]] },
  { ecc: 16, groups: [[1, 28]] },
  { ecc: 26, groups: [[1, 44]] },
  { ecc: 18, groups: [[2, 32]] },
  { ecc: 24, groups: [[2, 43]] },
  { ecc: 16, groups: [[4, 27]] },
  { ecc: 18, groups: [[4, 31]] },
  { ecc: 22, groups: [[2, 38], [2, 39]] },
  { ecc: 22, groups: [[3, 36], [2, 37]] },
  { ecc: 26, groups: [[4, 43], [1, 44]] },
];
const ALIGN: ReadonlyArray<readonly number[]> = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
export const QR_MAX_BYTES = 213;

// ---- Reed-Solomon over GF(256), primitive polynomial 0x11d ----
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
}
const gfMul = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!);

function generator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] = (next[j] ?? 0) ^ gfMul(poly[j]!, 1);
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j]!, EXP[i]!);
    }
    poly = next;
  }
  return poly;
}

function remainder(data: readonly number[], degree: number): number[] {
  const gen = generator(degree);
  const rest = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift()!;
    rest.push(0);
    for (let i = 0; i < degree; i++) rest[i] = rest[i]! ^ gfMul(gen[i + 1]!, factor);
  }
  return rest;
}

function bch(value: number, poly: number, bits: number): number {
  let v = value << bits;
  const top = Math.floor(Math.log2(poly));
  for (let i = Math.floor(Math.log2(v || 1)); i >= top; i--) if (v & (1 << i)) v ^= poly << (i - top);
  return (value << bits) | v;
}

const MASKS: ReadonlyArray<(r: number, c: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

export interface QrOptions { /** Force one mask (0..7), for tests; default: the best by penalty score. */ mask?: number }

/** The QR matrix for `text` (UTF-8, byte mode, level M): true = dark module. Throws when it does not fit in version 10. */
export function qrMatrix(text: string, options: QrOptions = {}): boolean[][] {
  const bytes = [...Buffer.from(text, "utf8")];
  const version = M_BLOCKS.findIndex((b, i) => bytes.length <= b.groups.reduce((n, [count, data]) => n + count * data, 0) - (i < 9 ? 2 : 3)) + 1;
  if (version === 0) throw new Error(`Too long for a QR code here (${bytes.length} bytes, at most ${QR_MAX_BYTES}).`);
  const spec = M_BLOCKS[version - 1]!;
  const capacity = spec.groups.reduce((n, [count, data]) => n + count * data, 0);

  // Bit stream: mode 0100, 8-bit length (16 from version 10), the bytes, terminator, padding.
  const bits: number[] = [];
  const push = (value: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(0b0100, 4);
  push(bytes.length, version >= 10 ? 16 : 8);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const words: number[] = [];
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; words.length < capacity; pad ^= 0xec ^ 0x11) words.push(pad);

  // Split into blocks, add error correction, interleave.
  const blocks: number[][] = [];
  const eccs: number[][] = [];
  let at = 0;
  for (const [count, data] of spec.groups) for (let i = 0; i < count; i++) {
    const block = words.slice(at, at + data);
    at += data;
    blocks.push(block);
    eccs.push(remainder(block, spec.ecc));
  }
  const codewords: number[] = [];
  const longest = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.length) codewords.push(b[i]!);
  for (let i = 0; i < spec.ecc; i++) for (const e of eccs) codewords.push(e[i]!);
  const stream: number[] = [];
  for (const w of codewords) push2(stream, w);
  function push2(out: number[], value: number) { for (let i = 7; i >= 0; i--) out.push((value >>> i) & 1); }

  // Function patterns.
  const size = 17 + 4 * version;
  const grid: (boolean | undefined)[][] = Array.from({ length: size }, () => new Array<boolean | undefined>(size).fill(undefined));
  const reserved: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (r: number, c: number, dark: boolean) => { grid[r]![c] = dark; reserved[r]![c] = true; };
  const finder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr, c = c0 + dc;
      if (r < 0 || c < 0 || r >= size || c >= size) continue;
      const ring = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
      set(r, c, ring !== 2 && ring !== 4);
    }
  };
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const centres = ALIGN[version - 1]!;
  for (const r of centres) for (const c of centres) {
    if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }
  set(size - 8, 8, true); // the dark module
  // Reserve the format and version areas (written below).
  for (let i = 0; i < 9; i++) { if (!reserved[8]![i]) set(8, i, false); if (!reserved[i]![8]) set(i, 8, false); }
  for (let i = 0; i < 8; i++) { if (!reserved[8]![size - 1 - i]) set(8, size - 1 - i, false); if (!reserved[size - 1 - i]![8]) set(size - 1 - i, 8, false); }
  set(size - 8, 8, true);
  if (version >= 7) for (let i = 0; i < 18; i++) { set(Math.floor(i / 3), size - 11 + (i % 3), false); set(size - 11 + (i % 3), Math.floor(i / 3), false); }

  // Place the data bits in the zigzag order.
  let bit = 0;
  for (let right = size - 1, up = true; right >= 1; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) if (!reserved[r]![c]) grid[r]![c] = bit < stream.length ? stream[bit++] === 1 : false;
    }
  }

  const build = (mask: number): boolean[][] => {
    const out = grid.map((row, r) => row.map((v, c) => (reserved[r]![c] ? v === true : v === true !== MASKS[mask]!(r, c))));
    // Format bits: level M = 00, then the mask; BCH(15,5), xor 0x5412.
    const format = bch(mask, 0x537, 10) ^ 0x5412;
    const fb = (i: number) => ((format >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) out[i]![8] = fb(i);
    out[7]![8] = fb(6); out[8]![8] = fb(7); out[8]![7] = fb(8);
    for (let i = 9; i < 15; i++) out[8]![14 - i] = fb(i);
    for (let i = 0; i < 8; i++) out[8]![size - 1 - i] = fb(i);
    for (let i = 8; i < 15; i++) out[size - 15 + i]![8] = fb(i);
    out[size - 8]![8] = true;
    if (version >= 7) {
      const info = bch(version, 0x1f25, 12);
      for (let i = 0; i < 18; i++) {
        const dark = ((info >>> i) & 1) === 1;
        out[Math.floor(i / 3)]![size - 11 + (i % 3)] = dark;
        out[size - 11 + (i % 3)]![Math.floor(i / 3)] = dark;
      }
    }
    return out;
  };

  if (options.mask !== undefined) return build(options.mask);
  let best = build(0), bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const candidate = build(m);
    const score = penalty(candidate);
    if (score < bestScore) { best = candidate; bestScore = score; }
  }
  return best;
}

function penalty(g: boolean[][]): number {
  const n = g.length;
  let score = 0;
  const runs = (line: boolean[]) => {
    let s = 0, run = 1;
    for (let i = 1; i <= line.length; i++) {
      if (i < line.length && line[i] === line[i - 1]) run++;
      else { if (run >= 5) s += run - 2; run = 1; }
    }
    // finder-like 1:1:3:1:1 pattern with four light modules on one side
    const pat = [true, false, true, true, true, false, true];
    for (let i = 0; i + 7 <= line.length; i++) {
      if (!pat.every((v, k) => line[i + k] === v)) continue;
      const before = i >= 4 && [1, 2, 3, 4].every((k) => !line[i - k]);
      const after = i + 11 <= line.length && [7, 8, 9, 10].every((k) => !line[i + k]);
      if (before) s += 40;
      if (after) s += 40;
    }
    return s;
  };
  for (let r = 0; r < n; r++) score += runs(g[r]!);
  for (let c = 0; c < n; c++) score += runs(g.map((row) => row[c]!));
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) {
    const v = g[r]![c];
    if (v === g[r]![c + 1] && v === g[r + 1]![c] && v === g[r + 1]![c + 1]) score += 3;
  }
  let dark = 0;
  for (const row of g) for (const v of row) if (v) dark++;
  score += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return score;
}

/** The code as a self-contained SVG (a quiet zone of four modules, black on white, no script, no outside reference). */
export function qrSvg(text: string, options: QrOptions & { scale?: number } = {}): string {
  const matrix = qrMatrix(text, options);
  const n = matrix.length, quiet = 4, scale = options.scale ?? 6;
  const cells: string[] = [];
  matrix.forEach((row, r) => {
    for (let c = 0; c < n; c++) if (row[c]) {
      let end = c;
      while (end + 1 < n && row[end + 1]) end++;
      cells.push(`M${c + quiet} ${r + quiet}h${end - c + 1}v1h-${end - c + 1}z`);
      c = end;
    }
  });
  const side = n + quiet * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" width="${side * scale}" height="${side * scale}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${side}" height="${side}" fill="#fff"/><path d="${cells.join("")}" fill="#000"/></svg>`;
}
