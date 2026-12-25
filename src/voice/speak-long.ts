// A whole reply as one recording (E-1221). Piper and Groq's Orpheus take at most MAX_SPEAK_CHARS a request and Voice.speak cuts the
// rest off, so a voice note lost everything after its first sentence or two. This speaks it in pieces and joins them.
import { chunk } from "./cloudflare-tts.ts";
import { MAX_SPEAK_CHARS, type Voice, VoiceError } from "./voice.ts";

/** Joins 16-bit PCM WAV files of one format; the sizes in a streamed WAV's header may be wrong, so the bytes present count. */
export function joinWav(files: Buffer[]): Buffer {
  let format: Buffer | undefined;
  const sound: Buffer[] = [];
  for (const b of files) {
    if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new VoiceError("The speech engine did not return a WAV.");
    let fmt: Buffer | undefined, data: Buffer | undefined;
    for (let at = 12; at + 8 <= b.length && !data;) {
      const id = b.toString("ascii", at, at + 4), size = b.readUInt32LE(at + 4), body = at + 8;
      if (id === "fmt ") fmt = b.subarray(body, body + 16);
      if (id === "data") data = b.subarray(body, size === 0 || size === 0xffffffff ? b.length : Math.min(b.length, body + size));
      at = body + size + (size % 2);
    }
    if (!fmt || fmt.length < 16 || !data) throw new VoiceError("The speech engine returned a damaged WAV.");
    if (format && !format.equals(fmt)) throw new VoiceError("The speech engine changed its audio format half way.");
    format = fmt;
    sound.push(data.subarray(0, data.length - (data.length % fmt.readUInt16LE(12))));
  }
  const data = Buffer.concat(sound);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "ascii"); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8, "ascii");
  head.writeUInt32LE(16, 16); format!.copy(head, 20, 0, 16); head.write("data", 36, "ascii"); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** Speaks all of `text`, however long the engine's own limit is. */
export async function speakWhole(voice: Pick<Voice, "speak" | "speechEngine">, text: string, signal?: AbortSignal): Promise<{ audio: Buffer; mime: string }> {
  const engine = voice.speechEngine(text);
  if (text.length <= MAX_SPEAK_CHARS || engine === "elevenlabs") return voice.speak(text, signal);
  const parts: { audio: Buffer; mime: string }[] = [];
  for (const piece of chunk(text, MAX_SPEAK_CHARS)) parts.push(await voice.speak(piece, signal));
  const mime = parts[0]!.mime;
  if (parts.some((p) => p.mime !== mime)) throw new VoiceError("The voice changed half way through."); // one engine ran out: the text is sent instead
  return { audio: /wav/.test(mime) ? joinWav(parts.map((p) => p.audio)) : Buffer.concat(parts.map((p) => p.audio)), mime };
}
