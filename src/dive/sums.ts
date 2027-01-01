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
const OTHER = /\b(?:round\w*|estimat\w*|approx\w*|about|roughly|nearest|remainders?|mod(?:ulo)?|not|except|wrong|incorrect|false|opposites?|base|binary|hex\w*|roman|numerals?|time|clock|date)\b/i;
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

// ---------- questions in words that are exact all the same (E-3010) ----------
// A real test went in twice with "How many hours are in 1/3 of a day?" answered 6 (2027-01-01): the live model's glance, and the free
// slow models that look a second time were at their limit at that moment. Such a question needs no model either. Each kind below is
// read by its whole wording, from its first word to its last: one word more (a story before it, "about", "and add 5") and nothing is
// calculated, and the models go on as before. Only measures that are the same in every country, only whole wordings, and, as for a
// plain sum, only where exactly one choice is the result. Everything is calculated in whole numbers, so no rounding of the machine's.

/** A fraction of two whole numbers, reduced. */
interface Part { n: bigint; d: bigint }
const gcd = (a: bigint, b: bigint): bigint => { let x = a < 0n ? -a : a, y = b < 0n ? -b : b; while (y) [x, y] = [y, x % y]; return x; };
function part(n: bigint, d = 1n): Part | undefined {
  if (d === 0n) return undefined;
  const g = gcd(n, d) || 1n, s = d < 0n ? -1n : 1n;
  return { n: (s * n) / g, d: (s * d) / g };
}
const times = (a: Part, b: Part): Part => part(a.n * b.n, a.d * b.d)!;
const over = (a: Part, b: Part): Part | undefined => part(a.n * b.d, a.d * b.n);
const plus = (a: Part, b: Part): Part => part(a.n * b.d + b.n * a.d, a.d * b.d)!;
const minus = (a: Part, b: Part): Part => part(a.n * b.d - b.n * a.d, a.d * b.d)!;
const below = (a: Part, b: Part): boolean => a.n * b.d < b.n * a.d;
const value = (a: Part): number => Number(a.n) / Number(a.d);

const NUM = String.raw`(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)`;
/** "1,404", "2.5", ".7": the digits before and behind the point. Undefined: no such number, or too long to be one of a test. */
function digits(text: string): { whole: string; behind: string } | undefined {
  const m = /^((?:\d{1,3}(?:,\d{3})+|\d+)?)(?:\.(\d+))?$/.exec(text.trim());
  if (!m || (!m[1] && !m[2])) return undefined;
  const whole = (m[1] ?? "").replace(/,/g, ""), behind = m[2] ?? "";
  return whole.length + behind.length > 15 ? undefined : { whole, behind };
}
function decimal(text: string): Part | undefined {
  const d = digits(text);
  return d && part(BigInt(`${d.whole}${d.behind}` || "0"), 10n ** BigInt(d.behind.length));
}
const COUNT = new Map<string, bigint>([["a", 1n], ["an", 1n], ["one", 1n], ["two", 2n], ["three", 3n], ["four", 4n], ["five", 5n], ["six", 6n], ["seven", 7n], ["eight", 8n], ["nine", 9n], ["ten", 10n], ["eleven", 11n], ["twelve", 12n]]);
const NTH = new Map<string, bigint>([["half", 2n], ["halves", 2n], ["third", 3n], ["thirds", 3n], ["quarter", 4n], ["quarters", 4n], ["fourth", 4n], ["fourths", 4n], ["fifth", 5n], ["fifths", 5n], ["sixth", 6n], ["sixths", 6n], ["eighth", 8n], ["eighths", 8n], ["tenth", 10n], ["tenths", 10n]]);
const NTHS = [...NTH.keys()].join("|");
/** How much of something: "1", "2.5", "two", "a", "1/3 of a", "1 1/2", "half an", "three quarters of a". */
function amount(text: string): Part | undefined {
  const t = text.trim().toLowerCase();
  const count = COUNT.get(t);
  if (count !== undefined) return part(count);
  const mixed = /^(\d{1,6}) (\d{1,6})\s*\/\s*(\d{1,6})$/.exec(t);
  if (mixed) { const f = part(BigInt(mixed[2]!), BigInt(mixed[3]!)); return f && plus(part(BigInt(mixed[1]!))!, f); }
  const fraction = /^(\d{1,6})\s*\/\s*(\d{1,6})(?: of (?:an?|one))?$/.exec(t);
  if (fraction) return part(BigInt(fraction[1]!), BigInt(fraction[2]!));
  if (/^half(?: (?:of )?an?)?$/.test(t)) return part(1n, 2n);
  const nth = new RegExp(String.raw`^(an?|one|two|three|four|five|six|seven|eight|nine) (${NTHS})(?: of an?)?$`).exec(t);
  if (nth) return part(COUNT.get(nth[1]!)!, NTH.get(nth[2]!)!);
  return decimal(t);
}

/** Measures with one size everywhere. Not among them on purpose: a year in days or weeks, a month in days, cups, spoons, fluid ounces and tons (they differ by country). */
const MEASURES: Record<string, Record<string, bigint>> = {
  time: { second: 1n, minute: 60n, hour: 3600n, day: 86_400n, week: 604_800n },
  calendar: { month: 1n, year: 12n, decade: 120n, century: 1200n, millennium: 12_000n },
  "metric length": { millimeter: 1n, centimeter: 10n, meter: 1000n, kilometer: 1_000_000n },
  length: { inch: 1n, foot: 12n, yard: 36n, mile: 63_360n },
  "metric weight": { milligram: 1n, gram: 1000n, kilogram: 1_000_000n },
  weight: { ounce: 1n, pound: 16n },
  "metric volume": { milliliter: 1n, liter: 1000n },
  volume: { pint: 1n, quart: 2n, gallon: 8n },
};
const PLURAL: Record<string, string[]> = { foot: ["feet"], inch: ["inches"], century: ["centuries"], millennium: ["millennia", "millenniums"] };
interface Unit { kind: string; size: bigint; names: string[] }
const UNITS = new Map<string, Unit>();
for (const [kind, list] of Object.entries(MEASURES)) for (const [name, size] of Object.entries(list)) {
  const spelled = /(?:meter|liter)$/.test(name) ? [name, name.replace(/er$/, "re")] : [name];
  const unit: Unit = { kind, size, names: spelled.flatMap((s) => [s, ...(PLURAL[s] ?? [`${s}s`])]) };
  for (const n of unit.names) UNITS.set(n, unit);
}
/** So much of one unit, in another of the same kind of measure. */
function inUnit(much: string, of: string, as: string): { v: Part; unit: Unit } | undefined {
  const a = UNITS.get(as.toLowerCase()), b = UNITS.get(of.toLowerCase()), n = amount(much);
  if (!a || !b || !n || n.n <= 0n || a.kind !== b.kind) return undefined;
  return { v: times(n, part(b.size, a.size)!), unit: a };
}

/**
 * What stands before the question itself is only its number and a short heading. A heading that changes what is asked ends it, the same
 * headings as for a plain sum (review: under "Rounding", "the sum of 14 and 23" asks for 40, under "Binary" 10 and 11 make 101). One
 * about rounding leaves the question that itself says "round ... to the nearest ...": `rounding`.
 */
function worded(asked: string): { t: string; rounding: boolean } | undefined {
  let t = asked.replace(/\s+/g, " ").replace(/[\u2018\u2019]/g, "'").trim(), rounding = false;
  const before = BEFORE.exec(t);
  if (before) {
    if (before[1]) {
      // "True or False" over a part of a test only says how its answers read.
      const heading = before[1].replace(/\btrue (?:or|\/) false\b/i, "");
      if (before[1].trim().split(/\s+/).length > 3) return undefined;
      if (OTHER.test(heading)) { if (OTHER.test(heading.replace(/\b(?:round\w*|nearest)\b/gi, ""))) return undefined; rounding = true; }
    }
    t = t.slice(before[0].length).trim();
  }
  return t && t.length <= 160 ? { t, rounding } : undefined;
}
const shown = (v: Part): string => written(value(v));
/** The one choice that is this number; `strip` takes away what may stand around it (a unit, a currency sign). */
function only(choices: readonly string[], v: Part, reads: string, strip: (c: string) => string = (c) => c): Sum | undefined {
  const x = value(v), fit = choices.filter((c) => { const n = numberOf(strip(c)); return n !== undefined && same(n, x); });
  return fit.length === 1 ? { says: fit[0]!, why: `calculated by IMPEX itself, exactly: ${reads}` } : undefined;
}

const HOW_MANY = /^how many (\p{L}+) (?:(?:are|is) (?:there )?in|in|make(?: up)?|equal|(?:are|is) equal to) (.+?) (\p{L}+)\s*\??$/iu;
function unitsPick(t: string, choices: readonly string[]): Sum | undefined {
  const m = HOW_MANY.exec(t), got = m && inUnit(m[2]!, m[3]!, m[1]!);
  if (!m || !got) return undefined;
  const behind = new RegExp(String.raw`\s+(?:${got.unit.names.join("|")})\s*$`, "i");
  return only(choices, got.v, `${m[2]} ${m[3]} = ${shown(got.v)} ${m[1]}`, (c) => c.replace(behind, ""));
}

const LEAD = String.raw`(?:(?:what(?:'s| is)|find|calculate|compute|work out|evaluate) )?`, END = String.raw`\s*[?.]?$`;
const OF_ALL = new RegExp(String.raw`^${LEAD}(?:the )?(sum|total|product) of ((?:${NUM}, )*${NUM},? and ${NUM})${END}`, "i");
const OF_TWO = new RegExp(String.raw`^${LEAD}(?:the )?(difference|quotient) (?:of|between) (${NUM}) and (${NUM})${END}`, "i");
const A_AND_B = new RegExp(String.raw`^${LEAD}(${NUM}) (plus|minus|times|multiplied by|divided by) (${NUM})${END}`, "i");
const PERCENT = new RegExp(String.raw`^${LEAD}(${NUM})\s?(?:%|percent|per cent) of (${NUM})${END}`, "i");
const PART_OF = new RegExp(String.raw`^${LEAD}(\d{1,6}\s*/\s*\d{1,6}|half|(?:an?|one|two|three|four|five|six|seven|eight|nine) (?:${NTHS})) of (${NUM})${END}`, "i");
const ROOT = new RegExp(String.raw`^${LEAD}(?:the )?square root of (\d{1,12})${END}`, "i");
const POWER = new RegExp(String.raw`^${LEAD}(?:(${NUM}) (squared|cubed)|the (square|cube) of (${NUM}))${END}`, "i");
function inWords(t: string): { v: Part; reads: string } | undefined {
  const all = OF_ALL.exec(t);
  if (all) {
    const ns = all[2]!.split(/,? and |, /).map(decimal);
    if (ns.some((n) => !n)) return undefined;
    const product = /product/i.test(all[1]!);
    return { v: (ns as Part[]).reduce((a, b) => (product ? times(a, b) : plus(a, b))), reads: `${all[2]!.split(/,? and |, /).join(product ? " x " : " + ")} = ` };
  }
  const two = OF_TWO.exec(t) ?? A_AND_B.exec(t);
  if (two) {
    const word = (OF_TWO.test(t) ? two[1]! : two[2]!).toLowerCase(), a = decimal(OF_TWO.test(t) ? two[2]! : two[1]!), b = decimal(two[3]!);
    if (!a || !b) return undefined;
    const sign = /difference|minus/.test(word) ? "-" : /quotient|divided/.test(word) ? "/" : word === "plus" ? "+" : "x";
    // "The difference between 78 and 93": 15 or -15 is a matter of reading, so only the larger one first. "78 minus 93" is -15.
    const v = sign === "-" ? (word === "difference" && below(a, b) ? undefined : minus(a, b)) : sign === "/" ? over(a, b) : sign === "+" ? plus(a, b) : times(a, b);
    return v && { v, reads: `${shown(a)} ${sign} ${shown(b)} = ` };
  }
  const percent = PERCENT.exec(t);
  if (percent) { const a = decimal(percent[1]!), b = decimal(percent[2]!); return a && b ? { v: times(times(a, part(1n, 100n)!), b), reads: `${shown(a)}% of ${shown(b)} = ` } : undefined; }
  const of = PART_OF.exec(t);
  if (of) { const a = amount(of[1]!), b = decimal(of[2]!); return a && b ? { v: times(a, b), reads: `${of[1]} of ${shown(b)} = ` } : undefined; }
  const root = ROOT.exec(t);
  if (root) { const n = BigInt(root[1]!), r = BigInt(Math.round(Math.sqrt(Number(n)))); return r * r === n ? { v: part(r)!, reads: `the square root of ${n} = ` } : undefined; }
  const power = POWER.exec(t);
  if (power) { const a = decimal(power[1] ?? power[4]!), cube = /cube/i.test(power[2] ?? power[3]!); return a ? { v: cube ? times(a, times(a, a)) : times(a, a), reads: `${shown(a)} ${cube ? "cubed" : "squared"} = ` } : undefined; }
  return undefined;
}

/** A choice as a fraction the way it is written: "4/5", "1 1/2", "3". */
function written_(choice: string): { v: Part; reduced: boolean } | undefined {
  const t = choice.replace(LABEL, "").replace(/\s+/g, " ").trim(), m = /^(?:(\d{1,9}) )?(\d{1,9})\s*\/\s*(\d{1,9})$/.exec(t);
  if (m) {
    const n = BigInt(m[2]!), d = BigInt(m[3]!), f = part(n, d);
    return f && { v: m[1] ? plus(part(BigInt(m[1]))!, f) : f, reduced: gcd(n, d) === 1n && d > 1n && (!m[1] || n < d) };
  }
  return /^\d{1,12}$/.test(t) ? { v: part(BigInt(t))!, reduced: true } : undefined;
}
const REDUCE = /^(?:(?:reduce|simplify) (?:the fraction )?(\d{1,9})\s*\/\s*(\d{1,9})(?: (?:to|in) (?:its |the )?(?:lowest|simplest) (?:terms?|form))?|write (?:the fraction )?(\d{1,9})\s*\/\s*(\d{1,9}) in (?:its |the )?(?:lowest|simplest) (?:terms?|form))\s*[?.]?$/i;
function reducePick(t: string, choices: readonly string[]): Sum | undefined {
  const m = REDUCE.exec(t), v = m && part(BigInt(m[1] ?? m[3]!), BigInt(m[2] ?? m[4]!));
  if (!m || !v) return undefined;
  // The same value that is not reduced ("8/10") is the wrong answer here.
  const fit = choices.filter((c) => { const w = written_(c); return w && w.reduced && w.v.n === v.n && w.v.d === v.d; });
  return fit.length === 1 ? { says: fit[0]!, why: `calculated by IMPEX itself, exactly: ${m[1] ?? m[3]}/${m[2] ?? m[4]} = ${v.d === 1n ? v.n : `${v.n}/${v.d}`}` } : undefined;
}

const SIDE = String.raw`([-\u2212\u2013]?)\s?(\d{1,6}\s*/\s*\d{1,6}|${NUM})`;
const COMPARE = new RegExp(String.raw`^${SIDE}\s*(?:_{2,}|[\u25A1\u2610])\s*${SIDE}\s*\.?$`);
const SIGNS: ReadonlyArray<readonly [RegExp, "<" | ">" | "="]> = [[/^(?:<|(?:is )?(?:less|smaller) than)$/i, "<"], [/^(?:>|(?:is )?(?:greater|more|larger) than)$/i, ">"], [/^(?:=|(?:is )?equal to|equals)$/i, "="]];
function side(sign: string, text: string): Part | undefined {
  const f = /^(\d{1,6})\s*\/\s*(\d{1,6})$/.exec(text), v = f ? part(BigInt(f[1]!), BigInt(f[2]!)) : decimal(text);
  return v && (sign ? part(-v.n, v.d) : v);
}
function comparePick(t: string, choices: readonly string[]): Sum | undefined {
  const m = COMPARE.exec(t), a = m && side(m[1]!, m[2]!), b = m && side(m[3]!, m[4]!);
  if (!m || !a || !b) return undefined;
  const signs = choices.map((c) => SIGNS.find(([r]) => r.test(c.replace(LABEL, "").trim()))?.[1]);
  // Every choice has to be a comparison, each another one: "maybe" beside "<" is another kind of question.
  if (signs.some((s) => !s) || new Set(signs).size !== signs.length) return undefined;
  const is = below(a, b) ? "<" : below(b, a) ? ">" : "=", at = signs.indexOf(is);
  return at < 0 ? undefined : { says: choices[at]!, why: `calculated by IMPEX itself, exactly: ${m[1] ? "-" : ""}${m[2]} ${is} ${m[3] ? "-" : ""}${m[4]}` };
}

const PLACES: ReadonlyArray<readonly [RegExp, number]> = [[/^tens?$/, 1], [/^hundreds?$/, 2], [/^thousands?$/, 3], [/^ten thousands?$/, 4], [/^hundred thousands?$/, 5], [/^millions?$/, 6],
  [/^(?:whole number|whole|integer|ones?|units?|dollar|pound|euro)$/, 0], [/^tenths?$/, -1], [/^(?:hundredths?|cent|penny)$/, -2], [/^thousandths?$/, -3]];
const ROUND = new RegExp(String.raw`^round(?: off)? [$\u00A3\u20AC]?\s?(${NUM}) to (?:the )?nearest (.+?)\s*[?.]?$`, "i");
const MONEY = /^[$\u00A3\u20AC]\s?/;
function roundPick(t: string, choices: readonly string[]): Sum | undefined {
  const m = ROUND.exec(t), d = m && digits(m[1]!), place = m ? PLACES.find(([r]) => r.test(m[2]!.toLowerCase().replace(/ (?:place|digit)$/, "")))?.[1] : undefined;
  if (!m || !d || place === undefined) return undefined;
  const all = BigInt(`${d.whole}${d.behind}` || "0"), scale = BigInt(d.behind.length), drop = Number(scale) + place;
  let v = part(all, 10n ** scale)!;
  if (drop > 0) {
    const unit = 10n ** BigInt(drop), rest = all % unit;
    // Exactly in the middle ("25 to the nearest ten"): up is what most schools teach, not what all pages score. Left to the models.
    if (rest * 2n === unit) return undefined;
    v = part((all / unit + (rest * 2n > unit ? 1n : 0n)) * unit, 10n ** scale)!;
  }
  return only(choices, v, `${m[1]} to the nearest ${m[2]} = ${shown(v)}`, (c) => c.replace(LABEL, "").trim().replace(MONEY, ""));
}

const STATES = /^(?:true or false\s*[:?.]?\s*)?(.+?) = (.+?)\s*\.?$/i;
function statementPick(t: string, choices: readonly string[]): Sum | undefined {
  // Only "True" and "False" say of themselves what they mean.
  const names = choices.map((c) => c.replace(LABEL, "").trim().replace(/\.$/, "").toLowerCase()), yes = names.indexOf("true"), no = names.indexOf("false");
  const m = STATES.exec(t);
  if (!m || choices.length !== 2 || yes < 0 || no < 0) return undefined;
  const left = /^(.+?) (\p{L}+)$/u.exec(m[1]!), right = /^(.+?) (\p{L}+)$/u.exec(m[2]!);
  let holds: boolean | undefined;
  if (left && right) {
    // "21 days = 3 weeks": both sides in the unit of the left one.
    const a = inUnit(left[1]!, left[2]!, left[2]!), b = inUnit(right[1]!, right[2]!, left[2]!);
    if (a && b) holds = a.v.n === b.v.n && a.v.d === b.v.d;
  } else if (!left && !right) {
    // "7 + 5 = 12": a sum and the number it is said to be.
    const sum = sumIn(m[1]!), is = sum && valueOf(sum.sum), said = decimal(m[2]!);
    if (sum && is !== undefined && said) holds = same(is, value(said));
  }
  return holds === undefined ? undefined : { says: choices[holds ? yes : no]!, why: `calculated by IMPEX itself, exactly: ${m[1]} ${holds ? "=" : "is not"} ${m[2]}` };
}

/**
 * The one choice that is right by calculation alone: a plain sum, or one of the kinds in words above. Undefined: the question is more
 * than that, or the result is not exactly one of the choices.
 */
export function exactPick(asked: string, choices: readonly string[]): Sum | undefined {
  const sum = sumPick(asked, choices);
  if (sum || choices.length < 2) return sum;
  const w = worded(asked);
  if (w === undefined) return undefined;
  const t = w.t;
  if (w.rounding) return roundPick(t, choices);
  const units = unitsPick(t, choices);
  if (units) return units;
  const words = inWords(t), said = words && only(choices, words.v, `${words.reads}${shown(words.v)}`);
  return said ?? reducePick(t, choices) ?? comparePick(t, choices) ?? roundPick(t, choices) ?? statementPick(t, choices);
}
