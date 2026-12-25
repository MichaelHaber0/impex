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
import { decodeXml, officeText, xmlPieces, zipEntries } from "../shared/office-text.ts";
import { checkWav } from "./call.ts";

/** `shared`: a sound file passed on, not a voice note the person just spoke: what is said in it is somebody's, like a file's text (E-1511). */
export interface TurnAttachment { kind: "audio" | "image" | "file"; mime: string; bytes: Buffer; name?: string; shared?: boolean }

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

export const MEDIA_LIMITS = { audioBytes: 10 * 1024 * 1024, audioSeconds: 300, imageBytes: 4 * 1024 * 1024, images: 2, textFileChars: 100_000, convertMs: 30_000, maxPixels: 25_000_000,
  /** Megabytes for a program that opens a stranger's file: the most it may have, as prlimit counts it (ffmpeg's libraries alone are 53), and what an ordinary file really uses (measured 2026-12-22). */
  pdf: [24, 12], voice: [80, 14], picture: [96, 58] } as const;
const [prlimit, choom] = ["prlimit", "choom"].map((name) => existsSync(`/usr/bin/${name}`));

/** Audio formats the speech engines read as they are; anything else (iPhone's .caf voice notes) is converted first. */
const SPEECH_READY = new Set(["audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/flac"]);
const VISION_READY = new Set<ImagePart["mediaType"]>(["image/png", "image/jpeg", "image/webp", "image/gif"]);

// One program at a time, whether for a picture, a voice note or a PDF (E-1501): two would not fit beside the line in its 180 MB. At most
// 4 wait, more get "couldn't open" rather than piling up in memory.
let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;
function inTurn<T>(work: () => Promise<T | undefined>): Promise<T | undefined> {
  if (waiting >= 5) return Promise.resolve(undefined);
  waiting++;
  const next = chain.then(work).finally(() => { waiting--; });
  chain = next.catch(() => undefined);
  return next;
}

/**
 * Whether a program that uses `mb` fits beside this service in the memory both may have together (systemd's MemoryMax); true where
 * that is not known. When it runs out, the kernel ends a program or the line itself, and systemd may stop the service for either (E-1502).
 */
function fits(mb: number): boolean {
  try {
    const may = process.constrainedMemory(), own = Number(/^RssAnon:\s+(\d+)/m.exec(readFileSync("/proc/self/status", "utf8"))![1]) * 1024;
    return !may || own + (mb + 4) * 1024 * 1024 <= may; // 4: what the kernel itself keeps for them
  } catch { return true; }
}

/** Named at the start: without these settings the C library keeps what the program has given back, and a few files fill a small service (E-1502). */
export const memoryWarnings = (env: Record<string, string | undefined>, may = process.constrainedMemory()): string[] =>
  may > 0 && may < 300 * 1024 * 1024 && !env.MALLOC_ARENA_MAX ? ["This service has little memory and runs without the settings of deploy/impex-public-memory.conf: a few files at once can end it. Install that file for its unit."] : [];

/**
 * Runs a program that opens a stranger's file (E-1501). It has the memory ordinary files need and no more (a prepared PDF of 74 KB
 * took 380 MB and ended the line for everybody); should memory run out all the same, it goes and the line stays; it is ended
 * for good when its time is over; and it is told nothing of this service's environment, which holds keys.
 */
async function runOnFile(program: "ffmpeg" | "pdftotext", args: string[], [data, used]: readonly [number, number], run: typeof spawn): Promise<boolean> {
  if (!fits(used)) return false;
  // --data counts what the program writes to; --as, used before, also counted what its threads only reserve, so an ordinary file
  // could fail on a busy machine. Small stacks: each thread's counts in full. --fsize: a small file can unpack to more than the disk has.
  const command = [...(choom ? ["choom", "-n", "1000", "--"] : []), ...(prlimit ? ["prlimit", `--data=${data * 1024 * 1024}`, "--stack=1048576", "--fsize=16777216", "--"] : []), program, ...args];
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(?:PATH|TMPDIR|TMP|TEMP|LANG|LC_\w+|SYSTEMROOT|PATHEXT)$/i.test(k)));
  return await new Promise((resolve) => {
    const p = run(command[0]!, command.slice(1), { stdio: "ignore", timeout: MEDIA_LIMITS.convertMs, killSignal: "SIGKILL", env });
    p.on("error", () => resolve(false));
    p.on("close", (code) => resolve(code === 0));
  });
}

/** Runs ffmpeg on the bytes with fixed arguments; undefined when it is not installed, overloaded or fails. */
export function convert(bytes: Buffer, out: { ext: "wav" | "m4a" | "jpg"; args: string[] }, run: typeof spawn = spawn): Promise<Buffer | undefined> {
  return inTurn(async () => {
    const dir = mkdtempSync(join(tmpdir(), "impex-media-"));
    try {
      const src = join(dir, "in");
      const dst = join(dir, `out.${out.ext}`);
      writeFileSync(src, bytes, { mode: 0o600 });
      // Hardened: local file input only, one thread, at most 25 megapixels decoded (a 731 KB PNG of 16000x16000 took 826 MB in review).
      // -filter_threads 1 too (E-278): under a memory cap the scale filter's extra threads sometimes failed to start on a
      // busy machine ("Resource temporarily unavailable"), turning an ordinary picture into "couldn't open".
      const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file", "-max_pixels", String(MEDIA_LIMITS.maxPixels), "-i", src, ...out.args, "-y", dst];
      return await runOnFile("ffmpeg", args, out.ext === "jpg" ? MEDIA_LIMITS.picture : MEDIA_LIMITS.voice, run) ? readFileSync(dst) : undefined;
    } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

export const toSpeechWav = (b: Buffer, run?: typeof spawn) => convert(b, { ext: "wav", args: ["-t", String(MEDIA_LIMITS.audioSeconds), "-ac", "1", "-ar", "16000", "-f", "wav"] }, run);
/** For an engine reached over the network: five minutes are 1.8 MB instead of the WAV's 9.6 MB (E-1302). AAC is built into every ffmpeg. */
const toSpeechM4a = (b: Buffer, run?: typeof spawn) => convert(b, { ext: "m4a", args: ["-t", String(MEDIA_LIMITS.audioSeconds), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "aac", "-aac_coder", "fast", "-b:a", "48k", "-f", "ipod"] }, run);
export const toJpeg = (b: Buffer, run?: typeof spawn) => convert(b, { ext: "jpg", args: ["-frames:v", "1", "-vf", "scale='min(1600,iw)':-2", "-f", "image2"] }, run);

/** How long the sound in our own ffmpeg's M4A is, from its header; undefined when that is not where it should be. */
const m4aSeconds = (b: Buffer) => { const at = b.indexOf("mvhd"); return at < 0 || at + 24 > b.length ? undefined : b.readUInt32BE(at + 20) / Math.max(1, b.readUInt32BE(at + 16)); };
/** Time to convert one voice note and write it down, counted from when it is its turn. */
const HEAR_MS = 60_000;
// Voice notes that need converting go one at a time up to the finished text, in the order they came: a converted one is
// larger than the file the caller made room for, and `convert` turns away whoever finds five waiting (E-1302).
let converted: Promise<unknown> = Promise.resolve();

/**
 * Speech to text, or a plain reason it could not be done. `signal` ends the wait for a turn too. `take` is asked for the seconds
 * before they are sent: a text says why there is no room for them (`spent`), a function gives them back. `cut`: only the first
 * five minutes were heard.
 */
export async function transcribe(a: TurnAttachment, speech: Speech | undefined, allowed: boolean, signal: AbortSignal, run?: typeof spawn, privateRequest = false, take: (seconds: number) => (() => void) | string = () => () => {}): Promise<{ text: string; cut?: true } | { error: string; spent?: true }> {
  if (!speech || !allowed) return { error: "I can't listen to voice notes here yet. Please type the message." };
  if (a.bytes.length > MEDIA_LIMITS.audioBytes) return { error: "That voice note is too long for me (about 5 minutes is the limit)." };
  const type = a.mime.toLowerCase().split(";")[0]!.trim();
  const hear = async (audio: Buffer, mime: string, seconds: number | undefined): Promise<{ text: string; cut?: true } | { error: string; spent?: true }> => {
    const back = take(seconds ?? MEDIA_LIMITS.audioSeconds);
    if (typeof back === "string") return { error: back, spent: true };
    const until = AbortSignal.any([signal, AbortSignal.timeout(HEAR_MS)]);
    let text: string;
    // What was sent and then given up on may have been written down all the same: only a refusal costs nothing.
    try { text = (await speech.transcribe(audio, mime, until, { private: privateRequest })).trim(); } catch (e) { if (!until.aborted) back(); throw e; }
    return text ? { text: text.slice(0, 8000), ...(seconds && seconds >= MEDIA_LIMITS.audioSeconds - 1 ? { cut: true } : {}) } : { error: "I couldn't hear any words in that voice note." };
  };
  try {
    const local = speech.provider === "local"; // a server on this machine may read nothing but WAV
    const said = /wav$/.test(type) ? checkWav(a.bytes) : undefined; // a sentence from a call page
    // Only its length is known. Any other recording goes through ffmpeg, which ends it after five minutes: 20 KB can hold two
    // hours, and that is all the speech the free service writes down in a day, for everybody together (E-1512).
    if (said?.ok || (local && SPEECH_READY.has(type))) return await hear(a.bytes, type, said?.ok ? said.seconds : undefined);
    const mine = converted.then(async () => {
      signal.throwIfAborted();
      const audio = await (local ? toSpeechWav : toSpeechM4a)(a.bytes, run);
      return audio ? await hear(audio, local ? "audio/wav" : "audio/mp4", local ? (audio.length - 44) / 32_000 : m4aSeconds(audio)) : { error: "I couldn't open that voice note. Please type the message or try again." };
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
const isOffice = (a: TurnAttachment) => /officedocument\.(?:wordprocessingml|spreadsheetml|presentationml)/.test(a.mime) || /\.(?:docx|xlsx|pptx)$/i.test(a.name ?? "");
/** A file that has to be opened by `documentText`: each costs the server work, so an account has a number of them a day. */
export const isDocument = (a: TurnAttachment) => isOffice(a) || /^application\/pdf/.test(a.mime) || /\.pdf$/i.test(a.name ?? "");
/**
 * The text of a PDF, Word, Excel or PowerPoint file (as untrusted text), or a plain reason it cannot be read; undefined for
 * any other kind of file. Office files are unpacked in memory up to a fixed size; a PDF goes through pdftotext, in the same
 * queue as ffmpeg (ADR-0345).
 */
export async function documentText(a: TurnAttachment, run: typeof spawn = spawn): Promise<{ text: string } | { error: string } | undefined> {
  const name = a.name ? `“${a.name.slice(0, 60)}”` : "that file";
  if (!isDocument(a)) return undefined;
  let text: string | undefined;
  if (isOffice(a)) { try { text = zipEntries(a.bytes).has("xl/workbook.xml") ? sheetText(a.bytes) : officeText(a.bytes, OFFICE_BYTES); } catch { return { error: `I couldn't open ${name}: it is damaged, protected or too large.` }; } }
  else text = await pdfText(a.bytes, run);
  if (text === undefined) return { error: `I can't read PDFs right now; send ${name} as text or a picture of the page.` };
  text = text.replace(/[ \t]{3,}/g, "  ").replace(/\n{3,}/g, "\n\n").trim();
  // Only sheet or slide headings, or nothing: a scan has no text layer.
  if (!text.replace(/^== .*$/gm, "").trim()) return { error: `${name[0]!.toUpperCase()}${name.slice(1)} has no text in it that I can read (a scan?). Send a picture of the page instead.` };
  return { text: cutFile(text) };
}

/**
 * An Excel file's cells, row by row with " | " between them, as far as a message can carry them. Most text cells hold only a
 * number into a list of shared words: only the words those cells name are kept, however long the list is. A stranger's file
 * must not hold up the line or use up its memory (E-1500).
 */
function sheetText(bytes: Buffer): string {
  const files = zipEntries(bytes, OFFICE_BYTES), most = MEDIA_LIMITS.textFileChars, lastCol = 200;
  let left = OFFICE_BYTES;
  const pieces = (name: string) => {
    const b = files.get(name)?.();
    if (b && (left -= b.length) < 0) throw new Error("too large");
    return xmlPieces(b?.toString("utf8") ?? "");
  };
  /** "row", "/row" or "c", whatever else the tag says; `<c/>` is a "c" too. */
  const kindOf = (tag: string) => { const end = tag.search(/\s|\/$/); return end < 0 ? tag : tag.slice(0, end); };
  const sheets = [...files.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]));
  const names: string[] = [];
  for (const [, tag] of pieces("xl/workbook.xml")) {
    if (names.length >= sheets.length) break;
    if (kindOf(tag) === "sheet") names.push(decodeXml(/\bname="([^"]*)"/.exec(tag)?.[1] ?? "", 100));
  }
  const rows: (string | number)[][] = [];
  const wanted = new Set<number>();
  let room: number = most;
  for (const [i, file] of sheets.entries()) {
    if (room <= 0) break;
    rows.push([`== ${names[i] || file}`]);
    let row: (string | number)[] = [], type = "", col = 0, on = false;
    for (const [text, tag] of pieces(file)) {
      if (on && text && type === "s") wanted.add(row[col] = Number(text));
      else if (on && text) { const words = decodeXml(text, room); row[col] = `${row[col] ?? ""}${words}`; room -= words.length; }
      const kind = kindOf(tag), empty = tag.endsWith("/");
      if (kind === "/row" || room <= 0) { rows.push(row); if ((room -= 1) <= 0) break; }
      else if (kind === "row") { row = []; col = 0; }
      else if (kind === "c") {
        const ref = /\br="([A-Z]{1,3})\d+"/.exec(tag)?.[1];
        if (ref) col = Math.min(lastCol, [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1);
        type = /\bt="(\w+)"/.exec(tag)?.[1] ?? "";
        row[col] = "";
      }
      if (kind === "/c" || (kind === "c" && empty)) { col = Math.min(lastCol, col + 1); room -= 3; }
      else if (kind === "v" || kind === "t" || kind === "/v" || kind === "/t") on = kind[0] !== "/" && !empty;
    }
  }
  const words = new Map<number, string>(), last = Math.max(...[...wanted].filter(Number.isFinite), -1);
  let n = 0, on = false;
  if (last >= 0) for (const [text, tag] of pieces("xl/sharedStrings.xml")) {
    const word = words.get(n) ?? "";
    if (on && wanted.has(n) && word.length < most) words.set(n, word + decodeXml(text, most - word.length));
    const kind = kindOf(tag), empty = tag.endsWith("/");
    if (kind === "t" || kind === "/t") on = kind === "t" && !empty;
    else if ((kind === "/si" || (kind === "si" && empty)) && ++n > last) break;
  }
  let out = "";
  // Two hundred cells may name the same long word: a row is written only as far as it is shown (E-1753).
  for (const [i, row] of rows.entries()) {
    if (i) out += "\n";
    for (let c = 0; c < row.length && out.length <= most; c++) { const cell = row[c]; out += (c ? " | " : "") + (typeof cell === "number" ? words.get(cell) ?? "" : cell ?? ""); }
    if (out.length > most) break;
  }
  return out;
}

const pdfText = (bytes: Buffer, run: typeof spawn): Promise<string | undefined> => inTurn(async () => {
  const dir = mkdtempSync(join(tmpdir(), "impex-pdf-"));
  try {
    const src = join(dir, "in.pdf"), dst = join(dir, "out.txt");
    writeFileSync(src, bytes, { mode: 0o600 });
    return await runOnFile("pdftotext", ["-layout", "-q", "-l", String(PDF_PAGES), src, dst], MEDIA_LIMITS.pdf, run) ? readFileSync(dst).subarray(0, 1024 * 1024).toString("utf8") : undefined;
  } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** Speech from the server's voice as an iMessage voice note, or undefined when it cannot be made. */
export const toVoiceNote = (b: Buffer, run?: typeof spawn) => convert(b, { ext: "m4a", args: ["-t", String(MEDIA_LIMITS.audioSeconds), "-vn", "-ac", "1", "-c:a", "aac", "-aac_coder", "fast", "-b:a", "48k", "-f", "ipod"] }, run);
