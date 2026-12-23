// Files a public turn hands back to the user (ADR-0170): a Word or PDF report or an Excel sheet built in memory from what the
// model wrote. Nothing is written to disk and nothing leaves except to the user's own chat (the channel sends them);
// only a one-line note of each file goes into the conversation's history.
import { z } from "zod";
import { parseMarkdown, toDocx } from "../tools/builtin/docs.ts";
import { writeXlsx, type Table } from "../tools/builtin/data.ts";
import { pdfHolds, toPdf } from "../tools/builtin/pdf.ts";
import type { Tool } from "../tools/registry.ts";

export interface TurnFile { name: string; mime: string; bytes: Buffer }
export const FILE_LIMITS = { perTurn: 3, totalBytes: 5 * 1024 * 1024, markdownChars: 60_000, rows: 5_000, columns: 40 };

export const MIME = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
} as const;

/** A safe file name: letters, digits, space, dot, dash, underscore; no path; the given extension. */
export function safeName(raw: string, ext: keyof typeof MIME): string {
  const base = raw.normalize("NFKC").replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\.+/g, ".").replace(/^[\s.]+|[\s.]+$/g, "").replace(/\s+/g, " ").slice(0, 60).trim();
  return `${base || "IMPEX"}.${ext}`;
}

export class TurnFiles {
  readonly files: TurnFile[] = [];
  private bytes = 0;
  add(f: TurnFile): string {
    if (this.files.length >= FILE_LIMITS.perTurn) throw new Error(`At most ${FILE_LIMITS.perTurn} files per message.`);
    if (this.bytes + f.bytes.length > FILE_LIMITS.totalBytes) throw new Error("These files are too large to send in one message.");
    if (this.files.some((x) => x.name === f.name)) throw new Error(`A file named ${f.name} was already made in this message; pick another name.`);
    this.files.push(f);
    this.bytes += f.bytes.length;
    return `Made ${f.name} (${Math.max(1, Math.round(f.bytes.length / 1024))} KB). It goes to the user with your reply; do not paste its content again.`;
  }
}

const docInput = z.object({
  filename: z.string().trim().min(1).max(80).describe("File name, e.g. \"Competitor report\"."),
  markdown: z.string().min(1).max(FILE_LIMITS.markdownChars).describe("The whole document in Markdown: # Title, ## Sections, paragraphs, - bullets, | tables |, [links](https://...)."),
  title: z.string().max(200).optional(),
  format: z.enum(["docx", "pdf"]).optional().describe("pdf if the user asks for a PDF; otherwise leave it out: Word."),
}).strict();
const cell = z.union([z.string().max(2000), z.number(), z.null()]);
const sheetInput = z.object({
  filename: z.string().trim().min(1).max(80),
  columns: z.array(z.string().max(100)).min(1).max(FILE_LIMITS.columns),
  rows: z.array(z.array(cell).max(FILE_LIMITS.columns)).max(FILE_LIMITS.rows),
}).strict();

/** `linked` puts the links of source marks into a document. */
export function fileTools(out: TurnFiles, linked: (markdown: string) => string = (x) => x): { document: Tool<z.infer<typeof docInput>>; spreadsheet: Tool<z.infer<typeof sheetInput>> } {
  return {
    document: {
      name: "make_document",
      description: "Make a document for the user, Word (.docx) or PDF: a report, plan, letter, proposal or summary. It is sent with your reply.",
      risk: "reversible", input: docInput,
      async run({ filename, markdown, title, format }) {
        const text = linked(markdown), asked = format === "pdf" || (!format && /\.pdf$/i.test(filename)), pdf = asked && pdfHolds(text);
        const blocks = parseMarkdown(text), ext = pdf ? "pdf" : "docx", name = safeName(filename, ext);
        const heading = blocks.find((b) => b.kind === "heading") as { text?: string } | undefined, called = (title ?? heading?.text ?? name.replace(/\.\w+$/, "")).slice(0, 200);
        const made = out.add({ name, mime: MIME[ext], bytes: pdf ? toPdf(blocks, called) : toDocx(blocks, called) });
        return asked && !pdf ? `${made} Say that it is a Word file: a PDF from you can only show the letters of Western European languages.` : made;
      },
    },
    spreadsheet: {
      name: "make_spreadsheet",
      description: "Make an Excel spreadsheet (.xlsx) for the user from columns and rows: lists, comparisons, budgets, trackers. It is sent with your reply.",
      risk: "reversible", input: sheetInput,
      async run({ filename, columns, rows }) {
        const table: Table = { columns, rows: rows.map((r) => columns.map((_, i) => r[i] ?? null)) as Table["rows"] };
        const name = safeName(filename, "xlsx");
        return out.add({ name, mime: MIME.xlsx, bytes: writeXlsx(table, name.replace(/\.xlsx$/, "").slice(0, 31)) });
      },
    },
  };
}
