// The /sales setup page's API (ADR-0064): Michael connects the Saunders mailbox and enters the footer address and
// optional keys from any browser, his phone included, with the PC off. He signs in to Google himself; IMPEX never
// sees a password. Google sends a "Desktop app" sign-in back to 127.0.0.1, which a phone cannot open: he pastes the
// address his browser ended on, and the server finishes the sign-in with it.
import { randomBytes } from "node:crypto";
import { createGmailClient } from "../email/gmail.ts";
import { buildAuthUrl, exchangeCode, pkce } from "../email/oauth.ts";
import { loadSalesSettings, salesWaitingFor, saveSalesSettings } from "./sales.ts";

export const SALES_REDIRECT = "http://127.0.0.1:53682/";
const GMAIL_ONLY = "https://www.googleapis.com/auth/gmail.modify";

export interface SalesApiInput { pasted?: string; address?: string; brevoKey?: string; braveKey?: string }

export function createSalesApi(o: {
  dataDir: string;
  client?: { clientId: string; clientSecret: string };
  on: boolean;
  onChange: () => void;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
}) {
  const clock = o.now ?? Date.now;
  let pending: { verifier: string; state: string; at: number } | undefined;

  const view = () => {
    const s = loadSalesSettings(o.dataDir);
    return { on: o.on, gmail: s.gmailAddress ?? (s.gmailRefreshToken ? "connected" : null), address: s.address ?? null, brevo: Boolean(s.brevoKey), brave: Boolean(s.braveKey), waitingFor: salesWaitingFor(s, Boolean(o.client)) };
  };

  return async function handle(route: string, method: string, body: SalesApiInput | undefined): Promise<{ status: number; data: unknown }> {
    if (route === "/v1/sales" && method === "GET") return { status: 200, data: view() };
    if (route === "/v1/sales/google" && method === "POST") {
      if (!o.client) return { status: 400, data: { error: "Google sign-in is not set up on this IMPEX (GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET)." } };
      const { verifier, challenge } = pkce();
      pending = { verifier, state: randomBytes(16).toString("base64url"), at: clock() };
      return { status: 200, data: { url: buildAuthUrl({ clientId: o.client.clientId, redirectUri: SALES_REDIRECT, state: pending.state, codeChallenge: challenge, scope: GMAIL_ONLY }) } };
    }
    if (route === "/v1/sales/google/finish" && method === "POST") {
      if (!o.client) return { status: 400, data: { error: "Google sign-in is not set up on this IMPEX." } };
      let url: URL;
      try {
        url = new URL(String(body?.pasted ?? "").trim());
      } catch {
        return { status: 400, data: { error: "Paste the whole address from your browser's address bar (it starts with http://127.0.0.1)." } };
      }
      const code = url.searchParams.get("code");
      if (url.searchParams.get("error")) return { status: 400, data: { error: "Google says the sign-in was not completed. Start again." } };
      if (!code || !pending || url.searchParams.get("state") !== pending.state || clock() - pending.at > 15 * 60_000) {
        return { status: 400, data: { error: "That address does not match the last sign-in started here (or it is older than 15 minutes). Tap Connect again." } };
      }
      const { verifier } = pending;
      pending = undefined; // a code works once
      const refreshToken = await exchangeCode({ ...o.client, code, verifier, redirectUri: SALES_REDIRECT, ...(o.fetch ? { fetch: o.fetch } : {}) });
      const { emailAddress } = await createGmailClient({ ...o.client, refreshToken }, o.fetch ? { fetch: o.fetch } : {}).profile();
      saveSalesSettings(o.dataDir, { gmailRefreshToken: refreshToken, gmailAddress: emailAddress });
      o.onChange();
      return { status: 200, data: { ok: true, ...view() } };
    }
    if (route === "/v1/sales/settings" && method === "POST") {
      const patch: SalesApiInput = {};
      if (body?.address !== undefined) {
        const a = body.address.replace(/\s+/g, " ").trim();
        if (a && (a.length < 10 || !/\d/.test(a))) return { status: 400, data: { error: "Enter a full postal address: street or PO box, city, state and ZIP." } };
        patch.address = a;
      }
      if (body?.brevoKey !== undefined) {
        const k = body.brevoKey.trim();
        if (k && !/^xkeysib-[A-Za-z0-9-]{20,}$/.test(k)) return { status: 400, data: { error: "That does not look like a Brevo API key (it starts with xkeysib-)." } };
        patch.brevoKey = k;
      }
      if (body?.braveKey !== undefined) {
        const k = body.braveKey.trim();
        if (k && !/^[A-Za-z0-9_-]{16,100}$/.test(k)) return { status: 400, data: { error: "That does not look like a Brave Search API key." } };
        patch.braveKey = k;
      }
      saveSalesSettings(o.dataDir, patch);
      o.onChange();
      return { status: 200, data: { ok: true, ...view() } };
    }
    return { status: 404, data: { error: "Not found." } };
  };
}
