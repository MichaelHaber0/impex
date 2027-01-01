// The model broker (ADR-0100): the only way the network-less public service reaches an AI provider. The public
// service keeps its $0 gate (src/public/model-gate.ts) and asks for one completion over the broker socket; the broker
// holds the provider keys and checks the request again on its own: the model must be priced at exactly $0 in the
// broker's own root-owned provider file, the provider's terms must be reviewed as allowing end users, the provider
// account's daily pool (kept below the provider's own allowance) must have room, and a provider that reports a billing
// problem is stopped for the rest of the day. Nothing in a request can choose a URL, a key or a price.
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { BROKER_PROVIDERS, FREE_PROVIDERS, GROQ_BASE_URL, resolveBaseUrl } from "../models/free-providers.ts";
import { parseRetryAfter, ProviderFailure } from "../models/errors.ts";
import { OpenAiCompatProvider } from "../models/providers/openai-compat.ts";
import { DEFAULT_GEMINI_VOICE, geminiSpeak, geminiTtsTokens, isGeminiVoice } from "../voice/gemini-tts.ts";
import { cloudflareSpeak, DEFAULT_TTS_MODEL, DEFAULT_TTS_SPEAKER, isTtsModel, MAX_TTS_CHARS, neurons, type CloudflareTtsModel } from "../voice/cloudflare-tts.ts";
import type { AdapterRequest, AdapterResult, ChatMessage, ProviderAdapter, ProviderId } from "../models/types.ts";
import { HEARS_A_DAY, ModelGate, type Candidate, type ProviderPolicy } from "../public/model-gate.ts";

const DAY = 86_400_000;
/** Kept below the provider account's own allowance, like the gate's pool. */
export const BROKER_SAFETY = 0.9;
export const MAX_OUTPUT = 2048;
/** Room for the answer when nobody waits: most free models think first, and what they think comes out of the same room (E-1620). */
const PATIENT_OUTPUT = 8_000;
/** The most a provider lets a model write in one request. Groq counts the room itself against its 8,000 tokens a minute, so there it stays as asked. */
const longest = (provider: string): number => (provider === "groq" ? 0 : BROKER_PROVIDERS.find((p) => p.id === provider)?.maxOutputTokens ?? 0);
export const MAX_BODY = 256 * 1024;
/** A completion with pictures (2 of at most 4 MB, base64) need a larger body (ADR-0170). */
export const MAX_MODEL_BODY = 12 * 1024 * 1024;
const IMAGE_TOKENS = 1600;

const text = (max: number) => z.string().max(max);
const toolCall = z.object({ id: text(200), name: text(100), input: z.unknown() }).strict();
const message = z.object({
  role: z.enum(["user", "assistant", "tool"]),
  text: text(20_000),
  toolCalls: z.array(toolCall).max(8).optional(),
  toolCallId: text(200).optional(),
  isError: z.boolean().optional(),
  images: z.array(z.object({ mediaType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]), data: z.string().max(5_600_000).regex(/^[A-Za-z0-9+/=]*$/) }).strict()).max(2).optional(),
}).strict();
export const completionRequest = z.object({
  provider: text(40).min(1),
  model: text(160).min(1),
  system: text(12_000),
  messages: z.array(message).min(1).max(48),
  maxTokens: z.number().int().min(1).max(MAX_OUTPUT),
  // The public chat with every ability on (mail, feedback) sends about two dozen tools; free providers take 128.
  tools: z.array(z.object({ name: text(100), description: text(2000), inputSchema: z.record(z.string(), z.unknown()) }).strict()).max(48).optional(),
  /** Nobody is waiting (a step of a background job): the model may take longer and write more than `maxTokens` (E-1617, E-1620). */
  patient: z.literal(true).optional(),
}).strict();
export type CompletionRequest = z.infer<typeof completionRequest>;

/** What the broker sends back: the reply only, never the provider's raw answer or headers. */
export interface CompletionReply {
  text: string;
  model: string;
  stopReason: AdapterResult["stopReason"];
  tokens: AdapterResult["tokens"];
  toolCalls?: AdapterResult["toolCalls"];
}

export type BrokerAnswer =
  | { status: 200; body: CompletionReply }
  | { status: 400 | 403 | 429 | 502 | 503; body: { error: "invalid" | "refused" | "not-connected" | "pool-limit" | "busy" | "stopped" | "provider"; reason?: string; retryAfterMs?: number } };

/** Daily request and token counts per provider account, in the broker's own SQLite file (survives restarts). */
export class ModelPool {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS model_pool (provider TEXT NOT NULL, day INTEGER NOT NULL, requests INTEGER NOT NULL, tokens INTEGER NOT NULL, stopped TEXT, PRIMARY KEY (provider, day));
      CREATE TABLE IF NOT EXISTS model_stops (provider TEXT PRIMARY KEY, reason TEXT NOT NULL, stopped_at INTEGER NOT NULL);`);
  }

  /** A stop that outlives the day (the owner's emergency stop): only the owner lifts it, by removing the row. */
  private halted(provider: string): string | undefined {
    const r = this.db.prepare("SELECT reason FROM model_stops WHERE provider IN ('*', ?) LIMIT 1").get(provider) as { reason: string } | undefined;
    return r?.reason;
  }

  private row(provider: string, day: number) {
    this.db.prepare("INSERT OR IGNORE INTO model_pool VALUES (?, ?, 0, 0, NULL)").run(provider, day);
    return this.db.prepare("SELECT requests, tokens, stopped FROM model_pool WHERE provider = ? AND day = ?").get(provider, day) as { requests: number; tokens: number; stopped: string | null };
  }

  /** Takes one request and `tokens` from today's pool, all or nothing. `part`: from a count of its own ("provider/part"), which costs the provider's pool nothing; a stop of the provider holds it too. */
  take(provider: string, tokens: number, pool: ProviderPolicy["pool"], now: number, part?: string): "ok" | "pool-limit" | "stopped" {
    const day = Math.floor(now / DAY), key = part ? `${provider}/${part}` : provider;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = this.row(key, day);
      if (this.row(provider, day).stopped || this.halted(provider)) { this.db.exec("COMMIT"); return "stopped"; }
      if (r.requests + 1 > Math.floor(pool.requestsPerDay * BROKER_SAFETY) || r.tokens + tokens > Math.floor(pool.tokensPerDay * BROKER_SAFETY)) {
        this.db.exec("COMMIT");
        return "pool-limit";
      }
      this.db.prepare("UPDATE model_pool SET requests = requests + 1, tokens = tokens + ? WHERE provider = ? AND day = ?").run(tokens, key, day);
      this.db.exec("COMMIT");
      return "ok";
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  /**
   * Takes a request from the provider's pool and, when the file gives the model its own allowance, from that too: one
   * all-or-nothing step, so a model that is used up for the day does not cost its provider a request (ADR-0175). The
   * model's counts live in the same table under "provider/model".
   */
  takeModel(provider: string, model: string, tokens: number, pool: ProviderPolicy["pool"], own: ProviderPolicy["pool"] | undefined, now: number): "ok" | "pool-limit" | "stopped" | "model-limit" {
    if (!own) return this.take(provider, tokens, pool, now);
    const key = `${provider}/${model}`;
    const day = Math.floor(now / DAY);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = this.row(provider, day);
      if (r.stopped || this.halted(provider)) { this.db.exec("COMMIT"); return "stopped"; }
      const m = this.row(key, day);
      if (r.requests + 1 > Math.floor(pool.requestsPerDay * BROKER_SAFETY) || r.tokens + tokens > Math.floor(pool.tokensPerDay * BROKER_SAFETY)) { this.db.exec("COMMIT"); return "pool-limit"; }
      if (m.requests + 1 > Math.floor(own.requestsPerDay * BROKER_SAFETY) || m.tokens + tokens > Math.floor(own.tokensPerDay * BROKER_SAFETY)) { this.db.exec("COMMIT"); return "model-limit"; }
      const add = this.db.prepare("UPDATE model_pool SET requests = requests + 1, tokens = tokens + ? WHERE provider = ? AND day = ?");
      add.run(tokens, provider, day);
      add.run(tokens, key, day);
      this.db.exec("COMMIT");
      return "ok";
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  /** Gives one request of a `part` back: the provider turned it away. */
  giveBack(provider: string, part: string, now: number) {
    this.db.prepare("UPDATE model_pool SET requests = MAX(0, requests - 1) WHERE provider = ? AND day = ?").run(`${provider}/${part}`, Math.floor(now / DAY));
  }

  /** Corrects the reserved tokens to what the provider reported (never below zero); `model` also corrects that model's own count. */
  adjust(provider: string, diff: number, now: number, model?: string) {
    const update = this.db.prepare("UPDATE model_pool SET tokens = MAX(0, tokens + ?) WHERE provider = ? AND day = ?");
    const day = Math.floor(now / DAY);
    update.run(diff, provider, day);
    if (model) update.run(diff, `${provider}/${model}`, day);
  }

  /** Stops a provider until the next UTC day (a billing complaint the provider reported). */
  stop(provider: string, reason: string, now: number) {
    const day = Math.floor(now / DAY);
    this.row(provider, day);
    this.db.prepare("UPDATE model_pool SET stopped = ? WHERE provider = ? AND day = ?").run(reason.slice(0, 80), provider, day);
  }

  /**
   * Stops a provider ("*": every provider, also ones whose key is added later) until the owner lifts it. The owner's
   * emergency stop must not lift itself at 00:00 UTC, like the billing firewall's own stop (billing_stops).
   */
  halt(provider: string, reason: string, now: number) {
    this.db.prepare("INSERT INTO model_stops VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(provider, reason.slice(0, 80), now);
  }

  usage(now: number): { provider: string; requests: number; tokens: number; stopped: string | null }[] {
    const rows = this.db.prepare("SELECT provider, requests, tokens, stopped FROM model_pool WHERE day = ? ORDER BY provider").all(Math.floor(now / DAY)) as { provider: string; requests: number; tokens: number; stopped: string | null }[];
    return rows.map((r) => ({ ...r, stopped: r.stopped ?? this.halted(r.provider) ?? null }));
  }
}

/**
 * The most a request to Groq may weigh: its free models take 8,000 tokens a minute, the reply (2,000) counted
 * (console.groq.com/docs/rate-limits, read 2026-12-22). A longer one is refused with 413 whatever the time of day, so
 * the adapter shortens the earlier conversation and older tool results to this first (E-1367).
 */
const GROQ_CHARS = 17_000;

/**
 * One transport per provider whose key the broker was given (IMPEX_BROKER_<KEY NAME>, e.g. IMPEX_BROKER_GROQ_API_KEY).
 * Base URLs are fixed in code; keyless endpoints are never used (no account, so no known allowance or terms).
 */
export function modelTransports(env: Record<string, string | undefined>, fetchFn?: typeof fetch): Map<string, Pick<ProviderAdapter, "complete">> {
  const out = new Map<string, Pick<ProviderAdapter, "complete">>();
  // Open endpoints are used only when the owner names them (IMPEX_BROKER_KEYLESS=kilo,horde,...): they have no account, so
  // their allowance and terms are the policy file's word, and the file still has to list them as reviewed (ADR-0175).
  const keylessOn = new Set((env.IMPEX_BROKER_KEYLESS ?? "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean));
  const add = (id: string, baseUrl: string, keyEnv: string, chars = 120_000) => {
    const apiKey = env[`IMPEX_BROKER_${keyEnv}`]?.trim();
    // Cloudflare's address names the account: the broker's own one (ADR-0160). Without it the key is not used.
    const url = apiKey ? resolveBaseUrl(baseUrl, env.IMPEX_BROKER_CLOUDFLARE_ACCOUNT_ID) : undefined;
    if (apiKey && url) out.set(id, new OpenAiCompatProvider({ baseUrl: url, apiKey, id: id as ProviderId, maxHistoryChars: chars, ...(fetchFn ? { fetch: fetchFn } : {}) }));
  };
  add("groq", GROQ_BASE_URL, "GROQ_API_KEY", GROQ_CHARS);
  for (const p of FREE_PROVIDERS) if (p.keyEnv && !p.keyless && !p.ownerOnly && p.id !== "ollama") add(p.id, p.baseUrl, p.keyEnv);
  for (const p of BROKER_PROVIDERS) {
    if (!(p.keyless || p.anonymousKey) || !keylessOn.has(p.id)) continue;
    // A token the owner got for the service (LLM7's) raises its limits; otherwise the service's own anonymous key, or none.
    const apiKey = (p.keyEnv ? env[`IMPEX_BROKER_${p.keyEnv}`]?.trim() : undefined) || p.anonymousKey;
    out.set(p.id, new OpenAiCompatProvider({ baseUrl: p.baseUrl, ...(apiKey ? { apiKey } : {}), id: p.id as ProviderId, maxHistoryChars: Math.min(120_000, p.requestChars), ...(fetchFn ? { fetch: fetchFn } : {}) }));
  }
  return out;
}

export interface ModelBrokerOptions {
  /** Re-read on every request: the broker's own root-owned copy of the reviewed provider file. */
  policies: () => { policies: ProviderPolicy[]; candidates: Candidate[] };
  transports: Map<string, Pick<ProviderAdapter, "complete">>;
  pool: ModelPool;
  now?: () => number;
  /** Calls in flight per provider (the free tiers limit requests per minute too). */
  maxInFlight?: number;
  timeoutMs?: number;
  /** One line for each failed call: provider, model and why, never what was said or the provider's own words. */
  log?: (line: string) => void;
  /** Speech-to-text per provider (ADR-0170): `speechTransports(env)`. */
  speech?: Map<string, SpeechTransport>;
  /** Text-to-speech per provider (ADR-0176): `speakTransports(env)`. */
  speak?: Map<string, SpeakTransport>;
}

/** What a text costs in the provider's allowance (tokens, the pool's unit) and how it is turned into audio. */
export interface SpeakTransport { cost(chars: number): number; say(text: string, signal: AbortSignal): Promise<{ audio: Buffer; mime: string }> }
/** The share of a provider's daily pool that speech may use: the rest stays for chat. Cloudflare's 10,000 Neurons are one pool for both. */
export const SPEECH_POOL_SHARE = 0.4;
export const speakRequest = z.object({ provider: text(40).min(1), text: z.string().trim().min(1).max(MAX_TTS_CHARS), private: z.boolean().optional() }).strict();

/**
 * The voices the broker can speak with, by provider. First, when the owner gave its key and account:
 * Cloudflare Workers AI speech with the broker's own key and account (fixed host, fixed model list). One neuron is
 * about ten pool tokens (10,000 Neurons = the 100,000 tokens the policy builder gives Cloudflare), so a sentence is
 * charged what it really costs and cannot eat the day's chat allowance unseen.
 */
export function speakTransports(env: Record<string, string | undefined>, fetchFn?: typeof fetch): Map<string, SpeakTransport> {
  const out = new Map<string, SpeakTransport>();
  const apiToken = env.IMPEX_BROKER_CLOUDFLARE_API_TOKEN?.trim();
  const accountId = env.IMPEX_BROKER_CLOUDFLARE_ACCOUNT_ID?.trim();
  const wanted = env.IMPEX_BROKER_TTS_MODEL?.trim() || DEFAULT_TTS_MODEL;
  if (apiToken && accountId && isTtsModel(wanted)) {
    const model: CloudflareTtsModel = wanted;
    const speaker = env.IMPEX_BROKER_TTS_VOICE?.trim() || DEFAULT_TTS_SPEAKER;
    out.set("cloudflare", {
      cost: (chars) => neurons(model, chars) * 10,
      say: (t, signal) => cloudflareSpeak({ accountId, apiToken, model, speaker, ...(fetchFn ? { fetch: fetchFn } : {}) }, t, signal),
    });
  }
  // Google's free voice with the key the broker already has for chat (ADR-0531): no account of its own to set up. It is
  // counted in Gemini's pool like a chat request; `off` is the owner's switch.
  const apiKey = env.IMPEX_BROKER_GEMINI_API_KEY?.trim(), voice = env.IMPEX_BROKER_GEMINI_VOICE?.trim() || DEFAULT_GEMINI_VOICE;
  if (apiKey && isGeminiVoice(voice)) out.set("gemini", { cost: geminiTtsTokens, say: (t, signal) => geminiSpeak({ apiKey, voice, ...(fetchFn ? { fetch: fetchFn } : {}) }, t, signal) });
  return out;
}

/** The largest recording: what 14,000,000 characters of base64 hold. */
const MAX_SPEECH_AUDIO = 10_500_000;
/** Recordings held and written down at once. */
const SPEECH_AT_ONCE = 2;
/** Everything in a speech request except the recording. */
const MAX_SPEECH_FIELDS = 4096;
const AUDIO_FIELD = '"audio":"';

/**
 * Reads a speech request ({"provider":…,"mime":…,"audio":"<base64>",…}, written without spaces as JSON.stringify does)
 * and decodes the recording as it arrives. Read whole, then as text, then parsed, one 9 MB voice note took over
 * 80 MB and ended the 130 MB broker, and with it every model call and sign-up mail (E-1300). Undefined: not a request.
 */
export async function readSpeech(body: AsyncIterable<Buffer>): Promise<Record<string, unknown> | undefined> {
  // Memory the system only hands out as it is written; no more than one of these is filled per recording.
  const audio = Buffer.allocUnsafeSlow(MAX_SPEECH_AUDIO);
  let at = 0, quad = "", fields = "", part: "before" | "audio" | "after" = "before";
  const decode = (text: string) => {
    if (!/^[A-Za-z0-9+/=]*$/.test(text)) return false;
    quad += text;
    const whole = quad.length - quad.length % 4;
    if (at + whole / 4 * 3 > audio.length) return false;
    at += audio.write(quad.slice(0, whole), at, "base64");
    quad = quad.slice(whole);
    return true;
  };
  for await (const chunk of body) {
    let text = chunk.toString("latin1");
    if (part === "before") {
      fields += text;
      const start = fields.indexOf(AUDIO_FIELD);
      if (start >= 0) { text = fields.slice(start + AUDIO_FIELD.length); fields = fields.slice(0, start + AUDIO_FIELD.length); part = "audio"; }
    }
    if (part === "audio") {
      const end = text.indexOf('"');
      if (!decode(end < 0 ? text : text.slice(0, end))) return undefined;
      if (end >= 0) { text = text.slice(end); part = "after"; }
    }
    if (part === "after") fields += text;
    if (fields.length > MAX_SPEECH_FIELDS) return undefined;
  }
  if (part !== "after" || quad.length) return undefined;
  try {
    const request = JSON.parse(Buffer.from(fields, "latin1").toString("utf8")) as unknown;
    return request && typeof request === "object" ? { ...request, audio: audio.subarray(0, at) } : undefined;
  } catch { return undefined; }
}

export type SpeechTransport = (audio: Buffer, mime: string, signal: AbortSignal) => Promise<string>;
export const speechRequest = z.object({
  provider: text(40).min(1),
  mime: z.enum(["audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm", "audio/flac"]),
  // Base64 text, or the bytes themselves when `readSpeech` took them off the wire.
  audio: z.union([z.string().min(1).max(14_000_000).regex(/^[A-Za-z0-9+/=]*$/), z.instanceof(Buffer).refine((b) => b.length > 0 && b.length <= MAX_SPEECH_AUDIO)]),
  private: z.boolean().optional(),
}).strict();
export type SpeechRequest = z.infer<typeof speechRequest>;

/** `head`, the recording and `tail` as one body. Each piece is a copy, so the recording's memory can be given back at any time. */
function inPieces(head: Buffer, audio: Buffer, tail: Buffer): ReadableStream<Uint8Array> {
  const size = audio.length, step = 64 * 1024;
  let at = -1;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (audio.length !== size) { c.error(new Error("The recording is gone.")); return; }
      if (at < 0) { at = 0; c.enqueue(head); return; }
      if (at < size) { c.enqueue(Buffer.from(audio.subarray(at, at + step))); at += step; return; }
      c.enqueue(tail);
      c.close();
    },
  }, { highWaterMark: 0 });
}

/**
 * Groq's Whisper with the broker's own key (fixed URL and model); nothing in a request picks either. The turbo model, because the
 * owner's own line uses whisper-large-v3 with the same account and Groq allows each of them 100 recordings a day: public users
 * must not use up the owner's voice notes and calls (E-1512).
 */
export function speechTransports(env: Record<string, string | undefined>, fetchFn: typeof fetch = fetch): Map<string, SpeechTransport> {
  const out = new Map<string, SpeechTransport>();
  const key = env.IMPEX_BROKER_GROQ_API_KEY?.trim();
  if (key) out.set("groq", async (audio, mime, signal) => {
    // The form is written by hand and sent in pieces: a FormData would copy the whole recording first (E-1300).
    const edge = `impex-${randomUUID()}`;
    const field = (name: string, value: string) => `--${edge}\r\ncontent-disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const name = `voice.${mime.split("/")[1]!.replace(/^x-/, "").replace("mpeg", "mp3")}`;
    const head = Buffer.from(`${field("model", "whisper-large-v3-turbo")}${field("response_format", "json")}--${edge}\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: ${mime}\r\n\r\n`);
    const tail = Buffer.from(`\r\n--${edge}--\r\n`);
    const res = await fetchFn(`${GROQ_BASE_URL.replace(/\/$/, "")}/audio/transcriptions`, {
      method: "POST", redirect: "error", signal, duplex: "half", body: inPieces(head, audio, tail),
      headers: { authorization: `Bearer ${key}`, "content-type": `multipart/form-data; boundary=${edge}`, "content-length": String(head.length + audio.length + tail.length) },
    });
    if (!res.ok) {
      const retryAfterMs = parseRetryAfter(res.headers, Date.now());
      await res.body?.cancel();
      throw new ProviderFailure(`speech HTTP ${res.status}`, { status: res.status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) });
    }
    const body = await res.json() as { text?: unknown };
    return typeof body.text === "string" ? body.text : "";
  });
  return out;
}

export function modelBroker(o: ModelBrokerOptions) {
  const now = o.now ?? Date.now;
  const inFlight = new Map<string, number>();
  const maxInFlight = o.maxInFlight ?? 4;
  /** provider/model -> when it may be asked again (a 429 from the provider). In memory: a restart forgets it, the provider's own 429 teaches it again. */
  const cooldown = new Map<string, number>();

  async function complete(raw: unknown): Promise<BrokerAnswer> {
    const parsed = completionRequest.safeParse(raw);
    if (!parsed.success) return { status: 400, body: { error: "invalid" } };
    const req = parsed.data;
    let loaded;
    try { loaded = o.policies(); } catch { return { status: 503, body: { error: "refused", reason: "provider file unreadable" } }; }
    const candidate = loaded.candidates.find((c) => c.provider === req.provider && c.model === req.model);
    const policy = loaded.policies.find((p) => p.provider === req.provider);
    const refusal = candidate ? ModelGate.refusal(candidate, policy, false) : "model not listed";
    if (refusal || !policy || !candidate) return { status: 403, body: { error: "refused", reason: refusal ?? "model not listed" } };
    if (req.tools?.length && !candidate.tools) return { status: 403, body: { error: "refused", reason: "model has no tool calls" } };
    const images = req.messages.reduce((n, m) => n + (m.images?.length ?? 0), 0);
    if (images > 2) return { status: 400, body: { error: "invalid", reason: "at most 2 pictures" } };
    if (images && !candidate.vision) return { status: 403, body: { error: "refused", reason: "model cannot see pictures" } };
    const transport = o.transports.get(req.provider);
    if (!transport) return { status: 503, body: { error: "not-connected" } };
    const chars = req.system.length + req.messages.reduce((n, m) => n + m.text.length + (m.toolCalls ? JSON.stringify(m.toolCalls).length : 0), 0) + (req.tools ? JSON.stringify(req.tools).length : 0);
    const sent = Math.ceil(chars / 3.5) + images * IMAGE_TOKENS;
    const room = req.patient ? Math.max(req.maxTokens, Math.min(PATIENT_OUTPUT, longest(req.provider), candidate.context - sent)) : req.maxTokens;
    const reserved = sent + room;
    if (reserved > candidate.context) return { status: 400, body: { error: "invalid", reason: "too large for this model" } };
    if ((inFlight.get(req.provider) ?? 0) >= maxInFlight) return { status: 429, body: { error: "busy", retryAfterMs: 2000 } };
    const t = now();
    // A model the provider just answered 429 for rests for what the provider said, and does not cost the pool meanwhile.
    const rest = cooldown.get(`${req.provider}/${req.model}`) ?? 0;
    if (rest > t) return { status: 429, body: { error: "busy", retryAfterMs: rest - t } };
    const taken = o.pool.takeModel(req.provider, req.model, reserved, policy.pool, candidate.pool, t);
    if (taken === "stopped") return { status: 503, body: { error: "stopped" } };
    if (taken === "pool-limit") return { status: 429, body: { error: "pool-limit", retryAfterMs: (Math.floor(t / DAY) + 1) * DAY - t } };
    // The model's own allowance is used up: not "pool-limit" (that would bench the whole provider for the day), just this model.
    if (taken === "model-limit") return { status: 429, body: { error: "busy", retryAfterMs: Math.min((Math.floor(t / DAY) + 1) * DAY - t, DAY) } };
    inFlight.set(req.provider, (inFlight.get(req.provider) ?? 0) + 1);
    // Open endpoints (last resort) take 40 to 110 seconds a call (ADR-0175), and nobody waits for a job's step; the others keep the short limit.
    const limit = policy.lastResort || req.patient ? Math.max(o.timeoutMs ?? 25_000, 110_000) : o.timeoutMs ?? 25_000;
    const signal = AbortSignal.timeout(limit);
    try {
      const adapterReq: AdapterRequest = {
        model: { provider: req.provider as ProviderId, id: req.model, maxOutputTokens: room, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "broker" },
        system: req.system, messages: req.messages as ChatMessage[], maxTokens: room,
        ...(req.tools?.length ? { tools: req.tools } : {}),
        signal,
      };
      const res = await transport.complete(adapterReq);
      const used = res.tokens.input + res.tokens.output + res.tokens.cacheRead;
      if (used > 0) o.pool.adjust(req.provider, used - reserved, t, candidate.pool ? req.model : undefined);
      return { status: 200, body: { text: res.text, model: res.model, stopReason: res.stopReason, tokens: res.tokens, ...(res.toolCalls?.length ? { toolCalls: res.toolCalls } : {}) } };
    } catch (e) {
      // A failed call is charged the whole reservation: it may still have used the provider's allowance.
      const f = e instanceof ProviderFailure ? e : undefined;
      const reason = signal.aborted ? `no answer in ${limit / 1000} s` : f?.status ? `the provider said ${f.status}` : f ? "no connection or no usable answer" : "failed here";
      o.log?.(`model call failed: ${req.provider}/${req.model}: ${reason}`);
      if (f?.billing) o.pool.stop(req.provider, "provider-reported-billing", t);
      if (f?.status === 429) {
        o.pool.adjust(req.provider, -reserved, t, candidate.pool ? req.model : undefined); // turned away: a request, no token (E-1503)
        // A per-day quota (Google's quotaId says PerDay) answers with a retry delay of seconds: the model rests an hour at least.
        const daily = /per.?day|daily/i.test(f.message);
        cooldown.set(`${req.provider}/${req.model}`, t + Math.min(DAY, Math.max(daily ? 3_600_000 : 15_000, f.retryAfterMs ?? 60_000)));
        return { status: 429, body: { error: "provider", ...(f.retryAfterMs !== undefined ? { retryAfterMs: f.retryAfterMs } : {}) } };
      }
      // The provider refused what was sent (not the model's own output): the caller's fault, so its breaker is spared.
      if (f?.status && f.status >= 400 && f.status < 500 && !f.badOutput && !f.billing && f.status !== 401 && f.status !== 403) return { status: 400, body: { error: "invalid", reason: "provider refused the request" } };
      return { status: 502, body: { error: "provider", reason } };
    } finally {
      inFlight.set(req.provider, (inFlight.get(req.provider) ?? 1) - 1);
    }
  }

  /**
   * Speech to text for the public service's voice notes (ADR-0170): only through a speech transport the broker was
   * given (Groq Whisper with the broker's own key), only for a provider whose terms the owner reviewed for end users,
   * and for a private account only one that does not train on what it gets. Recordings have a day of their own, as they have at
   * Groq: they used to take a request each from the chat's pool, so one long call left nobody an answer (E-1512).
   */
  async function transcribe(raw: unknown): Promise<{ status: 200; body: { text: string } } | { status: 400 | 403 | 429 | 502 | 503; body: { error: string; reason?: string; retryAfterMs?: number } }> {
    const parsed = speechRequest.safeParse(raw);
    if (!parsed.success) return { status: 400, body: { error: "invalid" } };
    const req = parsed.data;
    let loaded;
    try { loaded = o.policies(); } catch { return { status: 503, body: { error: "refused", reason: "provider file unreadable" } }; }
    const policy = loaded.policies.find((p) => p.provider === req.provider);
    if (!policy || policy.endUsers !== "allowed") return { status: 403, body: { error: "refused", reason: "terms not reviewed for end users" } };
    if (req.private && policy.trainsOnPrompts !== false) return { status: 403, body: { error: "refused", reason: "provider may keep or train on prompts" } };
    const transport = o.speech?.get(req.provider);
    if (!transport) return { status: 503, body: { error: "not-connected" } };
    if ((inFlight.get(`speech:${req.provider}`) ?? 0) >= SPEECH_AT_ONCE) return { status: 429, body: { error: "busy", retryAfterMs: 3000 } };
    const t = now();
    const taken = o.pool.take(req.provider, 0, { requestsPerDay: HEARS_A_DAY, tokensPerDay: 1 }, t, "hearing");
    if (taken === "stopped") return { status: 503, body: { error: "stopped" } };
    if (taken === "pool-limit") return { status: 429, body: { error: "pool-limit", retryAfterMs: (Math.floor(t / DAY) + 1) * DAY - t } };
    inFlight.set(`speech:${req.provider}`, (inFlight.get(`speech:${req.provider}`) ?? 0) + 1);
    try {
      const text = await transport(typeof req.audio === "string" ? Buffer.from(req.audio, "base64") : req.audio, req.mime, AbortSignal.timeout(o.timeoutMs ?? 25_000));
      return { status: 200, body: { text: text.slice(0, 20_000) } };
    } catch (e) {
      const f = e instanceof ProviderFailure ? e : undefined;
      if (f?.billing) o.pool.stop(req.provider, "provider-reported-billing", t);
      // Turned away is not heard. Counted all the same, one caller who talks over Groq's ten a minute would end the day for everybody.
      if (f?.status) o.pool.giveBack(req.provider, "hearing", t);
      if (f?.status === 429) return { status: 429, body: f.retryAfterMs !== undefined && f.retryAfterMs <= 20_000 ? { error: "busy", retryAfterMs: f.retryAfterMs } : { error: "provider" } };
      return { status: 502, body: { error: "provider" } };
    } finally { inFlight.set(`speech:${req.provider}`, (inFlight.get(`speech:${req.provider}`) ?? 1) - 1); }
  }

  /**
   * `transcribe` for a request still on the wire. A place is taken before the recording is read: at most two are in
   * memory, whatever is sent at once, and each gives its memory back when it is done, not at some later clean-up (E-1300).
   */
  let hearing = 0;
  async function hear(body: AsyncIterable<Buffer>): ReturnType<typeof transcribe> {
    if (hearing >= SPEECH_AT_ONCE) return { status: 429, body: { error: "busy", retryAfterMs: 3000 } };
    hearing++;
    let audio: unknown;
    try {
      const request = await readSpeech(body);
      audio = request?.audio;
      return await transcribe(request);
    } finally {
      hearing--;
      if (Buffer.isBuffer(audio) && audio.length) (audio.buffer as ArrayBuffer).transfer(0);
    }
  }

  /**
   * Text to speech for the public call page (ADR-0176): same rules as `transcribe` (terms reviewed for end users, no
   * provider that trains for a private account), charged in the provider's own unit, and capped to a share of the
   * day's pool so a chatty caller cannot use up the chat allowance.
   */
  async function synthesize(raw: unknown): Promise<{ status: 200; body: { audio: string; mime: string } } | { status: 400 | 403 | 429 | 502 | 503; body: { error: string; reason?: string; retryAfterMs?: number } }> {
    const parsed = speakRequest.safeParse(raw);
    if (!parsed.success) return { status: 400, body: { error: "invalid" } };
    const req = parsed.data;
    let loaded;
    try { loaded = o.policies(); } catch { return { status: 503, body: { error: "refused", reason: "provider file unreadable" } }; }
    const policy = loaded.policies.find((p) => p.provider === req.provider);
    if (!policy || policy.endUsers !== "allowed") return { status: 403, body: { error: "refused", reason: "terms not reviewed for end users" } };
    if (req.private && policy.trainsOnPrompts !== false) return { status: 403, body: { error: "refused", reason: "provider may keep or train on prompts" } };
    const transport = o.speak?.get(req.provider);
    if (!transport) return { status: 503, body: { error: "not-connected" } };
    if ((inFlight.get(`tts:${req.provider}`) ?? 0) >= 3) return { status: 429, body: { error: "busy", retryAfterMs: 1500 } };
    const t = now(), rest = cooldown.get(`tts:${req.provider}`) ?? 0;
    // A voice at its limit rests: asking again cannot help, and each try cost the chat's pool a request.
    if (rest > t) return { status: 429, body: { error: "busy", retryAfterMs: rest - t } };
    const own = { requestsPerDay: Math.floor(policy.pool.requestsPerDay * SPEECH_POOL_SHARE), tokensPerDay: Math.floor(policy.pool.tokensPerDay * SPEECH_POOL_SHARE) };
    const taken = o.pool.takeModel(req.provider, "tts", transport.cost(req.text.length), policy.pool, own, t);
    if (taken === "stopped") return { status: 503, body: { error: "stopped" } };
    if (taken !== "ok") return { status: 429, body: { error: "pool-limit", retryAfterMs: (Math.floor(t / DAY) + 1) * DAY - t } };
    inFlight.set(`tts:${req.provider}`, (inFlight.get(`tts:${req.provider}`) ?? 0) + 1);
    try {
      const made = await transport.say(req.text, AbortSignal.timeout(o.timeoutMs ?? 15_000));
      return { status: 200, body: { audio: made.audio.toString("base64"), mime: made.mime } };
    } catch (e) {
      const f = e instanceof ProviderFailure ? e : undefined;
      if (f?.billing || f?.status === 402) o.pool.stop(req.provider, "provider-reported-billing", t);
      if (f?.status === 429 || f?.status === 401 || f?.status === 403) cooldown.set(`tts:${req.provider}`, t + Math.min(DAY, Math.max(15_000, f.retryAfterMs ?? (f.status === 429 ? 60_000 : 3_600_000))));
      if (f?.status === 429) return { status: 429, body: { error: "provider", ...(f.retryAfterMs !== undefined ? { retryAfterMs: f.retryAfterMs } : {}) } };
      return { status: 502, body: { error: "provider" } };
    } finally { inFlight.set(`tts:${req.provider}`, (inFlight.get(`tts:${req.provider}`) ?? 1) - 1); }
  }

  return {
    complete,
    transcribe,
    hear,
    synthesize,
    usage: () => o.pool.usage(now()),
    stopAll: () => o.pool.halt("*", "owner-emergency-stop", now()),
  };
}
export type ModelBroker = ReturnType<typeof modelBroker>;
