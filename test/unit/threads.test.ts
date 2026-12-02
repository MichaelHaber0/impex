// Conversations as threads (ADR-0095): rename, search, archive, delete, fork; several run at once; a closed window
// does not stop the work.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSessionStore } from "../../src/memory/sessions.ts";
import { startHttpServer } from "../../src/http/server.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-threads-"));
const msgs = (...texts: string[]) => texts.map((text, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text }));

test("a conversation can be renamed, and the name survives new messages", () => {
  let t = 1_000;
  const store = createSessionStore(dir(), () => t);
  store.save({ id: "a", messages: msgs("plan the trip", "ok") });
  assert.equal(store.rename("a", "  Trip to Rome  "), true);
  t += 1;
  store.save({ id: "a", messages: msgs("plan the trip", "ok", "and hotels", "done") });
  assert.equal(store.list(10)[0]!.title, "Trip to Rome");
  assert.equal(store.rename("missing", "x"), false);
  assert.equal(store.rename("a", "   "), false);
});

test("search finds conversations by title and by what was said, newest first, with a snippet", () => {
  let t = 1_000;
  const store = createSessionStore(dir(), () => t);
  store.save({ id: "a", messages: msgs("fix the login bug", "The token expired.") });
  t += 1;
  store.save({ id: "b", messages: msgs("weather in Paris", "Sunny, 21 degrees.") });
  t += 1;
  store.save({ id: "c", messages: [...msgs("hello"), { role: "tool", text: "secret token in a tool result", toolCallId: "1" }] });
  const hits = store.search("TOKEN", 10);
  assert.deepEqual(hits.map((h) => h.id), ["a"]); // tool output is not searched
  assert.match(hits[0]!.snippet ?? "", /token expired/i);
  assert.deepEqual(store.search("paris", 10).map((h) => h.id), ["b"]);
  assert.deepEqual(store.search("", 10), []);
});

test("an archived conversation leaves the list but can be listed, found and brought back", () => {
  const store = createSessionStore(dir());
  store.save({ id: "a", messages: msgs("one") });
  store.save({ id: "b", messages: msgs("two") });
  assert.equal(store.archive("a", true), true);
  assert.deepEqual(store.list(10).map((s) => s.id), ["b"]);
  assert.deepEqual(store.list(10, { archived: true }).map((s) => [s.id, s.archived]), [["a", true]]);
  assert.deepEqual(store.search("one", 10).map((s) => s.id), ["a"]); // search still finds it
  assert.ok(store.load("a"));
  store.archive("a", false);
  assert.equal(store.list(10).length, 2);
});

test("a deleted conversation is gone from IMPEX but kept in the bin folder, never destroyed", () => {
  const d = dir();
  const store = createSessionStore(d);
  store.save({ id: "a", messages: msgs("one") });
  assert.equal(store.remove("a"), true);
  assert.equal(store.load("a"), undefined);
  assert.equal(store.list(10).length, 0);
  assert.equal(store.remove("a"), false);
  assert.ok(fs.readdirSync(path.join(d, "deleted")).some((n) => n.startsWith("a")));
});

test("a fork copies the conversation under a new id and remembers where it came from", () => {
  const store = createSessionStore(dir());
  store.save({ id: "a", messages: msgs("design the app", "Here is a design.") });
  const f = store.fork("a", "f1");
  assert.ok(f);
  assert.deepEqual(store.load("f1")!.messages.map((m) => m.text), ["design the app", "Here is a design."]);
  const row = store.list(10).find((s) => s.id === "f1")!;
  assert.equal(row.parent, "a");
  assert.match(row.title, /design the app/);
  // The two go their own ways.
  store.save({ id: "f1", messages: [...store.load("f1")!.messages, ...msgs("make it blue")] });
  assert.equal(store.load("a")!.messages.length, 2);
  assert.equal(store.fork("missing", "f2"), undefined);
  assert.equal(store.fork("a", "../x"), undefined);
});

// ---------------------------------------------------------------- over HTTP
const TOKEN = "t".repeat(32);
async function server(gemini: FakeStep[], t: { after(fn: () => unknown): void }) {
  const ta = testApp({ gemini });
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  const call = async (method: string, p: string, body?: unknown) => {
    const res = await fetch(base + p, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, data: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { ...ta, base, headers, call };
}

test("the window can rename, fork, archive, search and delete conversations", async (t) => {
  const { call } = await server([{ reply: "Rome is lovely." }], t);
  const first = await call("POST", "/v1/messages", { text: "tell me about Rome" });
  const id = first.data.session as string;
  assert.equal((await call("POST", `/v1/sessions/${id}`, { action: "rename", title: "Rome" })).data.ok, true);
  const forked = await call("POST", `/v1/sessions/${id}`, { action: "fork" });
  assert.match(forked.data.session, /^[\w-]{8,}$/);
  assert.notEqual(forked.data.session, id);
  assert.equal((await call("GET", `/v1/sessions?q=lovely`)).data.sessions.length, 2);
  assert.equal((await call("POST", `/v1/sessions/${id}`, { action: "archive" })).data.ok, true);
  assert.deepEqual((await call("GET", "/v1/sessions")).data.sessions.map((s: { id: string }) => s.id), [forked.data.session]);
  assert.deepEqual((await call("GET", "/v1/sessions?archived=1")).data.sessions.map((s: { id: string }) => s.id), [id]);
  assert.equal((await call("POST", `/v1/sessions/${id}`, { action: "delete" })).data.ok, true);
  assert.equal((await call("GET", `/v1/sessions/${id}`)).status, 404);
  assert.equal((await call("POST", `/v1/sessions/${id}`, { action: "rename", title: "x" })).status, 404);
  assert.equal((await call("POST", `/v1/sessions/${id}`, { action: "explode" })).status, 400);
});

test("two conversations run at the same time: a slow one does not hold up another", async (t) => {
  const { call } = await server([{ delayMs: 600, then: { reply: "slow answer" } }, { reply: "quick answer" }], t);
  const order: string[] = [];
  const slow = call("POST", "/v1/messages", { text: "think hard about this" }).then((r) => order.push(r.data.reply.text));
  await new Promise((r) => setTimeout(r, 100));
  const quick = call("POST", "/v1/messages", { text: "and a quick one" }).then((r) => order.push(r.data.reply.text));
  await Promise.all([slow, quick]);
  assert.deepEqual(order, ["quick answer", "slow answer"]);
});

test("closing the window while IMPEX works does not stop the work: the answer is in the conversation", async (t) => {
  const { app, base, headers } = await server([{ delayMs: 400, then: { reply: "Finished while you were away." } }], t);
  const ac = new AbortController();
  const res = await fetch(`${base}/v1/messages`, { method: "POST", headers, body: JSON.stringify({ text: "do the long job", stream: true }), signal: ac.signal });
  const reader = res.body!.getReader();
  const first = Buffer.from((await reader.read()).value!).toString("utf8");
  const session = (JSON.parse(first.split("\n")[0]!) as { session: string }).session;
  ac.abort(); // the browser goes away
  for (let i = 0; i < 50; i++) {
    const s = app.sessions.load(session);
    if (s?.messages.some((m) => m.role === "assistant" && m.text === "Finished while you were away.")) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail("the work stopped when the window closed");
});

test("a conversation that is working cannot be deleted under it", async (t) => {
  const { call, base, headers } = await server([{ delayMs: 400, then: { reply: "done" } }], t);
  const res = fetch(`${base}/v1/messages`, { method: "POST", headers, body: JSON.stringify({ text: "work", stream: true }) });
  const r = await res;
  const reader = r.body!.getReader();
  const session = (JSON.parse(Buffer.from((await reader.read()).value!).toString("utf8").split("\n")[0]!) as { session: string }).session;
  assert.equal((await call("POST", `/v1/sessions/${session}`, { action: "delete" })).status, 409);
  while (!(await reader.read()).done) { /* drain */ }
});
