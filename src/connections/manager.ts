// Connections (ADR-0024): hosted MCP servers IMPEX is connected to, added while it runs, by Michael in the
// chat window or by IMPEX itself with connect_service. impex.mcp.json stays the list for servers that run
// as programs on this PC; this file never starts a program, it only talks HTTPS.
// Each connection's tools form an on-demand group named after it, so a connection costs nothing in the
// prompt until a task needs it. Stored in data/connections.json, sign-in tokens included.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { registerHint } from "../brain/intent.ts";
import { McpAuthRequired, McpHttpError, McpHttpClient, isAllowedRemote, type McpConnection } from "../mcp/http.ts";
import { authorizationUrl, discoverAuth, exchangeCode, pkce, refreshTokens, registerClient, OAuthTokenError, type AuthServer, type OAuthClient, type Tokens } from "../mcp/oauth.ts";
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
  credentialRef?: string;
  apiMethod?: ApiMethod;
  auth?: { server: AuthServer; client: OAuthClient; tokens?: Tokens; redirectUri?: string };
}

export type ConnectionStatus = "connected" | "configured" | "sign_in" | "error";

export interface ConnectionView {
  name: string;
  title: string;
  url: string;
  about: string;
  status: ConnectionStatus;
  /** How many of its tools IMPEX can use, and how many more the server has that were left out. */
  tools: number;
  hidden: number;
  groups?: string[];
  error?: string;
  /** sign_in: the page Michael has to open. */
  signInUrl?: string;
  usesKey?: boolean;
  apiMethod?: ApiMethod;
  addedAt: string;
  evidence?: { kind: "tool_discovery" | "operation"; at: string; credentialPresented: boolean };
  /**
   * True only after a real request to the service succeeded (a read-only check at connect time, or a tool call).
   * "connected" alone means the tool list loaded: many services list their tools without checking the sign-in.
   */
  verified?: boolean;
  /** Its key is in the vault, which is locked: it reconnects by itself when the vault is unlocked. */
  waitingForVault?: boolean;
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
  /** How long the read-only sign-in check at connect time may take. */
  probeTimeoutMs?: number;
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
  /** The vault was unlocked: connect every key-based connection that was waiting for it. */
  reconnectLocked(): Promise<void>;
  close(): void;
}

const NAME = /^[a-z0-9][a-z0-9_-]{1,31}$/;
// Keep each deferred tool group small enough to load on demand.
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
  groups?: string[];
  error?: string;
  signInUrl?: string;
  evidence?: ConnectionView["evidence"];
  /** The vault was locked when this was tried. */
  waitingForVault?: boolean;
  /** The service refused the last call in a way that looks like a sign-in problem; cleared by the next success. */
  refused?: string;
}

/** A tool error that reads like a rejected sign-in (not a missing permission on one item). Short texts only: a long one is content. */
export function looksLikeAuthRefusal(text: string): boolean {
  return text.length <= 600 && /\b(401|unauthori[sz]ed|unauthenticated|not authenticated|authentication (?:failed|required|error)|bad credentials|invalid[ _-](?:api[ _-]?key|token|credentials?|grant)|(?:token|session|api key) (?:has |is )?(?:expired|revoked|invalid)|expired (?:token|session))\b/i.test(text);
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
    renameRetry(tmp, o.file);
  };
  const live = new Map<string, Live>();
  const verifying = new Set<string>();
  let closed = false;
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
    const active = live.get(c.name) ?? disconnected();
    const locked = Boolean(c.credentialHeader && o.vault?.state() !== "unlocked");
    const l = locked
      ? { ...active, status: "error" as const, error: "Unlock the IMPEX vault to use this connection. It reconnects by itself then." }
      : active.refused && active.status === "connected" ? { ...active, status: "error" as const, error: active.refused }
      : active;
    return {
      name: c.name, title: c.title, url: c.url, about: c.about, status: l.status, tools: l.toolNames.length, hidden: l.hidden, addedAt: c.addedAt,
      ...(l.error ? { error: l.error } : {}),
      ...(l.groups?.length ? { groups: l.groups } : {}),
      ...(l.signInUrl ? { signInUrl: l.signInUrl } : {}),
      ...(c.credentialHeader ? { usesKey: true } : {}),
      ...(c.apiMethod ? { apiMethod: c.apiMethod } : {}),
      ...(l.evidence ? { evidence: l.evidence } : {}),
      ...(l.status === "connected" ? { verified: l.evidence?.kind === "operation" } : {}),
      ...(locked || active.waitingForVault ? { waitingForVault: true } : {}),
    };
  };
  const detail = (e: unknown) => o.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 300);
  const credentialName = (c: StoredConnection) => c.credentialRef ? `connector.${c.name}.${c.credentialRef}` : `connector.${c.name}`;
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
    delete l.groups;
    delete l.client;
  }

  function drop(name: string): void {
    const l = live.get(name);
    if (!l) return;
    live.delete(name);
    unregister(l);
  }

  /** The access token to send, refreshed shortly before it expires. One refresh at a time per connection. */
  function bearerFor(c: StoredConnection, l: Live): (rejected?: string) => Promise<string | undefined> {
    return async (rejected) => {
      requireCurrent(c, l);
      const auth = c.auth;
      const t = auth?.tokens;
      if (!auth || !t) return undefined;
      if (rejected && t.accessToken !== rejected) return t.accessToken;
      if (!t.refreshToken || !rejected && (!t.expiresAt || t.expiresAt - now() > 60_000)) return t.accessToken;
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
            o.logger.warn("connection_refresh_failed", { name: c.name });
            if (e instanceof OAuthTokenError && e.needsSignIn) return t.accessToken;
            if (!rejected && t.expiresAt && t.expiresAt > now()) return t.accessToken;
            throw new Error(`${c.title} could not refresh its sign-in right now. Try again shortly.`);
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

  function providerHeaders(c: StoredConnection) {
    return c.name === "github" && c.url === findInCatalog("github")?.url ? { "X-MCP-Toolsets": "all" } : undefined;
  }

  function credentialError(c: StoredConnection, error: unknown): string {
    if (o.vault?.state() !== "unlocked") return "Unlock the IMPEX vault to use this connection.";
    if (error instanceof McpAuthRequired) return `${c.title} rejected the credential. Check that it is active and issued for this connector.`;
    if (error instanceof McpHttpError) {
      if (error.status === 403) return `${c.title} denied access. Check token permissions, account settings and organization approval.`;
      if (error.status === 429) return `${c.title} is rate limiting requests. Try again shortly.`;
      if (error.status === 404 || error.status === 410) return `${c.title} could not find the connector endpoint (HTTP ${error.status}). Check the service’s current MCP address.`;
      if (error.status >= 500) return `${c.title} is temporarily unavailable (HTTP ${error.status}).`;
      return `${c.title} refused the MCP request (HTTP ${error.status}). Check the configured connector.`;
    }
    if (error instanceof Error && (error.message === noTools || error.message === "Open connector setup to save its API credential again.")) return error.message;
    return `${c.title} could not finish connecting. Check network access and the service’s MCP endpoint.`;
  }

  type Prepared = { client: McpHttpClient; listed: Awaited<ReturnType<McpHttpClient["listTools"]>> };
  const noTools = "The connector offered no usable tools. Check its tool list and your account permissions.";

  async function connect(c: StoredConnection, allowSignIn: boolean, prepared?: Prepared): Promise<void> {
    drop(c.name);
    clearPending(c.name);
    const l = disconnected();
    live.set(c.name, l);
    const provider = findInCatalog(c.name);
    if (provider?.keySetup && findInCatalog(c.url)?.id !== provider.id) {
      l.error = `Connect ${provider.title} through its official endpoint in Settings → Connectors.`;
      return;
    }
    try {
      const header = c.credentialHeader;
      if (c.apiMethod) {
        if (header) credentialValue(c);
        const tool = apiTool({
          name: c.name, title: c.title, url: c.url, method: c.apiMethod, fetch: o.fetch,
          ...(header ? { credential: () => ({ header, value: credentialValue(c) }) } : {}),
          onStatus(status) {
            if (!current(c, l)) return;
            if (status >= 200 && status < 300) {
              l.status = "connected";
              l.evidence = { kind: "operation", at: new Date(now()).toISOString(), credentialPresented: Boolean(header) };
              delete l.error;
            } else if (status === 401 || status === 403) {
              Object.assign(l, { status: "error", error: `${c.title} denied this API request (HTTP ${status}). Check its credential and permissions.` });
            }
          },
        });
        o.tools.add([tool]);
        o.tools.describeGroup(c.name, c.about);
        registerHint(c.name, [c.name, c.title]);
        Object.assign(l, { status: "configured", toolNames: [tool.name] });
        delete l.error;
        return;
      }
      const client = prepared?.client ?? await McpHttpClient.connect(c.name, {
        url: c.url, headers: providerHeaders(c), timeoutMs: o.timeoutMs ?? 30_000, ...(o.fetch ? { fetch: o.fetch } : {}),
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
          const listed = prepared?.listed ?? await client.listTools(ms);
          const secret = header ? credentialValue(c) : undefined;
          return secret ? listed.filter((tool) => !JSON.stringify(tool).includes(secret)) : listed;
        },
        close: () => client.close(),
        async callTool(tool, args, signal, ms) {
          requireCurrent(c, l);
          const secret = header ? credentialValue(c) : undefined;
          try {
            const result = await client.callTool(tool, args, signal, ms);
            if (!result.isError && current(c, l)) {
              l.evidence = { kind: "operation", at: new Date(now()).toISOString(), credentialPresented: Boolean(header || c.auth?.tokens) };
              delete l.refused;
            } else if (result.isError && current(c, l) && looksLikeAuthRefusal(result.text)) {
              // The tool list loaded, but the service turns the real request away: do not go on calling it "connected".
              l.refused = `${c.title} refused the last request in a way that looks like a sign-in problem. Reconnect it under Connectors.`;
              o.logger.warn("connection_refused", { name: c.name });
            }
            if (secret) {
              const token = secret.replace(/^(?:Bearer|Basic)\s+/i, "");
              result.text = result.text.split(secret).join("[REDACTED]").split(token).join("[REDACTED]");
            }
            return result;
          } catch (e) {
            if (header) {
              const message = credentialError(c, e);
              if (e instanceof McpAuthRequired && current(c, l)) {
                unregister(l);
                Object.assign(l, { status: "error", error: message });
              }
              throw new Error(message);
            }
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
      // A stored connection may clash with a tool that appeared since: keep what does not clash.
      const fresh = all.filter((t) => !o.tools.get(t.name));
      if (fresh.length === 0) throw new Error(noTools);
      const primary = fresh[0]?.group ?? c.name;
      const groups = [primary];
      for (let offset = MAX_TOOLS; offset < fresh.length; offset += MAX_TOOLS) {
        let group = `${primary}-${groups.length + 1}`;
        while (o.tools.groups().some((item) => item.name === group)) group += "-more";
        groups.push(group);
        for (const tool of fresh.slice(offset, offset + MAX_TOOLS)) tool.group = group;
      }
      o.tools.add(fresh);
      for (const group of groups) {
        const examples = fresh.filter((tool) => tool.group === group).slice(0, 8).map((tool) => tool.name.split("__")[1]).join(", ");
        o.tools.describeGroup(group, group === primary ? c.about : `${c.title} tools including ${examples}`);
      }
      registerHint(primary, [c.name, c.title, ...(c.keywords ?? [])]);
      Object.assign(l, { status: "connected", groups, toolNames: fresh.map((t) => t.name), hidden: all.length - fresh.length });
      l.evidence = { kind: "tool_discovery", at: new Date(now()).toISOString(), credentialPresented: Boolean(header || c.auth?.tokens) };
      delete l.error;
      // Prove the sign-in with one harmless read where the catalog names one; otherwise the first tool call proves it.
      const probe = provider?.url === c.url ? provider.probe : undefined;
      if (probe && fresh.some((t) => t.name.split("__")[1] === probe.tool)) {
        const ms = o.probeTimeoutMs ?? 15_000;
        try {
          const result = await client.callTool(probe.tool, probe.args ?? {}, AbortSignal.timeout(ms), ms);
          if (!current(c, l)) return;
          if (!result.isError) l.evidence = { kind: "operation", at: new Date(now()).toISOString(), credentialPresented: Boolean(header || c.auth?.tokens) };
          else if (looksLikeAuthRefusal(result.text)) l.refused = `${c.title} listed its tools but refused a real request: the sign-in or key is not working. Reconnect it under Connectors.`;
        } catch (e) {
          if (e instanceof McpAuthRequired) throw e; // handled below like any refused sign-in
          // a slow or failing check leaves it unverified; the first tool call settles it
        }
        if (!current(c, l)) return;
      }
      o.logger.info("connection_ready", { name: c.name, tools: fresh.length, verified: l.evidence?.kind === "operation" && !l.refused });
    } catch (e) {
      if (!current(c, l)) return;
      unregister(l);
      if (c.credentialHeader) {
        const waiting = o.vault?.state() !== "unlocked";
        Object.assign(l, { status: "error", error: credentialError(c, e), ...(waiting ? { waitingForVault: true } : {}) });
        // Bug: this failed without a trace, so key-based connectors looked forgotten after every restart.
        o.logger.warn(waiting ? "connection_waiting_for_vault" : "connection_failed", { name: c.name, detail: l.error });
        return;
      }
      if (e instanceof McpAuthRequired && allowSignIn) {
        if (c.auth?.tokens) { delete c.auth.tokens; persist(); } // they were refused
        try {
          await startSignIn(c, l, e.resourceMetadataUrl);
        } catch (err) {
          Object.assign(l, { status: "error", error: detail(err) });
        }
        return;
      }
      const message = e instanceof McpAuthRequired ? "Sign in again from Connectors."
        : e instanceof McpHttpError && (e.status === 404 || e.status === 410) ? `The provider returned HTTP ${e.status}. Check that the address is an active MCP endpoint. For a REST API, choose HTTPS API during setup.`
        : detail(e);
      Object.assign(l, { status: e instanceof McpAuthRequired ? "sign_in" : "error", error: message });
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
      if (closed) throw new Error("Connections are closed.");
      const known = method ? undefined : findInCatalog(spec.url ?? spec.name);
      const namedProvider = findInCatalog(spec.name);
      if (namedProvider?.keySetup && (method || spec.url && findInCatalog(spec.url)?.id !== namedProvider.id)) {
        throw new Error(`Use the official ${namedProvider.title} setup or choose a different connection name for this endpoint.`);
      }
      const url = known?.keySetup ? known.url : spec.url ?? known?.url;
      if (!url) throw new Error(`"${spec.name}" is not a connector IMPEX knows by name. Give its https address (find_connectors searches for one).`);
      if (URL.parse(url)?.username || URL.parse(url)?.password) throw new Error("Remove credentials from the connector URL and use private setup.");
      if (!isAllowedRemote(url)) throw new Error("A connection's address must start with https://");
      if (method && !isPublicApiUrl(url)) throw new Error("Use a public HTTPS endpoint for a direct API connection.");
      const name = known?.id ?? slug(spec.name);
      if (known?.keySetup && !spec.credential && !stored.some((c) => c.name === name && c.credentialHeader && c.url === url)) {
        throw new Error(`Use the private setup page to enter your ${known.keySetup.label}.`);
      }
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
      let prepared: Prepared | undefined;
      let candidate: string | undefined;
      if (spec.credential) {
        const header = spec.credential.header.trim().toLowerCase();
        const value = spec.credential.value.trim();
        if (!/^[a-z][a-z0-9-]{0,79}$/.test(header) || RESERVED_HEADERS.test(header)) throw new Error("Enter a permitted API header name such as Authorization or X-API-Key.");
        if (!value || !/^[\x20-\x7e]+$/.test(value) || value.length > 8192) throw new Error("Enter a valid API header value.");
        if (o.vault?.state() !== "unlocked") throw new Error("Unlock the IMPEX vault first.");
        if (verifying.has(name)) throw new Error("A credential check for this connector is already running.");
        entry.credentialHeader = header;
        entry.credentialRef = randomUUID();
        if (!method) {
          let client: McpHttpClient | undefined;
          verifying.add(name);
          candidate = value;
          try {
            client = await McpHttpClient.connect(entry.name, {
              url, headers: providerHeaders(entry), timeoutMs: o.timeoutMs ?? 30_000, fetch: o.fetch,
              credentialHeaders: () => ({ [header]: candidate ?? credentialValue(entry) }),
            });
            const listed = (await client.listTools()).filter((tool) => !JSON.stringify(tool).includes(value));
            const allowed = await mcpTools(name, { name, listTools: async () => listed, close() {}, callTool: client.callTool.bind(client) },
              { ...(entry.allowedTools ? { allowedTools: entry.allowedTools } : {}) });
            const own = new Set(live.get(name)?.toolNames ?? []);
            if (!allowed.some((tool) => own.has(tool.name) || !o.tools.get(tool.name))) throw new Error(noTools);
            if (closed || stored.find((c) => c.name === name) !== previous) throw new Error("This connection was removed or replaced.");
            prepared = { client, listed };
          } catch (error) {
            client?.close();
            return { ...view(entry), status: "error", tools: 0, hidden: 0, groups: undefined, error: credentialError(entry, error) };
          } finally {
            verifying.delete(name);
          }
        }
        try {
          o.vault.put(credentialName(entry), value);
        } catch (error) {
          prepared?.client.close();
          throw error;
        } finally { candidate = undefined; }
      } else if (previous?.credentialHeader && previous.url === url && previous.apiMethod === method) {
        entry.credentialHeader = previous.credentialHeader;
        if (previous.credentialRef) entry.credentialRef = previous.credentialRef;
      }
      else if (!method && previous?.auth && previous.url === url) entry.auth = { ...previous.auth };
      else if (previous?.credentialHeader) throw new Error("Changing the endpoint requires a new credential. The saved key stays with its current endpoint.");
      const before = stored;
      stored = [...stored.filter((c) => c.name !== name), entry];
      try {
        persist();
      } catch (error) {
        stored = before;
        prepared?.client.close();
        if (spec.credential) o.vault?.remove(credentialName(entry));
        throw error;
      }
      if (spec.credential && previous?.credentialHeader) {
        try { o.vault?.remove(credentialName(previous)); }
        catch { o.logger.warn("old_connector_credential_cleanup_failed", { name }); }
      }
      await connect(entry, true, prepared);
      if (!stored.includes(entry)) throw new Error("This connection was removed or replaced.");
      const added = view(entry);
      // A new address that is simply not there (HTTP 404 or 410: a REST URL typed as an MCP server, a retired endpoint)
      // is not kept to fail again at every start (audit B-16). A sign-in, a credential or a busy server may be put right later.
      if (!previous && added.status === "error" && /HTTP (404|410)\b/.test(added.error ?? "")) {
        drop(name);
        stored = stored.filter((c) => c !== entry);
        try { persist(); } catch { /* the entry stays; the next change saves */ }
        o.logger.warn("connection_not_kept", { name, detail: added.error });
        return { ...added, error: `${added.error ?? ""} It was not saved.`.trim() };
      }
      return added;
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

    async reconnectLocked() {
      if (closed || o.vault?.state() !== "unlocked") return;
      const waiting = stored.filter((c) => c.credentialHeader && (live.get(c.name)?.waitingForVault || !live.has(c.name)));
      await Promise.all(waiting.map((c) => connect(c, false)));
      if (waiting.length) o.logger.info("connections_after_unlock", { tried: waiting.length, connected: waiting.filter((c) => live.get(c.name)?.status === "connected").length });
    },

    close() {
      closed = true;
      pending.clear();
      for (const name of [...live.keys()]) drop(name);
    },
  };
}
