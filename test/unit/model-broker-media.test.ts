// The model broker carries pictures (to models that can see) and voice notes (to an allowed speech engine) for the
// public service (ADR-0170). Mocked transports and a stub fetch; no network.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { brokerSpeech, toBrokerRequest } from "../../src/billing/model-broker-client.ts";
import { billingBroker } from "../../src/billing/broker.ts";
import { BillingFirewall } from "../../src/billing/firewall.ts";
import { modelBroker, ModelPool, readSpeech, speechTransports, type SpeechTransport } from "../../src/billing/model-broker.ts";
import type { AdapterRequest, AdapterResult } from "../../src/models/types.ts";
import type { Candidate, ProviderPolicy } from "../../src/public/model-gate.ts";

const policy = (provider: string, o: Partial<ProviderPolicy> = {}): ProviderPolicy => ({ provider, endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 100, tokensPerDay: 1_000_000 }, ...o });
const model = (o: Partial<Candidate> = {}): Candidate => ({ provider: "p1", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 64_000, tools: true, ...o });
const ok: AdapterResult = { text: "a cat", model: "m", stopReason: "end", tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null };
const PIC = { mediaType: "image/png" as const, data: Buffer.from("png").toString("base64") };

function broker(o: { candidates?: Candidate[]; policies?: ProviderPolicy[]; speech?: Map<string, SpeechTransport> } = {}) {
  const calls: AdapterRequest[] = [];
  const b = modelBroker({
    policies: () => ({ policies: o.policies ?? [policy("p1"), policy("groq")], candidates: o.candidates ?? [model({ vision: true })] }),
    transports: new Map([["p1", { complete: async (r: AdapterRequest) => { calls.push(r); return ok; } }]]),
    pool: new ModelPool(new DatabaseSync(":memory:")), ...(o.speech ? { speech: o.speech } : {}),
  });
  return { b, calls };
}
const ask = (images?: unknown) => ({ provider: "p1", model: "m", system: "s", maxTokens: 100, messages: [{ role: "user", text: "what is this?", ...(images ? { images } : {}) }] });

test("pictures reach only a model the broker's file marks as able to see, at most two", async () => {
  const seeing = broker();
  const r = await seeing.b.complete(ask([PIC]));
  assert.equal(r.status, 200);
  assert.equal(seeing.calls[0]!.messages[0]!.images?.[0]?.mediaType, "image/png");
  const blind = broker({ candidates: [model()] });
  const refused = await blind.b.complete(ask([PIC]));
  assert.equal(refused.status, 403);
  assert.equal(blind.calls.length, 0);
  assert.equal((await seeing.b.complete(ask([PIC, PIC, PIC]))).status, 400);
  assert.equal((await seeing.b.complete(ask([{ mediaType: "image/svg+xml", data: "PHN2Zz4=" }]))).status, 400, "no SVG or other types");
  // The public side forwards a message's pictures.
  const req = toBrokerRequest({ model: { provider: "groq", id: "m", maxOutputTokens: 100, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "x" }, system: "s", maxTokens: 100, signal: AbortSignal.timeout(1000), messages: [{ role: "user", text: "hi", images: [PIC] }] });
  assert.deepEqual(req.messages[0]!.images, [PIC]);
});

test("voice notes go only to a speech engine the owner allowed, never a training one for a private account", async () => {
  const heard: string[] = [];
  const speech = new Map<string, SpeechTransport>([["groq", async (audio, mime) => { heard.push(`${mime}:${audio.toString()}`); return "hello there"; }]]);
  const body = (o: Record<string, unknown> = {}) => ({ provider: "groq", mime: "audio/mp4", audio: Buffer.from("m4a").toString("base64"), ...o });
  const allowed = broker({ speech });
  assert.deepEqual(await allowed.b.transcribe(body()), { status: 200, body: { text: "hello there" } });
  assert.deepEqual(heard, ["audio/mp4:m4a"]);
  const unreviewed = broker({ speech, policies: [policy("p1"), policy("groq", { endUsers: "unreviewed" })] });
  assert.equal((await unreviewed.b.transcribe(body())).status, 403);
  const trains = broker({ speech, policies: [policy("p1"), policy("groq", { trainsOnPrompts: true })] });
  assert.equal((await trains.b.transcribe(body())).status, 200);
  assert.equal((await trains.b.transcribe(body({ private: true }))).status, 403);
  assert.equal((await broker().b.transcribe(body())).status, 503, "no speech engine connected");
  assert.equal((await allowed.b.transcribe(body({ mime: "text/html" }))).status, 400);
  assert.equal((await allowed.b.transcribe(body({ url: "https://evil.example" }))).status, 400, "nothing in a request picks a URL");
  assert.equal(heard.length, 2);
});

test("the speech transport posts to Groq's fixed URL with the broker's key, and the client sends base64 with the private flag", async () => {
  const seen: { url: string; auth: string | null; model: unknown }[] = [];
  const stub = (async (url: string | URL | Request, init?: RequestInit) => {
    const form = await new Response(init!.body, { headers: { "content-type": new Headers(init!.headers).get("content-type")! } }).formData();
    const file = form.get("file") as File;
    assert.deepEqual([file.name, file.type, Buffer.from(await file.arrayBuffer()).toString()], ["voice.ogg", "audio/ogg", "x"]);
    seen.push({ url: String(url), auth: new Headers(init!.headers).get("authorization"), model: form.get("model") });
    return new Response(JSON.stringify({ text: "hi" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const t = speechTransports({ IMPEX_BROKER_GROQ_API_KEY: "test-key" }, stub).get("groq")!;
  assert.equal(await t(Buffer.from("x"), "audio/ogg", AbortSignal.timeout(1000)), "hi");
  assert.deepEqual(seen, [{ url: "https://api.groq.com/openai/v1/audio/transcriptions", auth: "Bearer test-key", model: "whisper-large-v3-turbo" }], "not the model the owner's own line uses: Groq counts each by itself (E-1512)");
  assert.equal(speechTransports({}).size, 0);
  const sent: unknown[] = [];
  const client = brokerSpeech({ fetch: (async (_u: unknown, init?: RequestInit) => { sent.push(await new Response(init!.body).json()); return new Response(JSON.stringify({ text: "words" }), { status: 200 }); }) as typeof fetch });
  assert.equal(await client.transcribe(Buffer.from("abc"), "audio/mp4", undefined, { private: true }), "words");
  assert.deepEqual(sent, [{ provider: "groq", mime: "audio/mp4", audio: "YWJj", private: true }]);
  const refusing = brokerSpeech({ fetch: (async () => new Response(JSON.stringify({ error: "refused" }), { status: 403 })) as typeof fetch });
  await assert.rejects(refusing.transcribe(Buffer.from("a"), "audio/mp4"), /refused/);
});

test("a recording goes to the broker in small pieces that make the same request as before (E-1170)", async () => {
  for (const size of [1, 2, 3, 48 * 1024, 48 * 1024 + 1, 300_000]) {
    const audio = randomBytes(size);
    const pieces: Buffer[] = [];
    let announced = 0;
    const client = brokerSpeech({ fetch: (async (_u: unknown, init?: RequestInit) => {
      assert.ok(init!.body instanceof ReadableStream, "never one large text");
      announced = Number(new Headers(init!.headers).get("content-length"));
      for await (const piece of init!.body as unknown as AsyncIterable<Uint8Array>) pieces.push(Buffer.from(piece));
      return Response.json({ text: "words" });
    }) as typeof fetch });
    assert.equal(await client.transcribe(audio, "audio/mp4", undefined, { private: true }), "words");
    const sent = Buffer.concat(pieces);
    assert.ok(Math.max(...pieces.map((p) => p.length)) <= 64 * 1024);
    assert.equal(announced, sent.length);
    assert.ok(sent.equals(Buffer.from(JSON.stringify({ provider: "groq", mime: "audio/mp4", audio: audio.toString("base64"), private: true }))));
  }
});

test("a voice note waits for a busy speech engine, and only for that (E-1301)", async () => {
  const answers = [{ error: "busy", retryAfterMs: 1 }, { error: "busy", retryAfterMs: 1 }, { text: "words" }] as { error?: string; text?: string }[];
  let calls = 0;
  const from = (list: typeof answers) => brokerSpeech({ fetch: (async (_u: unknown, init?: RequestInit) => {
    assert.equal(((await new Response(init!.body).json()) as { audio: string }).audio, "YWJj", "every try carries the whole recording");
    const a = list[Math.min(calls++, list.length - 1)]!;
    return Response.json(a, { status: a.text ? 200 : 429 });
  }) as typeof fetch });
  assert.equal(await from(answers).transcribe(Buffer.from("abc"), "audio/mp4"), "words");
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(from([{ error: "pool-limit" }]).transcribe(Buffer.from("abc"), "audio/mp4"), /pool-limit/);
  assert.equal(calls, 1, "a used-up day is not asked again");
  await assert.rejects(from([{ error: "busy", retryAfterMs: 5000 } as never]).transcribe(Buffer.from("abc"), "audio/mp4", AbortSignal.timeout(50)), /abort|timeout/i);
});

test("the broker reads a speech request however it is cut up, and refuses anything else (E-1300)", async () => {
  const cut = async (text: string, at: number[]) => readSpeech((async function* () { let from = 0; for (const to of [...at, text.length]) { yield Buffer.from(text.slice(from, to)); from = to; } })());
  const good = JSON.stringify({ provider: "groq", mime: "audio/mp4", audio: Buffer.from("recording").toString("base64"), private: true });
  const want = { provider: "groq", mime: "audio/mp4", audio: Buffer.from("recording"), private: true };
  for (let i = 0; i <= good.length; i++) assert.deepEqual(await cut(good, [i, Math.min(good.length, i + 3)]), want);
  for (const bad of ["", "{}", "null", good.slice(0, -1), good.slice(0, 50), good.replace("cmVj", "cm j"), good.replace("cmVj", "cmV"), `{"x":"${"y".repeat(5000)}",${good.slice(1)}`, `${good}${" ".repeat(5000)}x`, `${good}{}`]) assert.equal(await cut(bad, []), undefined, bad.slice(0, 60));
  assert.equal(await readSpeech((async function* () { yield Buffer.from('{"audio":"'); for (let i = 0; i < 300; i++) yield Buffer.alloc(48_000, "A"); yield Buffer.from('"}'); })()), undefined, "over the size limit");
});

test("four recordings sent at once to the real broker server: two in memory at a time, all written down (E-1300, E-1301)", async (t) => {
  let now = 0, most = 0;
  const heard: string[] = [];
  const speech = new Map<string, SpeechTransport>([["groq", async (audio) => {
    most = Math.max(most, ++now);
    heard.push(createHash("sha256").update(audio).digest("hex"));
    await new Promise((r) => setTimeout(r, 30));
    now--;
    return "words";
  }]]);
  const billing = new BillingFirewall(":memory:", () => []);
  const server = billingBroker({ billing, subjectKey: "a".repeat(64), models: broker({ speech }).b, claimMetaMessage: () => true });
  t.after(() => { server.closeAllConnections(); server.close(); billing.close(); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let busy = 0;
  const client = brokerSpeech({ url, fetch: (async (u: string, init: RequestInit) => {
    const res = await fetch(u, init);
    if (res.status !== 429) return res;
    busy++;
    return Response.json({ ...await res.json() as object, retryAfterMs: 20 }, { status: 429 }); // the test does not wait the real three seconds
  }) as typeof fetch });
  const notes = Array.from({ length: 4 }, () => randomBytes(400_000));
  assert.deepEqual(await Promise.all(notes.map((n) => client.transcribe(n, "audio/mp4"))), ["words", "words", "words", "words"]);
  assert.deepEqual([...heard].sort(), notes.map((n) => createHash("sha256").update(n).digest("hex")).sort(), "every byte arrived");
  assert.ok(most <= 2 && busy > 0);
  const refused = await fetch(`${url}/v1/speech/transcribe`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"provider":"groq"}' });
  assert.equal(refused.status, 400);
});

test("E-1512: recordings have a day of their own, take nothing from the chat's, and stop with their provider", async () => {
  const speech = new Map<string, SpeechTransport>([["groq", async () => "hello"]]);
  const pool = new ModelPool(new DatabaseSync(":memory:")), clock = { now: 1_800_000_000_000 };
  const b = modelBroker({ policies: () => ({ policies: [policy("groq", { pool: { requestsPerDay: 10, tokensPerDay: 10_000 } })], candidates: [] }), transports: new Map(), pool, speech, now: () => clock.now });
  const hear = () => b.transcribe({ provider: "groq", mime: "audio/wav", audio: "YWJj" });
  for (let i = 0; i < 90; i++) assert.equal((await hear()).status, 200, `recording ${i + 1}`);
  assert.deepEqual((await hear()).body, { error: "pool-limit", retryAfterMs: 86_400_000 - clock.now % 86_400_000 });
  assert.equal(pool.usage(clock.now).find((r) => r.provider === "groq")?.requests ?? 0, 0, "the chat has its whole day");
  clock.now += 86_400_000;
  pool.stop("groq", "provider-reported-billing", clock.now);
  assert.equal((await hear()).status, 503, "a billing complaint stops it for the day");
  clock.now += 86_400_000;
  assert.equal((await hear()).status, 200);
  pool.halt("*", "owner", clock.now);
  assert.equal((await hear()).status, 503, "the owner's stop holds it too");
});

test("E-1512: a recording Groq turned away does not count, and a full minute is waited for, a full day is not", async () => {
  let answer = () => Response.json({ text: "hello" });
  const speech = speechTransports({ IMPEX_BROKER_GROQ_API_KEY: "test-key" }, (async (_u: string, init: RequestInit) => { await new Response(init.body).arrayBuffer(); return answer(); }) as typeof fetch);
  const b = modelBroker({ policies: () => ({ policies: [policy("groq")], candidates: [] }), transports: new Map(), pool: new ModelPool(new DatabaseSync(":memory:")), speech, now: () => 1_800_000_000_000 });
  const hear = () => b.transcribe({ provider: "groq", mime: "audio/wav", audio: "YWJj" });
  const full = (after?: string) => () => new Response("{}", { status: 429, ...(after ? { headers: { "retry-after": after } } : {}) });
  answer = full("4");
  for (let i = 0; i < 200; i++) assert.deepEqual(await hear(), { status: 429, body: { error: "busy", retryAfterMs: 4000 } });
  answer = full("7000");
  assert.deepEqual(await hear(), { status: 429, body: { error: "provider" } });
  answer = full();
  assert.deepEqual(await hear(), { status: 429, body: { error: "provider" } });
  answer = () => Response.json({ text: "hello" });
  for (let i = 0; i < 90; i++) assert.equal((await hear()).status, 200, `recording ${i + 1}`);
  assert.equal((await hear()).status, 429);
});
