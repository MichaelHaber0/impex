// What an edit of a page was to change, and whether something else made that change or speaks of it (E-1978). A page the site builder
// wrote is not changed by hand: the edit is refused, and the change belongs into the site's description. Whether it got there is read
// from what the later build was given, never from the answer: "the hours now say 8 to 5" was written over a page that said 8 to 4.
import type { StepRecord } from "./agent.ts";

const COMMON = /^(?:the|and|for|our|your|you|with|are|from|this|that|these|those|have|has|had|was|were|not|but|all|can|will|more|into|out|who|how|its|his|her|their|them|they|any|one|der|die|das|und|für|mit|ein|eine|les|des|une|una|los|las|por|con)$/;
const tokens = (t: string): string[] => t.replace(/<[^<>]*>/g, " ").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const isNumber = (w: string): boolean => /\d/.test(w);
const telling = (w: string): boolean => !isNumber(w) && w.length > 2 && !COMMON.test(w);
/** A number with the word before it: the 5 of "8 to 5" is not the 5 of "from $5". */
const inPlace = (all: readonly string[]): Set<string> => new Set(all.flatMap((w, i) => (isNumber(w) ? [i ? `${all[i - 1]} ${w}` : w] : [])));
const most = (some: readonly string[], of: ReadonlySet<string>): boolean => some.length > 0 && some.filter((w) => of.has(w)).length * 2 >= some.length;

const inputOf = (s: StepRecord): Record<string, unknown> => (s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v));

export interface PageChange { words: string[]; numbers: string[]; placed: string[]; gone: string[] }
/** The words and numbers an edit was to bring, and what it was to take away. */
export function pageChange(edit: StepRecord): PageChange {
  const i = inputOf(edit), was = tokens(text(i.find)), now = tokens(text(i.replace ?? i.content)), had = new Set(was), has = new Set(now), before = inPlace(was);
  const fresh = [...has].filter((w) => !had.has(w));
  return { words: fresh.filter(telling), numbers: fresh.filter(isNumber), placed: [...inPlace(now)].filter((p) => !before.has(p)), gone: [...had].filter((w) => !has.has(w) && (telling(w) || isNumber(w))) };
}
const takesAway = (c: PageChange): boolean => !c.words.length && !c.numbers.length && c.gone.length > 0;

/**
 * Whether what a build was given makes the change: its corrections have the new words, or its description has them once more than the
 * one before (`earlier`), for the site may say "harbour" in ten places. A change with nothing to know it by (only markup, "the" for
 * "a") counts as made.
 */
export function buildHolds(build: StepRecord, c: PageChange, earlier?: StepRecord): boolean {
  const i = inputOf(build), fixes = Array.isArray(i.fix) ? i.fix as unknown[] : i.fix === undefined ? [] : [i.fix];
  if (takesAway(c)) return i.spec !== undefined || fixes.some((f) => !f || typeof f !== "object" || !("value" in f) || [null, ""].includes((f as { value: string | null }).value) || (f as { remove?: unknown }).remove === true);
  const fixed = new Set(tokens(fixes.map((f) => text(f && typeof f === "object" ? { ...f, at: undefined, old: undefined } : f)).join(" ")));
  const spec = tokens(text(i.spec)), last = earlier && inputOf(earlier).spec !== undefined ? tokens(text(inputOf(earlier).spec)) : undefined, placed = inPlace(spec);
  const count = (all: readonly string[], w: string): number => all.reduce((n, x) => n + (x === w ? 1 : 0), 0);
  const more = (w: string): boolean => fixed.has(w) || (last ? count(spec, w) > count(last, w) : spec.includes(w));
  return (c.numbers.every(more) && (last !== undefined || c.numbers.every((n) => fixed.has(n)) || c.placed.every((p) => placed.has(p)))) && (!c.words.length || most(c.words, new Set(c.words.filter(more))));
}

const REMOVED = /\b(?:remov|delet|eras|dropp?(?:ed|ing)?\b|without\b|no longer\b|t(?:ake|ook|aken|aking)\b[^.!?\n]{0,60}\b(?:out|off|away|down)\b)|\bg[oe]t rid of\b/i;
/** Whether the owner's request asks for the change. */
export const askedFor = (request: string, c: PageChange): boolean => {
  const said = new Set(tokens(request));
  return takesAway(c) ? REMOVED.test(request) && c.gone.some((w) => said.has(w)) : c.numbers.some((n) => said.has(n)) || most(c.words, said);
};
/** Whether an answer says that the change was made: it has the new words, and no build of the site was given them. */
export function claimed(answer: string, c: PageChange, builds: readonly StepRecord[]): boolean {
  if (takesAway(c)) return askedFor(answer, c);
  const site = tokens(builds.map((b) => text(inputOf(b).spec) + text(inputOf(b).fix)).join(" ")), known = new Set(site), there = inPlace(site), said = tokens(answer), saidPlaced = inPlace(said);
  return c.placed.some((p) => saidPlaced.has(p) && !there.has(p)) || most(c.words.filter((w) => !known.has(w)), new Set(said));
}
