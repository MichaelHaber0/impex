// Reading the owner's tables for the business-operations analyses (ADR-0270): CSV through the strict business reader
// (`readCsvRecords`, src/business-os/csv.ts: a malformed file fails whole, never half-read) or a JSON array of objects.
// Real exports (E-851) are read as banks, shops and accounting programs write them: header names are matched without
// case, spaces, punctuation or BOM, then through each analysis's known alternative names (`Transaction Date`,
// `Qty Sold`, `Lineitem quantity`) or an explicit `columns` map; lines above the header row (a report title, an
// account number) are passed over and named; separate Debit and Credit columns make one signed amount; month/day and
// day/month dates are read once the file settles which it is; a shop's extra line-item rows of one order are folded
// into it. Every row keeps the physical line it starts on (E-852). A file over the size or row cap is refused, not cut.
import { readCsvRecords, CsvError } from "../business-os/csv.ts";
import { formatMoney, parseMoney, readDate, type DateOrder } from "./money.ts";
import type { Skipped } from "./report.ts";

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_ROWS = 20_000;
/** How far down a file the header row is looked for (report titles and account details come first in some exports). */
export const HEADER_SEARCH_LINES = 30;

export class BizopsInputError extends Error {}

export interface TableRow {
  /** The physical line of the file this row starts on, counting the first line as 1 (exact after quoted line breaks). */
  line: number;
  cells: Record<string, string>;
}
export interface Table {
  name: string; headers: string[]; rows: TableRow[]; ignoredColumns: string[];
  /** Rows the reader itself could not use (for example both Debit and Credit filled), with the reason. */
  skipped: Skipped[];
  /** What the reader did that the owner should know: columns read under another name, lines above the header, folded rows. */
  notes: string[];
}

/** An alternative header name for a column, optionally only when the file also has another column (a shop export's signature). */
export type Alias = string | { name: string; when: string };

export interface ColumnSpec {
  required: string[];
  optional: string[];
  /** Other header names (in normalised form, most likely first) under which a column is found. */
  aliases?: Record<string, Alias[]>;
  /** Columns that hold dates: rewritten to YYYY-MM-DD once the file settles month/day or day/month. */
  dates?: string[];
  /** A signed column made from two unsigned ones when the file has no such column: `plus` adds, `minus` subtracts. */
  split?: { into: string; plus: string; minus: string };
  /**
   * A row that only continues the row above (a shop export's further line items of one order): when `key` equals the
   * previous row's and every `whenEmpty` cell is empty, the row is folded (left out) if `fold`, and its empty `fill`
   * cells take the previous row's values.
   */
  continuation?: { key: string; whenEmpty: string[]; fold?: boolean; fill?: string[] };
}

export interface ReadOptions {
  /** Column name in the analysis -> header in the file, for headers the automatic matching does not know. */
  columns?: Record<string, string>;
  /** How numeric dates like 03/04/2026 are written: "mdy" (month first) or "dmy" (day first). */
  dateFormat?: DateOrder;
}

/** A header name in comparable form: no BOM, case, spaces or punctuation (`Memo/Description` -> `memo_description`). */
export const norm = (h: string): string => h.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "");

/** A header or cell from the file as a short quoted label: no control, markup or table characters (the file is untrusted). */
const shown = (h: string): string => {
  const t = h.replace(/[\p{Cc}\p{Cf}\u2028\u2029`<>|[\]\\]+/gu, " ").replace(/\s+/g, " ").trim();
  return JSON.stringify(t.length > 40 ? `${t.slice(0, 40)}...` : t);
};

/** Parse a table; `required` columns must be present, `optional` ones are used when present, others are listed as ignored. */
export function parseTable(name: string, text: string, required: string[], optional: string[] = [], o: ReadOptions & { spec?: ColumnSpec } = {}): Table {
  const spec: ColumnSpec = { ...(o.spec ?? {}), required, optional };
  if (Buffer.byteLength(text, "utf8") > MAX_FILE_BYTES) throw new BizopsInputError(`${name} is larger than ${MAX_FILE_BYTES / 1048576} MB; split it or export a shorter period.`);
  const json = /\.json$/i.test(name);
  // The file as records of cells with their physical lines; for JSON the keys are the header.
  let records: Array<{ line: number; cells: string[] }>;
  if (json) {
    let data: unknown;
    try { data = JSON.parse(text.replace(/^\uFEFF/, "")); } catch (e) { throw new BizopsInputError(`${name} is not valid JSON: ${(e as Error).message.slice(0, 120)}`); }
    const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { rows?: unknown }).rows) ? (data as { rows: unknown[] }).rows : undefined;
    if (!list) throw new BizopsInputError(`${name} must be a JSON array of objects (or { "rows": [...] }).`);
    const objs = list.map((item, i) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new BizopsInputError(`${name}: item ${i + 1} is not an object.`);
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([k, v]) => [k, v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)]));
    });
    const keys = [...new Set(objs.flatMap((r) => Object.keys(r)))];
    records = [{ line: 0, cells: keys }, ...objs.map((r, i) => ({ line: i + 1, cells: keys.map((k) => r[k] ?? "") }))];
  } else {
    try { records = readCsvRecords(text); } catch (e) {
      const why = e instanceof CsvError ? e.message : (e as Error).message;
      throw new BizopsInputError(`${name} is not a valid CSV file: ${why}. Nothing was analysed.`);
    }
  }

  const explicit = checkColumns(name, spec, o.columns);
  // The header row: the first record (of the first lines) under which every required column can be found.
  let at = 0;
  let found = resolve(records[0]?.cells ?? [], spec, explicit);
  if (!json && found.missing.length) {
    for (let i = 1; i < Math.min(records.length, HEADER_SEARCH_LINES); i++) {
      const r = resolve(records[i]!.cells, spec, explicit);
      if (!r.missing.length) { at = i; found = r; break; }
    }
  }
  const headerCells = records[at]?.cells ?? [];
  const headers = headerCells.map(norm);
  if (found.missing.length) {
    const hint = spec.aliases ? " Give a columns map (column name -> header in the file) when a column has another name." : "";
    throw new BizopsInputError(`${name} is missing the column(s) ${found.missing.join(", ")}. Found: ${headers.slice(0, 20).map((h) => h || "(blank)").join(", ") || "(none)"}. Needed: ${required.join(", ")}${optional.length ? `; optional: ${optional.join(", ")}` : ""}.${hint}`);
  }
  // A header used for a column must be there once; an unused duplicate (a second Phone column) only goes unread.
  const used = new Set(Object.values(found.map));
  const seen = new Map<string, number>();
  headers.forEach((h, i) => {
    if (!h) return;
    const first = seen.get(h);
    if (first !== undefined && (used.has(first) || used.has(i))) throw new BizopsInputError(`${name} has the column "${h}" twice; remove one. Nothing was analysed.`);
    if (first === undefined) seen.set(h, i);
  });

  const notes: string[] = [];
  const skipped: Skipped[] = [];
  if (at > 0) notes.push(`${name}: the header is on line ${records[at]!.line}; ${at} line(s) above it (a title or account details) were not read.`);
  const renamed = Object.entries(found.map).filter(([col, i]) => headers[i] !== col).map(([col, i]) => `${col} <- ${shown(headerCells[i]!.trim())}`);
  if (renamed.length) notes.push(`${name}: columns read as: ${renamed.join(", ")}.`);

  const body = records.slice(at + 1);
  if (body.length > MAX_ROWS) throw new BizopsInputError(`${name} has ${body.length} rows, more than the ${MAX_ROWS} this analysis reads; split it or export a shorter period. Nothing was analysed.`);
  let rows: TableRow[] = body.map(({ line, cells }) => {
    if (cells.length !== headerCells.length) throw new BizopsInputError(`${name} is not a valid CSV file: line ${line} has ${cells.length} cells, the header (line ${records[at]!.line}) has ${headerCells.length}. Nothing was analysed.`);
    const out: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const [col, i] of Object.entries(found.map)) out[col] = (cells[i] ?? "").trim();
    return { line, cells: out };
  });

  // Debit and Credit (or Withdrawals and Deposits) make one signed amount.
  const split = spec.split;
  if (split && found.map[split.into] === undefined && (found.map[split.plus] !== undefined || found.map[split.minus] !== undefined)) {
    rows = rows.filter((r) => {
      const plus = parseMoney(r.cells[split.plus]), minus = parseMoney(r.cells[split.minus]);
      for (const [col, v] of [[split.plus, plus], [split.minus, minus]] as const) {
        if (v.kind === "bad") { skipped.push({ file: name, line: r.line, reason: `${col}: ${v.reason}` }); return false; }
      }
      const p = plus.kind === "ok" ? Math.abs(plus.value) : 0, m = minus.kind === "ok" ? Math.abs(minus.value) : 0;
      if (p && m) { skipped.push({ file: name, line: r.line, reason: `both ${split.plus} (${formatMoney(p)}) and ${split.minus} (${formatMoney(m)}) have an amount` }); return false; }
      r.cells[split.into] = p ? formatMoney(p) : m ? formatMoney(-m) : "";
      return true;
    });
    notes.push(`${name}: ${split.into} = ${split.plus} - ${split.minus} (no ${split.into} column; ${split.plus} counted as positive, ${split.minus} as negative).`);
  }

  // Further rows of one order: fold them, or fill their blank order-level cells from the row above.
  const cont = spec.continuation;
  if (cont && found.map[cont.key] !== undefined) {
    let prev: TableRow | undefined, folded = 0, filled = 0;
    rows = rows.filter((r) => {
      const key = r.cells[cont.key] ?? "";
      const continues = !!prev && key !== "" && key === prev.cells[cont.key] && cont.whenEmpty.every((c) => !r.cells[c]);
      if (continues) {
        for (const c of cont.fill ?? []) if (!r.cells[c] && prev!.cells[c]) { r.cells[c] = prev!.cells[c]!; filled++; }
        if (cont.fold) { folded++; return false; }
        return true;
      }
      prev = r;
      return true;
    });
    if (folded) notes.push(`${name}: ${folded} further line-item row(s) of an order above were folded into that order (their order fields are blank).`);
    if (filled) notes.push(`${name}: ${filled} blank cell(s) of further line-item rows took the order's value from the row above.`);
  }

  // Dates: settle month/day or day/month for the whole file, then write every date as YYYY-MM-DD.
  const dateCols = (spec.dates ?? []).filter((c) => found.map[c] !== undefined);
  if (dateCols.length) {
    let order = o.dateFormat;
    if (!order) {
      let mdy = false, dmy = false, ambiguous: { line: number; value: string } | undefined;
      for (const r of rows) for (const c of dateCols) {
        const m = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}\b/.exec(r.cells[c] ?? "");
        if (!m) continue;
        const a = Number(m[1]), b = Number(m[2]);
        if (a > 12 && b <= 12) dmy = true;
        else if (b > 12 && a <= 12) mdy = true;
        else if (a !== b && a <= 12 && b <= 12) ambiguous ??= { line: r.line, value: r.cells[c] ?? "" };
      }
      if (mdy && dmy) throw new BizopsInputError(`${name} writes dates both month-first and day-first; export it again with one date format. Nothing was analysed.`);
      order = mdy ? "mdy" : dmy ? "dmy" : undefined;
      if (!order && ambiguous) throw new BizopsInputError(`${name}: dates like ${shown(ambiguous.value)} (line ${ambiguous.line}) can be month/day or day/month and no date in the file settles it; give dateFormat "mdy" (month first, US) or "dmy" (day first). Nothing was analysed.`);
      if (order) notes.push(`${name}: dates read as ${order === "mdy" ? "month/day/year" : "day/month/year"} (the file has dates that only fit that order).`);
    }
    for (const r of rows) for (const c of dateCols) {
      const d = readDate(r.cells[c], order);
      if (d.kind === "ok") r.cells[c] = d.iso; // anything else stays as written, and the analysis names the row and why
    }
  }

  const usedIdx = new Set(Object.values(found.map));
  return { name, headers, rows, ignoredColumns: headers.filter((h, i) => h && !usedIdx.has(i)), skipped, notes };
}

/** Parse with a column spec (aliases, dates, split amounts, continuation rows) and the caller's options. */
export function readTable(name: string, text: string, spec: ColumnSpec, o: ReadOptions = {}): Table {
  return parseTable(name, text, spec.required, spec.optional, { ...o, spec });
}

/** Every column this spec can read, required first. */
const columnsOf = (spec: ColumnSpec): string[] => [...new Set([...spec.required, ...spec.optional, ...(spec.split ? [spec.split.plus, spec.split.minus] : [])])];

/** The caller's columns map in normalised form; an unknown column name is refused with the ones there are. */
function checkColumns(name: string, spec: ColumnSpec, columns: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const known = columnsOf(spec);
  for (const [col, header] of Object.entries(columns ?? {})) {
    const c = norm(col);
    if (!known.includes(c)) throw new BizopsInputError(`columns for ${name}: "${col.slice(0, 40)}" is not a column this analysis reads; it reads ${known.join(", ")}.`);
    out[c] = norm(header);
  }
  return out;
}

/** Which header index each column is read from, and which required columns cannot be found. */
function resolve(cells: string[], spec: ColumnSpec, explicit: Record<string, string>): { map: Record<string, number>; missing: string[] } {
  const headers = cells.map(norm);
  const map: Record<string, number> = {};
  const taken = new Set<number>();
  const has = (h: string) => headers.includes(h);
  const claim = (col: string, h: string): boolean => {
    const i = headers.findIndex((x, n) => x === h && !taken.has(n));
    if (i < 0) return false;
    map[col] = i; taken.add(i);
    return true;
  };
  const cols = columnsOf(spec);
  for (const col of cols) if (explicit[col] !== undefined) claim(col, explicit[col]!);
  for (const col of cols) if (map[col] === undefined && explicit[col] === undefined) claim(col, col);
  for (const col of cols) {
    if (map[col] !== undefined || explicit[col] !== undefined) continue;
    for (const a of spec.aliases?.[col] ?? []) {
      const alias = typeof a === "string" ? a : a.when && has(a.when) ? a.name : undefined;
      if (alias && claim(col, alias)) break;
    }
  }
  const split = spec.split;
  // A columns entry that names a header the file does not have is a miss of that column, said plainly.
  const said = (c: string) => (explicit[c] !== undefined ? `${c} (no header "${explicit[c]}")` : c);
  const missing = spec.required.filter((c) => map[c] === undefined && !(split && c === split.into && (map[split.plus] !== undefined || map[split.minus] !== undefined))).map(said);
  for (const col of Object.keys(explicit)) if (map[col] === undefined && !spec.required.includes(col)) missing.push(said(col));
  return { map, missing };
}
