// The public number's own voice (ADR-0531, E-2960): Google's free text-to-speech through the broker's Gemini key, for voice
// notes and calls, where there was no voice at all without a Cloudflare token. Stub fetch and a scripted model: no network.
// The shape of Google's answer is the one its API gave on 2026-12-31 (one live request with the line's own key).
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { modelBroker, ModelPool, speakTransports } from "../../src/billing/model-broker.ts";
import { brokerSpeech } from "../../src/billing/model-broker-client.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import type { ProviderPolicy } from "../../src/public/model-gate.ts";
import { geminiSpeak } from "../../src/voice/gemini-tts.ts";
import { setup, alice, until, wav } from "./public-line-helper.ts";

const KEY = "AIza-test-key-0123456789";
const answer = (audio: Buffer, mime = "audio/wav") => Response.json({ id: "v1_x", status: "completed", steps: [{ type: "model_output", content: [{ type: "audio", mime_type: mime, data: audio.toString("base64") }] }], model: "gemini-3.8-flash-lite-tts" });

test("one sentence goes to Google's fixed address with the key in a header only, and the WAV comes back", async () => {
  const seen: { url: string; headers: Headers; body: any; redirect?: string }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => { seen.push({ url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)), redirect: init.redirect as string }); return answer(wav("hello")); }) as unknown as typeof fetch;
  const r = await geminiSpeak({ apiKey: KEY, fetch: fetchFn }, "  Your reminder   is set.  ", AbortSignal.timeout(5_000));
  assert.equal(r.mime, "audio/wav");
  assert.equal(r.audio.subarray(0, 4).toString("latin1"), "RIFF");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.url, "https://generativelanguage.googleapis.com/v1beta/interactions");
  assert.equal(seen[0]!.headers.get("x-goog-api-key"), KEY);
  assert.ok(!seen[0]!.url.includes(KEY) && !JSON.stringify(seen[0]!.body).includes(KEY), "the key is in no address and no body");
  assert.equal(seen[0]!.redirect, "error");
  assert.deepEqual(seen[0]!.body, { model: "gemini-3.8-flash-lite-tts", input: [{ type: "user_input", content: [{ type: "text", text: "Your reminder is set." }] }], response_format: { type: "audio" }, generation_config: { speech_config: [{ voice: "Kore" }] } });
});

test("what is no sound is refused, and a limit is passed on with its wait, never with the key", async () => {
  const say = (res: Response) => geminiSpeak({ apiKey: KEY, fetch: (async () => res) as unknown as typeof fetch }, "Hi there", AbortSignal.timeout(5_000));
  await assert.rejects(say(answer(Buffer.from("<html>not a sound</html>".repeat(20)))), (e: unknown) => e instanceof ProviderFailure && e.status === 502);
  await assert.rejects(say(Response.json({ id: "x", status: "completed", steps: [] })), (e: unknown) => e instanceof ProviderFailure && e.status === 502);
  await assert.rejects(say(new Response(JSON.stringify({ error: { message: `quota for key ${KEY}` } }), { status: 429, headers: { "retry-after": "30" } })),
    (e: unknown) => e instanceof ProviderFailure && e.status === 429 && e.retryAfterMs === 30_000 && !e.message.includes(KEY));
  await assert.rejects(geminiSpeak({ apiKey: KEY, fetch: (async () => { throw new Error("must not be asked"); }) as unknown as typeof fetch }, "   ", AbortSignal.timeout(1_000)), /nothing to say/);
  await assert.rejects(geminiSpeak({ apiKey: KEY, model: "gemini-evil" as never, fetch: (async () => { throw new Error("must not be asked"); }) as unknown as typeof fetch }, "Hi", AbortSignal.timeout(1_000)), /model/);
});

test("the broker speaks with Google's voice when it holds a Gemini key, unless the owner switched that voice off", () => {
  assert.equal(speakTransports({}).size, 0);
  assert.deepEqual([...speakTransports({ IMPEX_BROKER_GEMINI_API_KEY: KEY }).keys()], ["gemini"]);
  assert.equal(speakTransports({ IMPEX_BROKER_GEMINI_API_KEY: KEY, IMPEX_BROKER_GEMINI_VOICE: "off" }).size, 0);
  assert.equal(speakTransports({ IMPEX_BROKER_GEMINI_API_KEY: KEY, IMPEX_BROKER_GEMINI_VOICE: "no such voice!" }).size, 0, "a name that is no voice is not sent");
  assert.ok(speakTransports({ IMPEX_BROKER_GEMINI_API_KEY: KEY, IMPEX_BROKER_GEMINI_VOICE: "Puck" }).has("gemini"));
});

test("through the broker: Google's terms are checked, a private account is refused, the sound comes back", async () => {
  const policies: ProviderPolicy[] = [{ provider: "gemini", endUsers: "allowed", trainsOnPrompts: true, pool: { requestsPerDay: 820, tokensPerDay: 1_000_000 } }];
  const said: string[] = [];
  const speak = speakTransports({ IMPEX_BROKER_GEMINI_API_KEY: KEY }, (async (_u: string, init: RequestInit) => { said.push(JSON.parse(String(init.body)).input[0].content[0].text); return answer(wav("x")); }) as unknown as typeof fetch);
  const b = modelBroker({ policies: () => ({ policies, candidates: [] }), transports: new Map(), pool: new ModelPool(new DatabaseSync(":memory:")), speak });
  const ok = await b.synthesize({ provider: "gemini", text: "Hello there." });
  assert.equal(ok.status, 200);
  assert.equal((ok.body as { mime: string }).mime, "audio/wav");
  assert.deepEqual(said, ["Hello there."]);
  assert.equal((await b.synthesize({ provider: "gemini", text: "Hello.", private: true })).status, 403, "Google's free tier may keep what it is sent");
  assert.equal(said.length, 1);
});

test("the line's client asks the provider it is told to, and the first one by itself", async () => {
  const sent: any[] = [];
  const s = brokerSpeech({ url: "http://broker.test", fetch: (async (_u: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return Response.json({ audio: wav().toString("base64"), mime: "audio/wav" }); }) as unknown as typeof fetch });
  assert.deepEqual(s.speakProviders, ["cloudflare", "gemini"]);
  await s.synthesize!("Hi", undefined, { provider: "gemini" });
  await s.synthesize!("Hi");
  assert.deepEqual(sent.map((x) => x.provider), ["gemini", "cloudflare"]);
});

test("a line whose provider file allows Google and no Cloudflare has a voice: \"answer with a voice note\" sends one", async (t) => {
  const asked: string[] = [];
  const s = await setup(t, () => ({ text: "The capital of Peru is Lima." }), {
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }, { provider: "gemini", endUsers: "allowed", trainsOnPrompts: true, pool: { requestsPerDay: 820, tokensPerDay: 10_000_000 } }],
    speech: { speakProviders: ["cloudflare", "gemini"], synthesize: async (_text, _signal, o) => { asked.push(o?.provider ?? "none"); return { audio: wav("said"), mime: "audio/wav" }; } },
  });
  const account = await s.pair(alice);
  assert.deepEqual(s.platform.chat.callAbilities(account), { listen: true, speak: true });
  assert.match((await s.say(alice, "HELP")).join("\n"), /Answer with a voice note/);
  s.sent.length = 0;
  await s.text(alice, "whats the capital of peru? answer with a voice note");
  await until(() => s.sent.some((m) => m.type === "voice"), "the voice note");
  assert.deepEqual(asked, ["gemini"], "only the provider the owner's file allows is asked");
  assert.equal(s.uploads.at(-1)!.name, "IMPEX.m4a");
  assert.ok(!s.sent.some((m) => /can't make voice notes/.test(m.text)));
});

test("without any allowed voice the line says so and writes, as before", async (t) => {
  const s = await setup(t, () => ({ text: "Lima." }), {
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    speech: { speakProviders: ["cloudflare", "gemini"], synthesize: async () => { throw new Error("must not be asked"); } },
  });
  const account = await s.pair(alice);
  assert.equal(s.platform.chat.callAbilities(account).speak, false);
  assert.doesNotMatch((await s.say(alice, "HELP")).join("\n"), /to hear me/);
});

test("when the first voice fails the next allowed one speaks", async (t) => {
  const asked: string[] = [];
  const s = await setup(t, () => ({ text: "Lima." }), {
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }, { provider: "cloudflare", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }, { provider: "gemini", endUsers: "allowed", trainsOnPrompts: true, pool: { requestsPerDay: 820, tokensPerDay: 10_000_000 } }],
    speech: { speakProviders: ["cloudflare", "gemini"], synthesize: async (_t, _s, o) => { asked.push(o?.provider ?? "none"); if (o?.provider === "cloudflare") throw new Error("speech broker: not-connected"); return { audio: wav("said"), mime: "audio/wav" }; } },
  });
  const account = await s.pair(alice);
  const r = await s.platform.chat.speak(account, "Hello.");
  assert.ok("audio" in r);
  assert.deepEqual(asked, ["cloudflare", "gemini"]);
});
