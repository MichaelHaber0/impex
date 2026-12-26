// Text files that a model wrote or a program saved (ADR-0400, E-1846), for both of IMPEX's lines: which kinds there are and what may
// be in one after outside text was read.
import { fileNameOf } from "./cards.ts";

/** What a text file may be, with the type that tells a phone how to open it. Nothing a computer runs at a double click. */
const TEXT_FILES: Record<string, string> = {
  txt: "text/plain", md: "text/markdown", html: "text/html", htm: "text/html", css: "text/css", csv: "text/csv", tsv: "text/tab-separated-values",
  json: "application/json", xml: "application/xml", svg: "image/svg+xml", yaml: "text/yaml", yml: "text/yaml", toml: "text/plain", ini: "text/plain", log: "text/plain",
  js: "text/javascript", mjs: "text/javascript", jsx: "text/plain", ts: "text/plain", tsx: "text/plain", py: "text/x-python", sql: "text/plain", sh: "text/plain",
  java: "text/plain", c: "text/plain", h: "text/plain", cpp: "text/plain", cs: "text/plain", go: "text/plain", rs: "text/plain", rb: "text/plain", php: "text/plain",
  swift: "text/plain", kt: "text/plain", lua: "text/plain", r: "text/plain", tex: "text/plain", srt: "text/plain", vtt: "text/vtt",
};
/** What a page can act with. After web pages were read, one of them may have dictated it. */
const ACTS = /<\s*(?:script|iframe|object|embed|form|foreignObject|base)\b|\son\w{3,}\s*=|\btype\s*=\s*["']?password|\bhttp-equiv\b|\bjavascript\s*:/i;
/** A cell that a spreadsheet would run as a formula, as text. A plain number keeps its sign. */
const plainCells = (csv: string) => csv.replace(/(^|[,;\t\n]"?)(?=[=@]|[+-](?!\d[\d.,]*"?(?:[,;\t\r\n]|$)))/g, "$1'");

/** A text file by its ending. `tainted`: this task has read outside text. `instead`: which tool makes the endings that are no text. */
export function textFile(filename: string, content: string, o: { tainted: boolean; who: string; instead?: Readonly<Record<string, string>> }): { name: string; mime: string; bytes: Buffer } {
  const ending = /\.([A-Za-z0-9]{1,12})$/.exec(filename)?.[1]?.toLowerCase() ?? "", mime = TEXT_FILES[ending], other = o.instead?.[ending];
  if (!mime) throw new Error(other ? `A .${ending} is made with ${other}.` : `"${filename.slice(-20)}" is not a kind of text file IMPEX makes. Use one of: ${Object.keys(TEXT_FILES).join(", ")}.`);
  if (o.tainted && /^(?:html?|svg|xml)$/.test(ending) && ACTS.test(content)) throw new Error(`After reading web pages IMPEX makes only a plain page: no scripts, forms, frames or sign-in fields. Leave them out, or ask ${o.who} to ask for it in a new message.`);
  return { name: fileNameOf(filename.replace(/\.[A-Za-z0-9]+$/, ""), ending), mime, bytes: Buffer.from(o.tainted && /^[ct]sv$/.test(ending) ? plainCells(content) : content, "utf8") };
}
