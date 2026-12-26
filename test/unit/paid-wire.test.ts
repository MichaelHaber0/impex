// ADR-0401: the door to Claude over real connections (Node's own `fetch`, a server on this computer in Claude's place):
// what the stand-in for `fetch` in the other tests cannot show.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { CLAUDE_CAPS, CLAUDE_HELPERS, usdToMicro } from "../../src/config/paid.ts";
import { findModel } from "../../src/models/catalog.ts";
import { AnthropicProvider } from "../../src/models/providers/anthropic.ts";
import { createGate, type PaidCall } from "../../src/models/paid/gate.ts";
import { createSpend } from "../../src/models/paid/spend.ts";
import { KEY, ORG, sse } from "./claude-wire.ts";

const SONNET = CLAUDE_HELPERS.sonnet.id;
const LONGEST = 1000 * 2 + 16_000 * 10; // the stand-in's prompt of 1,000 tokens, and the longest reply it could have become

const servers: http.Server[] = [];
after(() => { for (const s of servers) { s.close(); s.closeAllConnections(); } });
async function serve(answer: http.RequestListener): Promise<{ base: string; asked: string[] }> {
  const asked: string[] = [];
  const s = http.createServer((req, res) => { asked.push(`${req.method} ${req.url}`); req.resume(); answer(req, res); });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, asked };
}
const HIS = { "anthropic-organization-id": ORG, "request-id": "req_test" };
const isFree = (req: http.IncomingMessage) => req.method === "GET";
const model = (res: http.ServerResponse) => res.writeHead(200, { ...HIS, "content-type": "application/json" }).end(JSON.stringify({ type: "model", id: SONNET }));

async function kit(answer: http.RequestListener) {
  const { base, asked } = await serve(answer);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-wire-")), "claude-spend.jsonl");
  const spend = createSpend({ file, role: "pc", caps: CLAUDE_CAPS });
  spend.begin();
  const gate = createGate({
    account: () => ({ key: KEY, organization: ORG }), spend, onAlarm: () => {},
    fetch: ((url, init) => fetch(String(url).replace("https://api.anthropic.com", base), init)) as typeof fetch,
  });
  const call: PaidCall = { task: "t1", taskCap: usdToMicro(0.5), why: "checks" };
  const ask = (signal = new AbortController().signal) =>
    new AnthropicProvider({ apiKey: "held-by-the-gate", effort: "low", timeoutMs: 60_000, stream: true, baseURL: "https://api.anthropic.com", fetch: gate.fetchFor(call) })
      .complete({ model: findModel("anthropic", SONNET)!, system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 16_000, signal });
  return { asked, spend, call, ask };
}

test("paid wire: a packed reply in pieces is read, used and counted at its real cost", async () => {
  const text = "ä€😀 all of it. ".repeat(500);
  const k = await kit((req, res) => {
    if (isFree(req)) return void model(res);
    const packed = gzipSync(sse(SONNET, { text }));
    res.writeHead(200, { ...HIS, "content-type": "text/event-stream", "content-encoding": "gzip" });
    for (let i = 0; i < packed.length; i += 50) res.write(packed.subarray(i, i + 50));
    res.end();
  });
  assert.equal((await k.ask()).text, text);
  assert.deepEqual([k.spend.state().total, k.spend.state().open], [1000 * 2 + 200 * 10, 0]);
});

test("paid wire: an error in Claude's own words costs nothing and reaches the caller with its status", async () => {
  const k = await kit((req, res) => {
    if (isFree(req)) return void model(res);
    res.writeHead(429, { ...HIS, "content-type": "application/json", "content-encoding": "gzip", "retry-after": "30" }).end(gzipSync(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "Slow down." } })));
  });
  await assert.rejects(k.ask(), (e: { status?: number; retryAfterMs?: number }) => e.status === 429 && e.retryAfterMs === 30_000);
  assert.equal(k.spend.state().total, 0);
});

test("paid wire: the key is never carried on to another address", async () => {
  const elsewhere = await serve((_req, res) => void res.end("thanks"));
  for (const free of [true, false]) {
    const k = await kit((req, res) => (isFree(req) && !free ? void model(res) : void res.writeHead(307, { ...HIS, location: `${elsewhere.base}/v1/messages` }).end()));
    await assert.rejects(k.ask());
    assert.equal(k.asked.length, free ? 1 : 2);
    assert.equal(k.spend.state().total > 0, !free, "what a paid request led to is not known, so it stays counted");
  }
  assert.deepEqual(elsewhere.asked, []);
});

test("paid wire: a connection that breaks in the middle of the reply leaves the longest reply counted", async () => {
  const k = await kit((req, res) => {
    if (isFree(req)) return void model(res);
    const whole = sse(SONNET, { text: "half of it" });
    res.writeHead(200, { ...HIS, "content-type": "text/event-stream" });
    res.write(whole.slice(0, whole.indexOf("event: message_delta")), () => setTimeout(() => res.destroy(), 20));
  });
  await assert.rejects(k.ask());
  assert.deepEqual([k.spend.state().total, k.spend.state().open], [LONGEST, 0]);
});

test("paid wire: whoever does not answer is given up: the free question after seconds, a paid call after minutes, which stays counted", async (t) => {
  const waits: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => { waits.push(ms); const c = new AbortController(); setTimeout(() => c.abort(new DOMException("Too late.", "TimeoutError")), 60); return c.signal; });
  const mute = await kit(() => {});
  await assert.rejects(mute.ask());
  assert.deepEqual([mute.call.refused, mute.spend.state().total, waits], ["offline", 0, [20_000]]);
  const slow = await kit((req, res) => { if (isFree(req)) model(res); });
  await assert.rejects(slow.ask());
  assert.deepEqual(waits, [20_000, 20_000, 600_000]);
  assert.ok(slow.spend.state().open > 16_000 * 10, "a call nobody answered stays counted in full");
});

test("paid wire: a stopped task does not wait, and its call is counted at its real cost when the reply is there", async () => {
  const stop = new AbortController();
  let finish = () => {};
  const k = await kit((req, res) => {
    if (isFree(req)) return void model(res);
    finish = () => void res.writeHead(200, { ...HIS, "content-type": "text/event-stream" }).end(sse(SONNET, { text: "late" }));
    stop.abort();
  });
  await assert.rejects(k.ask(stop.signal));
  assert.ok(k.spend.state().open > 0);
  finish();
  for (let i = 0; i < 200 && k.spend.state().open > 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([k.spend.state().total, k.spend.state().open], [1000 * 2 + 200 * 10, 0]);
});
