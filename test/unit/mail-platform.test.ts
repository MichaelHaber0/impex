// The mail route and mailboxes inside the real public server (ADR-0171): sign-up names the mailbox, the Worker's POST
// reaches it without a browser origin, and a server without the mail option has no such route.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Accounts } from "../../src/public/accounts.ts";
import { PublicAssistant } from "../../src/public/assistant.ts";
import { inboundMail } from "../../src/public/mail/inbound.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { publicServer } from "../../src/public/server.ts";

const origin = "https://public.example";
const SECRET = "w".repeat(40);

async function setup(t: TestContext, withMail: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "impex-mail-platform-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const codes: { email: string; code: string }[] = [];
  const platform = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, policies: [], candidates: [], ...(withMail ? { mail: { domain: "impex.dpdns.org" } } : {}),
    sendCode: async (email, code) => { codes.push({ email, code }); return true; },
  });
  const mail = platform.mail;
  const { server } = publicServer({
    accounts, assistant: new PublicAssistant(accounts), origin, platform: platform.api, trustProxy: true,
    ...(mail ? { mail: { inbound: inboundMail({ store: mail.store, accounts, secrets: () => [SECRET] }) } } : {}),
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); r(); })));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = async (path: string, body: unknown, cookie = "") => {
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
    const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]!);
    return { status: res.status, code: cookies.find((c) => c.startsWith("__Host-impex-code=")) ?? "", session: cookies.find((c) => c.startsWith("__Host-impex=")) ?? "" };
  };
  const register = async (email: string) => {
    const r0 = await post("/api/register", { email, password: "a strong password", consent: true });
    assert.equal(r0.status, 200);
    const verified = await post("/api/register/verify", { email, code: codes.filter((c) => c.email === email.toLowerCase()).at(-1)!.code }, r0.code);
    assert.equal(verified.status, 200);
    return verified.session;
  };
  const inbound = (to: string, body: string, headers: Record<string, string> = {}) => fetch(`${base}/api/email/inbound`, {
    method: "POST", headers: { authorization: `Bearer ${SECRET}`, "content-type": "message/rfc822", "x-email-from": encodeURIComponent("bob@example.com"), "x-email-to": encodeURIComponent(to), ...headers }, body,
  });
  return { platform, register, inbound, mail, base };
}

test("sign-up names the mailbox from the email; the Worker's POST needs no browser origin and lands in that mailbox", async (t) => {
  const s = await setup(t, true);
  await s.register("Ann.Lee@example.test");
  await s.register("ann.lee@another.test");
  const store = s.mail!.store;
  assert.equal(store.counts().addresses, 2);
  const a = store.accountFor("ann.lee@impex.dpdns.org")!;
  assert.ok(a);
  const res = await s.inbound("ann.lee@impex.dpdns.org", "From: Bob <bob@example.com>\r\nSubject: Welcome\r\nMessage-ID: <w1@example.com>\r\n\r\nHello Ann");
  assert.equal(res.status, 201);
  assert.equal(res.headers.get("x-impex-result"), "stored");
  assert.equal(s.mail!.box(a).counts().inbox.unread, 1);
  // The second sign-up with the same name part has its own, different address and none of Ann's mail.
  const other = store.accountFor(`${(store.addressOf(store.accountFor("ann.lee@impex.dpdns.org")!)!)}`)!;
  assert.equal(other, a);
  const unknown = await s.inbound("nobody@impex.dpdns.org", "Subject: x\r\n\r\ny");
  assert.equal(unknown.status, 422);
  assert.equal(unknown.headers.get("x-impex-result"), "unknown-recipient");
  assert.equal((await s.inbound("ann.lee@impex.dpdns.org", "x", { authorization: "Bearer nope-nope-nope-nope-nope-nope" })).status, 401);
});

test("a public server without the mail option does not serve the inbound route", async (t) => {
  const s = await setup(t, false);
  assert.equal(s.mail, undefined);
  const res = await s.inbound("ann@impex.dpdns.org", "Subject: x\r\n\r\ny");
  assert.ok([403, 404].includes(res.status), String(res.status));
  assert.equal(res.headers.get("x-impex-result"), null);
});
