// The sign-in a hosted MCP server asks for (ADR-0024): OAuth 2.1 with PKCE, as the MCP authorization spec
// describes it. IMPEX finds the server's sign-in addresses, registers itself as a client, sends Michael to
// the service's own sign-in page in his browser, and receives the result on this computer
// (http://127.0.0.1:<port>/oauth/callback). IMPEX never sees his password; it keeps only the tokens the
// service hands back, in data/connections.json.
//
// E-447 (ADR-0284): every address here except the MCP server's own comes from documents that server (or one it names)
// wrote, so a malicious server could point IMPEX at 169.254.169.254 or a machine on Michael's network. For a hosted
// server, discovery reads through `fetchPublicFollowing` (each redirect hop checked, and the real network connects only to
// addresses that passed) and a private sign-in address is never taken, registered with or posted a code to. A server on
// this machine (http://127.0.0.1, Michael's own) may use local addresses; that is recorded as `local` on its sign-in.
import { createHash, randomBytes } from "node:crypto";
import { isAllowedRemote } from "./http.ts";
import { fetchPublic, fetchPublicFollowing, isBlockedHost, isRealFetch } from "../tools/builtin/fetch-url.ts";

export interface AuthServer {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopes?: string[];
  /** The address the tokens are for (RFC 8707). */
  resource: string;
  /** The MCP server runs on this machine: its sign-in may use local addresses too (E-447). */
  local?: boolean;
}

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/i;
const isLoopbackUrl = (url: string): boolean => { try { return LOOPBACK_HOST.test(new URL(url).hostname); } catch { return false; } };
/** An address IMPEX may send a sign-in request to: https anywhere public, or this machine when the server is local. */
function reachable(url: string, local: boolean): boolean {
  if (!isAllowedRemote(url)) return false;
  try { return local || !isBlockedHost(new URL(url).hostname); } catch { return false; }
}

export interface OAuthClient {
  clientId: string;
  clientSecret?: string;
}

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch milliseconds; undefined when the server gave no lifetime. */
  expiresAt?: number;
}

export class OAuthTokenError extends Error {
  readonly needsSignIn: boolean;
  constructor(message: string, needsSignIn: boolean) {
    super(message);
    this.needsSignIn = needsSignIn;
  }
}

type Fetch = typeof globalThis.fetch;

async function getJson(fetchFn: Fetch, url: string, local: boolean): Promise<Record<string, unknown> | undefined> {
  if (!reachable(url, local)) return undefined;
  try {
    const headers = { accept: "application/json" };
    const signal = AbortSignal.timeout(15_000);
    // A local server's documents are read directly (no redirects followed); a hosted one's through the public fetch.
    const res = local && isLoopbackUrl(url)
      ? await fetchFn(url, { headers, signal, redirect: "error" })
      : (await fetchPublicFollowing(new URL(url), { fetch: fetchFn, signal, headers, maxRedirects: 3 })).res;
    if (!res.ok) return undefined;
    const data = (await res.json()) as unknown;
    return data && typeof data === "object" ? (data as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Where to sign in for the MCP server at `mcpUrl`. `hint`: the resource_metadata address from its 401. */
export async function discoverAuth(mcpUrl: string, fetchFn: Fetch = globalThis.fetch, hint?: string): Promise<AuthServer> {
  const u = new URL(mcpUrl);
  const local = isLoopbackUrl(mcpUrl);
  const path = u.pathname.replace(/\/+$/, "");
  // 1. The protected-resource document names the authorization server.
  let issuer = u.origin;
  let resource = mcpUrl;
  let scopes: string[] | undefined;
  for (const candidate of [hint, `${u.origin}/.well-known/oauth-protected-resource${path}`, `${u.origin}/.well-known/oauth-protected-resource`]) {
    const doc = candidate ? await getJson(fetchFn, candidate, local) : undefined;
    const servers = doc?.authorization_servers;
    if (doc && Array.isArray(servers) && typeof servers[0] === "string" && reachable(servers[0], local)) {
      issuer = servers[0];
      resource = str(doc.resource) ?? mcpUrl;
      if (Array.isArray(doc.scopes_supported)) scopes = doc.scopes_supported.filter((s): s is string => typeof s === "string");
      break;
    }
  }
  // 2. The authorization server's own metadata. The MCP server's origin is tried too: several services
  //    front a third-party identity provider with their own endpoints (and registration) there.
  const tried = new Set<string>();
  for (const base of [issuer, u.origin]) {
    let b: URL;
    try { b = new URL(base); } catch { continue; }
    const p = b.pathname.replace(/\/+$/, "");
    for (const candidate of [`${b.origin}/.well-known/oauth-authorization-server${p}`, `${b.origin}/.well-known/openid-configuration${p}`, `${b.origin}${p}/.well-known/openid-configuration`]) {
      if (tried.has(candidate)) continue;
      tried.add(candidate);
      const doc = await getJson(fetchFn, candidate, local);
      const authorizationEndpoint = str(doc?.authorization_endpoint);
      const tokenEndpoint = str(doc?.token_endpoint);
      if (!doc || !authorizationEndpoint || !tokenEndpoint || !reachable(authorizationEndpoint, local) || !reachable(tokenEndpoint, local)) continue;
      const registrationEndpoint = str(doc.registration_endpoint);
      if (!scopes && Array.isArray(doc.scopes_supported)) scopes = doc.scopes_supported.filter((s): s is string => typeof s === "string");
      return {
        authorizationEndpoint, tokenEndpoint, resource,
        ...(registrationEndpoint && reachable(registrationEndpoint, local) ? { registrationEndpoint } : {}),
        ...(scopes?.length ? { scopes } : {}),
        ...(local ? { local: true } : {}),
      };
    }
  }
  // 3. Servers from before the metadata documents: fixed paths on the MCP server's origin.
  return { authorizationEndpoint: `${u.origin}/authorize`, tokenEndpoint: `${u.origin}/token`, registrationEndpoint: `${u.origin}/register`, resource, ...(local ? { local: true } : {}) };
}

/** A sign-in POST: refused before sending when the address is private and the MCP server is not on this machine (E-447). */
async function postTo(fetchFn: Fetch, auth: AuthServer, url: string, headers: Record<string, string>, body: string, timeoutMs: number): Promise<Response> {
  const local = auth.local === true;
  if (!reachable(url, local)) throw new Error(`refused to send the sign-in to ${safeHost(url)}: it is a private or local address, or not https`);
  const signal = AbortSignal.timeout(timeoutMs);
  // On the real network a hosted service is reached through the checked connect (a name that resolves to a private
  // address is refused at connect time); a stub fetch (tests) is called as given.
  if (!local && isRealFetch(fetchFn)) return fetchPublic(new URL(url), signal, { method: "POST", headers, body });
  return fetchFn(url, { method: "POST", headers, body, signal, redirect: "error" });
}

const safeHost = (url: string): string => { try { return new URL(url).host; } catch { return "an invalid address"; } };

/** Register IMPEX with the service as a public client (RFC 7591). */
export async function registerClient(auth: AuthServer, redirectUri: string, fetchFn: Fetch = globalThis.fetch): Promise<OAuthClient> {
  if (!auth.registrationEndpoint) {
    throw new Error("This service does not let new apps register themselves, so IMPEX cannot sign in to it on its own. It needs an app the service has approved, or an API key.");
  }
  let res: Response;
  try {
    res = await postTo(fetchFn, auth, auth.registrationEndpoint, { "content-type": "application/json", accept: "application/json" }, JSON.stringify({
      client_name: "IMPEX",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }), 20_000);
  } catch (e) {
    throw new Error(`Could not register with the service: ${e instanceof Error ? e.message : String(e)}`);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const clientId = str(data.client_id);
  if (!res.ok || !clientId) throw new Error(`The service refused to register IMPEX: ${str(data.error_description) ?? str(data.error) ?? `HTTP ${res.status}`}`);
  const clientSecret = str(data.client_secret);
  return { clientId, ...(clientSecret ? { clientSecret } : {}) };
}

export interface Pkce {
  verifier: string;
  challenge: string;
}

export function pkce(): Pkce {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** The page Michael signs in on. `state` ties the answer back to this attempt. */
export function authorizationUrl(auth: AuthServer, client: OAuthClient, o: { redirectUri: string; challenge: string; state: string }): string {
  const url = new URL(auth.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", client.clientId);
  url.searchParams.set("redirect_uri", o.redirectUri);
  url.searchParams.set("code_challenge", o.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", o.state);
  url.searchParams.set("resource", auth.resource);
  if (auth.scopes?.length) url.searchParams.set("scope", auth.scopes.join(" "));
  return url.toString();
}

async function tokenRequest(auth: AuthServer, client: OAuthClient, form: Record<string, string>, fetchFn: Fetch, now: () => number): Promise<Tokens> {
  const body = new URLSearchParams({ ...form, client_id: client.clientId, resource: auth.resource });
  let res: Response;
  try {
    res = await postTo(fetchFn, auth, auth.tokenEndpoint, {
      "content-type": "application/x-www-form-urlencoded", accept: "application/json",
      ...(client.clientSecret ? { authorization: `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`).toString("base64")}` } : {}),
    }, body.toString(), 20_000);
  } catch (e) {
    throw new Error(`The sign-in service could not be reached: ${e instanceof Error ? e.message : String(e)}`);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const accessToken = str(data.access_token);
  if (!res.ok || !accessToken) throw new OAuthTokenError(
    `Sign-in was not accepted: ${str(data.error_description) ?? str(data.error) ?? `HTTP ${res.status}`}`,
    res.status === 401 || ["invalid_grant", "invalid_client", "unauthorized_client"].includes(String(data.error)),
  );
  const refreshToken = str(data.refresh_token);
  const lifetime = Number(data.expires_in);
  return { accessToken, ...(refreshToken ? { refreshToken } : {}), ...(Number.isFinite(lifetime) && lifetime > 0 ? { expiresAt: now() + lifetime * 1000 } : {}) };
}

export function exchangeCode(auth: AuthServer, client: OAuthClient, o: { code: string; verifier: string; redirectUri: string }, fetchFn: Fetch = globalThis.fetch, now: () => number = Date.now): Promise<Tokens> {
  return tokenRequest(auth, client, { grant_type: "authorization_code", code: o.code, code_verifier: o.verifier, redirect_uri: o.redirectUri }, fetchFn, now);
}

/** A new access token from the refresh token. The old refresh token is kept when the server sends no new one. */
export async function refreshTokens(auth: AuthServer, client: OAuthClient, refreshToken: string, fetchFn: Fetch = globalThis.fetch, now: () => number = Date.now): Promise<Tokens> {
  const t = await tokenRequest(auth, client, { grant_type: "refresh_token", refresh_token: refreshToken }, fetchFn, now);
  return t.refreshToken ? t : { ...t, refreshToken };
}
