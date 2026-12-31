// The account list on the Connectors page (ADR-0514, E-2855): who is signed in, how, what he allowed, and a button for the
// one permission that is missing. A real headless Chrome on the real HTTP server; Google is a stub `fetch`, no real account.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findChrome } from "../../src/browser/internal.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho } from "../../src/http/who.ts";
import { GMAIL_SCOPE } from "../../src/email/gmail.ts";
import { testApp } from "./helpers.ts";
import { openApp } from "./open-app.ts";

const google = (async (url: string | URL) => {
  const u = String(url);
  if (u.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "ya29.page", expires_in: 3600 });
  if (u.endsWith("/profile")) return Response.json({ emailAddress: "owner@example.com" });
  return new Response("{}", { status: 404 });
}) as typeof fetch;

test("the Connectors page lists his accounts: who, how, what is allowed, and offers YouTube where it is missing", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 120_000 }, async (t) => {
  const TOKEN = "a".repeat(32);
  const x = testApp({}, {}, { fetch: google });
  t.after(() => x.app.close());
  x.app.vault.create("a long vault passphrase");
  x.app.vault.put("account.google", JSON.stringify({ clientId: "web.apps.googleusercontent.com", clientSecret: "GOCSPX-PAGE-SECRET", refreshToken: "1//PAGE-REFRESH", scope: GMAIL_SCOPE, address: "owner@example.com" }));
  const listed = x.app.accounts.list().find((a) => a.id === "google");
  assert.ok(listed, "the list has the Google account");
  const srv = await startHttpServer(x.app, { token: TOKEN, port: 0, who: createWho({ given: false }) });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  await page.until(`document.documentElement.dataset.appReady === "1" && (document.querySelector('[data-view="connections"]').click(), true)`, "Connectors opens");
  const row = `[...document.querySelectorAll(".item")].find((i) => i.querySelector(".name")?.textContent.startsWith("Google Account") && i.innerText.includes("Signed in as"))`;
  const text = await page.until<string>(`[...document.querySelectorAll("h3")].some((h) => h.textContent === "Your accounts") && ${row} && ${row}.innerText`, "the account row");
  assert.match(text, /Signed in as owner@example\.com/);
  assert.match(text, /signed in at the service/);
  assert.match(text, /Gmail: read, draft, send, label/);
  assert.match(text, /Add YouTube/);
  assert.doesNotMatch(text, /GOCSPX|PAGE-REFRESH|ya29/);
  const all = await page.until<string>(`document.body.innerText`, "the page text");
  assert.doesNotMatch(all, /GOCSPX|PAGE-REFRESH|ya29/);
  // The button starts Google's own page for that one permission.
  const at = await page.until<string>(`location.pathname === "/connect/setup" ? location.href : (window.__clicked ||= (${row}.querySelector("button").click(), true), "")`, "the setup page opens");
  assert.match(at, /\/connect\/setup\?id=/);
});

test("E-2867, E-2869: \"Sign in again\" asks Google for the same permissions as before, and the rows speak to him, not to the model", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 120_000 }, async (t) => {
  const TOKEN = "a".repeat(32), scope = `${GMAIL_SCOPE} https://www.googleapis.com/auth/youtube.readonly`;
  const x = testApp({}, {}, { fetch: google });
  t.after(() => x.app.close());
  x.app.vault.create("a long vault passphrase");
  x.app.vault.put("account.google", JSON.stringify({ clientId: "web.apps.googleusercontent.com", clientSecret: "GOCSPX-PAGE-SECRET", refreshToken: "1//PAGE-REFRESH", scope, address: "owner@example.com" }));
  x.app.accounts.failed("google", "invalid_grant: Token has been expired or revoked.");
  const list = x.app.accounts.list.bind(x.app.accounts);
  x.app.accounts.list = () => [...list(), { id: "shop", service: "<b>Shop</b>", method: "api_key", status: "error", permissions: ["what the key he entered allows"], capabilities: [], health: 'Not working. check_connection {"name":"shop"} tries it now and says why.' },
    { id: "blog", service: "Blog", method: "browser_session", status: "needs_sign_in", permissions: ["whatever he can do on the website himself"], capabilities: [], health: "Blog asks for a one-time code. Type it yourself in the IMPEX Browser panel." }];
  const srv = await startHttpServer(x.app, { token: TOKEN, port: 0, who: createWho({ given: false }) });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  await page.until(`document.documentElement.dataset.appReady === "1" && (document.querySelector('[data-view="connections"]').click(), true)`, "Connectors opens");
  const text = await page.until<string>(`[...document.querySelectorAll("h3")].find((h) => h.textContent === "Your accounts")?.nextElementSibling.innerText`, "the account rows");
  assert.match(text, /Google no longer accepts the sign-in/);
  assert.match(text, /<b>Shop<\/b>/, "a name is text, never a part of the page");
  assert.match(text, /what your key allows/);
  assert.match(text, /Type it yourself in the IMPEX Browser panel/, "what a website waits for is already said to him");
  assert.doesNotMatch(text, /connect_service|check_connection|\bhe\b/i);
  const at = await page.until<string>(`location.pathname === "/connect/setup" ? location.href : (window.__clicked ||= ([...document.querySelectorAll("button")].find((b) => b.textContent === "Sign in again").click(), true), "")`, "the setup page opens");
  const { url } = await x.app.connectionSetup.submit({ id: new URL(at).searchParams.get("id")! });
  assert.ok(url, "Google's page opens; before, the answer was \"Google Account is connected\"");
  const asked = new URL(url).searchParams;
  for (const one of scope.split(" ")) assert.ok(asked.get("scope")!.split(" ").includes(one), one);
  assert.equal(asked.get("login_hint"), "owner@example.com");
});
