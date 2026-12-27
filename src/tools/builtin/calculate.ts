// calculate: exact arithmetic for the model, which is unreliable at it. A small recursive-descent
// parser; nothing is ever passed to eval.
import { z } from "zod";
import type { Tool } from "../registry.ts";
import { dateSum } from "../../shared/date-sums.ts";

/** round(x, places) on the number as it is written: 1.005 is 1.01 to two places, although the stored number lies just below it (E-1598). */
function round(x: number, places = 0): number {
  if (!Number.isInteger(places) || Math.abs(places) > 15) throw new Error("round() takes a whole number of places");
  if (Number.isInteger(x) && places >= 0) return x;
  const shift = (n: number, by: number) => {
    const [digits, power = "0"] = String(n).split("e");
    return Number(`${digits}e${Number(power) + by}`);
  };
  return shift(Math.round(shift(Number(x.toPrecision(15)), places)), -places);
}

/** The remainder as people mean it, never below zero for a positive b: 3 o'clock less 14 hours is 13, not -11 (E-1736). */
const mod = (a: number, b: number) => ((a % b) + b) % b;

const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, round, floor: Math.floor, ceil: Math.ceil,
  ln: Math.log, log: Math.log10, exp: Math.exp, sin: Math.sin, cos: Math.cos, tan: Math.tan,
  min: Math.min, max: Math.max, mod, pow: Math.pow,
};
const ARITY: Record<string, number> = { mod: 2, pow: 2 }; // min/max take any number, round one or two; the rest take one
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

type Token = { t: "num"; v: number } | { t: "id"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)|([a-z_][a-z0-9_]*)|(\*\*|[-+*/^%(),]))/gy;
  // Everyday forms models send: "15% of 240", "$120", "×", "÷", a long minus. (Commas stay: they separate min/max arguments.)
  const text = src.toLowerCase().replace(/×|(?<=[\d)]\s*)x(?=\s*[\d(.])/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-")
    .replace(/%\s*of\b/g, "% *").replace(/\$/g, "");
  let end = 0;
  for (let m; (m = re.exec(text)); end = re.lastIndex) {
    if (m[1] !== undefined) out.push({ t: "num", v: Number(m[1]) });
    else if (m[2] !== undefined) out.push({ t: "id", v: m[2] });
    else out.push({ t: "op", v: m[3] === "**" ? "^" : m[3]! });
  }
  if (text.slice(end).trim()) throw new Error(`Unexpected "${text.slice(end).trim().slice(0, 10)}"`);
  return out;
}

/** Evaluate an arithmetic expression. `%` after a number is a percentage (50% = 0.5); use mod(a, b) for remainders. `names`: what earlier lines worked out. */
export function evaluate(src: string, names: ReadonlyMap<string, number> = new Map()): number {
  const tokens = tokenize(src);
  let i = 0;
  const peek = (v: string) => tokens[i]?.t === "op" && tokens[i]?.v === v;
  const take = (v: string) => (peek(v) ? (i++, true) : false);
  const expect = (v: string) => {
    if (!take(v)) throw new Error(`Expected "${v}"`);
  };

  /** Why there is no number, of the first step that had none. */
  let why: string | undefined;
  const no = (reason: string, x: number) => { if (!Number.isFinite(x)) why ??= reason; return x; };
  const over = (a: number, b: number) => (b === 0 ? no(a === 0 ? "0 divided by 0 has no value" : "Division by zero has no result", a / b) : a / b);
  const power = (a: number, b: number) => no(a < 0 && !Number.isInteger(b) ? "A negative number to a fractional power is not a real number" : a === 0 && b < 0 ? "Division by zero has no result" : "The result is too large to be a number here", Math.pow(a, b));

  function expr(): number {
    let x = term();
    for (;;) {
      if (take("+")) x += term();
      else if (take("-")) x -= term();
      else return x;
    }
  }
  function term(): number {
    let x = unary();
    for (;;) {
      if (take("*")) x *= unary();
      else if (take("/")) x = over(x, unary());
      else if (tokens[i]?.v === "mod") { // "a mod b", as models write it (E-1736)
        i++;
        const by = unary();
        x = by === 0 ? no("Division by zero has no result", NaN) : mod(x, by);
      }
      else return x;
    }
  }
  function unary(): number {
    if (take("-")) return -unary();
    if (take("+")) return unary();
    const base = postfix();
    return take("^") ? power(base, unary()) : base; // right-associative; -2^2 = -4
  }
  function postfix(): number {
    let x = primary();
    while (take("%")) x /= 100;
    return x;
  }
  function primary(): number {
    const tok = tokens[i++];
    if (!tok) throw new Error("Expression ended early");
    if (tok.t === "num") return tok.v;
    if (tok.t === "op" && tok.v === "(") {
      const x = expr();
      expect(")");
      return x;
    }
    if (tok.t === "id") {
      const fn = Object.hasOwn(FUNCTIONS, tok.v) ? FUNCTIONS[tok.v] : undefined;
      if (fn && take("(")) {
        const args = [expr()];
        while (take(",")) args.push(expr());
        expect(")");
        const want = ARITY[tok.v] ?? (tok.v === "min" || tok.v === "max" || (tok.v === "round" && args.length === 2) ? args.length : 1);
        if (args.length !== want) throw new Error(`${tok.v}() takes ${want} value${want === 1 ? "" : "s"}`);
        const [a = 0, b = 0] = args;
        if (tok.v === "pow") return power(a, b);
        return no(tok.v === "sqrt" ? "The square root of a negative number is not a real number" : tok.v === "ln" || tok.v === "log" ? "A logarithm exists only of numbers above 0"
          : tok.v === "mod" ? "Division by zero has no result" : "The result is too large to be a number here", fn(...args));
      }
      const named = names.get(tok.v);
      if (named !== undefined) return named;
      if (Object.hasOwn(CONSTANTS, tok.v)) return CONSTANTS[tok.v]!;
      throw new Error(`Unknown name "${tok.v}"`);
    }
    throw new Error(`Unexpected "${tok.v}"`);
  }

  const result = expr();
  if (i < tokens.length) throw new Error(`Unexpected "${tokens[i]!.v}"`);
  if (Number.isFinite(result)) return result;
  // What it is not, so that no model looks for a division that is not there (GitHub 265).
  throw new Error(why ?? (Number.isNaN(result) ? "The result is not a real number" : "The result is too large to be a number here"));
  return result;
}

/** Up to 12 significant digits, without floating-point noise (0.1 + 0.2 -> 0.3). */
export function formatNumber(n: number): string {
  return String(Number(n.toPrecision(12)));
}

const LABEL = /^\p{L}[\p{L}\p{N}_ ]*$/u;

/** Whether a result the model wrote behind the sum is that sum's result, rounded to as many places as it has. One that cannot be read is left to the exact value beside it. */
function agrees(claim: string, value: number, names: ReadonlyMap<string, number>): boolean {
  const text = claim.replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
  let claimed: number;
  try { claimed = evaluate(text, names); } catch { return true; }
  const plain = /^-?\s*\$?\s*-?\d*(?:\.(\d+))?\s*(%?)$/.exec(text);
  const rounding = plain ? 0.5 * 10 ** -((plain[1]?.length ?? 0) + (plain[2] ? 2 : 0)) : 0;
  return Math.abs(claimed - value) <= rounding + 1e-9 * Math.max(1, Math.abs(value));
}

/** The sums of one call: apart at ";", at a new line, and at a comma outside brackets when the part behind it has an "=". */
function sumsIn(text: string): string[] {
  return text.split(/[;\n]/).flatMap((line) => {
    const out: string[] = [];
    let depth = 0, from = 0;
    const take = (to: number) => {
      const part = line.slice(from, to);
      if (out.length && !/[^=\s].*=/.test(part)) out.push(`${out.pop()},${part}`); else out.push(part);
      from = to + 1;
    };
    for (let k = 0; k < line.length; k++) {
      if (line[k] === "(") depth++;
      else if (line[k] === ")") depth--;
      else if (line[k] === "," && depth === 0 && /\s/.test(line[k + 1] ?? "")) take(k);
    }
    take(line.length);
    return out;
  }).map((l) => l.trim()).filter(Boolean);
}

/**
 * Sums as models write them (E-1582): with their result ("250 + 60 = 310"), with a name ("tax = 310 * 8%") that later
 * lines may use, and several in one call, separated by ";", a new line or a comma before the next "=". A result that is
 * wrong is said.
 */
export function workOut(text: string): string {
  const lines = sumsIn(text);
  if (!lines.length) throw new Error("Expression ended early");
  const names = new Map<string, number>();
  return lines.map((line) => {
    const parts = line.split(/(?<!\([^()]*)(?::=|==?|≈)/).map((p) => p.trim()); // not at the "=" inside "timedelta(days=45)"
    const label = parts.length > 1 && LABEL.test(parts[0]!) ? parts.shift()! : undefined;
    const sum = parts.shift()!;
    let value: number;
    const dated = dateSum(sum, evaluate, formatNumber); // "2027-01-12 - 2026-12-24" is about days, not numbers
    if (dated !== undefined) {
      // A number of days may be used by the sums behind it; a day, or hours and minutes, is no such number.
      const n = /\b(?:hour|minute)/.test(dated) ? undefined : /^-?\d+(?:\.\d+)?(?= days?\b|$)/.exec(dated)?.[0], as = label?.toLowerCase().replace(/ +/g, "_");
      if (as) { if (n === undefined) names.delete(as); else names.set(as, Number(n)); }
      return `${label ? `${label} = ` : ""}${sum} = ${dated}`;
    }
    try { value = evaluate(sum, names); } catch (e) { throw lines.length > 1 && e instanceof Error ? new Error(`In "${line}": ${e.message}`) : e; }
    if (label) names.set(label.toLowerCase().replace(/ +/g, "_"), value);
    const wrong = parts.find((p) => p && !/^\?+$/.test(p) && !agrees(p, value, names));
    const left = label ? (/^[\d.\s$]+$/.test(sum) ? label : `${label} = ${sum}`) : sum;
    return `${wrong ? `${wrong} is wrong: ` : ""}${left} = ${formatNumber(value)}`;
  }).join("\n");
}

/** Words that only ask for a result. Any other word beside the sum ("then note it", "in euros") asks for more, or for something else. */
const ASKING = new Set("what whats what's is are does do the answer result sum of to how much many equal equals make makes calculate compute work out solve please pls thanks can could you me for tell give hey hi ok just only a number reply respond with".split(" "));
/** What may be a date, a saying or a phone number: "9/11", "24/7", "555-1234", "2026-12-24". */
const MAYBE_NO_SUM = /^\d{1,2}[-/]\d{1,2}$|^\d{3}-\d{4}$|\d[-/]\d+[-/]\d/;
const everyday = (text: string) => text.toLowerCase().replace(/’/g, "'").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");

/**
 * The result, as the calculator writes it, of the one sum that is all a message asks for ("What's 1,700 x 23? Just the number."). Undefined with
 * anything beside it, and where people may mean something else ("9/11", "100 - 15%").
 */
export function sumAsked(said: string): string | undefined {
  if (said.length > 200) return undefined;
  const text = everyday(said).replace(/\b(?:multiplied by|times)\b/g, "*").replace(/\bdivided by\b/g, "/").replace(/\bplus\b/g, "+").replace(/\bminus\b/g, "-").replace(/\bpercent\b/g, "%");
  const [, before = "", sum = "", after = ""] = /^([^\d(]*?)([-(.]*\d.*[\d)])([^\d)]*)$/s.exec(text) ?? [], words = `${before} ${after}`;
  if (!/[?=]|\b(?:what|how|calculate|compute|work out|solve)/.test(words) || /[^a-z'\s,.:;!?=]/.test(words) || words.match(/[a-z']+/g)?.some((w) => !ASKING.has(w))) return undefined;
  if (!/^(?:[\d\s.()+*/^×÷−–x-]|%\s*of\b)+$/.test(sum) || !/[\d)]\s*[-+*/^×÷−–x%]/.test(sum) || MAYBE_NO_SUM.test(sum)) return undefined;
  try { return formatNumber(evaluate(sum)); } catch { return undefined; }
}

/** Whether an answer is the result of that one sum and says nothing else: "391", "**39,100**.", "17 x 23 = 391", "The answer is 391." Also of a sum
 *  that stands alone in the message ("17*23"): it may be meant for something, but its result is right. */
export function answersSum(said: string, answer: string): boolean {
  const due = sumAsked(`${said}?`);
  const m = /^(?:(?:(?:the (?:answer|result)|it|that)(?: is|'s)|(.+?)\s*(?:=|\bis\b|\bequals\b))\s*)?(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)[.!]?$/.exec(everyday(answer.trim()).replace(/\*\*(.+?)\*\*/g, "$1"));
  return due !== undefined && m !== null && Number(m[2]) === Number(due) && (m[1] === undefined || sumAsked(`${m[1]}?`) === due);
}

const input = z
  .object({ expression: z.string().min(1).max(500).describe('E.g. (1200 * 1.17) / 12, 2027-01-12 - 2026-12-24. Several: net = 250 + 60; tax = net * 8%') })
  .strict();

export const calculate: Tool<z.infer<typeof input>> = {
  name: "calculate",
  description:
    "Exact arithmetic: use it for any calculation, never do the math yourself. " +
    "+ - * / ^, parentheses, percentages (15%), pi, e, sqrt, abs, round, floor, ceil, ln, log, exp, sin, cos, tan, min, max, mod, pow. " +
    "Dates as YYYY-MM-DD: date - date is the days between, date + days the day with its weekday.",
  risk: "read_only",
  input,
  async run({ expression }) {
    return workOut(expression);
  },
};
