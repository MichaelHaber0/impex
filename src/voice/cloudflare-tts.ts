// Text to speech on Cloudflare Workers AI (ADR-0176). Free account: 10,000 Neurons a day for every Workers AI call
// together, and past that "further operations will fail with an error" (Cloudflare pricing page, read 2026-12-09), so
// the free tier cannot bill. Deepgram's Aura voices are the warm ones; MeloTTS is far cheaper per minute but Cloudflare
// marks it deprecated (date 2026-11-20), so it is only a fallback. Plain fetch, no SDK. Used by the owner's voice-note
// replies (`createVoice`) and by the public model broker, which holds the key for the public call page.
import { ProviderFailure } from "../models/errors.ts";

export type CloudflareTtsModel = "@cf/deepgram/aura-1" | "@cf/deepgram/aura-2-en" | "@cf/myshell-ai/melotts";
export const DEFAULT_TTS_MODEL: CloudflareTtsModel = "@cf/deepgram/aura-1";
export const DEFAULT_TTS_SPEAKER = "asteria";
/** Aura speakers Cloudflare lists (aura-2-en has more; an unknown name is refused before any request). */
const SPEAKER = /^[a-z]{3,12}$/;
/** One request carries this much text: a sentence or two. Longer text is spoken in pieces by the caller. */
export const MAX_TTS_CHARS = 400;

/** Neurons a text costs (Cloudflare's price table, 2026-12-09): Aura by input characters, MeloTTS by audio minute (about 14 characters a second). */
export function neurons(model: CloudflareTtsModel, chars: number): number {
  if (model === "@cf/deepgram/aura-2-en") return Math.ceil((chars / 1000) * 2727.27);
  if (model === "@cf/deepgram/aura-1") return Math.ceil((chars / 1000) * 1363.64);
  return Math.ceil((chars / 840) * 18.63);
}

export interface CloudflareTtsOptions {
  accountId: string;
  apiToken: string;
  model?: CloudflareTtsModel;
  speaker?: string;
  fetch?: typeof fetch;
}

export function isTtsModel(m: string): m is CloudflareTtsModel {
  return m === "@cf/deepgram/aura-1" || m === "@cf/deepgram/aura-2-en" || m === "@cf/myshell-ai/melotts";
}

/**
 * One utterance as MP3. The address and model are fixed here (a request cannot choose another host or model); the
 * account id is checked to be a 32-character hex id before it is put in the address.
 */
export async function cloudflareSpeak(o: CloudflareTtsOptions, text: string, signal: AbortSignal): Promise<{ audio: Buffer; mime: "audio/mpeg" }> {
  if (!/^[a-f0-9]{32}$/i.test(o.accountId)) throw new ProviderFailure("cloudflare speech: bad account id", { status: 400 });
  const model = o.model ?? DEFAULT_TTS_MODEL;
  const speaker = o.speaker ?? DEFAULT_TTS_SPEAKER;
  if (!SPEAKER.test(speaker)) throw new ProviderFailure("cloudflare speech: bad speaker", { status: 400 });
  const input = text.replace(/\s+/g, " ").trim().slice(0, MAX_TTS_CHARS);
  if (!input) throw new ProviderFailure("cloudflare speech: nothing to say", { status: 400 });
  const body = model === "@cf/myshell-ai/melotts" ? { prompt: input, lang: "en" } : { text: input, speaker, encoding: "mp3" };
  const res = await (o.fetch ?? fetch)(`https://api.cloudflare.com/client/v4/accounts/${o.accountId}/ai/run/${model}`, {
    method: "POST", headers: { authorization: `Bearer ${o.apiToken}`, "content-type": "application/json" },
    body: JSON.stringify(body), redirect: "error", signal,
  });
  if (!res.ok) { await res.body?.cancel(); throw new ProviderFailure(`cloudflare speech HTTP ${res.status}`, { status: res.status }); }
  const type = res.headers.get("content-type") ?? "";
  // MeloTTS answers JSON with the audio in base64; Aura answers the audio bytes themselves.
  if (type.includes("json")) {
    const j = await res.json() as { result?: { audio?: unknown }; audio?: unknown };
    const b64 = j.result?.audio ?? j.audio;
    if (typeof b64 !== "string" || !b64) throw new ProviderFailure("cloudflare speech: no audio in the answer", { status: 502 });
    return { audio: Buffer.from(b64, "base64"), mime: "audio/mpeg" };
  }
  const audio = Buffer.from(await res.arrayBuffer());
  if (audio.length < 200) throw new ProviderFailure("cloudflare speech: empty audio", { status: 502 });
  return { audio, mime: "audio/mpeg" };
}

/** Text in pieces of at most `max` characters, cut after a sentence end or at a space, so each goes in one request. */
export function chunk(text: string, max = MAX_TTS_CHARS - 20): string[] {
  const out: string[] = [];
  let rest = text.replace(/\s+/g, " ").trim();
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    const end = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "));
    const at = end > max / 3 ? end + 1 : window.lastIndexOf(" ") > 0 ? window.lastIndexOf(" ") : max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}
