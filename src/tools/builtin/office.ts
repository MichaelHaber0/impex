// Documents and the calendar (ADR-0036).
// - read_document: the text of Word, Excel and PowerPoint files (they are zip archives of XML: PowerShell's .NET
//   zip reader opens them, no Office needed) and of PDFs when pdftotext or Word is available. Off Windows (the
//   server) a tiny zip reader in Node does the same, and PDFs need pdftotext.
//   A PDF without text is a scan: its pages, like a picture of paper, are read by a model that can see (src/tools/scan.ts, E-2226).
// - calendar: Michael's events from his calendar's private iCal address (Google, Outlook and Apple all give one),
//   set as IMPEX_CALENDAR_ICS. Read-only, no sign-in, no new dependency.
import fs from "node:fs";
import path from "node:path";
import { readChecked } from "../../shell/opened.ts";
import { z } from "zod";
import { addDays, clockWords, dayAt, minuteOf, momentOn, sayDue } from "../../shared/due.ts";
import { readFeed } from "../../shared/ics.ts";
import { localWhen, localZone } from "../../shared/local-time.ts";
import { officeText } from "../../shared/office-text.ts";
export { officeText, zipEntries } from "../../shared/office-text.ts";
import type { Risk, Tool } from "../registry.ts";
import type { Scans } from "../scan.ts";
import { isSensitivePath, mustBeFile, psQuote, type PcExec } from "./pc.ts";

const DOC_SCRIPT = (file: string) => `
Add-Type -AssemblyName System.IO.Compression.FileSystem
$f = ${psQuote(file)}
$ext = [IO.Path]::GetExtension($f).ToLower()
if ($ext -eq '.pdf') {
  $t = Get-Command pdftotext -ErrorAction SilentlyContinue
  if ($t) { & $t.Source -layout $f - ; exit }
  try { $w = New-Object -ComObject Word.Application; $w.Visible = $false; $d = $w.Documents.Open($f, $false, $true); $d.Content.Text; $d.Close($false); $w.Quit(); exit } catch { 'This PDF cannot be read here: install pdftotext (Xpdf tools) or Microsoft Word.'; exit 1 }
}
$z = [IO.Compression.ZipFile]::OpenRead($f)
try {
  $parts = $z.Entries | Where-Object { $_.FullName -match '^(word/document|word/header\\d*|word/footer\\d*|ppt/slides/slide\\d+|xl/sharedStrings|xl/worksheets/sheet\\d+)\\.xml$' } | Sort-Object { [int]([regex]::Match($_.FullName, '\\d+').Value + '0') }
  foreach ($e in $parts) {
    $r = New-Object IO.StreamReader($e.Open()); $x = $r.ReadToEnd(); $r.Close()
    $x = $x -replace '</w:p>|</a:p>|</row>', [Environment]::NewLine -replace '<w:tab/>|</c>', ' ' -replace '<[^>]+>', ''
    "== $($e.FullName)"; [Net.WebUtility]::HtmlDecode($x)
  }
} finally { $z.Dispose() }`;

const clipDoc = (text: string) => (text.length > 18_000 ? `${text.slice(0, 18_000)}\n[truncated]` : text || "The document has no text.");

const PICTURE = /\.(?:png|jpe?g|webp|gif|heic|heif)$/i, MAX_SCAN = 25 * 1024 * 1024;

/** read_document off Windows: Office files in Node, PDFs with pdftotext (poppler-utils). */
async function readDocHere(file: string, exec: PcExec, signal: AbortSignal): Promise<string> {
  if (/\.pdf$/i.test(file)) {
    const quoted = `'${file.replace(/'/g, `'\\''`)}'`;
    const r = await exec(
      `command -v pdftotext >/dev/null || { echo "This PDF cannot be read here: pdftotext is not installed (sudo apt install poppler-utils)." >&2; exit 3; }; pdftotext -layout -- ${quoted} -`,
      { signal, timeoutMs: 90_000 },
    );
    const text = r.stdout.replace(/\n{3,}/g, "\n\n").trim();
    if (r.code !== 0 && !text) throw new Error((r.stderr || "could not read the file").trim().slice(0, 400));
    return text;
  }
  if (fs.statSync(file).size > 50_000_000) throw new Error("That file is over 50 MB: too big to read here.");
  return officeText(readChecked(file)).replace(/\n{3,}/g, "\n\n").trim();
}

/** All the text of a Word, PowerPoint or PDF file, not only what a model is shown of it: empty when a PDF holds pictures of pages. */
export async function documentText(file: string, exec: PcExec, windows: boolean, signal: AbortSignal): Promise<string> {
  if (!windows) return readDocHere(file, exec, signal);
  const r = await exec(DOC_SCRIPT(file), { signal, timeoutMs: 90_000 });
  const text = r.stdout.replace(/\n{3,}/g, "\n\n").trim();
  if (r.code !== 0 && !text) throw new Error((r.stderr || "could not read the file").trim().slice(0, 400));
  return text;
}

/** Events of an iCalendar file: start, end, title, place. Times are kept as the calendar gives them. */
export function parseIcs(text: string): Array<{ start: Date; end?: Date; title: string; where?: string; allDay: boolean }> {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const out: Array<{ start: Date; end?: Date; title: string; where?: string; allDay: boolean }> = [];
  for (const block of unfolded.split("BEGIN:VEVENT").slice(1)) {
    const body = block.split("END:VEVENT")[0]!;
    const get = (k: string) => new RegExp(`^${k}(;[^:\\r\\n]*)?:(.*)$`, "m").exec(body);
    const toDate = (m: RegExpExecArray | null) => {
      if (!m) return undefined;
      const v = m[2]!.trim();
      const d = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v);
      if (!d) return undefined;
      const [, y, mo, da, h = "0", mi = "0", s = "0", z] = d;
      return z ? new Date(Date.UTC(+y!, +mo! - 1, +da!, +h, +mi, +s)) : new Date(+y!, +mo! - 1, +da!, +h, +mi, +s);
    };
    const start = toDate(get("DTSTART"));
    if (!start) continue;
    const end = toDate(get("DTEND"));
    const unescape = (s: string | undefined) => s?.replace(/\\n/g, " ").replace(/\\([,;\\])/g, "$1").trim();
    out.push({ start, ...(end ? { end } : {}), title: unescape(get("SUMMARY")?.[2]) || "(no title)", ...(get("LOCATION")?.[2] ? { where: unescape(get("LOCATION")![2])! } : {}), allDay: !/T/.test(get("DTSTART")![2]!) });
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function officeTools(opts: { exec?: PcExec; calendarIcs?: string; platform?: NodeJS.Platform; scans?: Scans }): Tool<any>[] {
  const tools: Tool<any>[] = [];
  if (opts.exec) {
    const exec = opts.exec;
    const windows = (opts.platform ?? process.platform) === "win32";
    const docInput = z.object({ path: z.string().min(1).max(500).describe("A .docx, .xlsx, .pptx, .pdf or picture file."), from_page: z.number().int().min(1).max(5000).optional().describe("Of a long scan: the first page to read.") }).strict();
    const readDocument: Tool<z.infer<typeof docInput>> = {
      name: "read_document",
      description: `Read the text of a Word, Excel, PowerPoint or PDF file, a scan or a photo of paper (receipt, letter, form) on this ${windows ? "PC" : "server"}. To create such files, write a script with the code tools.`,
      risk: "read_only",
      riskFor: (i): Risk => (isSensitivePath(i.path) ? "consequential" : "read_only"),
      group: "pc",
      untrustedOutput: true,
      input: docInput,
      async run(i, ctx) {
        const file = path.resolve(i.path);
        const picture = PICTURE.test(file);
        if (!picture && !/\.(docx|xlsx|pptx|pdf)$/i.test(file)) throw new Error("read_document reads .docx, .xlsx, .pptx and .pdf files and pictures; use read_file for text files.");
        mustBeFile(file, { marked: true });
        const seen = async (read: (s: Scans) => Promise<string>) => ({ text: clipDoc(await read(opts.scans!)), private: true }); // his own paper; any other file by its own mark (private-files.ts)
        const small = () => { if (fs.statSync(file).size > MAX_SCAN) throw new Error("That file is over 25 MB: too big to read as pictures here."); return readChecked(file); };
        if (picture) {
          if (!opts.scans) throw new Error("Pictures can't be read here.");
          return seen((s) => s.picture(small(), path.basename(file), ctx.signal));
        }
        /** Text there is, or its pages are pictures. */
        const orScan = (text: string) => (!text && opts.scans && /\.pdf$/i.test(file) ? seen((s) => s.pdf(small(), { signal: ctx.signal, ...(i.from_page ? { from: i.from_page } : {}) })) : clipDoc(text));
        return orScan(await documentText(file, exec, windows, ctx.signal));
      },
    };
    tools.push(readDocument);
  }
  if (opts.calendarIcs) {
    const ics = opts.calendarIcs;
    const calInput = z.object({ days: z.number().int().min(1).max(60).optional().describe("How many days ahead, from today. Default 7.") }).strict();
    const calendar: Tool<z.infer<typeof calInput>> = {
      name: "calendar",
      description: "Michael's calendar: his events from today for the next days (default 7), with times and places. Read-only.",
      risk: "read_only",
      group: "schedule",
      untrustedOutput: true, // invitations are written by other people
      privateOutput: true, // his appointments, as google_calendar_events shows them (E-1498)
      input: calInput,
      async run(i, ctx) {
        const res = await ctx.fetch(ics, { signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]) });
        if (!res.ok) throw new Error(`The calendar address answered HTTP ${res.status}.`);
        const zone = localZone(), now = ctx.now(), days = i.days ?? 7, from = momentOn(dayAt(now, zone), 0, zone);
        const { events, unsure } = readFeed(await res.text(), from, momentOn(addDays(dayAt(now, zone), days), 0, zone), zone); // with the repeating ones (#251)
        const note = unsure ? "\n(Some events could not be worked out: a rule I can't read, or too many.)" : "";
        if (!events.length) return `No events in the next ${days} days.${note}`;
        return events.slice(0, 80).map((e) => `- ${e.allDay ? `${sayDue({ day: dayAt(e.start, zone) }, now, zone)} (all day)` : `${localWhen(e.start, zone)} to ${clockWords(minuteOf(e.end, zone))}`}: ${e.title}${e.where ? ` @ ${e.where}` : ""}`).join("\n") + note;
      },
    };
    tools.push(calendar);
  }
  return tools;
}
