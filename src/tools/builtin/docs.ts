// Documents (ADR-0073): IMPEX writes Word (.docx), PDF and web (.html) documents itself, from simple Markdown:
// # headings, paragraphs, - bullets, 1. numbered lists, | tables |, **bold**, *italic*, `code`, [links](url), ---.
// Word files are zip archives of XML made with Node's own zlib (no dependency, opens in Word and Google Docs);
// a PDF is the same document printed by IMPEX's own Chrome.
import fs from "node:fs";
import path from "node:path";
import { readChecked, writeChecked } from "../../shell/opened.ts";
import { htmlToText } from "../../shared/html.ts";
import { officeText } from "../../shared/office-text.ts";
import { GIVE_ITS_PATH } from "../../shared/reply-files.ts";
import { z } from "zod";
import { NotAttempted } from "../outcome.ts";
import type { Risk, Tool } from "../registry.ts";
import { zip } from "./data.ts";
import { isSensitivePath, mustBeFile } from "./pc.ts";
import { DATA_GROUP, inWorkspace } from "./data.ts";
import { documentPlace, newInWorkspace, type PlaceOptions } from "./protected.ts";
import { noteWritten } from "./trust.ts";

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  /** A "\n" in it is a new line, as in an address. */
  | { kind: "para"; text: string }
  /** `start`: the first number of a list that goes on after text between its points. */
  | { kind: "list"; ordered: boolean; items: string[]; start?: number }
  | { kind: "table"; rows: string[][] }
  /** A paragraph of a comparison: what was put in is underlined, what was taken out struck through. Its text is no Markdown. */
  | { kind: "marked"; parts: Array<{ text: string; mark?: "ins" | "del" }> }
  | { kind: "rule" };

export function parseMarkdown(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) { out.push({ kind: "para", text: para.join("").trimEnd() }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const t = l.trim();
    if (!t) { flush(); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(t);
    if (h) { flush(); out.push({ kind: "heading", level: Math.min(h[1]!.length, 3) as 1 | 2 | 3, text: h[2]! }); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flush(); out.push({ kind: "rule" }); continue; }
    if (/^\|.*\|$/.test(t)) {
      flush();
      const rows: string[][] = [];
      for (; i < lines.length && /^\|.*\|$/.test(lines[i]!.trim()); i++) {
        const cells = lines[i]!.trim().slice(1, -1).split("|").map((c) => c.trim());
        if (cells.every((c) => (rows.length === 1 ? /^:?-+:?$/ : /^:?-{2,}:?$/).test(c))) continue; // the |---| line
        rows.push(cells);
      }
      i--;
      out.push({ kind: "table", rows });
      continue;
    }
    const b = /^[-*•]\s+(.*)$/.exec(t), n = /^\d+[.)]\s+(.*)$/.exec(t);
    if (b || n) {
      flush();
      const ordered = Boolean(n);
      const items: string[] = [], start = Number(/^\d{1,6}/.exec(t)?.[0] ?? 1);
      for (; i < lines.length; i++) {
        const m = (ordered ? /^\s*\d+[.)]\s+(.*)$/ : /^\s*[-*•]\s+(.*)$/).exec(lines[i]!);
        if (!m) break;
        items.push(m[1]!);
      }
      i--;
      out.push({ kind: "list", ordered, items, ...(ordered && start !== 1 ? { start } : {}) });
      continue;
    }
    para.push(t.replace(/\\$/, ""), /(?: {2}|\\)$/.test(l) || t.length < 45 ? "\n" : " "); // wrapped text has long lines, an address or "Yours, Kim" short ones
  }
  flush();
  return out;
}

interface Run { text: string; bold?: boolean; italic?: boolean; code?: boolean; link?: string }
/** **bold**, *italic*, `code` and [text](url) inside a line. */
export function runs(text: string): Run[] {
  const out: Run[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[([^[\]]+)\]\((https?:\/\/[^)\s]{1,2000})\)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    if (m[1]) out.push({ text: m[1], bold: true });
    else if (m[2]) out.push({ text: m[2], italic: true });
    else if (m[3]) out.push({ text: m[3], code: true });
    else out.push({ text: m[4]!, link: m[5]! });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g; // no Word file or page can hold these
const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(CONTROL, "");

// ---------------------------------------------------------------- HTML (and so PDF)
export function toHtml(blocks: Block[], title: string): string {
  const inline = (s: string) => runs(s).map((r) => {
    const t = x(r.text).replace(/\n/g, "<br>");
    if (r.link) return `<a href="${x(r.link)}">${t}</a>`;
    if (r.bold) return `<strong>${t}</strong>`;
    if (r.italic) return `<em>${t}</em>`;
    if (r.code) return `<code>${t}</code>`;
    return t;
  }).join("");
  const body = blocks.map((b) => {
    switch (b.kind) {
      case "heading": return `<h${b.level}>${inline(b.text)}</h${b.level}>`;
      case "para": return `<p>${inline(b.text)}</p>`;
      case "rule": return "<hr>";
      case "marked": return `<p>${b.parts.map((p) => (p.mark ? `<${p.mark}>${x(p.text)}</${p.mark}>` : x(p.text))).join("")}</p>`;
      case "list": return `<${b.ordered ? "ol" : "ul"}${b.start ? ` start="${b.start}"` : ""}>${b.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${b.ordered ? "ol" : "ul"}>`;
      case "table": return `<table>${b.rows.map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join("")}</tr>`).join("")}</table>`;
    }
  }).join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${x(title)}</title><style>
@page{size:Letter;margin:0.6in}body{font-family:Georgia,'Times New Roman',serif;color:#111827;line-height:1.55;max-width:760px;margin:24px auto;padding:0 16px;font-size:12pt}
h1,h2,h3{font-family:Helvetica,Arial,sans-serif;line-height:1.25;color:#0f172a}h1{font-size:22pt;margin:0 0 12px}h2{font-size:15pt;margin:22px 0 8px}h3{font-size:12.5pt;margin:18px 0 6px}
table{border-collapse:collapse;width:100%;margin:12px 0;font-size:10.5pt}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f1f5f9}
code{font-family:Consolas,monospace;background:#f1f5f9;padding:0 3px;border-radius:3px}hr{border:0;border-top:1px solid #cbd5e1;margin:18px 0}a{color:#1d4ed8}ins{color:#166534;background:#dcfce7}del{color:#991b1b;background:#fee2e2}
</style></head><body>
${body}
</body></html>`;
}

// ---------------------------------------------------------------- Word
export function toDocx(blocks: Block[], title: string): Buffer {
  const links: string[] = [];
  const run = (r: Run, extra = "") => {
    const props = `${r.bold ? "<w:b/>" : ""}${r.italic ? "<w:i/>" : ""}${r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : ""}${r.link ? '<w:color w:val="1D4ED8"/><w:u w:val="single"/>' : ""}${extra}`;
    const t = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${x(r.text).replace(/\n/g, '</w:t><w:br/><w:t xml:space="preserve">')}</w:t></w:r>`;
    if (!r.link) return t;
    links.push(r.link);
    return `<w:hyperlink r:id="rIdL${links.length}">${t}</w:hyperlink>`;
  };
  const para = (text: string, style?: string, prefix = "") => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${prefix ? run({ text: prefix }) : ""}${runs(text).map((r) => run(r)).join("")}</w:p>`;
  const body = blocks.map((b) => {
    switch (b.kind) {
      case "heading": return para(b.text, `Heading${b.level}`);
      case "para": return para(b.text);
      case "rule": return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr></w:pPr></w:p>';
      case "marked": return `<w:p>${b.parts.map((p) => run({ text: p.text }, p.mark === "ins" ? '<w:color w:val="166534"/><w:u w:val="single"/>' : p.mark ? '<w:strike/><w:color w:val="991B1B"/>' : "")).join("")}</w:p>`;
      case "list": return b.items.map((it, n) => para(it, "ListParagraph", b.ordered ? `${(b.start ?? 1) + n}.\t` : "•\t")).join("");
      case "table": {
        const cols = Math.max(...b.rows.map((r) => r.length));
        const border = '<w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:color="CBD5E1"/>';
        const rows = b.rows.map((r, i) => `<w:tr>${Array.from({ length: cols }, (_, c) => `<w:tc><w:tcPr>${i === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : ""}</w:tcPr><w:p>${runs(r[c] ?? "").map((ru) => run(i === 0 ? { ...ru, bold: true } : ru)).join("")}</w:p></w:tc>`).join("")}</w:tr>`).join("");
        return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>${rows}</w:tbl><w:p/>`;
      }
    }
  }).join("");
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const heading = (n: number, size: number) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${n === 1 ? 0 : 280}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:b/><w:color w:val="0F172A"/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1, 40)}${heading(2, 30)}${heading(3, 25)}<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs><w:spacing w:after="60"/><w:ind w:left="720" w:hanging="360"/></w:pPr></w:style></w:styles>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${links.map((l, i) => `<Relationship Id="rIdL${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${x(l)}" TargetMode="External"/>`).join("")}</Relationships>`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(title)}</dc:title><dc:creator>IMPEX</dc:creator></cp:coreProperties>`;
  return zip([
    ["[Content_Types].xml", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`)],
    ["_rels/.rels", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`)],
    ["word/document.xml", Buffer.from(doc)],
    ["word/styles.xml", Buffer.from(styles)],
    ["word/_rels/document.xml.rels", Buffer.from(rels)],
    ["docProps/core.xml", Buffer.from(core)],
  ]);
}

/**
 * What the file on the disk holds, read again after writing, for the tool's answer (E-1473). Told only "Wrote …", models went
 * looking for a tool that opens a Word file, to check it, and there is not one in every setup: a finished research report ran
 * out of time that way (live, 2026-12-23). A file that cannot be read back just now is left without the sentence.
 */
function readBack(file: string, blocks: Block[]): string {
  const fine = "so the file itself needs no opening or checking.";
  try {
    const bytes = readChecked(file);
    if (/\.pdf$/i.test(file)) {
      const pages = (bytes.toString("latin1").match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length;
      return pages ? ` Read back from the file: a PDF of ${pages} page${pages === 1 ? "" : "s"}, ${fine}` : "";
    }
    const flat = (s: string) => s.replace(/\s+/g, " ").trim();
    const text = flat(/\.docx$/i.test(file) ? officeText(bytes) : htmlToText(bytes.toString("utf8")));
    const pieces = blocks.flatMap((b) => (b.kind === "rule" || b.kind === "marked" ? [] : b.kind === "list" ? b.items : b.kind === "table" ? b.rows.flat() : [b.text]))
      .map((p) => flat(runs(p).map((r) => r.text).join("").replace(CONTROL, "")));
    let at = 0; // the pieces stand in the file in this order
    for (const p of pieces) {
      const i = text.indexOf(p, at);
      if (i < 0) return ` Read back from the file: not all of your text is in it, for example "${p.slice(0, 80)}".`;
      at = i + p.length;
    }
    return ` Read back from the file: all of your text is in it (${pieces.join(" ").split(" ").filter(Boolean).length} words), ${fine}`;
  } catch { return ""; }
}

export function documentTools(opts: PlaceOptions & { printPdf?: (html: string) => Promise<Buffer> }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const resolve = (f: string) => inWorkspace(opts.workspace, f);
  // A new file in the workspace or the user's own folders is reversible; replacing one outside the workspace is not (E-446).
  const risk = (file: string, overwrite: boolean | undefined): Risk => {
    if (isSensitivePath(file)) return "consequential";
    const place = documentPlace(opts, file);
    return place.ok && !place.inWorkspace && overwrite && fs.existsSync(file) ? "consequential" : "reversible";
  };
  // A name for the same text in another form (.md, .txt, .doc, none) is a Word file under that name: seen live on
  // free models (2026-12-03), which named their report "report.md" three times in a row and ended with no file.
  const savedAs = (file: string): string => {
    const ext = path.extname(file);
    return [".md", ".markdown", ".txt", ".text", ".doc", ""].includes(ext.toLowerCase()) ? `${file.slice(0, file.length - ext.length)}.docx` : file;
  };
  const input = z.object({
    path: z.string().min(1).max(500).describe("Where to save it: .docx (Word, also opens in Google Docs), .pdf, or .html. Relative paths are in IMPEX's workspace."),
    content: z.string().min(1).max(200_000).describe("The document in simple Markdown: # Title, ## Section, paragraphs, - bullets, 1. steps, | table | rows |, **bold**, *italic*, [link](https://...), --- for a line."),
    title: z.string().max(200).optional().describe("The document's title (default: the first heading)."),
    overwrite: z.boolean().optional(),
  }).strict();
  const write: Tool<z.infer<typeof input>> = {
    name: "write_document",
    description: "Write a finished document as a real Word file (.docx), a PDF or a web page (.html) from simple Markdown: reports, proposals, letters, quotes, plans, price lists. Then send it, attach it to an email, or publish the .html with site_publish.",
    risk: "reversible",
    riskFor: (i): Risk => risk(resolve(i.path), i.overwrite),
    newOwnDocument: (i) => newInWorkspace(opts, savedAs(resolve(i.path))),
    group: DATA_GROUP,
    input,
    async run(i, ctx) {
      let out = resolve(i.path);
      const place = documentPlace(opts, out);
      if (!place.ok) throw new NotAttempted(place.why);
      let ext = path.extname(out).toLowerCase();
      let renamed = "";
      if (savedAs(out) !== out) {
        out = savedAs(out);
        renamed = ` Saved as Word (.docx): this tool writes .docx, .pdf or .html, not ${ext || "a name without an extension"}.`;
        ext = ".docx";
      }
      if (![".docx", ".pdf", ".html", ".htm"].includes(ext)) throw new NotAttempted(`Save a document as .docx, .pdf or .html (not ${ext}), for example ${path.basename(out, ext)}.docx.`);
      if (fs.existsSync(out) && !i.overwrite) throw new NotAttempted(`${out} already exists; set overwrite to replace it, or pick another name.`);
      const blocks = parseMarkdown(i.content);
      const title = i.title ?? (blocks.find((b) => b.kind === "heading") as { text?: string } | undefined)?.text ?? path.basename(out, ext);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      if (ext === ".docx") writeChecked(out, toDocx(blocks, title));
      else if (ext === ".pdf") {
        if (!opts.printPdf) throw new NotAttempted("PDFs need IMPEX's own browser, which is not running here; save as .docx or .html instead.");
        writeChecked(out, await opts.printPdf(toHtml(blocks, title)));
      } else writeChecked(out, toHtml(blocks, title));
      noteWritten(out, ctx.tainted);
      const kinds = blocks.reduce((m, b) => m.set(b.kind, (m.get(b.kind) ?? 0) + 1), new Map<string, number>());
      return `Wrote ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB: ${[...kinds].map(([k, n]) => `${n} ${k}${n === 1 ? "" : "s"}`).join(", ")}).${renamed}${readBack(out, blocks)} ${GIVE_ITS_PATH}`;
    },
  };
  return [write];
}

// ---------------------------------------------------------------- recordings (ADR-0075)
const AUDIO: Record<string, string> = { ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".webm": "audio/webm", ".flac": "audio/flac" };

/** A recording (a voice memo, a call, a meeting) written down with the same speech-to-text as voice chat. */
export function transcribeTool(o: PlaceOptions & { transcribe: (audio: Buffer, mime: string, signal?: AbortSignal) => Promise<string>; can: () => boolean }): Tool<{ path: string; save_as?: string | undefined }> {
  const resolve = (f: string) => path.resolve(o.workspace, f);
  /** The transcript is text from a recording (anyone's words): only a .txt or .md file where documents belong (E-446). */
  const saveTarget = (f: string): string => {
    const out = resolve(f);
    if (!/\.(?:txt|md)$/i.test(out)) throw new Error(`save_as must be a .txt or .md file, not ${path.basename(out)}.`);
    const place = documentPlace(o, out);
    if (!place.ok) throw new Error(place.why);
    return out;
  };
  return {
    name: "transcribe_audio",
    description: "Write down what is said in a recording (mp3, m4a, wav, ogg, webm, flac; up to 24 MB, about 25 minutes): a voice memo, a call, a meeting. Then summarise it or act on it. save_as keeps the text in a file.",
    risk: "read_only",
    riskFor: (i): Risk => (isSensitivePath(resolve(i.path)) ? "consequential" : i.save_as ? "reversible" : "read_only"),
    group: DATA_GROUP,
    untrustedOutput: true,
    input: z.object({ path: z.string().min(1).max(500), save_as: z.string().max(500).optional().describe("A .txt or .md file for the text.") }).strict(),
    async run(i, ctx) {
      if (!o.can()) throw new Error("Speech-to-text is not set up here (it needs GROQ_API_KEY).");
      const saveTo = i.save_as ? saveTarget(i.save_as) : undefined;
      const file = resolve(i.path);
      const mime = AUDIO[path.extname(file).toLowerCase()];
      if (!mime) throw new Error(`Not a recording I can read: ${path.extname(file) || "no extension"}. Use mp3, m4a, wav, ogg, webm or flac.`);
      mustBeFile(file, { marked: true });
      const size = fs.statSync(file).size;
      if (size > 24 * 1024 * 1024) throw new Error(`That recording is ${(size / 1e6).toFixed(0)} MB; the limit is 24 MB (about 25 minutes). Split it first.`);
      const text = (await o.transcribe(readChecked(file), mime, ctx.signal)).trim();
      if (saveTo) { fs.mkdirSync(path.dirname(saveTo), { recursive: true }); writeChecked(saveTo, text + "\n"); noteWritten(saveTo, true); } // the words of whoever speaks there
      return text ? `${text.length > 20_000 ? `${text.slice(0, 20_000)}\n[cut]` : text}${saveTo ? `\n\n(Saved to ${saveTo}.)` : ""}` : "No speech was found in that recording.";
    },
  };
}
