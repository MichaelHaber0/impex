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
  const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)|([a-z_]+)|(\*\*|[-+*/^%(),]))/gy;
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

/** Evaluate an arithmetic expression. `%` after a number is a percentage (50% = 0.5); use mod(a, b) for remainders. */
export function evaluate(src: string): number {
  const tokens = tokenize(src);
  let i = 0;
  const peek = (v: string) => tokens[i]?.t === "op" && tokens[i]?.v === v;
  const take = (v: string) => (peek(v) ? (i++, true) : false);
  const expect = (v: string) => {
    if (!take(v)) throw new Error(`Expected "${v}"`);
  };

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
      else if (take("/")) x /= unary();
      else if (tokens[i]?.v === "mod") { // "a mod b", as models write it (E-1736)
        i++;
        x = mod(x, unary());
      }
      else return x;
    }
  }
  function unary(): number {
    if (take("-")) return -unary();
    if (take("+")) return unary();
    const base = postfix();
    return take("^") ? Math.pow(base, unary()) : base; // right-associative; -2^2 = -4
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
        return fn(...args);
      }
      if (Object.hasOwn(CONSTANTS, tok.v)) return CONSTANTS[tok.v]!;
      throw new Error(`Unknown name "${tok.v}"`);
    }
    throw new Error(`Unexpected "${tok.v}"`);
  }

  const result = expr();
  if (i < tokens.length) throw new Error(`Unexpected "${tokens[i]!.v}"`);
  if (!Number.isFinite(result)) throw new Error("Result is not a finite number (division by zero?)");
  return result;
}

/** Up to 12 significant digits, without floating-point noise (0.1 + 0.2 -> 0.3). */
export function formatNumber(n: number): string {
  return String(Number(n.toPrecision(12)));
}

const input = z
  .object({ expression: z.string().min(1).max(500).describe('Arithmetic, e.g. "(1200 * 1.17) / 12", "15% * 80", "sqrt(2) ^ 3", "round(7 / 3)", or with dates "2027-01-12 - 2026-12-24", "2026-12-24 + 45".') })
  .strict();

export const calculate: Tool<z.infer<typeof input>> = {
  name: "calculate",
  description:
    "Evaluate an arithmetic expression exactly. Use it for any calculation instead of doing the math yourself. " +
    "Supports + - * / ^, parentheses, percentages (15%), pi, e, and sqrt, abs, round, floor, ceil, ln, log, exp, sin, cos, tan, min, max, mod, pow. " +
    "Dates as YYYY-MM-DD: one minus another is the days between them, a date plus days is a date with its weekday.",
  risk: "read_only",
  input,
  async run({ expression }) {
    return `${expression.trim()} = ${dateSum(expression, evaluate, formatNumber) ?? formatNumber(evaluate(expression))}`;
  },
};
