import { test } from "node:test";
import assert from "node:assert/strict";
import { startHttpServer } from "../../src/http/server.ts";
import { testApp } from "./helpers.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

const TOKEN = "t".repeat(32);

async function server(scripts: { anthropic?: FakeStep[]; groq?: FakeStep[] }, t: { after(fn: () => unknown): void }) {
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
  assert.deepEqual(await res.json(), { ok: true, providers: ["anthropic", "groq"] });
});

test("messages require the bearer token", async (t) => {
  const { post } = await server({}, t);
  assert.equal((await post({ text: "hi" }, "wrong")).status, 401);
  const res = await fetch((await server({}, t)).base + "/v1/messages", { method: "POST", body: "{}" });
  assert.equal(res.status, 401);
});

test("a message gets a reply and a session id; the next message continues it", async (t) => {
  const { post, anthropic } = await server({ anthropic: [{ reply: "hello" }, { reply: "again" }] }, t);
  const first = await post({ text: "hi" });
  assert.equal(first.status, 200);
  const body = (await first.json()) as { session: string; reply: { text: string; provider: string; costUsd: number; steps: unknown[] } };
  assert.equal(body.reply.text, "hello");
  assert.equal(body.reply.provider, "anthropic");
  assert.match(body.session, /^[\w-]{8,}$/);
  const second = await post({ text: "more", session: body.session });
  assert.equal(((await second.json()) as { session: string }).session, body.session);
  assert.deepEqual(anthropic.calls[1]?.messages.map((m) => m.text), ["hi", "hello", "more"]);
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

test("model failure is a 502 with the attempts", async (t) => {
  const { post } = await server({ anthropic: [{ fail: { status: 401 } }], groq: [{ fail: { status: 401 } }] }, t);
  const res = await post({ text: "hi" });
  assert.equal(res.status, 502);
  const body = (await res.json()) as { error: string; kind: string; attempts: unknown[] };
  assert.equal(body.kind, "ALL_PROVIDERS_FAILED");
  assert.equal(body.attempts.length, 4); // Claude, then Groq's three free models (the last two skipped: key rejected)
});

test("refuses to start with a short token", async () => {
  const { app } = testApp({});
  await assert.rejects(startHttpServer(app, { token: "short", port: 0 }), /at least 24/);
});

test("concurrent requests on one session are serialized and both turns are kept", async (t) => {
  const { post, anthropic, app } = await server({ anthropic: [{ reply: "one" }, { delayMs: 50, then: { reply: "two" } }, { reply: "three" }] }, t);
  const first = (await (await post({ text: "a" })).json()) as { session: string };
  const [b, c] = await Promise.all([post({ text: "b", session: first.session }), post({ text: "c", session: first.session })]);
  assert.equal(b.status, 200);
  assert.equal(c.status, 200);
  // The two requests may arrive in either order; whichever runs second must see the first one's turn.
  const third = anthropic.calls[2]?.messages.map((m) => m.text) ?? [];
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
