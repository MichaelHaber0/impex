// The call page's server side (ADR-0176) and free Cloudflare speech. Mocked: stub fetch, scripted provider and speech
// engines, an in-memory broker pool. Nothing here reaches a network; the live round trip is `npm run voice:smoke`.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { brokerSpeech } from "../../src/billing/model-broker-client.ts";
import { modelBroker, ModelPool, speakTransports, type SpeakTransport } from "../../src/billing/model-broker.ts";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { PublicAssistant } from "../../src/public/assistant.ts";
// @ts-expect-error plain browser module
import { encodeWav } from "../../src/public/web/call-vad.js";
import type { Speech } from "../../src/public/media.ts";
import type { ProviderPolicy } from "../../src/public/model-gate.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { publicServer } from "../../src/public/server.ts";
import { chunk, cloudflareSpeak, neurons } from "../../src/voice/cloudflare-tts.ts";
import { createVoice } from "../../src/voice/voice.ts";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const policy = (provider: string, o: Partial<ProviderPolicy> = {}): ProviderPolicy => ({ provider, endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 100, tokensPerDay: 100_000 }, ...o });
const MP3 = Buffer.alloc(600, 7);

// ---- Cloudflare speech client ----
test("Cloudflare speech: Aura answers bytes, MeloTTS answers JSON, and the request names a fixed host and model", async () => {
  const seen: { url: string; body: any; auth: string | null }[] = [];
  const stub = (kind: "bytes" | "json") => (async (url: string, init: RequestInit) => {
    seen.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") });
    return kind === "bytes" ? new Response(MP3, { headers: { "content-type": "audio/mpeg" } }) : Response.json({ result: { audio: MP3.toString("base64") } });
  }) as unknown as typeof fetch;
  const aura = await cloudflareSpeak({ accountId: ACCOUNT, apiToken: "tok", fetch: stub("bytes") }, "Hello   there.", AbortSignal.timeout(1000));
  assert.equal(aura.audio.length, 600);
  assert.equal(seen[0]!.url, `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/run/@cf/deepgram/aura-1`);
  assert.deepEqual(seen[0]!.body, { text: "Hello there.", speaker: "asteria", encoding: "mp3" });
  assert.equal(seen[0]!.auth, "Bearer tok");
  const melo = await cloudflareSpeak({ accountId: ACCOUNT, apiToken: "tok", model: "@cf/myshell-ai/melotts", fetch: stub("json") }, "Hi", AbortSignal.timeout(1000));
  assert.equal(melo.audio.length, 600);
  assert.deepEqual(seen[1]!.body, { prompt: "Hi", lang: "en" });
  await assert.rejects(cloudflareSpeak({ accountId: "../evil", apiToken: "t", fetch: stub("bytes") }, "x", AbortSignal.timeout(1000)), /bad account id/);
  await assert.rejects(cloudflareSpeak({ accountId: ACCOUNT, apiToken: "t", speaker: "x/../y", fetch: stub("bytes") }, "x", AbortSignal.timeout(1000)), /bad speaker/);
  await assert.rejects(cloudflareSpeak({ accountId: ACCOUNT, apiToken: "t", fetch: (async () => new Response("no", { status: 429 })) as typeof fetch }, "x", AbortSignal.timeout(1000)), (e: any) => e.status === 429);
});
test("neuron costs follow Cloudflare's price table", () => {
  assert.equal(neurons("@cf/deepgram/aura-1", 1000), 1364);
  assert.equal(neurons("@cf/deepgram/aura-2-en", 1000), 2728);
  assert.equal(neurons("@cf/myshell-ai/melotts", 840), 19);
});

// ---- Broker ----
function broker(o: { speak?: Map<string, SpeakTransport>; policies?: ProviderPolicy[] } = {}) {
  return modelBroker({
    policies: () => ({ policies: o.policies ?? [policy("cloudflare")], candidates: [] }),
    transports: new Map(), pool: new ModelPool(new DatabaseSync(":memory:")), ...(o.speak ? { speak: o.speak } : {}),
  });
}
const voice = (cost = 1000): Map<string, SpeakTransport> => new Map([["cloudflare", { cost: () => cost, say: async () => ({ audio: MP3, mime: "audio/mpeg" }) }]]);
const say = (o: Record<string, unknown> = {}) => ({ provider: "cloudflare", text: "Hello there.", ...o });

test("broker speech: only a reviewed provider, never a training one for a private account, and nothing in a request picks a host or voice", async () => {
  const b = broker({ speak: voice() });
  const r = await b.synthesize(say());
  assert.equal(r.status, 200);
  assert.equal(r.status === 200 && Buffer.from(r.body.audio, "base64").length, 600);
  assert.equal((await broker({ speak: voice(), policies: [policy("cloudflare", { endUsers: "unreviewed" })] }).synthesize(say())).status, 403);
  const trains = broker({ speak: voice(), policies: [policy("cloudflare", { trainsOnPrompts: true })] });
  assert.equal((await trains.synthesize(say())).status, 200);
  assert.equal((await trains.synthesize(say({ private: true }))).status, 403);
  assert.equal((await broker().synthesize(say())).status, 503, "no speech voice connected");
  assert.equal((await b.synthesize(say({ voice: "zeus" }))).status, 400);
  assert.equal((await b.synthesize(say({ url: "https://evil.example" }))).status, 400);
  assert.equal((await b.synthesize(say({ text: "x".repeat(401) }))).status, 400);
});
test("broker speech cannot use up the day's chat allowance: it stops at its 40 percent share", async () => {
  // Pool 100,000 tokens, the broker's safety margin applies on top; each sentence costs 10,000.
  const b = broker({ speak: voice(10_000) });
  let ok = 0, last = 0;
  for (let i = 0; i < 20; i++) { const r = await b.synthesize(say()); last = r.status; if (r.status === 200) ok++; else break; }
  assert.ok(ok >= 2 && ok <= 4, `speech got ${ok} sentences`);
  assert.equal(last, 429);
  const left = b.usage();
  assert.ok((left as any)["cloudflare"]?.tokens === undefined || (left as any)["cloudflare"].tokens <= 40_000, "the shared pool keeps the rest for chat");
});
test("broker speech transport exists only with the broker's own Cloudflare key and account", () => {
  assert.equal(speakTransports({}).size, 0);
  assert.equal(speakTransports({ IMPEX_BROKER_CLOUDFLARE_API_TOKEN: "t" }).size, 0);
  const t = speakTransports({ IMPEX_BROKER_CLOUDFLARE_API_TOKEN: "t", IMPEX_BROKER_CLOUDFLARE_ACCOUNT_ID: ACCOUNT });
  assert.equal(t.get("cloudflare")!.cost(1000), 13_640);
  assert.equal(speakTransports({ IMPEX_BROKER_CLOUDFLARE_API_TOKEN: "t", IMPEX_BROKER_CLOUDFLARE_ACCOUNT_ID: ACCOUNT, IMPEX_BROKER_TTS_MODEL: "@cf/evil/model" }).size, 0, "a model outside the known list is not used");
});
test("the public side's broker client speaks through the broker and refuses what it refuses", async () => {
  let sent: any;
  const ok = brokerSpeech({ url: "http://broker.test", fetch: (async (_u: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return Response.json({ audio: MP3.toString("base64"), mime: "audio/mpeg" }); }) as unknown as typeof fetch });
  assert.equal((await ok.synthesize!("Hi", undefined, { private: true })).audio.length, 600);
  assert.deepEqual(sent, { provider: "cloudflare", text: "Hi", private: true });
  const no = brokerSpeech({ url: "http://broker.test", fetch: (async () => Response.json({ error: "refused" }, { status: 403 })) as unknown as typeof fetch });
  await assert.rejects(no.synthesize!("Hi"), /refused/);
});

// ---- The call routes ----
async function setup(t: TestContext, o: { speech?: Speech; trains?: boolean; reply?: (req: AdapterRequest) => string | { tool: string; input: object } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "impex-call-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const codes: { email: string; code: string }[] = [];
  const requests: AdapterRequest[] = [];
  const platform = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12,
    policies: [policy("fake", { pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }), policy("groq", { trainsOnPrompts: o.trains ?? false }), policy("cloudflare")],
    candidates: [{ provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 64_000, tools: true }],
    sendCode: async (email, code) => { codes.push({ email, code }); return true; },
    ...(o.speech ? { speech: o.speech } : {}),
    providers: () => ({ async complete(req) { requests.push(structuredClone(req)); const a = o.reply ? o.reply(req) : "It is sunny. **Bring** a hat, see https://x.example/w."; return { ...(typeof a === "string" ? { text: a } : { text: "", toolCalls: [{ id: `c${requests.length}`, name: a.tool, input: a.input }] }), model: "m", stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null }; } }),
  });
  const { server } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin: "https://public.example", platform: platform.api, trustProxy: true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise<void>((r) => server.close(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); r(); })));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const origin = "https://public.example";
  const post = async (path: string, body: unknown, cookie = "") => {
    const res = await fetch(`${base}${path}`, { method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, type, set: res.headers.getSetCookie().map((c) => c.split(";")[0]!), body: type.includes("json") ? await res.json() as any : Buffer.from(await res.arrayBuffer()) };
  };
  const turn = async (cookie: string, conv: string, wav: Buffer | ArrayBuffer, q = "") => {
    const res = await fetch(`${base}/api/call/turn?c=${conv}${q}`, { method: "POST", headers: { origin, cookie, "content-type": "audio/wav" }, body: wav as never });
    return { status: res.status, body: await res.json() as any };
  };
  const r0 = await post("/api/register", { email: "ada@example.test", password: "a strong password", consent: true });
  const v = await post("/api/register/verify", { email: "ada@example.test", code: codes.at(-1)!.code }, r0.set.find((c) => c.startsWith("__Host-impex-code="))!);
  const cookie = v.set.find((c) => c.startsWith("__Host-impex="))!;
  const [conv] = (await post("/api/conversations/list", {}, cookie)).body;
  return { post, turn, cookie, conv: conv.id as string, requests, base, platform, accounts };
}
const WAV = () => Buffer.from(encodeWav(new Float32Array(16000).fill(0.1)));
const listener = (text = "what is the weather", extra: Partial<Speech> = {}): Speech => ({ provider: "groq", speakProvider: "cloudflare", async transcribe() { return text; }, async synthesize(t) { return { audio: MP3, mime: "audio/mpeg" }; }, ...extra });

test("a spoken turn: the words are written down, answered in call style, saved like a typed message, and the reply is plain speech", async (t) => {
  const s = await setup(t, { speech: listener() });
  const r = await s.turn(s.cookie, s.conv, WAV());
  assert.equal(r.status, 200);
  assert.equal(r.body.heard, "what is the weather");
  assert.equal(r.body.reply, "It is sunny. Bring a hat, see a link.");
  assert.ok(typeof r.body.listenMs === "number" && typeof r.body.thinkMs === "number");
  const asked = JSON.stringify(s.requests[0]!.messages);
  assert.match(asked, /live voice call/);
  assert.match(asked, /what is the weather/);
  const saved = (await s.post("/api/messages", { id: s.conv }, s.cookie)).body as { role: string; text: string }[];
  assert.deepEqual(saved.map((m) => m.role), ["user", "assistant"]);
  assert.equal(saved[0]!.text, "what is the weather");
});
test("what is to be read or pasted is not read out: it is in the chat", async (t) => {
  // No signer here, so the shortcut comes as the words for Apple's own builder (ADR-0384).
  const s = await setup(t, { speech: listener("make me a shortcut that says hello"), reply: (req) => (req.messages.at(-1)!.role === "tool" ? "Done, the words are in our chat."
    : { tool: "make_shortcut", input: { name: "Say Hello", description: "Says hello to you.", steps: [{ do: "speak", text: "Hello!" }] } }) });
  const r = await s.turn(s.cookie, s.conv, WAV());
  assert.equal(r.body.reply, "Done, the words are in our chat.");
  const saved = (await s.post("/api/messages", { id: s.conv }, s.cookie)).body as { text: string }[];
  assert.match(saved.at(-1)!.text, /^Done, the words are in our chat\.\nSay Hello: Says hello to you\.[\s\S]*```copy\nMake a shortcut named "Say Hello"/);
  assert.doesNotMatch(saved.at(-1)!.text, /\[text\]/);
});
test("silence and Whisper's invented 'Thank you' never reach the model", async (t) => {
  const s = await setup(t, { speech: listener("Thank you.") });
  const r = await s.turn(s.cookie, s.conv, WAV());
  assert.equal(r.status, 200);
  assert.equal(r.body.heard, "");
  assert.equal(r.body.limited, "silence");
  assert.equal(s.requests.length, 0);
});
test("audio must be a plain 16-bit mono WAV of a sane length; nothing else is opened", async (t) => {
  const s = await setup(t, { speech: listener() });
  assert.equal((await s.turn(s.cookie, s.conv, Buffer.from("not audio at all, definitely not riff"))).status, 400);
  assert.equal((await s.turn(s.cookie, s.conv, Buffer.from(encodeWav(new Float32Array(16000 * 26))))).status, 413);
  const res = await fetch(`${s.base}/api/call/turn?c=${s.conv}`, { method: "POST", headers: { origin: "https://public.example", cookie: s.cookie, "content-type": "audio/webm" }, body: WAV() });
  assert.equal(res.status, 415);
  const bad = await fetch(`${s.base}/api/call/turn?c=not-a-uuid`, { method: "POST", headers: { origin: "https://public.example", cookie: s.cookie, "content-type": "audio/wav" }, body: WAV() });
  assert.equal(bad.status, 400);
  assert.equal(s.requests.length, 0);
});
test("calling needs a signed-in account, and one account cannot speak into another's conversation", async (t) => {
  const s = await setup(t, { speech: listener() });
  assert.equal((await s.turn("", s.conv, WAV())).status, 401);
  const other = await s.turn(s.cookie, "123e4567-e89b-42d3-a456-426614174000", WAV());
  assert.equal(other.status, 200);
  assert.equal(other.body.limited, "not-found");
  assert.equal(s.requests.length, 0);
});
test("a private call goes only to speech providers that do not train, and says so plainly otherwise", async (t) => {
  const s = await setup(t, { speech: listener(), trains: true });
  const open = await s.turn(s.cookie, s.conv, WAV());
  assert.equal(open.body.heard, "what is the weather");
  const priv = await s.turn(s.cookie, s.conv, WAV(), "&p=1");
  assert.equal(priv.status, 200);
  assert.equal(priv.body.heard, "");
  assert.equal(priv.body.limited, "no-speech");
  assert.match(priv.body.note, /can't listen/);
  const cfg = await s.post("/api/call/config", {}, s.cookie);
  assert.equal(cfg.body.listen, true);
});
test("without a speech engine the page is told, and the server voice is off", async (t) => {
  const s = await setup(t);
  const cfg = await s.post("/api/call/config", {}, s.cookie);
  assert.equal(cfg.body.listen, false);
  assert.equal(cfg.body.serverVoice, false);
  assert.match(cfg.body.notice, /no recording is kept/);
  assert.equal((await s.post("/api/call/speak", { text: "Hello" }, s.cookie)).body.limited, "no-voice");
});
test("the server voice answers audio, counts against a daily allowance, and falls back quietly when the engine fails", async (t) => {
  let n = 0;
  const s = await setup(t, { speech: listener("hi", { async synthesize() { if (++n === 2) throw new Error("rest"); return { audio: MP3, mime: "audio/mpeg" }; } }) });
  const a = await s.post("/api/call/speak", { text: "Hello there." }, s.cookie);
  assert.equal(a.status, 200);
  assert.equal(a.type, "audio/mpeg");
  assert.equal((a.body as Buffer).length, 600);
  const b = await s.post("/api/call/speak", { text: "Again." }, s.cookie);
  assert.equal(b.body.limited, "voice-busy");
  assert.equal((await s.post("/api/call/speak", { text: "x".repeat(401) }, s.cookie)).status, 400);
  assert.equal((await s.post("/api/call/speak", { text: "ok" })).status, 401);
});
test("a day's spoken turns are limited per account", async (t) => {
  const s = await setup(t, { speech: listener() });
  // Make the per-minute limiter irrelevant: spend the daily allowance directly.
  const account = s.accounts.sessionAccount(s.cookie.split("=")[1]!, Date.now())!;
  for (let i = 0; i < 150; i++) assert.ok(s.platform.chat["budget"].take(account, "call_listen", 150));
  const r = await s.turn(s.cookie, s.conv, WAV());
  assert.equal(r.body.limited, "user-limit");
  assert.match(r.body.note, /spoken turns/);
});
test("the app page may use the microphone; every other page may not", async (t) => {
  const s = await setup(t);
  const app = await fetch(`${s.base}/app`);
  assert.match(app.headers.get("permissions-policy")!, /microphone=\(self\)/);
  assert.match(await app.text(), /id="call-start"/);
  const home = await fetch(`${s.base}/`);
  assert.match(home.headers.get("permissions-policy")!, /microphone=\(\)/);
  for (const f of ["/call.js", "/call-vad.js", "/call-worklet.js"]) assert.equal((await fetch(`${s.base}${f}`)).status, 200, f);
  assert.match(app.headers.get("content-security-policy")!, /script-src 'self'/);
});

// ---- Owner's spoken replies (iMessage voice notes, Telegram, the window) ----
const logger = { redact: (x: string) => x, info() {}, warn() {}, error() {} } as never;
test("long replies are cut at sentence ends into pieces a request can carry", () => {
  const text = "One sentence is here. ".repeat(60);
  const parts = chunk(text);
  assert.ok(parts.length > 2 && parts.every((p) => p.length <= 380));
  assert.equal(parts.join(" "), text.trim());
  assert.deepEqual(chunk("short"), ["short"]);
});
test("the owner's voice uses free Cloudflare speech after Piper, rests when Cloudflare says no, and keeps its share of the day's Neurons", async () => {
  const urls: string[] = [];
  let mode: "ok" | "limit" = "ok";
  const f = (async (url: string) => { urls.push(url); return mode === "ok" ? new Response(MP3, { headers: { "content-type": "audio/mpeg" } }) : new Response("no", { status: 429 }); }) as unknown as typeof fetch;
  const v = createVoice({ cloudflare: { accountId: ACCOUNT, apiToken: "t" }, groqApiKey: "g", sttModel: "w", ttsModel: "m", ttsVoice: "troy", logger, fetch: f });
  assert.equal(v.speechEngine(), "cloudflare");
  const a = await v.speak("Hello there, this is a test.");
  assert.equal(a.mime, "audio/mpeg");
  assert.match(urls[0]!, /ai\/run\/@cf\/deepgram\/aura-1$/);
  // Over its share of the day: the next engine (Groq) is asked instead, never Cloudflare.
  urls.length = 0;
  mode = "ok";
  for (let i = 0; i < 9; i++) await v.speak("x".repeat(380)).catch(() => {});
  assert.ok(urls.filter((u) => u.includes("cloudflare")).length <= 6, "at most about 3,000 Neurons (518 for each 380-character piece)");
  assert.ok(urls.some((u) => u.includes("groq")), "the rest went to the next engine");
  const piper = createVoice({ piper: { exe: "p", model: "m" }, cloudflare: { accountId: ACCOUNT, apiToken: "t" }, sttModel: "w", ttsModel: "m", ttsVoice: "troy", logger });
  assert.equal(piper.speechEngine(), "piper", "the local voice still comes first");
  const down = createVoice({ cloudflare: { accountId: ACCOUNT, apiToken: "t" }, groqApiKey: "g", sttModel: "w", ttsModel: "m", ttsVoice: "troy", logger, fetch: (async (url: string) => String(url).includes("cloudflare") ? new Response("no", { status: 429 }) : new Response(MP3)) as unknown as typeof fetch });
  await down.speak("Hello there.");
  assert.equal(down.speechEngine(), "groq", "after a refusal Cloudflare rests and the next engine speaks");
});
