// The model broker carries pictures (to models that can see) and voice notes (to an allowed speech engine) for the
// public service (ADR-0170). Mocked transports and a stub fetch; no network.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { brokerSpeech, toBrokerRequest } from "../../src/billing/model-broker-client.ts";
import { modelBroker, ModelPool, speechTransports, type SpeechTransport } from "../../src/billing/model-broker.ts";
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
    const form = init!.body as FormData;
    seen.push({ url: String(url), auth: new Headers(init!.headers).get("authorization"), model: form.get("model") });
    return new Response(JSON.stringify({ text: "hi" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const t = speechTransports({ IMPEX_BROKER_GROQ_API_KEY: "test-key" }, stub).get("groq")!;
  assert.equal(await t(Buffer.from("x"), "audio/ogg", AbortSignal.timeout(1000)), "hi");
  assert.deepEqual(seen, [{ url: "https://api.groq.com/openai/v1/audio/transcriptions", auth: "Bearer test-key", model: "whisper-large-v3" }]);
  assert.equal(speechTransports({}).size, 0);
  const sent: unknown[] = [];
  const client = brokerSpeech({ fetch: (async (_u: unknown, init?: RequestInit) => { sent.push(JSON.parse(String(init!.body))); return new Response(JSON.stringify({ text: "words" }), { status: 200 }); }) as typeof fetch });
  assert.equal(await client.transcribe(Buffer.from("abc"), "audio/mp4", undefined, { private: true }), "words");
  assert.deepEqual(sent, [{ provider: "groq", mime: "audio/mp4", audio: "YWJj", private: true }]);
  const refusing = brokerSpeech({ fetch: (async () => new Response(JSON.stringify({ error: "refused" }), { status: 403 })) as typeof fetch });
  await assert.rejects(refusing.transcribe(Buffer.from("a"), "audio/mp4"), /refused/);
});
