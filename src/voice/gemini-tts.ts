// Text to speech on Google's Gemini API (ADR-0531): the two Gemini 3.8 TTS models are "Free of charge" on the free tier
// (ai.google.dev pricing, read 2026-12-31), and a key without billing cannot be charged. Used by the public model broker,
// which already holds a Gemini key for chat, so the public number has a voice without a Cloudflare account. One live
// request with that key on 2026-12-31: HTTP 200 after 2.9 s, 4.4 s of speech as `audio/wav` (24 kHz, mono, 16 bit) in
// `steps[].content[]`. Google publishes no daily number for the free tier: a 429 is passed on and the caller writes
// instead. The free tier may keep what it is sent, so nothing of a "Private" account goes here (the broker's rule).
// Plain fetch, no SDK; the key travels in a header only.
import { ProviderFailure } from "../models/errors.ts";

export const GEMINI_TTS_MODELS = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"] as const;
export type GeminiTtsModel = (typeof GEMINI_TTS_MODELS)[number];
/** The quick one: a sentence in about three seconds, which a caller still waits for. */
export const DEFAULT_GEMINI_TTS_MODEL: GeminiTtsModel = "gemini-3.8-flash-lite-tts";
export const DEFAULT_GEMINI_VOICE = "Kore";
/** One of Google's thirty studio voices (Kore, Puck, Aoede, ...): a plain name, checked before anything is sent. */
export const isGeminiVoice = (v: string): boolean => /^[A-Z][a-z]{2,19}$/.test(v);
const URL_ = "https://generativelanguage.googleapis.com/v1beta/interactions";
/** One request carries this much text, as with the other voice (`MAX_TTS_CHARS`). */
const MAX_CHARS = 400;
/** A second of 24 kHz speech is 48,000 bytes: a sentence of 400 letters stays far below this. */
const MAX_AUDIO = 8 * 1024 * 1024;

export interface GeminiTtsOptions { apiKey: string; model?: GeminiTtsModel; voice?: string; fetch?: typeof fetch }

/** What a text costs in the pool's unit (tokens): its letters in, and about 25 audio tokens for every second said (14 letters). */
export const geminiTtsTokens = (chars: number): number => Math.ceil(chars / 4 + (chars / 14) * 25);

/** One utterance as a WAV. The address and the model list are fixed here: a request cannot choose another host or model. */
export async function geminiSpeak(o: GeminiTtsOptions, text: string, signal: AbortSignal): Promise<{ audio: Buffer; mime: "audio/wav" }> {
  const model = o.model ?? DEFAULT_GEMINI_TTS_MODEL, voice = o.voice ?? DEFAULT_GEMINI_VOICE;
  if (!GEMINI_TTS_MODELS.includes(model)) throw new ProviderFailure("gemini speech: unknown model", { status: 400 });
  if (!isGeminiVoice(voice)) throw new ProviderFailure("gemini speech: bad voice", { status: 400 });
  const input = text.replace(/\s+/g, " ").trim().slice(0, MAX_CHARS);
  if (!input) throw new ProviderFailure("gemini speech: nothing to say", { status: 400 });
  const res = await (o.fetch ?? fetch)(URL_, {
    method: "POST", headers: { "x-goog-api-key": o.apiKey, "content-type": "application/json" }, redirect: "error", signal,
    body: JSON.stringify({ model, input: [{ type: "user_input", content: [{ type: "text", text: input }] }], response_format: { type: "audio" }, generation_config: { speech_config: [{ voice }] } }),
  });
  if (!res.ok) {
    // Google's own words can repeat the key that was sent: only the status is passed on.
    await res.body?.cancel();
    const wait = Number(res.headers.get("retry-after"));
    throw new ProviderFailure(`gemini speech HTTP ${res.status}`, { status: res.status, ...(res.status === 429 && Number.isFinite(wait) && wait > 0 ? { retryAfterMs: Math.min(wait, 86_400) * 1000 } : {}) });
  }
  const body = await res.json().catch(() => undefined) as { steps?: { content?: { type?: unknown; data?: unknown }[] }[] } | undefined;
  const data = body?.steps?.flatMap((s) => s.content ?? []).find((c) => c.type === "audio" && typeof c.data === "string")?.data;
  if (typeof data !== "string" || data.length > MAX_AUDIO * 1.4) throw new ProviderFailure("gemini speech: no audio in the answer", { status: 502 });
  const audio = Buffer.from(data, "base64");
  if (audio.length < 200 || audio.subarray(0, 4).toString("latin1") !== "RIFF" || audio.subarray(8, 12).toString("latin1") !== "WAVE") throw new ProviderFailure("gemini speech: the answer is no WAV", { status: 502 });
  return { audio, mime: "audio/wav" };
}
