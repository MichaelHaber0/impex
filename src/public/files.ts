// Files a public turn hands back to the user (ADR-0170): a Word or PDF report or an Excel sheet built in memory from what the
// model wrote. Nothing is written to disk and nothing leaves except to the user's own chat (the channel sends them);
// only a one-line note of each file goes into the conversation's history.
import { z } from "zod";
import { parseMarkdown, toDocx } from "../tools/builtin/docs.ts";
import { writeXlsx, type Table } from "../tools/builtin/data.ts";
import { pdfHolds, toPdf } from "../tools/builtin/pdf.ts";
import type { Tool } from "../tools/registry.ts";

/** `text`: what it was made from. It stays with the chat, so that the file can be changed later (E-1629). */
export interface TurnFile { name: string; mime: string; bytes: Buffer; text?: string }
export const FILE_LIMITS = { perTurn: 3, totalBytes: 5 * 1024 * 1024, markdownChars: 60_000, rows: 5_000, columns: 40 };

export const MIME = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

/** What a name that is cut off must not end in: "30 min dog walk and". */
const LOOSE_END = / (?:(?:and|or|then|but|the|an?|to|for|of|in|on|at|by|with|from|as|it|its|that|put|my|your|me|please) )*(?:and|or|then|but|the|an?|to|for|of|in|on|at|by|with|from|as|it|its|that|put|my|your|me|please)$/i;
/** A safe file name: letters, digits, space, dot, dash, underscore; no path; the given extension. */
export function safeName(raw: string, ext: keyof typeof MIME | "csv"): string {
  const base = raw.normalize("NFKC").replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\.+/g, ".").replace(/^[\s.]+|[\s.]+$/g, "").replace(/\s+/g, " ").replace(/^(.{20,60}) .*$/u, (all, cut: string) => all.length > 60 ? cut.replace(LOOSE_END, "") : all).slice(0, 60).trim();
  return `${base || "IMPEX"}.${ext}`;
}

export class TurnFiles {
  readonly files: TurnFile[] = [];
  /** The text of the files the user sent with this message. */
  readonly sent: readonly { name: string; text: string; whole?: boolean }[];
  private bytes = 0;
  constructor(sent: readonly { name: string; text: string; whole?: boolean }[] = []) { this.sent = sent; }
  add(f: TurnFile): string {
    // Made again under its name, with something changed: the newer one goes (E-1629).
    const at = this.files.findIndex((x) => x.name === f.name), before = this.files[at]?.bytes.length ?? 0;
    if (at < 0 && this.files.length >= FILE_LIMITS.perTurn) throw new Error(`At most ${FILE_LIMITS.perTurn} files per message.`);
    if (this.bytes - before + f.bytes.length > FILE_LIMITS.totalBytes) throw new Error("These files are too large to send in one message.");
    if (at < 0) this.files.push(f); else this.files[at] = f;
    this.bytes += f.bytes.length - before;
    return `Made ${f.name} (${Math.max(1, Math.round(f.bytes.length / 1024))} KB)${at < 0 ? "" : " in place of the one before"}. It goes to the user with your reply; do not paste its content again.`;
  }
}

export type FileKind = keyof typeof MIME;
const FILE_WORD = /(?<!\b(?:this|that|these|those|my|your|attached|uploaded) (?:\w+ )?)\b(?:(pdf)|(spreadsheet|excel|xlsx)|word (?:doc\w*|file)|docx|as an? (?:file|document))s?\b(?! (?:(?:i|we) (?:just |have )?(?:sent|attached|uploaded|gave|shared)|(?:reader|editor|viewer|converter|app|software|tool|course|class|lesson|formula|function|skill|tip|tutorial|certificat|job)))/i;
/** The kind of file these words ask for; a file the person sent, or "the best Excel course", is no wish. */
export function fileWish(words: string): FileKind | undefined {
  const m = FILE_WORD.exec(words);
  return m ? (m[1] ? "pdf" : m[2] ? "xlsx" : "docx") : undefined;
}

const WANTED = /\b(?:send|make|create|write|put|give|get|export|save|turn|convert|generate|build|produce|prepare|draft|compile|want|need|as|in|into|to)\b/i;
const ASKED_ABOUT = /\b(?:how (?:do|does|can|could|would|should|to)|why|where (?:do|does|can|to)|what (?:is|are|does)|can i|could i|may i|is there an?|way to|explain|difference)\b[^,;]*$/i;
/**
 * The file a chat message asks IMPEX for, which it then makes itself when no model did (E-1626). Narrower than fileWish, which
 * reads what a job is for: "how do I merge two PDFs" is a question about files, and a pasted job ad names one too.
 */
export function asksForFile(words: string): FileKind | undefined {
  if (words.length > 600) return undefined;
  for (const part of words.split(/(?<=[.?!])\s+|\n+/)) for (const m of part.matchAll(new RegExp(FILE_WORD, "gi"))) {
    const upTo = part.slice(0, m.index + m[0].length);
    if (WANTED.test(upTo) && !ASKED_ABOUT.test(upTo)) return fileWish(part);
  }
  return undefined;
}

function documentOf(markdown: string, pdf: boolean, filename: string, title?: string): TurnFile {
  const ext = pdf && pdfHolds(markdown) ? "pdf" : "docx", name = safeName(filename, ext), blocks = parseMarkdown(markdown);
  const heading = blocks.find((b) => b.kind === "heading") as { text?: string } | undefined, called = (title ?? heading?.text ?? name.replace(/\.\w+$/, "")).slice(0, 200);
  return { name, mime: MIME[ext], bytes: ext === "pdf" ? toPdf(blocks, called) : toDocx(blocks, called), text: markdown };
}
const rowOf = (cells: readonly unknown[]) => `| ${cells.map((c) => String(c ?? "").replaceAll("|", "/").replace(/\s+/g, " ")).join(" | ")} |`;
export function sheetOf(table: Table, filename: string): TurnFile {
  const name = safeName(filename, "xlsx");
  return { name, mime: MIME.xlsx, bytes: writeXlsx(table, name.replace(/\.xlsx$/, "").slice(0, 31)), text: [rowOf(table.columns), `|${"-|".repeat(table.columns.length)}`, ...table.rows.map(rowOf)].join("\n") };
}

/** What the model is told when it answered an order for a file with words only (E-2017). What was made decides, not how the answer sounds. */
export const makeItNow = (kind: FileKind): string => `[IMPEX check, not from the user] No file is attached to your reply, though they ask for one. Call ${kind === "xlsx" ? "make_spreadsheet" : "make_document"} now with everything that belongs in it, then answer in one sentence. How it looks (columns, order, headings, name) is yours to decide: never ask about that. If you lack a fact that belongs in it, ask for that in one question; if they did not ask for a file, send your answer again. Do not mention this check.`;

/** A finished text as the file that was asked for, made without a model (E-1617). A text without a table is no spreadsheet: undefined. */
export function fileFrom(markdown: string, kind: FileKind, called: string): TurnFile | undefined {
  const blocks = parseMarkdown(markdown), title = blocks.find((b) => b.kind === "heading")?.text.replace(/\*\*|`/g, "") ?? "", name = title.length > 3 ? title : called;
  if (kind !== "xlsx") return documentOf(markdown, kind === "pdf", name);
  const tables = blocks.flatMap((b) => b.kind === "table" && b.rows.length > 1 ? [b.rows] : []);
  const [columns, ...rows] = tables.sort((a, b) => b.length - a.length)[0] ?? [];
  const plain = (s: string) => s.replace(/\*\*|`/g, "").trim();
  return columns && sheetOf({ columns: columns.map(plain), rows: rows.map((r) => columns.map((_, i) => { const c = plain(r[i] ?? ""); return c === "" ? null : /^-?\d{1,15}(?:\.\d+)?$/.test(c) ? Number(c) : c; })) }, name);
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

/** `linked` puts the links of source marks into a document. `wish`: what they ask for, when the model names no format: a PDF came as a Word file first. */
export function fileTools(out: TurnFiles, linked: (markdown: string) => string = (x) => x, wish?: FileKind): { document: Tool<z.infer<typeof docInput>>; spreadsheet: Tool<z.infer<typeof sheetInput>> } {
  return {
    document: {
      name: "make_document",
      description: "Make a document for the user, Word (.docx) or PDF: a report, plan, letter, proposal or summary. It is sent with your reply.",
      risk: "reversible", input: docInput,
      async run({ filename, markdown, title, format }) {
        const asked = format === "pdf" || (!format && (wish === "pdf" || /\.pdf$/i.test(filename))), file = documentOf(linked(markdown), asked, filename, title), made = out.add(file);
        return asked && file.mime !== MIME.pdf ? `${made} Say that it is a Word file: a PDF from you can only show the letters of Western European languages.` : made;
      },
    },
    spreadsheet: {
      name: "make_spreadsheet",
      description: "Make an Excel spreadsheet (.xlsx) for the user from columns and rows: lists, comparisons, budgets, trackers. It is sent with your reply.",
      risk: "reversible", input: sheetInput,
      async run({ filename, columns, rows }) {
        return out.add(sheetOf({ columns, rows: rows.map((r) => columns.map((_, i) => r[i] ?? null)) as Table["rows"] }, filename));
      },
    },
  };
}
