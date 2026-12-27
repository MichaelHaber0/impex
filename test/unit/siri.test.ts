// "Hey Siri, IMPEX" (ADR-0065): a Shortcut on the iPhone sends plain text and speaks the plain text that comes back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { finishTitle, spokenText, startHttpServer } from "../../src/http/server.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "s".repeat(32);

async function server(groq: FakeStep[], t: { after(fn: () => unknown): void }) {
  const ta = testApp({ gemini: groq });
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const ask = async (text: string, query = "", type = "text/plain") => {
    const res = await fetch(`${base}/v1/ask${query}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": type }, body: text });
    return { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text() };
  };
  return { ...ta, base, ask };
}

test("Siri gets IMPEX's answer as plain text, ready to be spoken", async (t) => {
  const { ask, gemini: groq } = await server([{ reply: "**It's** 3 pm. See [the clock](https://time.is)." }], t);
  const r = await ask("what time is it");
  assert.equal(r.status, 200);
  assert.match(r.type, /^text\/plain/);
  assert.equal(r.text, "It's 3 pm. See the clock.");
  assert.ok(JSON.stringify(groq.calls[0]!.messages).includes("what time is it"));
});

test("a Shortcut may send JSON {text} instead of plain text", async (t) => {
  const { ask } = await server([{ reply: "Hi Michael." }], t);
  const r = await ask(JSON.stringify({ text: "hello" }), "", "application/json");
  assert.equal(r.text, "Hi Michael.");
});

test("follow-up questions from Siri continue the same conversation; new=1 starts over", async (t) => {
  const { ask, gemini: groq } = await server([{ reply: "Paris." }, { reply: "About 2 million." }, { reply: "Hello." }], t);
  await ask("capital of France?");
  await ask("how many people live there?");
  assert.ok(JSON.stringify(groq.calls[1]!.messages).includes("capital of France?"));
  await ask("hi", "?new=1");
  assert.equal(JSON.stringify(groq.calls[2]!.messages).includes("capital of France?"), false);
});

test("a long job answers 'on it' at once and sends the result as a notification when done", async (t) => {
  const { ask, app } = await server([{ delayMs: 400, then: { reply: "The report is ready. Sales rose by 4% in November." } }], t);
  const sent: { text: string; title?: string }[] = [];
  app.notifier.addChannel({ name: "test", priority: 1, kind: "local", send: async (text, o) => void sent.push({ text, ...(o.title ? { title: o.title } : {}) }) });
  const r = await ask("write the report", "?wait=0.1");
  assert.equal(r.status, 200);
  assert.match(r.text, /working on it/i);
  for (let i = 0; i < 40 && !sent.length; i++) await new Promise((res) => setTimeout(res, 50));
  assert.equal(sent.length, 1);
  assert.match(sent[0]!.title ?? "", /done/i);
  assert.match(sent[0]!.text, /The report is ready\./);
});

test("an empty request or a wrong token gets a short spoken answer, not JSON", async (t) => {
  const { ask, base } = await server([], t);
  const empty = await ask("   ");
  assert.equal(empty.status, 400);
  assert.match(empty.type, /^text\/plain/);
  assert.match(empty.text, /didn't catch/i);
  const res = await fetch(`${base}/v1/ask`, { method: "POST", headers: { authorization: "Bearer wrong" }, body: "hi" });
  assert.equal(res.status, 401);
  assert.equal((await fetch(`${base}/v1/ask`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 405);
});

test("spokenText drops markdown, code and links, and keeps long answers short enough to hear", () => {
  assert.equal(spokenText("# Plan\n- one\n- two\n```js\nx()\n```"), "Plan. one. two.");
  const long = spokenText("Word. ".repeat(400));
  assert.ok(long.length < 1300);
  assert.match(long, /rest is in the IMPEX app/);
});

test("the set-up page is open to anyone and holds no key", async (t) => {
  const { base } = await server([], t);
  const res = await fetch(`${base}/siri`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /\/v1\/ask/);
  assert.equal(html.includes(TOKEN), false);
  assert.equal(/<script/i.test(html), false);
});

test("a key pasted by hand still works: without Bearer, with spaces or quotes, or as x-impex-key", async (t) => {
  const { base } = await server([{ reply: "One." }, { reply: "Two." }, { reply: "Three." }], t);
  const ask = (headers: Record<string, string>) => fetch(`${base}/v1/ask`, { method: "POST", headers, body: "hi" });
  assert.equal((await ask({ authorization: TOKEN })).status, 200);
  assert.equal((await ask({ authorization: ` bearer "${TOKEN}" ` })).status, 200);
  assert.equal((await ask({ "x-impex-key": TOKEN })).status, 200);
  const wrong = await ask({ authorization: "Bearer nope" });
  assert.equal(wrong.status, 401);
  assert.match(await wrong.text(), /key in the shortcut is wrong/);
  assert.match(await (await ask({})).text(), /no key/);
  // Elsewhere the API stays strict.
  assert.equal((await fetch(`${base}/v1/state`, { headers: { authorization: TOKEN } })).status, 401);
});

// E-411 (benchmark 2026-12-13): a Siri task cut off at its step limit was announced as "IMPEX: done" with the urgent flag.
test("the notification title follows how the task ended: only a finished task is announced as done (E-411)", () => {
  assert.equal(finishTitle("done"), "IMPEX: done");
  for (const status of ["limit", "incomplete", "failed", "cancelled", "interrupted"]) assert.doesNotMatch(finishTitle(status), /\bdone\b/, status);
  assert.equal(finishTitle("failed"), "IMPEX: failed");
});

// E-436 (2026-12-13 security audit): the failed-key log line recorded the first ten characters of a key sent without "Bearer".
test("E-436: a wrong key pasted without Bearer is never written to the log, not even its first characters", async (t) => {
  const { base, app } = await server([], t);
  const lines: string[] = [];
  const real = app.logger.warn.bind(app.logger);
  app.logger.warn = ((...a: unknown[]) => { lines.push(JSON.stringify(a)); return (real as (...x: unknown[]) => void)(...a); }) as typeof app.logger.warn;
  const res = await fetch(`${base}/v1/ask`, { method: "POST", headers: { authorization: "gsk_LiveKeyABCDEF123456", "content-type": "text/plain" }, body: "hi" });
  assert.equal(res.status, 401);
  const logged = lines.join("\n");
  assert.match(logged, /siri_unauthorized/);
  assert.doesNotMatch(logged, /gsk_|LiveKey/);
});
