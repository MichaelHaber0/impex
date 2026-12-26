// What a goal's request asks for, for its final check (ADR-0392). The check judged a goal by the checklist its own sessions had
// written, and those leave things out: the third live goal was asked for a report with a table, a recommendation and a section on
// what it could not find out, its checklist had no line for the report, and four final checks never looked at it. So the request is
// held against the checklist by code, and what no line of it covers is checked in his own words; a goal without a checklist is
// checked by its request alone. Nothing here is a requirement somebody made up: every item is a piece of the request (E-1702).
import { hisLines } from "../brain/requirements.ts";

/** A sentence ends here; not after "e.g.", a single letter, or in front of a small letter ("Node.js (no packages)"). */
const SENTENCE = /(?<=[.!?]["')\]]?)(?<!\b(?:e\.g|i\.e|etc|vs|approx|no|st|mr|mrs|ms|dr|[a-z])\.)\s+(?=["'(\[*_`]*[\p{Lu}\p{N}])/iu;
const BULLET = /^\s*(?:[-*•+]|\d{1,2}[.)])\s+(?:\[[ xX]\]\s*)?(\S.*)$/;
const MAX_PIECES = 20;
const MAX_CHARS = 400;

const FILLER = new Set(("a an the of in into to on at by for from with without and or but so as is are be was were been it its this that these those them they there here " +
  "each every all any both per your you yours we our i me my he his him one's do does done make makes sure means mean please must should shall need needs have has had can will would when where which who whose what how then than also just only not no if").split(" "));
/** "1,500" is 1500, not a 1 and a 500. */
const oneNumber = (t: string): string => t.replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
const NUMBERS = "zero one two three four five six seven eight nine ten eleven twelve".split(" ");
/** The words that say something, each by its first five letters ("lessons", "lesson") without an s at the end ("files", "file"); a file name stays whole; "ten" is 10. */
const wordsOf = (t: string): string[] => (oneNumber(t).toLowerCase().match(/[\p{L}\p{N}](?:[\p{L}\p{N}._/-]*[\p{L}\p{N}])?/gu) ?? []).flatMap((w) => {
  if (/[._/-]/.test(w) && /\p{L}/u.test(w)) return w.includes(".") || w.includes("_") ? [w] : wordsOf(w.replace(/[/-]/g, " "));
  if (FILLER.has(w)) return [];
  const n = NUMBERS.indexOf(w);
  return [n >= 0 ? String(n) : (w.length > 3 ? w.replace(/(?<!s)s$/, "") : w).slice(0, 5)];
});

// What he wants sent, said, booked or published: the final check works in a copy of the project and cannot see it, and a goal sent back
// for it might do it twice. IMPEX's records settle that (ADR-0094). An order with its object only: "Post ideas in posts.md" is a file.
const SENDS = /^(?:(?:and|then|also|please|finally|next)[,\s]+)*(?:send|forward|publish|post|share|submit|message|notify|e-?mail|mail|text|dm|phone|book|reserve|buy|pay|remind|invite|upload|deploy|inform|tell)\s+(\S+)/i;
const OBJECT = /^(?:it|them|this|that|these|those|the|an?|me|us|him|her|my|our|everyone|all)\b|^\p{Lu}/u;
/** A piece up to where such an order begins: of "Write plan.md and email it to Anna", what is there to look at is plan.md. */
const beforeSends = (piece: string): string => {
  const parts = piece.split(/(?=,?\s+(?:and|then)\s)/i), at = parts.findIndex((p) => OBJECT.test(SENDS.exec(p.replace(/^[,\s]+/, ""))?.[1] ?? ""));
  return at < 0 ? piece : parts.slice(0, at).join("").replace(/[,\s]+(?:and|then)?$/i, "");
};

/** The request in pieces that can be checked one by one: a bullet with the lines under it, a sentence, or a clause of a list between semicolons. */
export function piecesOf(request: string): string[] {
  const out: string[] = [];
  let prose: string[] = [], bullet = -1;
  const end = () => {
    for (const s of prose.join(" ").split(SENTENCE)) out.push(...s.split(/;\s+(?:and\s+|or\s+)?/));
    prose = [];
  };
  for (const line of hisLines(request)) {
    const b = BULLET.exec(line);
    if (b && !(bullet >= 0 && /^\s{2,}/.test(line))) { end(); bullet = out.push(b[1]!) - 1; }
    else if (!line.trim()) { end(); bullet = -1; }
    else if (bullet >= 0 && /^\s/.test(line)) out[bullet] += `; ${(b ? b[1]! : line).trim()}`;
    else { bullet = -1; if (!/^\s*#/.test(line)) prose.push(line.trim()); }
  }
  end();
  const said = out.map((s) => beforeSends(s.replace(/\s+/g, " ").trim()).replace(/\.$/, "")).filter((s) => !/:$/.test(s) && wordsOf(s).length >= 2);
  return [...new Set(said)].slice(0, MAX_PIECES).map((s) => (s.length > MAX_CHARS ? `${s.slice(0, MAX_CHARS)}…` : s));
}

/** "Write hello.md" asks for hello.md: the order itself stands in no checklist. */
const ORDER = /^\s*(?:then\s+|also\s+)?(?:write|create|build|make|add|put|include|give|produce|prepare|provide|generate|use|keep)\s+/i;
/** Two thirds of what a part says, and all of a part of one or two words. */
const holds = (part: readonly string[], line: ReadonlySet<string>): boolean => part.filter((w) => line.has(w)).length >= (part.length < 3 ? part.length : part.length * 2 / 3);
/** Those pieces of the request of which some part ("and a section on what you could not find out") stands in no line of the checklist. */
export function leftOut(pieces: readonly string[], checklist: readonly string[]): string[] {
  const lines = checklist.map((c) => new Set(wordsOf(c)));
  return pieces.filter((p) => oneNumber(p).split(/[,;:()]\s*|\s(?:and|or|with|then)\s/i).map((part) => wordsOf(part.replace(ORDER, ""))).some((part) => part.length > 0 && !lines.some((l) => holds(part, l))));
}

/** Those pieces of the request that a brief written from it does not hold: a file or a number of theirs is not in it, or most of their words are not (E-1998). */
export function notInBrief(pieces: readonly string[], brief: string): string[] {
  const there = new Set(wordsOf(brief));
  return pieces.filter((p) => {
    const words = wordsOf(p), held = words.filter((w) => there.has(w)).length;
    return held < words.length / 2 || words.some((w) => !there.has(w) && (/\p{L}\.\p{L}/u.test(w) || /^\d{2,}$/.test(w)));
  });
}
