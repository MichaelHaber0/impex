// Voice notes and pictures sent to the public assistant (ADR-0170). A voice note is written down by a speech engine the
// owner allowed (a local server on this machine, or a provider whose terms the owner reviewed for end users and, for a
// private account, one that does not train on what it gets); the words then count as the user's message. A picture
// goes to a free vision model through the $0 gate. Conversions use ffmpeg on a temporary file with a time limit and
// fixed arguments, one at a time, so a few users cannot fill the 1 GB server.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImagePart } from "../models/types.ts";
import { decodeXml, officeText, zipEntries } from "../shared/office-text.ts";

export interface TurnAttachment { kind: "audio" | "image" | "file"; mime: string; bytes: Buffer; name?: string }

/** How the platform writes down speech. `provider` "local" is a server on this machine; anything else is checked
 *  against the owner's provider terms before audio is sent to it. */
export interface Speech {
  provider: string;
  transcribe(audio: Buffer, mime: string, signal?: AbortSignal, o?: { private?: boolean }): Promise<string>;
  /** The provider that speaks (checked against the owner's terms like `provider`); absent: this engine does not speak. */
  speakProvider?: string;
  /** Text to audio for the call page (ADR-0176). */
  synthesize?(text: string, signal?: AbortSignal, o?: { private?: boolean }): Promise<{ audio: Buffer; mime: string }>;
}

export const MEDIA_LIMITS = { audioBytes: 10 * 1024 * 1024, audioSeconds: 300, imageBytes: 4 * 1024 * 1024, images: 2, textFileChars: 100_000, convertMs: 30_000, maxPixels: 25_000_000, convertBytes: 400 * 1024 * 1024 };
const prlimit = existsSync("/usr/bin/prlimit");

/** Audio formats the speech engines read as they are; anything else (iPhone's .caf voice notes) is converted first. */
const SPEECH_READY = new Set(["audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/flac"]);
const VISION_READY = new Set<ImagePart["mediaType"]>(["image/png", "image/jpeg", "image/webp", "image/gif"]);

// One conversion at a time; at most 4 wait, more get "couldn't open" rather than piling up in memory.
let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;
/** Runs ffmpeg on the bytes with fixed arguments; undefined when it is not installed, overloaded or fails. `space`: its address space, when the usual one is too small. */
export function convert(bytes: Buffer, out: { ext: string; args: string[]; space?: number }, run: typeof spawn = spawn): Promise<Buffer | undefined> {
  if (waiting >= 5) return Promise.resolve(undefined);
  waiting++;
  const next = chain.then(() => convertNow(bytes, out, run)).finally(() => { waiting--; });
  chain = next.catch(() => undefined);
  return next;
}

async function convertNow(bytes: Buffer, out: { ext: string; args: string[]; space?: number }, run: typeof spawn): Promise<Buffer | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "impex-media-"));
  try {
    const src = join(dir, "in");
    const dst = join(dir, `out.${out.ext}`);
    writeFileSync(src, bytes, { mode: 0o600 });
    const ok = await new Promise<boolean>((resolve) => {
      // Hardened: local file input only, one thread, at most 25 megapixels decoded (a 731 KB PNG of 16000x16000 took
      // 826 MB in review), and the child's address space capped where prlimit exists, so one upload cannot fill 1 GB.
      // -filter_threads 1 too (E-278): under the address-space cap the scale filter's extra threads sometimes failed
      // to start on a busy machine ("Resource temporarily unavailable"), turning an ordinary picture into "couldn't open".
      const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file", "-max_pixels", String(MEDIA_LIMITS.maxPixels), "-i", src, ...out.args, "-y", dst];
      const p = prlimit ? run("prlimit", [`--as=${out.space ?? MEDIA_LIMITS.convertBytes}`, "--", "ffmpeg", ...args], { stdio: "ignore", timeout: MEDIA_LIMITS.convertMs }) : run("ffmpeg", args, { stdio: "ignore", timeout: MEDIA_LIMITS.convertMs });
      p.on("error", () => resolve(false));
      p.on("close", (code) => resolve(code === 0));
    });
    return ok ? readFileSync(dst) : undefined;
  } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
}

export const toSpeechWav = (b: Buffer, run?: typeof spawn) => convert(b, { ext: "wav", args: ["-t", String(MEDIA_LIMITS.audioSeconds), "-ac", "1", "-ar", "16000", "-f", "wav"] }, run);
/** For an engine reached over the network: five minutes are 1.8 MB instead of the WAV's 9.6 MB (E-1302). AAC is built into every ffmpeg. */
const toSpeechM4a = (b: Buffer, run?: typeof spawn) => convert(b, { ext: "m4a", args: ["-t", String(MEDIA_LIMITS.audioSeconds), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "aac", "-aac_coder", "fast", "-b:a", "48k", "-f", "ipod"] }, run);
/** IMPEX's own chart drawing as a picture. The part of ffmpeg that reads SVG maps more than 400 MB of address space and crashed there; it uses 63 MB (measured 2026-12-24). */
export const toChartPng = (svg: string, run?: typeof spawn) => convert(Buffer.from(svg, "utf8"), { ext: "png", args: ["-frames:v", "1", "-f", "image2"], space: 1024 * 1024 * 1024 }, run);
export const toJpeg = (b: Buffer, run?: typeof spawn) => convert(b, { ext: "jpg", args: ["-frames:v", "1", "-vf", "scale='min(1600,iw)':-2", "-f", "image2"] }, run);

/** Time to convert one voice note and write it down, counted from when it is its turn. */
const HEAR_MS = 60_000;
// Voice notes that need converting go one at a time up to the finished text, in the order they came: a converted one is
// larger than the file the caller made room for, and `convert` turns away whoever finds five waiting (E-1302).
let converted: Promise<unknown> = Promise.resolve();

/** Speech to text, or a plain reason it could not be done. `signal` ends the wait for a turn too. */
export async function transcribe(a: TurnAttachment, speech: Speech | undefined, allowed: boolean, signal: AbortSignal, run?: typeof spawn, privateRequest = false): Promise<{ text: string } | { error: string }> {
  if (!speech || !allowed) return { error: "I can't listen to voice notes here yet. Please type the message." };
  if (a.bytes.length > MEDIA_LIMITS.audioBytes) return { error: "That voice note is too long for me (about 5 minutes is the limit)." };
  const type = a.mime.toLowerCase().split(";")[0]!.trim();
  const hear = async (audio: Buffer, mime: string): Promise<{ text: string } | { error: string }> => {
    const text = (await speech.transcribe(audio, mime, AbortSignal.any([signal, AbortSignal.timeout(HEAR_MS)]), { private: privateRequest })).trim();
    return text ? { text: text.slice(0, 8000) } : { error: "I couldn't hear any words in that voice note." };
  };
  try {
    if (SPEECH_READY.has(type)) return await hear(a.bytes, type);
    const mine = converted.then(async () => {
      signal.throwIfAborted();
      const local = speech.provider === "local"; // a server on this machine may read nothing but WAV
      const audio = await (local ? toSpeechWav : toSpeechM4a)(a.bytes, run);
      return audio ? await hear(audio, local ? "audio/wav" : "audio/mp4") : { error: "I couldn't open that voice note. Please type the message or try again." };
    });
    converted = mine.catch(() => undefined);
    // Someone who says stop, or runs out of time, does not wait for the others in front.
    return await Promise.race([mine, new Promise<never>((_, no) => signal.addEventListener("abort", () => no(signal.reason), { once: true }))]);
  } catch { return { error: "I couldn't write down that voice note right now. Please type it or try again in a minute." }; }
}

/** A picture ready for a vision model, or a plain reason it is not. */
export async function picture(a: TurnAttachment, run?: typeof spawn): Promise<ImagePart | { error: string }> {
  if (a.bytes.length > MEDIA_LIMITS.imageBytes) return { error: "That picture is too large (4 MB is the limit)." };
  const mime = a.mime.toLowerCase().split(";")[0]!.trim();
  if (VISION_READY.has(mime as ImagePart["mediaType"])) return { mediaType: mime as ImagePart["mediaType"], data: a.bytes.toString("base64") };
  const jpeg = await toJpeg(a.bytes, run); // HEIC from an iPhone
  return jpeg ? { mediaType: "image/jpeg", data: jpeg.toString("base64") } : { error: "I couldn't open that picture; send it as a JPEG or PNG." };
}

/** A plain-text file's content (as untrusted text), or undefined for any other kind of file. */
export function textFile(a: TurnAttachment): string | undefined {
  const mime = a.mime.toLowerCase();
  if (!/^text\/(plain|csv|markdown|tab-separated-values)|^application\/(json|csv)/.test(mime) && !/\.(txt|csv|md|json|tsv)$/i.test(a.name ?? "")) return undefined;
  const text = a.bytes.subarray(0, MEDIA_LIMITS.textFileChars * 4).toString("utf8");
  if (text.includes("\u0000")) return undefined;
  return cutFile(text);
}

const GOES_ON = "\n[The file goes on; only its beginning was read.]";
const cutFile = (text: string) => (text.length > MEDIA_LIMITS.textFileChars ? `${text.slice(0, MEDIA_LIMITS.textFileChars - GOES_ON.length)}${GOES_ON}` : text);

const PDF_PAGES = 40, OFFICE_BYTES = 6 * 1024 * 1024;
/**
 * The text of a PDF, Word, Excel or PowerPoint file (as untrusted text), or a plain reason it cannot be read; undefined for
 * any other kind of file. Office files are unpacked in memory up to a fixed size; a PDF goes through pdftotext with the
 * same limits as ffmpeg (ADR-0345).
 */
export async function documentText(a: TurnAttachment, run: typeof spawn = spawn): Promise<{ text: string } | { error: string } | undefined> {
  const name = a.name ? `“${a.name.slice(0, 60)}”` : "that file";
  const office = /officedocument\.(?:wordprocessingml|spreadsheetml|presentationml)/.test(a.mime) || /\.(?:docx|xlsx|pptx)$/i.test(a.name ?? "");
  const pdf = /^application\/pdf/.test(a.mime) || /\.pdf$/i.test(a.name ?? "");
  if (!office && !pdf) return undefined;
  let text: string | undefined;
  if (office) { try { text = zipEntries(a.bytes).has("xl/workbook.xml") ? sheetText(a.bytes) : officeText(a.bytes, OFFICE_BYTES); } catch { return { error: `I couldn't open ${name}: it is damaged, protected or too large.` }; } }
  else text = await pdfText(a.bytes, run);
  if (text === undefined) return { error: `I can't read PDFs right now; send ${name} as text or a picture of the page.` };
  text = text.replace(/[ \t]{3,}/g, "  ").replace(/\n{3,}/g, "\n\n").trim();
  // Only sheet or slide headings, or nothing: a scan has no text layer.
  if (!text.replace(/^== .*$/gm, "").trim()) return { error: `${name[0]!.toUpperCase()}${name.slice(1)} has no text in it that I can read (a scan?). Send a picture of the page instead.` };
  return { text: cutFile(text) };
}

/**
 * An Excel file's cells, row by row with " | " between them (most text cells hold only a number into a shared list). One
 * pass over the tags, never a lazy match up to an end tag that may be missing: a stranger's file must not hold up the line.
 */
function sheetText(bytes: Buffer): string {
  const files = zipEntries(bytes, OFFICE_BYTES);
  let left = OFFICE_BYTES;
  const tags = (name: string) => {
    const b = files.get(name)?.();
    if (b && (left -= b.length) < 0) throw new Error("too large");
    return (b?.toString("utf8") ?? "").matchAll(/<(\/?)([A-Za-z]+)\b([^<>]*)>|([^<]+)/g);
  };
  const shared: string[] = [];
  let on = false, word = "";
  for (const [, close, tag, , text] of tags("xl/sharedStrings.xml")) {
    if (tag === "si") { if (close) shared.push(decodeXml(word)); word = ""; } else if (tag === "t") on = !close; else if (text && on) word += text;
  }
  const names = [...tags("xl/workbook.xml")].filter((m) => m[2] === "sheet").map((m) => decodeXml(/\bname="([^"]*)"/.exec(m[3]!)?.[1] ?? ""));
  const out: string[] = [];
  let size = 0;
  const sheets = [...files.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]));
  for (const [i, file] of sheets.entries()) {
    out.push(`== ${names[i] || file}`);
    let row: string[] = [], type = "", col = 0;
    for (const [, close, tag, attrs = "", text] of tags(file)) {
      if (tag === "row") {
        if (!close) { row = []; col = 0; continue; }
        out.push(Array.from(row, (c) => c ?? "").join(" | "));
        if ((size += out.at(-1)!.length) > MEDIA_LIMITS.textFileChars) return out.join("\n");
      } else if (tag === "c" && !close) {
        const ref = /\br="([A-Z]{1,3})\d+"/.exec(attrs)?.[1];
        if (ref) col = Math.min(200, [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1);
        type = /\bt="(\w+)"/.exec(attrs)?.[1] ?? "";
        row[col] = "";
        if (attrs.endsWith("/")) col++;
      } else if (tag === "c") col++;
      else if (tag === "v" || tag === "t") on = !close;
      else if (text && on) row[col] = (row[col] ?? "") + (type === "s" ? shared[Number(text)] ?? "" : decodeXml(text));
    }
  }
  return out.join("\n");
}

async function pdfText(bytes: Buffer, run: typeof spawn): Promise<string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "impex-pdf-"));
  try {
    const src = join(dir, "in.pdf"), dst = join(dir, "out.txt");
    writeFileSync(src, bytes, { mode: 0o600 });
    const args = ["-layout", "-q", "-l", String(PDF_PAGES), src, dst];
    const o = { stdio: "ignore", timeout: MEDIA_LIMITS.convertMs } as const;
    const ok = await new Promise<boolean>((resolve) => {
      // --fsize too: a small PDF can hold text that unpacks to far more than the disk has.
      const p = prlimit ? run("prlimit", [`--as=${MEDIA_LIMITS.convertBytes}`, "--fsize=16777216", "--", "pdftotext", ...args], o) : run("pdftotext", args, o);
      p.on("error", () => resolve(false));
      p.on("close", (code) => resolve(code === 0));
    });
    return ok ? readFileSync(dst).subarray(0, 1024 * 1024).toString("utf8") : undefined;
  } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Speech from the server's voice as an iMessage voice note, or undefined when it cannot be made. */
export const toVoiceNote = (b: Buffer, run?: typeof spawn) => convert(b, { ext: "m4a", args: ["-t", String(MEDIA_LIMITS.audioSeconds), "-vn", "-ac", "1", "-c:a", "aac", "-aac_coder", "fast", "-b:a", "48k", "-f", "ipod"] }, run);
