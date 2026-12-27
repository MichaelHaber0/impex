// What is in a mail's attachments (E-2225, GitHub 214): PDF, Office, text, calendar invites, pictures and scans. The file is somebody
// else's: what it is is learned from its bytes, it is read in memory (a PDF by pdftotext in a small, limited run), and it is never
// opened by another program. A program is neither read nor saved.
import fs from "node:fs";
import path from "node:path";
import { inspectAttachment } from "../photon/attachments.ts";
import { documentText } from "../public/media.ts";
import { sayDue, dayAt, clockWords, minuteOf } from "../shared/due.ts";
import { htmlToText } from "../shared/html.ts";
import { readFeed } from "../shared/ics.ts";
import { localWhen, localZone } from "../shared/local-time.ts";
import { NotAttempted } from "../tools/outcome.ts";
import { isPicture, type Scans } from "../tools/scan.ts";
import type { GmailClient, MailFile } from "./gmail.ts";

/** Gmail itself takes no larger mail. */
export const MAX_MAIL_FILE = 25 * 1024 * 1024;
const MOST_TEXT = 18_000, DAY = 86_400_000;
/** What is looked at of a text, web page or calendar: far more than is shown. 25 MB of tags took 800 MB of memory, and the server has 600. */
const LOOKED_AT = 4 * 1024 * 1024;
/** What an Office file may unpack to, as for read_document. */
const OFFICE_BYTES = 64_000_000;

const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** A sender chooses the name: one line, and not a long one. */
export const plain = (s: string) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").trim().slice(0, 150) || "unnamed";
export const fileLine = (f: MailFile, i: number): string => `${i + 1}. ${plain(f.name)}${f.type ? ` (${plain(f.type)}, ${size(f.size)})` : ""}`;

/** The attachment he or the model means: "2", "#2", its name or a part of the name that fits one file only. */
export function pickFile(files: readonly MailFile[], which: string): MailFile {
  if (!files.length) throw new NotAttempted("This mail has no attachment.");
  const w = which.trim().toLowerCase(), all = `It has: ${files.map(fileLine).join("; ")}.`;
  const same = files.filter((f) => f.name.trim().toLowerCase() === w);
  if (same.length === 1) return same[0]!;
  const n = /^#?(\d{1,3})\.?$/.exec(w)?.[1];
  if (n !== undefined) { const f = files[Number(n) - 1]; if (f) return f; throw new NotAttempted(`This mail has no attachment ${n}. ${all}`); }
  const part = same.length ? same : files.filter((f) => f.name.toLowerCase().includes(w));
  if (part.length === 1) return part[0]!;
  throw new NotAttempted(part.length ? `Several attachments are called that; say the number. ${all}` : `This mail has no attachment "${plain(which)}". ${all}`);
}

export async function fetchFile(client: Pick<GmailClient, "attachment">, id: string, file: MailFile, signal: AbortSignal): Promise<Buffer> {
  if (file.size > MAX_MAIL_FILE) throw new Error(`"${plain(file.name)}" is ${size(file.size)}; ${size(MAX_MAIL_FILE)} is the most I open.`);
  return client.attachment(id, file, signal);
}

const checked = (bytes: Buffer, file: MailFile) => {
  const seen = inspectAttachment(bytes, file.name, file.type, MAX_MAIL_FILE);
  if (!seen.ok) throw new Error(`"${plain(file.name)}" was neither opened nor saved. ${seen.reason}`);
  return seen;
};
const cut = (text: string, more = false) => (more || text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT)}\n[The file goes on; only its beginning is shown.]` : text);

/** The events of an invite, in his own time: what is still to come, or else the last ones. */
function events(text: string, now: number): string {
  const zone = localZone(), { events: all, unsure } = readFeed(text, now - 400 * DAY, now + 800 * DAY, zone);
  const ahead = all.filter((e) => e.end >= now), shown = ahead.length ? ahead.slice(0, 10) : all.slice(-10);
  const lines = shown.map((e) => `- ${e.title}: ${e.allDay ? `${sayDue({ day: dayAt(e.start, zone) }, now, zone)} (all day)` : `${localWhen(e.start, zone)} to ${JSON.stringify(dayAt(e.end, zone)) === JSON.stringify(dayAt(e.start, zone)) ? clockWords(minuteOf(e.end, zone)) : localWhen(e.end, zone)}`}${e.where ? `, at ${e.where}` : ""}`);
  if (!lines.length) return `No event I can read${unsure ? " (its rule is one I don't know)" : ""}. The file says:\n${cut(text)}`;
  return `Calendar invite (times in ${zone}):\n${lines.join("\n")}${ahead.length ? "" : "\nIt is over."}${ahead.length > shown.length ? `\n(${ahead.length - shown.length} more dates)` : ""}`;
}

export async function readMailFile(bytes: Buffer, file: MailFile, o: { signal: AbortSignal; now: number; scans?: Scans }): Promise<string> {
  if (!bytes.length) throw new Error(`"${plain(file.name)}" is empty.`);
  const { kind, name, mediaType, entries } = checked(bytes, file);
  if (isPicture(kind)) {
    if (!o.scans) throw new Error("Pictures can't be read here.");
    return o.scans.picture(bytes, plain(file.name), o.signal);
  }
  if (kind === "text") {
    const more = bytes.length > LOOKED_AT, text = bytes.toString("utf8", 0, LOOKED_AT).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    if (/^\s*BEGIN:VCALENDAR/i.test(text)) return `${events(text, o.now)}${more ? "\n(Only the beginning of this calendar was read.)" : ""}`;
    return cut(/\.html?$/i.test(name) || file.type.startsWith("text/html") ? htmlToText(text, { lines: true }) : text, more);
  }
  const doc = await documentText({ kind: "file", name, mime: mediaType, bytes }, undefined, OFFICE_BYTES);
  if (doc && "text" in doc) return cut(doc.text);
  if (doc?.scan && o.scans) return o.scans.pdf(bytes, { signal: o.signal, goOn: "keep the file with save: true, then read_document with" });
  if (doc && kind === "pdf") throw new Error(doc.scan ? `"${plain(file.name)}" is a scan without text.` : `"${plain(file.name)}" could not be read: it is locked or damaged, or the PDF reader (pdftotext) is missing or busy here. With save: true it is kept, and read_document can try it.`);
  if (doc) throw new Error(doc.error);
  throw new Error(`"${plain(file.name)}" is ${kind === "zip" ? `an archive with ${entries} files` : `a file of the kind ${mediaType}`}, which I don't open. With save: true it is kept in workspace/downloads.`);
}

/** Saves the file under a name that is free, never over another one. */
export function keepFile(bytes: Buffer, file: MailFile, folder: string | undefined): string {
  if (!folder) throw new NotAttempted("There is no place here to save an attachment.");
  const { name } = checked(bytes, file), { name: stem, ext } = path.parse(name.replace(/^\.+/, "_").replace(/^(?=(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))/i, "_")); // names that Windows keeps for devices
  fs.mkdirSync(folder, { recursive: true });
  for (let n = 1; ; n++) {
    const to = path.join(folder, n === 1 ? `${stem}${ext}` : `${stem} (${n})${ext}`);
    try { fs.writeFileSync(to, bytes, { flag: "wx", mode: 0o600 }); return to; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST" || n > 999) throw e; }
  }
}
