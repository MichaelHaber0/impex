// Connections (ADR-0024): hosted MCP servers IMPEX is connected to, added while it runs, by Michael in the
// chat window or by IMPEX itself with connect_service. impex.mcp.json stays the list for servers that run
// as programs on this PC; this file never starts a program, it only talks HTTPS.
// Each connection's tools form an on-demand group named after it, so a connection costs nothing in the
// prompt until a task needs it. Stored in data/connections.json, sign-in tokens included.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { registerHint } from "../brain/intent.ts";
import { McpAuthRequired, McpHttpClient, isAllowedRemote, type McpConnection } from "../mcp/http.ts";
import { authorizationUrl, discoverAuth, exchangeCode, pkce, refreshTokens, registerClient, type AuthServer, type OAuthClient, type Tokens } from "../mcp/oauth.ts";
import { mcpTools } from "../mcp/tools.ts";
import type { Logger } from "../shared/logger.ts";
import type { ToolRegistry } from "../tools/registry.ts";
import { findInCatalog } from "./catalog.ts";
import { apiMethod, apiTool, isPublicApiUrl, type ApiMethod } from "./api.ts";
import type { SecretVault } from "../secrets/vault.ts";

export interface StoredConnection {
  name: string;
  title: string;
  url: string;
  about: string;
  keywords?: string[];
  allowedTools?: string[];
  readOnlyTools?: string[];
  addedAt: string;
  credentialHeader?: string;
  apiMethod?: ApiMethod;
  auth?: { server: AuthServer; client: OAuthClient; tokens?: Tokens; redirectUri?: string };
}

export type ConnectionStatus = "connected" | "sign_in" | "error";

export interface ConnectionView {
  name: string;
  title: string;
  url: string;
  about: string;
  status: ConnectionStatus;
  /** How many of its tools IMPEX can use, and how many more the server has that were left out. */
  tools: number;
  hidden: number;
  error?: string;
  /** sign_in: the page Michael has to open. */
  signInUrl?: string;
  usesKey?: boolean;
  apiMethod?: ApiMethod;
  addedAt: string;
}

export interface ConnectionSpec {
  /** A catalog id ("notion") or a name for the new connection. */
  name: string;
  url?: string;
  title?: string;
  about?: string;
  tools?: string[];
  credential?: { header: string; value: string };
  apiMethod?: ApiMethod;
}

export interface ConnectionsOptions {
  file: string;
  tools: ToolRegistry;
  logger: Logger;
  /** Where the service sends Michael back after signing in; undefined when no local web server is running. */
  redirectUri: () => string | undefined;
  /** Opens a page in Michael's browser. */
  openUrl?: (url: string) => void;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  timeoutMs?: number;
  vault?: SecretVault;
}

export interface Connections {
  list(): ConnectionView[];
  get(name: string): ConnectionView | undefined;
  /** Add (or replace) a connection and connect it. A service that wants a sign-in comes back as "sign_in". */
  add(spec: ConnectionSpec): Promise<ConnectionView>;
  remove(name: string): boolean;
  /** Try again (after an error, or to restart a sign-in). */
  reconnect(name: string): Promise<ConnectionView>;
  /** The service sent Michael back: finish the sign-in. */
  finishSignIn(state: string, code: string | undefined, error?: string): Promise<{ ok: boolean; name?: string; message: string }>;
  /** Connect everything stored. Failures are recorded per connection, never thrown. */
  connectAll(): Promise<void>;
  close(): void;
}

const NAME = /^[a-z0-9][a-z0-9_-]{1,31}$/;
// A server with hundreds of tools would not fit in any prompt; without a chosen list only the first few are offered.
const MAX_TOOLS = 30;
const SIGN_IN_TTL_MS = 15 * 60_000;
const RESERVED_HEADERS = /^(?:accept|connection|content-.+|cookie2?|expect|forwarded|host|keep-alive|mcp-.+|origin|proxy-.+|referer|sec-.+|te|trailer|transfer-encoding|upgrade|via|x-forwarded-.+)$/i;

export function slug(text: string): string {
  return text.toLowerCase().replace(/^https?:\/\//, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "connection";
}

interface Live {
  status: ConnectionStatus;
  client?: McpConnection;
  toolNames: string[];
  hidden: number;
  error?: string;
  signInUrl?: string;
}

export function createConnections(o: ConnectionsOptions): Connections {
  const fetchFn = o.fetch ?? globalThis.fetch;
  const now = o.now ?? Date.now;
  fs.mkdirSync(path.dirname(o.file), { recursive: true });
  let stored: StoredConnection[] = [];
  try {
    const data = JSON.parse(fs.readFileSync(o.file, "utf8")) as { connections?: StoredConnection[] };
    if (Array.isArray(data.connections)) stored = data.connections.filter((c) => c && NAME.test(c.name) && typeof c.url === "string" && isAllowedRemote(c.url) &&
      (c.apiMethod === undefined || (apiMethod.safeParse(c.apiMethod).success && isPublicApiUrl(c.url))));
  } catch {
    // missing or unreadable: no connections yet
  }
  const persist = () => {
    const tmp = `${o.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, connections: stored }, null, 2), "utf8");
    fs.renameSync(tmp, o.file);
  };
  const live = new Map<string, Live>();
  const pending = new Map<string, { name: string; verifier: string; redirectUri: string; at: number }>();
  const refreshing = new Map<Live, Promise<string | undefined>>();
  const disconnected = (): Live => ({ status: "error", toolNames: [], hidden: 0, error: "Not connected yet." });
  const current = (c: StoredConnection, l: Live) => stored.includes(c) && live.get(c.name) === l;
  const requireCurrent = (c: StoredConnection, l: Live) => {
    if (!current(c, l)) throw new Error("This connection was removed or replaced.");
  };
  const clearPending = (name: string) => {
    for (const [k, p] of pending) if (p.name === name || now() - p.at > SIGN_IN_TTL_MS) pending.delete(k);
  };
  const view = (c: StoredConnection): ConnectionView => {
    const l = live.get(c.name) ?? disconnected();
    return {
      name: c.name, title: c.title, url: c.url, about: c.about, status: l.status, tools: l.toolNames.length, hidden: l.hidden, addedAt: c.addedAt,
      ...(l.error ? { error: l.error } : {}),
      ...(l.signInUrl ? { signInUrl: l.signInUrl } : {}),
      ...(c.credentialHeader ? { usesKey: true } : {}),
      ...(c.apiMethod ? { apiMethod: c.apiMethod } : {}),
    };
  };
  const detail = (e: unknown) => o.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 300);
  const credentialName = (c: StoredConnection) => `connector.${c.name}`;
  function credentialValue(c: StoredConnection): string {
    if (!stored.includes(c)) throw new Error("This connection was removed or replaced.");
    if (o.vault?.state() !== "unlocked") throw new Error("Unlock the IMPEX vault to use this connection.");
    const value = o.vault.get(credentialName(c));
    if (!value) throw new Error("Open connector setup to save its API credential again.");
    return value;
  }

  function unregister(l: Live): void {
    if (l.toolNames.length) o.tools.remove(l.toolNames);
    l.client?.close();
    l.toolNames = [];
    l.hidden = 0;
    delete l.client;
  }

  function drop(name: string): void {
    const l = live.get(name);
    if (!l) return;
    live.delete(name);
    unregister(l);
  }

  /** The access token to send, refreshed shortly before it expires. One refresh at a time per connection. */
  function bearerFor(c: StoredConnection, l: Live): () => Promise<string | undefined> {
    return async () => {
      requireCurrent(c, l);
      const auth = c.auth;
      const t = auth?.tokens;
      if (!auth || !t) return undefined;
      if (!t.expiresAt || t.expiresAt - now() > 60_000 || !t.refreshToken) return t.accessToken;
      let run = refreshing.get(l);
      if (!run) {
        run = refreshTokens(auth.server, auth.client, t.refreshToken, fetchFn, now)
          .then((fresh) => {
            if (!current(c, l) || c.auth !== auth || auth.tokens !== t) return undefined;
            auth.tokens = fresh;
            persist();
            return fresh.accessToken;
          })
          .catch((e: unknown) => {
            o.logger.warn("connection_refresh_failed", { name: c.name, detail: detail(e) });
            return t.accessToken; // let the server decide; a 401 starts a new sign-in
          })
          .finally(() => refreshing.delete(l));
        refreshing.set(l, run);
      }
      return run;
    };
  }

  /** Begin a sign-in: find the service's sign-in page, register IMPEX with it, and open the page. */
  async function startSignIn(c: StoredConnection, l: Live, hint?: string): Promise<void> {
    requireCurrent(c, l);
    const redirectUri = o.redirectUri();
    if (!redirectUri) {
      Object.assign(l, { status: "error", error: "Signing in needs the IMPEX window running (npm run app), so the service can send Michael back to this computer." });
      return;
    }
    const server = await discoverAuth(c.url, fetchFn, hint);
    requireCurrent(c, l);
    // A client registered for another return address (the port changed) cannot be reused.
    const client = c.auth?.client && c.auth.server.authorizationEndpoint === server.authorizationEndpoint && c.auth.redirectUri === redirectUri
      ? c.auth.client
      : await registerClient(server, redirectUri, fetchFn);
    requireCurrent(c, l);
    c.auth = { server, client, redirectUri };
    persist();
    const { verifier, challenge } = pkce();
    const state = randomBytes(24).toString("base64url");
    clearPending(c.name);
    pending.set(state, { name: c.name, verifier, redirectUri, at: now() });
    const signInUrl = authorizationUrl(server, client, { redirectUri, challenge, state });
    Object.assign(l, { status: "sign_in", signInUrl });
    delete l.error;
    try {
      o.openUrl?.(signInUrl);
    } catch {
      // the Connections page shows the link as well
    }
    o.logger.info("connection_sign_in_started", { name: c.name });
  }

  async function connect(c: StoredConnection, allowSignIn: boolean): Promise<void> {
    drop(c.name);
    clearPending(c.name);
    const l = disconnected();
    live.set(c.name, l);
    try {
      const header = c.credentialHeader;
      if (c.apiMethod) {
        if (header) credentialValue(c);
        const tool = apiTool({ name: c.name, title: c.title, url: c.url, method: c.apiMethod, fetch: o.fetch,
          ...(header ? { credential: () => ({ header, value: credentialValue(c) }) } : {}) });
        o.tools.add([tool]);
        o.tools.describeGroup(c.name, c.about);
        registerHint(c.name, [c.name, c.title]);
        Object.assign(l, { status: "connected", toolNames: [tool.name] });
        delete l.error;
        return;
      }
      const client = await McpHttpClient.connect(c.name, {
        url: c.url, timeoutMs: o.timeoutMs ?? 30_000, ...(o.fetch ? { fetch: o.fetch } : {}),
        ...(header ? { credentialHeaders: () => ({ [header]: credentialValue(c) }) } : { bearer: bearerFor(c, l) }),
      });
      if (!current(c, l)) {
        client.close();
        return;
      }
      l.client = client;
      // A call can meet an expired sign-in at any time: say so plainly and flip the connection to "sign in".
      const guarded: McpConnection = {
        name: c.name,
        async listTools(ms) {
          const listed = await client.listTools(ms);
          const secret = header ? credentialValue(c) : undefined;
          return secret ? listed.filter((tool) => !JSON.stringify(tool).includes(secret)) : listed;
        },
        close: () => client.close(),
        async callTool(tool, args, signal, ms) {
          requireCurrent(c, l);
          const secret = header ? credentialValue(c) : undefined;
          try {
            const result = await client.callTool(tool, args, signal, ms);
            if (secret) {
              const token = secret.replace(/^(?:Bearer|Basic)\s+/i, "");
              result.text = result.text.split(secret).join("[REDACTED]").split(token).join("[REDACTED]");
            }
            return result;
          } catch (e) {
            if (header) throw new Error(`${c.title} could not complete the request. Check the connection and its API credential.`);
            if (!(e instanceof McpAuthRequired)) throw e;
            if (current(c, l) && l.client === client) {
              unregister(l);
              if (c.auth?.tokens) delete c.auth.tokens;
              persist();
              await startSignIn(c, l, e.resourceMetadataUrl).catch((err: unknown) => Object.assign(l, { status: "error", error: detail(err) }));
            }
            throw new Error(`${c.title} needs Michael to sign in again. The sign-in page was opened on his PC; it is also under Connections in the IMPEX window.`);
          }
        },
      };
      const all = await mcpTools(c.name, guarded, {
        deferred: c.about,
        ...(c.allowedTools ? { allowedTools: c.allowedTools } : {}),
        ...(c.readOnlyTools ? { readOnlyTools: c.readOnlyTools } : {}),
      }, (tool, why) => { if (!header) o.logger.warn("mcp_tool_skipped", { server: c.name, tool, reason: why }); });
      if (!current(c, l)) return;
      const offered = c.allowedTools ? all : all.slice(0, MAX_TOOLS);
      // A stored connection may clash with a tool that appeared since: keep what does not clash.
      const fresh = offered.filter((t) => !o.tools.get(t.name));
      if (fresh.length === 0) throw new Error("The connector offered no usable tools. Check its tool list and your account permissions.");
      o.tools.add(fresh);
      if (fresh[0]?.group) o.tools.describeGroup(fresh[0].group, c.about);
      registerHint(fresh[0]?.group ?? c.name, [c.name, c.title, ...(c.keywords ?? [])]);
      Object.assign(l, { status: "connected", toolNames: fresh.map((t) => t.name), hidden: all.length - fresh.length });
      delete l.error;
      o.logger.info("connection_ready", { name: c.name, tools: fresh.length });
    } catch (e) {
      if (!current(c, l)) return;
      unregister(l);
      if (c.credentialHeader) {
        Object.assign(l, { status: "error", error: o.vault?.state() === "unlocked"
          ? "The connector could not be reached or refused the API credential. Check the endpoint and credential."
          : "Unlock the IMPEX vault to use this connection." });
        return;
      }
      if (e instanceof McpAuthRequired && allowSignIn) {
        if (c.auth?.tokens) delete c.auth.tokens; // they were refused
        try {
          await startSignIn(c, l, e.resourceMetadataUrl);
        } catch (err) {
          Object.assign(l, { status: "error", error: detail(err) });
        }
        return;
      }
      Object.assign(l, { status: "error", error: e instanceof McpAuthRequired ? "It needs a sign-in. Open Connections in the IMPEX window and press Sign in." : detail(e) });
      delete l.signInUrl;
      o.logger.warn("connection_failed", { name: c.name, detail: l.error });
    }
  }

  return {
    list: () => stored.map(view),
    get: (name) => {
      const c = stored.find((x) => x.name === name);
      return c ? view(c) : undefined;
    },

    async add(spec) {
      const method = spec.apiMethod === undefined ? undefined : apiMethod.parse(spec.apiMethod);
      const known = method ? undefined : findInCatalog(spec.url ?? spec.name);
      const url = spec.url ?? known?.url;
      if (!url) throw new Error(`"${spec.name}" is not a connector IMPEX knows by name. Give its https address (find_connectors searches for one).`);
      if (!isAllowedRemote(url)) throw new Error("A connection's address must start with https://");
      if (method && !isPublicApiUrl(url)) throw new Error("Use a public HTTPS endpoint for a direct API connection.");
      const name = known?.id ?? slug(spec.name);
      if (!NAME.test(name)) throw new Error("A connection needs a short name: letters, digits, - or _.");
      if (o.tools.groups().some((g) => g.name === name) && !stored.some((c) => c.name === name)) throw new Error(`The name "${name}" is already used by a tool group. Choose another name.`);
      const tools = spec.tools?.length ? spec.tools : known?.tools;
      const entry: StoredConnection = {
        name,
        title: (spec.title ?? known?.title ?? spec.name).slice(0, 60),
        url,
        about: (spec.about ?? known?.about ?? `tools from ${new URL(url).hostname}`).replace(/\s+/g, " ").slice(0, 200),
        addedAt: new Date(now()).toISOString(),
        ...(known?.keywords ? { keywords: known.keywords } : {}),
        ...(tools ? { allowedTools: tools } : {}),
        ...(known?.readOnlyTools ? { readOnlyTools: known.readOnlyTools } : {}),
        ...(method ? { apiMethod: method } : {}),
      };
      const previous = stored.find((c) => c.name === name);
      if (previous?.credentialHeader && (previous.url !== url || previous.apiMethod !== method)) throw new Error("Remove the existing key-based connector before changing its endpoint or method.");
      if (spec.credential) {
        const { header, value } = spec.credential;
        if (!/^[a-z0-9][a-z0-9-]{0,79}$/i.test(header) || RESERVED_HEADERS.test(header)) throw new Error("Use the API header name documented by the connector.");
        if (!value || !/^[\x20-\x7e]+$/.test(value) || value.length > 8192) throw new Error("Enter a valid API header value.");
        if (o.vault?.state() !== "unlocked") throw new Error("Unlock the IMPEX vault first.");
        o.vault.put(credentialName(entry), value);
        entry.credentialHeader = header.toLowerCase();
      } else if (previous?.credentialHeader) entry.credentialHeader = previous.credentialHeader;
      else if (!method && previous?.auth && previous.url === url) entry.auth = { ...previous.auth };
      stored = [...stored.filter((c) => c.name !== name), entry];
      persist();
      await connect(entry, true);
      if (!stored.includes(entry)) throw new Error("This connection was removed or replaced.");
      return view(entry);
    },

    remove(name) {
      const entry = stored.find((c) => c.name === name);
      if (!entry) return false;
      if (entry.credentialHeader) {
        if (o.vault?.state() !== "unlocked") throw new Error("Unlock the IMPEX vault before removing this connection.");
        o.vault.remove(credentialName(entry));
      }
      drop(name);
      stored = stored.filter((c) => c.name !== name);
      clearPending(name);
      persist();
      return true;
    },

    async reconnect(name) {
      const c = stored.find((x) => x.name === name);
      if (!c) throw new Error(`No connection named ${name}.`);
      await connect(c, true);
      if (!stored.includes(c)) throw new Error("This connection was removed or replaced.");
      return view(c);
    },

    async finishSignIn(state, code, error) {
      const p = pending.get(state);
      if (!p || now() - p.at > SIGN_IN_TTL_MS) return { ok: false, message: "This sign-in link has expired. Start again from Connections in the IMPEX window." };
      pending.delete(state);
      const c = stored.find((x) => x.name === p.name);
      const l = live.get(p.name);
      if (!c?.auth || !l) return { ok: false, message: "That connection no longer exists." };
      if (error || !code) {
        Object.assign(l, { status: "error", error: `The sign-in was not completed${error ? ` (${error.slice(0, 80)})` : ""}.` });
        delete l.signInUrl;
        return { ok: false, name: c.name, message: `${c.title}: the sign-in was not completed.` };
      }
      try {
        const tokens = await exchangeCode(c.auth.server, c.auth.client, { code, verifier: p.verifier, redirectUri: p.redirectUri }, fetchFn, now);
        requireCurrent(c, l);
        c.auth.tokens = tokens;
        persist();
      } catch (e) {
        Object.assign(l, { status: "error", error: detail(e) });
        delete l.signInUrl;
        return { ok: false, name: c.name, message: `${c.title}: ${detail(e)}` };
      }
      await connect(c, false);
      const after = live.get(c.name);
      if (!stored.includes(c) || !after) return { ok: false, name: c.name, message: "This connection was removed or replaced." };
      return after.status === "connected"
        ? { ok: true, name: c.name, message: `${c.title} is connected (${after.toolNames.length} tools).` }
        : { ok: false, name: c.name, message: `${c.title}: signed in, but connecting failed: ${after.error ?? "unknown error"}` };
    },

    async connectAll() {
      // A connection that needs a new sign-in waits for Michael: start-up never opens browser pages by itself.
      await Promise.all(stored.map((c) => connect(c, false)));
    },

    close() {
      pending.clear();
      for (const name of [...live.keys()]) drop(name);
    },
  };
}
