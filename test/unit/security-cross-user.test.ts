// E-439: adversarial cross-user suite at the HTTP boundary. Account B holds a valid session and every id of account A's
// data; each id-bearing route must answer as if the id does not exist, and A's data must be unchanged afterwards.
// The routes are listed in one table so a new /api/* route that takes an id has to be added here (see the last test).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Accounts } from "../../src/public/accounts.ts";
import { PublicAssistant } from "../../src/public/assistant.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { publicServer } from "../../src/public/server.ts";

const origin = "https://public.example";
const ADMIN = "a".repeat(40);

async function rig(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "impex-xuser-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const codes: { email: string; code: string }[] = [];
  const platform = createPlatform({
    accounts, dataDir: dir, backupDir: join(dir, "bk"), adminToken: ADMIN, memoryLimit: 1e12,
    policies: [{ provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: [{ provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 64_000, tools: true }],
    sendCode: async (email, code) => { codes.push({ email, code }); return true; },
    providers: () => ({
      async complete(req) {
        const text = req.messages.at(-1)!.text;
        return { text: `echo: ${text}`, toolCalls: [], model: "m", stopReason: "end", tokens: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 }, native: null };
      },
    }),
  });
  const { server } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin, platform: platform.api, trustProxy: true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); r(); })));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = async (path: string, body: unknown = {}, cookie = "", headers: Record<string, string> = {}) => {
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { origin, cookie, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    const set = res.headers.getSetCookie().map((c) => c.split(";")[0]!);
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body: json, text, cookie: set.find((c) => c.startsWith("__Host-impex=")) ?? "", code: set.find((c) => c.startsWith("__Host-impex-code=")) ?? "" };
  };
  const register = async (email: string) => {
    const r0 = await post("/api/register", { email, password: "a strong password", consent: true });
    assert.equal(r0.status, 200);
    const r = await post("/api/register/verify", { email, code: codes.filter((c) => c.email === email).at(-1)!.code }, r0.code);
    assert.equal(r.status, 200);
    return r.cookie;
  };
  return { post, register, base, platform };
}

test("every id-bearing route treats another account's ids as nonexistent and leaves the data alone", async (t) => {
  const { post, register } = await rig(t);
  const a = await register("alice@example.test");
  const b = await register("bob@example.test");

  const conv = (await post("/api/conversations/create", { title: "Alice private" }, a)).body;
  await post("/api/say", { conversation: conv.id, text: "Alice's account number is 7771234" }, a);
  const mem = (await post("/api/memory/add", { layer: "fact", text: "Alice's dog is called Rex" }, a)).body;
  const task = (await post("/api/tasks/start", { conversation: conv.id, text: "background" }, a)).body;

  const countBefore = (await post("/api/messages", { id: conv.id }, a)).body.length;
  // Everything Bob can try with Alice's ids. Each answer must be a refusal, an empty list, or ok:false, never Alice's data.
  const attacks: [string, unknown][] = [
    ["/api/conversations/rename", { id: conv.id, title: "pwned" }],
    ["/api/conversations/archive", { id: conv.id, archived: true }],
    ["/api/conversations/delete", { id: conv.id }],
    ["/api/messages", { id: conv.id }],
    ["/api/say", { conversation: conv.id, text: "what is the account number" }],
    ["/api/memory/update", { id: mem.id, text: "pwned" }],
    ["/api/memory/confirm", { id: mem.id }],
    ["/api/memory/disable", { id: mem.id, disabled: true }],
    ["/api/memory/delete", { id: mem.id }],
    ["/api/tasks/start", { conversation: conv.id, text: "x" }],
    ["/api/tasks/cancel", { id: task.id }],
    ["/api/tasks/retry", { id: task.id }],
    ["/api/tasks/result", { id: task.id }],
  ];
  for (const [path, body] of attacks) {
    const r = await post(path, body, b);
    assert.doesNotMatch(r.text, /7771234|Alice|Rex/, `${path} leaked Alice's data to Bob`);
    const refused = r.status === 404 || r.body?.ok === false || r.body?.limited === "not-found" || (Array.isArray(r.body) && r.body.length === 0) || r.body?.result === null;
    assert.ok(refused, `${path} did not refuse: ${r.status} ${r.text.slice(0, 120)}`);
  }

  // Alice's data is exactly as she left it.
  const convs = (await post("/api/conversations/list", {}, a)).body;
  assert.equal(convs.find((c: { id: string }) => c.id === conv.id)?.title, "Alice private");
  const msgs = (await post("/api/messages", { id: conv.id }, a)).body;
  assert.equal(msgs.length, countBefore); // Bob's /api/say and /api/tasks/start added nothing to her conversation
  assert.match(msgs[0].text, /7771234/);
  const mems = (await post("/api/memory/list", {}, a)).body;
  assert.equal(mems.find((m: { id: string }) => m.id === mem.id)?.text, "Alice's dog is called Rex");
  assert.equal(mems.find((m: { id: string }) => m.id === mem.id)?.disabled ?? false, false);
  const tasks = (await post("/api/tasks/list", {}, a)).body;
  assert.ok(tasks.some((x: { id: string }) => x.id === task.id));
  // And Bob's own lists never show Alice's rows.
  for (const list of ["/api/conversations/list", "/api/memory/list", "/api/tasks/list"]) {
    const r = await post(list, {}, b);
    assert.doesNotMatch(r.text, /Alice|Rex|7771234/, `${list} showed Alice's rows to Bob`);
  }
});

test("an account id or foreign field in the body cannot select another account", async (t) => {
  const { post, register } = await rig(t);
  const a = await register("carol@example.test");
  const b = await register("dave@example.test");
  const conv = (await post("/api/conversations/create", { title: "Carol" }, a)).body;
  await post("/api/say", { conversation: conv.id, text: "carol-secret-9911" }, a);
  // Extra fields that a careless handler might trust. The schemas are strict or ignore them; neither may widen access.
  for (const extra of [{ account: "anyone" }, { accountId: 1 }, { user: "carol@example.test" }, { email: "carol@example.test" }, { as: "carol" }]) {
    for (const path of ["/api/messages", "/api/conversations/list", "/api/memory/list", "/api/export", "/api/tasks/list"]) {
      const r = await post(path, { id: conv.id, ...extra }, b);
      assert.doesNotMatch(r.text, /carol-secret-9911|Carol/, `${path} with ${JSON.stringify(extra)} leaked`);
    }
  }
  // Same for headers that a proxy would set: the client cannot claim another account.
  for (const h of [{ "x-impex-account": "1" }, { "x-account": "1" }, { "x-forwarded-user": "carol@example.test" }] as Record<string, string>[]) {
    const r = await post("/api/messages", { id: conv.id }, b, h);
    assert.doesNotMatch(r.text, /carol-secret-9911/);
  }
});

test("a request from a foreign origin, or without a session, never reaches a handler", async (t) => {
  const { post, register, base } = await rig(t);
  const a = await register("erin@example.test");
  const conv = (await post("/api/conversations/create", { title: "Erin" }, a)).body;
  // Cross-site request with the victim's cookie: refused by the Origin check.
  for (const path of ["/api/conversations/delete", "/api/memory/add", "/api/account/delete", "/api/export", "/api/say"]) {
    const r = await post(path, { id: conv.id, layer: "fact", text: "x", password: "a strong password", conversation: conv.id }, a, { origin: "https://evil.example" });
    assert.equal(r.status, 403, `${path} accepted a foreign origin`);
  }
  const noOrigin = await fetch(`${base}/api/conversations/delete`, { method: "POST", headers: { cookie: a, "content-type": "application/json" }, body: JSON.stringify({ id: conv.id }) });
  assert.ok(noOrigin.status === 403 || noOrigin.status === 400, `a request with no Origin got ${noOrigin.status}`);
  // GET never mutates.
  const get = await fetch(`${base}/api/conversations/delete?id=${conv.id}`, { headers: { cookie: a } });
  assert.ok(get.status >= 400);
  assert.equal((await post("/api/conversations/list", {}, a)).body.some((c: { id: string }) => c.id === conv.id), true);
  // No session: every platform route is 401.
  for (const path of ["/api/conversations/list", "/api/memory/list", "/api/tasks/list", "/api/export", "/api/usage", "/api/say"]) {
    assert.equal((await post(path, {})).status, 401, `${path} answered without a session`);
  }
});

test("a forged, truncated or cross-account session cookie is not a session", async (t) => {
  const { post, register } = await rig(t);
  const a = await register("fay@example.test");
  const token = a.split("=")[1]!;
  for (const cookie of ["__Host-impex=", `__Host-impex=${token.slice(0, -2)}`, `__Host-impex=${token}x`, `__Host-impex=${"0".repeat(token.length)}`, `__Host-impex=1`, `__Host-impex=../${token}`]) {
    const r = await post("/api/usage", {}, cookie);
    assert.ok(r.status === 401 || r.status === 400, `cookie ${cookie.slice(0, 24)}… got ${r.status}`);
  }
  assert.equal((await post("/api/usage", {}, a)).status, 200);
});

test("the operator console is closed to a user session and to a near-miss token", async (t) => {
  const { register, base } = await rig(t);
  const a = await register("gus@example.test");
  for (const headers of [{ cookie: a }, { authorization: "Bearer " + "a".repeat(39) }, { authorization: "Bearer " + "a".repeat(41) }, { authorization: "Bearer " }, { authorization: "a".repeat(40) }, { authorization: "Basic " + "a".repeat(40) }, {}]) {
    for (const path of ["/admin/metrics", "/admin/audit", "/admin/backup"]) {
      const res = await fetch(`${base}${path}`, { headers: headers as Record<string, string> });
      assert.ok(res.status === 401 || res.status === 403 || res.status === 404 || res.status === 405, `${path} with ${JSON.stringify(headers).slice(0, 40)} got ${res.status}`);
    }
  }
});

test("every /api route in the platform that takes an id is in the cross-user table", () => {
  // A new id-bearing route must be added to the attack table above; this fails until it is.
  const src = readFileSync(new URL("../../src/public/platform-api.ts", import.meta.url), "utf8");
  const routes = [...src.matchAll(/path === "(\/api\/[a-z/-]+)"\) \{ (?:const b = await input\(req, S\.(\w+)\))/g)].map((m) => ({ path: m[1]!, schema: m[2]! }));
  const idSchemas = new Set(["rename", "archive", "byId", "messages", "memEdit", "memFlag"]);
  const withId = routes.filter((r) => idSchemas.has(r.schema)).map((r) => r.path).sort();
  const covered = ["/api/conversations/rename", "/api/conversations/archive", "/api/conversations/delete", "/api/messages", "/api/memory/update", "/api/memory/confirm", "/api/memory/disable", "/api/memory/delete", "/api/tasks/cancel", "/api/tasks/retry", "/api/tasks/result"].sort();
  assert.ok(withId.length >= 8, "the route scan found too few routes: the platform-api.ts layout changed, update this scan");
  assert.deepEqual(withId.filter((p) => !covered.includes(p)), [], "a new id-bearing /api route needs a row in the cross-user attack table");
});
