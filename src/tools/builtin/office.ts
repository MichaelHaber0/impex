// Documents and the calendar (ADR-0036).
// - read_document: the text of Word, Excel and PowerPoint files (they are zip archives of XML: PowerShell's .NET
//   zip reader opens them, no Office needed) and of PDFs when pdftotext or Word is available. Off Windows (the
//   server) a tiny zip reader in Node does the same, and PDFs need pdftotext.
// - calendar: Michael's events from his calendar's private iCal address (Google, Outlook and Apple all give one),
//   set as IMPEX_CALENDAR_ICS. Read-only, no sign-in, no new dependency.
import fs from "node:fs";
import path from "node:path";
import { readChecked } from "../../shell/opened.ts";
import zlib from "node:zlib";
import { z } from "zod";
import type { Risk, Tool } from "../registry.ts";
import { isSensitivePath, psQuote, type PcExec } from "./pc.ts";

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

/** The files of a zip archive, each read when asked for. Enough for Office files: no encryption, no zip64. */
export function zipEntries(buf: Buffer): Map<string, () => Buffer> {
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
      if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: 64_000_000 }); // a zip bomb stops here
      throw new Error(`unsupported zip compression (${method})`);
    });
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
    const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });

/** The text of a Word, Excel or PowerPoint file, read the way the PowerShell script on the PC reads it. */
export function officeText(buf: Buffer): string {
  const order = (name: string) => Number(`${/\d+/.exec(name)?.[0] ?? ""}0`);
  return [...zipEntries(buf)]
    .filter(([name]) => /^(word\/document|word\/header\d*|word\/footer\d*|ppt\/slides\/slide\d+|xl\/sharedStrings|xl\/worksheets\/sheet\d+)\.xml$/.test(name))
    .sort(([a], [b]) => order(a) - order(b))
    .map(([name, read]) => {
      const xml = read().toString("utf8").replace(/<\/w:p>|<\/a:p>|<\/row>/g, "\n").replace(/<w:tab\/>|<\/c>/g, " ").replace(/<[^>]+>/g, "");
      return `== ${name}\n${decodeXml(xml)}`;
    })
    .join("\n");
}

const clipDoc = (text: string) => (text.length > 18_000 ? `${text.slice(0, 18_000)}\n[truncated]` : text || "The document has no text.");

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
export function officeTools(opts: { exec?: PcExec; calendarIcs?: string; platform?: NodeJS.Platform }): Tool<any>[] {
  const tools: Tool<any>[] = [];
  if (opts.exec) {
    const exec = opts.exec;
    const windows = (opts.platform ?? process.platform) === "win32";
    const docInput = z.object({ path: z.string().min(1).max(500).describe("A .docx, .xlsx, .pptx or .pdf file.") }).strict();
    const readDocument: Tool<z.infer<typeof docInput>> = {
      name: "read_document",
      description: `Read the text of a Word, Excel, PowerPoint or PDF file on this ${windows ? "PC" : "server"}. To create such files, write a script with the code tools.`,
      risk: "read_only",
      riskFor: (i): Risk => (isSensitivePath(i.path) ? "consequential" : "read_only"),
      group: "pc",
      untrustedOutput: true,
      input: docInput,
      async run(i, ctx) {
        const file = path.resolve(i.path);
        if (!/\.(docx|xlsx|pptx|pdf)$/i.test(file)) throw new Error("read_document reads .docx, .xlsx, .pptx and .pdf files; use read_file for text files.");
        if (!windows) return clipDoc(await readDocHere(file, exec, ctx.signal));
        const r = await exec(DOC_SCRIPT(file), { signal: ctx.signal, timeoutMs: 90_000 });
        const text = r.stdout.replace(/\n{3,}/g, "\n\n").trim();
        if (r.code !== 0 && !text) throw new Error((r.stderr || "could not read the file").trim().slice(0, 400));
        return clipDoc(text);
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
      input: calInput,
      async run(i, ctx) {
        const res = await ctx.fetch(ics, { signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]) });
        if (!res.ok) throw new Error(`The calendar address answered HTTP ${res.status}.`);
        const from = new Date(ctx.now());
        from.setHours(0, 0, 0, 0);
        const to = new Date(from.getTime() + (i.days ?? 7) * 86_400_000);
        const events = parseIcs(await res.text()).filter((e) => (e.end ?? e.start) >= from && e.start < to);
        if (!events.length) return `No events in the next ${i.days ?? 7} days.`;
        const fmt = (d: Date) => d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        return events.slice(0, 80).map((e) => `- ${e.allDay ? `${e.start.toDateString()} (all day)` : fmt(e.start)}: ${e.title}${e.where ? ` @ ${e.where}` : ""}`).join("\n");
      },
    };
    tools.push(calendar);
  }
  return tools;
}
