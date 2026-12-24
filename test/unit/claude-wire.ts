// The Claude API as the paid lane's tests see it (ADR-0401): a stand-in for `fetch` that answers like
// api.anthropic.com (the free model list, streamed messages, error objects, the organization header) and keeps every
// request that would have left. Nothing here reaches the network. Not a test file.
import { APIError } from "@anthropic-ai/sdk";

/** Made up: no such key and no such organization. */
export const KEY = `sk-ant-api03-${"made-up-for-tests-".repeat(3)}AA`;
export const ORG = "0a1b2c3d-1111-4222-8333-444455556666";
export const OTHER_ORG = "99999999-1111-4222-8333-444455556666";

export interface WireUsage {
  input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens: number; ephemeral_1h_input_tokens: number }; inference_geo?: string | null;
}
export interface WireReply {
  text?: string;
  toolCalls?: Array<{ id?: string; name: string; input: unknown }>;
  stop?: string;
  usage?: WireUsage;
  /** The organization that answers (default `ORG`); null: no such header. */
  org?: string | null;
  /** An API error instead of a reply. */
  error?: { status: number; type: string; message?: string; code?: string; headers?: Record<string, string>; plain?: string };
  /** No `request-id` header: something between IMPEX and Claude answered. */
  notClaude?: boolean;
  /** The stream breaks before anything came, or after its first event, or says "error" in the middle; or the connection breaks when the whole reply is there. */
  cut?: "at once" | "after the start" | "error event" | "after the end";
  /** Leaves out what the count needs. "output": the reply ends, and nothing says how long it was. */
  without?: "usage" | "output" | "end";
  /** What `fetch` throws. */
  throws?: unknown;
  /** Run while the request is out, before the reply. */
  during?: () => void | Promise<void>;
}
export interface Sent { method: string; url: string; headers: Record<string, string>; body: Record<string, any> | undefined; init: RequestInit }

const event = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

/** One reply as the server-sent events the API writes. */
export function sse(model: string, r: WireReply): string {
  const usage = { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, inference_geo: "global", ...r.usage };
  const blocks: string[] = [];
  let i = 0;
  if (r.text !== undefined) {
    blocks.push(event("content_block_start", { index: i, content_block: { type: "text", text: "" } }), event("content_block_delta", { index: i, delta: { type: "text_delta", text: r.text } }), event("content_block_stop", { index: i }));
    i++;
  }
  for (const c of r.toolCalls ?? []) {
    blocks.push(event("content_block_start", { index: i, content_block: { type: "tool_use", id: c.id ?? `toolu_${i}`, name: c.name, input: {} } }), event("content_block_delta", { index: i, delta: { type: "input_json_delta", partial_json: JSON.stringify(c.input) } }), event("content_block_stop", { index: i }));
    i++;
  }
  const start = event("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, ...(r.without === "usage" ? {} : { usage: { ...usage, output_tokens: 1 } }) } });
  if (r.cut === "after the start") return start;
  if (r.cut === "error event") return start + event("error", { error: { type: "overloaded_error", message: "Overloaded" } });
  const stop = r.stop ?? (r.toolCalls?.length ? "tool_use" : "end_turn");
  return start + event("ping", {}) + blocks.join("")
    + event("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, ...(r.without === "usage" || r.without === "output" ? {} : { usage: { input_tokens: null, cache_creation_input_tokens: null, cache_read_input_tokens: null, output_tokens: usage.output_tokens } }) })
    + (r.without === "end" ? "" : event("message_stop", {}));
}

export interface Wire {
  fetch: typeof globalThis.fetch;
  /** Everything that left, in order. */
  sent: Sent[];
  /** The paid requests only. */
  paid: Sent[];
  /** The free questions only. */
  free: Sent[];
}

/** `script`: one reply for each paid request, in order; the last one repeats. `free`: the answer to the free question. */
export function claudeWire(script: WireReply | WireReply[] = { text: "ok" }, free: WireReply | ((model: string) => WireReply) = {}): Wire {
  const replies = Array.isArray(script) ? [...script] : [script];
  const wire: Wire = { sent: [], paid: [], free: [], fetch: undefined as unknown as typeof globalThis.fetch };
  wire.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const one: Sent = { method: init.method ?? "GET", url, headers: Object.fromEntries(new Headers(init.headers)), body: init.body ? JSON.parse(String(init.body)) as Record<string, any> : undefined, init };
    wire.sent.push(one);
    const isPaid = one.method === "POST";
    (isPaid ? wire.paid : wire.free).push(one);
    const r = isPaid ? (replies.length > 1 ? replies.shift()! : replies[0]!) : typeof free === "function" ? free(url.split("/").at(-1)!) : free;
    await r.during?.();
    if (r.throws) throw r.throws;
    const org = r.org === undefined ? ORG : r.org;
    const headers: Record<string, string> = { ...(r.notClaude ? {} : { "request-id": "req_test" }), ...(org ? { "anthropic-organization-id": org } : {}) };
    if (r.error) {
      const { status, type, message, code, plain } = r.error;
      if (plain !== undefined) return new Response(plain, { status, headers: { "content-type": "text/html" } });
      return new Response(JSON.stringify({ type: "error", error: { type, message: message ?? type, ...(code ? { details: { error_code: code } } : {}) }, request_id: "req_test" }), { status, headers: { ...headers, "content-type": "application/json", ...r.error.headers } });
    }
    if (!isPaid) return new Response(JSON.stringify({ type: "model", id: url.split("/").at(-1), display_name: "Claude" }), { status: 200, headers: { ...headers, "content-type": "application/json" } });
    const text = r.cut === "at once" ? "" : sse(String(one.body?.model), r);
    const broken = r.cut !== undefined && r.cut !== "error event";
    const bytes = new TextEncoder().encode(text);
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        // In small pieces, as a network delivers them: an event is never sure to arrive whole.
        for (let i = 0; i < bytes.length; i += 97) c.enqueue(bytes.slice(i, i + 97));
        if (!broken) c.close();
      },
      pull(c) { if (broken) c.error(Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })); },
    });
    return new Response(stream, { status: 200, headers: { ...headers, "content-type": "text/event-stream" } });
  }) as typeof globalThis.fetch;
  return wire;
}

/** A failure of `fetch` as Node reports it, with the code (and the system call) that says how far the request got. */
export const netError = (code: string, message = code, syscall?: string): Error => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(message), { code, ...(syscall ? { syscall } : {}) }) });
export { APIError };

/** `fetch` for a whole IMPEX: only what goes to Claude reaches the stand-in; everything else fails, as without a network. */
export const onlyClaude = (wire: Wire): typeof globalThis.fetch => (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url).startsWith("https://api.anthropic.com/")) return wire.fetch(url as string, init);
  throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
}) as typeof globalThis.fetch;
