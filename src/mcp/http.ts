// MCP over Streamable HTTP (ADR-0024): the transport hosted connectors use (Higgsfield, Notion, Linear...).
// Each JSON-RPC message is one POST; the answer comes back as plain JSON or as a short event stream.
// Plain fetch, no SDK. A server that wants a sign-in answers 401, which surfaces as McpAuthRequired so the
// connections manager can run the OAuth flow (oauth.ts) and try again.
import { MCP_PROTOCOL_VERSION, type McpToolInfo } from "./client.ts";

/** What mcpTools() needs from a connected server, whichever transport it uses. */
export interface McpConnection {
  readonly name: string;
  listTools(timeoutMs?: number): Promise<McpToolInfo[]>;
  callTool(name: string, args: unknown, signal: AbortSignal, timeoutMs?: number): Promise<{ text: string; isError: boolean; images?: Array<{ mediaType: string; data: string }> }>;
  close(): void;
}

export class McpAuthRequired extends Error {
  /** From the WWW-Authenticate header, when the server names where its sign-in details are. */
  readonly resourceMetadataUrl: string | undefined;
  constructor(server: string, resourceMetadataUrl?: string) {
    super(`"${server}" needs a sign-in.`);
    this.name = "McpAuthRequired";
    this.resourceMetadataUrl = resourceMetadataUrl;
  }
}

export interface McpHttpOptions {
  url: string;
  /** The current access token, refreshed by the caller as needed. */
  bearer?: () => Promise<string | undefined>;
  /** Fixed extra headers (e.g. an API key header a server documents). */
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
  timeoutMs: number;
}

interface RpcMessage {
  id?: number | string;
  method?: string;
  result?: unknown;
  error?: { code: number; message: string };
}

/** Hosted servers must be reached over TLS; plain http is for a server on this computer only. */
export function isAllowedRemote(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
  } catch {
    return false;
  }
}

/** The JSON-RPC messages in a text/event-stream body, in order. */
export function parseEventStream(text: string): RpcMessage[] {
  const out: RpcMessage[] = [];
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
    if (!data) continue;
    try {
      const msg = JSON.parse(data) as RpcMessage | RpcMessage[];
      out.push(...(Array.isArray(msg) ? msg : [msg]));
    } catch {
      // a keep-alive or a partial event: skip
    }
  }
  return out;
}

const MAX_RESPONSE_CHARS = 4_000_000;

export function renderToolResult(res: { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean }): { text: string; isError: boolean } {
  const parts = (res.content ?? []).map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type} content omitted]`));
  if (parts.length === 0 && res.structuredContent !== undefined) parts.push(JSON.stringify(res.structuredContent));
  return { text: parts.join("\n"), isError: res.isError === true };
}

export class McpHttpClient implements McpConnection {
  readonly name: string;
  private readonly o: McpHttpOptions;
  private readonly fetchFn: typeof globalThis.fetch;
  private nextId = 1;
  private session: string | undefined;
  private protocol: string | undefined;
  private closed = false;

  private constructor(name: string, o: McpHttpOptions) {
    this.name = name;
    this.o = o;
    this.fetchFn = o.fetch ?? globalThis.fetch;
  }

  static async connect(name: string, o: McpHttpOptions): Promise<McpHttpClient> {
    if (!isAllowedRemote(o.url)) throw new Error(`"${name}": the address must start with https:// (http:// only for this computer).`);
    const client = new McpHttpClient(name, o);
    await client.initialize();
    return client;
  }

  private async initialize(): Promise<void> {
    this.session = undefined;
    this.protocol = undefined;
    const res = (await this.rpc("initialize", { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "impex-core", version: "1.0.0" } }, this.o.timeoutMs)) as { protocolVersion?: string };
    this.protocol = typeof res?.protocolVersion === "string" ? res.protocolVersion : MCP_PROTOCOL_VERSION;
    await this.rpc("notifications/initialized", undefined, this.o.timeoutMs, undefined, true).catch(() => {}); // servers differ on answering this
  }

  async listTools(timeoutMs = 20_000): Promise<McpToolInfo[]> {
    const all: McpToolInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const res = (await this.rpc("tools/list", cursor ? { cursor } : {}, timeoutMs)) as { tools?: McpToolInfo[]; nextCursor?: string };
      all.push(...(res.tools ?? []));
      cursor = res.nextCursor;
      if (!cursor) break;
    }
    return all;
  }

  async callTool(name: string, args: unknown, signal: AbortSignal, timeoutMs = 180_000): Promise<{ text: string; isError: boolean }> {
    return renderToolResult((await this.rpc("tools/call", { name, arguments: args ?? {} }, timeoutMs, signal)) as Parameters<typeof renderToolResult>[0]);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    // Tell the server the session is over; nobody waits for the answer.
    if (this.session) void this.fetchFn(this.o.url, { method: "DELETE", headers: { "mcp-session-id": this.session }, signal: AbortSignal.timeout(5_000) }).catch(() => {});
  }

  private async rpc(method: string, params: object | undefined, timeoutMs: number, signal?: AbortSignal, notification = false, retried = false): Promise<unknown> {
    if (this.closed) throw new Error(`"${this.name}" is disconnected.`);
    const id = notification ? undefined : this.nextId++;
    const token = await this.o.bearer?.();
    const timeout = AbortSignal.timeout(timeoutMs);
    let res: Response;
    try {
      res = await this.fetchFn(this.o.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...this.o.headers,
          ...(this.session ? { "mcp-session-id": this.session } : {}),
          ...(this.protocol ? { "mcp-protocol-version": this.protocol } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", ...(id !== undefined ? { id } : {}), method, ...(params ? { params } : {}) }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (e) {
      if (signal?.aborted) throw new Error(`MCP call ${method} was cancelled`);
      if (timeout.aborted) throw new Error(`"${this.name}" timed out on ${method} after ${timeoutMs}ms`);
      throw new Error(`"${this.name}" could not be reached: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (res.status === 401) {
      await res.body?.cancel().catch(() => {});
      throw new McpAuthRequired(this.name, /resource_metadata="([^"]+)"/.exec(res.headers.get("www-authenticate") ?? "")?.[1]);
    }
    // The server forgot our session (it restarted): start a new one and repeat the call once.
    if (res.status === 404 && this.session && method !== "initialize" && !retried) {
      await res.body?.cancel().catch(() => {});
      await this.initialize();
      return this.rpc(method, params, timeoutMs, signal, notification, true);
    }
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
      throw new Error(`"${this.name}" answered HTTP ${res.status}${body ? `: ${body}` : ""}`);
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.session = sid;
    if (notification) {
      await res.body?.cancel().catch(() => {});
      return undefined;
    }
    const raw = (await res.text()).slice(0, MAX_RESPONSE_CHARS);
    let messages: RpcMessage[];
    if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) messages = parseEventStream(raw);
    else {
      try {
        const parsed = JSON.parse(raw) as RpcMessage | RpcMessage[];
        messages = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        throw new Error(`"${this.name}" sent something that is not JSON in reply to ${method}.`);
      }
    }
    const msg = messages.find((m) => m.id !== undefined && String(m.id) === String(id) && m.method === undefined);
    if (!msg) throw new Error(`"${this.name}" did not answer ${method}.`);
    if (msg.error) throw new Error(`MCP error ${msg.error.code}: ${msg.error.message}`);
    return msg.result;
  }
}
