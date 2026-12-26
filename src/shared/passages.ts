// Of a long text, the parts that hold the words somebody looks for: what is asked often stands far behind the beginning.
// One way for all who read long texts: the documents and web pages of the public line (E-1441, E-1627) and fetch_url (E-1739).

const COMMON = new Set("the and for are was with that this these those what when where which who why how does did can could should would will you your about from into have has had its is it in of on or to an as at be by do if me my we our us not any all there their they say says said tell file document doc page part much many need ok okay".split(" "));
const LETTERS: Readonly<Record<string, string>> = { æ: "ae", œ: "oe", ß: "ss", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
/** Lower case, without accents, special letters written out: "Encyclopædia" and "Encyclopaedia" are one word (E-1772). */
export const fold = (t: string): string => t.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[æœßøłđðþı]/g, (c) => LETTERS[c]!);
/** "Subletting", "sublets" and "sublet" are one word here, and "store" finds "storage". */
const stem = (w: string) => (w.length > 4 ? w.replace(/(?:ies|ing|ed|es|s|y|e)$/, "") : w.length === 4 ? w.replace(/s$/, "") : w).replace(/([bdgklmnprt])\1$/, "$1");
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** Whether a folded text has a word (as wordsIn gives it), alone or as the beginning of a longer one. */
export const holds = (word: string): ((text: string) => boolean) => (UNSPACED.test(word) ? (text) => text.includes(word) : ((re) => (text: string) => re.test(text))(new RegExp(`(?<![\\p{L}\\p{N}])${word}`, "u")));
const asked = (find: string): string[] => (fold(find).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => (w.length > 2 || /\d/.test(w) || UNSPACED.test(w)) && !COMMON.has(w));
/** The words that say what is looked for, each once. */
export const wordsIn = (find: string): string[] => [...new Set(asked(find).map(stem))].slice(0, 12);
/** A short word with its usual endings: "red" finds "red-headed" and "pay" finds "payment", neither finds "redistributing" (E-1772). */
const asWord = (word: string): ((text: string) => boolean) => {
  const forms = word.endsWith("e") ? `${word.slice(0, -1)}(?:e[ds]?|ers?|ings?|able|ements?)` : `${word}(?:e?s|${word.at(-1)}?(?:ed|ers?|ings?)|al|able|ly|ments?|ations?)?`;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${forms}(?![\\p{L}\\p{N}])`, "u");
  return (text) => re.test(text);
};

const BLOCK = 500, HEADING = 80;
/** The text in pieces of at most BLOCK characters, cut where a paragraph, a line or a sentence ends. Together they are the text. */
function pieces(text: string): string[] {
  const out: string[] = [];
  let blank = -1;
  for (let from = 0; from < text.length;) {
    if (blank < from) { const next = text.indexOf("\n\n", from); blank = next < 0 ? text.length : next; } // once for each blank line, not once for each piece (E-1773)
    let to = Math.min(blank + 2, text.length);
    if (to - from > BLOCK) {
      const part = text.slice(from, from + BLOCK);
      const end = Math.max(part.lastIndexOf("\n"), part.lastIndexOf(". ") + 1);
      to = from + (end > BLOCK / 4 ? end + 1 : BLOCK);
    }
    out.push(text.slice(from, to));
    from = to;
  }
  return out;
}
/** `head`: its first line when that is short enough for a heading, of joined pieces the first line of each. */
interface Part { text: string; head: string }
const firstLine = (p: string): string => { const line = p.slice(0, HEADING + 1).split("\n", 1)[0]!; return line.length <= HEADING ? line : ""; };
/**
 * The pieces, with short ones that follow each other joined into one of up to BLOCK characters: a price stays with its item, and
 * a page of nothing but single words is not a hundred thousand parts (E-1773). A short line before a longer text is its heading and stays alone.
 */
function paragraphs(text: string): Part[] {
  const all = pieces(text), out: Part[] = [];
  let open: Part | undefined;
  all.forEach((p, i) => {
    const short = p.length <= HEADING, heading = short && (all[i + 1]?.length ?? 0) > HEADING;
    if (open && short && !heading && open.text.length + p.length <= BLOCK) { open.text += p; open.head += `\n${firstLine(p)}`; return; }
    out.push({ text: p, head: firstLine(p) });
    open = short && !heading ? out.at(-1) : undefined;
  });
  return out;
}

/** What a question about a price or an hour looks for besides its words: an amount, a time of day (E-1627). */
const KINDS: readonly (readonly [RegExp, RegExp])[] = [
  [/[$€£]|\b(?:price\w*|cost\w*|fees?|how much|cheap\w*|budget|afford\w*|rent|salar\w*|pay\w*|deposit)\b/, /[$€£] ?\d|\d ?(?:[€£]|dollars?\b|euros?\b|usd\b|eur\b)/],
  [/\b(?:hours?|open\w*|clos\w+|what time|check-?(?:in|out))\b/, /\b\d{1,2}(?::\d\d)? ?[ap]\.?m\b|\b\d{1,2}:\d\d\b/],
];

/**
 * The first part of the text and the best parts that hold the words, in their order, "[…]" where something is left out;
 * undefined when none does. A section that is named by a word comes before a mere mention and brings its text with it.
 */
export function fitting(text: string, find: string, max: number): string | undefined {
  const parts = paragraphs(text);
  const folded = parts.map((p) => fold(p.text)), heading = parts.map((p) => fold(p.head));
  const score = parts.map(() => 0), named = new Set<number>();
  const short = new Set(asked(find).filter((w) => w.length <= 4 && !UNSPACED.test(w)).map(stem));
  const words = wordsIn(find).map((w) => { const whole = asWord(w); return short.has(w) && folded.some(whole) ? whole : holds(w); });
  for (const has of [...words, ...KINDS.flatMap(([about, is]) => (about.test(fold(find)) ? [(p: string) => is.test(p)] : []))]) {
    const hits = folded.flatMap((p, i) => (has(p) ? [i] : []));
    for (const i of hits) {
      if (has(heading[i]!)) named.add(i);
      score[i]! += Math.log(1 + parts.length / hits.length) * (has(heading[i]!) ? 2 : 1); // a rare word says more than one found everywhere
    }
  }
  const best = parts.map((_, i) => i).filter((i) => score[i]! > 0).sort((a, b) => score[b]! - score[a]! || a - b);
  if (!best.length) return undefined;
  const shown = new Set<number>();
  let used = 3; // the mark at the end
  /** Shows these parts when there is room for all of them: each counts with the mark and the line end it may need. */
  const add = (...more: number[]): boolean => {
    const next = more.filter((i) => i >= 0 && i < parts.length && !shown.has(i));
    const need = next.reduce((n, i) => n + parts[i]!.text.length + 5, 0);
    if (used + need > max) return false;
    used += need;
    for (const i of next) shown.add(i);
    return true;
  };
  if (!add(0, best[0]!) && !add(best[0]!)) return `${parts[best[0]!]!.text.slice(0, Math.max(0, max - 3))}[…]`;
  const chosen: number[] = [];
  for (const i of best) {
    // A heading brings the text under it, a paragraph the heading over it.
    if (!add(i, ...(parts[i]!.text.length <= HEADING ? [i + 1] : []), ...(i > 0 && parts[i - 1]!.text.length <= HEADING ? [i - 1] : []))) break;
    chosen.push(i);
    // The section may use a third of the room: its text often says "they" where the heading says what (E-1739).
    if (named.has(i)) for (let k = i + 1, room = max / 3; k < parts.length && (room -= parts[k]!.text.length) >= 0 && add(k); k++);
  }
  for (const i of chosen.slice(0, 3)) add(i + 1); // the sentence after the best ones
  let out = "";
  parts.forEach(({ text: p }, i) => {
    if (shown.has(i)) out += `${i && !shown.has(i - 1) ? "[…]\n" : ""}${p}${p.endsWith("\n") || i === parts.length - 1 || shown.has(i + 1) ? "" : "\n"}`;
  });
  return `${out}${shown.has(parts.length - 1) ? "" : "[…]"}`;
}
