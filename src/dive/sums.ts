// A question that is nothing but a sum is calculated by IMPEX itself (E-3007; owner, 2026-12-31: "make skydive more accurate and right
// about stuff"). Google's live model miscalculates at a glance, and the free slow models that work the questions out give out on a busy
// evening (a real run, 2027-01-01: they failed after 32 s, the live model worked alone and had 70 of 80 sums right; "10 x 20 = 2,000").
// A sum needs no model: the same exact arithmetic IMPEX's `calculate` tool uses, at once, for nothing.
//
// It is kept narrow on purpose, because a calculated answer is believed: only a question whose own words are a sum and nothing else
// ("12. 859 x 24 =", "Multiplication 21. 6 x 5 =", "(3 + 4) × 2 = ?"), and only where exactly one choice is that number. "What is the
// remainder of 17 / 5", "Round 14 + 23 to the nearest ten", "x + 5 = 12", a date and a time give nothing, and the models go on as before.
import { evaluate } from "../tools/builtin/calculate.ts";

/** What stands before the sum: nothing, the question's number, and at most a short heading before that number ("Division 41."). */
const BEFORE = /^(?:(\p{L}[\p{L} '&-]{0,40}?)[\s:]+)?(?:(?:question|q)\s*\.?\s*#?\d{1,3}\s*[.):]|#?\d{1,3}\s*[.)])\s+(?=\S)/iu;
/** A heading that changes what is asked: then it is no plain sum. */
const OTHER = /\b(?:round\w*|estimat\w*|approx\w*|about|roughly|nearest|remainder|mod(?:ulo)?|not|except|wrong|false|base|binary|hex\w*|roman|time|clock|date)\b/i;
/** After the sum: an equals sign and a place for the answer, or nothing. */
const AFTER = /\s*(?:=\s*[?_.…\u25A1\u2610\s]*)?$/u;
const SUM = /^[\d\s.,+\-−–x×*·∙/÷()]+$/iu;
const SIGN = String.raw`[+\-−–x×*·∙/÷]`;
const TWO = new RegExp(String.raw`[\d)]\s*${SIGN}\s*[\d(.\-−–]`, "iu");

/** The sum a question is, as it reads and as it is calculated. Undefined: its words are more or less than a sum. */
export function sumIn(asked: string): { reads: string; sum: string } | undefined {
  let t = asked.replace(/\s+/g, " ").trim();
  const before = BEFORE.exec(t);
  if (before) { if (before[1] && (OTHER.test(before[1]) || before[1].trim().split(/\s+/).length > 3)) return undefined; t = t.slice(before[0].length); }
  t = t.replace(AFTER, "").trim();
  if (!t || t.length > 120 || !SUM.test(t) || !TWO.test(t)) return undefined;
  // A comma counts only between thousands ("1,404"): a decimal comma or a list is not guessed at. A dot needs digits behind it.
  if (/,/.test(t.replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")) || /\.(?!\d)/.test(t)) return undefined;
  // Two numbers side by side are no sum ("21 6 x 5": a number of the page got into it).
  if (/\d\s+[\d(]|\)\s*[\d(]/.test(t)) return undefined;
  return { reads: t, sum: t.replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/[·∙]/g, "*") };
}

function valueOf(sum: string): number | undefined {
  try { const v = evaluate(sum); return Number.isFinite(v) && Math.abs(v) < 1e15 ? v : undefined; } catch { return undefined; } // division by zero and the like: no number
}

/** A choice as a letter or number in brackets before its text: "a. 288", "(B) 12", "C: 0.5", "2) 7". */
const LABEL = /^\s*(?:\(?[a-h]\)?\s*[.):]|\(?\d\))\s+/i;
const WHOLE = /^([-−–+]?)\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)$/;
const PART = /^([-−–]?)\s*(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/;
/** The number a choice is, when it is a number and nothing else: "1,404", "-3", "0.75", "3/4", "1 1/2". */
export function numberOf(choice: string): number | undefined {
  const t = choice.replace(LABEL, "").replace(/\s+/g, " ").trim();
  const whole = WHOLE.exec(t);
  if (whole) return (/[-−–]/.test(whole[1]!) ? -1 : 1) * Number(whole[2]!.replace(/,/g, ""));
  const part = PART.exec(t);
  if (part && Number(part[4]) !== 0) return (part[1] ? -1 : 1) * (Number(part[2] ?? 0) + Number(part[3]) / Number(part[4]));
  return undefined;
}
const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
/** A number as it is written down: whole where it is whole, else without the noise of binary fractions. */
const written = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(12))));

export interface Sum { /** The choice that is the sum's value, by its name; for a field, the number to write. */ says: string; why: string }
/** The one choice that is this sum's value. Undefined: no plain sum, no such choice, or more than one. */
export function sumPick(asked: string, choices: readonly string[]): Sum | undefined {
  const it = sumIn(asked), v = it && valueOf(it.sum);
  if (!it || v === undefined || choices.length < 2) return undefined;
  const fit = choices.filter((c) => { const n = numberOf(c); return n !== undefined && same(n, v); });
  return fit.length === 1 ? { says: fit[0]!, why: `calculated by IMPEX itself, exactly: ${it.reads} = ${written(v)}` } : undefined;
}
/** The number to write into a field. Only a whole number: how a page wants a fraction written (0.75, 3/4) is not known. Only after "=". */
export function sumWritten(asked: string): Sum | undefined {
  // A field has no choices that could contradict: its label must end like a sum that waits for its answer ("19 - 8 ="). A phone
  // number, a date or "1-10" before a field is no sum (review).
  if (!/=\s*[?_.…\u25A1\u2610\s]*$/u.test(asked)) return undefined;
  const it = sumIn(asked), v = it && valueOf(it.sum);
  return it && v !== undefined && Number.isInteger(v) ? { says: String(v), why: `calculated by IMPEX itself, exactly: ${it.reads} = ${v}` } : undefined;
}
