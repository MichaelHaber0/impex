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
 * With `decimal` known (E-850: a page or export that says which mark it uses) the other mark is only a thousands
 * separator, so `1,200` with "." is 1200 and `1.200` with "," is 1200; a value that breaks the stated style is refused.
 */
export function parseMoney(raw: string | undefined, scale: 2 | 4 = 2, o: { decimal?: "." | "," } = {}): Parsed<number> {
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
  if (o.decimal) {
    const [t, d] = o.decimal === "." ? [",", "\\."] : ["\\.", ","];
    m = new RegExp(`^(\\d+|\\d{1,3}(?:${t}\\d{3})+)(?:${d}(\\d+))?$`).exec(s);
    if (!m) return { kind: "bad", reason: `"${shown}" is not a money amount written with "${o.decimal}" as the decimal mark` };
    whole = m[1]!.replace(/[,.]/g, ""); frac = m[2] ?? "";
  } else if ((m = /^(\d+)(?:\.(\d+))?$/.exec(s))) {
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

const CURRENCY_NAMES: Array<[RegExp, string]> = [
  [/^nis$|₪|shekel/i, "ILS"], [/^us\$|\bu\.?s\.? ?dollars?\b|\bamerican dollars?\b/i, "USD"], [/€|\beuros?\b/i, "EUR"], [/£|\b(?:pounds?|sterling)\b/i, "GBP"],
  [/^c(?:a|an|dn)?\$|\bcanadian dollars?\b/i, "CAD"], [/^au?\$|\baustralian dollars?\b/i, "AUD"], [/^nz\$/i, "NZD"], [/^hk\$/i, "HKD"], [/^s\$/i, "SGD"], [/^r\$/i, "BRL"], [/^mx\$/i, "MXN"],
  [/\bswiss francs?\b/i, "CHF"], [/\byen\b/i, "JPY"], [/₹|\bindian rupees?\b/i, "INR"], [/zł|zloty/i, "PLN"], [/^kč$/i, "CZK"], [/₽/, "RUB"], [/₺/, "TRY"], [/₩/, "KRW"], [/₴/, "UAH"],
  [/^\$$|^dollars?$/i, "$"], [/^¥$/, "¥"], [/^kr\.?$/i, "kr"], [/^rs\.?$|^rupees?$/i, "Rs"], [/^fr\.?$|^francs?$/i, "Fr"],
];
/** A cell that names no currency: only marks or numbers, "n/a", or the file's own currency without saying which ("base"). */
const NAMES_NONE = /^(?:[^\p{L}\p{Sc}]*|n\.?\/?a\.?|none|null|nil|nan|unknown|undefined|(?:base|home|local|domestic|default)(?: (?:currency|ccy))?)$/iu;
/**
 * The currency a cell names, as a 3-letter code (E-972): a code (`usd`, `USD - US Dollar`), a sign or a common name. A bare
 * `$`, `¥`, `kr`, `Rs` or `Fr` stays as it is: each is written for several currencies (see `sameCurrency`).
 */
export function currencyOf(raw: string | undefined): Parsed<string> {
  const s = (raw ?? "").trim();
  if (NAMES_NONE.test(s)) return { kind: "empty" };
  const named = CURRENCY_NAMES.find(([re]) => re.test(s))?.[1];
  const code = /^[a-z]{3}$/i.test(s) ? s.toUpperCase() : /\b[A-Z]{3}\b/.exec(s)?.[0];
  if (/^nis$/i.test(s) || !code) return named ? { kind: "ok", value: named } : { kind: "bad", reason: `"${s.length > 30 ? `${s.slice(0, 30)}...` : s}" is not a currency code such as USD` };
  return { kind: "ok", value: code };
}

/** The currency written in an amount itself (`€12.50`, `12.50 EUR`), or undefined for a plain number. */
export function currencyInAmount(raw: string | undefined): string | undefined {
  const m = /US\$|\b(?:USD|EUR|GBP|CHF|CAD|AUD|NZD|ILS)\b|[$€£¥₪]/i.exec(raw ?? "");
  const c = m ? currencyOf(m[0]) : undefined;
  return c?.kind === "ok" ? c.value : undefined;
}

const WRITTEN_FOR: Record<string, RegExp> = { $: /^(?:USD|CAD|AUD|NZD|SGD|HKD|TWD|MXN)$/, "¥": /^(?:JPY|CNY|RMB)$/, kr: /^(?:SEK|NOK|DKK|ISK)$/, Rs: /^(?:INR|PKR|LKR|NPR|MUR)$/, Fr: /^(?:CHF|XAF|XOF|XPF)$/ };
/** Whether two amounts can be in the same currency: equal, or one of them says less (nothing, or only `$`). */
export const sameCurrency = (a: string | undefined, b: string | undefined): boolean =>
  !a || !b || a === b || !!WRITTEN_FOR[a]?.test(b) || !!WRITTEN_FOR[b]?.test(a);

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
  // A time and zone after the date are allowed and ignored: `2026-12-01 10:15:32 -0500` (a shop export) is 2026-12-01.
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+\s?(?:Z|UTC|[+-]\d{2}:?\d{2})?)?$/i.exec(s);
  if (!m) return { kind: "bad", reason: `"${shown}" is not an ISO date (YYYY-MM-DD)` };
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return { kind: "bad", reason: `"${shown}" is not a real calendar date` };
  return { kind: "ok", value: Math.round(t / DAY) };
}

export type DateOrder = "mdy" | "dmy";
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** A month written as a word: its first three letters at least, `Sept` and a trailing dot allowed. */
const month = (w: string): number | undefined => {
  const k = w.toLowerCase().replace(/\.$/, "");
  const i = k.length >= 3 ? MONTHS.findIndex((m) => m.startsWith(k)) : -1;
  return i < 0 ? undefined : i + 1;
};
const year = (y: string): number => (y.length === 2 ? (Number(y) <= 69 ? 2000 : 1900) + Number(y) : Number(y));
const iso = (y: number, m: number, d: number): string => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const TIME = String.raw`(?:[ T,]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[ap]\.?m\.?)?(?:\s*(?:Z|UTC|GMT|[+-]\d{2}:?\d{2}))?)?`;
const NUMERIC = new RegExp(String.raw`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})${TIME}$`, "i");

/**
 * A date as an export writes it (E-851), as YYYY-MM-DD: ISO dates and timestamps, `2026/12/03`, `3 Dec 2026`,
 * `Dec 3, 2026`, and the numeric `12/03/2026` or `03.12.26` forms when `order` says whether the month or the day comes
 * first. A numeric date that only `order` can settle without it is `ambiguous`, never guessed; a two-digit year is
 * 2000-2069 or 1970-1999. A time after the date is ignored.
 */
export function readDate(raw: string | undefined, order?: DateOrder): { kind: "ok"; iso: string } | { kind: "empty" } | { kind: "ambiguous"; a: number; b: number } | { kind: "bad" } {
  const s = (raw ?? "").trim();
  if (!s) return { kind: "empty" };
  if (parseDate(s).kind === "ok") return { kind: "ok", iso: s.slice(0, 10) };
  let m: RegExpExecArray | null;
  const real = (y: number, mo: number, d: number) => {
    const v = parseDate(iso(y, mo, d));
    return v.kind === "ok" ? { kind: "ok" as const, iso: iso(y, mo, d) } : { kind: "bad" as const };
  };
  if ((m = new RegExp(String.raw`^(\d{4})[/.](\d{1,2})[/.](\d{1,2})${TIME}$`, "i").exec(s))) return real(Number(m[1]), Number(m[2]), Number(m[3]));
  if ((m = NUMERIC.exec(s))) {
    const a = Number(m[1]), b = Number(m[2]), y = year(m[3]!);
    if (order === "mdy") return real(y, a, b);
    if (order === "dmy") return real(y, b, a);
    if (a > 12 && b <= 12) return real(y, b, a);
    if (b > 12 && a <= 12) return real(y, a, b);
    if (a === b && a <= 12) return real(y, a, b);
    return a <= 12 && b <= 12 ? { kind: "ambiguous", a, b } : { kind: "bad" };
  }
  if ((m = new RegExp(String.raw`^(\d{1,2})(?:st|nd|rd|th)?[ -]([a-z]{3,9}\.?)[-, ]*(\d{4}|\d{2})${TIME}$`, "i").exec(s))) {
    const mo = month(m[2]!);
    return mo ? real(year(m[3]!), mo, Number(m[1])) : { kind: "bad" };
  }
  if ((m = new RegExp(String.raw`^(?:[a-z]{3,9},? )?([a-z]{3,9}\.?) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})${TIME}$`, "i").exec(s))) {
    const mo = month(m[1]!);
    return mo ? real(Number(m[3]), mo, Number(m[2])) : { kind: "bad" };
  }
  return { kind: "bad" };
}

export function dayToIso(day: number): string { return new Date(day * DAY).toISOString().slice(0, 10); }
export function dateToDay(d: Date): number { return Math.floor(d.getTime() / DAY); }

/** Percent with one decimal, rounded half away from zero, from a ratio of two numbers; undefined when it cannot be computed. */
export function pct(numerator: number, denominator: number): number | undefined {
  if (!denominator) return undefined;
  const v = (numerator / denominator) * 100;
  return Math.sign(v) * Math.round(Math.abs(v) * 10 + 1e-9) / 10;
}
