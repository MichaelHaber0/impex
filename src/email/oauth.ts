// One-time Gmail sign-in (npm run gmail:auth): OAuth 2 for installed apps with PKCE and a loopback
// redirect on 127.0.0.1, as Google recommends for desktop clients. Produces the refresh token.
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { GMAIL_SCOPE, TOKEN_URL } from "./gmail.ts";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url"); // 64 characters
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export function buildAuthUrl(o: { clientId: string; redirectUri: string; state: string; codeChallenge: string; scope?: string; chooseAccount?: boolean; /** Keep what he allowed before (Google's incremental authorization). */ includeGranted?: boolean; /** The account to offer first. */ loginHint?: string }): string {
  const q = new URLSearchParams({
    client_id: o.clientId, redirect_uri: o.redirectUri, response_type: "code", scope: o.scope ?? GMAIL_SCOPE,
    access_type: "offline", prompt: o.chooseAccount ? "select_account consent" : "consent", state: o.state, code_challenge: o.codeChallenge, code_challenge_method: "S256",
  });
  if (o.includeGranted) q.set("include_granted_scopes", "true");
  if (o.loginHint) q.set("login_hint", o.loginHint);
  return `${AUTH_URL}?${q.toString()}`;
}

export async function exchangeGrant(o: {
  clientId: string; clientSecret: string; code: string; verifier: string; redirectUri: string; fetch?: typeof globalThis.fetch;
}): Promise<{ refreshToken: string; scope?: string }> {
  const scrub = (s: string) => s.split(o.clientSecret).join("[REDACTED]");
  const res = await (o.fetch ?? globalThis.fetch)(TOKEN_URL, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code: o.code, code_verifier: o.verifier, redirect_uri: o.redirectUri,
      client_id: o.clientId, client_secret: o.clientSecret,
    }).toString(),
  });
  const data = (await res.json().catch(() => ({}))) as { refresh_token?: string; scope?: string; error?: string; error_description?: string };
  if (!res.ok) throw new Error(scrub(`Google refused the sign-in: ${data.error ?? `HTTP ${res.status}`}${data.error_description ? ` (${data.error_description})` : ""}`));
  if (!data.refresh_token) throw new Error("Google returned no refresh token. Remove IMPEX's access at myaccount.google.com/permissions and run npm run gmail:auth again.");
  return { refreshToken: data.refresh_token, ...(typeof data.scope === "string" ? { scope: data.scope } : {}) };
}

export async function exchangeCode(o: Parameters<typeof exchangeGrant>[0]): Promise<string> {
  return (await exchangeGrant(o)).refreshToken;
}

const PAGE = (msg: string) => `<!doctype html><meta charset="utf-8"><title>IMPEX</title><p style="font:16px sans-serif">${msg}</p>`;

/** Listen once on 127.0.0.1 (random port) for Google's redirect. Only a request with our state counts. */
export async function startLoopback(o: { state: string; timeoutMs?: number }): Promise<{ redirectUri: string; code: Promise<string>; close(): void }> {
  let settle!: { resolve: (code: string) => void; reject: (e: Error) => void };
  const code = new Promise<string>((resolve, reject) => (settle = { resolve, reject }));
  code.catch(() => {}); // the caller may close before awaiting
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const reply = (status: number, msg: string) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      res.end(PAGE(msg));
    };
    if (url.pathname !== "/" || url.searchParams.get("state") !== o.state) return reply(400, "Unexpected request.");
    const error = url.searchParams.get("error");
    if (error) {
      reply(400, "Sign-in was not completed. You can close this tab.");
      return settle.reject(new Error(`Google sign-in failed: ${error.replace(/[^\w.-]/g, "")}`));
    }
    const c = url.searchParams.get("code");
    if (!c) return reply(400, "No code in the request.");
    reply(200, "IMPEX is connected to Gmail. You can close this tab.");
    settle.resolve(c);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as { port: number }).port;
  const timer = setTimeout(() => settle.reject(new Error("Timed out waiting for the Google sign-in.")), o.timeoutMs ?? 5 * 60_000);
  const close = () => {
    clearTimeout(timer);
    server.closeAllConnections();
    server.close();
  };
  void code.finally(() => clearTimeout(timer)).catch(() => {});
  return { redirectUri: `http://127.0.0.1:${port}/`, code, close };
}
