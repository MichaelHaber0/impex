// What an edit of a page was to change, and whether something else made that change or speaks of it (E-1978). A page the site builder
// wrote is not changed by hand: the edit is refused, and the change belongs into the site's description. Whether it got there is read
// from what the later build was given, never from the answer: "the hours now say 8 to 5" was written over a page that said 8 to 4.
import type { StepRecord } from "./agent.ts";

const COMMON = /^(?:the|and|for|our|your|you|with|are|from|this|that|these|those|have|has|had|was|were|not|but|all|can|will|more|into|out|who|how|its|his|her|their|them|they|any|one|der|die|das|und|für|mit|ein|eine|les|des|une|una|los|las|por|con)$/;
/** Scripts that write no blanks between words: read by pairs of characters, as a whole clause is never said twice the same (E-2059). */
const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}", HAS_CJK = new RegExp(`[${CJK}]`, "u"), RUNS = new RegExp(`[${CJK}]+|[^${CJK}]+`, "gu");
const pairs = (run: string): string[] => { const all = [...run]; return all.length < 3 ? [run] : all.slice(1).map((c, i) => all[i]! + c); };
const tokens = (t: string): string[] => (t.replace(/<[^<>]*>/g, " ").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).flatMap((w) => (HAS_CJK.test(w) ? w.match(RUNS)!.flatMap((r) => (HAS_CJK.test(r) ? pairs(r) : [r])) : [w]));
const isNumber = (w: string): boolean => /\d/.test(w);
const telling = (w: string): boolean => !isNumber(w) && (w.length > 2 || HAS_CJK.test(w)) && !COMMON.test(w);
/** A number with the word before it: the 5 of "8 to 5" is not the 5 of "from $5". */
const inPlace = (all: readonly string[]): Set<string> => new Set(all.flatMap((w, i) => (isNumber(w) ? [i ? `${all[i - 1]} ${w}` : w] : [])));
const most = (some: readonly string[], of: ReadonlySet<string>): boolean => some.length > 0 && some.filter((w) => of.has(w)).length * 2 >= some.length;

const inputOf = (s: StepRecord): Record<string, unknown> => (s.input && typeof s.input === "object" ? (s.input as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v));

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
/** The words of a value, without the names of its fields. */
const wordsOf = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(wordsOf) : isObj(v) ? Object.entries(v).flatMap(([k, x]) => (k === "type" ? [] : wordsOf(x))) : v === undefined || v === null ? [] : tokens(String(v)));

export interface PageChange { words: string[]; numbers: string[]; placed: string[]; gone: string[]; /** What stands around it, before and after. */ around: string[] }
/** The words and numbers an edit was to bring, and what it was to take away. */
export function pageChange(edit: StepRecord): PageChange {
  const i = inputOf(edit), was = tokens(text(i.find)), now = tokens(text(i.replace ?? i.content)), had = new Set(was), has = new Set(now), before = inPlace(was);
  const fresh = [...has].filter((w) => !had.has(w));
  return { words: fresh.filter(telling), numbers: fresh.filter(isNumber), placed: [...inPlace(now)].filter((p) => !before.has(p)), gone: [...had].filter((w) => !has.has(w) && (telling(w) || isNumber(w))), around: [...had].filter((w) => telling(w) || isNumber(w)) };
}
const takesAway = (c: PageChange): boolean => !c.words.length && !c.numbers.length && c.gone.length > 0;

/** A description as it was sent: an object, or its text. */
const described = (spec: unknown): unknown => { if (typeof spec !== "string") return spec; try { return JSON.parse(spec); } catch { return undefined; } };
/** What a place of a description holds, where that can be known. A field it calls otherwise is looked for in what holds it. */
function heldAt(spec: unknown, at: unknown): string[] | undefined {
  let v = spec;
  if (typeof at !== "string" || !isObj(v)) return undefined;
  const path = at.split(/[.[\]]+/).filter(Boolean);
  for (const [n, k] of path.entries()) {
    const next = v !== null && typeof v === "object" ? (v as Obj)[k] : undefined;
    if (next === undefined) return n === path.length - 1 && isObj(v) ? wordsOf(v) : undefined;
    v = next;
  }
  return wordsOf(v);
}
/** What a correction puts there: its value, or the fields beside its place. */
const putBy = (f: Obj): unknown => ("value" in f ? f.value : Object.fromEntries(Object.entries(f).filter(([k]) => !/^(?:at|old|remove)$/.test(k))));

/**
 * Whether what a build was given makes the change: its corrections have the new words, or its description has them once more than the
 * one before (`earlier`), for the site may say "harbour" in ten places. What was to go is gone when the new description has it less often,
 * or when a correction took it out of the place that held it (E-2059). A change with nothing to know it by (only markup, "the" for "a")
 * counts as made.
 */
export function buildHolds(build: StepRecord, c: PageChange, earlier?: StepRecord): boolean {
  const i = inputOf(build), fixes = Array.isArray(i.fix) ? i.fix as unknown[] : i.fix === undefined ? [] : [i.fix], first = earlier && inputOf(earlier).spec;
  const spec = tokens(text(i.spec)), last = first !== undefined ? tokens(text(first)) : undefined, placed = inPlace(spec);
  const count = (all: readonly string[], w: string): number => all.reduce((n, x) => n + (x === w ? 1 : 0), 0);
  if (takesAway(c)) {
    if (i.spec !== undefined) { const still = c.gone.filter((w) => (last ? count(spec, w) >= count(last, w) : spec.includes(w))).length; return last ? still * 2 < c.gone.length : still < c.gone.length; }
    const before = described(first);
    return fixes.some((f) => {
      if (!isObj(f)) return true;
      const held = f.old !== undefined ? tokens(text(f.old)) : heldAt(before, f.at), now = f.remove === true ? [] : wordsOf(putBy(f)), had = new Set(held);
      // Nothing is put there: it held most of it. Another text is: it held all of it, and the new one does not.
      return held === undefined ? !now.length : now.length ? c.gone.every((w) => had.has(w)) && !most(c.gone, new Set(now)) : most(c.gone, had);
    });
  }
  // "$5" on a new roll is not the 5 of "8 to 5": a figure counts where the correction speaks of the same thing, or of nothing else.
  const near = new Set(c.around), about = (f: unknown): boolean => { const all = isObj(f) ? [...tokens(text(f.old)), ...wordsOf(putBy(f))] : wordsOf(f); return all.some((w) => near.has(w)) || !all.some(telling); };
  const fixed = new Set((c.numbers.length ? fixes.filter(about) : fixes).flatMap((f) => (isObj(f) ? wordsOf(putBy(f)) : wordsOf(f))));
  const more = (w: string): boolean => fixed.has(w) || (last ? count(spec, w) > count(last, w) : spec.includes(w));
  return (c.numbers.every(more) && (last !== undefined || c.numbers.every((n) => fixed.has(n)) || c.placed.every((p) => placed.has(p)))) && (!c.words.length || most(c.words, new Set(c.words.filter(more))));
}

/** Words for taking something out, in the languages a request may come in. */
const REMOVED = new RegExp(["\\b(?:remov|delet|eras|dropp?(?:ed|ing)?\\b|without\\b|no longer\\b|cut\\b|hid(?:e|es|den|ing)?\\b|scrap(?:s|ped)?\\b|omit|gone\\b|g[oe]t rid of\\b)", "\\b(?:t(?:ake|ook|aken|aking)|le(?:ave|ft|aving)|strike|struck)\\b[^.!?\\n]{0,60}\\b(?:out|off|away|down)\\b",
  "\\b(?:entfern|l\u00f6sch|streich|weglass|wegnehm|weggel|herausn|rausn|quit(?:a|ar|e|ado|en)\\b|elimin|borr(?:a|ar|e|ado)\\b|supprim|enlev|retir|efface|rimuov|rimoss|togli|cancell|verwijder)", "\u5220|\u522a|\u53bb\u6389|\u79fb\u9664|\u524a\u9664|\u6d88\u3057|\u5916\u3057|\uc0ad\uc81c|\uc9c0\uc6cc|\ube7c"].join("|"), "i");
/** Whether the owner's request asks for the change. A figure may be asked for in words ("make the rye loaf cost seven"): then what it stands beside says so. */
export const askedFor = (request: string, c: PageChange): boolean => {
  const said = new Set(tokens(request));
  return takesAway(c) ? REMOVED.test(request) && c.gone.some((w) => said.has(w)) : c.numbers.some((n) => said.has(n)) || most(c.words, said)
    || (c.numbers.length > 0 && !c.gone.some((w) => isNumber(w) && said.has(w)) && most(c.around.filter(telling), said));
};
/** Whether an answer says that the change was made: it has the new words, and no build of the site was given them. */
export function claimed(answer: string, c: PageChange, builds: readonly StepRecord[]): boolean {
  if (takesAway(c)) return askedFor(answer, c);
  const site = tokens(builds.map((b) => text(inputOf(b).spec) + text(inputOf(b).fix)).join(" ")), known = new Set(site), there = inPlace(site), said = tokens(answer), saidPlaced = inPlace(said);
  return c.placed.some((p) => saidPlaced.has(p) && !there.has(p)) || most(c.words.filter((w) => !known.has(w)), new Set(said));
}
