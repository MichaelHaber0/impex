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
import { newCard } from "../../src/study/cards.ts";

const origin = "https://public.example";
const ADMIN = "a".repeat(40);

async function setup(t: TestContext, o: { userRequestsPerDay?: number; trainer?: boolean; frozenClock?: boolean; signupOpen?: () => Promise<boolean> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "impex-platform-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const codes: { email: string; code: string; purpose: string }[] = [];
  const requests: AdapterRequest[] = [];
  const clock = o.frozenClock ? (() => { const at = Date.now(); return () => at; })() : undefined;
  const platform = createPlatform({
    accounts, dataDir: dir, backupDir: join(dir, "bk"), adminToken: ADMIN, memoryLimit: 1e12,
    // Rate limits count in fixed windows (10 min to a day) of the wall clock. A test that fires many requests must not
    // straddle a window edge (a run across 01:00:00Z failed that way), so it asks for a clock that stands still.
    ...(clock ? { now: clock } : {}),
    // trainer: a provider that may keep prompts, listed first so ordinary requests go to it.
    policies: [
      ...(o.trainer ? [{ provider: "trainer", endUsers: "allowed" as const, trainsOnPrompts: true, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }] : []),
      { provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } },
    ],
    candidates: [
      ...(o.trainer ? [{ provider: "trainer", model: "t", price: { input: 0, output: 0 }, tier: "efficient" as const, context: 64_000, tools: true }] : []),
      { provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 64_000, tools: true },
    ],
    sendCode: async (email, code, purpose) => { codes.push({ email, code, purpose }); return true; },
    ...(o.signupOpen ? { signupOpen: o.signupOpen } : {}),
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
  const { server } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin, platform: platform.api, trustProxy: true, ...(clock ? { now: clock } : {}) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); r(); })));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = async (path: string, body: unknown = {}, cookie = "", headers: Record<string, string> = {}) => {
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { origin, cookie, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]!);
    return { status: res.status, body: await res.json() as any, cookie: cookies.find((c) => c.startsWith("__Host-impex=")) ?? "", code: cookies.find((c) => c.startsWith("__Host-impex-code=")) ?? "", device: cookies.find((c) => c.startsWith("__Host-impex-device=")) ?? "" };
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
  return { post, register, codes, requests, admin, base, platform, accounts };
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
  const { post, register, platform, accounts } = await setup(t);
  const a = await register("a@example.test");
  const b = await register("b@example.test");
  const conv = (await post("/api/conversations/create", { title: "A private" }, a)).body;
  await post("/api/say", { conversation: conv.id, text: "A's secret is Ostrander" }, a);
  const mem = (await post("/api/memory/add", { layer: "fact", text: "A-only fact" }, a)).body;
  const task = (await post("/api/tasks/start", { conversation: conv.id, text: "background" }, a)).body;
  assert.deepEqual((await post("/api/messages", { id: conv.id }, b)).body, []);
  assert.equal((await post("/api/say", { conversation: conv.id, text: "read it" }, b)).body.limited, "not-found");
  assert.equal((await post("/api/conversations/delete", { id: conv.id }, b)).body.ok, false);
  assert.equal((await post("/api/memory/delete", { id: mem.id }, b)).body.ok, false);
  assert.equal((await post("/api/memory/update", { id: mem.id, text: "hijack" }, b)).status, 404);
  assert.equal((await post("/api/tasks/cancel", { id: task.id }, b)).body.ok, false);
  assert.equal((await post("/api/tasks/start", { conversation: conv.id, text: "x" }, b)).status, 404);
  for (const [who, text] of [["a", "A private gift"], ["b", "B's bread"]] as const) platform.state.set(accounts.accountForEmail(`${who}@example.test`)!, "plans", { todos: [{ id: who, text, list: "groceries", added: 1 }], events: [] });
  const download = (await post("/api/export", {}, b)).body, exported = JSON.stringify(download);
  assert.deepEqual(download.lists, { groceries: [{ text: "B's bread", done: false }] }); // the lists kept by text are in the download (E-1859)
  assert.doesNotMatch(exported, /Ostrander|A-only|A private/); // a word: a bare number can turn up in a timestamp or an id (E-1556)
  assert.equal((await post("/api/messages", { id: conv.id })).status, 401); // no session
});

test("a download comes although a part of it cannot be read, and says which", async (t) => {
  const { post, register, platform, accounts } = await setup(t), a = await register("a@example.test"), id = accounts.accountForEmail("a@example.test")!;
  await post("/api/memory/add", { layer: "fact", text: "likes rye bread" }, a);
  platform.state.set(id, "records", { entries: "damaged" });
  const { status, body } = await post("/api/export", {}, a);
  assert.equal(status, 200);
  assert.match(JSON.stringify(body), /likes rye bread/);
  assert.match(body.records, /could not be read.*not deleted/);
  assert.deepEqual(platform.state.get(id, "records"), { entries: "damaged" }, "and nothing is written over it");
});

test("the account's flashcards are in its own download, and in nobody else's (ADR-0437)", async (t) => {
  const { post, register, platform, accounts } = await setup(t), a = await register("a@example.test"), b = await register("b@example.test");
  platform.plans.keepCards(accounts.accountForEmail("a@example.test")!, { cards: [newCard({ deck: "Spanish", front: "perro", back: "dog" }, "2026-12-27", Date.now())] });
  assert.deepEqual((await post("/api/export", {}, a)).body.flashcards, [{ deck: "Spanish", front: "perro", back: "dog", due: "2026-12-27" }]);
  assert.deepEqual((await post("/api/export", {}, b)).body.flashcards, []);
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

test("without room for a password hash the answer is busy, and a reset code is not used up (E-2276)", async (t) => {
  const { post, register, codes, platform } = await setup(t);
  await register("f@example.test", "first password!");
  const browser = (await post("/api/password/forgot", { email: "f@example.test" })).code, code = codes.at(-1)!.code;
  const thresholds = platform.control.settings().thresholds, login = () => post("/api/login", { email: "f@example.test", password: "first password!" });
  const reset = () => post("/api/password/reset", { email: "f@example.test", code, password: "second password!" }, browser);
  platform.control.update("test", { thresholds: { warn: 1e-11, restrict: 1e-10, reject: 1e-9 } }); // 1000 bytes: any process holds more
  assert.equal((await login()).status, 503);
  assert.equal((await reset()).status, 503);
  platform.control.update("test", { thresholds });
  assert.equal((await login()).status, 200);
  assert.equal((await reset()).status, 200);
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
  // A daily quota resets at 00:00 UTC: a frozen clock keeps a run across midnight from counting in two days.
  const { post, register } = await setup(t, { userRequestsPerDay: 1, frozenClock: true });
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
  // The attacker's browser gets its own code (sent to the victim's mailbox, so useless to them); the victim's still
  // works. Before E-12 there was one slot per email, and the attacker's code held it instead (see the E-12 tests).
  assert.equal(codes.length, 2);
  assert.equal((await post("/api/register/verify", { email: "v@example.test", code: victimCode }, attacker.code)).status, 400);
  const ok = await post("/api/register/verify", { email: "v@example.test", code: victimCode }, victim.code);
  assert.equal(ok.status, 200);
  assert.equal((await post("/api/login", { email: "v@example.test", password: "attacker password" })).status, 401);
  assert.equal((await post("/api/login", { email: "v@example.test", password: "victim password" })).status, 200);
});

test("wrong passwords from one place do not lock the owner out elsewhere", async (t) => {
  const { post, register } = await setup(t, { frozenClock: true });
  await register("w@example.test", "right password!");
  const elsewhere = { "x-impex-client-ip": "2001:db8:1:2:aaaa::1" };
  for (let i = 0; i < 10; i++) assert.equal((await post("/api/login", { email: "w@example.test", password: "wrong password" }, "", elsewhere)).status, 401);
  assert.equal((await post("/api/login", { email: "w@example.test", password: "right password!" }, "", elsewhere)).status, 429);
  // Another address in the same /64 counts as the same place.
  assert.equal((await post("/api/login", { email: "w@example.test", password: "right password!" }, "", { "x-impex-client-ip": "2001:db8:1:2:bbbb::7" })).status, 429);
  assert.equal((await post("/api/login", { email: "w@example.test", password: "right password!" }, "", { "x-impex-client-ip": "198.51.100.4" })).status, 200);
});

test("clean-up uses the server's own clock: a frozen test clock is not undone by the real one (flake: sign-in test run over a window edge)", async (t) => {
  // The server prunes expired counters every minute. With a frozen test clock the pruning used the real one, so a run that
  // outlasted the counters' expiry lost its ten counted failures and the 11th sign-in was let through.
  const W = 900_000, at = 1_000_000 * W - 20_000; // 20 s before the start of a 15-minute window
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: at });
  const { post, register } = await setup(t, { frozenClock: true });
  await register("x@example.test", "right password!");
  const elsewhere = { "x-impex-client-ip": "203.0.113.77" };
  for (let i = 0; i < 10; i++) assert.equal((await post("/api/login", { email: "x@example.test", password: "wrong password" }, "", elsewhere)).status, 401);
  t.mock.timers.tick(W + 60_000); // the real clock is now past the counters' expiry; the clean-up timer fires every minute
  assert.equal((await post("/api/login", { email: "x@example.test", password: "right password!" }, "", elsewhere)).status, 429);
});

test("a sliding counter is kept for the whole next window, so clean-up at the edge does not reset it (E-35 follow-up)", () => {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const W = 900_000, edge = 1_000_000 * W;
  accounts.charge(Array.from({ length: 9 }, () => ({ key: "k", window: W, units: 1, sliding: true })), edge - 5_000);
  assert.equal(accounts.take([{ key: "t", max: 3, window: W, sliding: true }], edge - 5_000), true);
  accounts.prune(edge + 1_000); // the clean-up tick just after the edge
  assert.equal(accounts.used("k", W, edge + 1_000, true), 8, "9 counted before the edge, weighed by what is left of the last window");
  assert.equal(accounts.used("t", W, edge + 1_000, true), 0, "one take, floor(1 * 0.99)");
  assert.equal(accounts.used("k", W, edge + W - 1, true), 0, "gone only once a full window has passed");
  accounts.prune(edge + 2 * W);
  assert.equal(accounts.used("k", W, edge + 2 * W, true), 0);
  // A calendar counter (daily quota) is still dropped at the end of its own window.
  accounts.charge([{ key: "d", window: W, units: 4 }], edge - 5_000);
  accounts.prune(edge + 1_000);
  assert.equal(accounts.used("d", W, edge - 5_000), 0);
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

test("after a private message, nothing of the account goes to a provider that may keep prompts", async (t) => {
  const { post, register, requests, platform } = await setup(t, { trainer: true });
  const other = await register("o@example.test");
  const [oc] = (await post("/api/conversations/list", {}, other)).body;
  await post("/api/say", { conversation: oc.id, text: "hello" }, other);
  assert.equal(requests.at(-1)!.model.provider, "trainer", "an ordinary account may use it");

  const p = await register("p@example.test");
  const [conv] = (await post("/api/conversations/list", {}, p)).body;
  await post("/api/say", { conversation: conv.id, text: "my diagnosis is zebrafever", private: true }, p);
  assert.equal(requests.at(-1)!.model.provider, "fake");
  // The private text is history now, and recalled in other conversations: neither may reach the trainer.
  await post("/api/say", { conversation: conv.id, text: "tell me about zebrafever" }, p);
  assert.equal(requests.at(-1)!.model.provider, "fake");
  const c2 = (await post("/api/conversations/create", { title: "Other" }, p)).body;
  await post("/api/say", { conversation: c2.id, text: "zebrafever again" }, p);
  assert.equal(requests.at(-1)!.model.provider, "fake");
  await post("/api/tasks/start", { conversation: c2.id, text: "zebrafever in the background" }, p);
  for (let i = 0; i < 50 && (await post("/api/tasks/list", {}, p)).body[0].status !== "done"; i++) { await platform.api.work(); await new Promise((r) => setTimeout(r, 20)); }
  assert.equal(requests.at(-1)!.model.provider, "fake");
  for (const r of requests.filter((q) => String(q.model.provider) === "trainer")) assert.doesNotMatch(JSON.stringify(r.messages), /zebrafever/);
});

test("a background task marked private is private", async (t) => {
  const { post, register, requests, platform } = await setup(t, { trainer: true });
  const q = await register("q@example.test");
  const [conv] = (await post("/api/conversations/list", {}, q)).body;
  assert.equal((await post("/api/tasks/start", { conversation: conv.id, text: "secret plan", private: true }, q)).status, 200);
  for (let i = 0; i < 50 && (await post("/api/tasks/list", {}, q)).body[0].status !== "done"; i++) { await platform.api.work(); await new Promise((r) => setTimeout(r, 20)); }
  assert.equal(requests.at(-1)!.model.provider, "fake");
});

test("password reset answers the same for an unknown email, and made-up codes cannot lock the owner out", async (t) => {
  const { post, register, codes } = await setup(t);
  await register("r@example.test", "first password!");
  const fake = `__Host-impex-code=${"x".repeat(43)}`;
  const attack = (email: string, i: number) => post("/api/password/reset", { email, code: "000000", password: "attacker pass!" }, fake, { "x-impex-client-ip": `198.51.100.${10 + Math.floor(i / 10)}` });
  for (let i = 0; i < 40; i++) {
    const known = await attack("r@example.test", i), unknown = await attack("nobody@example.test", i);
    assert.equal(known.status, unknown.status, `try ${i}`);
    assert.equal(known.status, 400);
  }
  // The owner can still reset.
  const browser = (await post("/api/password/forgot", { email: "r@example.test" }, "", { "x-impex-client-ip": "203.0.113.9" })).code;
  const code = codes.filter((c) => c.email === "r@example.test").at(-1)!.code;
  assert.equal((await post("/api/password/reset", { email: "r@example.test", code, password: "second password!" }, browser, { "x-impex-client-ip": "203.0.113.9" })).status, 200);
});

test("an email gets at most ten codes a day, so guessing across reissued codes stays bounded", async (t) => {
  const { post, register, codes } = await setup(t, { frozenClock: true });
  await register("s@example.test");
  const before = codes.length;
  let refused = 0;
  for (let i = 0; i < 14; i++) {
    const r = await post("/api/password/forgot", { email: "s@example.test" }, "", { "x-impex-client-ip": `198.51.100.${i}` });
    if (r.status === 429) refused++;
    // A new browser each time: the email's earlier code (held by another browser) must lapse first; the limit counts requests.
  }
  assert.ok(codes.length - before <= 10);
  assert.ok(refused >= 4, `refused ${refused}`);
  // Same for an email without an account: the answer does not tell who is registered.
  let refusedUnknown = 0;
  for (let i = 0; i < 14; i++) if ((await post("/api/password/forgot", { email: "ghost@example.test" }, "", { "x-impex-client-ip": `198.51.100.${i}` })).status === 429) refusedUnknown++;
  assert.equal(refusedUnknown, refused);
});

test("guessing from many places cannot lock the owner's own browser out of sign-in", async (t) => {
  const { post, register } = await setup(t, { frozenClock: true });
  await register("u@example.test", "right password!");
  const home = { "x-impex-client-ip": "203.0.113.50" };
  const first = await post("/api/login", { email: "u@example.test", password: "right password!" }, "", home);
  assert.equal(first.status, 200);
  assert.ok(first.device, "the browser is remembered for this email");
  for (let i = 0; i < 110; i++) await post("/api/login", { email: "u@example.test", password: "wrong password" }, "", { "x-impex-client-ip": `198.51.${100 + Math.floor(i / 10)}.${i % 10}` });
  // A new place without the device cookie is held by the per-email ceiling; the owner's browser is not.
  assert.equal((await post("/api/login", { email: "u@example.test", password: "right password!" }, "", { "x-impex-client-ip": "192.0.2.77" })).status, 429);
  assert.equal((await post("/api/login", { email: "u@example.test", password: "right password!" }, first.device, { "x-impex-client-ip": "192.0.2.78" })).status, 200);
  // A made-up device cookie earns nothing.
  assert.equal((await post("/api/login", { email: "u@example.test", password: "right password!" }, `__Host-impex-device=${"y".repeat(43)}`, { "x-impex-client-ip": "192.0.2.79" })).status, 429);
});

test("a remembered device stays trusted for its whole time, even when it signed in just before a window's edge (review of #17)", () => {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const ttl = 90 * 86_400_000, edge = 200 * ttl; // a multiple of the TTL: where a fixed window would roll over
  accounts.remember("logindevice:e:d", edge - 1000 + ttl);
  assert.equal(accounts.remembered("logindevice:e:d", edge + 1000), true, "seconds after the edge it is still known");
  assert.equal(accounts.remembered("logindevice:e:d", edge - 1000 + ttl - 1), true);
  assert.equal(accounts.remembered("logindevice:e:d", edge - 1000 + ttl), false, "and forgotten when its own time is up");
  accounts.remember("logindevice:e:d", edge); // an older expiry never shortens it
  assert.equal(accounts.remembered("logindevice:e:d", edge + 1000), true);
  assert.equal(accounts.remembered("logindevice:e:other", edge), false);
});

test("a sliding limit counts the last window, so a burst split by a window edge is not allowed twice (E-35)", () => {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const H = 3_600_000, edge = 400 * H; // a multiple of the window: where a calendar window rolls over
  const guess = (n: number, at: number, sliding: boolean) => Array.from({ length: n }, () => accounts.take([{ key: `g:${sliding}`, max: 100, window: H, sliding }], at)).filter(Boolean).length;
  // Before the fix every limit was a calendar window: 100 guesses just before the edge and 100 just after were both allowed.
  assert.equal(guess(100, edge - 5000, false), 100);
  assert.equal(guess(100, edge + 5000, false), 100, "a calendar window forgets at its edge (kept for daily quotas)");
  assert.equal(guess(100, edge - 5000, true), 100);
  const after = guess(100, edge + 5000, true);
  assert.ok(after <= 1, `seconds after the edge only the part of the old window that has aged out is free, got ${after}`);
  assert.ok(accounts.used("g:true", H, edge + 5000, true) >= 100, "the wrong-password counters read the same way");
  // Half a window later about half is free again; a full window later all of it.
  const half = guess(100, edge + H / 2, true);
  assert.ok(half >= 48 && half <= 53, `about half after half a window, got ${half}`);
  assert.equal(guess(100, edge + 2 * H + 1, true), 100, "a window later: free");
  // Exactly the ceiling is still allowed; one more is not.
  assert.equal(guess(101, edge + 10 * H, true), 100);
});

// ---- E-12 (security audit 2026-12-02, "Open" 4 and 5) ----

test("when the day's sign-up emails are used up, sign-up says so instead of promising a code, and resets still go (E-12)", async (t) => {
  let open = true;
  const { post, register, codes } = await setup(t, { signupOpen: async () => open });
  await register("v@example.test");
  assert.equal(codes.at(-1)!.purpose, "signup");
  open = false;
  const before = codes.length;
  const r = await post("/api/register", { email: "w@example.test", password: "a strong password", consent: true }, "", { "x-impex-client-ip": "203.0.113.60" });
  assert.equal(r.status, 503);
  assert.match(r.body.error, /new accounts/i);
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(codes.length, before, "no code is made or sent");
  // The same answer for an email that already has an account: it does not tell who is registered.
  assert.equal((await post("/api/register", { email: "v@example.test", password: "a strong password", consent: true }, "", { "x-impex-client-ip": "203.0.113.61" })).status, 503);
  // Password resets use the share kept for them.
  assert.equal((await post("/api/password/forgot", { email: "v@example.test" }, "", { "x-impex-client-ip": "203.0.113.62" })).status, 200);
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(codes.slice(before).map((c) => c.purpose), ["reset"]);
});

test("a code held by another browser does not stop the owner's browser from getting its own (E-12)", async (t) => {
  const { post, codes } = await setup(t);
  // Someone else asks first (and never finishes): before the fix their unexpired code held the email's only slot.
  const other = await post("/api/register", { email: "x@example.test", password: "attacker password", consent: true }, "", { "x-impex-client-ip": "198.51.100.70" });
  assert.equal(other.status, 200);
  const mine = await post("/api/register", { email: "x@example.test", password: "owner password!", consent: true }, "", { "x-impex-client-ip": "203.0.113.70" });
  assert.equal(mine.status, 200);
  await new Promise((done) => setTimeout(done, 20));
  const sent = codes.filter((c) => c.email === "x@example.test");
  assert.equal(sent.length, 2, "each browser gets its own code");
  // Each code works only with its own browser.
  assert.equal((await post("/api/register/verify", { email: "x@example.test", code: sent[1]!.code }, other.code, { "x-impex-client-ip": "198.51.100.70" })).status, 400);
  const done = await post("/api/register/verify", { email: "x@example.test", code: sent[1]!.code }, mine.code, { "x-impex-client-ip": "203.0.113.70" });
  assert.equal(done.status, 200);
  assert.equal((await post("/api/login", { email: "x@example.test", password: "owner password!" }, "", { "x-impex-client-ip": "203.0.113.70" })).status, 200);
  // The other browser's code is void once the account exists.
  assert.equal((await post("/api/register/verify", { email: "x@example.test", code: sent[0]!.code }, other.code, { "x-impex-client-ip": "198.51.100.70" })).status, 400);
});

test("many /64s of one IPv6 /48 share one sign-up and sign-in allowance, so they cannot keep the password-hash queue full (E-12)", async (t) => {
  const { post } = await setup(t, { frozenClock: true });
  const from = (i: number) => ({ "x-impex-client-ip": `2001:db8:5:${i.toString(16)}::1` });
  let refused = 0;
  for (let i = 0; i < 40; i++) if ((await post("/api/register", { email: `n${i}@example.test`, password: "a strong password", consent: true }, "", from(i))).status === 429) refused++;
  assert.equal(refused, 10, "30 sign-ups per /48 in 10 minutes");
  // Another /48 is not affected.
  assert.equal((await post("/api/register", { email: "elsewhere@example.test", password: "a strong password", consent: true }, "", { "x-impex-client-ip": "2001:db8:6::1" })).status, 200);
});

test("a database made before E-12 (one code slot per email) gets the per-browser code table when opened", () => {
  const dir = mkdtempSync(join(tmpdir(), "impex-codes-"));
  try {
    const file = join(dir, "accounts.sqlite"), key = randomBytes(32);
    const old = new Accounts(file, key);
    old.attach((db) => db.exec(`DROP TABLE email_codes; CREATE TABLE email_codes (purpose TEXT NOT NULL, email TEXT NOT NULL, code TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, payload TEXT, browser TEXT NOT NULL, PRIMARY KEY (purpose, email));`));
    old.close();
    const accounts = new Accounts(file, key);
    const at = Date.now();
    const a = accounts.issueCode("reset", "y@example.test", {}, at, "browser-a"), b = accounts.issueCode("reset", "y@example.test", {}, at, "browser-b");
    assert.ok(a && b);
    assert.equal(accounts.useCode("reset", "y@example.test", a, at, "browser-b"), undefined, "a code works only in its own browser");
    assert.deepEqual(accounts.useCode("reset", "y@example.test", b, at, "browser-b"), {});
    accounts.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
