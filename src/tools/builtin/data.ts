// The data tool (ADR-0067): tables from CSV, TSV, Excel (.xlsx) and JSON files, cleaned, deduped, filtered, sorted,
// grouped and summed, joined with another table, profiled (types, gaps, min/average/max), and saved back as CSV, a
// real Excel file or JSON. Pure Node: Excel files are zip archives of XML, which Node's own zlib reads and writes.
// No new dependency, and the same on the PC and the server.
import fs from "node:fs";
import path from "node:path";
import { GIVE_ITS_PATH } from "../../shared/reply-files.ts";
import { readChecked, writeChecked } from "../../shell/opened.ts";
import zlib from "node:zlib";
import { z } from "zod";
import { NotAttempted } from "../outcome.ts";
import type { Risk, Tool } from "../registry.ts";
import { isSensitivePath } from "./pc.ts";
import { documentPlace, newInWorkspace, type PlaceOptions } from "./protected.ts";
import { noteWritten, thirdPartyIn } from "./trust.ts";
import { chartPage, chartSvg } from "./chart.ts";

export type Cell = string | number | null;
export interface Table { columns: string[]; rows: Cell[][] }

export const DATA_GROUP = "data";
export const DATA_DESCRIPTION = "tables: CSV, Excel and JSON cleaned, deduped, grouped, summed, joined, saved as CSV or Excel; overdue invoices, period comparisons, dated plans, Word and PDF documents";

const MAX_BYTES = 60 * 1024 * 1024;
const MAX_ROWS = 300_000;

// ---------------------------------------------------------------- zip (for .xlsx)
export function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Not a valid .xlsx file (no zip directory).");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Damaged .xlsx file.");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    out.set(name, method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** `at`: the date its files carry, for an archive somebody opens; without it they carry none, and the same content is the same bytes. */
export function zip(files: Array<[string, Buffer]>, at?: Date): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  const time = at ? (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1) : 0;
  const date = at ? ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate() : 0;
  let offset = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, "utf8");
    const comp = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data) >>> 0;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(nameBuf.length, 26);
    head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12);
    const cen = Buffer.alloc(46);
    cen.writeUInt16LE(time, 12); cen.writeUInt16LE(date, 14);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    locals.push(head, nameBuf, comp);
    centrals.push(cen, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

// ---------------------------------------------------------------- formats
const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

/**
 * A cell as written in a file: numbers become numbers ("1,234.50" and "$89" too), blanks become empty. A ZIP code, a phone
 * number or an id with a leading 0, or longer than a number can hold exactly, stays the text it is (E-1601).
 */
export function value(raw: string): Cell {
  const s = raw.trim();
  if (s === "") return null;
  if (/^-?\$?(0|[1-9]\d*|[1-9]\d{0,2}(,\d{3})+)(\.\d+)?$/.test(s) && s.replace(/\D/g, "").length <= 15) return Number(s.replace(/[$,]/g, ""));
  return raw;
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
const colName = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

export function readXlsx(buf: Buffer, sheet?: string): { table: Table; sheets: string[] } {
  const files = unzip(buf);
  const text = (n: string) => files.get(n)?.toString("utf8");
  const wb = text("xl/workbook.xml") ?? "";
  const rels = text("xl/_rels/workbook.xml.rels") ?? "";
  const sheets = [...wb.matchAll(/<sheet\b[^>]*\bname="([^"]*)"[^>]*\br:id="([^"]*)"/g)].map((m) => ({ name: unxml(m[1]!), rid: m[2]! }));
  const pick = sheet ? sheets.find((s) => s.name.toLowerCase() === sheet.toLowerCase()) : sheets[0];
  if (sheet && !pick) throw new Error(`No sheet "${sheet}". The sheets are: ${sheets.map((s) => s.name).join(", ")}.`);
  let target = "xl/worksheets/sheet1.xml";
  if (pick) {
    const rel = new RegExp(`<Relationship\\b[^>]*\\bId="${pick.rid}"[^>]*\\bTarget="([^"]*)"`).exec(rels) ?? new RegExp(`<Relationship\\b[^>]*\\bTarget="([^"]*)"[^>]*\\bId="${pick.rid}"`).exec(rels);
    if (rel) target = rel[1]!.startsWith("/") ? rel[1]!.slice(1) : `xl/${rel[1]!.replace(/^\.\//, "")}`;
  }
  const shared = [...(text("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => unxml(t[1]!)).join(""));
  const sheetXml = text(target);
  if (!sheetXml) throw new Error("That sheet could not be found inside the file.");
  const grid: Cell[][] = [];
  for (const row of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: Cell[] = [];
    let next = 0;
    for (const c of row[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]!, body = c[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const i = ref ? colIndex(ref) : next;
      next = i + 1;
      const t = /\bt="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let cell: Cell = null;
      if (t === "s" && v !== undefined) cell = shared[+v] ?? null;
      else if (t === "inlineStr") cell = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1]!)).join("");
      else if (t === "b") cell = v === "1" ? "TRUE" : "FALSE";
      else if (t === "str" || t === "e") cell = v !== undefined ? unxml(v) : null;
      else if (v !== undefined) cell = Number.isFinite(Number(v)) ? Number(v) : unxml(v);
      cells[i] = cell;
    }
    grid.push(Array.from(cells, (c) => (c === undefined ? null : c)));
    if (grid.length > MAX_ROWS) break;
  }
  return { table: fromGrid(grid), sheets: sheets.map((s) => s.name) };
}

export function writeXlsx(t: Table, sheetName = "Sheet1"): Buffer {
  const cell = (v: Cell, r: number, c: number) => {
    const ref = `${colName(c)}${r}`;
    if (v === null || v === "") return "";
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
  };
  const rows = [t.columns, ...t.rows].map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r + 1, c)).join("")}</row>`).join("");
  const name = xml(sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet1");
  return zip([
    ["[Content_Types].xml", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`)],
    ["_rels/.rels", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)],
    ["xl/workbook.xml", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`)],
    ["xl/_rels/workbook.xml.rels", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`)],
    ["xl/worksheets/sheet1.xml", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`)],
  ]);
}

// A cell that a spreadsheet would run (`=...`, or `+`, `-`, `@` with a function or a program behind it) is saved as text, with an
// apostrophe in front, which reading the file takes away again (E-1519). Numbers, phone numbers, @names and "- words" stay as they are.
const isFormula = (s: string): boolean => /^\s*=/.test(s) || (/^\s*[+\-@]/.test(s) && /\||[a-z][\w.]{0,40}\s{0,3}\(/i.test(s));
const fromCsvCell = (s: string): string => (s.startsWith("'") && isFormula(s.slice(1)) ? s.slice(1) : s);

/** CSV/TSV with quotes, as Excel and Google Sheets write it; the separator is guessed from the first line. */
export const parseCsv = (text: string): Cell[][] => readCsv(text).rows;

/** The rows that hold something, and how many held nothing (E-1476); the blank lines a file ends with are not rows. */
function readCsv(text: string): { rows: Cell[][]; empty: number } {
  const s = text.replace(/^﻿/, "");
  const first = s.slice(0, s.indexOf("\n") >= 0 ? s.indexOf("\n") : s.length);
  const sep = [",", ";", "\t", "|"].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: Cell[][] = [];
  let row: Cell[] = [], field = "", quoted = false, wasQuoted = false;
  const push = () => { const text = fromCsvCell(field); row.push(wasQuoted ? text : value(text)); field = ""; wasQuoted = false; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += ch;
    } else if (ch === '"' && field === "") { quoted = true; wasQuoted = true; }
    else if (ch === sep) push();
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && s[i + 1] === "\n") i++; push(); rows.push(row); row = []; if (rows.length > MAX_ROWS) break; }
    else field += ch;
  }
  if (field !== "" || row.length) { push(); rows.push(row); }
  const blank = (r: Cell[]) => r.every((c) => c === null || c === "");
  while (rows.length && rows.at(-1)!.length === 1 && blank(rows.at(-1)!)) rows.pop();
  const full = rows.filter((r) => !blank(r));
  return { rows: full, empty: rows.length - full.length };
}

const leftOut = (n: number): string => (n ? ` ${n} empty row${n === 1 ? " was" : "s were"} left out.` : "");

export function toCsv(t: Table): string {
  const q = (v: Cell) => { if (v === null) return ""; const s = `${typeof v === "string" && isFormula(v) ? "'" : ""}${v}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [t.columns, ...t.rows].map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}

function fromGrid(grid: Cell[][]): Table {
  const header = grid[0] ?? [];
  const width = Math.max(header.length, ...grid.slice(1, 2000).map((r) => r.length));
  const seen = new Map<string, number>();
  const columns = Array.from({ length: width }, (_, i) => {
    let name = header[i] === null || header[i] === undefined || header[i] === "" ? `column ${i + 1}` : String(header[i]).trim();
    const n = seen.get(name.toLowerCase()) ?? 0;
    seen.set(name.toLowerCase(), n + 1);
    if (n) name = `${name} ${n + 1}`;
    return name;
  });
  return { columns, rows: grid.slice(1).map((r) => Array.from({ length: width }, (_, i) => (r[i] === undefined ? null : r[i]!))) };
}

function fromJson(data: unknown): Table {
  const list = Array.isArray(data) ? data : data && typeof data === "object" ? (Object.values(data as object).find(Array.isArray) as unknown[] | undefined) ?? [data] : [];
  const cell = (v: unknown): Cell => (v === null || v === undefined ? null : typeof v === "number" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));
  if (list.length && list.every(Array.isArray)) return fromGrid(list.slice(0, MAX_ROWS).map((r) => r.map(cell))); // rows with the header first
  const columns: string[] = [];
  for (const o of list.slice(0, 5000)) if (o && typeof o === "object") for (const k of Object.keys(o)) if (!columns.includes(k)) columns.push(k);
  return { columns, rows: list.slice(0, MAX_ROWS).map((o) => columns.map((c) => cell(o && typeof o === "object" ? (o as Record<string, unknown>)[c] : undefined))) };
}

/**
 * The table a model wrote as text. Its rows also come as JSON (E-1599: that was read as one line of CSV, and an empty table was
 * saved). A row with more cells than the header is refused (E-1600): "Beach towel,$1,200.00,3" was read as price 1, stock 200.
 */
function fromText(text: string): { table: Table; empty: number } {
  let json: unknown;
  if (/^\s*[[{]/.test(text)) try { json = JSON.parse(text); } catch { /* text that only begins like JSON */ }
  if (json !== undefined) {
    const { columns, rows } = fromJson(json);
    if (!columns.length) throw new NotAttempted('The csv text has no header row. Give CSV text ("Item,Amount\\nRent,1200") or rows ([["Item","Amount"],["Rent",1200]]).');
    return { table: { columns, rows: rows.map((r) => r.map((c) => (typeof c === "string" ? value(c) : c))) }, empty: 0 };
  }
  const { rows, empty } = readCsv(text);
  const width = rows[0]?.length ?? 0;
  if (!width) throw new NotAttempted("The csv text has no header row.");
  const wide = rows.findIndex((r) => r.slice(width).some((c) => c !== null && c !== ""));
  if (wide > 0) {
    throw new NotAttempted(`Row ${wide + 1} has ${rows[wide]!.length} cells for ${width} columns: ${rows[wide]!.map((c) => c ?? "").join(", ").slice(0, 200)}. ` +
      'A cell with a comma in it needs quotes: "1,200.00".');
  }
  return { table: fromGrid(rows.map((r) => r.slice(0, width))), empty };
}

/**
 * A file name in IMPEX's workspace. "/workspace/x" and "workspace/x" mean the workspace itself: seen live (2026-12-03),
 * a free model saved a quote at /workspace/quotes/... on the machine's root, where nobody would find it. Any other
 * absolute path is kept as written.
 */
export function inWorkspace(workspace: string, f: string): string {
  const m = /^(?:\/|\.\/)?workspace(?:[\\/](.*))?$/i.exec(f.trim());
  if (m) return path.resolve(workspace, m[1] ?? ".");
  return path.resolve(workspace, f);
}

/**
 * The answer for a table file that is not there: the data files that are in that folder, newest first, so the next
 * call can name the right one. Seen live (2026-12-03): with PC control off (the server) a playbook had no find_files,
 * and a free model spent ten steps looking for "sales.csv" in other places.
 */
export function noTableFile(file: string): Error {
  const dir = path.dirname(file);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && /\.(csv|tsv|txt|xlsx|json)$/i.test(d.name))
      .map((d) => ({ name: d.name, at: fs.statSync(path.join(dir, d.name)).mtimeMs }))
      .sort((a, b) => b.at - a.at)
      .slice(0, 25)
      .map((d) => d.name);
  } catch { /* the folder itself is missing: say so below */ }
  return new Error(`No file at ${file}. ${names.length ? `Data files in ${dir} (newest first): ${names.join(", ")}.` : `There are no data files in ${dir}.`}`);
}

export function loadTable(file: string, sheet?: string): { table: Table; note: string; empty?: number } {
  const st = fs.statSync(file);
  if (st.size > MAX_BYTES) throw new Error(`That file is ${Math.round(st.size / 1e6)} MB; the data tool reads up to ${MAX_BYTES / 1e6} MB.`);
  const ext = path.extname(file).toLowerCase();
  if (ext === ".xlsx" || ext === ".xlsm") {
    const { table, sheets } = readXlsx(readChecked(file), sheet);
    return { table, note: sheets.length > 1 ? ` (sheet ${sheet ?? sheets[0]}; the file has: ${sheets.join(", ")})` : "" };
  }
  if (ext === ".xls") throw new Error("Old .xls files are not supported: save it as .xlsx or .csv first.");
  const text = readChecked(file, "utf8");
  if (ext === ".json" || ext === ".jsonl") {
    const data = ext === ".jsonl" ? text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : JSON.parse(text);
    return { table: fromJson(data), note: "" };
  }
  const { rows, empty } = readCsv(text);
  return { table: fromGrid(rows), note: "", empty };
}

export function saveTable(t: Table, file: string): void {
  const ext = path.extname(file).toLowerCase();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (ext === ".xlsx") writeChecked(file, writeXlsx(t, path.basename(file, ext)));
  else if (ext === ".json") writeChecked(file, JSON.stringify(t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c, r[i]]))), null, 1));
  else if (ext === ".csv" || ext === ".txt") writeChecked(file, "﻿" + toCsv(t)); // the mark makes Excel read UTF-8
  else throw new Error("Save as .csv, .xlsx or .json.");
}

// ---------------------------------------------------------------- operations
const step = z.discriminatedUnion("op", [
  z.object({ op: z.literal("clean") }).describe("trim spaces, blank -> empty, drop empty rows"),
  z.object({ op: z.literal("filter"), column: z.string(), is: z.enum(["=", "!=", ">", ">=", "<", "<=", "contains", "not_contains", "starts_with", "empty", "not_empty", "in"]), value: z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))]).optional() }).strict(),
  z.object({ op: z.literal("dedupe"), by: z.array(z.string()).optional().describe("columns that make a row the same (default: all); case and spaces ignored") }).strict(),
  z.object({ op: z.literal("select"), columns: z.array(z.string()).min(1) }).strict(),
  z.object({ op: z.literal("drop"), columns: z.array(z.string()).min(1) }).strict(),
  z.object({ op: z.literal("rename"), from: z.string(), to: z.string().min(1) }).strict(),
  z.object({ op: z.literal("sort"), by: z.string(), desc: z.boolean().optional() }).strict(),
  z.object({ op: z.literal("group"), by: z.array(z.string()), aggregates: z.array(z.object({ fn: z.enum(["count", "sum", "avg", "min", "max", "count_distinct"]), column: z.string().optional() }).strict()).min(1) }).strict(),
  z.object({ op: z.literal("fill"), column: z.string(), value: z.union([z.string(), z.number()]) }).strict(),
  z.object({ op: z.literal("join"), file: z.string(), on: z.string(), other_on: z.string().optional(), sheet: z.string().optional(), how: z.enum(["left", "inner"]).optional() }).strict(),
  z.object({ op: z.literal("limit"), n: z.number().int().min(1).max(MAX_ROWS) }).strict(),
  z.object({
    op: z.literal("categorize"), column: z.string(), into: z.string().min(1).describe("the new (or existing) column to write the category into"),
    rules: z.array(z.object({ contains: z.string().min(1), category: z.string().min(1) }).strict()).min(1).max(200).describe("first match wins; case ignored"),
    default: z.string().optional().describe("for rows no rule matches (default: Uncategorized)"),
  }).strict().describe("label rows by words in a column, e.g. bank lines: [{contains:'uber',category:'Travel'}]"),
]);
export type Step = z.infer<typeof step>;

const key = (v: Cell) => (v === null ? "" : String(v).trim().toLowerCase().replace(/\s+/g, " "));
const num = (v: Cell): number | undefined => (typeof v === "number" ? v : v !== null && /^-?\d+(\.\d+)?$/.test(String(v).trim()) ? Number(v) : undefined);

function col(t: Table, name: string): number {
  let i = t.columns.indexOf(name);
  if (i < 0) i = t.columns.findIndex((c) => c.toLowerCase() === name.toLowerCase());
  if (i < 0) throw new Error(`No column "${name}". The columns are: ${t.columns.join(", ")}.`);
  return i;
}

export function apply(t: Table, s: Step, resolve: (f: string) => string): Table {
  switch (s.op) {
    case "clean": {
      const rows = t.rows.map((r) => r.map((v) => (typeof v === "string" ? (v.replace(/\s+/g, " ").trim() || null) : v))).filter((r) => r.some((v) => v !== null));
      return { columns: t.columns.map((c) => c.replace(/\s+/g, " ").trim()), rows };
    }
    case "filter": {
      const i = col(t, s.column);
      const want = s.value;
      const test = (v: Cell): boolean => {
        const a = num(v), b = typeof want === "number" ? want : typeof want === "string" ? num(want) : undefined;
        switch (s.is) {
          case "empty": return v === null || String(v).trim() === "";
          case "not_empty": return !(v === null || String(v).trim() === "");
          case "contains": return key(v).includes(key(want as Cell));
          case "not_contains": return !key(v).includes(key(want as Cell));
          case "starts_with": return key(v).startsWith(key(want as Cell));
          case "in": return (Array.isArray(want) ? want : [want]).some((w) => key(w as Cell) === key(v));
          case "=": return a !== undefined && b !== undefined ? a === b : key(v) === key(want as Cell);
          case "!=": return a !== undefined && b !== undefined ? a !== b : key(v) !== key(want as Cell);
          default: {
            if (a === undefined || b === undefined) { const x = key(v), y = key(want as Cell); return s.is === ">" ? x > y : s.is === ">=" ? x >= y : s.is === "<" ? x < y : x <= y; }
            return s.is === ">" ? a > b : s.is === ">=" ? a >= b : s.is === "<" ? a < b : a <= b;
          }
        }
      };
      return { columns: t.columns, rows: t.rows.filter((r) => test(r[i] ?? null)) };
    }
    case "dedupe": {
      const idx = s.by?.length ? s.by.map((c) => col(t, c)) : t.columns.map((_, i) => i);
      const seen = new Set<string>();
      return { columns: t.columns, rows: t.rows.filter((r) => { const k = idx.map((i) => key(r[i] ?? null)).join("\u0001"); if (seen.has(k)) return false; seen.add(k); return true; }) };
    }
    case "select": { const idx = s.columns.map((c) => col(t, c)); return { columns: idx.map((i) => t.columns[i]!), rows: t.rows.map((r) => idx.map((i) => r[i] ?? null)) }; }
    case "drop": { const gone = new Set(s.columns.map((c) => col(t, c))); const keep = t.columns.map((_, i) => i).filter((i) => !gone.has(i)); return { columns: keep.map((i) => t.columns[i]!), rows: t.rows.map((r) => keep.map((i) => r[i] ?? null)) }; }
    case "rename": { const i = col(t, s.from); const columns = [...t.columns]; columns[i] = s.to; return { columns, rows: t.rows }; }
    case "sort": {
      const i = col(t, s.by);
      const dir = s.desc ? -1 : 1;
      return { columns: t.columns, rows: [...t.rows].sort((x, y) => {
        const a = x[i] ?? null, b = y[i] ?? null;
        if (a === null) return 1; if (b === null) return -1;
        const na = num(a), nb = num(b);
        return (na !== undefined && nb !== undefined ? na - nb : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" })) * dir;
      }) };
    }
    case "group": {
      const by = s.by.map((c) => col(t, c));
      const groups = new Map<string, Cell[][]>();
      for (const r of t.rows) { const k = by.map((i) => key(r[i] ?? null)).join("\u0001"); (groups.get(k) ?? groups.set(k, []).get(k)!).push(r); }
      const aggs = s.aggregates.map((a) => ({ ...a, i: a.column ? col(t, a.column) : -1 }));
      const columns = [...by.map((i) => t.columns[i]!), ...aggs.map((a) => a.fn === "count" && a.i < 0 ? "count" : `${a.fn} of ${t.columns[a.i] ?? "rows"}`)];
      const rows = [...groups.values()].map((rs) => [
        ...by.map((i) => rs[0]![i] ?? null),
        ...aggs.map((a): Cell => {
          if (a.fn === "count") return a.i < 0 ? rs.length : rs.filter((r) => r[a.i] !== null).length;
          if (a.fn === "count_distinct") return new Set(rs.map((r) => key(r[a.i] ?? null)).filter(Boolean)).size;
          const ns = rs.map((r) => num(r[a.i] ?? null)).filter((n): n is number => n !== undefined);
          if (!ns.length) return null;
          const sum = ns.reduce((x, y) => x + y, 0);
          const v = a.fn === "sum" ? sum : a.fn === "avg" ? sum / ns.length : a.fn === "min" ? Math.min(...ns) : Math.max(...ns);
          return Math.round(v * 1e6) / 1e6;
        }),
      ]);
      return { columns, rows };
    }
    case "fill": { const i = col(t, s.column); return { columns: t.columns, rows: t.rows.map((r) => r.map((v, j) => (j === i && (v === null || v === "") ? s.value : v))) }; }
    case "join": {
      const other = loadTable(resolve(s.file), s.sheet).table;
      const i = col(t, s.on), j = col(other, s.other_on ?? s.on);
      const index = new Map<string, Cell[]>();
      for (const r of other.rows) { const k = key(r[j] ?? null); if (k && !index.has(k)) index.set(k, r); }
      const extra = other.columns.map((c, n) => ({ c, n })).filter((x) => x.n !== j);
      const columns = [...t.columns, ...extra.map((x) => (t.columns.includes(x.c) ? `${x.c} (joined)` : x.c))];
      const rows: Cell[][] = [];
      for (const r of t.rows) {
        const m = index.get(key(r[i] ?? null));
        if (!m && s.how === "inner") continue;
        rows.push([...r, ...extra.map((x) => (m ? m[x.n] ?? null : null))]);
      }
      return { columns, rows };
    }
    case "limit": return { columns: t.columns, rows: t.rows.slice(0, s.n) };
    case "categorize": {
      const i = col(t, s.column);
      const rules = s.rules.map((r) => ({ word: r.contains.toLowerCase(), category: r.category }));
      const label = (v: Cell) => rules.find((r) => key(v).includes(r.word))?.category ?? s.default ?? "Uncategorized";
      let j = t.columns.findIndex((c) => c.toLowerCase() === s.into.toLowerCase());
      const columns = j < 0 ? [...t.columns, s.into] : t.columns;
      if (j < 0) j = t.columns.length;
      return { columns, rows: t.rows.map((r) => { const out = [...r]; while (out.length < columns.length) out.push(null); out[j] = label(r[i] ?? null); return out; }) };
    }
  }
}

/** Each column: its kind, how many are empty, how many differ, and for numbers min / average / max / total. */
export function profile(t: Table, maxCols = 30): string {
  return t.columns.slice(0, maxCols).map((c, i) => {
    const vals = t.rows.map((r) => r[i] ?? null);
    const filled = vals.filter((v) => v !== null && String(v).trim() !== "");
    const nums = filled.map(num).filter((n): n is number => n !== undefined);
    const distinct = new Set(filled.map(key)).size;
    const empty = vals.length - filled.length;
    if (filled.length && nums.length >= filled.length * 0.9) {
      const sum = nums.reduce((a, b) => a + b, 0);
      const r = (n: number) => Math.round(n * 100) / 100;
      return `- ${c}: number; min ${r(Math.min(...nums))}, avg ${r(sum / nums.length)}, max ${r(Math.max(...nums))}, total ${r(sum)}${empty ? `; ${empty} empty` : ""}`;
    }
    const top = [...filled.reduce((m, v) => m.set(key(v), (m.get(key(v)) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).slice(0, 3);
    return `- ${c}: text; ${distinct} different${empty ? `, ${empty} empty` : ""}${distinct < filled.length && top.length ? `; most common: ${top.map(([v, n]) => `"${v.slice(0, 30)}" ×${n}`).join(", ")}` : ""}`;
  }).join("\n") + (t.columns.length > maxCols ? `\n(+${t.columns.length - maxCols} more columns)` : "");
}

export function preview(t: Table, n: number): string {
  if (!t.rows.length || !t.columns.length) return "(no rows)";
  const cols = t.columns.slice(0, 12);
  const cell = (v: Cell) => (v === null ? "" : String(v).replace(/\|/g, "/").replace(/\s+/g, " ").slice(0, 40));
  return [`| ${cols.map(cell).join(" | ")} |`, `|${cols.map(() => "---").join("|")}|`, ...t.rows.slice(0, n).map((r) => `| ${cols.map((_, i) => cell(r[i] ?? null)).join(" | ")} |`)].join("\n") +
    (t.columns.length > 12 ? `\n(${t.columns.length - 12} more columns not shown)` : "") + (t.rows.length > n ? `\n(${t.rows.length - n} more rows)` : "");
}

// ---------------------------------------------------------------- the tool
export function dataTools(opts: PlaceOptions): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const resolve = (f: string) => inWorkspace(opts.workspace, f);
  /** A table or chart is saved only where documents belong (E-446): reading a file may be anywhere. */
  const saveTarget = (f: string): string => {
    const out = resolve(f);
    const place = documentPlace(opts, out);
    if (!place.ok) throw new Error(place.why);
    return out;
  };
  const input = z.object({
    file: z.string().min(1).max(500).optional().describe("A .csv, .tsv, .xlsx, .json or .jsonl file (relative paths are in IMPEX's workspace). Give this or csv."),
    csv: z.string().min(1).max(200_000).optional().describe("The table itself as CSV text with a header row, instead of a file: a list you put together (leads, prices, a plan). Save it with save_as."),
    sheet: z.string().max(100).optional().describe("Excel: which sheet (default the first)."),
    steps: z.array(step).max(30).optional().describe("Done in order, e.g. [{op:'clean'},{op:'dedupe',by:['email']},{op:'filter',column:'state',is:'=',value:'NY'},{op:'group',by:['city'],aggregates:[{fn:'count'},{fn:'sum',column:'revenue'}]},{op:'sort',by:'sum of revenue',desc:true}]."),
    save_as: z.string().max(500).optional().describe("Save the result: .csv, .xlsx (a real Excel file) or .json."),
    overwrite: z.boolean().optional().describe("Allow replacing an existing file at save_as."),
    show: z.number().int().min(0).max(50).optional().describe("How many rows to show (default 10)."),
    chart: z.object({
      type: z.enum(["bar", "line", "pie"]),
      x: z.string().describe("The column for the labels (e.g. city, month)."),
      y: z.string().describe('The column with the numbers (e.g. "sum of Revenue" after a group step).'),
      title: z.string().max(100).optional(),
      save_as: z.string().max(500).describe("Where to save it: .svg, or .html for a page that looks right on a phone (it can then be published with site_publish)."),
    }).strict().optional().describe("Draw the result as a chart (up to 40 points; group and sort first)."),
  }).strict();
  const table: Tool<z.infer<typeof input>> = {
    name: "data_table",
    description:
      "Work with a table in a CSV, Excel (.xlsx) or JSON file: profile it (columns, types, gaps, min/average/max/total), then optionally clean, dedupe, filter, select, rename, sort, " +
      "group with counts/sums/averages, fill blanks, join with another file, save the result as CSV, a real Excel file or JSON, and draw it as a bar, line or pie chart (.svg or a phone-friendly .html page). Use it for any spreadsheet or dataset question instead of reading the file as text.",
    risk: "read_only",
    riskFor: (i): Risk => ((i.file !== undefined && isSensitivePath(resolve(i.file))) || (i.save_as && isSensitivePath(resolve(i.save_as))) || (i.chart && isSensitivePath(resolve(i.chart.save_as))) ? "consequential" : i.save_as || i.chart ? "reversible" : "read_only"),
    newOwnDocument: (i) => [i.save_as, i.chart?.save_as].every((f) => f === undefined || newInWorkspace(opts, resolve(f))),
    group: DATA_GROUP,
    inputExample: '{"file":"customers.csv","steps":[{"op":"dedupe","by":["email"]},{"op":"filter","column":"state","is":"=","value":"NY"},{"op":"sort","by":"revenue","desc":true}],"show":10}; ops: clean, filter, dedupe, select, drop, rename, sort, group, fill, join, limit, categorize; steps is a list, not text',
    // Cells are text other people wrote when the file was downloaded or came from outside (E-175, E-1030); Michael's own files and csv text the model composed are not.
    untrustedOutput: true,
    untrustedFor: (i) => {
      // Whatever shape the model sent: this guard must never throw, and a doubt counts as outside text.
      let raw: unknown = i.steps;
      if (typeof raw === "string" && raw.length <= 200_000) { try { raw = JSON.parse(raw); } catch { /* not a list: no join file to read */ } }
      const steps: unknown[] = Array.isArray(raw) ? raw : [];
      const joined = steps.map((s) => (s && typeof s === "object" && (s as { op?: unknown }).op === "join" ? (s as { file?: unknown }).file : undefined));
      return [i.file, ...joined].some((f) => typeof f === "string" && thirdPartyIn(opts.workspace, resolve(f)));
    },
    input,
    async run(i, ctx) {
      const outside = ctx.tainted === true || table.untrustedFor!(i);
      // A list the model put together (seen live, 2026-12-03: with no file tool on the server, a lead list could not be saved).
      if ((i.file === undefined) === (i.csv === undefined)) throw new Error("Give either file (a table file) or csv (the table as CSV text), not both.");
      let start: Table;
      let from: string;
      let empty = 0;
      if (i.csv !== undefined) {
        ({ table: start, empty } = fromText(i.csv));
        from = "the csv text";
      } else {
        const file = resolve(i.file!);
        if (!fs.existsSync(file)) throw noTableFile(file);
        const loaded = loadTable(file, i.sheet);
        start = loaded.table;
        empty = loaded.empty ?? 0;
        from = `${file}${loaded.note}`;
      }
      let t = start;
      const lines = [`Loaded ${start.rows.length} rows × ${start.columns.length} columns from ${from}.${leftOut(empty)}`];
      for (const s of i.steps ?? []) {
        const before = t.rows.length;
        t = apply(t, s, resolve);
        lines.push(`${s.op}: ${before} → ${t.rows.length} rows`);
      }
      if (i.save_as) {
        const out = saveTarget(i.save_as);
        if (fs.existsSync(out) && !i.overwrite) throw new Error(`${out} already exists; set overwrite to replace it, or pick another name.`);
        saveTable(t, out);
        noteWritten(out, outside);
        lines.push(`Saved ${t.rows.length} rows to ${out}. ${GIVE_ITS_PATH}`);
      }
      if (i.chart) {
        const out = saveTarget(i.chart.save_as);
        if (!/\.(svg|html?)$/i.test(out)) throw new Error("Save a chart as .svg or .html.");
        if (fs.existsSync(out) && !i.overwrite) throw new Error(`${out} already exists; set overwrite to replace it, or pick another name.`);
        const svg = chartSvg(t, i.chart);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        writeChecked(out, /\.html?$/i.test(out) ? chartPage(svg, i.chart.title ?? `${i.chart.y} by ${i.chart.x}`) : svg);
        noteWritten(out, outside);
        lines.push(`Drew a ${i.chart.type} chart of "${i.chart.y}" by "${i.chart.x}": ${out}. ${GIVE_ITS_PATH}`);
      }
      lines.push("", "Columns:", profile(t), "", preview(t, i.show ?? 10));
      return lines.join("\n");
    },
  };
  return [table];
}
