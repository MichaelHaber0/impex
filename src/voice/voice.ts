// Speech on the server (ADR-0022): transcription with Groq's Whisper, and a spoken voice from ElevenLabs or
// Groq's Orpheus when Michael has set one up. Plain fetch, no SDK. The chat window and Telegram voice notes
// use this; when no speech service is available the window falls back to the browser's own voice.
import type { Logger } from "../shared/logger.ts";
import { chunk, cloudflareSpeak, DEFAULT_TTS_MODEL, neurons } from "./cloudflare-tts.ts";

export interface VoiceOptions {
  groqApiKey?: string;
  elevenLabsApiKey?: string;
  elevenLabsVoiceId?: string;
  localStt?: { url: string; model: string };
  /** The voice installed on this computer (Piper or Kokoro): free, unlimited, used first when present. `serveUrl` is a helper that keeps it
   * running, and it may hand the words to an online voice before its own (scripts/speak.py: Microsoft's, NVIDIA's). */
  piper?: { exe: string; model: string | (() => string); pre?: string[]; serveUrl?: string };
  /** A second local voice, for when the first one is installed but does not work (E-1224: a Kokoro folder without its model). */
  spare?: { exe: string; model: string | (() => string) };
  /** Cloudflare Workers AI speech (ADR-0176): warm Aura voices on the free 10,000 Neurons a day; past that Cloudflare refuses, it never bills. Used after Piper and ElevenLabs, before Groq's Orpheus. */
  cloudflare?: { accountId: string; apiToken: string };
  /** Words made with his private business data (E-1481): spoken only by a program on this computer or a service whose terms keep them
   * (Cloudflare, Groq: `PROVIDER_TERMS`), never by the online voice of the helper or by ElevenLabs. */
  isPrivate?: (text: string) => boolean;
  sttModel: string;
  ttsModel: string;
  ttsVoice: string;
  logger: Logger;
  fetch?: typeof globalThis.fetch;
}

export type SpeechEngine = "elevenlabs" | "groq" | "piper" | "cloudflare";

export interface Voice {
  canTranscribe(): boolean;
  /** The service that would speak (these words), if any is usable right now. */
  speechEngine(text?: string): SpeechEngine | undefined;
  /** Why server speech is unavailable although a key exists (e.g. the model's terms are not accepted). */
  speechProblem(): string | undefined;
  transcribe(audio: Buffer, mime: string, signal?: AbortSignal): Promise<string>;
  speak(text: string, signal?: AbortSignal): Promise<{ audio: Buffer; mime: string }>;
}

export class VoiceError extends Error {
  readonly status: number;
  /** The words are private and no voice here may have them: whoever speaks instead must do it on the listener's own device (E-1481). */
  readonly keepHome: boolean;
  constructor(message: string, status = 502, keepHome = false) {
    super(message);
    this.name = "VoiceError";
    this.status = status;
    this.keepHome = keepHome;
  }
}

const EXT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/flac": "flac" };
/** One request to Groq's Orpheus may carry this much text; longer text is spoken in pieces by the caller. */
export const MAX_SPEAK_CHARS = 200;
const MAX_AUDIO_BYTES = 24 * 1024 * 1024; // the transcription API's own limit is 25 MB

// What Whisper writes when it is given silence or noise. Never treat these as something Michael said.
const PHANTOM = /^\W*(thank you( very much)?( for watching)?|thanks( for watching)?|you|bye|okay|ok|\.+|subtitles by.*|subs by.*|please subscribe.*|so|um+|uh+|hmm+)\W*$/i;

/** A transcript with nothing in it but one of Whisper's usual inventions for silence. */
export function isPhantom(text: string): boolean {
  return text.trim().length < 2 || PHANTOM.test(text.trim());
}

export function createVoice(o: VoiceOptions): Voice {
  const fetchFn = o.fetch ?? globalThis.fetch;
  const scrub = (s: string) => o.logger.redact(s);
  let problem: string | undefined;

  async function fail(what: string, res: Response): Promise<never> {
    const raw = await res.text().catch(() => "");
    let message = raw.slice(0, 300);
    let code = "";
    try {
      const body = JSON.parse(raw) as { error?: { message?: string; code?: string }; detail?: { message?: string; status?: string } };
      message = body.error?.message ?? body.detail?.message ?? message;
      code = body.error?.code ?? body.detail?.status ?? "";
    } catch {
      // not JSON: use the text
    }
    if (code === "model_terms_required") problem = "The speech model's terms have not been accepted in the Groq console yet.";
    throw new VoiceError(scrub(`${what} failed: ${message || `HTTP ${res.status}`}`), res.status === 429 ? 429 : 502);
  }

  // A local voice that fails twice in a row is not used again until the next start: installed is not the same as working (E-1224).
  let localFails = 0;
  const localWorks = () => Boolean(o.piper) && localFails < 2;
  /** Speak with Piper: the text goes in on stdin, a WAV file comes out. `home`: not through the helper, which may use an online voice. */
  async function piperSpeak(text: string, signal: AbortSignal, local: NonNullable<VoiceOptions["piper"]>, home: boolean): Promise<{ audio: Buffer; mime: string }> {
    if (local.serveUrl && !home) {
      try {
        const res = await fetch(local.serveUrl, { method: "POST", body: text.replace(/\s+/g, " ").slice(0, MAX_SPEAK_CHARS), signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) });
        if (res.ok) {
          return { audio: Buffer.from(await res.arrayBuffer()), mime: res.headers.get("content-type") ?? "audio/wav" };
        }
      } catch {
        if (signal.aborted) throw new Error("aborted");
      }
    }
    const { spawn } = await import("node:child_process");
    const fsp = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const out = path.join(os.tmpdir(), `impex-say-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(local.exe, [...(local.pre ?? []), "-m", typeof local.model === "function" ? local.model() : local.model, "-f", out, "--length_scale", "1.08", "--sentence_silence", "0.25"], { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
      const stop = () => child.kill();
      signal.addEventListener("abort", stop, { once: true });
      child.on("error", reject);
      child.on("close", (code) => (signal.removeEventListener("abort", stop), code === 0 ? resolve() : reject(new Error(`piper exit code ${code}`))));
      child.stdin.end(text.replace(/\s+/g, " ").slice(0, MAX_SPEAK_CHARS), "utf8");
    });
    try {
      return { audio: await fsp.readFile(out), mime: "audio/wav" };
    } finally {
      void fsp.rm(out, { force: true });
    }
  }

  // Cloudflare rests until midnight UTC once it says no (its free Neurons are used up): the next engine then speaks.
  let cloudflareRests = 0;
  // Speech may spend 3,000 of the day's 10,000 Neurons (30%): the same free pool serves Cloudflare's chat models, and past it every Workers AI call fails until midnight UTC.
  const CF_DAILY_NEURONS = 3_000;
  let cloudflareSpent = { day: 0, neurons: 0 };
  const cloudflareReady = () => Boolean(o.cloudflare) && Date.now() >= cloudflareRests;
  const isPrivate = (text?: string) => text !== undefined && o.isPrivate?.(text) === true;
  const engine = (home = false): SpeechEngine | undefined =>
    localWorks() && !(home && o.piper!.serveUrl) ? "piper"
      : !home && o.elevenLabsApiKey && o.elevenLabsVoiceId ? "elevenlabs"
      : cloudflareReady() ? "cloudflare"
      : o.groqApiKey && !problem ? "groq"
      : o.spare || localWorks() ? "piper" : undefined;
  // Private words when a helper stands in front of the voice: the second local voice, else the voice itself without its helper. That
  // starts anew for every piece (Kokoro: about 450 MB each time), so one at a time.
  let oneShot: Promise<unknown> = Promise.resolve();
  function atHome(text: string, sig: AbortSignal): Promise<{ audio: Buffer; mime: string }> {
    if (o.spare) return piperSpeak(text, sig, o.spare, true);
    const mine = oneShot.then(() => { sig.throwIfAborted(); return piperSpeak(text, sig, o.piper!, true); });
    oneShot = mine.catch(() => {});
    return mine;
  }
  const localError = (e: unknown, home: boolean) => new VoiceError(`The local voice failed: ${e instanceof Error ? e.message : String(e)}`, 502, home);

  return {
    canTranscribe: () => Boolean(o.localStt || o.groqApiKey),
    speechEngine: (text) => engine(isPrivate(text)),
    speechProblem: () => problem,

    async transcribe(audio, mime, signal) {
      if (!o.localStt && !o.groqApiKey) throw new VoiceError("Speech-to-text needs a local Whisper endpoint or GROQ_API_KEY.", 501);
      if (audio.length === 0) return "";
      if (audio.length > MAX_AUDIO_BYTES) throw new VoiceError("That recording is too long (over 24 MB).", 413);
      const type = mime.split(";")[0]!.trim().toLowerCase();
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(audio)], { type }), `speech.${EXT[type] ?? "webm"}`);
      form.append("model", o.localStt?.model ?? o.sttModel);
      form.append("response_format", "json");
      // Spelling hints for names Whisper cannot know, and English so it never guesses another language.
      form.append("prompt", "IMPEX, Michael. Gmail, Google Drive, Google Calendar, Telegram, WhatsApp, Spotify, GitHub, Oracle, Claude, ChatGPT.");
      form.append("language", "en");
      form.append("temperature", "0");
      let res: Response;
      try {
        res = await fetchFn(o.localStt?.url ?? "https://api.groq.com/openai/v1/audio/transcriptions", {
          method: "POST",
          ...(o.localStt ? { redirect: "error" as const } : { headers: { authorization: `Bearer ${o.groqApiKey}` } }),
          body: form, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
        });
      } catch (e) {
        throw new VoiceError(scrub(`Speech-to-text request failed: ${e instanceof Error ? e.message : String(e)}`));
      }
      if (!res.ok) return fail("Speech-to-text", res);
      const text = ((await res.json()) as { text?: string }).text?.trim() ?? "";
      return isPhantom(text) ? "" : text;
    },

    async speak(text, signal) {
      const home = isPrivate(text);
      let which = engine(home);
      if (which === "cloudflare") {
        try {
          const day = Math.floor(Date.now() / 86_400_000);
          if (cloudflareSpent.day !== day) cloudflareSpent = { day, neurons: 0 };
          const pieces = chunk(text);
          const cost = neurons(DEFAULT_TTS_MODEL, pieces.join("").length);
          if (cloudflareSpent.neurons + cost > CF_DAILY_NEURONS) throw Object.assign(new Error("daily share of free Neurons used"), { status: 429 });
          cloudflareSpent.neurons += cost;
          const sig = signal ?? AbortSignal.timeout(30_000);
          const parts: Buffer[] = [];
          for (const piece of pieces) parts.push((await cloudflareSpeak({ ...o.cloudflare!, ...(o.fetch ? { fetch: o.fetch } : {}) }, piece, sig)).audio);
          return { audio: Buffer.concat(parts), mime: "audio/mpeg" };
        } catch (e) {
          const status = (e as { status?: unknown }).status;
          if (status === 429 || status === 403 || status === 402) cloudflareRests = (Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000;
          else cloudflareRests = Date.now() + 60_000; // an error: try the next engine for a minute
          which = engine(home);
        }
      }
      if (!which && home) throw new VoiceError("These words come from private data, and no voice here may have them: that takes a voice on this computer, Cloudflare's or Groq's.", 501, true);
      if (!which) throw new VoiceError(problem ?? "No speech service is set up (ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID, or GROQ_API_KEY).", 501);
      const sig = signal ?? AbortSignal.timeout(60_000);
      if (which === "piper") {
        if (home && o.piper?.serveUrl) return atHome(text, sig).catch((e: unknown) => { throw localError(e, true); });
        try {
          const out = await piperSpeak(text, sig, localWorks() ? o.piper! : o.spare!, home);
          if (localWorks()) localFails = 0;
          return out;
        } catch (e) {
          if (localWorks() && !sig.aborted) {
            // This sentence goes to the next voice at once; after a second failure in a row all of them do.
            const before = localFails; localFails = 2;
            const next = engine(home);
            if (before === 1) o.logger.warn("local_voice_broken", { detail: scrub(e instanceof Error ? e.message : String(e)).slice(0, 200), next: next ?? "none" });
            try { if (next) return await this.speak(text, sig); } finally { localFails = before + 1; }
          }
          throw localError(e, home);
        }
      }
      // A service that is at its limit costs private words nothing while a voice on this computer can still say them.
      const canHome = () => home && !sig.aborted && Boolean(o.spare || localWorks());
      let res: Response;
      try {
        res = which === "elevenlabs"
          ? await fetchFn(`https://api.elevenlabs.io/v1/text-to-speech/${o.elevenLabsVoiceId}`, {
              method: "POST",
              headers: { "xi-api-key": o.elevenLabsApiKey!, "content-type": "application/json", accept: "audio/mpeg" },
              body: JSON.stringify({ text: text.slice(0, 2500) }),
              signal: sig,
            })
          : await fetchFn("https://api.groq.com/openai/v1/audio/speech", {
              method: "POST",
              headers: { authorization: `Bearer ${o.groqApiKey}`, "content-type": "application/json" },
              body: JSON.stringify({ model: o.ttsModel, voice: o.ttsVoice, input: text.slice(0, MAX_SPEAK_CHARS), response_format: "wav" }),
              signal: sig,
            });
      } catch (e) {
        if (canHome()) return atHome(text, sig).catch((x: unknown) => { throw localError(x, true); });
        throw new VoiceError(scrub(`Speech request failed: ${e instanceof Error ? e.message : String(e)}`), 502, home);
      }
      if (!res.ok) {
        const error = await fail("Speech", res).catch((e: unknown) => e);
        if (canHome()) return atHome(text, sig).catch((x: unknown) => { throw localError(x, true); });
        if (which === "groq" && problem && engine(home) === "piper") return this.speak(text, sig); // no terms accepted: the spare voice
        throw home && error instanceof VoiceError ? new VoiceError(error.message, error.status, true) : error;
      }
      return { audio: Buffer.from(await res.arrayBuffer()), mime: which === "elevenlabs" ? "audio/mpeg" : "audio/wav" };
    },
  };
}
