// Files a public turn hands back to the user (ADR-0170): a Word report or an Excel sheet built in memory from what the
// model wrote. Nothing is written to disk and nothing leaves except to the user's own chat (the channel sends them);
// only a one-line note of each file goes into the conversation's history.
import { z } from "zod";
import { parseMarkdown, toDocx } from "../tools/builtin/docs.ts";
import { writeXlsx, type Table } from "../tools/builtin/data.ts";
import type { Tool } from "../tools/registry.ts";

export interface TurnFile { name: string; mime: string; bytes: Buffer }
export const FILE_LIMITS = { perTurn: 3, totalBytes: 5 * 1024 * 1024, markdownChars: 60_000, rows: 5_000, columns: 40 };

export const MIME = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

/** A safe file name: letters, digits, space, dot, dash, underscore; no path; the given extension. */
export function safeName(raw: string, ext: "docx" | "xlsx"): string {
  const base = raw.normalize("NFKC").replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\.+/g, ".").replace(/^[\s.]+|[\s.]+$/g, "").replace(/\s+/g, " ").slice(0, 60).trim();
  return `${base || "IMPEX"}.${ext}`;
}

export class TurnFiles {
  readonly files: TurnFile[] = [];
  /** The text of the files the user sent with this message. */
  readonly sent: readonly { name: string; text: string }[];
  private bytes = 0;
  constructor(sent: readonly { name: string; text: string }[] = []) { this.sent = sent; }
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
}).strict();
const cell = z.union([z.string().max(2000), z.number(), z.null()]);
const sheetInput = z.object({
  filename: z.string().trim().min(1).max(80),
  columns: z.array(z.string().max(100)).min(1).max(FILE_LIMITS.columns),
  rows: z.array(z.array(cell).max(FILE_LIMITS.columns)).max(FILE_LIMITS.rows),
}).strict();

export function fileTools(out: TurnFiles): { document: Tool<z.infer<typeof docInput>>; spreadsheet: Tool<z.infer<typeof sheetInput>> } {
  return {
    document: {
      name: "make_document",
      description: "Make a Word document (.docx) for the user: a report, plan, letter, proposal or summary. It is sent with your reply.",
      risk: "reversible", input: docInput,
      async run({ filename, markdown, title }) {
        const blocks = parseMarkdown(markdown);
        const name = safeName(filename, "docx");
        const heading = blocks.find((b) => b.kind === "heading") as { text?: string } | undefined;
        return out.add({ name, mime: MIME.docx, bytes: toDocx(blocks, (title ?? heading?.text ?? name.replace(/\.docx$/, "")).slice(0, 200)) });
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
