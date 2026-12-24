import { test } from "node:test";
import assert from "node:assert/strict";
import { startHttpServer } from "../../src/http/server.ts";
import { testApp } from "./helpers.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

const TOKEN = "t".repeat(32);

async function server(scripts: { gemini?: FakeStep[]; groq?: FakeStep[] }, t: { after(fn: () => unknown): void }) {
  const ta = testApp(scripts);
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const post = (body: unknown, token = TOKEN) =>
    fetch(`${base}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ...ta, base, post };
}

test("health needs no token and lists providers", async (t) => {
  const { base } = await server({}, t);
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, providers: ["gemini", "groq"], web: (await fetch(`${base}/health`).then((x) => x.json()) as { web: string }).web });
});

test("E-391: an uptime monitor that asks with HEAD gets the same 200 as GET (it was a 404, so the monitor called IMPEX down)", async (t) => {
  const { base } = await server({}, t);
  const res = await fetch(`${base}/health`, { method: "HEAD" });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "");
});

test("messages require the bearer token", async (t) => {
  const { post } = await server({}, t);
  assert.equal((await post({ text: "hi" }, "wrong")).status, 401);
  const res = await fetch((await server({}, t)).base + "/v1/messages", { method: "POST", body: "{}" });
  assert.equal(res.status, 401);
});

test("verified file is attached to chat, stays in history, and requires its server's credential", async (t) => {
  const { base, post } = await server({ gemini: [
    { reply: "", stopReason: "tool_use", toolCalls: [
      { id: "artifact", name: "create_artifact", input: { name: "fictional.csv", format: "csv", rows: [["Name", "Value"], ["Fictional", "=1+1"]] } },
    ] },
    { reply: "Here is the export." },
  ] }, t);
  const headers = { authorization: `Bearer ${TOKEN}` };
  const sent = await post({ text: "Create a fictional CSV and attach it." });
  assert.equal(sent.status, 200);
  const body = await sent.json() as { session: string; reply: { text: string } };
  const route = /\/v1\/artifacts\/[a-f0-9-]{36}/.exec(body.reply.text)?.[0];
  assert.ok(route);
  const history = await fetch(base + "/v1/sessions/" + body.session, { headers }).then((r) => r.text());
  assert.ok(history.includes(route));
  assert.equal((await fetch(base + route)).status, 401);
  assert.equal((await fetch(base + route, { headers: { authorization: "Bearer wrong" } })).status, 401);
  const download = await fetch(base + route, { headers });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.equal(download.headers.get("content-disposition"), 'attachment; filename="fictional.csv"');
  assert.equal(download.headers.get("cache-control"), "private, no-store");
  assert.equal(await download.text(), "\"Name\",\"Value\"\r\n\"Fictional\",\"'=1+1\"\r\n");
});

test("a message gets a reply and a session id; the next message continues it", async (t) => {
  const { post, gemini } = await server({ gemini: [{ reply: "hello" }, { reply: "again" }] }, t);
  const first = await post({ text: "hi" });
  assert.equal(first.status, 200);
  const body = (await first.json()) as { session: string; reply: { text: string; provider: string; costUsd: number; steps: unknown[] } };
  assert.equal(body.reply.text, "hello");
  assert.equal(body.reply.provider, "gemini");
  assert.match(body.session, /^[\w-]{8,}$/);
  const second = await post({ text: "more", session: body.session });
  assert.equal(((await second.json()) as { session: string }).session, body.session);
  assert.deepEqual(gemini.calls[1]?.messages.map((m) => m.text), ["hi", "hello", "more"]);
});

test("bad requests are 400; unknown routes 404; unknown session 404", async (t) => {
  const { post, base } = await server({}, t);
  assert.equal((await post({ nope: 1 })).status, 400);
  assert.equal((await post({ text: "" })).status, 400);
  assert.equal((await post({ text: "x".repeat(20_001) })).status, 400);
  assert.equal((await post({ text: "hi", session: "does-not-exist" })).status, 404);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
  const raw = await fetch(`${base}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: "{not json" });
  assert.equal(raw.status, 400);
});

test("personality settings save together and apply to the next chat turn", async (t) => {
  const { base, post, gemini } = await server({ gemini: [{ reply: "Hello there." }, { reply: "Welcome back." }] }, t);
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  const url = `${base}/v1/settings`;
  const settings = { responseLength: 40, friendliness: 65, customPersonality: "Use dry humor." };
  const save = (patch: Record<string, unknown>) => fetch(url, { method: "POST", headers, body: JSON.stringify(patch) });
  assert.equal((await save(settings)).status, 200);
  const stored = (await (await fetch(url, { headers })).json()) as { settings: unknown };
  assert.deepEqual(stored.settings, settings);

  const first = await post({ text: "Hi" });
  assert.equal(first.status, 200);
  const { session } = (await first.json()) as { session: string };
  const system = gemini.calls[0]!.system;
  assert.match(system, /Response length preference: 40\/100/);
  assert.match(system, /Friendliness preference: 65\/100/);
  assert.match(system, /Custom personality: Use dry humor\./);

  assert.equal((await save({ customPersonality: null })).status, 200);
  assert.equal((await post({ text: "Hello again", session })).status, 200);
  const next = gemini.calls[1]!.system;
  assert.match(next, /Response length preference: 40\/100/);
  assert.match(next, /Friendliness preference: 65\/100/);
  assert.doesNotMatch(next, /Use dry humor/);
});

test("model failure is a 502 with the attempts", async (t) => {
  const { post } = await server({ gemini: [{ fail: { status: 401 } }], groq: [{ fail: { status: 401 } }] }, t);
  const res = await post({ text: "hi" });
  assert.equal(res.status, 502);
  const body = (await res.json()) as { error: string; kind: string; attempts: unknown[] };
  assert.equal(body.kind, "ALL_PROVIDERS_FAILED");
  assert.equal(body.attempts.length, 4); // Gemini, then Groq's three free models (the last two skipped: key rejected)
});

test("refuses to start with a short token", async () => {
  const { app } = testApp({});
  await assert.rejects(startHttpServer(app, { token: "short", port: 0 }), /at least 24/);
});

test("concurrent requests on one session are serialized and both turns are kept", async (t) => {
  const { post, gemini, app } = await server({ gemini: [{ reply: "one" }, { delayMs: 50, then: { reply: "two" } }, { reply: "three" }] }, t);
  const first = (await (await post({ text: "a" })).json()) as { session: string };
  const [b, c] = await Promise.all([post({ text: "b", session: first.session }), post({ text: "c", session: first.session })]);
  assert.equal(b.status, 200);
  assert.equal(c.status, 200);
  // The two requests may arrive in either order; whichever runs second must see the first one's turn.
  const third = gemini.calls[2]?.messages.map((m) => m.text) ?? [];
  assert.deepEqual(third.slice(0, 2), ["a", "one"]);
  assert.equal(third.length, 5);
  assert.deepEqual(new Set([third[2], third[4]]), new Set(["b", "c"]));
  assert.equal(third[3], "two");
  assert.equal(app.sessions.load(first.session)?.messages.length, 6);
});

test("an oversized body is a 413", async (t) => {
  const { base } = await server({}, t);
  const res = await fetch(`${base}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: "x".repeat(70_000) });
  assert.equal(res.status, 413);
});

// --- chat window and approvals (ADR-0018) ---
import { z } from "zod";

async function approvalServer(t: { after(fn: () => unknown): void }, calls: number, approvalTimeoutMs?: number) {
  let sent = 0;
  const tool = { name: "send_note", description: "Send", risk: "consequential" as const, input: z.object({ to: z.string() }).strict(), run: async () => (sent++, "sent") };
  const steps: FakeStep[] = [];
  for (let i = 0; i < calls; i++) steps.push({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `t${i}`, name: "send_note", input: { to: "mom" } }] });
  steps.push({ reply: "Done." });
  const ta = testApp({ gemini: steps }, {}, { extraTools: [tool] });
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0, ...(approvalTimeoutMs ? { approvalTimeoutMs } : {}) });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers, body: JSON.stringify(body) });
  const pending = async () => {
    for (let i = 0; i < 200; i++) {
      const list = ((await (await fetch(`${base}/v1/approvals`, { headers })).json()) as { pending: Array<{ id: string; tool: string; input: unknown; risk: string }> }).pending;
      if (list.length) return list;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("no approval appeared");
  };
  return { base, post, pending, sent: () => sent };
}

test("the chat window is served without a token and carries no secret", async (t) => {
  const { base } = await server({}, t);
  const res = await fetch(base + "/");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/html/);
  assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  const html = await res.text();
  assert.match(html, /<title>IMPEX&#x2063;&#x2060;<\/title>/);
  assert.equal(html.includes(TOKEN), false);
});

test("approvals need the token", async (t) => {
  const { base } = await server({}, t);
  assert.equal((await fetch(`${base}/v1/approvals`)).status, 401);
  assert.equal((await fetch(`${base}/v1/approvals`, { method: "POST", body: "{}" })).status, 401);
});

test("without interactive, a consequential action is still denied", async (t) => {
  const s = await approvalServer(t, 1);
  const res = await s.post("/v1/messages", { text: "send" });
  assert.equal(res.status, 200);
  assert.equal(s.sent(), 0);
});

test("interactive: the action waits for a yes in the chat window, then runs", async (t) => {
  const s = await approvalServer(t, 1);
  const reply = s.post("/v1/messages", { text: "send", interactive: true });
  const [p] = await s.pending();
  assert.equal(p?.tool, "send_note");
  assert.deepEqual(p?.input, { to: "mom" });
  assert.equal(s.sent(), 0);
  assert.equal((await s.post("/v1/approvals", { id: p!.id, approve: true })).status, 200);
  assert.equal((await s.post("/v1/approvals", { id: p!.id, approve: true })).status, 404); // answered once
  const body = (await (await reply).json()) as { reply: { text: string } };
  assert.equal(body.reply.text, "Done.");
  assert.equal(s.sent(), 1);
});

test("interactive: no declines, and so does silence", async (t) => {
  const s = await approvalServer(t, 1);
  const reply = s.post("/v1/messages", { text: "send", interactive: true });
  const [p] = await s.pending();
  await s.post("/v1/approvals", { id: p!.id, approve: false });
  await reply;
  assert.equal(s.sent(), 0);
  const quiet = await approvalServer(t, 1, 30);
  await quiet.post("/v1/messages", { text: "send", interactive: true });
  assert.equal(quiet.sent(), 0);
});

test("'yes, always' covers that tool for the rest of the task only", async (t) => {
  const s = await approvalServer(t, 3);
  const reply = s.post("/v1/messages", { text: "send three", interactive: true });
  const [p] = await s.pending();
  await s.post("/v1/approvals", { id: p!.id, approve: true, remember: true });
  await reply;
  assert.equal(s.sent(), 3);
});
