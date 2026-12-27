// Voice notes and pictures sent to the public assistant (ADR-0170). A voice note is written down by a speech engine the
// owner allowed (a local server on this machine, or a provider whose terms the owner reviewed for end users and, for a
// private account, one that does not train on what it gets); the words then count as the user's message. A picture
// goes to a free vision model through the $0 gate. Conversions use ffmpeg on a temporary file with a time limit and
// fixed arguments, one at a time, so a few users cannot fill the 1 GB server.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImagePart } from "../models/types.ts";
import { convert, CONVERT_LIMITS, fits, inTurn, runOnFile } from "../shared/convert.ts";
import { officeWords } from "../shared/office-text.ts";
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

export const MEDIA_LIMITS = { audioBytes: 10 * 1024 * 1024, audioSeconds: 300, imageBytes: 4 * 1024 * 1024, images: 2, textFileChars: 100_000, ...CONVERT_LIMITS };

/** Audio formats the speech engines read as they are; anything else (iPhone's .caf voice notes) is converted first. */
const SPEECH_READY = new Set(["audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/flac"]);
const VISION_READY = new Set<ImagePart["mediaType"]>(["image/png", "image/jpeg", "image/webp", "image/gif"]);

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
/** Megabytes the reading of an Office file takes at most, inside this process (measured 2026-12-27: 19; E-2244). */
const OFFICE_MB = 20;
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
  if (isOffice(a) && !fits(OFFICE_MB)) return { error: `I can't open ${name} right now. Send it again in a minute.` };
  if (isOffice(a)) { try { text = officeWords(a.bytes, OFFICE_BYTES, MEDIA_LIMITS.textFileChars); } catch { return { error: `I couldn't open ${name}: it is damaged, protected or too large.` }; } }
  else text = await pdfText(a.bytes, run);
  if (text === undefined) return { error: `I can't read PDFs right now; send ${name} as text or a picture of the page.` };
  text = text.replace(/[ \t]{3,}/g, "  ").replace(/\n{3,}/g, "\n\n").trim();
  // Only sheet or slide headings, or nothing: a scan has no text layer.
  if (!text.replace(/^== .*$/gm, "").trim()) return { error: `${name[0]!.toUpperCase()}${name.slice(1)} has no text in it that I can read (a scan?). Send a picture of the page instead.` };
  return { text: cutFile(text) };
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
