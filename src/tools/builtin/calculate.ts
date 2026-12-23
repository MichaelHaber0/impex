// calculate: exact arithmetic for the model, which is unreliable at it. A small recursive-descent
// parser; nothing is ever passed to eval.
import { z } from "zod";
import type { Tool } from "../registry.ts";

const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  ln: Math.log, log: Math.log10, exp: Math.exp, sin: Math.sin, cos: Math.cos, tan: Math.tan,
  min: Math.min, max: Math.max, mod: (a, b) => a % b, pow: Math.pow,
};
const ARITY: Record<string, number> = { mod: 2, pow: 2 }; // min/max take any number; the rest take one
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

type Token = { t: "num"; v: number } | { t: "id"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+)|([a-z_][a-z0-9_]*)|(\*\*|[-+*/^%(),]))/gy;
  // Everyday forms models send: "15% of 240", "$120", "×", "÷". (Commas stay: they separate min/max arguments.)
  const text = src.toLowerCase().replace(/×|(?<=[\d)]\s*)x(?=\s*[\d(.])/g, "*").replace(/÷/g, "/")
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
        const want = ARITY[tok.v] ?? (tok.v === "min" || tok.v === "max" ? args.length : 1);
        if (args.length !== want) throw new Error(`${tok.v}() takes ${want} value${want === 1 ? "" : "s"}`);
        return fn(...args);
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
  if (!Number.isFinite(result)) throw new Error("Result is not a finite number (division by zero?)");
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
    const parts = line.split(/:=|==?|≈/).map((p) => p.trim());
    const label = parts.length > 1 && LABEL.test(parts[0]!) ? parts.shift()! : undefined;
    const sum = parts.shift()!;
    let value: number;
    try { value = evaluate(sum, names); } catch (e) { throw lines.length > 1 && e instanceof Error ? new Error(`In "${line}": ${e.message}`) : e; }
    if (label) names.set(label.toLowerCase().replace(/ +/g, "_"), value);
    const wrong = parts.find((p) => p && !/^\?+$/.test(p) && !agrees(p, value, names));
    const left = label ? (/^[\d.\s$]+$/.test(sum) ? label : `${label} = ${sum}`) : sum;
    return `${wrong ? `${wrong} is wrong: ` : ""}${left} = ${formatNumber(value)}`;
  }).join("\n");
}

const input = z
  .object({ expression: z.string().min(1).max(500).describe('Arithmetic, e.g. "(1200 * 1.17) / 12". Several at once: "net = 250 + 60; tax = net * 8%".') })
  .strict();

export const calculate: Tool<z.infer<typeof input>> = {
  name: "calculate",
  description:
    "Evaluate an arithmetic expression exactly. Use it for any calculation instead of doing the math yourself. " +
    "Supports + - * / ^, parentheses, percentages (15%), pi, e, and sqrt, abs, round, floor, ceil, ln, log, exp, sin, cos, tan, min, max, mod, pow.",
  risk: "read_only",
  input,
  async run({ expression }) {
    return workOut(expression);
  },
};
