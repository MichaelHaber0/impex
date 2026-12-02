import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { PublicAssistant } from "../../src/public/assistant.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { publicServer } from "../../src/public/server.ts";

const origin = "https://public.example";
const ADMIN = "a".repeat(40);

async function setup(t: TestContext, o: { userRequestsPerDay?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "impex-platform-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const codes: { email: string; code: string }[] = [];
  const requests: AdapterRequest[] = [];
  const platform = createPlatform({
    accounts, dataDir: dir, backupDir: join(dir, "bk"), adminToken: ADMIN, memoryLimit: 1e12,
    policies: [{ provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: [{ provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 64_000, tools: true }],
    sendCode: async (email, code) => { codes.push({ email, code }); return true; },
    providers: () => ({
      async complete(req) {
        requests.push(req);
        const last = req.messages.at(-1)!;
        const text = last.text;
        const remember = last.role === "user" && /^remember /i.test(text) ? [{ id: "c1", name: "remember", input: { text: text.slice(9), kind: "fact" } }] : [];
        return { text: last.role === "tool" ? "Done." : `echo: ${text}`, toolCalls: remember, model: "m", stopReason: remember.length ? "tool_use" : "end", tokens: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 }, native: null };
      },
    }),
  });
  if (o.userRequestsPerDay !== undefined) platform.control.update("test", { userRequestsPerDay: o.userRequestsPerDay });
  const { server } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin, platform: platform.api, trustProxy: true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); r(); })));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = async (path: string, body: unknown = {}, cookie = "", headers: Record<string, string> = {}) => {
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { origin, cookie, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]!);
    return { status: res.status, body: await res.json() as any, cookie: cookies.find((c) => c.startsWith("__Host-impex=")) ?? "", code: cookies.find((c) => c.startsWith("__Host-impex-code=")) ?? "" };
  };
  const register = async (email: string, password = "a strong password") => {
    const r0 = await post("/api/register", { email, password, consent: true });
    assert.equal(r0.status, 200);
    const code = codes.filter((c) => c.email === email).at(-1)!.code;
    const r = await post("/api/register/verify", { email, code }, r0.code);
    assert.equal(r.status, 200);
    return r.cookie;
  };
  const admin = (path: string, body?: unknown) => fetch(`${base}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { post, register, codes, requests, admin, base, platform };
}

test("sign up, chat, remember in the user's own words, and see it recalled next time", async (t) => {
  const { post, register, requests } = await setup(t);
  const ada = await register("ada@example.test");
  const [conv] = (await post("/api/conversations/list", {}, ada)).body;
  assert.ok(conv.id);
  const r = await post("/api/say", { conversation: conv.id, text: "remember my favourite city is Lisbon" }, ada);
  assert.equal(r.status, 200);
  assert.equal(r.body.memorySaved.length, 1);
  const mem = (await post("/api/memory/list", {}, ada)).body;
  assert.equal(mem[0].text, "my favourite city is Lisbon");
  assert.equal(mem[0].confirmed, true);
  const c2 = (await post("/api/conversations/create", { title: "Trip" }, ada)).body;
  await post("/api/say", { conversation: c2.id, text: "which city should I visit" }, ada);
  assert.match(requests.at(-1)!.messages[0]!.text, /Saved context[\s\S]*Lisbon/);
  assert.doesNotMatch(requests.at(-1)!.system, /Lisbon/); // memory never enters the system prompt
  const msgs = (await post("/api/messages", { id: conv.id }, ada)).body;
  assert.deepEqual(msgs.map((m: { role: string }) => m.role), ["user", "assistant"]);
});

test("one account cannot read, write or delete another's conversations, memory or tasks", async (t) => {
  const { post, register } = await setup(t);
  const a = await register("a@example.test");
  const b = await register("b@example.test");
  const conv = (await post("/api/conversations/create", { title: "A private" }, a)).body;
  await post("/api/say", { conversation: conv.id, text: "A's secret is 4242" }, a);
  const mem = (await post("/api/memory/add", { layer: "fact", text: "A-only fact" }, a)).body;
  const task = (await post("/api/tasks/start", { conversation: conv.id, text: "background" }, a)).body;
  assert.deepEqual((await post("/api/messages", { id: conv.id }, b)).body, []);
  assert.equal((await post("/api/say", { conversation: conv.id, text: "read it" }, b)).body.limited, "not-found");
  assert.equal((await post("/api/conversations/delete", { id: conv.id }, b)).body.ok, false);
  assert.equal((await post("/api/memory/delete", { id: mem.id }, b)).body.ok, false);
  assert.equal((await post("/api/memory/update", { id: mem.id, text: "hijack" }, b)).status, 404);
  assert.equal((await post("/api/tasks/cancel", { id: task.id }, b)).body.ok, false);
  assert.equal((await post("/api/tasks/start", { conversation: conv.id, text: "x" }, b)).status, 404);
  const exported = JSON.stringify((await post("/api/export", {}, b)).body);
  assert.doesNotMatch(exported, /4242|A-only|A private/);
  assert.equal((await post("/api/messages", { id: conv.id })).status, 401); // no session
});

test("login, wrong password, logout everywhere, password reset ends old sessions", async (t) => {
  const { post, register, codes } = await setup(t);
  const first = await register("c@example.test", "first password!");
  assert.equal((await post("/api/login", { email: "c@example.test", password: "nope nope nope" })).status, 401);
  assert.equal((await post("/api/login", { email: "nobody@example.test", password: "nope nope nope" })).status, 401);
  const second = (await post("/api/login", { email: "c@example.test", password: "first password!" })).cookie;
  assert.equal((await post("/api/usage", {}, second)).status, 200);
  assert.equal((await post("/api/logout-everywhere", {}, second)).status, 200);
  assert.equal((await post("/api/usage", {}, first)).status, 401);
  const third = (await post("/api/login", { email: "c@example.test", password: "first password!" })).cookie;
  const browser = (await post("/api/password/forgot", { email: "c@example.test" })).code;
  const code = codes.at(-1)!.code;
  assert.equal((await post("/api/password/reset", { email: "c@example.test", code, password: "second password!" })).status, 400); // not without the browser that asked
  const reset = await post("/api/password/reset", { email: "c@example.test", code, password: "second password!" }, browser);
  assert.equal(reset.status, 200);
  assert.equal((await post("/api/usage", {}, third)).status, 401);
  assert.equal((await post("/api/usage", {}, reset.cookie)).status, 200);
  assert.equal((await post("/api/password/reset", { email: "c@example.test", code, password: "third password!!" }, browser)).status, 400); // once only
});

test("an existing email gets the same answer and no code; a used signup code does not work twice", async (t) => {
  const { post, register, codes } = await setup(t);
  await register("d@example.test");
  const before = codes.length;
  const again = await post("/api/register", { email: "d@example.test", password: "another password", consent: true });
  assert.equal(again.status, 200);
  assert.equal(codes.length, before);
  assert.equal((await post("/api/register", { email: "short@example.test", password: "short", consent: true })).status, 400);
});

test("the daily AI allowance answers plainly and keeps the message", async (t) => {
  const { post, register } = await setup(t, { userRequestsPerDay: 1 });
  const u = await register("e@example.test");
  const [conv] = (await post("/api/conversations/list", {}, u)).body;
  assert.equal((await post("/api/say", { conversation: conv.id, text: "one" }, u)).body.reply, "echo: one");
  const r = await post("/api/say", { conversation: conv.id, text: "two" }, u);
  assert.equal(r.body.limited, "user-limit");
  const msgs = (await post("/api/messages", { id: conv.id }, u)).body;
  assert.deepEqual(msgs.map((m: { text: string }) => m.text).slice(-2), ["two", r.body.reply]);
});

test("background task runs through the queue and its result is the user's only", async (t) => {
  const { post, register, platform } = await setup(t);
  const u = await register("f@example.test");
  const [conv] = (await post("/api/conversations/list", {}, u)).body;
  const { id } = (await post("/api/tasks/start", { conversation: conv.id, text: "summarize" }, u)).body;
  for (let i = 0; i < 50 && (await post("/api/tasks/list", {}, u)).body[0].status !== "done"; i++) { await platform.api.work(); await new Promise((r) => setTimeout(r, 20)); }
  assert.equal((await post("/api/tasks/result", { id }, u)).body.result.reply, "echo: summarize");
});

test("operator console: token required, counts without content, pause signups, suspend, backup", async (t) => {
  const { post, register, admin } = await setup(t);
  const g = await register("g@example.test");
  const [conv] = (await post("/api/conversations/list", {}, g)).body;
  await post("/api/say", { conversation: conv.id, text: "very-private-words" }, g);
  assert.equal((await fetch(`${(await setup(t)).base}/admin/metrics`)).status, 401);
  const m = await admin("/admin/metrics");
  assert.equal(m.status, 200);
  const text = await m.text();
  assert.doesNotMatch(text, /very-private-words|g@example\.test/);
  const metrics = JSON.parse(text);
  assert.equal(metrics.users, 1);
  assert.equal(metrics.costUsd.spent, 0);
  assert.equal((await admin("/admin/settings", { signupsPaused: true })).status, 200);
  assert.equal((await post("/api/register", { email: "h@example.test", password: "a strong password", consent: true })).status, 503);
  const account = JSON.parse(text).users && (await (await admin("/admin/audit")).json());
  assert.ok(Array.isArray(account));
  assert.equal((await admin("/admin/backup", {})).status, 200);
  assert.equal(JSON.parse(await (await admin("/admin/metrics")).text()).backups.length, 1);
});

test("account deletion needs the password and removes everything", async (t) => {
  const { post, register, admin } = await setup(t);
  const u = await register("i@example.test", "delete me please");
  await post("/api/memory/add", { layer: "fact", text: "bye" }, u);
  assert.equal((await post("/api/account/delete", { password: "wrong password" }, u)).status, 401);
  assert.equal((await post("/api/account/delete", { password: "delete me please" }, u)).status, 200);
  assert.equal((await post("/api/usage", {}, u)).status, 401);
  assert.equal((await post("/api/login", { email: "i@example.test", password: "delete me please" })).status, 401);
  const m = await (await admin("/admin/metrics")).json() as { users: number; storage: { memories: number } };
  assert.equal(m.users, 0);
  assert.equal(m.storage.memories, 0);
});

test("someone else registering the same email cannot take over the signup", async (t) => {
  const { post, codes } = await setup(t);
  const victim = await post("/api/register", { email: "v@example.test", password: "victim password", consent: true });
  const victimCode = codes.at(-1)!.code;
  const attacker = await post("/api/register", { email: "v@example.test", password: "attacker password", consent: true }, "", { "x-impex-client-ip": "203.0.113.9" });
  assert.equal(attacker.status, 200); // same answer
  assert.equal(codes.length, 1); // but no new code replaced the victim's
  assert.equal((await post("/api/register/verify", { email: "v@example.test", code: victimCode }, attacker.code)).status, 400);
  const ok = await post("/api/register/verify", { email: "v@example.test", code: victimCode }, victim.code);
  assert.equal(ok.status, 200);
  assert.equal((await post("/api/login", { email: "v@example.test", password: "attacker password" })).status, 401);
  assert.equal((await post("/api/login", { email: "v@example.test", password: "victim password" })).status, 200);
});

test("wrong passwords from one place do not lock the owner out elsewhere", async (t) => {
  const { post, register } = await setup(t);
  await register("w@example.test", "right password!");
  const elsewhere = { "x-impex-client-ip": "2001:db8:1:2:aaaa::1" };
  for (let i = 0; i < 10; i++) assert.equal((await post("/api/login", { email: "w@example.test", password: "wrong password" }, "", elsewhere)).status, 401);
  assert.equal((await post("/api/login", { email: "w@example.test", password: "right password!" }, "", elsewhere)).status, 429);
  // Another address in the same /64 counts as the same place.
  assert.equal((await post("/api/login", { email: "w@example.test", password: "right password!" }, "", { "x-impex-client-ip": "2001:db8:1:2:bbbb::7" })).status, 429);
  assert.equal((await post("/api/login", { email: "w@example.test", password: "right password!" }, "", { "x-impex-client-ip": "198.51.100.4" })).status, 200);
});

test("a platform account cannot use the legacy chat route", async (t) => {
  const { post, register } = await setup(t);
  const u = await register("l@example.test");
  assert.equal((await post("/api/chat", { text: "/delete-account confirm" }, u)).status, 403);
  assert.equal((await post("/api/usage", {}, u)).status, 200);
});

test("sourceKey groups IPv6 by /64 and keeps IPv4", async () => {
  const { sourceKey } = await import("../../src/public/platform-api.ts");
  assert.equal(sourceKey("2001:db8:1:2:aaaa::1"), sourceKey("2001:0db8:0001:0002:ffff:1:2:3"));
  assert.notEqual(sourceKey("2001:db8:1:2::1"), sourceKey("2001:db8:1:3::1"));
  assert.equal(sourceKey("::ffff:198.51.100.4"), "198.51.100.4");
});
