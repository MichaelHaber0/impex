// The one door to Claude for money (ADR-0401). Whatever asks for a paid model, the request passes here last, as the
// `fetch` of the only Claude client the paid lane makes. It lets a request out only when
// - it is a message to one of the two approved models, in a form whose worst cost is known (`shapeOf`): anything it does
//   not recognise (a server tool, a dearer cache, a faster speed, a second model) stops it;
// - it carries the key Michael entered for his organization, and nothing from the environment: the headers are written
//   here, so no other Claude key or sign-in on the computer can ever be used;
// - the organization that key belongs to is the one he confirmed: asked free of charge before the first paid call, and
//   read again on every reply (`anthropic-organization-id`);
// - the call already stands in the count at the most it can cost (`spend.ts`).
// What a call really cost is read from the reply. When no reply says it, the most it could have cost stays counted.
import { CLAUDE_HELPERS, CLAUDE_MAX_REPLY, claudePriceFactor, type ClaudeHelper } from "../../config/paid.ts";
import { SpendRefused, type Reservation, type Spend, type SpendRefusal } from "./spend.ts";

export interface PaidAccount {
  key: string;
  /** The organization he confirmed. */
  organization: string;
}

/** "shape": not a request this door knows. "off": no key, or switched off. "offline": nobody could say whose key it is. */
export type GateRefusal = SpendRefusal | "off" | "shape" | "organization" | "key" | "offline";
/** What ends the paid help until he looks at it: another organization answered, a call cost more than its worst case, the key was refused. */
export type GateAlarm = "organization" | "cost" | "key";

export class GateRefused extends Error {
  readonly why: GateRefusal;
  constructor(why: GateRefusal, message: string) {
    super(message);
    this.name = "GateRefused";
    this.why = why;
  }
}

/** One call: what it is for, and what came of it (filled in by the gate). Money in millionths of a dollar. */
export interface PaidCall {
  task: string;
  /** What this task may spend on this model. */
  taskCap: number;
  /** In a word, why a paid model was asked. */
  why: string;
  likely?: number;
  cost?: number;
  refused?: GateRefusal;
}

export type KeyCheck =
  | { ok: true; organization: string; models: Record<ClaudeHelper, boolean> }
  /** "key": refused. "workspace": it is not made for one workspace. "offline": Claude could not be asked. "unknown": the reply did not say whose key it is. */
  | { ok: false; why: "key" | "workspace" | "offline" | "unknown" };

export interface GateOptions {
  /** The key and organization to use now; nothing when the help is off. Asked again right before a request leaves. */
  account: () => PaidAccount | undefined;
  spend: Spend;
  onAlarm: (why: GateAlarm) => void;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
}

export interface Gate {
  /** The `fetch` for one call. */
  fetchFor(call: PaidCall): typeof globalThis.fetch;
  /** Whose key is this? Free of charge. */
  whose(key: string): Promise<KeyCheck>;
}

const ORIGIN = "https://api.anthropic.com";
const API_VERSION = "2026-10-21";
/** The most tokens one picture can come to (platform.claude.com/docs/en/build-with-claude/vision). */
const IMAGE_TOKENS = 4_784;
/** What the API adds to a request by itself: the instructions for using tools, the frame around messages. */
const HIDDEN_TOKENS = 3_000;
/** A workspace set to run in the US pays this much more. */
const US_FACTOR = 1.1;
/** A request is given up after this long. A stopped task does not wait for it, but its cost is still read when it ends. */
const DEADLINE_MS = 10 * 60_000;
const CACHE_MS = 5 * 60_000;
/** For the likely cost only: bytes of a request per token, and tokens of a usual reply. */
const BYTES_PER_TOKEN = 2.7;
const USUAL_REPLY = 3_000;
const USUAL_IMAGE = 1_500;

type Price = (typeof CLAUDE_HELPERS)[ClaudeHelper]["price"];
type Obj = Record<string, unknown>;
interface Shape { model: string; price: Price; maxTokens: number; bytes: number; images: number; body: string }

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const only = (o: Obj, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));
const isText = (b: Obj) => b.type === "text" && typeof b.text === "string" && only(b, ["type", "text"]);
const isImage = (b: Obj) => b.type === "image" && only(b, ["type", "source"]) && isObj(b.source) && b.source.type === "base64" && typeof b.source.data === "string" && only(b.source, ["type", "media_type", "data"]);
const isToolUse = (b: Obj) => b.type === "tool_use" && isObj(b.input) && only(b, ["type", "id", "name", "input"]);

/** The request, when it is one whose worst cost can be known; undefined for anything else. */
function shapeOf(address: string, init: RequestInit): Shape | undefined {
  let url: URL;
  let b: unknown;
  try { url = new URL(address); b = JSON.parse(String(init.body)); } catch { return undefined; }
  if (url.origin !== ORIGIN || url.username || url.password || url.hash || url.pathname !== "/v1/messages" || !["", "?beta=true"].includes(url.search) || init.method?.toUpperCase() !== "POST") return undefined;
  if (!isObj(b) || !only(b, ["model", "max_tokens", "system", "messages", "tools", "output_config", "cache_control", "stream"])) return undefined;
  const helper = Object.values(CLAUDE_HELPERS).find((h) => h.id === b.model);
  if (!helper || b.stream !== true || typeof b.system !== "string") return undefined;
  if (typeof b.max_tokens !== "number" || !Number.isInteger(b.max_tokens) || b.max_tokens < 1 || b.max_tokens > CLAUDE_MAX_REPLY) return undefined;
  if (b.cache_control !== undefined && !(isObj(b.cache_control) && b.cache_control.type === "ephemeral" && only(b.cache_control, ["type"]))) return undefined;
  if (!isObj(b.output_config) || !only(b.output_config, ["effort"]) || !["low", "medium", "high"].includes(String(b.output_config.effort))) return undefined;
  if (b.tools !== undefined && !(Array.isArray(b.tools) && b.tools.every((t) => isObj(t) && typeof t.name === "string" && isObj(t.input_schema) && only(t, ["name", "description", "input_schema"])))) return undefined;
  if (!Array.isArray(b.messages) || !b.messages.length) return undefined;
  let images = 0;
  let pixels = 0; // characters of picture data, which are not tokens
  const picture = (x: Obj) => { if (!isImage(x)) return false; images += 1; pixels += ((x.source as Obj).data as string).length; return true; };
  const fits = (m: unknown): boolean => {
    if (!isObj(m) || !only(m, ["role", "content"])) return false;
    if (typeof m.content === "string") return m.role === "user" || m.role === "assistant";
    if (!Array.isArray(m.content)) return false;
    if (m.role === "assistant") return m.content.every((x) => isObj(x) && (isText(x) || isToolUse(x)));
    return m.role === "user" && m.content.every((x) => isObj(x) && (isText(x) || picture(x)
      || (x.type === "tool_result" && only(x, ["type", "tool_use_id", "content", "is_error"]) && (typeof x.content === "string" || (Array.isArray(x.content) && x.content.every((y) => isObj(y) && (isText(y) || picture(y))))))));
  };
  if (!b.messages.every(fits)) return undefined;
  const body = String(init.body);
  return { model: helper.id, price: helper.price, maxTokens: b.max_tokens, bytes: Buffer.byteLength(body) - pixels, images, body };
}

/** Up to the next whole millionth, without what floating-point arithmetic adds by itself (12000 x 1.1 = 13200.000000000002). */
const up = (micro: number) => Math.ceil(micro - 1e-6);
const amount = (v: unknown): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
/** What a prompt (from a `usage` object) and a reply of `out` tokens come to, in millionths of a dollar (a price in dollars per million tokens is millionths per token); undefined when it does not say. */
function costOf(usage: Obj | undefined, p: Price, out: number): number | undefined {
  if (!usage) return undefined;
  const input = amount(usage.input_tokens);
  const written = amount(usage.cache_creation_input_tokens ?? 0);
  const read = amount(usage.cache_read_input_tokens ?? 0);
  const hour = isObj(usage.cache_creation) ? amount(usage.cache_creation.ephemeral_1h_input_tokens ?? 0) : 0;
  if (input === undefined || written === undefined || read === undefined || hour === undefined) return undefined;
  const micro = input * p.input + Math.max(0, written - hour) * p.cacheWrite + hour * 2 * p.input + read * p.cacheRead + out * p.output;
  return micro * (usage.inference_geo === "global" ? 1 : US_FACTOR);
}

/** What the streamed reply said it used: the prompt at its start, its own length at its end; and whether it came to its end. */
function readStream(text: string): { usage: Obj | undefined; ended: boolean } {
  let usage: Obj | undefined;
  let ended = false;
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue;
    let e: unknown;
    try { e = JSON.parse(line.slice(5)); } catch { continue; }
    if (!isObj(e)) continue;
    if (e.type === "message_start" && isObj(e.message) && isObj(e.message.usage)) usage = { ...e.message.usage, output_tokens: undefined }; // so far only its first word
    else if (e.type === "message_delta" && isObj(e.usage)) usage = { ...usage, ...Object.fromEntries(Object.entries(e.usage).filter(([, v]) => v !== null)) };
    else if (e.type === "message_stop") ended = true;
  }
  return { usage, ended };
}

const UNREACHED = /^(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|CERT_\w+|ERR_TLS_CERT\w*|\w*SELF_SIGNED_CERT\w*|UNABLE_TO_\w+)$/;
/** The request certainly never reached Claude: no address, no connection, no valid certificate, or a proxy that did not let it through. */
function neverLeft(e: unknown): boolean {
  for (let x = e as { code?: unknown; syscall?: unknown; message?: unknown; cause?: unknown } | undefined, i = 0; x && i < 6; x = x.cause as typeof x, i++) {
    if (UNREACHED.test(String(x.code)) || x.syscall === "connect" || x.syscall === "getaddrinfo" || /when HTTP Tunneling/.test(String(x.message))) return true;
  }
  return false;
}

const aborted = () => new DOMException("Stopped.", "AbortError");
/** Wait for the work, but not past a stop. The work itself goes on: it is paid either way, and its cost is still to be read. */
function untilStopped<T>(work: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  work.catch(() => undefined);
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(aborted());
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

export function createGate(o: GateOptions): Gate {
  const now = o.now ?? Date.now;
  const wire = o.fetch ?? globalThis.fetch;
  const headers = (key: string, accept: string) => ({ "x-api-key": key, "anthropic-version": API_VERSION, "content-type": "application/json", accept, "user-agent": "impex" });
  /** The account whose organization was proved in this run. */
  let proved = "";
  /** What each task's last call left in Claude's cache, for the likely cost of its next one. */
  const cached = new Map<string, { bytes: number; tokens: number; at: number }>();

  /** The free question: one model's entry in the list of models. The reply's header says whose key asked. */
  const ask = async (key: string, model: string): Promise<{ status: number; organization: string | null; message: string } | undefined> => {
    try {
      const res = await wire(`${ORIGIN}/v1/models/${model}`, { method: "GET", headers: headers(key, "application/json"), redirect: "error", signal: AbortSignal.timeout(20_000) });
      const text = await res.text();
      let message = "";
      try { message = String((JSON.parse(text) as { error?: { message?: unknown } }).error?.message ?? ""); } catch { /* not Claude's own words */ }
      return { status: res.status, organization: res.headers.get("anthropic-organization-id"), message };
    } catch {
      return undefined;
    }
  };

  const refuse = (call: PaidCall, why: GateRefusal, message: string): never => {
    call.refused = why;
    throw new GateRefused(why, message);
  };

  const prove = async (call: PaidCall, a: PaidAccount): Promise<void> => {
    const id = `${a.key} ${a.organization}`;
    if (proved === id) return;
    const said = await ask(a.key, CLAUDE_HELPERS.sonnet.id);
    if (said?.organization === a.organization) { proved = id; return; }
    if (said?.status === 401) { o.onAlarm("key"); refuse(call, "key", "Claude refused the key."); }
    if (said && (said.organization !== null || said.status === 200)) { o.onAlarm("organization"); refuse(call, "organization", "The key does not belong to the organization that was confirmed."); }
    refuse(call, "offline", "Claude could not be asked whose key this is.");
  };

  const send = async (call: PaidCall, shape: Shape, address: string, signal: AbortSignal | null | undefined): Promise<Response> => {
    const a = o.account();
    if (!a) return refuse(call, "off", "The paid Claude models are switched off.");
    await prove(call, a);
    if (signal?.aborted) throw aborted();
    const still = o.account(); // the free question takes a moment, in which he can switch it off
    if (still?.key !== a.key || still.organization !== a.organization) return refuse(call, "off", "The paid Claude models were switched off.");

    const factor = claudePriceFactor(now());
    const p = shape.price;
    const worst = up(((shape.bytes + shape.images * IMAGE_TOKENS + HIDDEN_TOKENS) * p.cacheWrite + shape.maxTokens * p.output) * US_FACTOR * factor);
    const slot = `${call.task} ${shape.model}`;
    const last = cached.get(slot);
    const goesOn = last !== undefined && now() - last.at < CACHE_MS && last.bytes <= shape.bytes;
    const fresh = goesOn ? (shape.bytes - last.bytes) / BYTES_PER_TOKEN : shape.bytes / BYTES_PER_TOKEN + shape.images * USUAL_IMAGE;
    call.likely = up(((goesOn ? last.tokens * p.cacheRead : 0) + fresh * p.cacheWrite + USUAL_REPLY * p.output) * factor);
    let r: Reservation;
    try {
      r = o.spend.reserve({ model: shape.model, worst, likely: Math.min(call.likely, worst), task: call.task, taskCap: call.taskCap, why: call.why });
    } catch (e) {
      if (e instanceof SpendRefused) return refuse(call, e.why, e.message);
      throw e;
    }

    let res: Response;
    let text = "";
    let broke: unknown;
    try {
      res = await wire(address, { method: "POST", headers: headers(a.key, "text/event-stream"), body: shape.body, redirect: "error", signal: AbortSignal.timeout(DEADLINE_MS) });
    } catch (e) {
      if (neverLeft(e)) { r.settle(0); call.cost = 0; }
      throw e;
    }
    try {
      const words = new TextDecoder();
      for (const reader = res.body?.getReader(); reader;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += words.decode(value, { stream: true });
      }
    } catch (e) { broke = e; }

    const organization = res.headers.get("anthropic-organization-id");
    if (!res.ok) {
      // Claude's own refusals are not charged. Anything else that says "error" (a proxy, a page) does not tell what happened behind it.
      let own = false;
      try { own = (JSON.parse(text) as { type?: unknown }).type === "error" && res.headers.get("request-id") !== null; } catch { /* not Claude's own words */ }
      if (own) { r.settle(0); call.cost = 0; }
      if (own && res.status === 401) o.onAlarm("key");
      else if (organization !== null && organization !== a.organization) o.onAlarm("organization");
      if (broke) throw broke;
      return reply(res, text);
    }

    const { usage, ended } = readStream(text);
    const done = ended && !broke;
    // A reply that broke off, or never said how long it was: its prompt is known from its first event, and it could have run to its full length.
    const said = costOf(usage, p, (done ? amount(usage?.output_tokens) : undefined) ?? shape.maxTokens);
    if (said !== undefined) {
      call.cost = up(said * factor);
      r.settle(call.cost);
      if (done) {
        for (const [k, v] of cached) if (now() - v.at >= CACHE_MS) cached.delete(k);
        cached.set(slot, { bytes: shape.bytes, tokens: (amount(usage!.input_tokens) ?? 0) + (amount(usage!.cache_creation_input_tokens) ?? 0) + (amount(usage!.cache_read_input_tokens) ?? 0), at: now() });
      }
    }
    if (organization !== a.organization) {
      o.onAlarm("organization");
      return refuse(call, "organization", "The reply came from another organization than the one that was confirmed.");
    }
    if ((call.cost ?? 0) > worst) o.onAlarm("cost");
    if (broke) throw broke;
    if (!ended && !/^event: error$/m.test(text)) throw new Error("The reply broke off.");
    return reply(res, text);
  };

  const reply = (res: Response, text: string): Response => {
    const h = new Headers(res.headers);
    for (const name of ["content-encoding", "content-length", "transfer-encoding"]) h.delete(name);
    return new Response(text, { status: res.status, headers: h });
  };

  return {
    fetchFor: (call) => (async (input: string | URL | Request, init: RequestInit = {}) => {
      const shape = shapeOf(String(input), init);
      if (!shape) return refuse(call, "shape", "This is not a request whose cost is known, so it was not sent.");
      if (init.signal?.aborted) throw aborted();
      return untilStopped(send(call, shape, String(input), init.signal), init.signal);
    }) as typeof globalThis.fetch,

    async whose(key) {
      const sonnet = await ask(key, CLAUDE_HELPERS.sonnet.id);
      if (!sonnet) return { ok: false, why: "offline" };
      if (/workspace/i.test(sonnet.message) && sonnet.status === 400) return { ok: false, why: "workspace" };
      if (sonnet.status === 401 || sonnet.status === 403) return { ok: false, why: "key" };
      if (sonnet.status !== 200 && sonnet.status !== 404) return { ok: false, why: "offline" };
      if (!sonnet.organization) return { ok: false, why: "unknown" };
      const opus = await ask(key, CLAUDE_HELPERS.opus.id);
      return { ok: true, organization: sonnet.organization, models: { sonnet: sonnet.status === 200, opus: opus?.status === 200 } };
    },
  };
}
