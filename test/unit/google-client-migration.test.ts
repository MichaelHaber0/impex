// The old Desktop OAuth client (GMAIL_* in .env) was deleted in Google Cloud. Everything that reads or sends mail now uses
// the Google connection's client from the vault and the account registry (ADR-0085): the main tools from start-up, extra
// accounts through IMPEX's own callback page, the email watch, and the Saunders sales mailbox on its own account.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSecretVault } from "../../src/secrets/vault.ts";
import type { Sealer } from "../../src/secrets/seal.ts";
import { createConnectionSetup } from "../../src/connections/setup.ts";
import { createMailAccounts } from "../../src/email/accounts.ts";
import { GMAIL_SCOPE } from "../../src/email/gmail.ts";
import { salesMailbox } from "../../src/business/engine.ts";
import { startEmailWatch } from "../../src/automations/email-watch.ts";
import { createApp } from "../../src/app.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { testConfig } from "./helpers.ts";
import { fakeGmail } from "./fake-gmail.ts";

const PASS = "a long vault passphrase";
const NEW_CLIENT = { clientId: "new-web.apps.googleusercontent.com", clientSecret: "GOCSPX-NEW-SECRET" };
const sealer: Sealer = { protect: (b) => Buffer.from(b.toString("base64")), unprotect: (b) => Buffer.from(b.toString(), "base64") };

/** Google's token endpoint and Gmail's profile, as a stub fetch. `address`: who signed in. */
function google(o: { address: string; scope?: string; calls?: string[] }) {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const body = String(init?.body ?? "");
    o.calls?.push(`${u.split("?")[0]} ${body.includes("authorization_code") ? "code" : body.includes("refresh_token") ? "refresh" : ""}`.trim());
    if (u.startsWith("https://oauth2.googleapis.com/token")) {
      if (body.includes("grant_type=authorization_code")) return Response.json({ refresh_token: "1//NEW-REFRESH", scope: o.scope ?? "https://www.googleapis.com/auth/gmail.modify" });
      return Response.json({ access_token: "ya29.x", expires_in: 3600 });
    }
    if (u.endsWith("/profile")) return Response.json({ emailAddress: o.address });
    if (u.includes("/messages?")) return Response.json({ messages: [] });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
}

function setupWithConnection(fetchStub: typeof fetch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-gc-"));
  const vault = createSecretVault(path.join(dir, "vault.json"));
  vault.create(PASS);
  vault.put("account.google", JSON.stringify({ ...NEW_CLIENT, refreshToken: "1//MAIN", scope: GMAIL_SCOPE }));
  const accounts = createMailAccounts({ vault, primary: () => undefined });
  const outcomes: Array<[string, unknown]> = [];
  const setup = createConnectionSetup({
    vault, connections: {} as never, baseUrl: () => "http://127.0.0.1:7700", now: () => 0, refreshTools: () => {}, fetch: fetchStub,
    addGmailAccount: (l, g, a) => accounts.add(l, g, a), onGmailAccount: (l, out) => outcomes.push([l, out]),
  });
  return { vault, accounts, setup, outcomes };
}

test("an extra account signs in with the Google connection's client through IMPEX's own callback, not the deleted .env client", async () => {
  const calls: string[] = [];
  const { setup, accounts, outcomes } = setupWithConnection(google({ address: "SaundersWholesaleSales@gmail.com", calls }));
  assert.deepEqual(setup.clientConfig(), NEW_CLIENT);
  const url = new URL(setup.beginGmailAccount("saunders")!);
  assert.equal(url.searchParams.get("client_id"), NEW_CLIENT.clientId);
  assert.equal(url.searchParams.get("redirect_uri"), "http://127.0.0.1:7700/oauth/google/callback");
  assert.equal(url.searchParams.get("scope"), "https://www.googleapis.com/auth/gmail.modify");
  assert.equal(url.searchParams.get("prompt"), "select_account consent");
  assert.equal(url.searchParams.get("client_secret"), null);
  const r = await setup.finishGoogle(url.searchParams.get("state")!, "the-code");
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /Gmail account saunders \(saunderswholesalesales@gmail\.com\) is connected/);
  assert.deepEqual(outcomes, [["saunders", { address: "saunderswholesalesales@gmail.com" }]]);
  assert.equal(accounts.byAddress("saunderswholesalesales@gmail.com")?.label, "saunders");
  assert.doesNotMatch(JSON.stringify(outcomes) + r.message, /NEW-REFRESH|NEW-SECRET/);
  // The Google connection itself is untouched.
  assert.equal(setup.account()?.gmail, true);
  assert.equal((await setup.finishGoogle(url.searchParams.get("state")!, "again")).ok, false, "a sign-in link works once");
});

test("a sign-in without Gmail access, or to a mailbox that is already connected, stores nothing and says why", async () => {
  const noGmail = setupWithConnection(google({ address: "x@gmail.com", scope: "openid" }));
  let url = new URL(noGmail.setup.beginGmailAccount("x")!);
  const r = await noGmail.setup.finishGoogle(url.searchParams.get("state")!, "c");
  assert.equal(r.ok, false);
  assert.match(r.message, /Gmail access was not allowed/);
  assert.equal(noGmail.accounts.list().length, 0);

  const dup = setupWithConnection(google({ address: "sales@saunders.test" }));
  dup.accounts.add("saunders", { ...NEW_CLIENT, refreshToken: "1//S", scope: "https://www.googleapis.com/auth/gmail.modify" }, "sales@saunders.test");
  url = new URL(dup.setup.beginGmailAccount("second")!);
  const d = await dup.setup.finishGoogle(url.searchParams.get("state")!, "c");
  assert.equal(d.ok, false);
  assert.match(d.message, /already connected as saunders/);
  assert.deepEqual(dup.outcomes.map(([l]) => l), ["second"]);
});

test("the locked-vault setup page continues with the Google connection's client after the passphrase", async () => {
  const { vault, setup } = setupWithConnection(google({ address: "a@b.test" }));
  vault.lock();
  const link = setup.requestGmailAccount("saunders")!;
  const id = new URL(link).searchParams.get("id")!;
  const r = await setup.submit({ id, passphrase: PASS });
  assert.equal(new URL(r.url!).searchParams.get("client_id"), NEW_CLIENT.clientId);
});

test("start-up with a remembered vault: the email tools use the Google connection, never the deleted .env client", async () => {
  const config = testConfig({ GMAIL_CLIENT_ID: "old.apps.googleusercontent.com", GMAIL_CLIENT_SECRET: "GOCSPX-OLD", GMAIL_REFRESH_TOKEN: "1//OLD" });
  const v = createSecretVault(path.join(config.dataDir, "vault.json"), { seal: sealer });
  v.create(PASS);
  v.put("account.google", JSON.stringify({ ...NEW_CLIENT, refreshToken: "1//MAIN", scope: GMAIL_SCOPE }));
  v.remember();
  const legacy = fakeGmail({ address: "old@gmail.com" });
  const calls: string[] = [];
  const app = createApp(config, {
    adapters: [new FakeProvider("groq", [])], stderr: { write: () => true }, sleep: async () => {},
    gmail: legacy.gmail, vaultSeal: sealer, fetch: google({ address: "michael@gmail.com", calls }),
  });
  try {
    assert.equal(app.vault.state(), "unlocked");
    const r = await app.tools.execute({ id: "c", name: "email_search", input: { query: "x" } }, { signal: new AbortController().signal, now: () => 0, fetch: globalThis.fetch });
    assert.equal(r.isError, false, r.text);
    assert.equal(legacy.calls.search.length, 0, "the old client is not used");
    assert.ok(calls.some((c) => c.includes("oauth2.googleapis.com/token refresh")));
    assert.notEqual(app.gmail, legacy.gmail);
    assert.equal(app.mailAccounts.list()[0]!.client, app.gmail);
  } finally {
    await app.close?.();
  }
});

test("the Saunders outreach sends from the registry account for its own address, else its old token, never another account", () => {
  const main = fakeGmail({ address: "michael@gmail.com" });
  const saunders = fakeGmail({ address: "saunderswholesalesales@gmail.com" });
  const registry = { byAddress: (a: string) => (a.toLowerCase() === "saunderswholesalesales@gmail.com" ? { label: "saunders", address: a, primary: false, client: saunders.gmail } : undefined) };
  const own = salesMailbox(registry, { gmailAddress: "SaundersWholesaleSales@gmail.com", gmailRefreshToken: "1//OLD" }, { clientId: "old", clientSecret: "s" });
  assert.equal(own.gmail, saunders.gmail);
  assert.equal(own.own, true);
  const old = salesMailbox(registry, { gmailAddress: "other@shop.test", gmailRefreshToken: "1//OLD" }, { clientId: "old", clientSecret: "s" });
  assert.equal(old.own, false);
  assert.ok(old.gmail && old.gmail !== main.gmail && old.gmail !== saunders.gmail);
  assert.equal(salesMailbox(registry, {}, undefined).gmail, undefined, "no address, no mailbox: never the main account");
});

test("the email watch takes the main account's current sign-in at each check", async () => {
  const tokens: string[] = [];
  let gmail: { token: () => Promise<string> } | undefined = { token: async () => { tokens.push("first"); return "t1"; } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ messages: [] })) as typeof fetch;
  const warnings: string[] = [];
  const app = { get gmail() { return gmail; }, logger: { warn: (e: string) => warnings.push(e), info: () => {} }, config: { email: {} } };
  try {
    const stop = startEmailWatch(app as never, { seen: {} }, () => {});
    await new Promise((r) => setTimeout(r, 20));
    stop();
    assert.deepEqual(tokens, ["first"]);
    gmail = undefined;
    const stop2 = startEmailWatch(app as never, { seen: { a: "x" } }, () => {});
    await new Promise((r) => setTimeout(r, 20));
    stop2();
    assert.deepEqual(warnings, ["email_watch_failed"], "no Gmail: a logged failure, not a crash");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("regression 2026-12-02: signing in again with the main mailbox under a new label is refused", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-gc-"));
  const vault = createSecretVault(path.join(dir, "vault.json"));
  vault.create(PASS);
  vault.put("account.google", JSON.stringify({ ...NEW_CLIENT, refreshToken: "1//MAIN", scope: GMAIL_SCOPE }));
  const main = fakeGmail({ address: "MikeJHaber@gmail.com" });
  const accounts = createMailAccounts({ vault, primary: () => main.gmail });
  assert.equal(accounts.list()[0]!.address, undefined, "the main address is not known before Gmail is asked");
  const outcomes: Array<[string, unknown]> = [];
  const setup = createConnectionSetup({
    vault, connections: {} as never, baseUrl: () => "http://127.0.0.1:7700", now: () => 0, refreshTools: () => {}, fetch: google({ address: "mikejhaber@gmail.com" }),
    addGmailAccount: async (l, g, a) => { await accounts.learnAddresses(); accounts.add(l, g, a); }, onGmailAccount: (l, out) => outcomes.push([l, out]),
  });
  const url = new URL(setup.beginGmailAccount("personal")!);
  const r = await setup.finishGoogle(url.searchParams.get("state")!, "c");
  assert.equal(r.ok, false);
  assert.match(r.message, /mikejhaber@gmail\.com is already connected as main/);
  assert.deepEqual(accounts.list().map((a) => a.label), ["main"]);
});
