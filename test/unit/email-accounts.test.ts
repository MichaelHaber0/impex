// Several Gmail accounts (ADR-0085): each call resolves to exactly one account, sends never guess, and one account's
// mail is never read or answered through another. Includes the adversarial cases: wrong account, missing, ambiguous.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSecretVault } from "../../src/secrets/vault.ts";
import { ACCOUNT_KEY, createMailAccounts, startAccountSignIn } from "../../src/email/accounts.ts";
import { emailTools } from "../../src/email/tools.ts";
import { emailAccountTools } from "../../src/email/account-tools.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { checkTool } from "../../src/governor.ts";
import { checkTrigger } from "../../src/scheduler/triggers.ts";
import { createConnectionSetup } from "../../src/connections/setup.ts";
import type { GmailClient } from "../../src/email/gmail.ts";
import { fakeGmail, original } from "./fake-gmail.ts";

const ctx = { signal: new AbortController().signal, now: () => 0, fetch: globalThis.fetch };
const PASS = "a long vault passphrase";
const SALES_TOKEN = "1//SAUNDERS-REFRESH-SECRET";

let lastVaultFile = "";
function vaultIn(): ReturnType<typeof createSecretVault> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-mail-"));
  lastVaultFile = path.join(dir, "vault.json");
  const v = createSecretVault(lastVaultFile);
  v.create(PASS);
  return v;
}

/** Main account (michael@gmail.com) plus "saunders" (sales@saunders.test) stored in the vault. */
function setup(o: { saundersOpens?: string; noMain?: boolean } = {}) {
  const vault = vaultIn();
  const main = fakeGmail();
  const saunders = fakeGmail({ address: o.saundersOpens ?? "sales@saunders.test", inbox: [{ ...original, id: "s1", threadId: "st1", from: "Store <buyer@shop.test>", subject: "Wholesale order", messageId: "<order@shop.test>", references: undefined as never }] });
  const made: string[] = [];
  const accounts = createMailAccounts({
    vault, primary: () => (o.noMain ? undefined : main.gmail),
    makeClient: (creds) => { made.push(creds.refreshToken); return saunders.gmail; },
  });
  accounts.add("saunders", { clientId: "id.apps.googleusercontent.com", clientSecret: "GOCSPX-x", refreshToken: SALES_TOKEN, scope: "https://www.googleapis.com/auth/gmail.modify" }, "Sales@Saunders.test");
  const tools = createToolRegistry(emailTools(accounts));
  const run = (name: string, input: unknown) => tools.execute({ id: "c", name, input }, ctx);
  const nothingSent = () => main.calls.sent.length + saunders.calls.sent.length + main.calls.drafts.length + saunders.calls.drafts.length === 0;
  return { vault, main, saunders, accounts, tools, run, nothingSent, made };
}

test("the registry lists the main account and the vault accounts; a locked vault shows only the main one", () => {
  const { accounts, vault } = setup();
  assert.deepEqual(accounts.list().map((a) => [a.label, a.primary]), [["main", true], ["saunders", false]]);
  assert.equal(accounts.list()[1]!.address, "sales@saunders.test");
  assert.equal(accounts.defaultLabel(), "main");
  vault.lock();
  assert.deepEqual(accounts.list().map((a) => a.label), ["main"]);
  assert.equal(accounts.locked(), true);
});

test("ambiguous send: with two accounts and no account named, nothing is sent from either", async () => {
  const s = setup();
  for (const tool of ["email_send", "email_draft"]) {
    const r = await s.run(tool, { to: "bob@x.com", subject: "Hi", body: "Hello" });
    assert.equal(r.isError, true, tool);
    assert.match(r.text, /say which one to send from/);
    assert.match(r.text, /main <michael@gmail\.com>|main \(main\)/);
    assert.match(r.text, /saunders <sales@saunders\.test>/);
  }
  assert.ok(s.nothingSent());
});

test("\"me\" is his main mailbox: to himself alone the main account sends unasked, with somebody else the account is still asked for (E-2319)", async () => {
  const s = setup(), mail = { subject: "Buy milk", body: "Buy milk" };
  assert.equal((await s.run("email_send", { to: "me", ...mail })).isError, false);
  assert.deepEqual(s.main.calls.sent, [{ to: "michael@gmail.com", ...mail }]);
  assert.equal((await s.run("email_send", { account: "saunders", to: "Me", ...mail })).isError, false);
  assert.deepEqual(s.saunders.calls.sent, [{ to: "michael@gmail.com", ...mail }]);
  assert.match((await s.run("email_send", { to: "me, bob@x.com", ...mail })).text, /say which one to send from/);
  assert.equal((await s.run("email_draft", { account: "main", to: "bob@x.com", cc: "myself", ...mail })).isError, false);
  assert.deepEqual(s.main.calls.drafts, [{ to: "bob@x.com", cc: "michael@gmail.com", ...mail }]);
  const alone = setup({ noMain: true });
  assert.equal((await alone.run("email_send", { to: "me", ...mail })).isError, false);
  assert.equal(alone.saunders.calls.sent[0]!.to, "sales@saunders.test");
});

test("missing account: an unknown label or address is refused and lists the real ones", async () => {
  const s = setup();
  const r = await s.run("email_send", { account: "work", to: "bob@x.com", subject: "Hi", body: "Hello" });
  assert.equal(r.isError, true);
  assert.match(r.text, /No Gmail account "work"\. Connected: main.*saunders <sales@saunders\.test>/);
  // E-254: nothing was attempted, so the task record must not call the send unconfirmed.
  assert.equal(r.errorClass, "invalid");
  assert.notEqual(r.unknown, true);
  assert.equal((await s.run("email_search", { account: "nobody@else.test", query: "x" })).isError, true);
  assert.ok(s.nothingSent());
  assert.equal(s.saunders.calls.search.length + s.main.calls.search.length, 0);
});

test("a named account sends from that account only, and the result says which", async () => {
  const s = setup();
  const r = await s.run("email_send", { account: "Saunders", to: "buyer@shop.test", subject: "Price list", body: "Attached." });
  assert.equal(r.isError, false, r.text);
  assert.equal(s.saunders.calls.sent.length, 1);
  assert.equal(s.main.calls.sent.length, 0);
  assert.match(r.text, /^Sent from saunders <sales@saunders\.test>:/);
  // By address works too, and goes to the right mailbox.
  const byAddress = await s.run("email_draft", { account: "Michael <michael@gmail.com>", to: "a@b.test", subject: "s", body: "b" });
  assert.equal(byAddress.isError, false, byAddress.text);
  assert.equal(s.main.calls.drafts.length, 1);
  assert.match(byAddress.text, /main <michael@gmail\.com>/);
});

test("wrong-account reply: an id from one account is never answered or read through another", async () => {
  const s = setup();
  const cross = await s.run("email_send", { account: "main", replyTo: "saunders:s1", to: "buyer@shop.test", subject: "Re: order", body: "Yes" });
  assert.equal(cross.isError, true);
  assert.match(cross.text, /Refused: saunders:s1 is a message in the saunders account, not main/);
  assert.equal((await s.run("email_read", { account: "main", id: "saunders:s1" })).isError, true);
  assert.equal((await s.run("email_read", { id: "work:s1" })).isError, true, "an id from an account that is not connected");
  assert.ok(s.nothingSent());
  assert.deepEqual(s.main.calls.read, []);
  // Without account, the reply goes from the account that received the mail, threaded on its own copy.
  const reply = await s.run("email_send", { replyTo: "saunders:s1", to: "buyer@shop.test", subject: "Re: order", body: "Yes" });
  assert.equal(reply.isError, false, reply.text);
  assert.equal(s.saunders.calls.sent[0]?.replyTo?.threadId, "st1");
  assert.equal(s.main.calls.sent.length, 0);
});

test("a stored sign-in that now opens a different mailbox is refused before sending", async () => {
  const s = setup({ saundersOpens: "someone.else@gmail.com" });
  const r = await s.run("email_send", { account: "saunders", to: "buyer@shop.test", subject: "s", body: "b" });
  assert.equal(r.isError, true);
  assert.match(r.text, /opens someone\.else@gmail\.com, not sales@saunders\.test/);
  assert.ok(s.nothingSent());
});

test("reads: the default account when none is named, ids carry their account, and all searches every account", async () => {
  const s = setup();
  const def = await s.run("email_search", { query: "is:unread" });
  assert.match(def.text, /^Account: main/);
  assert.match(def.text, /\[main:m1\]/);
  assert.equal(s.saunders.calls.search.length, 0);
  const read = await s.run("email_read", { id: "saunders:s1" });
  assert.match(read.text, /^Account: saunders <sales@saunders\.test>/);
  assert.match(read.text, /id: saunders:s1/);
  assert.deepEqual(s.saunders.calls.read, ["s1"]);
  const all = await s.run("email_search", { account: "all", query: "x" });
  assert.match(all.text, /Account: main[\s\S]*\[main:m1\][\s\S]*Account: saunders[\s\S]*\[saunders:s1\]/);
  s.accounts.setDefault("saunders");
  assert.match((await s.run("email_search", { query: "x" })).text, /^Account: saunders/);
  assert.equal((await s.run("email_send", { to: "a@b.test", subject: "s", body: "b" })).isError, true, "a default never chooses the sender");
});

test("one account keeps the old behaviour: plain ids, sending without naming it", async () => {
  const main = fakeGmail();
  const accounts = createMailAccounts({ vault: vaultIn(), primary: () => main.gmail });
  const tools = createToolRegistry(emailTools(accounts));
  const r = await tools.execute({ id: "c", name: "email_search", input: { query: "x" } }, ctx);
  assert.match(r.text, /\[m1\]/);
  assert.equal((await tools.execute({ id: "c", name: "email_send", input: { to: "a@b.test", subject: "s", body: "b" } }, ctx)).isError, false);
  assert.equal(main.calls.sent.length, 1);
});

test("no account at all, or only locked ones: a clear error, never a crash", async () => {
  const s = setup({ noMain: true });
  s.vault.lock();
  const r = await s.run("email_search", { query: "x" });
  assert.equal(r.isError, true);
  assert.match(r.text, /No Gmail account is connected\. Other accounts are in the vault, which is locked/);
});

test("email_accounts: list shows labels and addresses but never a token; remove asks; the main account cannot be removed here", async () => {
  const s = setup();
  const reports: string[] = [];
  const [tool] = emailAccountTools({ accounts: s.accounts, vaultState: () => s.vault.state(), report: (t) => reports.push(t) });
  const reg = createToolRegistry([tool!]);
  const run = (input: unknown) => reg.execute({ id: "c", name: "email_accounts", input }, ctx);
  const list = await run({ action: "list" });
  assert.match(list.text, /main .*\(main\) \[default for reading\]/);
  assert.match(list.text, /saunders <sales@saunders\.test>/);
  assert.doesNotMatch(list.text, /SAUNDERS-REFRESH-SECRET|GOCSPX/);
  assert.equal(checkTool(tool!, new Set(["email_accounts"]), { input: { action: "remove", label: "saunders" } }).decision, "ask");
  assert.equal(checkTool(tool!, new Set(), { input: { action: "list" } }).decision, "allow");
  assert.equal((await run({ action: "remove", label: "main" })).isError, true);
  assert.match((await run({ action: "rename", label: "main", new_label: "personal" })).text, /Renamed main to personal/);
  assert.equal(s.accounts.list()[0]!.label, "personal");
  assert.equal((await run({ action: "rename", label: "personal", new_label: "saunders" })).isError, true, "labels stay unique");
  assert.equal((await run({ action: "add", label: "saunders" })).isError, true, "an existing label is not replaced");
  assert.equal((await run({ action: "add", label: "Bad Label!" })).isError, true);
  assert.match((await run({ action: "remove", label: "saunders" })).text, /Removed the Gmail account saunders/);
  assert.equal(s.vault.get(`${ACCOUNT_KEY}saunders`), undefined);
  assert.deepEqual(s.accounts.list().map((a) => a.label), ["personal"]);
});

test("email_accounts add: Google sign-in with the account chooser and Gmail only; a locked vault gets a setup link", async () => {
  const s = setup();
  const opened: string[] = [];
  const reports: string[] = [];
  let finish!: (code: string) => void;
  const signIn = (label: string) => startAccountSignIn(s.accounts, label, {
    client: { clientId: "id.apps.googleusercontent.com", clientSecret: "GOCSPX-x" },
    loopback: async () => ({ redirectUri: "http://127.0.0.1:5555/", code: new Promise<string>((r) => (finish = r)), close: () => {} }),
    exchange: async () => ({ refreshToken: "1//NEW-SECRET", scope: "https://www.googleapis.com/auth/gmail.modify" }),
    makeClient: () => ({ profile: async () => ({ emailAddress: "Me.Personal@gmail.com" }) }),
  });
  const [tool] = emailAccountTools({ accounts: s.accounts, vaultState: () => s.vault.state(), startSignIn: signIn, setupLink: (l) => `http://127.0.0.1:1/connect/setup?id=${l}`, openUrl: (u) => void opened.push(u), report: (t) => reports.push(t) });
  const reg = createToolRegistry([tool!]);
  const out = await reg.execute({ id: "c", name: "email_accounts", input: { action: "add", label: "personal" } }, ctx);
  assert.equal(out.isError, false, out.text);
  const url = new URL(opened[0]!);
  assert.equal(url.searchParams.get("prompt"), "select_account consent");
  assert.equal(url.searchParams.get("scope"), "https://www.googleapis.com/auth/gmail.modify");
  assert.equal(url.searchParams.get("redirect_uri"), "http://127.0.0.1:5555/");
  finish("code");
  await new Promise((r) => setTimeout(r, 20));
  assert.match(reports[0]!, /Gmail account personal <me\.personal@gmail\.com> is connected/);
  assert.deepEqual(s.accounts.list().map((a) => a.label), ["main", "personal", "saunders"]);
  assert.doesNotMatch(out.text + reports.join(""), /NEW-SECRET/);

  s.vault.lock();
  const locked = await reg.execute({ id: "c", name: "email_accounts", input: { action: "add", label: "work" } }, ctx);
  assert.match(locked.text, /enter his IMPEX vault passphrase.*http:\/\/127\.0\.0\.1:1\/connect\/setup\?id=work/);
});

test("signing in to an account that is already connected is refused, so two labels never share a mailbox", async () => {
  const s = setup();
  const { done } = await startAccountSignIn(s.accounts, "second", {
    client: { clientId: "id.apps.googleusercontent.com", clientSecret: "GOCSPX-x" },
    loopback: async () => ({ redirectUri: "http://127.0.0.1:5555/", code: Promise.resolve("code"), close: () => {} }),
    exchange: async () => ({ refreshToken: "1//DUP" }),
    makeClient: () => ({ profile: async () => ({ emailAddress: "sales@saunders.test" }) }),
  });
  await assert.rejects(done, /already connected as saunders/);
  assert.deepEqual(s.accounts.list().map((a) => a.label), ["main", "saunders"]);
});

test("the setup page unlocks the vault and then continues to Google for that account", async () => {
  const vault = vaultIn();
  vault.lock();
  const started: string[] = [];
  const setupPage = createConnectionSetup({
    vault, connections: {} as never, baseUrl: () => "http://127.0.0.1:4000", now: () => 0, refreshTools: () => {},
    startGmailAccount: async (label) => { started.push(label); return "https://accounts.google.com/o/oauth2/v2/auth?x=1"; },
  });
  const link = setupPage.requestGmailAccount("saunders")!;
  const id = new URL(link).searchParams.get("id")!;
  const draft = setupPage.inspect(id)!;
  assert.equal(draft.google, true);
  assert.equal((draft as { gmailAccount?: string }).gmailAccount, "saunders");
  assert.equal(draft.vault, "locked");
  await assert.rejects(setupPage.submit({ id }), /passphrase/);
  const r = await setupPage.submit({ id, passphrase: PASS });
  assert.equal(r.url, "https://accounts.google.com/o/oauth2/v2/auth?x=1");
  assert.equal(vault.state(), "unlocked");
  assert.deepEqual(started, ["saunders"]);
  assert.equal(setupPage.inspect(id), undefined, "the link works once");
});

test("an email watch names its account and reports ids that the email tools resolve to that account", async () => {
  const calls: Array<string | undefined> = [];
  const searchMail = async (_q: string, _m: number, _s?: AbortSignal, account?: string) => {
    calls.push(account);
    return [{ id: "s1", ref: "saunders:s1", from: "Store", subject: "Order", date: "d", snippet: "" }];
  };
  const base = await checkTrigger({ kind: "email", query: "order", account: "saunders" }, {}, { searchMail });
  const fired = await checkTrigger({ kind: "email", query: "order", account: "saunders" }, { ...base.state, seen: [] }, { searchMail });
  assert.deepEqual(calls, ["saunders", "saunders"]);
  assert.match(fired.what!, /in the saunders account/);
  assert.match(fired.what!, /id saunders:s1/);
});

test("vault account tokens are stored only encrypted, and never reach the client except as credentials", () => {
  const s = setup();
  const onDisk = fs.readFileSync(lastVaultFile, "utf8");
  assert.ok(!onDisk.includes("SAUNDERS-REFRESH-SECRET") && !onDisk.includes("sales@saunders.test"));
  s.accounts.list();
  assert.deepEqual(s.made, [SALES_TOKEN]);
  for (const a of s.accounts.list()) assert.doesNotMatch(s.accounts.describe(a), /SECRET/);
});

test("the app wires several accounts into the email tools and email_accounts", async () => {
  const { testApp } = await import("./helpers.ts");
  const f = fakeGmail();
  const { app } = testApp({}, {}, { gmail: f.gmail as GmailClient });
  assert.ok(app.tools.get("email_accounts"));
  assert.deepEqual(app.mailAccounts.list().map((a) => a.label), ["main"]);
  const r = await app.tools.execute({ id: "c", name: "email_accounts", input: { action: "list" } }, ctx);
  assert.match(r.text, /main/);
});
