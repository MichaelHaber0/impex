// Reading the owner's tables for the business-operations analyses (ADR-0270): CSV through the strict business reader
// (`readCsv`, src/business-os/csv.ts: a malformed file fails whole, never half-read) or a JSON array of objects.
// Header names are matched without case, spaces or BOM; a file over the size or row cap is refused, not cut.
import { readCsv } from "../business-os/csv.ts";

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_ROWS = 20_000;

export class BizopsInputError extends Error {}

export interface TableRow {
  /** The line of the file this row starts on, counting the header as line 1 (exact unless a quoted cell holds a line break). */
  line: number;
  cells: Record<string, string>;
}
export interface Table { name: string; headers: string[]; rows: TableRow[]; ignoredColumns: string[] }

const norm = (h: string): string => h.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[\s-]+/g, "_");

/** Parse a table; `required` columns must be present, `optional` ones are used when present, others are listed as ignored. */
export function parseTable(name: string, text: string, required: string[], optional: string[] = []): Table {
  if (Buffer.byteLength(text, "utf8") > MAX_FILE_BYTES) throw new BizopsInputError(`${name} is larger than ${MAX_FILE_BYTES / 1048576} MB; split it or export a shorter period.`);
  let raw: Array<Record<string, string>>;
  if (/\.json$/i.test(name)) {
    let data: unknown;
    try { data = JSON.parse(text.replace(/^\uFEFF/, "")); } catch (e) { throw new BizopsInputError(`${name} is not valid JSON: ${(e as Error).message.slice(0, 120)}`); }
    const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { rows?: unknown }).rows) ? (data as { rows: unknown[] }).rows : undefined;
    if (!list) throw new BizopsInputError(`${name} must be a JSON array of objects (or { "rows": [...] }).`);
    raw = list.map((item, i) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new BizopsInputError(`${name}: item ${i + 1} is not an object.`);
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([k, v]) => [k, v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)]));
    });
  } else {
    try { raw = readCsv(text, []); } catch (e) {
      const msg = (e as Error).message;
      const why = msg === "Unexpected CSV headers" ? "a column name appears twice" : /column count/.test(msg) ? `${msg} (data row 1 is line 2)` : msg;
      throw new BizopsInputError(`${name} is not a valid CSV file: ${why}. Nothing was analysed.`);
    }
  }
  if (raw.length > MAX_ROWS) throw new BizopsInputError(`${name} has ${raw.length} rows, more than the ${MAX_ROWS} this analysis reads; split it or export a shorter period. Nothing was analysed.`);
  const originalHeaders = /\.json$/i.test(name) ? [...new Set(raw.flatMap((r) => Object.keys(r)))] : Object.keys(raw[0] ?? {});
  if (!/\.json$/i.test(name) && raw.length === 0) {
    // readCsv returns no rows for a header-only file; read the header line for the column check
    const first = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
    originalHeaders.push(...first.split(",").map((h) => h.replace(/^"|"$/g, "")));
  }
  const headers = originalHeaders.map(norm);
  const seen = new Set<string>();
  for (const h of headers) {
    if (h && seen.has(h)) throw new BizopsInputError(`${name} has the column "${h}" twice; remove one. Nothing was analysed.`);
    seen.add(h);
  }
  const missing = required.filter((r) => !seen.has(r));
  if (missing.length) throw new BizopsInputError(`${name} is missing the column(s) ${missing.join(", ")}. Found: ${headers.slice(0, 20).join(", ") || "(none)"}. Needed: ${required.join(", ")}${optional.length ? `; optional: ${optional.join(", ")}` : ""}.`);
  const known = new Set([...required, ...optional]);
  const rows = raw.map((r, i) => {
    const cells: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const [k, v] of Object.entries(r)) { const key = norm(k); if (known.has(key)) cells[key] = (v ?? "").trim(); }
    return { line: i + 2, cells };
  });
  return { name, headers, rows, ignoredColumns: headers.filter((h) => h && !known.has(h)) };
}
