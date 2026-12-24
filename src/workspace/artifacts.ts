// Real files from a workspace (ADR-0093): generators that need no new dependency, validators that open what was made
// the way its application would (zip parts and XML for Office files, xref and trailer for PDF, parse for JSON and CSV),
// a safe zip reader (no paths out of the folder, no zip bombs) and delivery into the artifact store with a receipt.
import { createHash } from "node:crypto";
import zlib from "node:zlib";
import { parseMarkdown, toDocx, toHtml, type Block } from "../tools/builtin/docs.ts";
import { parseCsv, writeXlsx, zip, type Table } from "../tools/builtin/data.ts";
import { cleanRelative } from "./paths.ts";

export const MIME: Record<string, string> = {
  txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8", json: "application/json; charset=utf-8",
  csv: "text/csv; charset=utf-8", html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", svg: "image/svg+xml",
  js: "text/javascript; charset=utf-8", ts: "text/plain; charset=utf-8", css: "text/css; charset=utf-8", xml: "application/xml",
  pdf: "application/pdf", zip: "application/zip", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();

// ---------------------------------------------------------------- safe zip reading
export interface ZipLimits { maxEntries: number; maxBytes: number; maxRatio: number }
const ZIP_LIMITS: ZipLimits = { maxEntries: 2000, maxBytes: 64 * 1024 * 1024, maxRatio: 200 };

/** Entries of a zip archive, refusing what an archive attack uses: absolute or `..` names, links, encryption,
 *  more entries or bytes than allowed, and expansion beyond the declared size or a sane ratio. */
export function readZip(buf: Buffer, limits: Partial<ZipLimits> = {}): Map<string, Buffer> {
  const l = { ...ZIP_LIMITS, ...limits };
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Not a zip archive (no central directory).");
  const count = buf.readUInt16LE(eocd + 10);
  if (count > l.maxEntries) throw new Error(`The archive has ${count} entries, more than the ${l.maxEntries} allowed.`);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error("The archive is damaged.");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const crc = buf.readUInt32LE(p + 16);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const externalAttr = buf.readUInt32LE(p + 38);
    const local = buf.readUInt32LE(p + 42);
    const raw = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new Error("Encrypted archives are not opened.");
    if (((externalAttr >>> 16) & 0o170000) === 0o120000) throw new Error(`The archive contains a link (${raw}); links are not extracted.`);
    if (raw.endsWith("/")) continue; // a folder entry
    const name = cleanRelative(raw); // throws for absolute, drive, `..`, device names
    if (out.has(name)) throw new Error(`The archive names ${name} twice.`);
    if (csize === 0xffffffff || usize === 0xffffffff) throw new Error("Zip64 archives are not opened.");
    total += usize;
    if (total > l.maxBytes) throw new Error(`The archive would expand past ${Math.round(l.maxBytes / 1048576)} MB.`);
    if (csize > 0 && usize / csize > l.maxRatio) throw new Error(`${name} expands ${Math.round(usize / csize)}x: refused as a possible zip bomb.`);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new Error("The archive is damaged.");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    let body: Buffer;
    if (method === 0) body = Buffer.from(data);
    else if (method === 8) body = zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, usize) });
    else throw new Error(`${name} uses an unsupported compression method.`);
    if (body.length !== usize) throw new Error(`${name} does not match its declared size.`);
    if ((zlib.crc32(body) >>> 0) !== crc) throw new Error(`${name} fails its checksum.`);
    out.set(name, body);
  }
  return out;
}

// ---------------------------------------------------------------- XML well-formedness (enough to catch broken parts)
export function xmlProblem(text: string): string | undefined {
  const s = text.replace(/^﻿/, "");
  if (!/^\s*</.test(s)) return "does not start with a tag";
  const stack: string[] = [];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/?([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<|&(?![a-zA-Z]+;|#\d+;|#x[0-9a-fA-F]+;)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const tok = m[0];
    if (tok === "<") return `stray "<" at ${m.index}`;
    if (tok.startsWith("&")) return `unescaped "&" at ${m.index}`;
    if (!m[1]) continue;
    if (tok.startsWith("</")) {
      if (stack.pop() !== m[1]) return `closing </${m[1]}> does not match`;
    } else if (!m[3]) stack.push(m[1]);
  }
  return stack.length ? `<${stack[stack.length - 1]}> is never closed` : undefined;
}

// ---------------------------------------------------------------- validation
export interface Validation { ok: boolean; kind: string; detail: string }

const OFFICE: Record<string, { main: string; parts: RegExp; label: string }> = {
  docx: { main: "word/document.xml", parts: /^word\/document\.xml$/, label: "Word document" },
  xlsx: { main: "xl/workbook.xml", parts: /^xl\/worksheets\/sheet\d+\.xml$/, label: "Excel workbook" },
  pptx: { main: "ppt/presentation.xml", parts: /^ppt\/slides\/slide\d+\.xml$/, label: "PowerPoint presentation" },
};

/** Open a file the way its application would and say whether it holds together. */
export function validateFile(name: string, bytes: Buffer): Validation {
  const ext = extOf(name);
  const fail = (detail: string): Validation => ({ ok: false, kind: ext || "file", detail });
  try {
    if (ext in OFFICE) {
      const o = OFFICE[ext]!;
      const entries = readZip(bytes);
      for (const need of ["[Content_Types].xml", "_rels/.rels", o.main]) if (!entries.has(need)) return fail(`missing ${need}`);
      const parts = [...entries.keys()].filter((k) => o.parts.test(k));
      if (!parts.length) return fail(`no ${ext === "xlsx" ? "worksheet" : ext === "pptx" ? "slide" : "body"}`);
      for (const [k, v] of entries) {
        if (!/\.(xml|rels)$/.test(k)) continue;
        const problem = xmlProblem(v.toString("utf8"));
        if (problem) return fail(`${k}: ${problem}`);
      }
      const types = entries.get("[Content_Types].xml")!.toString("utf8");
      for (const part of [o.main, ...parts]) if (!types.includes(`/${part}"`) ) return fail(`[Content_Types].xml does not declare /${part}`);
      return { ok: true, kind: ext, detail: `${o.label}: ${parts.length} ${ext === "xlsx" ? "sheet" : ext === "pptx" ? "slide" : "body"} part${parts.length === 1 ? "" : "s"}, ${entries.size} parts, XML well-formed` };
    }
    if (ext === "pdf") {
      const head = bytes.subarray(0, 8).toString("latin1");
      if (!/^%PDF-1\.[0-7]/.test(head)) return fail("no %PDF header");
      const tail = bytes.subarray(Math.max(0, bytes.length - 1024)).toString("latin1");
      const sx = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
      if (!sx) return fail("no startxref / %%EOF trailer");
      const at = Number(sx[1]);
      const xrefHead = bytes.subarray(at, at + 4).toString("latin1");
      if (xrefHead !== "xref" && !/^\d+ \d+ obj/.test(bytes.subarray(at, at + 20).toString("latin1"))) return fail("startxref does not point at the cross-reference table");
      const pages = (bytes.toString("latin1").match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
      if (!pages) return fail("no pages");
      return { ok: true, kind: "pdf", detail: `PDF: ${pages} page${pages === 1 ? "" : "s"}, cross-reference table found` };
    }
    if (ext === "zip") {
      const entries = readZip(bytes);
      return { ok: true, kind: "zip", detail: `ZIP: ${entries.size} files, all names safe, checksums good` };
    }
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return fail("not valid UTF-8 text"); }
    if (ext === "json") { JSON.parse(text); return { ok: true, kind: "json", detail: "JSON parses" }; }
    if (ext === "csv") {
      const rows = parseCsv(text).filter((r) => r.some((c) => c !== null && c !== ""));
      if (!rows.length) return fail("no rows");
      const widths = new Set(rows.map((r) => r.length));
      if (widths.size > 1) return fail(`rows have different column counts (${[...widths].join(", ")})`);
      return { ok: true, kind: "csv", detail: `CSV: ${rows.length} rows x ${rows[0]!.length} columns` };
    }
    if (ext === "html" || ext === "htm") {
      if (!/<html[\s>]|<!doctype html/i.test(text)) return fail("no <html> element");
      if (!/<\/html>\s*$/i.test(text.trim())) return fail("the document is not closed with </html>");
      return { ok: true, kind: "html", detail: `HTML page${/<title>([^<]{1,80})/i.exec(text) ? `: "${/<title>([^<]{1,80})/i.exec(text)![1]}"` : ""}` };
    }
    if (ext === "svg" || ext === "xml") {
      const problem = xmlProblem(text);
      return problem ? fail(problem) : { ok: true, kind: ext, detail: `${ext.toUpperCase()} well-formed` };
    }
    return { ok: true, kind: ext || "text", detail: `text, ${text.split("\n").length} lines` };
  } catch (e) {
    return fail((e as Error).message);
  }
}

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

// ---------------------------------------------------------------- generators
export function makeXlsx(table: Table, sheet?: string): Buffer { return writeXlsx(table, sheet); }

export function makeDocx(markdown: string, title?: string): Buffer {
  const blocks = parseMarkdown(markdown);
  return toDocx(blocks, title ?? firstHeading(blocks) ?? "Document");
}

export function makeHtml(markdown: string, title?: string): string {
  const blocks = parseMarkdown(markdown);
  return toHtml(blocks, title ?? firstHeading(blocks) ?? "Document");
}

const firstHeading = (blocks: Block[]) => (blocks.find((b) => b.kind === "heading") as { text?: string } | undefined)?.text;

/** An archive for a person: its files carry the time it was made (E-1956: they were all dated 31 December 1979). */
export function makeZip(files: Array<[string, Buffer]>, at = new Date()): Buffer {
  return zip(files.map(([n, b]) => [cleanRelative(n), b]), at);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

/** A PowerPoint file: one title slide per entry, with bullet points. Master, layout and theme are minimal but complete. */
export function makePptx(slides: Array<{ title: string; bullets?: string[] }>, title = slides[0]?.title ?? "Presentation"): Buffer {
  if (!slides.length) throw new Error("A presentation needs at least one slide.");
  const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const rel = (items: Array<[string, string, string]>) => `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join("")}</Relationships>`;
  const grp = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
  const box = (id: number, name: string, x: number, y: number, w: number, h: number, paras: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
  const para = (text: string, size: number, bold = false, bullet = false) =>
    `<a:p>${bullet ? '<a:pPr marL="342900" indent="-342900"><a:buFont typeface="Arial"/><a:buChar char="&#8226;"/></a:pPr>' : ""}<a:r><a:rPr lang="en-US" sz="${size}"${bold ? ' b="1"' : ""} dirty="0"/><a:t>${esc(text)}</a:t></a:r></a:p>`;
  const slideXml = (s: { title: string; bullets?: string[] }) => `${head}<p:sld ${P}><p:cSld><p:spTree>${grp}${box(2, "Title", 457200, 342900, 8229600, 1143000, para(s.title, 3600, true))}${box(3, "Body", 457200, 1600200, 8229600, 4525963, (s.bullets?.length ? s.bullets : [""]).map((b) => para(b, 2000, false, Boolean(b))).join(""))}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  const colors = ["dk1:000000", "lt1:FFFFFF", "dk2:1F2937", "lt2:F3F4F6", "accent1:B45309", "accent2:0F766E", "accent3:1D4ED8", "accent4:7C3AED", "accent5:BE123C", "accent6:15803D", "hlink:1D4ED8", "folHlink:6D28D9"]
    .map((c) => { const [n, v] = c.split(":"); return `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`; }).join("");
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="9525">${solid}</a:ln>`;
  const theme = `${head}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="IMPEX"><a:themeElements><a:clrScheme name="IMPEX">${colors}</a:clrScheme><a:fontScheme name="IMPEX"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="IMPEX"><a:fillStyleLst>${solid}${solid}${solid}</a:fillStyleLst><a:lnStyleLst>${line}${line}${line}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${solid}${solid}${solid}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  const master = `${head}<p:sldMaster ${P}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${grp}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`;
  const layout = `${head}<p:sldLayout ${P} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${grp}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const ids = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("");
  const presentation = `${head}<p:presentation ${P} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${ids}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000" type="screen4x3"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const types = `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}</Types>`;
  const core = `${head}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:creator>IMPEX</dc:creator></cp:coreProperties>`;
  const files: Array<[string, Buffer]> = [
    ["[Content_Types].xml", Buffer.from(types)],
    ["_rels/.rels", Buffer.from(`${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`)],
    ["docProps/core.xml", Buffer.from(core)],
    ["ppt/presentation.xml", Buffer.from(presentation)],
    ["ppt/_rels/presentation.xml.rels", Buffer.from(rel([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ...slides.map((_, i) => [`rId${i + 2}`, "slide", `slides/slide${i + 1}.xml`] as [string, string, string]), [`rId${slides.length + 2}`, "theme", "theme/theme1.xml"]]))],
    ["ppt/slideMasters/slideMaster1.xml", Buffer.from(master)],
    ["ppt/slideMasters/_rels/slideMaster1.xml.rels", Buffer.from(rel([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]))],
    ["ppt/slideLayouts/slideLayout1.xml", Buffer.from(layout)],
    ["ppt/slideLayouts/_rels/slideLayout1.xml.rels", Buffer.from(rel([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]))],
    ["ppt/theme/theme1.xml", Buffer.from(theme)],
  ];
  slides.forEach((s, i) => {
    files.push([`ppt/slides/slide${i + 1}.xml`, Buffer.from(slideXml(s))]);
    files.push([`ppt/slides/_rels/slide${i + 1}.xml.rels`, Buffer.from(rel([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]]))]);
  });
  return zip(files);
}

/** A text PDF (Helvetica, US Letter) from simple Markdown, written directly: works on the server without Chrome. */
export function makePdf(markdown: string, title?: string): Buffer {
  const blocks = parseMarkdown(markdown);
  const lines: Array<{ text: string; size: number; bold: boolean; gap: number }> = [];
  const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\*([^*]+)\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");
  const wrap = (text: string, size: number, bold: boolean, gap: number, indent = "") => {
    const max = Math.floor(468 / (size * (bold ? 0.56 : 0.52)));
    let cur = "";
    for (const word of plain(text).split(/\s+/).filter(Boolean)) {
      if ((cur + " " + word).trim().length > max && cur) { lines.push({ text: cur, size, bold, gap }); cur = indent + word; gap = 0; }
      else cur = cur ? `${cur} ${word}` : word;
    }
    lines.push({ text: cur, size, bold, gap });
  };
  for (const b of blocks) {
    if (b.kind === "heading") wrap(b.text, b.level === 1 ? 18 : b.level === 2 ? 14 : 12, true, 10);
    else if (b.kind === "para") wrap(b.text, 11, false, 6);
    else if (b.kind === "list") b.items.forEach((it, i) => wrap(`${b.ordered ? `${i + 1}.` : "-"} ${it}`, 11, false, i ? 0 : 4, "   "));
    else if (b.kind === "table") b.rows.forEach((r, i) => wrap(r.join("  |  "), 10, i === 0, i ? 0 : 6));
    else lines.push({ text: "", size: 11, bold: false, gap: 8 });
  }
  if (!lines.length) lines.push({ text: "", size: 11, bold: false, gap: 0 });
  const latin1 = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/•/g, "-").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
  const pdfStr = (s: string) => latin1(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const pages: string[] = [];
  let y = 720, ops: string[] = [];
  for (const l of lines) {
    const step = l.size * 1.35 + l.gap;
    if (y - step < 72) { pages.push(ops.join("\n")); ops = []; y = 720; }
    y -= step;
    if (l.text) ops.push(`BT /${l.bold ? "F2" : "F1"} ${l.size} Tf 72 ${y.toFixed(1)} Td (${pdfStr(l.text)}) Tj ET`);
  }
  pages.push(ops.join("\n"));
  const objs: string[] = [];
  const add = (s: string) => { objs.push(s); return objs.length; };
  const catalog = add(""), pagesObj = add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  for (const content of pages) {
    const stream = add(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${stream} 0 R >>`));
  }
  const info = add(`<< /Title (${pdfStr(title ?? firstHeading(blocks) ?? "Document")}) /Producer (IMPEX) >>`);
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, "latin1")); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
