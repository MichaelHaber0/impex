// Exact business arithmetic for the playbooks (ADR-0101). Free models get dates and money wrong often enough that
// the parts of a playbook that decide who is owed what, which week is "last week", and which day a post goes out are
// plain code: pure functions over a table (`src/tools/builtin/data.ts`), no clock, no I/O. Days are whole calendar
// days counted from 1970-01-01 (`Day`), so time zones and daylight saving never move a due date.
import type { Cell, Table } from "../tools/builtin/data.ts";

/** A calendar day: days since 1970-01-01. */
export type Day = number;

const MS_DAY = 86_400_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export const dayFromYmd = (y: number, m: number, d: number): Day => Date.UTC(y, m - 1, d) / MS_DAY;
export const isoDay = (d: Day): string => new Date(d * MS_DAY).toISOString().slice(0, 10);
export const weekday = (d: Day): number => new Date(d * MS_DAY).getUTCDay();
const ymd = (d: Day) => { const x = new Date(d * MS_DAY); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }; };
const valid = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && ymd(dayFromYmd(y, m, d)).d === d;

/** Today in a time zone (the system's when none is given). */
export function today(nowMs: number, timeZone?: string): Day {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(nowMs));
  const [y, m, d] = parts.split("-").map(Number) as [number, number, number];
  return dayFromYmd(y, m, d);
}

/** "2026-11-03" (or a day count) as a Day; throws on anything else, for tool inputs. */
export function dayInput(s: string): Day {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m || !valid(+m[1]!, +m[2]!, +m[3]!)) throw new Error(`"${s}" is not a date: write it as YYYY-MM-DD.`);
  return dayFromYmd(+m[1]!, +m[2]!, +m[3]!);
}

/**
 * A cell as a calendar day: ISO dates (with or without a time), Excel day numbers, 3/4/2026 (month first unless
 * `dayFirst`), 3.4.2026, "Nov 3, 2026", "3 November 2026". Undefined when it is not a date.
 */
export function parseDay(v: Cell, dayFirst = false): Day | undefined {
  if (v === null) return undefined;
  if (typeof v === "number") return v >= 20_000 && v <= 80_000 ? Math.floor(v) - 25_569 : undefined; // Excel's day 25569 is 1970-01-01
  const s = v.trim().toLowerCase();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[t\s])/.exec(s);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!) ? dayFromYmd(+m[1]!, +m[2]!, +m[3]!) : undefined;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:$|\s)/.exec(s);
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    const [a, b] = [+m[1]!, +m[2]!];
    const [mo, d] = dayFirst || a > 12 ? [b, a] : [a, b];
    return valid(y, mo, d) ? dayFromYmd(y, mo, d) : undefined;
  }
  m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(s) ?? null;
  if (m) { const mo = MONTHS.indexOf(m[1]!) + 1; return mo && valid(+m[3]!, mo, +m[2]!) ? dayFromYmd(+m[3]!, mo, +m[2]!) : undefined; }
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/.exec(s);
  if (m) { const mo = MONTHS.indexOf(m[2]!) + 1; return mo && valid(+m[3]!, mo, +m[1]!) ? dayFromYmd(+m[3]!, mo, +m[1]!) : undefined; }
  return undefined;
}

/** Whether a column's slash dates are day first: true when some first part is over 12, false when some second part is. */
export function dayFirstIn(cells: Cell[]): boolean | undefined {
  for (const c of cells) {
    if (typeof c !== "string") continue;
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(c.trim());
    if (!m) continue;
    if (+m[1]! > 12) return true;
    if (+m[2]! > 12) return false;
  }
  return undefined;
}

/** A cell as an amount of money: 1200.5, "$1,200.50", "1.200,50 €", "(300)" (negative), "-12". */
export function parseMoney(v: Cell): number | undefined {
  if (v === null) return undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  let s = v.trim();
  const negative = /^\(.*\)$/.test(s) || /^-|-$/.test(s.replace(/[^\d.,()-]/g, ""));
  s = s.replace(/[^\d.,]/g, "");
  if (!/\d/.test(s)) return undefined;
  const comma = s.lastIndexOf(","), dot = s.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (comma >= 0) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : /^\d+,\d{1,2}$/.test(s) ? s.replace(",", ".") : s.replace(/,/g, "");
  else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? (negative ? -n : n) : undefined;
}

const cents = (n: number) => Math.round(n * 100) / 100;
export const money = (n: number, currency = ""): string => `${currency && /^[A-Z]{3}$/.test(currency) ? `${currency} ` : currency}${cents(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;

/**
 * The column a role is in: the one named (exactly, or ignoring case), else the first whose header matches one of the
 * patterns in order. -1 when there is none; a named column that does not exist is an error that lists the columns.
 */
export function findColumn(t: Table, named: string | undefined, patterns: RegExp[], not: number[] = []): number {
  if (named !== undefined) {
    let i = t.columns.indexOf(named);
    if (i < 0) i = t.columns.findIndex((c) => c.toLowerCase() === named.toLowerCase());
    if (i < 0) throw new Error(`No column "${named}". The columns are: ${t.columns.join(", ")}.`);
    return i;
  }
  for (const p of patterns) {
    const i = t.columns.findIndex((c, k) => !not.includes(k) && p.test(c.trim()));
    if (i >= 0) return i;
  }
  return -1;
}

// ---------------------------------------------------------------- receivables: who owes what, and what to do next

export interface Stage { after: number; step: string }
/** Days overdue at which each reminder is due; the last one is Michael's call. */
export const DEFAULT_STAGES: Stage[] = [
  { after: 1, step: "friendly reminder" },
  { after: 15, step: "firm reminder" },
  { after: 30, step: "final notice" },
  { after: 60, step: "Michael decides (a call, a payment plan or collections)" },
];

export interface ReceivableColumns { invoice?: string; customer?: string; email?: string; amount?: string; balance?: string; paid_amount?: string; due?: string; issued?: string; status?: string; paid_on?: string; last_reminder?: string; reminders_sent?: string; currency?: string }
export interface ReceivableOptions { asOf: Day; termsDays?: number; minDaysBetween?: number; stages?: Stage[]; columns?: ReceivableColumns; dayFirst?: boolean }

export interface OpenInvoice { invoice: string; customer: string; email: string; currency: string; balance: number; due: Day; daysOverdue: number; bucket: string; remindersSent?: number; lastReminder?: Day }
export interface Chase {
  customer: string;
  email: string;
  currency: string;
  invoices: OpenInvoice[];
  owed: number;
  /** The worst invoice's days overdue. */
  daysOverdue: number;
  /** What to do now: a stage's step, "wait", or "nothing yet". */
  action: string;
  /** The first day the next reminder may go out when it has to wait. */
  waitUntil?: Day;
}
export interface Receivables {
  asOf: Day;
  open: OpenInvoice[];
  chases: Chase[];
  /** Open invoices due in the next 7 days. */
  dueSoon: OpenInvoice[];
  /** Totals per currency and aging bucket. */
  buckets: Record<string, Record<string, number>>;
  skipped: { paid: number; noDate: number; noAmount: number };
  notes: string[];
}

const BUCKETS = ["not yet due", "1-30 days", "31-60 days", "61-90 days", "over 90 days"] as const;
const bucketOf = (overdue: number) => (overdue <= 0 ? BUCKETS[0] : overdue <= 30 ? BUCKETS[1] : overdue <= 60 ? BUCKETS[2] : overdue <= 90 ? BUCKETS[3] : BUCKETS[4]);
const PAID = /\b(paid|settled|closed|void(ed)?|cancell?ed|written off|refunded|credited)\b/i;
const OPEN = /\b(unpaid|not paid|partial(ly)?|overdue|open|due|outstanding|sent|draft|pending)\b/i;

/** Open invoices from a table, aged on `asOf`, grouped into one chase per customer (one message covers all their invoices). */
export function receivables(t: Table, o: ReceivableOptions): Receivables {
  const c = o.columns ?? {};
  const terms = o.termsDays ?? 30;
  const gap = o.minDaysBetween ?? 7;
  const stages = [...(o.stages ?? DEFAULT_STAGES)].sort((a, b) => a.after - b.after);
  const balance = findColumn(t, c.balance, [/^(balance|open balance)( due)?$/i, /amount (due|outstanding|owed|open)|outstanding|balance/i]);
  const amount = findColumn(t, c.amount, [/^(amount|total|invoice (amount|total)|value|sum)$/i, /amount|total/i], [balance]);
  const paidAmount = findColumn(t, c.paid_amount, [/(amount )?paid( amount)?$|payments? (received|made)/i], [balance, amount]);
  const due = findColumn(t, c.due, [/^due( date)?$/i, /due/i]);
  const issued = findColumn(t, c.issued, [/^(invoice )?date$|issued|invoice date|date (issued|sent)|created/i], [due]);
  const paidOn = findColumn(t, c.paid_on, [/paid (on|date)|date paid|payment date/i], [due, issued]);
  const status = findColumn(t, c.status, [/^status$|state|paid\?/i]);
  const invoice = findColumn(t, c.invoice, [/^(invoice|inv)\.?\s*(no|number|#|id)?\.?$/i, /invoice|^no\.?$|^number$|^#$|^id$/i]);
  const customer = findColumn(t, c.customer, [/^(customer|client|company|account|bill(ed)? to|debtor)( name)?$/i, /customer|client|company|name/i], [invoice]);
  const email = findColumn(t, c.email, [/e-?mail/i]);
  const lastRem = findColumn(t, c.last_reminder, [/last (reminder|chased|chase|contact)|reminded( on)?$/i]);
  const sentRem = findColumn(t, c.reminders_sent, [/reminders?( sent)?$|times chased|chase count/i], [lastRem]);
  const currency = findColumn(t, c.currency, [/^(currency|ccy|cur)$/i]);
  if (balance < 0 && amount < 0) throw new Error(`No amount column found. The columns are: ${t.columns.join(", ")}. Name it with columns.amount or columns.balance.`);
  if (due < 0 && issued < 0) throw new Error(`No due date or invoice date column found. The columns are: ${t.columns.join(", ")}. Name it with columns.due or columns.issued.`);
  const dateCols = [due, issued, paidOn, lastRem].filter((i) => i >= 0);
  const dayFirst = o.dayFirst ?? dateCols.map((i) => dayFirstIn(t.rows.map((r) => r[i] ?? null))).find((x) => x !== undefined) ?? false;
  const notes: string[] = [];
  if (t.rows.some((r) => dateCols.some((i) => typeof r[i] === "string" && /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(String(r[i]).trim())))) notes.push(`Dates like 03/04/2026 were read ${dayFirst ? "day first (3 April)" : "month first (March 4)"}.`);
  if (due < 0) notes.push(`No due date column: due dates are the invoice date plus ${terms} days.`);
  const used = (i: number, role: string) => (i >= 0 ? `${role} "${t.columns[i]}"` : "");
  notes.push(`Columns used: ${[used(invoice, "invoice"), used(customer, "customer"), used(email, "email"), used(balance, "balance"), used(amount, "amount"), used(paidAmount, "paid"), used(due, "due"), used(issued, "issued"), used(status, "status"), used(paidOn, "paid on"), used(lastRem, "last reminder"), used(sentRem, "reminders sent")].filter(Boolean).join(", ")}.`);

  const skipped = { paid: 0, noDate: 0, noAmount: 0 };
  const open: OpenInvoice[] = [];
  const cell = (r: Cell[], i: number): Cell => (i >= 0 ? r[i] ?? null : null);
  const text = (r: Cell[], i: number) => { const v = cell(r, i); return v === null ? "" : String(v).trim(); };
  t.rows.forEach((r, n) => {
    const st = text(r, status);
    let left: number | undefined;
    if (balance >= 0) left = parseMoney(cell(r, balance));
    else {
      const a = parseMoney(cell(r, amount));
      left = a === undefined ? undefined : a - (parseMoney(cell(r, paidAmount)) ?? 0);
    }
    const paidStatus = st && PAID.test(st) && !OPEN.test(st);
    const paidDate = paidOn >= 0 && parseDay(cell(r, paidOn), dayFirst) !== undefined && balance < 0 && paidAmount < 0;
    if (paidStatus || paidDate || (left !== undefined && left <= 0.004)) { skipped.paid++; return; }
    if (left === undefined) { skipped.noAmount++; return; }
    const dueDay = due >= 0 ? parseDay(cell(r, due), dayFirst) : undefined;
    const issuedDay = issued >= 0 ? parseDay(cell(r, issued), dayFirst) : undefined;
    const d = dueDay ?? (issuedDay !== undefined ? issuedDay + terms : undefined);
    if (d === undefined) { skipped.noDate++; return; }
    const overdue = o.asOf - d;
    const sent = sentRem >= 0 ? parseMoney(cell(r, sentRem)) : undefined;
    const last = lastRem >= 0 ? parseDay(cell(r, lastRem), dayFirst) : undefined;
    open.push({
      invoice: text(r, invoice) || `row ${n + 2}`,
      customer: text(r, customer) || "(no customer name)",
      email: text(r, email),
      currency: text(r, currency),
      balance: cents(left),
      due: d,
      daysOverdue: overdue,
      bucket: bucketOf(overdue),
      ...(sent !== undefined ? { remindersSent: Math.max(0, Math.floor(sent)) } : {}),
      ...(last !== undefined ? { lastReminder: last } : {}),
    });
  });

  const buckets: Record<string, Record<string, number>> = {};
  for (const i of open) {
    const b = (buckets[i.currency] ??= Object.fromEntries(BUCKETS.map((k) => [k, 0])));
    b[i.bucket] = cents(b[i.bucket]! + i.balance);
  }

  // One chase per customer and currency: the worst invoice sets the stage; reminders already sent hold it back so the
  // first message is never a final notice, and one sent recently makes the next one wait.
  const groups = new Map<string, OpenInvoice[]>();
  for (const i of open.filter((x) => x.daysOverdue > 0)) {
    const k = `${(i.email || i.customer).toLowerCase()}\u0000${i.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const chases: Chase[] = [...groups.values()].map((list) => {
    list.sort((a, b) => b.daysOverdue - a.daysOverdue);
    const worst = list[0]!;
    const byDays = stages.filter((s) => worst.daysOverdue >= s.after).length - 1;
    const sentCounts = list.map((i) => i.remindersSent).filter((x): x is number => x !== undefined);
    const sent = sentCounts.length ? Math.max(...sentCounts) : undefined;
    const stage = Math.max(0, sent === undefined ? byDays : Math.min(byDays, sent));
    const lasts = list.map((i) => i.lastReminder).filter((x): x is Day => x !== undefined);
    const last = lasts.length ? Math.max(...lasts) : undefined;
    const owed = cents(list.reduce((s, i) => s + i.balance, 0));
    const base = { customer: worst.customer, email: worst.email, currency: worst.currency, invoices: list, owed, daysOverdue: worst.daysOverdue };
    if (byDays < 0) return { ...base, action: "nothing yet" };
    if (last !== undefined && o.asOf - last < gap) return { ...base, action: "wait", waitUntil: last + gap };
    return { ...base, action: stages[stage]!.step };
  }).sort((a, b) => b.daysOverdue - a.daysOverdue || b.owed - a.owed);

  const dueSoon = open.filter((i) => i.daysOverdue <= 0 && i.daysOverdue > -7).sort((a, b) => a.due - b.due);
  return { asOf: o.asOf, open, chases, dueSoon, buckets, skipped, notes };
}

export function receivablesText(r: Receivables): string {
  const lines = [`Receivables on ${isoDay(r.asOf)}: ${r.open.length} open invoices.`];
  for (const [cur, b] of Object.entries(r.buckets)) {
    const total = Object.values(b).reduce((s, x) => s + x, 0);
    lines.push(`Owed${cur ? ` in ${cur}` : ""}: ${money(total, cur)} (${Object.entries(b).filter(([, v]) => v).map(([k, v]) => `${k} ${money(v, cur)}`).join("; ") || "nothing"}).`);
  }
  const act = r.chases.filter((c) => c.action !== "wait" && c.action !== "nothing yet");
  lines.push("", act.length ? `To chase now (${act.length}, one message per customer covering all their overdue invoices):` : "Nobody needs chasing today.");
  for (const c of act) lines.push(`- ${c.customer}${c.email ? ` <${c.email}>` : " (no email in the file)"}: ${c.action}; owes ${money(c.owed, c.currency)}; ${c.invoices.map((i) => `${i.invoice} ${money(i.balance, i.currency)} due ${isoDay(i.due)} (${i.daysOverdue} days late${i.remindersSent !== undefined ? `, ${i.remindersSent} reminders sent` : ""})`).join("; ")}`);
  const waiting = r.chases.filter((c) => c.action === "wait");
  if (waiting.length) lines.push("", "Reminded recently, next reminder not before:", ...waiting.map((c) => `- ${c.customer}: ${isoDay(c.waitUntil!)} (owes ${money(c.owed, c.currency)})`));
  if (r.dueSoon.length) lines.push("", "Due in the next 7 days (no reminder needed yet):", ...r.dueSoon.map((i) => `- ${i.customer}: ${i.invoice} ${money(i.balance, i.currency)} due ${isoDay(i.due)}`));
  const s = r.skipped;
  if (s.paid || s.noDate || s.noAmount) lines.push("", `Left out: ${s.paid} paid${s.noDate ? `, ${s.noDate} without a usable date` : ""}${s.noAmount ? `, ${s.noAmount} without a readable amount` : ""}.`);
  lines.push(...r.notes.map((n) => `Note: ${n}`));
  return lines.join("\n");
}

export function receivablesTable(r: Receivables): Table {
  const action = new Map<OpenInvoice, Chase>();
  for (const c of r.chases) for (const i of c.invoices) action.set(i, c);
  return {
    columns: ["customer", "email", "invoice", "currency", "balance", "due", "days overdue", "aging", "next step", "not before"],
    rows: [...r.open].sort((a, b) => b.daysOverdue - a.daysOverdue).map((i) => {
      const c = action.get(i);
      return [i.customer, i.email || null, i.invoice, i.currency || null, i.balance, isoDay(i.due), i.daysOverdue, i.bucket, c ? c.action : "not due", c?.waitUntil !== undefined ? isoDay(c.waitUntil) : null];
    }),
  };
}

// ---------------------------------------------------------------- period over period: last week against the week before

export type Period = "day" | "week" | "month" | "quarter" | "year" | number;
export interface PeriodOptions {
  asOf: Day;
  period: Period;
  /** last_complete: the last whole period against the one before; to_date: this period so far against the same days of the last. */
  which?: "last_complete" | "to_date";
  /** 0 Sunday .. 6 Saturday; default Monday. */
  weekStart?: number;
  date?: string;
  values?: string[];
  by?: string;
  dayFirst?: boolean;
  top?: number;
}
export interface Range { from: Day; to: Day } // [from, to)
export interface Figures { rows: number; sums: number[] }
export interface Comparison {
  current: Range;
  previous: Range;
  dateColumn: string;
  valueColumns: string[];
  now: Figures;
  before: Figures;
  byColumn?: string;
  /** Per category: rows and the first value column's sum, now and before. */
  breakdown: Array<{ key: string; now: Figures; before: Figures }>;
  skipped: { noDate: number; badValue: number };
  notes: string[];
}

const startOfMonth = (d: Day, back = 0) => { const x = ymd(d); const m = x.m - 1 - back; return dayFromYmd(x.y + Math.floor(m / 12), (((m % 12) + 12) % 12) + 1, 1); };

/** The current and previous ranges for a period ending on (and including) `asOf`. */
export function periodRanges(asOf: Day, period: Period, which: "last_complete" | "to_date" = "last_complete", weekStart = 1): { current: Range; previous: Range } {
  if (typeof period === "number") {
    if (!Number.isInteger(period) || period < 1) throw new Error("A period in days must be a whole number of days, 1 or more.");
    const end = asOf + 1; // the last N days, today included, against the N days before
    return { current: { from: end - period, to: end }, previous: { from: end - 2 * period, to: end - period } };
  }
  const unit = (d: Day, back: number): Range => {
    switch (period) {
      case "day": return { from: d - back, to: d - back + 1 };
      case "week": { const s = d - ((weekday(d) - weekStart + 7) % 7) - 7 * back; return { from: s, to: s + 7 }; }
      case "month": return { from: startOfMonth(d, back), to: startOfMonth(d, back - 1) };
      case "quarter": { const q = (ymd(d).m - 1) % 3; return { from: startOfMonth(d, q + 3 * back), to: startOfMonth(d, q + 3 * back - 3) }; }
      case "year": { const y = ymd(d).y - back; return { from: dayFromYmd(y, 1, 1), to: dayFromYmd(y + 1, 1, 1) }; }
    }
  };
  if (which === "last_complete") return { current: unit(asOf, 1), previous: unit(asOf, 2) };
  const cur = unit(asOf, 0);
  const prev = unit(asOf, 1);
  const span = asOf + 1 - cur.from; // the same number of days into the previous period, never past its end
  return { current: { from: cur.from, to: asOf + 1 }, previous: { from: prev.from, to: Math.min(prev.to, prev.from + span) } };
}

/** Counts and sums of a table for two periods, overall and per category. Rows outside both periods are ignored. */
export function comparePeriods(t: Table, o: PeriodOptions): Comparison {
  const date = findColumn(t, o.date, [/^(date|day|order date|invoice date|transaction date|created( at)?|posted( date)?|timestamp)$/i, /date|day|time|created|posted/i]);
  if (date < 0) throw new Error(`No date column found. The columns are: ${t.columns.join(", ")}. Name it with date.`);
  const values = (o.values ?? []).map((v) => findColumn(t, v, []));
  if (!o.values) {
    const guess = findColumn(t, undefined, [/^(amount|total|revenue|sales|net|value|price|sum)$/i, /amount|total|revenue|sales|net|value|price/i], [date]);
    if (guess >= 0) values.push(guess);
  }
  const by = o.by !== undefined ? findColumn(t, o.by, []) : -1;
  const dayFirst = o.dayFirst ?? dayFirstIn(t.rows.map((r) => r[date] ?? null)) ?? false;
  const { current, previous } = periodRanges(o.asOf, o.period, o.which, o.weekStart ?? 1);
  const empty = (): Figures => ({ rows: 0, sums: values.map(() => 0) });
  const now = empty(), before = empty();
  const cats = new Map<string, { key: string; now: Figures; before: Figures }>();
  const skipped = { noDate: 0, badValue: 0 };
  for (const r of t.rows) {
    const d = parseDay(r[date] ?? null, dayFirst);
    if (d === undefined) { skipped.noDate++; continue; }
    const side = d >= current.from && d < current.to ? "now" : d >= previous.from && d < previous.to ? "before" : undefined;
    if (!side) continue;
    const nums = values.map((i) => parseMoney(r[i] ?? null));
    if (nums.some((n, k) => n === undefined && r[values[k]!] !== null && String(r[values[k]!]).trim() !== "")) skipped.badValue++;
    const add = (f: Figures) => { f.rows++; nums.forEach((n, k) => { f.sums[k] = cents(f.sums[k]! + (n ?? 0)); }); };
    add(side === "now" ? now : before);
    if (by >= 0) {
      const key = r[by] === null || String(r[by]).trim() === "" ? "(blank)" : String(r[by]).trim();
      const c = cats.get(key.toLowerCase()) ?? { key, now: empty(), before: empty() };
      add(side === "now" ? c.now : c.before);
      cats.set(key.toLowerCase(), c);
    }
  }
  const metric = (f: Figures) => (values.length ? f.sums[0]! : f.rows);
  const breakdown = [...cats.values()]
    .sort((a, b) => Math.abs(metric(b.now) - metric(b.before)) - Math.abs(metric(a.now) - metric(a.before)) || metric(b.now) - metric(a.now));
  const notes: string[] = [];
  if (t.rows.some((r) => typeof r[date] === "string" && /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(String(r[date]).trim()))) notes.push(`Dates like 03/04/2026 were read ${dayFirst ? "day first (3 April)" : "month first (March 4)"}.`);
  if (!values.length) notes.push("No amount column: rows are counted only. Name the columns to add up with values.");
  return {
    current, previous, dateColumn: t.columns[date]!, valueColumns: values.map((i) => t.columns[i]!), now, before,
    ...(by >= 0 ? { byColumn: t.columns[by]! } : {}),
    breakdown: breakdown.slice(0, o.top ?? 10), skipped, notes,
  };
}

const change = (a: number, b: number): string => {
  const d = cents(a - b);
  const pct = b === 0 ? (a === 0 ? "no change" : "new") : `${d >= 0 ? "+" : ""}${(Math.round(((a - b) / Math.abs(b)) * 1000) / 10).toFixed(1)}%`;
  return `${d >= 0 ? "+" : ""}${d.toLocaleString("en-US", { maximumFractionDigits: 2 })} (${pct})`;
};
const range = (r: Range) => (r.to - r.from === 1 ? isoDay(r.from) : `${isoDay(r.from)} to ${isoDay(r.to - 1)}`);
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export function comparisonText(c: Comparison): string {
  const lines = [`Now: ${range(c.current)}. Before: ${range(c.previous)}. Dates from "${c.dateColumn}".`, `Rows: ${c.now.rows} now, ${c.before.rows} before, change ${change(c.now.rows, c.before.rows)}.`];
  c.valueColumns.forEach((v, k) => lines.push(`${v}: ${fmt(c.now.sums[k]!)} now, ${fmt(c.before.sums[k]!)} before, change ${change(c.now.sums[k]!, c.before.sums[k]!)}.`));
  if (c.byColumn && c.breakdown.length) {
    const what = c.valueColumns[0] ?? "rows";
    lines.push("", `By ${c.byColumn} (${what}; biggest changes first):`);
    for (const b of c.breakdown) {
      const [n, p] = c.valueColumns.length ? [b.now.sums[0]!, b.before.sums[0]!] : [b.now.rows, b.before.rows];
      lines.push(`- ${b.key}: ${fmt(n)} now, ${fmt(p)} before, ${p === 0 && n > 0 ? "new" : n === 0 && p > 0 ? "gone" : change(n, p)}`);
    }
  }
  if (c.skipped.noDate || c.skipped.badValue) lines.push("", `Left out: ${c.skipped.noDate} rows without a readable date${c.skipped.badValue ? `; ${c.skipped.badValue} rows had an amount that is not a number (counted as 0)` : ""}.`);
  lines.push(...c.notes.map((n) => `Note: ${n}`));
  return lines.join("\n");
}

// ---------------------------------------------------------------- dated slots: a posting plan, a follow-up rota

export interface SlotOptions { start: Day; weekdays: number[]; times?: string[]; channels?: string[]; items?: string[]; count?: number; end?: Day }
export interface Slot { date: Day; time: string; channel: string; item: string }

/** Slots on the chosen weekdays from `start` (inclusive), each time and channel, filled with the items in order. */
export function dateSlots(o: SlotOptions): Slot[] {
  const days = [...new Set(o.weekdays)].filter((d) => d >= 0 && d <= 6);
  if (!days.length) throw new Error("Pick at least one weekday.");
  const times = o.times?.length ? [...o.times].sort() : [""];
  for (const t of times) if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new Error(`"${t}" is not a time: write it as HH:MM (24-hour).`);
  const channels = o.channels?.length ? o.channels : [""];
  const items = o.items ?? [];
  const count = Math.min(500, o.count ?? (items.length || 8));
  const out: Slot[] = [];
  for (let d = o.start; out.length < count && (o.end === undefined || d <= o.end) && d < o.start + 3660; d++) {
    if (!days.includes(weekday(d))) continue;
    for (const time of times) for (const channel of channels) {
      if (out.length >= count) break;
      out.push({ date: d, time, channel, item: items[out.length] ?? "" });
    }
  }
  return out;
}

export const slotsTable = (slots: Slot[]): Table => ({
  columns: ["date", "weekday", "time", "channel", "item", "status"],
  rows: slots.map((s) => [isoDay(s.date), WEEKDAYS[weekday(s.date)]!, s.time || null, s.channel || null, s.item || null, "draft"]),
});
