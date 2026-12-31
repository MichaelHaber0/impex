import { randomBytes } from "node:crypto";
import { z } from "zod";
import { GOOGLE_EXTRA, GOOGLE_EXTRA_ABOUT, IDENTITY_SCOPE, USERINFO_URL, type GoogleExtra } from "./google-services.ts";
import { createGmailClient, GMAIL_SCOPE, type GmailClient, type GmailCredentials } from "../email/gmail.ts";
import { buildAuthUrl, exchangeGrant, pkce } from "../email/oauth.ts";
import type { SecretVault } from "../secrets/vault.ts";
import { findInCatalog } from "./catalog.ts";
import { apiMethod } from "./api.ts";
import { findApi, type ApiEntry } from "./apis.ts";
import { publicConnectorUrl, type ConnectorChoice } from "./discover.ts";
import { slug, type ConnectionSpec, type ConnectionView, type Connections } from "./manager.ts";

export const GOOGLE_CONNECTOR = { id: "google", title: "Google Account", about: "Connect Gmail, Google Drive, Google Calendar and YouTube through Google sign-in." };
export const isGoogle = (name: string): boolean => /^(?:google(?: account| workspace| drive| calendar)?|gmail|youtube)$/i.test(name.trim().replace(/[-_]/g, " "));
export const GOOGLE_CALLBACK = "/oauth/google/callback";
const GOOGLE_SECRET = "account.google";
const TTL = 15 * 60_000;
/** How long Google may take to say who signed in. */
const ASK_MS = 20_000;
const MAX_PENDING = 64;
const [gmailScope, driveReadScope, driveFileScope, calendarScope] = GMAIL_SCOPE.split(" ") as [string, string, string, string];
/** The official API a setup draft is for (ADR-0092): only when connect_service chose the API route. */
const apiOf = (spec: ConnectionSpec): ApiEntry | undefined => (spec.api ? findApi(spec.url ?? spec.name) ?? findApi(spec.name) : undefined);
/** Everything a Google sign-in of IMPEX may hold. A grant with none of them is refused. */
const SUPPORTED = new Set(Object.values(GOOGLE_EXTRA).flat());
/** The names that mean one Google service and nothing else; "google" means mail, files and calendar together. */
const ONE_SERVICE: Readonly<Record<string, GoogleExtra>> = { gmail: "gmail", "google drive": "drive", "google calendar": "calendar", youtube: "youtube" };
const oneService = (name: string): GoogleExtra | undefined => ONE_SERVICE[name.trim().replace(/[-_]/g, " ").toLowerCase()];
/** What a request asks for by itself: "youtube" means reading his YouTube account, "gmail" his mail. */
export const extrasFor = (spec: Pick<SetupSpec, "name" | "permissions">): GoogleExtra[] => {
  const named = oneService(spec.name);
  return [...new Set<GoogleExtra>([...(named ? [named] : []), ...(spec.permissions ?? [])])];
};
/** `address`: who signed in, from Google, kept so that a later sign-in can be held to the same person (ADR-0514). */
const grantSchema = z.object({ clientId: z.string(), clientSecret: z.string(), refreshToken: z.string(), scope: z.string(), address: z.string().optional() });

export const setupInput = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{32}$/),
  endpoint: z.string().trim().max(2048).optional(),
  header: z.string().trim().max(80).optional(),
  reuseKey: z.boolean().optional(),
  key: z.string().trim().max(8192).optional(),
  passphrase: z.string().max(1024).optional(),
  clientId: z.string().trim().max(400).optional(),
  clientSecret: z.string().trim().max(400).optional(),
  apiMethod: apiMethod.optional(),
  choice: z.number().int().min(0).max(5).optional(),
  browserUrl: z.string().trim().max(2048).optional(),
}).strict();

export interface SetupSpec extends ConnectionSpec {
  choices?: ConnectorChoice[];
  docs?: string[];
  websiteUrl?: string;
  preferApi?: boolean;
  suggestedEndpoint?: string;
  /** For Google: permissions asked for one by one, on top of the first sign-in (ADR-0514). */
  permissions?: GoogleExtra[];
  /** For Google: the sign-in ended or was taken back; sign the same account in again. */
  renew?: boolean;
}
interface Draft { spec: SetupSpec; base: string; google: boolean; at: number; busy?: boolean; gmailAccount?: string; extras?: GoogleExtra[]; renew?: boolean; }
type GoogleClientConfig = Omit<GmailCredentials, "refreshToken">;
interface GoogleAttempt { client: GoogleClientConfig; verifier: string; redirectUri: string; state: string; at: number; busy?: boolean; gmailAccount?: string;
  /** The permissions asked for: what Google gave when its answer names none. */
  scope?: string;
  /** The vault's Google entry when his way to Google's page began: an answer that comes back to another one is an old one (E-2857). */
  before?: string | undefined;
  /** More permissions for the account IMPEX already uses: who that is, so another account chosen on Google's page is refused. `env`: that account is the mailbox of .env. */
  addTo?: { who?: string; env?: true }; }
const GMAIL_ONLY = "https://www.googleapis.com/auth/gmail.modify";

export function createConnectionSetup(o: {
  vault: SecretVault;
  connections: Connections;
  baseUrl: () => string | undefined;
  googleConfig?: GoogleClientConfig;
  refreshTools: () => void;
  openWebsite?: (url: string) => Promise<void>;
  /** One more Gmail account (ADR-0085): after the vault is unlocked, the Google sign-in link for `label`. */
  startGmailAccount?: (label: string) => Promise<string>;
  /** Stores a signed-in extra Gmail account (the account registry, ADR-0085). */
  addGmailAccount?: (label: string, grant: GoogleClientConfig & { refreshToken: string; scope: string }, address: string) => void | Promise<void>;
  /** How an extra account's sign-in ended (it finishes on Google's redirect, after the tool returned). */
  onGmailAccount?: (label: string, outcome: { address: string } | { error: string }) => void;
  /** What Google said to the main account's sign-in when a new access token was asked for. */
  onGoogleSignIn?: (outcome: { ok: true } | { ok: false; error: string }) => void;
  /** Google has turned the kept sign-in away: shown as waiting for him, not as connected (E-2866). */
  googleEnded?: () => boolean;
  /** The mailbox of .env (GMAIL_*), used while there is no Google connection: one more permission is for that same account (E-2859). */
  envMail?: () => Pick<GmailClient, "profile"> | undefined;
  fetch?: typeof globalThis.fetch;
  now: () => number;
}) {
  const drafts = new Map<string, Draft>();
  let googlePending: GoogleAttempt | undefined;
  let googleLink: { id: string; view: ConnectionView } | undefined;
  let cached: { value: string; address?: string; client: GmailClient; gmail: boolean; driveRead: boolean; driveFile: boolean; calendar: boolean; youtube: boolean; youtubeManage: boolean; identity: boolean; scopes: string[] } | undefined;
  const has = (scopes: Set<string>, extra: GoogleExtra): boolean => GOOGLE_EXTRA[extra].every((s) => scopes.has(s)) || (extra === "youtube" && has(scopes, "youtube_manage")); // changing includes reading
  /** Which of the asked permissions the connected account does not hold yet. */
  const lacking = (extras: GoogleExtra[]): GoogleExtra[] => { const a = account(); return a ? extras.filter((e) => !has(new Set(a.scopes), e)) : extras; };
  /** What a first connection asks for besides the request itself: "google" means mail, files and calendar; so does a move from the mailbox of .env, whose tools the connection replaces. */
  const firstAsk = (name: string): GoogleExtra[] => (o.envMail?.() || !oneService(name) ? ["gmail", "drive", "calendar"] : []);
  /** Whose Google account a sign-in is: its address, from Google itself. Undefined when the sign-in may not say. */
  async function whoIs(client: GmailClient, scopes: Set<string>, signal?: AbortSignal): Promise<string | undefined> {
    if (scopes.has(IDENTITY_SCOPE)) {
      const res = await (o.fetch ?? globalThis.fetch)(USERINFO_URL, { headers: { authorization: `Bearer ${await client.token(signal)}` }, signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15_000)]) });
      const data = (await res.json().catch(() => ({}))) as { email?: unknown };
      if (res.ok && typeof data.email === "string" && data.email.includes("@")) return data.email.toLowerCase();
    }
    if (scopes.has(gmailScope)) return (await client.profile(signal)).emailAddress.toLowerCase();
    return undefined;
  }

  function account() {
    const value = o.vault.state() === "unlocked" ? o.vault.get(GOOGLE_SECRET) : undefined;
    if (!value) return (cached = undefined);
    if (cached?.value === value) return cached;
    let parsed: unknown;
    try { parsed = JSON.parse(value); } catch { return undefined; }
    const grant = grantSchema.safeParse(parsed);
    if (!grant.success) return undefined;
    const scopes = new Set(grant.data.scope.split(/\s+/));
    const client = createGmailClient(grant.data, {
      fetch: o.fetch, now: o.now,
      reauthorizeHint: "Google Account must be signed in again: connect_service {\"name\":\"google\"} gives him the link (or Settings, Connectors).",
      ...(o.onGoogleSignIn ? { onSignIn: o.onGoogleSignIn } : {}),
      checkAccess: () => {
        if (o.vault.state() !== "unlocked" || o.vault.get(GOOGLE_SECRET) !== value) throw new Error("Open Google Account setup and unlock the vault to use this connection.");
      },
    });
    return (cached = { value, ...(grant.data.address ? { address: grant.data.address } : {}), client, gmail: scopes.has(gmailScope), driveRead: scopes.has(driveReadScope), driveFile: scopes.has(driveFileScope), calendar: scopes.has(calendarScope),
      youtube: has(scopes, "youtube"), youtubeManage: has(scopes, "youtube_manage"), identity: scopes.has(IDENTITY_SCOPE), scopes: [...scopes].filter(Boolean) });
  }

  /** The Google OAuth client IMPEX signs in with now: IMPEX_GOOGLE_CLIENT_* or the one saved with the Google connection. */
  function clientConfig(): GoogleClientConfig | undefined {
    if (o.googleConfig) return o.googleConfig;
    const value = o.vault.state() === "unlocked" ? o.vault.get(GOOGLE_SECRET) : undefined;
    if (!value) return undefined;
    try {
      const g = grantSchema.parse(JSON.parse(value));
      return { clientId: g.clientId, clientSecret: g.clientSecret };
    } catch { return undefined; }
  }
  /** Google's sign-in for one more Gmail account through the same callback as the Google connection (ADR-0085). */
  function beginGmailAccount(label: string): string | undefined {
    const base = o.baseUrl();
    const client = clientConfig();
    if (!base || !client || !o.addGmailAccount) return undefined;
    const origin = new URL(base);
    if (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))) return undefined;
    const { verifier, challenge } = pkce();
    const state = randomBytes(24).toString("base64url");
    const redirectUri = `${origin.origin}${GOOGLE_CALLBACK}`;
    googlePending = { client, verifier, state, redirectUri, at: o.now(), gmailAccount: label };
    return buildAuthUrl({ clientId: client.clientId, redirectUri, state, codeChallenge: challenge, scope: GMAIL_ONLY, chooseAccount: true });
  }

  function draftFor(id: string): Draft | undefined {
    const draft = drafts.get(id);
    if (draft && o.now() - draft.at < TTL) return draft;
    drafts.delete(id);
    return undefined;
  }

  function unlock(passphrase?: string): void {
    const state = o.vault.state();
    if (state === "unlocked") return;
    if (!passphrase) throw new Error("Enter your vault passphrase. A new vault needs a passphrase of at least 12 characters.");
    if (state === "locked") o.vault.unlock(passphrase);
    else o.vault.create(passphrase);
    o.refreshTools();
  }

  return {
    account,
    lacking,
    /** The connected Google account's address, asked of Google now. */
    async identity(signal?: AbortSignal): Promise<string | undefined> { const a = account(); return a ? a.address ?? whoIs(a.client, new Set(a.scopes), signal) : undefined; },
    clientConfig,
    beginGmailAccount,
    googleView(): ConnectionView | undefined {
      const a = account(), link = googleLink && draftFor(googleLink.id) ? googleLink.view : undefined;
      const ended = a !== undefined && o.googleEnded?.() === true;
      if (a) return { name: "google", title: GOOGLE_CONNECTOR.title, url: "https://accounts.google.com", about: GOOGLE_CONNECTOR.about,
        ...(ended ? { needs: "Google no longer accepts the sign-in: he signs the same account in once more.", ...(link?.signInUrl ? { signInUrl: link.signInUrl } : {}) } : {}),
        status: ended ? "sign_in" : "connected", tools: (a.gmail ? 4 : 0) + (a.driveRead ? 2 : 0) + (a.driveFile ? 1 : 0) + (a.calendar ? 3 : 0) + (a.youtube ? 2 : 0) + (a.youtubeManage ? 2 : 0), hidden: 0, addedAt: "" };
      return link;
    },
    removeGoogle(): boolean {
      const pending = Boolean(googlePending || googleLink);
      googlePending = undefined;
      googleLink = undefined;
      for (const [id, draft] of drafts) if (draft.google && !draft.gmailAccount) drafts.delete(id);
      const removed = o.vault.state() === "unlocked" && o.vault.remove(GOOGLE_SECRET);
      if (removed) o.refreshTools();
      return removed || pending;
    },
    /** A setup page for one more Gmail account (ADR-0085): it unlocks the vault, then continues with Google's sign-in. */
    requestGmailAccount(label: string): string | undefined {
      const base = o.baseUrl();
      // A locked vault may hold the Google connection's client: the page unlocks it first, then checks.
      if (!base || (!o.startGmailAccount && !(o.addGmailAccount && (o.vault.state() === "locked" || clientConfig())))) return undefined;
      const origin = new URL(base);
      if (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))) return undefined;
      for (const k of drafts.keys()) draftFor(k);
      if (drafts.size >= MAX_PENDING) throw new Error("Too many setup links are open. Wait for a link to expire and try again.");
      const id = randomBytes(24).toString("base64url");
      drafts.set(id, { spec: { name: `Gmail account ${label}` }, base: origin.origin, google: true, gmailAccount: label, at: o.now() });
      return `${origin.origin}/connect/setup?id=${id}`;
    },
    request(spec: SetupSpec): ConnectionView {
      const base = o.baseUrl();
      if (!base) throw new Error("Start the IMPEX web app to open a connector setup link.");
      const origin = new URL(base);
      if (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))) {
        throw new Error("Connector setup requires an HTTPS IMPEX address or a local IMPEX window.");
      }
      const google = isGoogle(spec.name) && !spec.url && !spec.websiteUrl && !spec.preferApi;
      const named = findInCatalog(spec.name);
      const api = apiOf(spec);
      if (api) spec = { ...spec, name: api.id, url: api.base, title: api.title, about: spec.about ?? api.about };
      const known = api ? undefined : named?.keySetup && !spec.preferApi && !spec.websiteUrl ? named : findInCatalog(spec.url ?? spec.name);
      if (known?.keySetup && spec.url !== known.url) spec = { ...spec, url: known.url };
      const id = randomBytes(24).toString("base64url");
      for (const k of drafts.keys()) draftFor(k);
      if (drafts.size >= MAX_PENDING) throw new Error("Too many setup links are open. Wait for a link to expire and try again.");
      drafts.set(id, { spec, base: origin.origin, google, at: o.now(), ...(google ? { extras: extrasFor(spec) } : {}), ...(google && spec.renew ? { renew: true } : {}) });
      const c: ConnectionView = { name: google ? "google" : api?.id ?? known?.id ?? slug(spec.name),
        title: google ? GOOGLE_CONNECTOR.title : api?.title ?? known?.title ?? spec.name, url: spec.url ?? known?.url ?? "",
        about: google ? GOOGLE_CONNECTOR.about : spec.about ?? known?.about ?? "Hosted MCP connector",
        status: "sign_in", tools: 0, hidden: 0, signInUrl: `${origin.origin}/connect/setup?id=${id}`, addedAt: new Date(o.now()).toISOString() };
      if (google) googleLink = { id, view: c };
      return c;
    },
    inspect(id: string) {
      const d = draftFor(id);
      if (!d) return undefined;
      if (d.gmailAccount) return { google: true, gmailAccount: d.gmailAccount, title: `Gmail account ${d.gmailAccount}`, endpoint: "", apiMethod: undefined, suggestedEndpoint: undefined, choices: [], docs: [],
        websiteUrl: undefined, preferApi: undefined, browserAvailable: false, keySetup: undefined, reuseKey: false, vault: o.vault.state(), callback: "", configured: true };
      const api = apiOf(d.spec);
      const k = api ? undefined : findInCatalog(d.spec.url ?? d.spec.name);
      const existing = o.connections.get(api?.id ?? k?.id ?? slug(d.spec.name));
      const reuseKey = Boolean(existing?.usesKey && existing.url === (d.spec.url ?? k?.url) && existing.route === (api ? "api" : existing.route));
      const keySetup = api ? { label: api.keyLabel, url: api.keyUrl, help: `${api.help} IMPEX checks the key with one harmless read before keeping it.` } : k?.keySetup;
      return { google: d.google, title: d.google ? GOOGLE_CONNECTOR.title : api?.title ?? k?.title ?? d.spec.name, endpoint: d.spec.url ?? k?.url ?? "",
        apiMethod: d.spec.apiMethod, suggestedEndpoint: d.spec.suggestedEndpoint, choices: d.spec.choices ?? [], docs: d.spec.docs ?? [], websiteUrl: d.spec.websiteUrl,
        preferApi: d.spec.preferApi, browserAvailable: Boolean(o.openWebsite),
        keySetup, reuseKey, vault: o.vault.state(), callback: `${d.base}${GOOGLE_CALLBACK}`, configured: Boolean(o.googleConfig ?? clientConfig()),
        ...(d.google && d.extras?.length ? { asks: [...new Set([...(o.vault.state() !== "locked" && !account() ? firstAsk(d.spec.name) : []), ...d.extras])].map((e) => GOOGLE_EXTRA_ABOUT[e]) } : {}) };
    },
    async submit(input: z.infer<typeof setupInput>): Promise<{ message?: string; url?: string }> {
      const d = draftFor(input.id);
      if (!d) throw new Error("This setup link expired. Ask IMPEX for a new one.");
      if (d.busy) throw new Error("This connection is already being set up.");
      d.busy = true;
      try {
        if (d.gmailAccount) {
          unlock(input.passphrase);
          const url = beginGmailAccount(d.gmailAccount) ?? (o.startGmailAccount ? await o.startGmailAccount(d.gmailAccount) : undefined);
          if (!url) throw new Error("No Google OAuth client is set up: connect Google Account first.");
          drafts.delete(input.id);
          return { url };
        }
        if (d.google) {
          unlock(input.passphrase);
          const have = account(), before = o.vault.get(GOOGLE_SECRET);
          const more = lacking(d.extras ?? []);
          if (have && !more.length && !d.renew) {
            drafts.delete(input.id);
            return { message: "Google Account is connected. You can return to IMPEX." };
          }
          const client = o.googleConfig ?? clientConfig() ?? { clientId: input.clientId ?? "", clientSecret: input.clientSecret ?? "" };
          if (!client.clientId.endsWith(".apps.googleusercontent.com") || !client.clientSecret) throw new Error("Enter the client ID and secret for your Google Cloud Web application.");
          const { verifier, challenge } = pkce();
          const state = randomBytes(24).toString("base64url");
          const redirectUri = `${d.base}${GOOGLE_CALLBACK}`;
          // More permissions for the account IMPEX uses: who it is now, so that the same person comes back (never a silent switch).
          let who: string | undefined;
          if (have) { try { who = have.address ?? await whoIs(have.client, new Set(have.scopes), AbortSignal.timeout(ASK_MS)); } catch { /* a sign-in that ended cannot say; Google's answer is then refused unless the address was kept */ } }
          else if (d.extras?.length) who = (await o.envMail?.()?.profile(AbortSignal.timeout(ASK_MS)).catch(() => undefined))?.emailAddress.toLowerCase();
          const scope = [...new Set([...(have ? have.scopes : firstAsk(d.spec.name).flatMap((e) => GOOGLE_EXTRA[e])), IDENTITY_SCOPE, ...more.flatMap((e) => GOOGLE_EXTRA[e])])].join(" ");
          googlePending = { client, verifier, state, redirectUri, at: o.now(), scope, before, ...(have || who ? { addTo: { ...(have ? {} : { env: true as const }), ...(who ? { who } : {}) } } : {}) };
          drafts.delete(input.id);
          googleLink = undefined;
          return { url: buildAuthUrl({ clientId: client.clientId, redirectUri, state, codeChallenge: challenge, scope, ...(have ? { includeGranted: true } : {}), ...(who ? { loginHint: who } : {}) }) };
        }

        if (input.browserUrl) {
          if (!publicConnectorUrl(input.browserUrl)) throw new Error("Enter the official public HTTPS website without a query string or fragment.");
          if (!o.openWebsite) throw new Error("The IMPEX browser is unavailable.");
          await o.openWebsite(input.browserUrl);
          drafts.delete(input.id);
          return { url: "/?open=browser" };
        }
        const api = apiOf(d.spec);
        if (api) {
          if (input.apiMethod || input.choice !== undefined || input.endpoint && input.endpoint !== api.base) throw new Error(`Use ${api.title}'s official API address.`);
          unlock(input.passphrase);
          const existing = o.connections.get(api.id);
          let connection: ConnectionView;
          if (input.key) {
            const key = input.key.replace(/^Bearer\s+/i, "").trim();
            if (!key || /\s/.test(key)) throw new Error(`Enter your ${api.keyLabel}.`);
            connection = await o.connections.add({
              name: api.id, title: api.title, url: api.base, about: d.spec.about ?? api.about, keywords: api.keywords,
              api: { probe: api.probe, docs: api.docs, ...(api.headers ? { headers: api.headers } : {}), ...(api.money ? { money: true } : {}) },
              credential: { header: api.header, value: `${api.prefix ?? ""}${key}` },
            });
          } else if (input.reuseKey && existing?.usesKey && existing.route === "api" && existing.url === api.base) {
            connection = await o.connections.reconnect(api.id);
          } else throw new Error(`Enter your ${api.keyLabel}.`);
          if (connection.status === "error") throw new Error(connection.error ?? `Could not check ${api.title}.`);
          drafts.delete(input.id);
          return { message: connection.verified ? `${api.title} is connected: IMPEX read from its API with your key. You can return to IMPEX.`
            : `${api.title} is set up. Its key was not refused; it is proven by the first request that succeeds.` };
        }
        const provider = findInCatalog(d.spec.url ?? d.spec.name);
        if (provider?.keySetup) {
          if (input.apiMethod || input.choice !== undefined || input.endpoint && input.endpoint !== provider.url) throw new Error("Use the official endpoint for this provider preset.");
          const existing = o.connections.get(provider.id);
          unlock(input.passphrase);
          let connection: ConnectionView;
          if (input.key) {
            const key = input.key.replace(/^Bearer\s+/i, "").trim();
            if (!key || /\s/.test(key)) throw new Error(`Enter your ${provider.keySetup.label}.`);
            connection = await o.connections.add({ name: provider.id, url: provider.url, tools: d.spec.tools, credential: { header: "Authorization", value: `Bearer ${key}` } });
          } else if (input.reuseKey && existing?.usesKey && existing.url === provider.url) {
            connection = await o.connections.reconnect(provider.id);
          } else throw new Error(`Enter your ${provider.keySetup.label}.`);
          if (connection.status !== "connected") throw new Error(connection.error ?? `Could not verify ${provider.title}.`);
          drafts.delete(input.id);
          return { message: `${provider.title} verified ${connection.tools} tools. You can return to IMPEX.` };
        }

        const choice = input.choice === undefined ? undefined : d.spec.choices?.[input.choice];
        if (input.choice !== undefined && !choice) throw new Error("Choose a connector from this setup page.");
        if (choice && input.apiMethod) throw new Error("Choose manual setup to enter a direct API endpoint.");
        if (choice?.needsKey && !input.key) throw new Error("This connector needs its API credential.");
        const endpoint = d.spec.url || choice?.url || input.endpoint || findInCatalog(d.spec.name)?.url;
        let url: URL;
        try { url = new URL(endpoint ?? ""); } catch { throw new Error("Enter the HTTPS URL of the hosted MCP connector."); }
        if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) throw new Error("Enter an HTTPS endpoint without a password, query string or fragment.");
        if (input.key || input.passphrase || input.reuseKey) unlock(input.passphrase);
        if (input.reuseKey && !input.key) {
          const existing = o.connections.get(provider?.id ?? slug(d.spec.name));
          if (!existing?.usesKey || existing.url !== url.href) throw new Error("Enter a credential for this endpoint.");
          const checked = await o.connections.reconnect(existing.name);
          if (checked.status === "error") throw new Error(checked.error);
          drafts.delete(input.id);
          return { message: checked.status === "configured" ? `${checked.title} is configured. Access is verified when a request succeeds.` : `${checked.title} verified ${checked.tools} tools. You can return to IMPEX.` };
        }
        const method = d.spec.apiMethod ?? input.apiMethod;
        const c = await o.connections.add({ ...d.spec, url: url.href, ...(method ? { apiMethod: method } : {}),
          ...(input.key ? { credential: { header: input.header || choice?.headerName || "Authorization", value: input.key } } : {}) });
        if (c.status === "error") throw new Error(c.error ?? "The connector could not be reached.");
        drafts.delete(input.id);
        return c.signInUrl ? { url: c.signInUrl } : { message: c.apiMethod
          ? `${c.title} is ready. IMPEX will use the configured endpoint when you ask it to make a request.`
          : `${c.title} is connected with ${c.tools} tools. You can return to IMPEX.` };
      } finally {
        d.busy = false;
      }
    },
    async finishGoogle(state: string, code?: string) {
      const p = googlePending;
      if (!p || p.state !== state || o.now() - p.at >= TTL) return { ok: false, message: "This Google sign-in link expired. Request a new link from IMPEX." };
      if (p.busy) return { ok: false, message: "This Google sign-in is already in progress." };
      if (!code) {
        googlePending = undefined;
        return { ok: false, message: "Google sign-in was cancelled. Open Google Account setup to try again." };
      }
      p.busy = true;
      if (p.gmailAccount) {
        const label = p.gmailAccount;
        try {
          const grant = await exchangeGrant({ ...p.client, code, verifier: p.verifier, redirectUri: p.redirectUri, fetch: o.fetch });
          if (googlePending !== p) return { ok: false, message: "This Google sign-in was replaced. Use the latest link." };
          const scope = grant.scope ?? GMAIL_ONLY;
          if (!scope.split(/\s+/).includes(GMAIL_ONLY)) throw new Error("Gmail access was not allowed on Google's screen. Add the account again and tick Gmail.");
          const { emailAddress } = await createGmailClient({ ...p.client, refreshToken: grant.refreshToken }, o.fetch ? { fetch: o.fetch } : {}).profile();
          await o.addGmailAccount!(label, { ...p.client, refreshToken: grant.refreshToken, scope }, emailAddress);
          const address = emailAddress.toLowerCase();
          o.onGmailAccount?.(label, { address });
          return { ok: true, message: `Gmail account ${label} (${address}) is connected. You can return to IMPEX.` };
        } catch (e) {
          // Errors here never carry secrets: exchangeGrant scrubs the client secret, the registry names only labels and addresses.
          const error = e instanceof Error ? e.message : "The sign-in could not be saved.";
          o.onGmailAccount?.(label, { error });
          return { ok: false, message: error };
        } finally {
          if (googlePending === p) googlePending = undefined;
        }
      }
      try {
        const grant = await exchangeGrant({ ...p.client, code, verifier: p.verifier, redirectUri: p.redirectUri, fetch: o.fetch });
        const scope = grant.scope ?? p.scope ?? GMAIL_SCOPE;
        const granted = new Set(scope.split(/\s+/));
        if (![...granted].some((s) => SUPPORTED.has(s))) return { ok: false, message: "No supported Google permissions were granted." };
        const address = await whoIs(createGmailClient({ ...p.client, refreshToken: grant.refreshToken }, o.fetch ? { fetch: o.fetch } : {}), granted, AbortSignal.timeout(ASK_MS)).catch(() => undefined);
        // Google was asked twice on the way here. He may have pressed Disconnect or begun another sign-in, and the vault may have
        // got an account from his other computer: then this answer is an old one. Nothing may wait between these lines and `put` (E-2857).
        if (googlePending !== p) return { ok: false, message: "This Google sign-in was stopped or replaced. Use the latest setup link." };
        if (o.vault.get(GOOGLE_SECRET) !== p.before) return { ok: false, message: "The Google connection changed while you were signing in. Nothing was changed; ask IMPEX for a new link." };
        // The account must be the one IMPEX uses: a second account chosen on Google's page would replace his mail, files and calendar unseen.
        if (p.addTo && (!p.addTo.who || address !== p.addTo.who)) return { ok: false, message: p.addTo.who && address
          ? `You signed in as ${address}, but IMPEX is connected to ${p.addTo.who}. Nothing was changed. Use the link again and choose ${p.addTo.who}, or ${p.addTo.env ? "connect Google Account as a whole" : "disconnect Google Account first"} to switch accounts.`
          : `IMPEX could not confirm that this is the Google account already connected, so nothing was changed. ${p.addTo.env ? "Ask IMPEX for a new link and allow it to see the address." : "Disconnect Google Account and connect it again with the permissions you want."}` };
        o.vault.put(GOOGLE_SECRET, JSON.stringify({ ...p.client, refreshToken: grant.refreshToken, scope, ...(address ? { address } : {}) }));
        o.onGoogleSignIn?.({ ok: true });
        o.refreshTools();
        return { ok: true, message: `Google Account${address ? ` (${address})` : ""} is connected. IMPEX can use the services you approved.` };
      } catch {
        return { ok: false, message: "Google sign-in could not be saved. Unlock the IMPEX vault and check the OAuth client configuration, then try again." };
      } finally {
        if (googlePending === p) googlePending = undefined;
      }
    },
  };
}

export type ConnectionSetup = ReturnType<typeof createConnectionSetup>;
