import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";
import { test } from "node:test";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { PublicAssistant } from "../../src/public/assistant.ts";
import { metaWhatsApp } from "../../src/public/providers.ts";
import { publicServer } from "../../src/public/server.ts";

const origin = "https://public.example";
const phoneOne = "+4915112340101";
const phoneTwo = "+4915112340102";
const brazil = "+5511990000101";
const emailOne = "private-one@example.test";
const emailFor = (phone: string) => `${phone.slice(1)}@example.test`;

async function setup(options: { deliverEmail?: boolean } = {}) {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const modelRequests: AdapterRequest[] = [];
  const assistant = new PublicAssistant(accounts, {
    async complete(request) {
      modelRequests.push(request);
      const text = request.messages.at(-1)!.text;
      const toolCalls = text.startsWith("save ") ? [{ id: "fake", name: "save_note", input: { name: "private", text: text.slice(5) } }] : [];
      return { text: "Hello", toolCalls, model: "test", stopReason: toolCalls.length ? "tool_use" : "end", tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, native: null };
    },
  });
  const replies: string[] = [];
  const emails: { email: string; code: string }[] = [];
  const secret = "meta-test-secret";
  const whatsapp = metaWhatsApp({ token: "fake", appSecret: secret, verifyToken: "verify-secret", numberId: "999", version: "v24.0", allowSend: () => true, fetch: async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.type, "text");
    replies.push(payload.text.body);
    return new Response("{}", { status: 200 });
  } });
  const { server, drained } = publicServer({ accounts, assistant, origin, whatsapp, whatsappNumber: "+15555550101", verificationEmail: {
    async send(email, code) { emails.push({ email, code }); return options.deliverEmail !== false; },
  } });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const post = (path: string, body: unknown, cookie = "", requestOrigin = origin) => fetch(`${base}${path}`, { method: "POST", headers: { origin: requestOrigin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
  const start = async (phone: string, email = emailFor(phone)) => {
    const response = await post("/api/signup", { email, phone, consent: true });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    const code = emails.at(-1)!.code;
    assert.match(code, /^\d{6}$/);
    return { code, cookie: response.headers.get("set-cookie")!.split(";")[0]! };
  };
  const verify = (attempt: { code: string; cookie: string }, code = attempt.code) => post("/api/verify", { code }, attempt.cookie);
  const readActivation = async (response: Response) => {
    assert.equal(response.status, 200);
    const { whatsappUrl } = await response.json() as { whatsappUrl: string };
    const url = new URL(whatsappUrl);
    assert.equal(url.origin, "https://wa.me");
    assert.equal(url.pathname, "/15555550101");
    const command = url.searchParams.get("text")!;
    assert.match(command, /^\/start [\w-]{43}$/);
    return command;
  };
  const activate = (cookie: string) => post("/api/activate", {}, cookie);
  const session = (response: Response) => response.headers.get("set-cookie")!.split(";")[0]!;
  const state = async (cookie: string) => ((await (await fetch(`${base}/api/bootstrap`, { headers: { cookie } })).json()) as { account: { mode: string; messages: unknown[]; pending: string | null } | null }).account;
  const chat = async (cookie: string, text: string) => (await (await post("/api/chat", { text }, cookie)).json()) as { reply: string; mode: string | null; pending: string | null };
  const payload = (id: string, sender: string, text: string, number = "999", time = Date.now()) => JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: number }, messages: [{ id, from: sender.slice(1), timestamp: String(Math.floor(time / 1000)), type: "text", text: { body: text } }] } }] }] });
  const hook = (body: string, signature = createHmac("sha256", secret).update(body).digest("hex")) => fetch(`${base}/whatsapp/webhook`, { method: "POST", headers: { "x-hub-signature-256": `sha256=${signature}` }, body });
  async function signIn(phone: string, email?: string) {
    const attempt = await start(phone, email);
    const command = await readActivation(await verify(attempt));
    const id = randomBytes(12).toString("hex");
    assert.equal((await hook(payload(id, phone, command))).status, 200);
    await waitFor(() => Boolean(accounts.whatsappAccount(phone, Date.now())));
    const response = await activate(attempt.cookie);
    assert.equal(response.status, 200);
    return session(response);
  }
  return { accounts, assistant, base, modelRequests, replies, emails, post, start, verify, readActivation, activate, signIn, session, state, chat, payload, hook, async close() {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await drained();
    accounts.close();
  } };
}

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 160; i++) { if (check()) return; await setTimeout(20); }
  assert.fail("Timed out waiting for the WhatsApp worker");
}

test("signup verifies email before issuing a one-time link bound to the signed WhatsApp sender and original browser", async (t) => {
  const app = await setup();
  t.after(() => app.close());
  assert.equal((await app.post("/api/chat", { text: "Hi" })).status, 401);
  assert.equal((await app.post("/api/signup", { email: emailOne, phone: phoneOne, consent: true }, "", "https://other.example")).status, 403);
  assert.equal((await app.post("/api/signup", { phone: phoneOne, consent: true })).status, 400);
  assert.equal((await app.post("/api/signup", { email: emailOne, phone: "5555550101", consent: true })).status, 400);
  assert.equal((await app.post("/api/signup", { email: emailOne, phone: phoneOne, consent: false })).status, 400);
  const attempt = await app.start(phoneOne, emailOne.toUpperCase());
  assert.equal(app.emails[0]?.email, emailOne);
  assert.equal(app.replies.length, 0);
  assert.equal((await app.activate(attempt.cookie)).status, 202);
  assert.equal((await app.verify({ ...attempt, cookie: "" })).status, 400);
  assert.equal((await app.verify(attempt, attempt.code === "000000" ? "000001" : "000000")).status, 400);
  const text = await app.readActivation(await app.verify(attempt));
  assert.equal((await app.verify(attempt)).status, 400);
  assert.equal((await app.hook(app.payload("bad", phoneOne, text), "bad")).status, 403);
  await app.hook(app.payload("different-phone", phoneTwo, text));
  assert.equal((await app.activate(attempt.cookie)).status, 202);
  assert.equal(app.accounts.whatsappAccount(phoneTwo, Date.now()), undefined);
  const msg = app.payload("matching-phone", phoneOne, text);
  await app.hook(msg);
  await app.hook(msg);
  await waitFor(() => Boolean(app.accounts.whatsappAccount(phoneOne, Date.now())));
  assert.equal((await app.activate("")).status, 202);
  const verified = await app.activate(attempt.cookie);
  assert.equal(verified.status, 200);
  assert.match(verified.headers.get("set-cookie")!, /^__Host-impex=.+; Path=\/; Secure; HttpOnly; SameSite=Strict/);
  assert.deepEqual(await app.state(app.session(verified)), { mode: "full", messages: [], pending: null });
  assert.equal((await app.activate(attempt.cookie)).status, 202);
  assert.equal(app.replies.length, 0);
  assert.equal(app.accounts.whatsappAccount(phoneOne, Date.now())?.mode, "full");
});

test("accounts isolate history, notes and approvals, with Full Access and an opt-in Ask First", async (t) => {
  const app = await setup();
  t.after(() => app.close());
  const a = await app.signIn(phoneOne);
  const b = await app.signIn(phoneTwo);
  assert.match((await app.chat(a, "save secret of A")).reply, /Saved/);
  assert.equal((await app.chat(b, "/notes")).reply, "No saved notes.");
  assert.equal((await app.state(b))?.messages.length, 0);
  const changed = await app.post("/api/mode", { mode: "ask" }, a);
  assert.equal(((await changed.json()) as { mode: string }).mode, "ask");
  const pending = await app.chat(a, "save Ask first text");
  assert.match(pending.reply, /Save note.*Ask first text/s);
  assert.match((await app.chat(b, `/approve ${pending.pending}`)).reply, /expired/);
  assert.equal((await app.state(a))?.pending, pending.pending);
  assert.match((await app.chat(a, `/approve ${pending.pending}`)).reply, /Saved/);
  assert.match((await app.chat(a, `/approve ${pending.pending}`)).reply, /already handled/);
  assert.equal((await app.state(a))?.pending, null);
  assert.equal((await app.state(b))?.mode, "full");
  assert.match((await app.chat(a, "/delete-account")).reply, /confirm/);
  assert.ok(await app.state(a));
  assert.equal((await app.chat(a, "/delete-account confirm")).mode, null);
  assert.equal(await app.state(a), null);
  assert.ok(await app.state(b));
  assert.equal((await app.post("/api/logout", {}, b)).status, 200);
  assert.equal(await app.state(b), null);
});

test("WhatsApp checks destination and freshness, shares account settings and gates AI", async (t) => {
  const app = await setup();
  t.after(() => app.close());
  const verify = await fetch(`${app.base}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify-secret&hub.challenge=123`);
  assert.equal(await verify.text(), "123");
  assert.equal((await app.hook(app.payload("invalid", brazil, "/start"), "bad")).status, 403);
  assert.equal((await app.hook(app.payload("invalid-phone", "+05555550101", "/start"))).status, 200);
  assert.equal((await app.hook(app.payload("mismatch", brazil, "/start", "123"))).status, 200);
  assert.equal((await app.hook(app.payload("stale", brazil, "/start", "999", Date.now() - 1000_000))).status, 200);
  const web = await app.signIn(brazil);
  assert.equal(app.replies.length, 0);
  assert.equal(app.modelRequests.length, 0);
  await app.hook(app.payload("change", brazil, "/mode ask"));
  await waitFor(() => app.replies.length === 1);
  assert.equal(app.accounts.whatsappAccount(brazil, Date.now())?.mode, "ask");
  assert.equal((await app.state(web))?.mode, "ask");
  await app.hook(app.payload("ask-ai", brazil, "save secret using the model"));
  await waitFor(() => app.replies.length === 2);
  assert.match(app.replies[1]!, /awaiting Meta authorization/);
  assert.equal(app.modelRequests.length, 0);
  await app.hook(app.payload("logout", brazil, "/logout"));
  await waitFor(() => app.replies.length === 3);
  assert.equal(app.accounts.whatsappAccount(brazil, Date.now()), undefined);
  assert.ok(await app.state(web));
});

test("account storage survives restarts without putting phone, tokens or chat text on disk in plaintext", () => {
  const directory = mkdtempSync(join(tmpdir(), "impex-public-"));
  try {
    const file = join(directory, "accounts.sqlite");
    const key = randomBytes(32);
    const before = new Accounts(file, key);
    const now = Date.now();
    const { browser, code } = before.beginSignup(emailOne, phoneOne, now);
    const link = before.verifyEmail(browser, code, now)!;
    assert.equal(before.linkWhatsApp(phoneOne, link, now), true);
    const { account, token } = before.finishSignup(browser, now)!;
    account.messages.push({ role: "user", text: "this sentence is private" });
    account.notes["preference"] = "old fictional preference";
    before.save(account);
    const secondWorker = new Accounts(file, key);
    const stale = secondWorker.account(account.id)!;
    account.notes["preference"] = "corrected fictional preference";
    const request = randomUUID();
    before.commitChat(account, request, "private correction request", "private correction reply", now);
    stale.notes["preference"] = "stale worker must not overwrite the correction";
    assert.throws(() => secondWorker.save(stale), /account changed/);
    secondWorker.close();
    account.notes["preference"] = "uncommitted change";
    assert.throws(() => before.commitChat(account, request, "private correction request", "duplicate", now));
    before.close();
    const raw = readFileSync(file);
    for (const value of [phoneOne, emailOne, browser, link, token, "this sentence is private", "corrected fictional preference", "private correction reply"]) assert.equal(raw.includes(value), false);
    const after = new Accounts(file, key);
    assert.equal(after.signedIn(token, now)?.messages[0]?.text, "this sentence is private");
    assert.equal(after.signedIn(token, now)?.notes["preference"], "corrected fictional preference");
    assert.deepEqual(after.chatReceipt(account.id, request, "private correction request", now), { conflict: false, reply: "private correction reply" });
    after.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("HTTP chat retries are scoped to the authenticated account and execute once", async (t) => {
  const app = await setup();
  t.after(() => app.close());
  const a = await app.signIn(phoneOne);
  const b = await app.signIn(phoneTwo);
  const requestId = randomUUID();
  const send = (cookie: string, text: string) => app.post("/api/chat", { requestId, text }, cookie);
  const first = await send(a, "save historical amber");
  assert.equal(first.status, 200);
  const duplicate = await send(a, "save historical amber");
  assert.deepEqual(await duplicate.json(), await first.json());
  assert.equal(app.modelRequests.length, 1);
  assert.equal((await send(a, "save forged blue")).status, 409);
  assert.equal((await send(b, "save independent blue")).status, 200);
  assert.equal(app.modelRequests.length, 2);
  assert.equal(app.accounts.whatsappAccount(phoneOne, Date.now())?.notes.private, "historical amber");
  assert.equal(app.accounts.whatsappAccount(phoneTwo, Date.now())?.notes.private, "independent blue");
  assert.equal((await app.post("/api/chat", { requestId, text: "hi", accountId: app.accounts.whatsappAccount(phoneOne, Date.now())?.id }, b)).status, 400);
});

test("signup codes expire and lock after five incorrect attempts", () => {
  const accounts = new Accounts(":memory:", randomBytes(32));
  try {
    const now = Date.now();
    const { browser, code } = accounts.beginSignup(emailOne, phoneOne, now);
    const wrong = code === "000000" ? "000001" : "000000";
    assert.equal(accounts.verifyEmail(browser, code, now + 600_000), undefined);
    for (let i = 0; i < 5; i++) assert.equal(accounts.verifyEmail(browser, wrong, now), undefined);
    assert.equal(accounts.verifyEmail(browser, code, now), undefined);
  } finally { accounts.close(); }
});

test("failed delivery provides no browser credential, and signup throttles the same email across phones", async (t) => {
  const app = await setup({ deliverEmail: false });
  t.after(() => app.close());
  for (let i = 0; i < 5; i++) {
    const response = await app.post("/api/signup", { email: emailOne, phone: `+1555555010${i}`, consent: true });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("set-cookie"), null);
  }
  assert.equal((await app.post("/api/signup", { email: emailOne.toUpperCase(), phone: phoneTwo, consent: true })).status, 429);
  assert.equal(app.emails.length, 5);
  assert.equal((await app.verify({ cookie: "", code: app.emails[0]!.code })).status, 400);
  assert.equal(app.replies.length, 0);
});

test("account recovery requires the existing email and phone and issues one session per activation", async (t) => {
  const app = await setup();
  t.after(() => app.close());
  const first = await app.signIn(phoneOne, emailOne);
  const original = app.accounts.whatsappAccount(phoneOne, Date.now())!.id;
  await app.chat(first, "save recoverable private data");

  for (const [phone, email] of [[phoneOne, "unrelated@example.test"], [phoneTwo, emailOne]] as const) {
    const attempt = await app.start(phone, email);
    const command = await app.readActivation(await app.verify(attempt));
    await app.hook(app.payload(randomUUID(), phone, command));
    assert.equal((await app.activate(attempt.cookie)).status, 202);
  }
  assert.equal(app.accounts.whatsappAccount(phoneTwo, Date.now()), undefined);

  const attempt = await app.start(phoneOne, emailOne);
  const command = await app.readActivation(await app.verify(attempt));
  await app.hook(app.payload("recovery", phoneOne, command));
  const checked = await Promise.all([app.activate(attempt.cookie), app.activate(attempt.cookie)]);
  assert.deepEqual(checked.map((response) => response.status).sort(), [200, 202]);
  const recovered = app.session(checked.find((response) => response.status === 200)!);
  assert.equal(app.accounts.whatsappAccount(phoneOne, Date.now())?.id, original);
  assert.equal((await app.chat(recovered, "/notes")).reply, "private");
  const pending = await app.start(phoneOne, emailOne);
  const pendingCommand = await app.readActivation(await app.verify(pending));
  assert.equal((await app.post("/api/disconnect-whatsapp", {}, recovered)).status, 200);
  assert.equal(app.accounts.whatsappAccount(phoneOne, Date.now()), undefined);
  await app.hook(app.payload("recovery", phoneOne, command));
  await app.hook(app.payload("new-message-same-link", phoneOne, command));
  await app.hook(app.payload("pending-invalidated", phoneOne, pendingCommand));
  assert.equal((await app.activate(pending.cookie)).status, 202);
  assert.equal(app.accounts.whatsappAccount(phoneOne, Date.now()), undefined);
});

test("unused WhatsApp activation links expire", () => {
  const accounts = new Accounts(":memory:", randomBytes(32));
  try {
    const now = Date.now();
    const { browser, code } = accounts.beginSignup(emailOne, phoneOne, now);
    const link = accounts.verifyEmail(browser, code, now)!;
    assert.equal(accounts.linkWhatsApp(phoneOne, link, now + 600_000), false);
    assert.equal(accounts.finishSignup(browser, now + 600_000), undefined);
  } finally { accounts.close(); }
});

test("legacy phone-only accounts require an existing authenticated session to enroll an email", () => {
  const directory = mkdtempSync(join(tmpdir(), "impex-legacy-identity-"));
  const file = join(directory, "accounts.sqlite");
  const key = randomBytes(32);
  const now = Date.now();
  try {
    const before = new Accounts(file, key);
    const { browser, code } = before.beginSignup(emailOne, phoneOne, now);
    const link = before.verifyEmail(browser, code, now)!;
    assert.equal(before.linkWhatsApp(phoneOne, link, now), true);
    const { account, token } = before.finishSignup(browser, now)!;
    account.notes.saved = "legacy notes";
    before.save(account);
    before.close();
    const fixture = new DatabaseSync(file);
    fixture.exec("DELETE FROM account_emails");
    fixture.close();

    const migrated = new Accounts(file, key);
    try {
      assert.equal(migrated.whatsappAccount(phoneOne, now), undefined);
      const untrusted = migrated.beginSignup("unrelated@example.test", phoneOne, now);
      assert.equal(migrated.linkWhatsApp(phoneOne, migrated.verifyEmail(untrusted.browser, untrusted.code, now)!, now), false);
      const trusted = migrated.beginSignup(emailOne, phoneOne, now, token);
      assert.equal(migrated.linkWhatsApp(phoneOne, migrated.verifyEmail(trusted.browser, trusted.code, now)!, now), true);
      const recovered = migrated.finishSignup(trusted.browser, now)!;
      assert.equal(recovered.account.id, account.id);
      assert.equal(recovered.account.notes.saved, "legacy notes");
    } finally { migrated.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("WhatsApp workers share persistent message leases and only one can complete a delivery", () => {
  const directory = mkdtempSync(join(tmpdir(), "impex-whatsapp-lease-"));
  const file = join(directory, "accounts.sqlite");
  const key = randomBytes(32);
  const now = Date.now();
  const first = new Accounts(file, key);
  const second = new Accounts(file, key);
  try {
    first.queue("message-id", phoneOne, "HELP", now, now);
    second.queue("message-id", phoneOne, "untrusted duplicate", now, now);
    const original = first.next(now)!;
    assert.equal(original.text, "HELP");
    assert.equal(second.next(now), undefined);
    const recovered = second.next(original.claimedUntil)!;
    assert.equal(recovered.receivedAt, now);
    assert.equal(first.finish(original), false);
    assert.equal(second.finish(recovered), true);
    assert.equal(second.finish(recovered), false);
    first.queue("message-id", phoneOne, "HELP", now, now);
    assert.equal(first.next(recovered.claimedUntil), undefined);
  } finally {
    second.close();
    first.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
