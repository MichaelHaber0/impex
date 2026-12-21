// The strict CSV reader for a business's exports (orders, signups). Unlike the lenient reader of the data tools, a
// malformed file fails the whole import: a half-read customer list is worse than none.
// Moved here from the retired Saunders outreach engines (ADR-0108).

export type Row = Record<string, string>;

/** One record of a CSV file and the physical line (1-based) it starts on; a quoted line break does not start a record. */
export interface CsvRecord { line: number; cells: string[] }

/** A malformed CSV file, with the physical line (1-based) where the problem is. */
export class CsvError extends Error {
  readonly line: number;
  constructor(message: string, line: number) { super(`${message} at line ${line}`); this.line = line; }
}

/**
 * The records of a CSV text with their physical start lines (E-852): quoted delimiters, escaped quotes, BOM and
 * embedded line breaks are valid; a stray or unclosed quote throws a CsvError naming the line. Blank lines (only
 * spaces or tabs) are left out.
 */
export function readCsvRecords(input: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let row: string[] = [];
  let field = "";
  let line = 1, start = 1;
  const source = input.replace(/^\uFEFF/, "");
  const finish = () => {
    row.push(field);
    if (row.some((cell) => cell.trim())) records.push({ line: start, cells: row }); // a line of only spaces or tabs is a blank line
    row = [];
    field = "";
  };
  const newline = (i: number): number => { line++; return source[i] === "\r" && source[i + 1] === "\n" ? i + 1 : i; };
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"' && !field.length) {
      const opened = line;
      let closed = false;
      while (++i < source.length) {
        const c = source[i]!;
        if (c === '"') {
          if (source[i + 1] === '"') { field += '"'; i++; continue; }
          closed = true; break;
        }
        if (c === "\r" || c === "\n") { field += c === "\r" && source[i + 1] === "\n" ? "\r\n" : c; i = newline(i); continue; }
        field += c;
      }
      if (!closed) throw new CsvError("Malformed CSV quote (a quote opened here is never closed)", opened);
      if (source[i + 1] && !/[,\r\n]/.test(source[i + 1]!)) throw new CsvError("Malformed CSV quote (text after a closing quote)", line);
      const next = source[++i];
      if (next === ",") { row.push(field); field = ""; }
      else { finish(); if (next !== undefined) { i = newline(i); start = line; } }
    } else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\r" || char === "\n") {
      finish();
      i = newline(i);
      start = line;
    } else if (char === '"') throw new CsvError("Malformed CSV field (a quote inside an unquoted cell)", line);
    else field += char;
  }
  if (row.length || field) finish();
  return records;
}

/** Quoted delimiters, escaped quotes, BOM and embedded newlines are valid CSV. Invalid rows fail the import. */
export function readCsv(input: string, required: string[]): Row[] {
  const records = readCsvRecords(input);
  const header = records.shift()?.cells ?? [];
  if (new Set(header).size !== header.length || !required.every((key) => header.includes(key))) throw new Error("Unexpected CSV headers");
  return records.map(({ cells, line }, i) => {
    if (cells.length !== header.length) throw new CsvError(`Unexpected CSV column count at data row ${i + 1} (${cells.length} cells, the header has ${header.length})`, line);
    return Object.fromEntries(header.map((key, col) => [key, cells[col]!.trim()]));
  });
}
