// The public service's side of the model broker (ADR-0100). The service has no network; this posts one completion
// to the broker relay on loopback and turns the broker's refusals into errors the conversation already understands
// (a 4xx other than 429 is the caller's fault and spares the provider's circuit breaker).
import { setTimeout } from "node:timers/promises";
import { ProviderFailure } from "../models/errors.ts";
import type { AdapterRequest, AdapterResult, ProviderAdapter } from "../models/types.ts";
import type { CompletionReply, CompletionRequest } from "./model-broker.ts";
import type { Speech } from "../public/media.ts";

const BROKER = "http://127.0.0.1:7711";

/** Only the fields the broker accepts: pictures (for a model that can see), no provider-native content, no flags of IMPEX's own. */
export function toBrokerRequest(req: AdapterRequest): CompletionRequest {
  return {
    provider: req.model.provider, model: req.model.id, system: req.system, maxTokens: req.maxTokens,
    messages: req.messages.map((m) => ({
      role: m.role, text: m.text,
      ...(m.toolCalls?.length ? { toolCalls: m.toolCalls.map((c) => ({ id: c.id, name: c.name, input: c.input })) } : {}),
      ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
      ...(m.isError ? { isError: true } : {}),
      ...(m.images?.length ? { images: m.images.map((i) => ({ mediaType: i.mediaType, data: i.data })) } : {}),
    })),
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } : {}),
    ...(req.patient ? { patient: true as const } : {}),
  };
}

/** Bytes of a recording turned into text at once; a multiple of 3, so that the pieces join to one valid base64 text. */
const SPEECH_SLICE = 48 * 1024;
const AUDIO_FIELD = '"audio":"';

/**
 * The JSON request for one recording, sent in small pieces: the same bytes JSON.stringify makes, without holding the
 * whole recording as text. Two 12 MB strings for one 9 MB voice note ran the 180 MB service out of memory (E-1170).
 */
function speechBody(fields: { provider: string; mime: string; private?: true }, audio: Buffer): { body: ReadableStream<Uint8Array>; length: number } {
  const { provider, mime, ...rest } = fields;
  const frame = JSON.stringify({ provider, mime, audio: "", ...rest });
  const cut = frame.indexOf(AUDIO_FIELD) + AUDIO_FIELD.length;
  const head = Buffer.from(frame.slice(0, cut)), tail = Buffer.from(frame.slice(cut));
  const size = audio.length;
  let at = -1;
  return {
    length: head.length + 4 * Math.ceil(size / 3) + tail.length,
    body: new ReadableStream<Uint8Array>({
      pull(c) {
        // The caller gives the recording's memory back when the call has ended; what is left is then not sent.
        if (audio.length !== size) { c.error(new Error("The recording is gone.")); return; }
        if (at < 0) { at = 0; c.enqueue(head); return; }
        if (at < size) { c.enqueue(Buffer.from(audio.toString("base64", at, at + SPEECH_SLICE), "latin1")); at += SPEECH_SLICE; return; }
        c.enqueue(tail);
        c.close();
      },
    }, { highWaterMark: 0 }),
  };
}

/** Busy answers waited for before a voice note is given up, when the caller's own time limit does not end it first. */
const SPEECH_TRIES = 12;

/** Voice notes written down by the broker's speech engine (ADR-0170); the broker checks the provider's terms again. */
export function brokerSpeech(o: { provider?: string; speakProvider?: string; url?: string; fetch?: typeof fetch } = {}): Speech {
  const provider = o.provider ?? "groq";
  // Cloudflare's warm voice where the owner gave the broker its token; otherwise Google's, with the key the broker has (ADR-0531).
  const speakProviders = o.speakProvider ? [o.speakProvider] : ["cloudflare", "gemini"], speakProvider = speakProviders[0]!;
  const url = `${o.url ?? BROKER}/v1/speech/transcribe`;
  const speakUrl = `${o.url ?? BROKER}/v1/speech/synthesize`;
  const fetchFn = o.fetch ?? fetch;
  return {
    provider, speakProvider, speakProviders,
    async synthesize(text, signal, opts) {
      const res = await fetchFn(speakUrl, {
        method: "POST", headers: { "content-type": "application/json" }, redirect: "error", ...(signal ? { signal } : {}),
        body: JSON.stringify({ provider: opts?.provider ?? speakProvider, text, ...(opts?.private ? { private: true } : {}) }),
      });
      const body = await res.json().catch(() => ({})) as { audio?: unknown; mime?: unknown; error?: unknown };
      if (res.status !== 200 || typeof body.audio !== "string" || typeof body.mime !== "string") throw new Error(`speech broker: ${String(body.error ?? res.status)}`);
      return { audio: Buffer.from(body.audio, "base64"), mime: body.mime };
    },
    async transcribe(audio, mime, signal, opts) {
      for (let tries = 1; ; tries++) {
        const sent = speechBody({ provider, mime, ...(opts?.private ? { private: true } : {}) }, audio);
        const res = await fetchFn(url, {
          method: "POST", headers: { "content-type": "application/json", "content-length": String(sent.length) }, redirect: "error", ...(signal ? { signal } : {}),
          body: sent.body, duplex: "half",
        });
        const body = await res.json().catch(() => ({})) as { text?: unknown; error?: unknown; retryAfterMs?: unknown };
        if (res.status === 200 && typeof body.text === "string") return body.text;
        // The broker takes two recordings at once and turns the rest away: that one is waited for, like a busy model (E-1160).
        if (res.status !== 429 || body.error !== "busy" || tries >= SPEECH_TRIES) throw new Error(`speech broker: ${String(body.error ?? res.status)}`);
        const wait = typeof body.retryAfterMs === "number" && body.retryAfterMs >= 0 ? Math.min(body.retryAfterMs, 5000) : 3000;
        await setTimeout(wait * (0.5 + Math.random() / 2), undefined, signal ? { signal } : {});
      }
    },
  };
}

export function brokerModels(o: { url?: string; fetch?: typeof fetch } = {}): (provider: string) => Pick<ProviderAdapter, "complete"> {
  const url = `${o.url ?? BROKER}/v1/model/complete`;
  const fetchFn = o.fetch ?? fetch;
  const adapter: Pick<ProviderAdapter, "complete"> = {
    async complete(req: AdapterRequest): Promise<AdapterResult> {
      let res: Response;
      try {
        res = await fetchFn(url, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(toBrokerRequest(req)),
          redirect: "error", signal: req.signal,
        });
      } catch (e) {
        throw new ProviderFailure("model broker unreachable", { transport: req.signal.aborted ? "abort" : "connection" }, { cause: e });
      }
      let body: unknown;
      try { body = await res.json(); } catch { body = {}; }
      if (res.status !== 200) {
        const b = body as { error?: string; retryAfterMs?: number };
        throw new ProviderFailure(`model broker: ${String(b.error ?? res.status)}`, { status: res.status, ...(typeof b.retryAfterMs === "number" ? { retryAfterMs: b.retryAfterMs } : {}) });
      }
      const r = body as CompletionReply;
      return { text: String(r.text ?? ""), model: String(r.model ?? req.model.id), stopReason: r.stopReason ?? "end", tokens: r.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, native: null, ...(r.toolCalls?.length ? { toolCalls: r.toolCalls } : {}) };
    },
  };
  return () => adapter;
}
