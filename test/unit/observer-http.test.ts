import { test } from "node:test";
import assert from "node:assert/strict";
import { startHttpServer } from "../../src/http/server.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "canvas-token-1234567890abcdef";
const WEB = "impex-test-web-token-for-observers";

test("end to end: setup link and QR page, token entered over HTTP, the model reads Canvas, a webhook posts in", async (t) => {
  const calls: Array<{ url: string; method: string }> = [];
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url: url.href, method: init.method ?? "GET" });
    if (url.hostname !== "school.instructure.com") return new Response("unexpected host", { status: 599 });
    if (new Headers(init.headers).get("authorization") !== `Bearer ${TOKEN}`) return new Response("{}", { status: 401 });
    if (url.pathname.endsWith("/users/self/profile")) return Response.json({ id: 1 });
    if (url.pathname.endsWith("/users/self/upcoming_events")) return Response.json([{ title: "Midterm", start_at: "2026-12-16T14:00:00Z", context_name: "Biology" }]);
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const { app } = testApp({}, {}, { fetch: fetchFn });
  t.after(() => app.close());
  const server = await startHttpServer(app, { token: WEB, port: 0 });
  t.after(() => server.close());
  const http = async (route: string, body?: unknown, auth = true) => {
    const response = await fetch(`http://127.0.0.1:${server.port}${route}`, {
      method: body !== undefined ? "POST" : "GET",
      headers: { ...(auth ? { authorization: `Bearer ${WEB}` } : {}), "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let parsed: any; try { parsed = JSON.parse(text); } catch { parsed = text; } // eslint-disable-line @typescript-eslint/no-explicit-any
    return { status: response.status, body: parsed };
  };

  // The pages are served; they hold no key.
  const page = await fetch(`http://127.0.0.1:${server.port}/connect/observe`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Watch-only/);
  assert.equal((await fetch(`http://127.0.0.1:${server.port}/connect/observe.js`)).status, 200);

  // The model's tool makes the link; the page data carries the QR of that very link.
  const group = app.tools.groups().find((g) => g.name === "observe");
  assert.deepEqual([...(group?.tools ?? [])].map(String).sort(), ["observe_connect", "observe_read", "observe_remove", "observe_sources"]);
  const ctx = { signal: new AbortController().signal, now: Date.now, fetch: fetchFn };
  const made = await app.tools.get("observe_connect")!.run({ service: "canvas", host: "school.instructure.com" }, ctx) as { text: string; urls: string[] };
  const id = new URL(made.urls[0]!).searchParams.get("id")!;
  assert.equal((await http(`/v1/observe/setup?id=${id}`, undefined, false)).status, 401, "the setup data needs the IMPEX sign-in");
  const info = await http(`/v1/observe/setup?id=${id}`);
  assert.equal(info.status, 200);
  assert.equal(info.body.fields.preset, "canvas");
  assert.ok(info.body.qr.startsWith("<svg") && info.body.link.endsWith(`/connect/observe?id=${id}`));
  assert.equal(info.body.vault, "uninitialized");

  // A wrong token connects nothing; the right one does, and the link then works no more.
  assert.equal((await http("/v1/observe/setup", { id, preset: "canvas", host: "school.instructure.com", token: "wrong-token-123456", passphrase: "private fixture passphrase" })).status, 400);
  const done = await http("/v1/observe/setup", { id, preset: "canvas", host: "school.instructure.com", token: TOKEN, passphrase: "private fixture passphrase" });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.source.id, "canvas");
  assert.ok(!JSON.stringify(done.body).includes(TOKEN));
  assert.equal((await http(`/v1/observe/setup?id=${id}`)).status, 404);
  assert.equal((await http("/v1/observe/setup", { id, extra: 1 })).status, 400, "unknown fields are refused");

  // The model reads: short text, nothing but GET, nothing but the school.
  calls.length = 0;
  const read = await app.tools.get("observe_read")!.run({ source: "canvas", view: "upcoming" }, ctx) as string;
  assert.match(read, /title: Midterm \| start_at: 2026-12-16T14:00:00Z \| context_name: Biology/);
  assert.deepEqual(calls.map((c) => c.method), ["GET"]);

  // A webhook: the address is the credential; wrong secrets are 404, no sign-in header is needed for the right one.
  const hookLink = await http("/v1/observe/setup", { id: app.observer.pair({ kind: "webhook" }).id, name: "orders" });
  assert.equal(hookLink.status, 200, JSON.stringify(hookLink.body));
  const hookPath = new URL(hookLink.body.hookUrl).pathname;
  assert.equal((await http(`${hookPath}x`, { a: 1 }, false)).status, 404);
  assert.equal((await http(hookPath.replace(/\/[^/]+$/, "/AAAAAAAAAAAAAAAAAAAAAAAA"), { a: 1 }, false)).status, 404);
  assert.equal((await http(hookPath, { event: "paid" }, false)).status, 204);
  assert.match(await app.tools.get("observe_read")!.run({ source: "orders" }, ctx) as string, /\{"event":"paid"\}/);
  assert.notEqual((await fetch(`http://127.0.0.1:${server.port}${hookPath}`)).status, 204, "only a POST is an event");
});
