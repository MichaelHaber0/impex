// The call page (ADR-0176): what the server checks about what the browser sends. The page cuts speech out of the
// microphone itself (voice activity detection) and sends one utterance as a 16-bit mono PCM WAV; nothing else is accepted,
// so no converter runs for a call and a request cannot ask the server to open an arbitrary container.

export const CALL_LIMITS = {
  /** An utterance longer than this is refused (the page stops listening at 20 s). */
  maxSeconds: 25,
  /** 25 s of 16 kHz 16-bit mono, plus the header. */
  maxBytes: 25 * 16_000 * 2 + 4096,
  /** Shorter than this is a click or a cough. */
  minSeconds: 0.25,
  /** One whole turn (hear, think, answer) may take this long before the caller is told to try again. */
  turnMs: 45_000,
  /** Sentences of one reply the page asks the server to speak. */
  speakChars: 400,
} as const;

/** What the page shows before the microphone is used. Kept next to the checks so the words and the behaviour cannot drift. */
export const CALL_NOTICE =
  "When you talk, your voice is sent to IMPEX's speech service to be written down, then thrown away: no recording is kept. " +
  "The words are saved in this conversation like a typed message. IMPEX's reply is read out with a voice from your device or from IMPEX's server. " +
  "Use headphones for the best experience. Nothing is recorded while the call is on hold.";

export type Wav = { ok: true; seconds: number; sampleRate: number } | { ok: false; reason: string };

/** Accepts only RIFF/WAVE, PCM, 16-bit, mono, 8 to 48 kHz, with a data chunk that fits in the file and in the limits. */
export function checkWav(b: Buffer): Wav {
  if (b.length < 44) return { ok: false, reason: "That audio is too short." };
  if (b.length > CALL_LIMITS.maxBytes) return { ok: false, reason: "That recording is too long." };
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") return { ok: false, reason: "Audio must be a WAV." };
  let at = 12;
  let rate = 0;
  let fmtOk = false;
  while (at + 8 <= b.length) {
    const id = b.toString("ascii", at, at + 4);
    const size = b.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > b.length) return { ok: false, reason: "Audio header is damaged." };
      const format = b.readUInt16LE(body), channels = b.readUInt16LE(body + 2), bits = b.readUInt16LE(body + 14);
      rate = b.readUInt32LE(body + 4);
      if (format !== 1 || channels !== 1 || bits !== 16 || rate < 8000 || rate > 48_000) return { ok: false, reason: "Audio must be 16-bit mono." };
      fmtOk = true;
    } else if (id === "data") {
      if (!fmtOk) return { ok: false, reason: "Audio header is damaged." };
      // A streaming writer may leave the size at 0 or 0xFFFFFFFF; the bytes that are there count.
      const have = Math.min(size === 0 || size === 0xffffffff ? b.length - body : size, b.length - body);
      const seconds = have / 2 / rate;
      if (seconds < CALL_LIMITS.minSeconds) return { ok: false, reason: "That was too short to hear." };
      if (seconds > CALL_LIMITS.maxSeconds) return { ok: false, reason: "That recording is too long." };
      return { ok: true, seconds, sampleRate: rate };
    }
    at = body + size + (size % 2);
  }
  return { ok: false, reason: "Audio has no sound in it." };
}

/** The reply as it will be spoken: what is left once markdown, links and file names are taken out. */
export function spoken(reply: string, max = 700): string {
  const plain = reply
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^[\]]+)\]\([^)]{0,2000}\)/g, "$1")
    .replace(/https?:\/\/\S*[^\s.,;:!?)]/g, "a link")
    .replace(/[*_`#>~|]+/g, "")
    .replace(/^[^\S\n]*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return (end > max / 2 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + "…").trim();
}
