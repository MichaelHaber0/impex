// Apple's LZFSE and LZVN compression, unpacked (ADR-0384). A signed shortcut is compressed this way and Node has no reader
// for it; IMPEX opens the file it got back from the signer before anyone taps it. Written after the format in Apple's
// published reference (github.com/lzfse/lzfse) and checked against that library. Every length is checked: a file may be hostile.
const broken = () => new Error("This compressed data is damaged.");

/** Apple's encoder puts at least 40,000 bytes into a block before it begins the next one. Each block costs four tables, however little is in it. */
const LEAST = 10_000;

/** Unpacks a whole stream; more than `max` bytes is refused. */
export function unLzfse(src: Buffer, max: number): Buffer {
  const out: Out = { bytes: Buffer.alloc(Math.min(max, Math.max(4096, src.length * 4))), length: 0, max };
  for (let p = 0, blocks = 1; ; blocks++) {
    if (p + 4 > src.length) throw broken();
    const magic = src.toString("latin1", p, p + 4);
    if (magic === "bvx$") return out.bytes.subarray(0, out.length);
    if (p + 12 > src.length) throw broken();
    const raw = src.readUInt32LE(p + 4);
    if (!raw || blocks > 1 + max / LEAST) throw broken();
    room(out, raw);
    const end = out.length + raw;
    if (magic === "bvx-") {
      if (p + 8 + raw > src.length) throw broken();
      src.copy(out.bytes, out.length, p + 8, p + 8 + raw);
      out.length = end;
      p += 8 + raw;
    } else if (magic === "bvxn") {
      const size = src.readUInt32LE(p + 8);
      if (p + 12 + size > src.length) throw broken();
      lzvn(src.subarray(p + 12, p + 12 + size), out, end);
      p += 12 + size;
    } else if (magic === "bvx2") {
      p = lzfse(src, p, packedHeader(src, p), out, end);
    } else throw broken(); // "bvx1" exists on paper; Apple's encoder never writes it
    if (out.length !== end) throw broken();
  }
}

interface Out { bytes: Buffer; length: number; max: number }
function room(out: Out, more: number) {
  const need = out.length + more;
  if (need > out.max) throw new Error("This compressed data is too large to unpack.");
  if (need <= out.bytes.length) return;
  const bigger = Buffer.alloc(Math.min(out.max, Math.max(need, out.bytes.length * 2)));
  out.bytes.copy(bigger, 0, 0, out.length);
  out.bytes = bigger;
}
/** Copies `length` bytes from `distance` back; the two may overlap, which repeats a pattern. */
function repeat(out: Out, distance: number, length: number, end: number) {
  if (distance < 1 || distance > out.length || out.length + length > end) throw broken();
  for (let i = 0; i < length; i++) { out.bytes[out.length] = out.bytes[out.length - distance]!; out.length++; }
}

// ---- LZVN: short inputs, one byte code per copy ----
function lzvn(src: Buffer, out: Out, end: number) {
  let distance = 0;
  for (let p = 0; ;) {
    const op = src[p];
    if (op === undefined) throw broken();
    if (op === 0x06) return;
    if (op === 0x0e || op === 0x16) { p++; continue; } // nothing
    if (p + 3 > src.length && p + (op >= 0xe0 ? 2 : 1) > src.length) throw broken();
    const next = src[p + 1] ?? 0;
    const third = src[p + 2] ?? 0;
    let literals = 0;
    let match = 0;
    if (op >= 0xf0) { match = op & 15 || next + 16; p += op & 15 ? 1 : 2; }
    else if (op >= 0xe0) { literals = op & 15 || next + 16; p += op & 15 ? 1 : 2; }
    else if (op >> 4 === 0x7 || op >> 4 === 0xd) throw broken();
    else if (op >> 5 === 5) { // 101LLMMM DDDDDDMM DDDDDDDD
      literals = op >> 3 & 3; match = ((op & 7) << 2 | next & 3) + 3; distance = next >> 2 | third << 6; p += 3;
    } else {
      literals = op >> 6;
      match = (op >> 3 & 7) + 3;
      if ((op & 7) === 7) { distance = next | third << 8; p += 3; }
      else if ((op & 7) === 6) { if (op < 0x40) throw broken(); p += 1; } // the same distance again
      else { distance = (op & 7) << 8 | next; p += 2; }
    }
    if (p + literals > src.length || out.length + literals > end) throw broken();
    src.copy(out.bytes, out.length, p, p + literals);
    out.length += literals;
    p += literals;
    if (match) repeat(out, distance, match, end);
  }
}

/** Four bytes as one number, lowest first; past the end reads as zero. */
const word = (b: Buffer, at: number): number => ((b[at] ?? 0) | (b[at + 1] ?? 0) << 8 | (b[at + 2] ?? 0) << 16 | (b[at + 3] ?? 0) << 24) >>> 0;

// ---- LZFSE: literals and copies, each entropy coded with its own table ----
interface Header { literals: number; matches: number; literalBytes: number; copyBytes: number; literalBits: number; copyBits: number; literalStates: number[]; l: number; m: number; d: number; counts: number[]; size: number }
const COUNTS = 20 + 20 + 64 + 256;
const EXTRA = {
  l: [...Array<number>(16).fill(0), 2, 3, 5, 8],
  m: [...Array<number>(16).fill(0), 3, 5, 8, 11],
  d: Array.from({ length: 64 }, (_, i) => i >> 2),
};

function packedHeader(src: Buffer, p: number): Header {
  if (p + 32 > src.length) throw broken();
  const field = (word: number, from: number, bits: number) => Number(src.readBigUInt64LE(p + 8 + word * 8) >> BigInt(from) & (1n << BigInt(bits)) - 1n);
  const size = field(2, 0, 32);
  if (size < 32 || p + size > src.length) throw broken();
  // How often each symbol occurs, in a code of 2, 3, 5, 8 or 14 bits.
  const counts: number[] = [];
  const total = (size - 32) * 8;
  for (let at = 0; total && counts.length < COUNTS;) {
    const b = word(src, p + 32 + (at >> 3)) >>> (at & 7);
    const [n, value] = (b & 3) === 0 ? [2, 0] : (b & 3) === 2 ? [2, 1] : (b & 7) === 1 ? [3, 2] : (b & 7) === 5 ? [3, 3]
      : (b & 7) === 3 ? [5, 4 + (b >> 3 & 3)] : (b & 15) === 7 ? [8, 8 + (b >> 4 & 15)] : [14, 24 + (b >> 4 & 1023)];
    at += n;
    if (at > total) throw broken();
    counts.push(value);
  }
  while (counts.length < COUNTS) counts.push(0);
  return {
    literals: field(0, 0, 20), literalBytes: field(0, 20, 20), matches: field(0, 40, 20), literalBits: field(0, 60, 3) - 7,
    literalStates: [0, 10, 20, 30].map((from) => field(1, from, 10)), copyBytes: field(1, 40, 20), copyBits: field(1, 60, 3) - 7,
    l: field(2, 32, 10), m: field(2, 42, 10), d: field(2, 52, 10), counts, size,
  };
}

/** One decoding table: for each state the symbol's value, how many bits follow, and where the next state starts. */
interface Table { value: Int32Array; extra: Uint8Array; bits: Uint8Array; delta: Int16Array }
function table(states: number, counts: number[], extra?: readonly number[]): Table {
  const t: Table = { value: new Int32Array(states), extra: new Uint8Array(states), bits: new Uint8Array(states), delta: new Int16Array(states) };
  let at = 0;
  let base = 0;
  counts.forEach((f, symbol) => {
    const more = extra?.[symbol] ?? 0;
    if (f) {
      if (at + f > states) throw broken();
      const k = Math.clz32(f) - Math.clz32(states);
      const first = (2 * states >> k) - f;
      for (let j = 0; j < f; j++, at++) {
        t.value[at] = extra ? base : symbol;
        t.extra[at] = more;
        t.bits[at] = (j < first ? k : k - 1) + more;
        t.delta[at] = j < first ? (f + j << k) - states : j - first << k - 1;
      }
    }
    base += 1 << more;
  });
  t.bits.fill(255, at); // a state no symbol leads to
  return t;
}

/** Bits read backwards from the end of a stretch of bytes. */
class Backwards {
  private readonly src: Buffer;
  private readonly start: number;
  private at: number;
  constructor(src: Buffer, start: number, length: number, spare: number) {
    if (spare > 0 || spare < -7 || length * 8 + spare < 0) throw broken();
    this.src = src;
    this.start = start;
    this.at = length * 8 + spare;
  }
  take(n: number): number {
    this.at -= n;
    if (this.at < 0 || n > 25) throw broken();
    return (word(this.src, this.start + (this.at >> 3)) >>> (this.at & 7)) % 2 ** n;
  }
}
const step = (t: Table, state: number, bits: Backwards): { value: number; state: number } => {
  const n = t.bits[state];
  if (n === undefined || n === 255) throw broken();
  const got = bits.take(n);
  const more = t.extra[state]!;
  return { value: t.value[state]! + (got & (1 << more) - 1), state: t.delta[state]! + (got >> more) };
};

function lzfse(src: Buffer, p: number, h: Header, out: Out, end: number): number {
  const literalsAt = p + h.size;
  const copiesAt = literalsAt + h.literalBytes;
  const next = copiesAt + h.copyBytes;
  if (next > src.length || h.literals > 40_000 + 64 || h.literals % 4 || h.matches > 10_000) throw broken();
  const part = (from: number, n: number) => h.counts.slice(from, from + n);
  const [lt, mt, dt, literalTable] = [table(64, part(0, 20), EXTRA.l), table(64, part(20, 20), EXTRA.m), table(256, part(40, 64), EXTRA.d), table(1024, part(104, 256))];

  const literals = Buffer.alloc(h.literals);
  const bits = new Backwards(src, literalsAt, h.literalBytes, h.literalBits);
  const states = [...h.literalStates];
  for (let i = 0; i < h.literals; i++) {
    const s = step(literalTable, states[i & 3]!, bits);
    literals[i] = s.value;
    states[i & 3] = s.state;
  }

  const copies = new Backwards(src, copiesAt, h.copyBytes, h.copyBits);
  let { l, m, d } = h;
  let used = 0;
  let distance = 0;
  for (let i = 0; i < h.matches; i++) {
    const a = step(lt, l, copies); l = a.state;
    const b = step(mt, m, copies); m = b.state;
    const c = step(dt, d, copies); d = c.state;
    if (c.value) distance = c.value; // 0: the same distance again
    if (used + a.value > h.literals || out.length + a.value > end) throw broken();
    literals.copy(out.bytes, out.length, used, used + a.value);
    used += a.value;
    out.length += a.value;
    if (b.value) repeat(out, distance, b.value, end);
  }
  return next;
}
