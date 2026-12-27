// Which of a person's own things a few words mean: "push the dentist to Friday", "done with the passport" (ADR-0421).
import { nearest } from "./typos.ts";

export const plainWords = (t: string): string => t.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const LITTLE = new Set("the a an my our your with to for at on in of and event appointment meeting reminder remind me about".split(" "));
/** The very words first, then those that have all of them, then a slip of the pen. More than one: nobody knows which. */
export function meantBy<T>(said: string, all: readonly T[], textOf: (x: T) => string): T[] {
  const want = plainWords(said), same = all.filter((x) => plainWords(textOf(x)) === want);
  if (same.length) return same;
  const words = want.split(" ").filter((w) => !LITTLE.has(w)), has = words.length ? all.filter((x) => { const own = plainWords(textOf(x)).split(" "); return words.every((w) => own.some((o) => o === w || (w.length > 3 && o.startsWith(w)) || (o.length > 3 && w.startsWith(o)))); }) : [];
  if (has.length) return has;
  const near = nearest(said, all.map(textOf));
  return near === undefined ? [] : all.filter((x) => textOf(x) === near);
}
/** "It", "that reminder", "the last one" name none. */
export const namesNone = (said: string): boolean => /^(?:it|this|that|(?:the|my|that|this|last) (?:last )?(?:reminder|one|alarm))$/i.test(said.trim());
