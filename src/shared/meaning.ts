// How near two texts are in meaning (ADR-0387): "who's taking the pictures" and "our photographer is Jonah" share no word. A
// table of 27,558 English words and word pieces with 128 small numbers for each; a text is the sum of its words. No model runs
// and nothing leaves the machine: some 20 microseconds a message, some 14 MB while it is opened, about 4 MB from then on. It says what two
// texts are about, not that they agree, so it only ranks earlier talk; it is never used for who gets something, for an amount
// or for what is deleted.
//
// The numbers are potion-base-8M (https://huggingface.co/minishlab/potion-base-8M), shortened by scripts/build-meaning.ts:
//   MIT License. Copyright (c) 2024 Thomas van Dongen
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
//   files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
//   modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
//   Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice
//   shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY
//   OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
//   PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
//   THE USE OR OTHER DEALINGS IN THE SOFTWARE.
import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";

/** Numbers for each word. */
export const SIZE = 128;
/** A text of length 1 in small whole numbers. */
const ONE = 256;
/** Characters of a text that are read, and the longest word. */
const READ = 1_500, LONGEST = 60;

interface Table { words: ReadonlyMap<string, number>; scales: Float32Array; halves: Uint8Array }
let table: Table | undefined;
function open(): Table {
  const all = brotliDecompressSync(readFileSync(new URL("./meaning.br", import.meta.url))), end = 4 + all.readUInt32LE(0);
  const words = new Map(all.toString("latin1", 4, end).split("\n").map((w, i) => [w, i] as const)), n = words.size;
  return { words, scales: new Float32Array(new Uint8Array(all.subarray(end, end + n * 4)).buffer), halves: new Uint8Array(all.subarray(end + n * 4)) };
}

/** A word as the table knows it: whole, or in the longest pieces there are ("croc", "##odile"). */
function* piecesOf(word: string, words: Table["words"]): Generator<number> {
  for (let from = 0, to = word.length; from < word.length; to = word.length) {
    let row: number | undefined;
    while (to > from && (row = words.get(`${from ? "##" : ""}${word.slice(from, to)}`)) === undefined) to--;
    if (row === undefined) return;
    yield row;
    from = to;
  }
}

const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
/** An ordinary word or a well known name: the table holds it whole. Not "Stonebridge" or "Umi". */
export const isKnownWord = (word: string): boolean => (table ??= open()).words.has(plain(word));

/** What a text is about, in numbers. Undefined when it holds no word the table knows. */
export function meaningOf(text: string): Int8Array | undefined {
  const { words, scales, halves } = table ??= open(), sum = new Float32Array(SIZE);
  for (const [word] of plain(text.slice(0, READ)).matchAll(/[\p{L}\p{N}]+/gu)) {
    if (word.length <= LONGEST) for (const row of piecesOf(word, words)) {
      const scale = scales[row]!;
      for (let k = 0, i = row * SIZE / 2; k < SIZE; k += 2, i++) { sum[k]! += ((halves[i]! >> 4) - 8) * scale; sum[k + 1]! += ((halves[i]! & 15) - 8) * scale; }
    }
  }
  const length = Math.hypot(...sum);
  return length ? Int8Array.from(sum, (x) => Math.max(-127, Math.min(127, Math.round(x / length * ONE)))) : undefined;
}

/** 1 for the same, about 0 for two texts that have nothing to do with each other. */
export function nearness(a: Int8Array, b: Int8Array): number {
  let sum = 0;
  for (let k = 0; k < SIZE; k++) sum += a[k]! * b[k]!;
  return sum / (ONE * ONE);
}

/** Texts by what they are about. Only the numbers are kept, 128 bytes for each. */
export class Meanings {
  private numbers = new Int8Array(0);
  private readonly rows = new Map<number, number>();
  private readonly keys: (number | undefined)[] = [];
  private readonly free: number[] = [];

  get size(): number { return this.rows.size; }
  has(key: number): boolean { return this.rows.has(key); }
  put(key: number, text: string): void {
    this.drop(key);
    const meaning = meaningOf(text), row = meaning ? this.free.pop() ?? this.keys.length : -1;
    this.rows.set(key, row);
    if (!meaning) return;
    if ((row + 1) * SIZE > this.numbers.length) { const more = new Int8Array(Math.max(32, row * 2) * SIZE); more.set(this.numbers); this.numbers = more; }
    this.numbers.set(meaning, row * SIZE);
    this.keys[row] = key;
  }
  drop(key: number): void {
    const row = this.rows.get(key);
    this.rows.delete(key);
    if (row === undefined || row < 0) return;
    this.keys[row] = undefined;
    this.free.push(row);
  }
  /** The texts nearest to this one, the nearest first; `among`: only of those. */
  nearest(text: string, most: number, among?: (key: number) => boolean): { key: number; near: number }[] {
    const meaning = meaningOf(text), best: { key: number; near: number }[] = [];
    if (!meaning) return best;
    for (const [row, key] of this.keys.entries()) {
      if (key === undefined || among && !among(key)) continue;
      const near = nearness(meaning, this.numbers.subarray(row * SIZE, (row + 1) * SIZE));
      if (best.length >= most && near <= best.at(-1)!.near) continue;
      let at = best.length;
      while (at > 0 && best[at - 1]!.near < near) at--;
      best.splice(at, 0, { key, near });
      if (best.length > most) best.pop();
    }
    return best;
  }
}
