// Financial reconciliation assistance (ADR-0270): bank lines against ledger lines, one-to-one, in passes of falling
// confidence; no row is matched twice. What stays unmatched gets likely causes: timing, a fee, or a split or combined
// payment (bounded subset search of 2-3 rows). It posts nothing and is assistance, not accounting advice.
import { dayToIso, formatMoney, parseDate, parseMoney } from "./money.ts";
import { md, table, type Report, type Skipped } from "./report.ts";
import type { ColumnSpec, Table } from "./table.ts";

const DATE_ALIASES = ["transaction_date", "trans_date", "txn_date", "posting_date", "posted_date", "post_date", "date_posted", "booking_date", "entry_date", "value_date"];
/** A bank statement export (E-851): one signed Amount, or Debit/Withdrawals (money out) and Credit/Deposits (money in). */
export const BANK_COLUMNS: ColumnSpec = {
  required: ["date", "amount", "description"], optional: ["id"],
  aliases: {
    date: DATE_ALIASES, amount: ["transaction_amount", "amount_usd", "value"],
    description: ["transaction_description", "details", "narrative", "particulars", "memo", "payee", "merchant", "name", "transaction"],
    id: ["transaction_id", "reference", "ref", "reference_number", "check_number", "check_or_slip", "cheque_number", "check_no", "fitid", "num"],
    debit: ["debits", "withdrawal", "withdrawals", "money_out", "paid_out", "debit_amount", "amount_debit"],
    credit: ["credits", "deposit", "deposits", "money_in", "paid_in", "credit_amount", "amount_credit"],
  },
  dates: ["date"],
  split: { into: "amount", plus: "credit", minus: "debit" },
};
/**
 * A ledger export (E-851), such as an accounting program's transaction report for the bank account: one signed Amount,
 * or Debit (money into the account, as books keep an asset) and Credit (money out). Name/payee words help matching.
 */
export const LEDGER_COLUMNS: ColumnSpec = {
  required: ["date", "amount", "memo"], optional: ["ref", "payee"],
  aliases: {
    date: DATE_ALIASES, amount: ["transaction_amount", "net_amount", "net"],
    memo: ["memo_description", "description", "narration", "details", "particulars", "line_description"],
    ref: ["num", "no", "number", "reference", "ref_no", "ref_number", "doc_number", "document_number", "check_no", "transaction_id", "journal_no", "entry_no"],
    payee: ["name", "customer_vendor", "vendor", "customer", "contact"],
    debit: ["debits", "dr", "debit_amount"], credit: ["credits", "cr", "credit_amount"],
  },
  dates: ["date"],
  split: { into: "amount", plus: "debit", minus: "credit" },
};

export interface ReconcileOptions {
  /** Days a bank and a ledger date may differ in the amount+date passes (default 3). */
  dateWindowDays?: number;
  /** Cents two amounts may differ by in the last pass; 0 (default) turns that pass off. */
  toleranceCents?: number;
  /** Days apart within which an unmatched pair of equal amounts is called timing (default 31). */
  timingDays?: number;
  /**
   * How the ledger's sign relates to the bank's (E-854): "same" (money in positive on both), "opposite" (the ledger
   * records it the other way round), or "auto" (default): read it as written unless reading it flipped matches more
   * than twice as many pairs (and at least two); the report says which reading was used and the counts.
   */
  ledgerSign?: LedgerSign;
}

export type LedgerSign = "same" | "opposite" | "auto";

export interface Line { side: "bank" | "ledger"; line: number; date: number; amount: number; text: string; ref: string; tokens: Set<string> }
export interface Match { bank: Line; ledger: Line; pass: 1 | 2 | 3 | 4; how: string }
export interface Cause { side: "bank" | "ledger"; line: number; kind: "timing" | "fee" | "split/combined" | "duplicate" | "sign"; detail: string }

export interface ReconcileResult {
  matches: Match[]; unmatchedBank: Line[]; unmatchedLedger: Line[];
  duplicates: Array<{ side: "bank" | "ledger"; lines: number[] }>;
  causes: Cause[]; skipped: Skipped[];
  bankTotal: number; ledgerTotal: number; toleranceUsed: number; window: number; subsetBudgetHit: boolean;
  /** The ledger sign the result uses, and for "auto" how many pairs each reading matched. */
  ledgerSign: "same" | "opposite"; signChoice?: { asked: LedgerSign; same: number; opposite: number };
}

const STOP = new Set(["the", "and", "for", "from", "with", "payment", "transfer", "ref", "inv", "invoice", "card", "pos", "bank", "via", "to", "of"]);
const tokensOf = (s: string): Set<string> => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d{1,2}$/.test(w)));
const FEE = /\b(?:fee|fees|charge|charges|commission|interest|service charge|bank charge|overdraft|fx|maintenance)\b/i;
const SUBSET_BUDGET = 200_000;
const SUBSET_CANDIDATES = 40;

function load(t: Table, side: "bank" | "ledger", skipped: Skipped[]): Line[] {
  const text = side === "bank" ? "description" : "memo", ref = side === "bank" ? "id" : "ref";
  const payeeOf = (cells: Record<string, string>) => (side === "ledger" ? (cells.payee ?? "").trim() : "");
  const out: Line[] = [];
  for (const { line, cells } of t.rows) {
    const d = parseDate(cells.date);
    if (d.kind !== "ok") { skipped.push({ file: t.name, line, reason: `date: ${d.kind === "empty" ? "missing" : d.reason}` }); continue; }
    const a = parseMoney(cells.amount);
    if (a.kind !== "ok") { skipped.push({ file: t.name, line, reason: `amount: ${a.kind === "empty" ? "missing" : a.reason}` }); continue; }
    if (a.value === 0) { skipped.push({ file: t.name, line, reason: "amount is zero" }); continue; }
    const payee = payeeOf(cells);
    const body = (cells[text] ?? "").trim() || payee; // an accounting export often leaves the memo blank and names the payee
    out.push({ side, line, date: d.value, amount: a.value, text: body, ref: (cells[ref] ?? "").trim(), tokens: tokensOf(payee && payee !== body ? `${body} ${payee}` : body) });
  }
  return out;
}

export function reconcile(bankT: Table, ledgerT: Table, o: ReconcileOptions = {}): ReconcileResult {
  const skipped: Skipped[] = [...bankT.skipped, ...ledgerT.skipped];
  const bank = load(bankT, "bank", skipped), asWritten = load(ledgerT, "ledger", skipped);
  const flipped = () => asWritten.map((l) => ({ ...l, amount: -l.amount }));
  const asked = o.ledgerSign ?? "auto";
  if (asked === "same") return { ...match(bank, asWritten, o, skipped), ledgerSign: "same" };
  if (asked === "opposite") return { ...match(bank, flipped(), o, skipped), ledgerSign: "opposite" };
  const same = match(bank, asWritten, o, skipped), opposite = match(bank, flipped(), o, skipped);
  const counts = { asked, same: same.matches.length, opposite: opposite.matches.length };
  return opposite.matches.length >= 2 && opposite.matches.length > 2 * same.matches.length
    ? { ...opposite, ledgerSign: "opposite", signChoice: counts }
    : { ...same, ledgerSign: "same", signChoice: counts };
}

function match(bank: Line[], ledger: Line[], o: ReconcileOptions, skipped: Skipped[]): Omit<ReconcileResult, "ledgerSign" | "signChoice"> {
  const window = o.dateWindowDays ?? 3, tol = Math.max(0, Math.floor(o.toleranceCents ?? 0)), timing = o.timingDays ?? 31;
  const usedB = new Set<Line>(), usedL = new Set<Line>();
  const matches: Match[] = [];
  const near = (a: Line, b: Line) => Math.abs(a.date - b.date);
  const take = (b: Line, l: Line, pass: Match["pass"], how: string) => { usedB.add(b); usedL.add(l); matches.push({ bank: b, ledger: l, pass, how }); };
  const refHit = (b: Line, l: Line): boolean => {
    if (!l.ref && !b.ref) return false;
    if (l.ref && b.ref && l.ref.toLowerCase() === b.ref.toLowerCase()) return true;
    const word = (r: string, s: string) => r.length >= 3 && new RegExp(`(?:^|[^a-z0-9])${r.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`).test(s.toLowerCase());
    return word(l.ref, b.text) || word(b.ref, l.text);
  };
  // Each pass walks the bank lines in file order and takes the best free ledger line: closest date, then first line.
  const pass = (n: Match["pass"], ok: (b: Line, l: Line) => boolean, how: string, unique = false) => {
    for (const b of bank) {
      if (usedB.has(b)) continue;
      const cands = ledger.filter((l) => !usedL.has(l) && ok(b, l)).sort((x, y) => near(b, x) - near(b, y) || x.line - y.line);
      if (!cands.length) continue;
      if (unique) {
        if (cands.length !== 1) continue;
        const back = bank.filter((x) => !usedB.has(x) && ok(x, cands[0]!));
        if (back.length !== 1) continue;
      }
      take(b, cands[0]!, n, how);
    }
  };
  pass(1, (b, l) => b.amount === l.amount && refHit(b, l), "same amount and reference");
  pass(2, (b, l) => b.amount === l.amount && near(b, l) <= window && [...b.tokens].some((w) => l.tokens.has(w)), `same amount, dates within ${window} days, shared words`);
  pass(3, (b, l) => b.amount === l.amount && near(b, l) <= window, `same amount, dates within ${window} days, the only candidate either way (weaker)`, true);
  if (tol > 0) pass(4, (b, l) => Math.abs(b.amount - l.amount) <= tol && Math.sign(b.amount) === Math.sign(l.amount) && near(b, l) <= window, `amounts within ${tol} cent(s), dates within ${window} days (tolerance pass, flagged)`);

  const unmatchedBank = bank.filter((b) => !usedB.has(b)), unmatchedLedger = ledger.filter((l) => !usedL.has(l));
  const duplicates: ReconcileResult["duplicates"] = [];
  for (const [side, rows] of [["bank", bank], ["ledger", ledger]] as const) {
    const groups = new Map<string, number[]>();
    for (const r of rows) { const k = `${r.date}|${r.amount}|${r.text.toLowerCase().replace(/\s+/g, " ").trim()}`; groups.set(k, [...(groups.get(k) ?? []), r.line]); }
    for (const lines of groups.values()) if (lines.length > 1) duplicates.push({ side, lines });
  }

  // Likely causes for what is left.
  const causes: Cause[] = [];
  const explained = new Set<Line>();
  for (const x of [...unmatchedBank, ...unmatchedLedger]) {
    const group = duplicates.find((d) => d.side === x.side && d.lines.includes(x.line));
    if (group) { causes.push({ side: x.side, line: x.line, kind: "duplicate", detail: `same date, amount and text as ${x.side} line(s) ${group.lines.filter((n) => n !== x.line).join(", ")}: possibly entered or charged twice` }); explained.add(x); }
  }
  for (const b of unmatchedBank) {
    if (explained.has(b)) continue;
    const t = unmatchedLedger.filter((l) => !explained.has(l) && l.amount === b.amount && near(b, l) > window && near(b, l) <= timing).sort((x, y) => near(b, x) - near(b, y))[0];
    if (t) { causes.push({ side: "bank", line: b.line, kind: "timing", detail: `ledger line ${t.line} has the same amount ${near(b, t)} days apart (${dayToIso(t.date)})` }); causes.push({ side: "ledger", line: t.line, kind: "timing", detail: `bank line ${b.line} has the same amount ${near(b, t)} days apart (${dayToIso(b.date)})` }); explained.add(b); explained.add(t); }
  }
  for (const x of [...unmatchedBank, ...unmatchedLedger]) {
    if (explained.has(x)) continue;
    if (x.side === "bank" && FEE.test(x.text)) { causes.push({ side: "bank", line: x.line, kind: "fee", detail: "the description reads like a bank fee or charge, often not yet in the ledger" }); explained.add(x); continue; }
    const other = x.side === "bank" ? unmatchedLedger : unmatchedBank;
    const f = other.find((y) => !explained.has(y) && Math.sign(y.amount) === Math.sign(x.amount) && near(x, y) <= window && Math.abs(y.amount - x.amount) > 0 && Math.abs(y.amount - x.amount) * 100 <= Math.abs(x.amount) * 3);
    if (f) { causes.push({ side: x.side, line: x.line, kind: "fee", detail: `${f.side} line ${f.line} differs by ${formatMoney(Math.abs(f.amount - x.amount))} (within 3%): possibly a fee deducted` }); }
  }
  let budget = SUBSET_BUDGET, budgetHit = false;
  const subsetCause = (x: Line, pool: Line[]) => {
    const cands = pool.filter((y) => !explained.has(y) && Math.sign(y.amount) === Math.sign(x.amount) && Math.abs(y.amount) < Math.abs(x.amount) && near(x, y) <= Math.max(window, 7))
      .sort((a, b) => near(x, a) - near(x, b) || a.line - b.line).slice(0, SUBSET_CANDIDATES);
    for (let i = 0; i < cands.length; i++) for (let j = i + 1; j < cands.length; j++) {
      if (--budget < 0) { budgetHit = true; return; }
      const s2 = cands[i]!.amount + cands[j]!.amount;
      if (s2 === x.amount) { causes.push({ side: x.side, line: x.line, kind: "split/combined", detail: `equals ${cands[i]!.side} lines ${cands[i]!.line} + ${cands[j]!.line}` }); return; }
      for (let k = j + 1; k < cands.length; k++) {
        if (--budget < 0) { budgetHit = true; return; }
        if (s2 + cands[k]!.amount === x.amount) { causes.push({ side: x.side, line: x.line, kind: "split/combined", detail: `equals ${cands[i]!.side} lines ${cands[i]!.line} + ${cands[j]!.line} + ${cands[k]!.line}` }); return; }
      }
    }
  };
  for (const b of unmatchedBank) if (!explained.has(b)) subsetCause(b, unmatchedLedger);
  for (const l of unmatchedLedger) if (!explained.has(l)) subsetCause(l, unmatchedBank);
  // A ledger kept with the opposite sign convention: many unmatched lines match once negated.
  const flipped = unmatchedBank.filter((b) => unmatchedLedger.some((l) => l.amount === -b.amount && near(b, l) <= window)).length;
  if (flipped >= 2 && flipped * 2 >= unmatchedBank.length) causes.push({ side: "bank", line: 0, kind: "sign", detail: `${flipped} unmatched bank line(s) match a ledger line with the opposite sign: the ledger may record money in and out the other way round (run again with ledgerSign "opposite" to read it so)` });

  return {
    matches, unmatchedBank, unmatchedLedger, duplicates, causes, skipped: [...skipped],
    bankTotal: bank.reduce((s, x) => s + x.amount, 0), ledgerTotal: ledger.reduce((s, x) => s + x.amount, 0),
    toleranceUsed: matches.filter((m) => m.pass === 4).reduce((s, m) => s + (m.bank.amount - m.ledger.amount), 0), window, subsetBudgetHit: budgetHit,
  };
}

export const NOT_ADVICE = "Reconciliation assistance, not accounting advice: nothing was posted to the ledger or changed at the bank. An accountant or the owner decides every adjustment.";

export function reconcileReport(r: ReconcileResult): Report {
  const diff = r.bankTotal - r.ledgerTotal;
  const ub = r.unmatchedBank.reduce((s, x) => s + x.amount, 0), ul = r.unmatchedLedger.reduce((s, x) => s + x.amount, 0);
  const byPass = [1, 2, 3, 4].map((p) => r.matches.filter((m) => m.pass === p).length);
  const causeOf = (side: string, line: number) => r.causes.filter((c) => c.side === side && c.line === line).map((c) => `${c.kind}: ${c.detail}`).join("; ");
  return {
    title: "Bank reconciliation (assistance)",
    summary: [
      `${r.matches.length} pair(s) matched (${byPass[0]} by reference, ${byPass[1]} by amount+date+words, ${byPass[2]} by amount+date only${byPass[3] ? `, ${byPass[3]} within tolerance` : ""}).`,
      `Unmatched: ${r.unmatchedBank.length} bank line(s) totalling ${formatMoney(ub)}, ${r.unmatchedLedger.length} ledger line(s) totalling ${formatMoney(ul)}.`,
      `Bank total ${formatMoney(r.bankTotal)}, ledger total ${formatMoney(r.ledgerTotal)}, difference ${formatMoney(diff)} = unmatched bank ${formatMoney(ub)} - unmatched ledger ${formatMoney(ul)}${r.toleranceUsed ? ` + ${formatMoney(r.toleranceUsed)} accepted in the tolerance pass` : ""}.`,
      `${r.causes.length} likely cause(s) suggested; ${r.duplicates.length} possible duplicate group(s).`,
      ...(r.ledgerSign === "opposite" ? [`Ledger amounts were read with the opposite sign${r.signChoice ? ` (automatic: ${r.signChoice.opposite} pair(s) match that way, ${r.signChoice.same} as written; give ledgerSign "same" to read it as written)` : " (ledgerSign opposite)"}; the ledger total and lines below are shown in the bank's sign.`] : []),
      NOT_ADVICE,
    ],
    sections: [
      { heading: "Unmatched bank lines", lines: r.unmatchedBank.map((b) => `- line ${b.line}, ${dayToIso(b.date)}, ${formatMoney(b.amount)}, ${md(b.text, 60)}${causeOf("bank", b.line) ? `. Likely: ${causeOf("bank", b.line)}` : ""}.`) },
      { heading: "Unmatched ledger lines", lines: r.unmatchedLedger.map((l) => `- line ${l.line}, ${dayToIso(l.date)}, ${formatMoney(l.amount)}, ${md(l.text, 60)}${causeOf("ledger", l.line) ? `. Likely: ${causeOf("ledger", l.line)}` : ""}.`) },
      { heading: "Possible duplicates", lines: r.duplicates.map((d) => `- ${d.side} lines ${d.lines.join(", ")}: same date, amount and text.`) },
      { heading: "Other notes", lines: r.causes.filter((c) => c.line === 0).map((c) => `- ${c.detail}.`) },
      { heading: "Matches", lines: table(["Pass", "Bank line", "Ledger line", "Date (bank)", "Amount", "How"], r.matches.map((m) => [String(m.pass), String(m.bank.line), String(m.ledger.line), dayToIso(m.bank.date), formatMoney(m.bank.amount), m.how])) },
    ],
    skipped: r.skipped,
    assumptions: [
      r.ledgerSign === "same" ? `Bank and ledger use the same sign: money in positive, money out negative${r.signChoice ? ` (checked: ${r.signChoice.same} pair(s) match as written, ${r.signChoice.opposite} with the ledger's sign flipped)` : ""}.` : "The ledger records money in and out with the opposite sign to the bank; its amounts were negated before matching.",
      `Passes: (1) same amount and a shared reference; (2) same amount, dates within ${r.window} days and a shared word; (3) same amount within ${r.window} days when it is the only candidate both ways; (4) only when a cent tolerance is given. One row is matched at most once.`,
      "Likely causes are hints from the numbers (duplicates, timing up to 31 days, fee wording or a gap within 3%, sums of 2-3 rows within 7 days), not findings.",
    ],
    notes: r.subsetBudgetHit ? ["The split/combined search stopped at its limit; some sums were not tried."] : [],
  };
}

export function reconciliationCsv(r: ReconcileResult): { header: string[]; rows: Array<Array<string | number | undefined>> } {
  const header = ["status", "pass", "bank_line", "bank_date", "bank_amount", "bank_description", "ledger_line", "ledger_date", "ledger_amount", "ledger_memo", "note"];
  const rows: Array<Array<string | number | undefined>> = [];
  for (const m of r.matches) rows.push(["matched", m.pass, m.bank.line, dayToIso(m.bank.date), formatMoney(m.bank.amount), m.bank.text, m.ledger.line, dayToIso(m.ledger.date), formatMoney(m.ledger.amount), m.ledger.text, m.how]);
  const cause = (side: string, line: number) => r.causes.filter((c) => c.side === side && c.line === line).map((c) => `${c.kind}: ${c.detail}`).join("; ");
  for (const b of r.unmatchedBank) rows.push(["unmatched_bank", "", b.line, dayToIso(b.date), formatMoney(b.amount), b.text, "", "", "", "", cause("bank", b.line)]);
  for (const l of r.unmatchedLedger) rows.push(["unmatched_ledger", "", "", "", "", "", l.line, dayToIso(l.date), formatMoney(l.amount), l.text, cause("ledger", l.line)]);
  return { header, rows };
}
