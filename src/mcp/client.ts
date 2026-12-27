// Minimal MCP client over stdio: newline-delimited JSON-RPC 2.0.
// Covers what IMPEX needs now: initialize, tools/list (paginated), tools/call, ping.
// See docs/decisions/0004-mcp-client.md for why this is not the official SDK (yet).
import { spawn, type ChildProcess } from "node:child_process";
import readline from "node:readline";
import { planSpawn } from "./spawn.ts";
import os from "node:os";
import path from "node:path";
import { browserNeeds, fencedPlan, type FenceExtra } from "../shell/fence.ts";
import { GIT_WALL, URL_WITH_PASSWORD } from "../shared/child-env.ts";

/** What a server needs beyond a shell inside the fence: a browser's profile and settings folders. */
function fenceNeeds(args: string[], cwd = process.cwd()): FenceExtra {
  const at = args.indexOf("--user-data-dir");
  const profile = at >= 0 ? args[at + 1] : args.find((a) => a.startsWith("--user-data-dir="))?.slice(16);
  if (!profile && !args.some((a) => /playwright/i.test(a))) return {};
  // Pointed at IMPEX's own Chrome (useInternalBrowser): only this process may connect to its debugging port.
  const at2 = args.indexOf("--cdp-endpoint");
  const cdp = at2 >= 0 ? args[at2 + 1] : args.find((a) => a.startsWith("--cdp-endpoint="))?.slice(15);
  let port: number | undefined;
  try { port = cdp ? Number(new URL(cdp).port) || undefined : undefined; } catch { /* no port */ }
  return browserNeeds([path.resolve(cwd, ".playwright-mcp"), ...(profile ? [path.resolve(cwd, profile)] : []), os.tmpdir()], port ? { ports: [[port, port]] } : {});
}

export const MCP_PROTOCOL_VERSION = "2025-06-18";

export interface McpServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  risk?: "read_only" | "reversible" | "consequential";
  allowedTools?: string[];
  readOnlyTools?: string[];
  reversibleTools?: string[];
  /** Tools load on demand; the text describes the group (ADR-0019). */
  deferred?: string;
  trustAnnotations?: boolean;
  /**
   * Sites whose pages are not treated as untrusted text (ADR-0030): a result that shows only pages on these
   * hosts does not taint the task. For a browser server: the sign-in and key pages of services Michael uses.
   */
  trustedHosts?: string[];
  /** The server drives a UI: see `uiControl` in config.ts. */
  uiControl?: boolean;
  /** What this server returns is Michael's private business data (E-93). Default: when `env` hands it a ${VAR}, a key of his. */
  private?: boolean;
  /** ${VAR}s in env that were not set; the server is not started. */
  missingEnv?: string[];
}

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string };
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

interface RpcMessage {
  id?: number | string;
  method?: string;
  result?: unknown;
  error?: { code: number; message: string };
}

// MCP servers are third-party code: they get only what they need to run, never IMPEX's keys or
// token (READ.md §7). Server-specific secrets go in that server's "env" in impex.mcp.json.
// E-443 (ADR-0284): of npm's settings only the ones npx needs to fetch and cache a package, never `_auth`, `_authToken`
// or a user config file that may hold them; no value that is a URL with a user and password (a proxy with a login).
const PASS_THROUGH = /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|USERNAME|USER|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|COMMONPROGRAMFILES|LANG|LC_ALL|TERM|SHELL|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS|NODE_EXTRA_CA_CERTS|NPM_CONFIG_(CACHE|PREFIX|REGISTRY|STRICT_SSL|CAFILE|UPDATE_NOTIFIER|FUND|AUDIT|YES)|HTTPS?_PROXY|NO_PROXY)$/i;

export function baseEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && PASS_THROUGH.test(k) && !URL_WITH_PASSWORD.test(v)) out[k] = v;
  return out;
}

export class McpClient {
  readonly name: string;
  private readonly child: ChildProcess;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private exited: string | undefined;
  stderrTail = "";

  private constructor(name: string, child: ChildProcess) {
    this.name = name;
    this.child = child;
    const rl = readline.createInterface({ input: child.stdout! });
    rl.on("line", (line) => this.onLine(line));
    child.stderr?.on("data", (d: Buffer) => {
      this.stderrTail = (this.stderrTail + d.toString()).slice(-2000);
    });
    const fail = (why: string) => {
      this.exited = why;
      for (const p of this.pending.values()) p.reject(new Error(`MCP server "${name}" ${why}`));
      this.pending.clear();
    };
    child.on("exit", (code, sig) => {
      const tail = this.stderrTail.trim().split("\n").slice(-3).join(" | ").slice(-300);
      fail(`exited (${sig ?? `code ${code}`})${tail ? `: ${tail}` : ""}`);
    });
    // Writing to a server that just died must not crash IMPEX.
    child.stdin?.on("error", (e) => fail(`stopped accepting input (${e.message})`));
    child.on("error", (e) => fail(`failed to start: ${e.message}`));
  }

  /** `started` gets the client as soon as its program runs, before it has answered: whoever ends IMPEX meanwhile can close it. */
  static async connect(name: string, cfg: McpServerConfig, opts: { timeoutMs: number; started?: (client: McpClient) => void }): Promise<McpClient> {
    if (cfg.missingEnv?.length) {
      throw new Error(`MCP server "${name}" needs ${cfg.missingEnv.join(", ")} (referenced in impex.mcp.json but not set in the environment or .env).`);
    }
    const env = { ...baseEnv(), ...GIT_WALL, ...cfg.env };
    const planned = planSpawn(cfg.command, cfg.args ?? [], env);
    const plan = { ...planned, ...fencedPlan(planned.file, planned.args, { ...fenceNeeds(cfg.args ?? [], cfg.cwd), egress: "service" }) };
    const child = spawn(plan.file, plan.args, {
      cwd: cfg.cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsVerbatimArguments: plan.windowsVerbatimArguments,
      windowsHide: true,
    });
    const client = new McpClient(name, child);
    opts.started?.(client);
    try {
      await client.request("initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "impex-core", version: "0.1.0" },
      }, opts.timeoutMs);
      client.notify("notifications/initialized");
      return client;
    } catch (e) {
      client.close();
      throw e;
    }
  }

  async listTools(timeoutMs = 15_000): Promise<McpToolInfo[]> {
    const all: McpToolInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const res = (await this.request("tools/list", cursor ? { cursor } : {}, timeoutMs)) as { tools?: McpToolInfo[]; nextCursor?: string };
      all.push(...(res.tools ?? []));
      cursor = res.nextCursor;
      if (!cursor) break;
    }
    return all;
  }

  async callTool(name: string, args: unknown, signal: AbortSignal, timeoutMs = 120_000): Promise<{ text: string; isError: boolean; images?: Array<{ mediaType: string; data: string }> }> {
    const res = (await this.request("tools/call", { name, arguments: args ?? {} }, timeoutMs, signal)) as {
      content?: Array<{ type: string; text?: string; [k: string]: unknown }>;
      structuredContent?: unknown;
      isError?: boolean;
    };
    // Pictures (a browser screenshot) go to the model as pictures; other kinds are named, not dumped.
    const images: Array<{ mediaType: string; data: string }> = [];
    const parts = (res.content ?? []).map((c) => {
      if (c.type === "text") return c.text ?? "";
      if (c.type === "image" && typeof c.data === "string" && images.length < 4) {
        images.push({ mediaType: typeof c.mimeType === "string" ? c.mimeType : "image/png", data: c.data });
        return "[picture attached]";
      }
      return `[${c.type} content omitted]`;
    });
    if (parts.length === 0 && res.structuredContent !== undefined) parts.push(JSON.stringify(res.structuredContent));
    return { text: parts.join("\n"), isError: res.isError === true, ...(images.length ? { images } : {}) };
  }

  close(): void {
    if (!this.exited) {
      this.child.stdin?.end();
      this.child.kill();
    }
  }

  private send(msg: object): void {
    if (this.exited || !this.child.stdin?.writable) return;
    this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  }

  private notify(method: string, params?: object): void {
    this.send(params ? { method, params } : { method });
  }

  private request(method: string, params: object, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
    if (this.exited) return Promise.reject(new Error(`MCP server "${this.name}" ${this.exited}`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        this.pending.delete(id);
      };
      const timer = setTimeout(() => {
        cleanup();
        this.notify("notifications/cancelled", { requestId: id, reason: "timed out" });
        reject(new Error(`MCP server "${this.name}" timed out on ${method} after ${timeoutMs}ms`));
      }, timeoutMs);
      const onAbort = () => {
        cleanup();
        this.notify("notifications/cancelled", { requestId: id, reason: "cancelled by user" });
        reject(new Error(`MCP call ${method} was cancelled`));
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, {
        resolve: (v) => (cleanup(), resolve(v)),
        reject: (e) => (cleanup(), reject(e)),
      });
      this.send({ id, method, params });
    });
  }

  private onLine(line: string): void {
    let msg: RpcMessage;
    try {
      msg = JSON.parse(line) as RpcMessage;
    } catch {
      return; // servers sometimes log to stdout; ignore non-JSON lines
    }
    if (msg.method !== undefined) {
      // Server -> client request: answer pings, refuse anything else we don't support.
      if (msg.id === undefined) return;
      if (msg.method === "ping") this.send({ id: msg.id, result: {} });
      else this.send({ id: msg.id, error: { code: -32601, message: `Method not supported by IMPEX: ${msg.method}` } });
      return;
    }
    const p = msg.id === undefined ? undefined : this.pending.get(Number(msg.id)); // some servers echo ids as strings
    if (!p) return;
    if (msg.error) p.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
    else p.resolve(msg.result);
  }
}
