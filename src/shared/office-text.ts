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

/** The text of a Word, Excel or PowerPoint file, read the way the PowerShell script on the PC reads it. `max`: the most all its text parts may unpack to; `chars`: the most text given back (every reader shows far less). */
export function officeText(buf: Buffer, max = 64_000_000, chars = 200_000): string {
  let left = max;
  const order = (name: string) => Number(`${/\d+/.exec(name)?.[0] ?? ""}0`);
  const files = [...zipEntries(buf, max)]
    .filter(([name]) => /^(word\/document|word\/header\d*|word\/footer\d*|ppt\/slides\/slide\d+|xl\/sharedStrings|xl\/worksheets\/sheet\d+)\.xml$/.test(name))
    .sort(([a], [b]) => order(a) - order(b));
  const out: string[] = [];
  for (const [name, read] of files) {
    const bytes = read();
    if ((left -= bytes.length) < 0) throw new Error("The document unpacks to more than I can read.");
    out.push(`${out.length ? "\n" : ""}== ${name}\n`);
    for (const [text, tag] of xmlPieces(bytes.toString("utf8"))) {
      const piece = (text && decodeXml(text, chars)) + (tag === "/w:p" || tag === "/a:p" || tag === "/row" ? "\n" : tag === "w:tab/" || tag === "/c" ? " " : "");
      if (!piece) continue;
      out.push(piece);
      if ((chars -= piece.length) <= 0) return out.join("");
    }
  }
  return out.join("");
}
