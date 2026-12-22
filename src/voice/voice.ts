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
  /** Piper, the open-source voice that runs on this PC (data/piper): free, unlimited, nothing leaves the computer. Used first when present. */
  piper?: { exe: string; model: string | (() => string); pre?: string[]; serveUrl?: string };
  /** A second local voice, for when the first one is installed but does not work (E-1224: a Kokoro folder without its model). */
  spare?: { exe: string; model: string | (() => string) };
  /** Cloudflare Workers AI speech (ADR-0176): warm Aura voices on the free 10,000 Neurons a day; past that Cloudflare refuses, it never bills. Used after Piper and ElevenLabs, before Groq's Orpheus. */
  cloudflare?: { accountId: string; apiToken: string };
  sttModel: string;
  ttsModel: string;
  ttsVoice: string;
  logger: Logger;
  fetch?: typeof globalThis.fetch;
}

export type SpeechEngine = "elevenlabs" | "groq" | "piper" | "cloudflare";

export interface Voice {
  canTranscribe(): boolean;
  /** The service that would speak, if any is usable right now. */
  speechEngine(): SpeechEngine | undefined;
  /** Why server speech is unavailable although a key exists (e.g. the model's terms are not accepted). */
  speechProblem(): string | undefined;
  transcribe(audio: Buffer, mime: string, signal?: AbortSignal): Promise<string>;
  speak(text: string, signal?: AbortSignal): Promise<{ audio: Buffer; mime: string }>;
}

export class VoiceError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "VoiceError";
    this.status = status;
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
  /** Speak with Piper: the text goes in on stdin, a WAV file comes out. */
  let lastMime = "audio/wav";
  async function piperSpeak(text: string, signal: AbortSignal, local: NonNullable<VoiceOptions["piper"]>): Promise<Buffer> {
    lastMime = "audio/wav";
    if (local.serveUrl) {
      try {
        const res = await fetch(local.serveUrl, { method: "POST", body: text.replace(/\s+/g, " ").slice(0, MAX_SPEAK_CHARS), signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) });
        if (res.ok) {
          lastMime = res.headers.get("content-type") ?? "audio/wav";
          return Buffer.from(await res.arrayBuffer());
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
      return await fsp.readFile(out);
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
  const engine = (): SpeechEngine | undefined => (localWorks() ? "piper" : o.elevenLabsApiKey && o.elevenLabsVoiceId ? "elevenlabs" : cloudflareReady() ? "cloudflare" : o.groqApiKey && !problem ? "groq" : o.spare ? "piper" : undefined);

  return {
    canTranscribe: () => Boolean(o.localStt || o.groqApiKey),
    speechEngine: engine,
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
      let which = engine();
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
          which = engine();
        }
      }
      if (!which) throw new VoiceError(problem ?? "No speech service is set up (ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID, or GROQ_API_KEY).", 501);
      const sig = signal ?? AbortSignal.timeout(60_000);
      if (which === "piper") {
        try {
          const audio = await piperSpeak(text, sig, localWorks() ? o.piper! : o.spare!);
          if (localWorks()) localFails = 0;
          return { audio, mime: lastMime };
        } catch (e) {
          if (localWorks() && !sig.aborted) {
            // This sentence goes to the next voice at once; after a second failure in a row all of them do.
            const before = localFails; localFails = 2;
            const next = engine();
            if (before === 1) o.logger.warn("local_voice_broken", { detail: scrub(e instanceof Error ? e.message : String(e)).slice(0, 200), next: next ?? "none" });
            try { if (next) return await this.speak(text, sig); } finally { localFails = before + 1; }
          }
          throw new VoiceError(`The local voice failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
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
        throw new VoiceError(scrub(`Speech request failed: ${e instanceof Error ? e.message : String(e)}`));
      }
      if (!res.ok) {
        const error = await fail("Speech", res).catch((e: unknown) => e);
        if (which === "groq" && problem && engine() === "piper") return this.speak(text, sig); // no terms accepted: the spare voice
        throw error;
      }
      return { audio: Buffer.from(await res.arrayBuffer()), mime: which === "elevenlabs" ? "audio/mpeg" : "audio/wav" };
    },
  };
}
