// Which saved notes belong to what a person writes (ADR-0387), for both lines. A note is short and was saved to be used, so it
// needs less than earlier talk does: one telling word in any form or near in meaning, or that it matters for the request though
// no word is the same, like an allergy for a dinner.
import { asksAboutThem, inTheirVoice, inTheirWords, lastingIn, mustKnow } from "./lasting.ts";
import { readsOnFrom, topicsOf } from "./recall.ts";
import { isBanter } from "./small-talk.ts";
import { near, slipsOf, wordsOf } from "./words.ts";

interface Asked {
  /** How the notes call the person besides "the user". */
  names?: readonly string[];
  /** What they wrote just before, oldest first. */
  before?: readonly string[];
}
export interface Met<T> { note: T; score: number; /** By more than words that say little. */ strong: boolean }

/** What a note is found by, read once: a changed note is a new object. */
const read = new WeakMap<object, ReadonlySet<string>>();
function marksOf(note: { text: string }, names: readonly string[] | undefined): ReadonlySet<string> {
  let marks = read.get(note);
  if (!marks) {
    const own = inTheirVoice(note.text, names), topics = lastingIn(own).map((t) => `#${t}`);
    read.set(note, marks = new Set([...wordsOf(own).map((w) => w.stem), ...topics, ...(mustKnow(own) ? topics.map((t) => `${t}!`) : [])]));
  }
  return marks;
}

const LITTLE = 0.2, NEAR = 0.5;
/**
 * How well each note meets a request, a rare word counting for more: the same word in any form ("flights" meets "flight") in
 * full, one that means nearly the same ("airline") or was a slip of the finger for half, one that says little ("work") for little.
 */
export function meets<T extends { text: string }>(request: string, notes: readonly T[], { names, before = [] }: Asked = {}): Met<T>[] {
  const all = notes.map((note) => ({ note, marks: marksOf(note, names) })), held = new Set(all.flatMap((x) => [...x.marks]));
  request = inTheirWords(request, names);
  const asked = wordsOf(readsOnFrom(request, before) ? `${before.at(-1)}\n${request}` : request);
  const want = new Map(asked.map((w) => [w.stem, w.weak ? LITTLE : 1]));
  for (const w of asked) {
    if (w.weak) continue;
    const like = [...near(w.stem)], slips = held.has(w.stem) || like.some((n) => held.has(n)) ? [] : slipsOf(w.stem).filter((s) => held.has(s));
    for (const n of slips.length === 1 ? [...like, ...slips] : like) if (!want.has(n)) want.set(n, NEAR);
  }
  for (const t of topicsOf(request, before)) want.set(`#${t}`, NEAR).set(`#${t}!`, NEAR);
  const hits = all.map((x) => ({ note: x.note, by: [...x.marks].filter((m) => want.has(m)) })).filter((x) => x.by.length);
  const seen = new Map<string, number>();
  for (const { by } of hits) for (const m of by) seen.set(m, (seen.get(m) ?? 0) + 1);
  return hits.map(({ note, by }) => ({
    note, strong: by.some((m) => want.get(m)! > LITTLE),
    score: by.reduce((n, m) => n + want.get(m)! * Math.log(1 + notes.length / seen.get(m)!), 0),
  }));
}

/**
 * The notes for a request, the best first; for "what do you know about me" the first of them, whatever they say. Words that say
 * little find one only when nothing else of the request does.
 */
export function notesFor<T extends { text: string }>(request: string, notes: readonly T[], most: number, asked?: Asked): T[] {
  if (isBanter(request)) return [];
  if (asksAboutThem(inTheirWords(request, asked?.names))) return notes.slice(0, most);
  const hits = meets(request, notes, asked), strong = hits.filter((x) => x.strong);
  return (strong.length ? strong : hits).sort((a, b) => b.score - a.score).slice(0, most).map((x) => x.note);
}
