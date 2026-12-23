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
/** The text as paragraphs of at most BLOCK characters, cut where a line or a sentence ends. Together they are the text. */
function paragraphs(text: string): string[] {
  const out: string[] = [];
  for (let from = 0; from < text.length;) {
    const blank = text.indexOf("\n\n", from);
    let to = blank < 0 ? text.length : blank + 2;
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
  const folded = parts.map(fold);
  const heading = folded.map((p) => { const line = p.slice(0, HEADING + 1).split("\n", 1)[0]!; return line.length <= HEADING ? line : ""; });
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
  const shown = new Set([0]);
  const render = (set: ReadonlySet<number>) => {
    let out = "";
    parts.forEach((p, i) => { if (set.has(i)) out += `${i && !set.has(i - 1) ? "[…]\n" : ""}${p}${p.endsWith("\n") || i === parts.length - 1 ? "" : set.has(i + 1) ? "" : "\n"}`; });
    return `${out}${set.has(parts.length - 1) ? "" : "[…]"}`;
  };
  const add = (...more: number[]): boolean => {
    const next = new Set([...shown, ...more.filter((i) => i >= 0 && i < parts.length)]);
    if (render(next).length > max) return false;
    for (const i of next) shown.add(i);
    return true;
  };
  const chosen: number[] = [];
  for (const i of best) {
    // A heading brings the text under it, a paragraph the heading over it.
    if (!add(i, ...(parts[i]!.length <= HEADING ? [i + 1] : []), ...(i > 0 && parts[i - 1]!.length <= HEADING ? [i - 1] : []))) break;
    chosen.push(i);
    // The section may use a third of the room: its text often says "they" where the heading says what (E-1739).
    if (named.has(i)) for (let k = i + 1, room = max / 3; k < parts.length && (room -= parts[k]!.length) >= 0 && add(k); k++);
  }
  for (const i of chosen.slice(0, 3)) add(i + 1); // the sentence after the best ones
  return render(shown);
}
