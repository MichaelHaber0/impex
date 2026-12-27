// The text of Office files, read in memory (moved out of tools/builtin/office.ts, ADR-0345: the public line reads files too and
// may not import the owner's document tools). Every step here takes time in proportion to the file, whatever is in it, and little memory.
import zlib from "node:zlib";

/** The files of a zip archive, each read when asked for. Enough for Office files: no encryption, no zip64. `max`: the most one may unpack to. */
export function zipEntries(buf: Buffer, max = 64_000_000): Map<string, () => Buffer> {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("not a zip archive (is it really a .docx, .xlsx or .pptx?)");
  const out = new Map<string, () => Buffer>();
  let p = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("damaged zip archive");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    out.set(name, () => {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: max }); // a zip bomb stops here
      throw new Error(`unsupported zip compression (${method})`);
    });
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** `max`: the most characters wanted; what comes after them is not looked at (E-1500: a million coded letters cost 300 MB at once). */
export function decodeXml(s: string, max = Infinity): string {
  if (!s.includes("&")) return s.slice(0, max);
  let out = "", at = 0, parts: string[] = [];
  for (const m of s.matchAll(/&(?:#(x[0-9a-f]+|\d+)|(\w+));/gi)) {
    const code = m[1] ? Number(/^x/i.test(m[1]) ? `0${m[1]}` : m[1]) : 0;
    parts.push(s.slice(at, m.index), m[2] ? ENTITIES[m[2].toLowerCase()] ?? m[0] : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m[0]);
    at = m.index + m[0].length;
    if (parts.length < 5000) continue;
    out += parts.join(""); // some thousands at a time: added one by one, ten million letters are a chain of 600 MB (E-2040)
    parts = [];
    if (out.length >= max) break;
  }
  out += parts.join("");
  return (out.length < max ? out + s.slice(at) : out).slice(0, max);
}

/**
 * An XML file piece by piece: a text and the tag after it ("w:p", "/w:p", "w:tab/", 'c r="A1"'; "" at the end). Nothing is kept,
 * and no step looks back over an earlier one: a stranger's file of millions of tags costs a moment, not the memory (E-1500).
 */
export function* xmlPieces(xml: string): Generator<[text: string, tag: string], void> {
  for (let at = 0; ;) {
    const open = xml.indexOf("<", at), end = open < 0 ? -1 : xml.indexOf(">", open);
    if (end < 0) { if (at < xml.length) yield [xml.slice(at), ""]; return; }
    const start = xml.lastIndexOf("<", end); // a "<" before the last one opens no tag
    yield [xml.slice(at, start), xml.slice(start + 1, end)];
    at = end + 1;
  }
}

/**
 * Stands below the first heading of a Word file in which changes are tracked. What somebody took out stays in the file beside what they put in its
 * place: read as one text it says "$1,000$1,900", and a clause they struck is still there. It is read as it reads with their changes made (ADR-0436).
 */
export const TRACKED = "== tracked changes: what they take out is left out here";

/** The text of a Word, Excel or PowerPoint file, read the way the PowerShell script on the PC reads it, with footnotes and endnotes too. `max`: the most all its text parts may unpack to; `chars`: the most text given back (every reader shows far less). */
export function officeText(buf: Buffer, max = 64_000_000, chars = 200_000): string {
  let left = max;
  const order = (name: string) => (/notes\.xml$/.test(name) ? 5 : Number(`${/\d+/.exec(name)?.[0] ?? ""}0`)); // the text, its notes, then headers and footers
  const files = [...zipEntries(buf, max)]
    .filter(([name]) => /^(word\/document|word\/footnotes|word\/endnotes|word\/header\d*|word\/footer\d*|ppt\/slides\/slide\d+|xl\/sharedStrings|xl\/worksheets\/sheet\d+)\.xml$/.test(name))
    .sort(([a], [b]) => order(a) - order(b));
  const out: string[] = [];
  let tracked = false;
  const done = () => { if (tracked) out.splice(1, 0, `${TRACKED}\n`); return out.join(""); };
  for (const [name, read] of files) {
    const bytes = read();
    if ((left -= bytes.length) < 0) throw new Error("The document unpacks to more than I can read.");
    const from = out.length;
    out.push(`${out.length ? "\n" : ""}== ${name}\n`);
    // A table's row is one line, " | " between its cells. `cells` counts those of the row that is open, `inCell` how deep a cell lies in others.
    let cells = 0, inCell = 0, between = "", gone = 0; // `gone`: inside what a tracked change takes out
    for (const [text, tag] of xmlPieces(bytes.toString("utf8"))) {
      let piece = text && !gone ? decodeXml(text, chars) : "";
      const change = /^(\/?)w:(?:ins|moveTo|(del|moveFrom))(?=[\s/]|$)/.exec(tag);
      if (change) { tracked = true; if (change[2] && !tag.endsWith("/")) gone = Math.max(0, gone + (change[1] ? -1 : 1)); }
      if (piece && between) { piece = between + piece; between = ""; }
      const kind = /^\/?[wa]:(?:p|tr|tc|br|cr|tab)(?=[\s/]|$)/.exec(tag)?.[0].replace(/[wa]:/, "") ?? tag;
      if (kind === "tr" && inCell === 0) cells = 0;
      else if (kind === "tc" && !tag.endsWith("/")) { if (inCell++ === 0) { if (cells++) piece += " | "; between = ""; } }
      else if (kind === "/tc") inCell = Math.max(0, inCell - 1);
      else if (kind === "/p" && inCell) between = " ";
      else if (kind === "/p" || kind === "/row" || (kind === "/tr" && !inCell)) piece += "\n";
      else if (kind === "br" || kind === "cr") piece += inCell ? " " : "\n";
      else if (tag === "w:tab/" || tag === "/c") piece += " ";
      if (!piece) continue;
      out.push(piece);
      if ((chars -= piece.length) <= 0) return done();
    }
    if (/notes\.xml$/.test(name) && !out.slice(from + 1).join("").trim()) out.length = from; // only the lines Word draws above notes
  }
  return done();
}

/**
 * An Excel file's cells, row by row with " | " between them, as far as `most` characters go. Most text cells hold only a
 * number into a list of shared words: only the words those cells name are kept, however long the list is. A stranger's file
 * must not hold up the line or use up its memory (E-1500).
 */
function sheetText(bytes: Buffer, max: number, most: number): string {
  const files = zipEntries(bytes, max), lastCol = 200;
  let left = max;
  const pieces = (name: string) => {
    const b = files.get(name)?.();
    if (b && (left -= b.length) < 0) throw new Error("too large");
    return xmlPieces(b?.toString("utf8") ?? "");
  };
  /** "row", "/row" or "c", whatever else the tag says; `<c/>` is a "c" too. */
  const kindOf = (tag: string) => { const end = tag.search(/\s|\/$/); return end < 0 ? tag : tag.slice(0, end); };
  const sheets = [...files.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]));
  const names: string[] = [];
  for (const [, tag] of pieces("xl/workbook.xml")) {
    if (names.length >= sheets.length) break;
    if (kindOf(tag) === "sheet") names.push(decodeXml(/\bname="([^"]*)"/.exec(tag)?.[1] ?? "", 100));
  }
  const rows: (string | number)[][] = [];
  const wanted = new Set<number>();
  let room: number = most;
  for (const [i, file] of sheets.entries()) {
    if (room <= 0) break;
    rows.push([`== ${names[i] || file}`]);
    let row: (string | number)[] = [], type = "", col = 0, on = false;
    for (const [text, tag] of pieces(file)) {
      if (on && text && type === "s") wanted.add(row[col] = Number(text));
      else if (on && text) { const words = decodeXml(text, room); row[col] = `${row[col] ?? ""}${words}`; room -= words.length; }
      const kind = kindOf(tag), empty = tag.endsWith("/");
      if (kind === "/row" || room <= 0) { rows.push(row); if ((room -= 1) <= 0) break; }
      else if (kind === "row") { row = []; col = 0; }
      else if (kind === "c") {
        const ref = /\br="([A-Z]{1,3})\d+"/.exec(tag)?.[1];
        if (ref) col = Math.min(lastCol, [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1);
        type = /\bt="(\w+)"/.exec(tag)?.[1] ?? "";
        row[col] = "";
      }
      if (kind === "/c" || (kind === "c" && empty)) { col = Math.min(lastCol, col + 1); room -= 3; }
      else if (kind === "v" || kind === "t" || kind === "/v" || kind === "/t") on = kind[0] !== "/" && !empty;
    }
  }
  const words = new Map<number, string>(), last = Math.max(...[...wanted].filter(Number.isFinite), -1);
  let n = 0, on = false;
  if (last >= 0) for (const [text, tag] of pieces("xl/sharedStrings.xml")) {
    const word = words.get(n) ?? "";
    if (on && wanted.has(n) && word.length < most) words.set(n, word + decodeXml(text, most - word.length));
    const kind = kindOf(tag), empty = tag.endsWith("/");
    if (kind === "t" || kind === "/t") on = kind === "t" && !empty;
    else if ((kind === "/si" || (kind === "si" && empty)) && ++n > last) break;
  }
  let out = "";
  // Two hundred cells may name the same long word: a row is written only as far as it is shown (E-1753).
  for (const [i, row] of rows.entries()) {
    if (i) out += "\n";
    for (let c = 0; c < row.length && out.length <= most; c++) { const cell = row[c]; out += (c ? " | " : "") + (typeof cell === "number" ? words.get(cell) ?? "" : cell ?? ""); }
    if (out.length > most) break;
  }
  return out;
}

/** The words of an Office file for somebody who reads them: an Excel file by its rows, the others as `officeText` gives them. */
export const officeWords = (buf: Buffer, max = 64_000_000, chars = 200_000): string =>
  (zipEntries(buf, max).has("xl/workbook.xml") ? sheetText(buf, max, chars) : officeText(buf, max, chars));
