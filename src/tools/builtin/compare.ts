// compare_documents (ADR-0436, GitHub 298): what exactly changed between two files or two pasted texts, worked out by code
// (src/shared/compare-text.ts), and on request the newer text with everything put in and taken out marked, as a Word or web file.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readChecked, writeChecked } from "../../shell/opened.ts";
import { compareTexts, MOST_CHARS, sayChanges, sayTracked, type Compared, type Source } from "../../shared/compare-text.ts";
import { htmlToText } from "../../shared/html.ts";
import { officeText } from "../../shared/office-text.ts";
import { GIVE_ITS_PATH } from "../../shared/reply-files.ts";
import { NotAttempted } from "../outcome.ts";
import type { Risk, Tool } from "../registry.ts";
import { DATA_GROUP, inWorkspace } from "./data.ts";
import { toDocx, toHtml, type Block } from "./docs.ts";
import { documentText } from "./office.ts";
import { isSensitivePath, mustBeFile, type PcExec } from "./pc.ts";
import { documentPlace, newInWorkspace, type PlaceOptions } from "./protected.ts";
import { noteWritten } from "./trust.ts";

const TEXT = /\.(?:txt|text|md|markdown|csv|tsv|log|json|ya?ml|xml|tex|rst|srt|ics|vcf)$/i, WEB = /\.html?$/i, PAPER = /\.(?:docx|pptx|pdf)$/i;
const MOST_BYTES = 50 * 1024 * 1024;

/** The marked document, for both lines. */
export function redlineBlocks(c: Compared, names: { older: string; newer: string }): Block[] {
  return [
    { kind: "heading", level: 1, text: "What changed" },
    { kind: "marked", parts: [{ text: `From ${names.older} to ${names.newer}. ` }, { text: "Underlined green was put in", mark: "ins" }, { text: ", " }, { text: "struck through red was taken out", mark: "del" }, { text: ". Only the words are compared, not layout or pictures." }] },
    { kind: "rule" },
    ...c.redline.map((parts): Block => ({ kind: "marked", parts })),
  ];
}

const input = z.object({
  older: z.string().min(1).max(500).optional().describe("The older file: Word, PDF, PowerPoint, web page or text."),
  newer: z.string().min(1).max(500).optional().describe("The newer file."),
  older_text: z.string().min(1).max(200_000).optional().describe("Instead of a file: the older text, word for word as they gave it."),
  newer_text: z.string().min(1).max(200_000).optional(),
  ignore_case: z.boolean().optional(),
  save_as: z.string().min(1).max(500).optional().describe("Also save the newer text with the changes marked (a redline): a .docx or .html name."),
}).strict();

export function compareTool(o: PlaceOptions & { exec?: PcExec; windows: boolean }): Tool<z.infer<typeof input>> {
  const place = (f: string) => { if (path.isAbsolute(f)) return path.resolve(f); const at = inWorkspace(o.workspace, f); return fs.existsSync(at) || !fs.existsSync(f) ? at : path.resolve(f); };
  const target = (f: string) => { const at = inWorkspace(o.workspace, f), ext = path.extname(at).toLowerCase(); return ext === ".docx" || ext === ".html" ? at : `${ext ? at.slice(0, -ext.length) : at}.docx`; };
  async function read(file: string, signal: AbortSignal): Promise<Source> {
    // Without the PC tools only what stands in IMPEX's own workspace is open to it, as for the tables.
    if (!o.exec) { const at = documentPlace(o, file); if (!at.ok || !at.inWorkspace) throw new NotAttempted("Only files in IMPEX's workspace can be opened in this setup."); }
    mustBeFile(file, { marked: true });
    if (/\.(?:xlsx|xls|ods)$/i.test(file)) throw new NotAttempted(`${path.basename(file)} is a spreadsheet: this compares written text. Use data_table on the two tables instead.`);
    if (!PAPER.test(file) && !TEXT.test(file) && !WEB.test(file)) throw new NotAttempted(`${path.basename(file)}: only Word (.docx), PDF, PowerPoint, web pages and text files can be compared.`);
    if (fs.statSync(file).size > MOST_BYTES) throw new NotAttempted(`${path.basename(file)} is over 50 MB: too big to compare.`);
    const pdf = /\.pdf$/i.test(file);
    if (pdf && !o.exec) throw new NotAttempted("PDF files cannot be opened in this setup.");
    const text = pdf ? await documentText(file, o.exec!, o.windows, signal) : PAPER.test(file) ? officeText(readChecked(file), undefined, MOST_CHARS + 1) : readChecked(file).toString("utf8");
    if (text.includes("\0")) throw new NotAttempted(`${path.basename(file)} is no text file.`);
    if (!text.trim()) throw new Error(/\.pdf$/i.test(file) ? `${path.basename(file)} has no text layer: its pages are pictures (a scan). Read it with read_document and compare the two texts, and say that they were read from a picture.` : `${path.basename(file)} holds no text.`);
    const words = WEB.test(file) ? htmlToText(text) : text;
    return { text: words, wrapped: !/\.(?:docx|pptx|html?)$/i.test(file), cut: words.length > MOST_CHARS };
  }
  return {
    name: "compare_documents",
    description: "What exactly changed between two versions of a contract, letter or any other text: every changed word, numbers first, worked out by code. Never compare long texts yourself. Can save a redline.",
    risk: "read_only",
    riskFor: (i): Risk => {
      if ([i.older, i.newer].some((f) => f && isSensitivePath(place(f)))) return "consequential";
      if (!i.save_as) return "read_only";
      const out = target(i.save_as), at = documentPlace(o, out);
      return isSensitivePath(out) || (at.ok && !at.inWorkspace && fs.existsSync(out)) ? "consequential" : "reversible";
    },
    newOwnDocument: (i) => i.save_as !== undefined && newInWorkspace(o, target(i.save_as)),
    group: DATA_GROUP,
    untrustedOutput: true,
    input,
    async run(i, ctx) {
      const side = async (file: string | undefined, text: string | undefined, which: "older" | "newer") => {
        if (file && text) throw new NotAttempted(`Give ${which} or ${which}_text, not both.`);
        if (!file && !text) throw new NotAttempted(`The ${which} version is missing: give ${which} (a file) or ${which}_text.`);
        return file ? { name: path.basename(file), ...(await read(place(file), ctx.signal)) } : { name: `the ${which} text`, text: text! };
      };
      const older = await side(i.older, i.older_text, "older"), newer = await side(i.newer, i.newer_text, "newer");
      const names = older.name === newer.name ? { older: `${older.name} (older)`, newer: `${newer.name} (newer)` } : { older: older.name, newer: newer.name };
      const c = compareTexts(older, newer, { ignoreCase: i.ignore_case === true });
      const long = [older, newer].filter((s) => s.text.length > MOST_CHARS).map((s) => s.name), cut = long.length ? `\n[Only the first ${MOST_CHARS / 1e6} million characters of ${long.join(" and ")} were compared. Say so.]` : "";
      let saved = "";
      if (i.save_as && !c.same) {
        const out = target(i.save_as), at = documentPlace(o, out);
        if (!at.ok) throw new NotAttempted(at.why);
        const blocks = redlineBlocks(c, names), title = `Changes from ${names.older} to ${names.newer}`;
        fs.mkdirSync(path.dirname(out), { recursive: true });
        writeChecked(out, out.endsWith(".docx") ? toDocx(blocks, title) : toHtml(blocks, title));
        noteWritten(out, true); // it holds the words of the two files
        saved = `\nWrote the marked version: ${out}. ${GIVE_ITS_PATH}`;
      }
      const tracked = sayTracked([{ name: names.older, text: older.text }, { name: names.newer, text: newer.text }]);
      return `${sayChanges(c, names, { more: "save_as writes a file with all of them", part: long.length > 0 })}${tracked}${cut}${saved}`;
    },
  };
}
