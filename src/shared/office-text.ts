// The text of Office files, read in memory (moved out of tools/builtin/office.ts, ADR-0345: the public line reads files too and
// may not import the owner's document tools). Every pattern here takes time in proportion to the file, whatever is in it.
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
export const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
    const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });

/** The text of a Word, Excel or PowerPoint file, read the way the PowerShell script on the PC reads it. `max`: the most all its text parts may unpack to. */
export function officeText(buf: Buffer, max = 64_000_000): string {
  let left = max;
  const order = (name: string) => Number(`${/\d+/.exec(name)?.[0] ?? ""}0`);
  return [...zipEntries(buf, max)]
    .filter(([name]) => /^(word\/document|word\/header\d*|word\/footer\d*|ppt\/slides\/slide\d+|xl\/sharedStrings|xl\/worksheets\/sheet\d+)\.xml$/.test(name))
    .sort(([a], [b]) => order(a) - order(b))
    .map(([name, read]) => {
      const bytes = read();
      if ((left -= bytes.length) < 0) throw new Error("The document unpacks to more than I can read.");
      const xml = bytes.toString("utf8").replace(/<\/w:p>|<\/a:p>|<\/row>/g, "\n").replace(/<w:tab\/>|<\/c>/g, " ").replace(/<[^<>]*>/g, "");
      return `== ${name}\n${decodeXml(xml)}`;
    })
    .join("\n");
}
