// Money, quantities and dates for the business-operations analyses (ADR-0270). Money is an integer of minor units
// (cents at scale 2, hundredths of a cent at scale 4) so no total drifts by floating point; a value that cannot be
// read without guessing (`1,200`: twelve hundred or one point two?) is refused with the reason, never guessed.

export type Parsed<T> = { kind: "ok"; value: T } | { kind: "empty" } | { kind: "bad"; reason: string };

const CURRENCY = /^(?:[$€£¥]|US\$|USD|EUR|GBP|CHF|CAD|AUD|NZD|ILS|₪)\s*|\s*(?:[$€£¥]|USD|EUR|GBP|CHF|CAD|AUD|NZD|ILS|₪)$/i;
const MAX_MINOR = 1e15; // far above any real amount, far below Number.MAX_SAFE_INTEGER

/**
 * An amount as integer minor units at `scale` decimals. Accepts `12.50`, `$1,200.00`, `-12.5`, `(12.50)`, `12,50`
 * (comma decimal, unambiguous with one or two decimals) and `1.234,56`. Refuses `1,200` and `1.200` (ambiguous),
 * more decimals than `scale`, two separators of one kind in the decimals, and anything that is not a number.
 */
export function parseMoney(raw: string | undefined, scale: 2 | 4 = 2): Parsed<number> {
  let s = (raw ?? "").replace(/[\u00a0\u202f]/g, " ").trim();
  if (!s) return { kind: "empty" };
  const shown = s.length > 30 ? `${s.slice(0, 30)}...` : s;
  let negative = false;
  let signs = 0; // a sign is written once: "--5" and "(-5)" are not read as 5 or -5
  if (/^\(.*\)$/.test(s)) { negative = true; signs++; s = s.slice(1, -1).trim(); }
  if (s.startsWith("-")) { negative = !negative; signs++; s = s.slice(1).trim(); }
  for (let i = 0; i < 2; i++) s = s.replace(CURRENCY, "").trim();
  if (s.startsWith("-")) { negative = !negative; signs++; s = s.slice(1).trim(); }
  if (signs > 1) return { kind: "bad", reason: `"${shown}" has more than one sign` };
  let whole: string; let frac = "";
  let m: RegExpExecArray | null;
  if ((m = /^(\d+)(?:\.(\d+))?$/.exec(s))) {
    whole = m[1]!; frac = m[2] ?? "";
    if (frac.length === 3 && !/^0\./.test(s)) return { kind: "bad", reason: `"${shown}" is ambiguous (thousands separator or three decimals?)` };
  } else if ((m = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/.exec(s))) {
    if (m[2] === undefined) return { kind: "bad", reason: `"${shown}" is ambiguous (${m[1]!.replace(/,/g, "")} or a decimal comma?); write it without the comma or with a decimal point` };
    whole = m[1]!.replace(/,/g, ""); frac = m[2];
  } else if ((m = /^(\d{1,3}(?:\.\d{3})+),(\d+)$/.exec(s))) {
    whole = m[1]!.replace(/\./g, ""); frac = m[2]!;
  } else if ((m = /^(\d+),(\d{1,2})$/.exec(s))) {
    whole = m[1]!; frac = m[2]!;
  } else if (/^\d+,\d{3,}$/.test(s)) {
    return { kind: "bad", reason: `"${shown}" is ambiguous (thousands separator or decimal comma?)` };
  } else {
    return { kind: "bad", reason: `"${shown}" is not a money amount` };
  }
  if (frac.length > scale) return { kind: "bad", reason: `"${shown}" has more than ${scale} decimals` };
  const value = Number(whole) * 10 ** scale + Number(frac.padEnd(scale, "0") || "0");
  if (!Number.isSafeInteger(value) || value > MAX_MINOR) return { kind: "bad", reason: `"${shown}" is too large to be a real amount` };
  return { kind: "ok", value: negative && value !== 0 ? -value : value };
}

/** Minor units as a plain decimal string without a currency sign: 1250 -> "12.50"; -5 -> "-0.05". */
export function formatMoney(minor: number, scale: 2 | 4 = 2): string {
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const unit = 10 ** scale;
  const whole = Math.floor(abs / unit);
  const frac = String(abs % unit).padStart(scale, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

/** A plain number (quantity, days, percent): digits with an optional decimal point and sign; `%` allowed at the end. */
export function parseNumber(raw: string | undefined, o: { integer?: boolean; percent?: boolean } = {}): Parsed<number> {
  let s = (raw ?? "").trim();
  if (!s) return { kind: "empty" };
  const shown = s.length > 30 ? `${s.slice(0, 30)}...` : s;
  if (o.percent) s = s.replace(/\s*%$/, "");
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return { kind: "bad", reason: `"${shown}" is not a number` };
  const n = Number(s);
  if (!Number.isFinite(n) || Math.abs(n) > 1e12) return { kind: "bad", reason: `"${shown}" is out of range` };
  if (o.integer && !Number.isInteger(n)) return { kind: "bad", reason: `"${shown}" is not a whole number` };
  return { kind: "ok", value: n };
}

const DAY = 86_400_000;

/** An ISO date (YYYY-MM-DD, or a full ISO timestamp whose date part is used) as a day number since 1970-01-01 UTC. */
export function parseDate(raw: string | undefined): Parsed<number> {
  const s = (raw ?? "").trim();
  if (!s) return { kind: "empty" };
  const shown = s.length > 30 ? `${s.slice(0, 30)}...` : s;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(s);
  if (!m) return { kind: "bad", reason: `"${shown}" is not an ISO date (YYYY-MM-DD)` };
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return { kind: "bad", reason: `"${shown}" is not a real calendar date` };
  return { kind: "ok", value: Math.round(t / DAY) };
}

export function dayToIso(day: number): string { return new Date(day * DAY).toISOString().slice(0, 10); }
export function dateToDay(d: Date): number { return Math.floor(d.getTime() / DAY); }

/** Percent with one decimal, rounded half away from zero, from a ratio of two numbers; undefined when it cannot be computed. */
export function pct(numerator: number, denominator: number): number | undefined {
  if (!denominator) return undefined;
  const v = (numerator / denominator) * 100;
  return Math.sign(v) * Math.round(Math.abs(v) * 10 + 1e-9) / 10;
}
