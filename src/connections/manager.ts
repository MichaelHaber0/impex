// Connections (ADR-0024): hosted MCP servers IMPEX is connected to, added while it runs, by Michael in the
// chat window or by IMPEX itself with connect_service. impex.mcp.json stays the list for servers that run
// as programs on this PC; this file never starts a program, it only talks HTTPS.
// Each connection's tools form an on-demand group named after it, so a connection costs nothing in the
// prompt until a task needs it.
// ADR-0092 (universal connect): a connection is one of three routes: an official API reached by its base address
// (`api`), a hosted MCP connector, or a website used through IMPEX's own browser (`browser`). data/connections.json
// holds only what is not secret (it is synced between the PC and the server, removals included). Keys are in the
// vault. An OAuth sign-in belongs to one computer and is kept in data/connections.device.json, sealed with the vault key.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { registerHint, registerNeeds } from "../brain/intent.ts";
import { McpAuthRequired, McpHttpError, McpHttpClient, isAllowedRemote, type McpConnection } from "../mcp/http.ts";
import { authorizationUrl, discoverAuth, exchangeCode, pkce, refreshTokens, registerClient, OAuthTokenError, type AuthServer, type OAuthClient, type Tokens } from "../mcp/oauth.ts";
import { mcpTools } from "../mcp/tools.ts";
import type { Logger } from "../shared/logger.ts";
import type { Tool, ToolRegistry } from "../tools/registry.ts";
import { keepSitePrivate } from "../models/private-data.ts";
import { findApi } from "./apis.ts";
import { findInCatalog } from "./catalog.ts";
import { apiBase, apiBaseTools, apiMethod, apiTool, isPublicApiUrl, probeApi, type ApiBase, type ApiMethod, type ProbeResult } from "./api.ts";
import { createDeviceStore } from "./device-store.ts";
import type { SecretVault } from "../secrets/vault.ts";

type StoredAuth = { server: AuthServer; client: OAuthClient; tokens?: Tokens; redirectUri?: string };

export interface StoredConnection {
  name: string;
  title: string;
  url: string;
  about: string;
  keywords?: string[];
  allowedTools?: string[];
  readOnlyTools?: string[];
  addedAt: string;
  /** When Michael last changed it (added, replaced): the newer copy wins when the list is synced. */
  updatedAt?: string;
  credentialHeader?: string;
  credentialRef?: string;
  apiMethod?: ApiMethod;
  /** An official API reached by its base address (`url`): every endpoint under it. */
  api?: ApiBase;
  /** A website used through IMPEX's own browser: `url` is the site. */
  browser?: true;
  /** This computer's OAuth sign-in. Held in memory; kept in the device file, never in connections.json. */
  auth?: StoredAuth;
}

export type ConnectionStatus = "connected" | "configured" | "sign_in" | "error";
export type ConnectionRoute = "api" | "mcp" | "browser";

/** What a page shows, with no page text: enough to say whether only Michael can go on. */
export interface PageState {
  /** The page's host name (letters, digits, dots and dashes only), or "" when it could not be read. */
  host: string;
  /** A password field is showing. */
  loginForm: boolean;
  /** A one-time code field is showing. */
  codeField: boolean;
  /** A robot check (CAPTCHA) is showing. */
  robotCheck: boolean;
}

/** IMPEX's own browser, as far as a website connection needs it. */
export interface SiteBrowser {
  /** Open the address and say what the page shows. */
  open(url: string): Promise<PageState>;
  /** What the current tab shows, without navigating (Michael may be typing). */
  peek(): Promise<PageState>;
}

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
  evidence?: { kind: "tool_discovery" | "operation" | "sign_in_seen"; at: string; credentialPresented: boolean };
  /**
   * True only after a real request to the service succeeded (a read-only check at connect time, or a tool call), or,
   * for a website, after a sign-in form was seen and then gone.
   * "connected" alone means the tool list loaded: many services list their tools without checking the sign-in.
   */
  verified?: boolean;
  /** Its key is in the vault, which is locked: it reconnects by itself when the vault is unlocked. */
  waitingForVault?: boolean;
  /** How IMPEX reaches it: the official API, a hosted connector, or the website in its own browser. */
  route?: ConnectionRoute;
  /** The one thing only Michael can do to make it work, when there is one. */
  needs?: string;
}

export interface ConnectionSpec {
  /** A catalog id ("notion") or a name for the new connection. */
  name: string;
  url?: string;
  title?: string;
  about?: string;
  tools?: string[];
  keywords?: string[];
  credential?: { header: string; value: string };
  apiMethod?: ApiMethod;
  /** An official API: `url` is its base address. */
  api?: ApiBase;
  /** A website used through IMPEX's browser: `url` is the site. */
  browser?: true;
  /** false: when the service wants a sign-in, say so without opening its sign-in page yet. */
  signIn?: boolean;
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
  /** IMPEX's own browser, for website connections. Undefined: this computer has none. */
  browser?: SiteBrowser;
  /** How often the open tab is looked at while a website sign-in is awaited (0: only when asked). */
  watchMs?: number;
  /** A website sign-in Michael was asked for is done. */
  onSignedIn?: (connection: ConnectionView) => void;
  /** This computer can hand a job to the PC while it is on (the server's pc_do). */
  canUsePc?: () => boolean;
}

export interface Connections {
  list(): ConnectionView[];
  get(name: string): ConnectionView | undefined;
  /** Look now instead of repeating the last known state: one harmless request, or a look at the open tab. */
  check(name: string): Promise<ConnectionView>;
  /**
   * Take in what a sync changed in connections.json (connections added or removed on the other computer) and
   * connect what was waiting for a key that has arrived since. Never opens a sign-in page.
   */
  refresh(): Promise<void>;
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
const MISSING_KEY = "Open connector setup to save its API credential again.";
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
  /** The vault is open but this connection's key is not in it (it has not arrived from the other computer yet). */
  waitingForKey?: boolean;
  /** The service refused the last call in a way that looks like a sign-in problem; cleared by the next success. */
  refused?: string;
  /** What only Michael can do next. */
  needs?: string;
  /** Looks at the open tab while a website sign-in is awaited. */
  watch?: NodeJS.Timeout;
}

const TOMB_DAYS = 90;
const WATCH_FOR_MS = 15 * 60_000;
const stamp = (c: { updatedAt?: string; addedAt?: string }) => c.updatedAt ?? c.addedAt ?? "";
const registrable = (host: string): string => {
  const p = host.toLowerCase().replace(/\.+$/, "").split(".");
  const n = p.length >= 3 && p.at(-1)!.length === 2 && ["co", "com", "org", "net", "gov", "edu", "ac"].includes(p.at(-2)!) ? 3 : 2;
  return p.slice(-n).join(".");
};
/** A website address IMPEX may open for a connection: public https, no credentials, query or fragment. */
export const isSiteUrl = (url: string): boolean => isPublicApiUrl(url);
const validStored = (c: StoredConnection): boolean =>
  Boolean(c) && NAME.test(c.name) && typeof c.url === "string" && isAllowedRemote(c.url) &&
  (c.apiMethod === undefined || (apiMethod.safeParse(c.apiMethod).success && isPublicApiUrl(c.url))) &&
  (c.api === undefined || (apiBase.safeParse(c.api).success && isPublicApiUrl(c.url) && c.apiMethod === undefined)) &&
  (c.browser === undefined || (c.browser === true && isSiteUrl(c.url) && !c.api && !c.apiMethod));
export const routeOf = (c: Pick<StoredConnection, "api" | "apiMethod" | "browser">): ConnectionRoute => c.browser ? "browser" : c.api || c.apiMethod ? "api" : "mcp";

/** A tool error that reads like a rejected sign-in (not a missing permission on one item). Short texts only: a long one is content. */
export function looksLikeAuthRefusal(text: string): boolean {
  return text.length <= 600 && /\b(401|unauthori[sz]ed|unauthenticated|not authenticated|authentication (?:failed|required|error)|bad credentials|invalid[ _-](?:api[ _-]?key|token|credentials?|grant)|(?:token|session|api key) (?:has |is )?(?:expired|revoked|invalid)|expired (?:token|session))\b/i.test(text);
}

export function createConnections(o: ConnectionsOptions): Connections {
  const fetchFn = o.fetch ?? globalThis.fetch;
  const now = o.now ?? Date.now;
  fs.mkdirSync(path.dirname(o.file), { recursive: true });
  const device = createDeviceStore<StoredAuth>(path.join(path.dirname(o.file), "connections.device.json"), o.vault);
  let stored: StoredConnection[] = [];
  /** Connections Michael removed (name → when), kept so a sync does not bring them back. */
  const tombs = new Map<string, string>();
  /** OAuth sign-ins that are sealed while the vault is locked: not readable yet, and never overwritten. */
  const authLocked = new Set<string>();
  /** connections.json as this process last read or wrote it: another text means a sync changed it. */
  let lastText: string | undefined;
  type FileItem = StoredConnection & { removed?: boolean };
  const readFile = (): { text: string; items: FileItem[] } | undefined => {
    let text: string;
    try { text = fs.readFileSync(o.file, "utf8"); } catch { return undefined; }
    try {
      const data = JSON.parse(text) as { connections?: FileItem[] };
      return { text, items: Array.isArray(data.connections) ? data.connections.filter((c) => c && typeof c.name === "string") : [] };
    } catch {
      return { text, items: [] };
    }
  };
  /** Attach this computer's sign-in to a connection, as far as it can be read now. */
  const hydrate = (c: StoredConnection): void => {
    if (c.api || c.apiMethod || c.browser || c.credentialHeader) return;
    const held = device.auth(c.name);
    if (held.state === "ready") { c.auth = held.auth; authLocked.delete(c.name); }
    else if (held.state === "locked") authLocked.add(c.name);
    else authLocked.delete(c.name);
  };
  {
    const file = readFile();
    lastText = file?.text;
    let legacy = false;
    for (const item of file?.items ?? []) {
      if (item.removed) { if (NAME.test(item.name)) tombs.set(item.name, stamp(item)); continue; }
      if (!validStored(item)) continue;
      // Older versions kept the sign-in here, readable. It moves to the device file (sealed once the vault is open).
      if (item.auth) { device.setAuth(item.name, item.auth); legacy = true; }
      const { auth: _moved, removed: _no, ...entry } = item;
      hydrate(entry);
      stored.push(entry);
    }
    if (legacy) {
      try { writeList(); } catch { /* the next change saves it */ }
      o.logger.info("connection_sign_ins_moved", { count: stored.filter((c) => c.auth || authLocked.has(c.name)).length });
    }
  }
  function writeList(): void {
    const cutoff = new Date(now() - TOMB_DAYS * 86_400_000).toISOString();
    for (const [name, at] of tombs) if (at < cutoff || stored.some((c) => c.name === name)) tombs.delete(name);
    const connections = [
      ...stored.map(({ auth: _local, ...c }) => c),
      ...[...tombs].map(([name, updatedAt]) => ({ name, removed: true, updatedAt })),
    ];
    const text = JSON.stringify({ version: 1, connections }, null, 2);
    const tmp = `${o.file}.tmp`;
    fs.writeFileSync(tmp, text, "utf8");
    renameRetry(tmp, o.file);
    lastText = text;
  }
  /** Connections that arrived from the other computer and are not connected here yet. */
  const arrived = new Set<string>();
  /**
   * When a sync changed connections.json since this process last saw it: for each name the newer copy wins, and a
   * removal is a copy too. Returns true when this process still holds something newer than the file.
   */
  function mergeExternal(): boolean {
    const file = readFile();
    if (!file || file.text === lastText) return false;
    lastText = file.text;
    const seen = new Set<string>();
    for (const item of file.items) {
      if (!NAME.test(item.name)) continue;
      seen.add(item.name);
      const mine = stored.find((c) => c.name === item.name);
      const at = stamp(item);
      if (item.removed) {
        if (mine && stamp(mine) < at) forget(mine);
        if (!stored.some((c) => c.name === item.name) && (tombs.get(item.name) ?? "") < at) tombs.set(item.name, at);
        continue;
      }
      if (!validStored(item) || (tombs.get(item.name) ?? "") >= at) continue;
      if (mine && stamp(mine) >= at) continue;
      const { auth: _never, removed: _no, ...rest } = item;
      const entry: StoredConnection = rest;
      if (mine) {
        // The same service at the same address keeps this computer's sign-in.
        if (mine.auth && mine.url === entry.url && routeOf(mine) === routeOf(entry)) entry.auth = mine.auth;
        drop(mine.name);
        stored = stored.filter((c) => c !== mine);
      }
      tombs.delete(entry.name);
      hydrate(entry);
      stored.push(entry);
      arrived.add(entry.name);
    }
    return stored.some((c) => !seen.has(c.name)) || [...tombs.keys()].some((name) => !seen.has(name));
  }
  /** Remove a connection here because the other computer removed it. */
  function forget(c: StoredConnection): void {
    drop(c.name);
    stored = stored.filter((x) => x !== c);
    clearPending(c.name);
    device.remove(c.name);
    authLocked.delete(c.name);
    o.logger.info("connection_removed_by_sync", { name: c.name });
  }
  const persist = () => {
    mergeExternal(); // never write over what a sync brought
    // The sign-ins first: a crash between the two writes must not lose one.
    for (const c of stored) if (!authLocked.has(c.name)) device.setAuth(c.name, c.auth);
    writeList();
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
    const vaultOpen = o.vault?.state() === "unlocked";
    const locked = Boolean((c.credentialHeader || authLocked.has(c.name)) && !vaultOpen);
    const l = locked
      ? { ...active, status: "error" as const, error: "Unlock the IMPEX vault to use this connection. It reconnects by itself then." }
      : active.refused && active.status === "connected" ? { ...active, status: "error" as const, error: active.refused }
      : active;
    const needs = locked ? "Unlock the IMPEX vault (its passphrase is yours alone)."
      : l.needs ?? (l.status === "sign_in" ? `Sign in to ${c.title} yourself; each computer keeps its own sign-in.` : undefined);
    return {
      name: c.name, title: c.title, url: c.url, about: c.about, status: l.status, tools: l.toolNames.length, hidden: l.hidden, addedAt: c.addedAt,
      route: routeOf(c),
      ...(l.error ? { error: l.error } : {}),
      ...(l.groups?.length ? { groups: l.groups } : {}),
      ...(l.signInUrl ? { signInUrl: l.signInUrl } : {}),
      ...(c.credentialHeader ? { usesKey: true } : {}),
      ...(c.apiMethod ? { apiMethod: c.apiMethod } : {}),
      ...(l.evidence ? { evidence: l.evidence } : {}),
      ...(l.status === "connected" ? { verified: l.evidence?.kind === "operation" || l.evidence?.kind === "sign_in_seen" } : {}),
      ...(locked || active.waitingForVault ? { waitingForVault: true } : {}),
      ...(needs && l.status !== "connected" ? { needs } : {}),
    };
  };
  /** Why a request did not get through, in words that fit this computer (the server reaches named hosts only, ADR-0083). */
  const unreachable = (c: StoredConnection): string => {
    const host = URL.parse(c.url)?.hostname ?? c.url;
    return process.env.HTTPS_PROXY?.trim() || process.env.https_proxy?.trim()
      ? `${c.title} could not be reached from this computer. It reaches only the hosts on its outbound allowlist: ${host} may not be on it yet.`
      : `${c.title} could not be reached. Check the network and the address ${host}.`;
  };
  const detail = (e: unknown) => o.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 300);
  const credentialName = (c: StoredConnection) => c.credentialRef ? `connector.${c.name}.${c.credentialRef}` : `connector.${c.name}`;
  function credentialValue(c: StoredConnection): string {
    if (!stored.includes(c)) throw new Error("This connection was removed or replaced.");
    if (o.vault?.state() !== "unlocked") throw new Error("Unlock the IMPEX vault to use this connection.");
    const value = o.vault.get(credentialName(c));
    if (!value) throw new Error(MISSING_KEY);
    return value;
  }

  function unregister(l: Live): void {
    if (l.toolNames.length) o.tools.remove(l.toolNames);
    l.client?.close();
    if (l.watch) clearInterval(l.watch);
    delete l.watch;
    l.toolNames = [];
    l.hidden = 0;
    delete l.groups;
    delete l.client;
  }

  // ---------- a website used through IMPEX's own browser ----------

  /**
   * What a look at the page means for a website connection. A sign-in form, a code field or a robot check is a step
   * only Michael can do. "Connected" is claimed only when such a step was seen before and the site now shows none:
   * a public page without a form proves nothing.
   */
  function judge(c: StoredConnection, l: Live, page: PageState, opened = false): void {
    if (!current(c, l)) return;
    const state = device.browser(c.name);
    const at = new Date(now()).toISOString();
    const site = registrable(URL.parse(c.url)?.hostname ?? "");
    const onSite = Boolean(page.host) && registrable(page.host) === site;
    if (page.robotCheck || page.loginForm || page.codeField) {
      // A form on another site counts only when IMPEX just opened this connection's address (its own sign-in page
      // may live elsewhere) or a sign-in is being awaited: Michael signing in to something else changes nothing here.
      if (!onSite && !opened && l.status !== "sign_in") return;
      device.setBrowser(c.name, { formSeenAt: at });
      const needs = page.robotCheck ? `A robot check is showing on ${c.title}. Only you can do it, in the IMPEX Browser panel.`
        : page.codeField ? `${c.title} asks for a one-time code. Type it yourself in the IMPEX Browser panel.`
        : `Sign in to ${c.title} yourself in the IMPEX Browser panel. IMPEX never types a password.`;
      Object.assign(l, { status: "sign_in", needs });
      delete l.error;
      delete l.evidence;
      return;
    }
    if (!onSite) return; // another site (a sign-in on its way, or he is elsewhere): nothing is concluded
    if (state.formSeenAt || state.signedInAt) {
      const signedInAt = state.signedInAt ?? at;
      device.setBrowser(c.name, { ...state, signedInAt });
      keepSitePrivate(c.url);
      const first = l.status !== "connected";
      Object.assign(l, { status: "connected", evidence: { kind: "sign_in_seen", at, credentialPresented: false } });
      delete l.error;
      delete l.needs;
      if (l.watch) { clearInterval(l.watch); delete l.watch; }
      if (first && !state.signedInAt) {
        o.logger.info("connection_ready", { name: c.name, route: "browser" });
        try { o.onSignedIn?.(view(c)); } catch { /* a listener never breaks a connection */ }
      }
      return;
    }
    Object.assign(l, { status: "configured" });
    delete l.error;
    delete l.needs;
  }

  /** Look at the open tab every few seconds while Michael signs in, without navigating; give up after 15 minutes. */
  function watch(c: StoredConnection, l: Live): void {
    const every = o.watchMs ?? 15_000;
    if (!o.browser || !every || l.watch) return;
    const until = now() + WATCH_FOR_MS;
    l.watch = setInterval(() => {
      if (closed || !current(c, l) || l.status !== "sign_in" || now() > until) {
        if (l.watch) clearInterval(l.watch);
        delete l.watch;
        return;
      }
      void o.browser!.peek().then((page) => judge(c, l, page)).catch(() => {});
    }, every);
    l.watch.unref();
  }

  /** Open the site in IMPEX's browser and say what its page shows. Michael's action (or a tool call), never start-up. */
  async function openSite(c: StoredConnection, l: Live): Promise<void> {
    if (!o.browser) {
      Object.assign(l, { status: "error", error: "IMPEX's browser is not available on this computer." });
      return;
    }
    try {
      judge(c, l, await o.browser.open(c.url), true);
      if (current(c, l) && l.status === "sign_in") watch(c, l);
    } catch (e) {
      if (current(c, l)) Object.assign(l, { status: "error", error: `IMPEX's browser could not open ${c.title}: ${detail(e)}` });
    }
  }

  function siteTool(c: StoredConnection, l: Live): Tool<Record<string, never>> {
    return {
      name: `${c.name}__open`,
      group: c.name,
      description: `Open ${c.title} (${c.url}) in IMPEX's own browser, where Michael's sign-in for it is kept, and say whether a sign-in is showing. Then work on the page with the browser tools (load_tools browser).`,
      risk: "read_only", // one fixed address Michael confirmed; the answer is IMPEX's own words, never page text
      input: z.object({}).strict(),
      async run() {
        requireCurrent(c, l);
        await openSite(c, l);
        const v = view(c);
        if (v.status === "error") throw new Error(v.error ?? "The site could not be opened.");
        const elsewhere = o.canUsePc?.() ? " While the PC is on, pc_do can do the job in the PC's browser, where the sign-in may already be." : "";
        if (v.status === "sign_in") return { text: `${c.title} is open in IMPEX's browser, but it is not usable yet. ${v.needs ?? ""} Do not type a password or a code and do not touch a robot check: tell Michael and stop.${elsewhere}`, failed: true };
        return v.status === "connected"
          ? `${c.title} is open in IMPEX's browser and signed in. Use the browser tools on it.`
          : `${c.title} is open in IMPEX's browser. No sign-in form is showing, but a sign-in was never seen here, so the first page that needs the account proves it. Use the browser tools on it.`;
      },
    };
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
    if (error instanceof Error && (error.message === noTools || error.message === MISSING_KEY)) return error.message;
    return `${c.title} could not finish connecting. Check network access and the service’s MCP endpoint.`;
  }

  type Prepared = { client: McpHttpClient; listed: Awaited<ReturnType<McpHttpClient["listTools"]>> };
  const noTools = "The connector offered no usable tools. Check its tool list and your account permissions.";

  /** What one harmless read with the key showed, written into the connection's state. */
  function applyProbe(c: StoredConnection, l: Live, result: ProbeResult | undefined): void {
    if (!result || !current(c, l)) return;
    if (result.ok) {
      Object.assign(l, { status: "connected", evidence: { kind: "operation", at: new Date(now()).toISOString(), credentialPresented: Boolean(c.credentialHeader) } });
      delete l.error;
      delete l.needs;
    } else if (result.reason === "rejected") {
      Object.assign(l, { status: "error", error: `${c.title} rejected the key (HTTP 401).`, needs: `Enter a working ${c.title} key under Connectors.` });
    } else if (result.reason === "unreachable") {
      Object.assign(l, { status: "error", error: unreachable(c) });
    }
    // 403 (the key is known but may not read the check address), 404 or a server error: nothing is proven either way.
  }

  /** How an API connection's requests are made: its base, its fixed headers, its key from the vault at call time. */
  function apiOptions(c: StoredConnection, l: Live, candidate?: () => string) {
    const header = c.credentialHeader;
    return {
      name: c.name, title: c.title, base: c.url, api: c.api ?? {}, ...(o.fetch ? { fetch: o.fetch } : {}),
      ...(header ? { credential: () => ({ header, value: candidate?.() ?? credentialValue(c) }) } : {}),
      onStatus(status: number) {
        if (!current(c, l)) return;
        if (status >= 200 && status < 300) applyProbe(c, l, { ok: true, status });
        else if (status === 401) applyProbe(c, l, { ok: false, status, reason: "rejected" });
      },
    };
  }

  /** E-93: what a service answers to his key or sign-in is his business data, unless it is known to hold none. */
  const marked = <T extends Tool<any>>(c: StoredConnection, tools: T[]): T[] => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const known = c.api || c.apiMethod ? findApi(c.url) : findInCatalog(c.url);
    return (c.credentialHeader || c.auth?.tokens) && !known?.notPrivate ? tools.map((t) => ({ ...t, privateOutput: true })) : tools;
  };

  async function connect(c: StoredConnection, allowSignIn: boolean, prepared?: Prepared, probed?: ProbeResult): Promise<void> {
    drop(c.name);
    clearPending(c.name);
    arrived.delete(c.name);
    const l = disconnected();
    live.set(c.name, l);
    const provider = c.api || c.browser ? undefined : findInCatalog(c.name);
    if (provider?.keySetup && findInCatalog(c.url)?.id !== provider.id) {
      l.error = `Connect ${provider.title} through its official endpoint in Settings → Connectors.`;
      return;
    }
    if (authLocked.has(c.name)) hydrate(c);
    if (authLocked.has(c.name)) {
      // Its sign-in is sealed with the vault key: it comes back the moment the vault opens.
      Object.assign(l, { status: "error", error: "Unlock the IMPEX vault to use this connection.", waitingForVault: true });
      o.logger.warn("connection_waiting_for_vault", { name: c.name });
      return;
    }
    try {
      const header = c.credentialHeader;
      if (c.browser) {
        const tool = siteTool(c, l);
        if (!o.tools.get(tool.name)) {
          o.tools.add([tool]);
          l.toolNames = [tool.name];
        }
        o.tools.describeGroup(c.name, c.about);
        registerHint(c.name, [c.name, c.title, ...(c.keywords ?? [])]);
        registerNeeds(c.name, ["browser"]); // the site is worked on with the browser tools
        const seen = device.browser(c.name);
        if (!o.browser) Object.assign(l, { status: "error", error: "IMPEX's browser is not available on this computer." });
        else if (seen.signedInAt) {
          Object.assign(l, { status: "connected", evidence: { kind: "sign_in_seen", at: seen.signedInAt, credentialPresented: false } });
          keepSitePrivate(c.url);
          delete l.error;
        } else {
          const pc = o.canUsePc?.() ? " While the PC is on, IMPEX can use the PC's browser instead." : "";
          Object.assign(l, { status: "sign_in", needs: `Sign in to ${c.title} yourself in this computer's IMPEX Browser panel: browser sign-ins stay on the computer they were made on.${pc}` });
          delete l.error;
        }
        return;
      }
      if (c.api) {
        if (header) credentialValue(c);
        const base = apiOptions(c, l);
        const tools = marked<Tool<any>>(c, apiBaseTools(base)).filter((t) => !o.tools.get(t.name)); // eslint-disable-line @typescript-eslint/no-explicit-any
        if (!tools.length) throw new Error(noTools);
        o.tools.add(tools);
        o.tools.describeGroup(c.name, c.about);
        registerHint(c.name, [c.name, c.title, ...(c.keywords ?? [])]);
        Object.assign(l, { status: "configured", toolNames: tools.map((t) => t.name) });
        delete l.error;
        // "Configured" is all that is known until a real request succeeds: one harmless read settles it where one is named.
        const result = probed ?? (c.api.probe ? await probeApi(base, AbortSignal.timeout(o.probeTimeoutMs ?? 15_000), fetchFn) : undefined);
        applyProbe(c, l, result);
        if (current(c, l)) o.logger.info("connection_ready", { name: c.name, route: "api", verified: l.evidence?.kind === "operation" });
        return;
      }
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
        o.tools.add(marked(c, [tool]));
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
      const fresh = marked(c, all).filter((t) => !o.tools.get(t.name));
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
        // The vault is open but holds no key for it: the connection came from the other computer and its key is still on its way.
        const noKey = !waiting && e instanceof Error && e.message === MISSING_KEY;
        Object.assign(l, { status: "error", error: noKey ? `${c.title}'s key is not in the vault on this computer yet. It arrives with the next vault sync, or enter it again under Connectors.` : credentialError(c, e),
          ...(waiting ? { waitingForVault: true } : {}), ...(noKey ? { waitingForKey: true } : {}) });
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
      const message = e instanceof McpAuthRequired ? (c.auth ? "Sign in again from Connectors." : `${c.title} wants a sign-in on this computer. Each computer keeps its own.`)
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
      const api = spec.api === undefined ? undefined : apiBase.parse(spec.api);
      if ([method, api, spec.browser].filter(Boolean).length > 1) throw new Error("Choose one way to connect: an API, a hosted connector or the website.");
      const known = method || api || spec.browser ? undefined : findInCatalog(spec.url ?? spec.name);
      const namedProvider = findInCatalog(spec.name);
      if (namedProvider?.keySetup && (method || api || spec.browser || spec.url && findInCatalog(spec.url)?.id !== namedProvider.id)) {
        throw new Error(`Use the official ${namedProvider.title} setup or choose a different connection name for this endpoint.`);
      }
      const url = known?.keySetup ? known.url : spec.url ?? known?.url;
      if (!url) throw new Error(api || spec.browser ? "Give the address to connect to." : `"${spec.name}" is not a connector IMPEX knows by name. Give its https address (find_connectors searches for one).`);
      if (URL.parse(url)?.username || URL.parse(url)?.password) throw new Error("Remove credentials from the connector URL and use private setup.");
      if (!isAllowedRemote(url)) throw new Error("A connection's address must start with https://");
      if (method && !isPublicApiUrl(url)) throw new Error("Use a public HTTPS endpoint for a direct API connection.");
      if (api && !isPublicApiUrl(url)) throw new Error("Use the API's public HTTPS base address, without a query string or fragment.");
      if (spec.browser && !isSiteUrl(url)) throw new Error("Enter the official public HTTPS website without a query string or fragment.");
      if (spec.browser && spec.credential) throw new Error("A website connection keeps no key: Michael signs in himself in the IMPEX browser.");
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
        about: (spec.about ?? known?.about ?? (api ? `the ${new URL(url).hostname} API` : spec.browser ? `${new URL(url).hostname} through IMPEX's own browser, signed in as Michael` : `tools from ${new URL(url).hostname}`)).replace(/\s+/g, " ").slice(0, 200),
        addedAt: new Date(now()).toISOString(),
        updatedAt: new Date(now()).toISOString(),
        ...(spec.keywords?.length || known?.keywords ? { keywords: (spec.keywords?.length ? spec.keywords : known!.keywords).slice(0, 12) } : {}),
        ...(tools && !api && !spec.browser ? { allowedTools: tools } : {}),
        ...(known?.readOnlyTools ? { readOnlyTools: known.readOnlyTools } : {}),
        ...(method ? { apiMethod: method } : {}),
        ...(api ? { api } : {}),
        ...(spec.browser ? { browser: true as const } : {}),
      };
      const previous = stored.find((c) => c.name === name);
      // Another route for the same service (its API instead of its connector, say) replaces the old one, key included.
      const switching = Boolean(previous && routeOf(previous) !== routeOf(entry));
      if (switching && previous?.credentialHeader && o.vault?.state() !== "unlocked") throw new Error("Unlock the IMPEX vault first: the connection being replaced keeps a key there.");
      let prepared: Prepared | undefined;
      let probed: ProbeResult | undefined;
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
        if (api) {
          // One harmless read with the key before it is saved: a key the service turns away is not kept.
          if (api.probe) {
            verifying.add(name);
            try {
              probed = await probeApi(apiOptions(entry, disconnected(), () => value), AbortSignal.timeout(o.probeTimeoutMs ?? 15_000), fetchFn);
            } finally {
              verifying.delete(name);
            }
            if (closed || stored.find((c) => c.name === name) !== previous) throw new Error("This connection was removed or replaced.");
            if (!probed.ok && (probed.reason === "rejected" || probed.reason === "unreachable")) {
              return { ...view(entry), status: "error", tools: 0, hidden: 0, groups: undefined,
                error: probed.reason === "rejected" ? `${entry.title} rejected the key (HTTP 401). Nothing was saved.` : `${unreachable(entry)} Nothing was saved.` };
            }
          }
        } else if (!method) {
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
      } else if (!switching && previous?.credentialHeader && previous.url === url && previous.apiMethod === method) {
        entry.credentialHeader = previous.credentialHeader;
        if (previous.credentialRef) entry.credentialRef = previous.credentialRef;
      }
      else if (!switching && !method && !api && !spec.browser && previous?.auth && previous.url === url) entry.auth = { ...previous.auth };
      else if (!switching && previous?.credentialHeader) throw new Error("Changing the endpoint requires a new credential. The saved key stays with its current endpoint.");
      if (!switching && authLocked.has(name) && !(previous && previous.url === url)) authLocked.delete(name); // a new address: the sealed sign-in is not for it
      if (switching) authLocked.delete(name);
      if (previous?.browser && !(entry.browser && previous.url === url)) device.setBrowser(name, {});
      const before = stored;
      tombs.delete(name);
      stored = [...stored.filter((c) => c.name !== name), entry];
      try {
        persist();
      } catch (error) {
        stored = before;
        prepared?.client.close();
        if (spec.credential) o.vault?.remove(credentialName(entry));
        throw error;
      }
      if (previous?.credentialHeader && (spec.credential || switching)) {
        try { o.vault?.remove(credentialName(previous)); }
        catch { o.logger.warn("old_connector_credential_cleanup_failed", { name }); }
      }
      await connect(entry, spec.signIn !== false, prepared, probed);
      if (!stored.includes(entry)) throw new Error("This connection was removed or replaced.");
      // A website: open it now, so Michael can sign in and its page says where things stand.
      const opened = entry.browser ? live.get(name) : undefined;
      if (opened && o.browser) await openSite(entry, opened);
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
      tombs.set(name, new Date(now()).toISOString()); // the removal travels with the list, so a sync does not bring it back
      device.remove(name);
      authLocked.delete(name);
      persist();
      return true;
    },

    async reconnect(name) {
      const c = stored.find((x) => x.name === name);
      if (!c) throw new Error(`No connection named ${name}.`);
      await connect(c, true);
      const l = live.get(name);
      if (c.browser && l && o.browser) await openSite(c, l);
      if (!stored.includes(c)) throw new Error("This connection was removed or replaced.");
      return view(c);
    },

    async check(name) {
      const c = stored.find((x) => x.name === name);
      if (!c) throw new Error(`No connection named ${name}.`);
      let l = live.get(name);
      if (c.browser) {
        if (!l) { await connect(c, false); l = live.get(name); }
        // A look at the open tab, without navigating: Michael may be in the middle of signing in.
        if (l && o.browser) { try { judge(c, l, await o.browser.peek()); } catch { /* the last known state stands */ } }
        return view(c);
      }
      if (c.api && l?.toolNames.length && c.api.probe && !(c.credentialHeader && o.vault?.state() !== "unlocked")) {
        applyProbe(c, l, await probeApi(apiOptions(c, l), AbortSignal.timeout(o.probeTimeoutMs ?? 15_000), fetchFn));
        return view(c);
      }
      if (l?.client && l.status === "connected") {
        try {
          await l.client.listTools(o.probeTimeoutMs ?? 15_000);
          return view(c); // it answers; whether the sign-in works is what `verified` says
        } catch { /* a full reconnect says why */ }
      }
      await connect(c, false);
      if (!stored.includes(c)) throw new Error("This connection was removed or replaced.");
      return view(c);
    },

    async refresh() {
      if (closed) return;
      let dirty = false;
      try { dirty = mergeExternal(); } catch (e) { o.logger.warn("connections_reload_failed", { detail: detail(e) }); }
      if (dirty) { try { persist(); } catch { /* the next change saves it */ } }
      const open = o.vault?.state() === "unlocked";
      if (open) {
        try { device.sealPending(); } catch { /* sealed at the next unlock */ }
        for (const c of stored) if (authLocked.has(c.name)) hydrate(c);
      }
      const todo = stored.filter((c) => arrived.has(c.name) ||
        (open && c.credentialHeader && live.get(c.name)?.waitingForKey && Boolean(o.vault!.get(credentialName(c)))) ||
        (open && live.get(c.name)?.waitingForVault && !authLocked.has(c.name) && !c.credentialHeader));
      await Promise.all(todo.map((c) => connect(c, false)));
      if (todo.length) o.logger.info("connections_refreshed", { tried: todo.length, connected: todo.filter((c) => live.get(c.name)?.status === "connected").length });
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
      if (o.vault?.state() === "unlocked") { try { device.sealPending(); } catch { /* sealed at the next unlock */ } }
      await Promise.all(stored.map((c) => connect(c, false)));
    },

    async reconnectLocked() {
      if (closed || o.vault?.state() !== "unlocked") return;
      // Sign-ins saved while the vault was locked (or by older code) are sealed now that it is open.
      try { device.sealPending(); } catch (e) { o.logger.warn("connection_sign_ins_not_sealed", { detail: detail(e) }); }
      const waiting = stored.filter((c) => live.get(c.name)?.waitingForVault || authLocked.has(c.name) || (c.credentialHeader && !live.has(c.name)));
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
