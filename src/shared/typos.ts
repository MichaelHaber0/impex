// Reading a mistyped word (ADR-0379). Pure code for both lines. It only ever decides what a message is about: which tools
// to offer, whether "fiunish teh lyrics" is "finish the lyrics". It is never used for a yes, a recipient, an amount or what
// to delete: those need the exact word or a question back.

/**
 * How many slips turn one word into the other: a letter missing, added or wrong, or two neighbours swapped. More than `max`
 * is answered as `max + 1` without counting on.
 */
export function slips(a: string, b: string, max = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2]! + 1);
      row.push(d);
      if (d < least) least = d;
    }
    if (least > max) return max + 1;
    before = last;
    last = row;
  }
  return Math.min(last[b.length]!, max + 1);
}

/** Slips a word of this length may have and still be read as another: none under five letters (a swap aside), then one, from eight two. */
const allowed = (letters: number) => (letters < 5 ? 0 : letters < 8 ? 1 : 2);

/** The same letters with one pair of neighbours swapped: "teh", "sogn". */
const swapped = (a: string, b: string) => a.length === b.length && slips(a, b, 1) === 1 && [...a].sort().join("") === [...b].sort().join("");

/**
 * The word of `known` that `word` was most likely meant to be, or undefined when it is not clearly one of them (nothing
 * near, or two equally near). Short words count only when two neighbours are swapped, because one wrong letter makes
 * another real word ("sing", "long"). The first letter has to be right, or swapped with the second.
 */
export function meant(word: string, known: readonly string[]): string | undefined {
  const w = word.toLowerCase();
  if (w.length < 3) return undefined;
  if (known.includes(w)) return w;
  let best: string | undefined;
  let least = Infinity;
  let tie = false;
  for (const k of known) {
    if (w[0] !== k[0] && !(w[0] === k[1] && w[1] === k[0])) continue;
    const most = allowed(Math.min(k.length, w.length + 1));
    const d = most ? slips(w, k, most) : swapped(w, k) ? 1 : Infinity;
    if (most && d > most) continue;
    if (d < least) { best = k; least = d; tie = false; }
    else if (d === least && k !== best) tie = true;
  }
  return tie || least === Infinity ? undefined : best;
}
