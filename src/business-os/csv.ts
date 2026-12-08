// The strict CSV reader for a business's exports (orders, signups). Unlike the lenient reader of the data tools, a
// malformed file fails the whole import: a half-read customer list is worse than none.
// Moved here from the retired Saunders outreach engines (ADR-0108).

export type Row = Record<string, string>;

/** Quoted delimiters, escaped quotes, BOM and embedded newlines are valid CSV. Invalid rows fail the import. */
export function readCsv(input: string, required: string[]): Row[] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  const source = input.replace(/^﻿/, "");
  const finish = () => {
    row.push(field);
    if (row.some((cell) => cell.trim())) records.push(row); // a line of only spaces or tabs is a blank line
    row = [];
    field = "";
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"' && !field.length) {
      let closed = false;
      while (++i < source.length) {
        if (source[i] !== '"') field += source[i];
        else if (source[i + 1] === '"') { field += '"'; i++; }
        else { closed = true; break; }
      }
      if (!closed || (source[i + 1] && !/[,\r\n]/.test(source[i + 1]!))) throw new Error("Malformed CSV quote");
      const next = source[++i];
      if (next === "\r" && source[i + 1] === "\n") i++;
      if (next === ",") { row.push(field); field = ""; }
      else finish();
    } else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\r" || char === "\n") {
      finish();
      if (char === "\r" && source[i + 1] === "\n") i++;
    } else if (char === '"') throw new Error("Malformed CSV field");
    else field += char;
  }
  if (row.length || field) finish();
  const header = records.shift() ?? [];
  if (new Set(header).size !== header.length || !required.every((key) => header.includes(key))) throw new Error("Unexpected CSV headers");
  return records.map((cells, i) => {
    if (cells.length !== header.length) throw new Error(`Unexpected CSV column count at data row ${i + 1}`);
    return Object.fromEntries(header.map((key, col) => [key, cells[col]!.trim()]));
  });
}
