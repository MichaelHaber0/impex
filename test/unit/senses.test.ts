// Voice, vision, screen reading, the everyday knowledge tools and the third model provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../src/config/index.ts";
import { withoutPictures } from "../../src/brain/agent.ts";
import { AnthropicProvider } from "../../src/models/providers/anthropic.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { OpenAiCompatProvider, toWire } from "../../src/models/providers/openai-compat.ts";
import { IMAGE_OMITTED, withoutImages } from "../../src/models/router.ts";
import type { CatalogEntry, ChatMessage, ImagePart } from "../../src/models/types.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { findFilesIn, pcTools, type PcExecResult } from "../../src/tools/builtin/pc.ts";
import { renderScreen, screenActScript, screenReadScript } from "../../src/tools/builtin/screen.ts";
import { groupsFor } from "../../src/brain/intent.ts";
import { parseFeed, worldTools } from "../../src/tools/builtin/world.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { createVoice, isPhantom, VoiceError } from "../../src/voice/voice.ts";
import { runTelegramBot, type TelegramApi, type TgUpdate } from "../../src/telegram/bot.ts";
import { FAKE_GROQ_KEY, testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-senses-"));
const logger = () => createLogger({ file: path.join(tmp(), "log.jsonl"), level: "info", secrets: ["gsk_VOICEKEY"] });
const signal = new AbortController().signal;
const PIC: ImagePart = { mediaType: "image/png", data: "aGVsbG8gd29ybGQ=" };
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });

// ---- voice (ADR-0022)

test("speech-to-text posts the recording to Whisper and drops what Whisper invents for silence", async () => {
  const seen: Array<{ url: string; auth: string; form: FormData }> = [];
  let answer = " Impex, what is the weather tomorrow?";
  const voice = createVoice({
    groqApiKey: "gsk_VOICEKEY", sttModel: "whisper-large-v3-turbo", ttsModel: "tts", ttsVoice: "troy", logger: logger(),
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url, auth: (init.headers as Record<string, string>).authorization!, form: init.body as FormData });
      return json({ text: answer });
    }) as typeof fetch,
  });
  assert.equal(voice.canTranscribe(), true);
  assert.equal(await voice.transcribe(Buffer.from("audio-bytes"), "audio/webm;codecs=opus"), "Impex, what is the weather tomorrow?");
  assert.equal(seen[0]!.url, "https://api.groq.com/openai/v1/audio/transcriptions");
  assert.equal(seen[0]!.auth, "Bearer gsk_VOICEKEY");
  assert.equal(seen[0]!.form.get("model"), "whisper-large-v3-turbo");
  assert.equal((seen[0]!.form.get("file") as File).name, "speech.webm");
  answer = " Thank you.";
  assert.equal(await voice.transcribe(Buffer.from("silence"), "audio/webm"), "");
  assert.equal(await voice.transcribe(Buffer.alloc(0), "audio/webm"), "");
  assert.equal(seen.length, 2); // an empty recording is not sent at all
  for (const phantom of ["Thank you.", "you", "Thanks for watching!", "...", "Subtitles by the Amara.org community"]) assert.equal(isPhantom(phantom), true, phantom);
  assert.equal(isPhantom("Thank you, now open the report"), false);
});

test("speech: ElevenLabs when a voice is set, else Groq; a model whose terms are not accepted is remembered", async () => {
  const calls: string[] = [];
  const eleven = createVoice({
    groqApiKey: "gsk_VOICEKEY", elevenLabsApiKey: "el-key", elevenLabsVoiceId: "voice123", sttModel: "s", ttsModel: "t", ttsVoice: "troy", logger: logger(),
    fetch: (async (url: string) => { calls.push(url); return new Response(Buffer.from("mp3"), { status: 200 }); }) as typeof fetch,
  });
  assert.equal(eleven.speechEngine(), "elevenlabs");
  assert.deepEqual(await eleven.speak("Good evening."), { audio: Buffer.from("mp3"), mime: "audio/mpeg" });
  assert.equal(calls[0], "https://api.elevenlabs.io/v1/text-to-speech/voice123");

  const groq = createVoice({
    groqApiKey: "gsk_VOICEKEY", sttModel: "s", ttsModel: "canopylabs/orpheus-v1-english", ttsVoice: "troy", logger: logger(),
    fetch: (async () => json({ error: { message: "The model requires terms acceptance for key gsk_VOICEKEY", code: "model_terms_required" } }, 400)) as typeof fetch,
  });
  assert.equal(groq.speechEngine(), "groq");
  await assert.rejects(groq.speak("hello"), (e: unknown) => e instanceof VoiceError && /Speech failed: .*\[REDACTED\]/.test(e.message));
  assert.equal(groq.speechEngine(), undefined); // the window falls back to its own voice from now on
  assert.match(groq.speechProblem() ?? "", /terms have not been accepted/);
  const none = createVoice({ sttModel: "s", ttsModel: "t", ttsVoice: "v", logger: logger() });
  assert.equal(none.canTranscribe(), false);
  await assert.rejects(none.transcribe(Buffer.from("x"), "audio/webm"), /needs a local Whisper endpoint or GROQ_API_KEY/);
});

test("local transcription sends audio to the configured loopback endpoint without cloud credentials", async () => {
  const url = "http://127.0.0.1:8178/inference";
  assert.throws(() => loadConfig({ GROQ_API_KEY: "key", IMPEX_LOCAL_STT_URL: "https://remote.test/inference" }), /loopback transcription/);
  const voice = createVoice({
    localStt: { url, model: "whisper-large-v3-turbo" }, groqApiKey: "gsk_VOICEKEY", sttModel: "s", ttsModel: "t", ttsVoice: "v", logger: logger(),
    fetch: (async (request: string, init: RequestInit) => {
      assert.equal(request, url);
      assert.equal(init.headers, undefined);
      assert.equal(init.redirect, "error");
      assert.equal((init.body as FormData).get("model"), "whisper-large-v3-turbo");
      return json({ text: "Local transcription is working." });
    }) as typeof fetch,
  });
  assert.equal(voice.canTranscribe(), true);
  assert.match(await voice.transcribe(Buffer.from("sample"), "audio/wav"), /Local transcription/);
});

test("Telegram: a voice note is transcribed, echoed so a mishearing shows, and answered like a typed message", async () => {
  const { app } = testApp({ gemini: [{ reply: "It will be sunny." }] }, {}, {
    fetch: (async () => json({ text: "What is the weather tomorrow?" })) as typeof fetch,
  });
  const sent: string[] = [];
  const ac = new AbortController();
  const updates: TgUpdate[][] = [[{ update_id: 1, message: { message_id: 1, chat: { id: 111 }, from: { id: 111 }, voice: { file_id: "f1", mime_type: "audio/ogg" } } }]];
  const api: TelegramApi = {
    getUpdates: async () => updates.shift() ?? (await new Promise<TgUpdate[]>((r) => setTimeout(() => r([]), 10))),
    sendMessage: async (_chat, text) => { sent.push(text); if (text === "It will be sunny.") ac.abort(); },
    getFile: async (id) => ({ data: Buffer.from(`audio:${id}`), path: "voice/file_1.oga" }),
  };
  await runTelegramBot(app, { api, allowedChats: new Set([111]), signal: ac.signal, pollTimeoutSec: 0 });
  assert.deepEqual(sent, ["Heard: What is the weather tomorrow?", "It will be sunny."]);
  // and Michael's chat became a way for IMPEX to reach him while the bot ran
  assert.deepEqual(app.notifier.channels(), []);
  assert.equal(FAKE_GROQ_KEY.startsWith("gsk_"), true);
});

// ---- vision (ADR-0023)

test("pictures go only to models that can see; the others are told a picture was there", () => {
  const messages: ChatMessage[] = [{ role: "user", text: "what is this?", images: [PIC] }, { role: "tool", text: "", toolCallId: "1", images: [PIC] }];
  const plain = withoutImages(messages);
  assert.equal(plain[0]!.images, undefined);
  assert.equal(plain[0]!.text, `what is this?\n${IMAGE_OMITTED}`);
  assert.equal(plain[1]!.text, IMAGE_OMITTED);
  assert.equal(messages[0]!.images?.length, 1); // the original is untouched
  assert.equal(withoutPictures(messages)[0]!.images, undefined);
});

test("the router sends a request with pictures to a model that sees first, and strips them for one that does not", async () => {
  const groq = new FakeProvider("groq", [{ fail: { status: 500 } }, { reply: "I cannot see it." }, { reply: "I cannot see it." }]);
  const { app } = testApp({ gemini: [{ reply: "A cat." }] });
  const first = await app.router.complete({ system: "s", messages: [{ role: "user", text: "what is this?", images: [PIC] }], maxTokens: 100, sessionId: "v" });
  assert.equal(first.provider, "gemini");
  assert.equal(app.router.canSee(), true);
  // Groq's own seeing model comes before its blind ones (E-2226); when it fails, a blind one gets the note instead of the picture
  const blind = testApp({ groq: [{ reply: "I cannot see it." }] }, {}, { adapters: [groq] });
  assert.equal(blind.app.router.canSee(), true);
  await blind.app.router.complete({ system: "s", messages: [{ role: "user", text: "what is this?", images: [PIC] }], maxTokens: 100, sessionId: "v" });
  assert.equal(groq.calls[0]!.model.id, "qwen/qwen3.8-27b");
  assert.equal(groq.calls[0]!.messages[0]!.images?.length, 1);
  assert.notEqual(groq.calls[1]!.model.id, "qwen/qwen3.8-27b");
  assert.equal(groq.calls[1]!.messages[0]!.images, undefined);
  assert.match(groq.calls[1]!.messages[0]!.text, /cannot see images/);
});

test("Gemini receives a picture as an image block, in a user turn and inside a tool result", async () => {
  let sent: { messages: Array<{ role: string; content: unknown }> } | undefined;
  const provider = new AnthropicProvider({
    apiKey: "sk-ant-test", effort: "low", timeoutMs: 5000,
    fetch: (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body)) as typeof sent;
      return json({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
    }) as typeof fetch,
  });
  const model: CatalogEntry = { provider: "anthropic", id: "claude-opus-5-5", maxOutputTokens: 100, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, vision: true, pricesCheckedOn: "x" };
  await provider.complete({
    model, system: "s", maxTokens: 50, signal,
    messages: [
      { role: "user", text: "look", images: [PIC] },
      { role: "assistant", text: "", toolCalls: [{ id: "t1", name: "screenshot", input: {} }] },
      { role: "tool", text: "Saved.", toolCallId: "t1", images: [PIC] },
    ],
  });
  const image = { type: "image", source: { type: "base64", media_type: "image/png", data: PIC.data } };
  assert.deepEqual(sent!.messages[0]!.content, [image, { type: "text", text: "look" }]);
  assert.deepEqual(sent!.messages[2]!.content, [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "Saved." }, image] }]);
});

test("a picture Michael attaches is shown to the model for that task and never stored with the conversation", async () => {
  const { app, gemini } = testApp({ gemini: [{ reply: "A receipt for 42 shekels." }, { reply: "As I said, 42." }] });
  const session = app.orchestrator.createSession();
  await app.orchestrator.handle(session, "what does this say?", { images: [PIC] });
  assert.deepEqual(gemini.calls[0]!.messages[0]!.images, [PIC]);
  assert.equal(session.messages[0]!.images, undefined);
  assert.match(session.messages[0]!.text, /A picture was attached here at the time/);
  assert.equal(JSON.stringify(app.sessions.load(session.id)).includes(PIC.data), false);
  await app.orchestrator.handle(session, "how much again?");
  assert.equal(gemini.calls[1]!.messages.some((m) => m.images), false);
});

// ---- the third provider (ADR-0020)

test("config: a custom provider needs an address and a model, and can stand in for both keys", () => {
  const c = loadConfig({ IMPEX_CUSTOM_BASE_URL: "http://localhost:11434/v1", IMPEX_CUSTOM_MODEL: "qwen3:14b", IMPEX_CUSTOM_NAME: "Ollama", IMPEX_CUSTOM_VISION: "on" });
  assert.deepEqual(c.custom, { baseUrl: "http://localhost:11434/v1", model: "qwen3:14b", name: "Ollama", vision: true, priceIn: 0, priceOut: 0, maxOutputTokens: 8192, historyChars: 200_000 });
  assert.throws(() => loadConfig({ IMPEX_CUSTOM_BASE_URL: "http://localhost:11434/v1" }), /IMPEX_CUSTOM_MODEL: required/);
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_CUSTOM_BASE_URL: "ftp://x", IMPEX_CUSTOM_MODEL: "m" }), /IMPEX_CUSTOM_BASE_URL/);
  const sms = loadConfig({ GROQ_API_KEY: "gsk_x", TWILIO_ACCOUNT_SID: "AC" + "0".repeat(32), TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+1 (555) 000-1111", IMPEX_SMS_TO: "+15550002222" });
  assert.deepEqual(sms.sms, { from: "+15550001111", to: "+15550002222" });
  assert.match(loadConfig({ GROQ_API_KEY: "gsk_x", TWILIO_AUTH_TOKEN: "t" }).warnings.join(" "), /SMS not connected/);
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_SMS_TO: "0501234567" }), /IMPEX_SMS_TO/);
  assert.deepEqual(loadConfig({ GROQ_API_KEY: "gsk_x" }).goals, { maxRounds: 100, maxCostUsd: 2, maxHours: 72, sessionMs: 120 * 60_000, pingMs: 6 * 3_600_000, concurrency: 0 });
});

test("OpenAI-compatible wire format: tool calls, tool results, and pictures as image_url parts", () => {
  const wire = toWire("sys", [
    { role: "user", text: "look", images: [PIC] },
    { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "screenshot", input: { a: 1 } }] },
    { role: "tool", text: "Saved.", toolCallId: "c1", images: [PIC] },
    { role: "assistant", text: "A desktop." },
  ]);
  const url = `data:image/png;base64,${PIC.data}`;
  assert.deepEqual(wire[0], { role: "system", content: "sys" });
  assert.deepEqual(wire[1], { role: "user", content: [{ type: "text", text: "look" }, { type: "image_url", image_url: { url } }] });
  assert.deepEqual(wire[2], { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "screenshot", arguments: '{"a":1}' } }] });
  assert.deepEqual(wire[3], { role: "tool", tool_call_id: "c1", content: "Saved." });
  assert.equal(wire[4]!.role, "user"); // a tool result cannot carry a picture there, so it follows
  assert.deepEqual(wire[5], { role: "assistant", content: "A desktop." });
});

const MODEL: CatalogEntry = { provider: "custom", id: "my-model", maxOutputTokens: 4096, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "x" };

test("the custom provider calls /chat/completions and reads text, tool calls and token counts", async () => {
  let seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
  const p = new OpenAiCompatProvider({
    baseUrl: "https://llm.test/v1/", apiKey: "k-123",
    fetch: (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Record<string, unknown> };
      return json({
        model: "my-model-0914",
        choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "", function: { name: "get_datetime", arguments: { timezone: "UTC" } } }, { id: "b", function: { name: "calc", arguments: "{bad" } }] } }],
        usage: { prompt_tokens: 120, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 100 } },
      });
    }) as typeof fetch,
  });
  const r = await p.complete({ model: MODEL, system: "sys", messages: [{ role: "user", text: "hi" }], maxTokens: 500, signal, tools: [{ name: "get_datetime", description: "d", inputSchema: { type: "object" } }] });
  assert.equal(seen!.url, "https://llm.test/v1/chat/completions");
  assert.equal(seen!.headers.authorization, "Bearer k-123");
  assert.equal(seen!.body.max_tokens, 500);
  assert.equal(r.stopReason, "tool_use");
  assert.equal(r.model, "my-model-0914");
  assert.deepEqual(r.toolCalls?.map((c) => [c.name, c.input]), [["get_datetime", { timezone: "UTC" }], ["calc", "{bad"]]);
  assert.ok(r.toolCalls![0]!.id.length > 0); // a missing id is made up, so the result can be paired
  assert.deepEqual(r.tokens, { input: 20, output: 7, cacheRead: 100, cacheWrite: 0 });
  // OpenAI's own endpoint wants the newer parameter name
  let body: Record<string, unknown> = {};
  const openai = new OpenAiCompatProvider({ baseUrl: "https://api.openai.com/v1", fetch: (async (_u: string, init: RequestInit) => { body = JSON.parse(String(init.body)) as Record<string, unknown>; return json({ choices: [{ finish_reason: "stop", message: { content: "ok" } }] }); }) as typeof fetch });
  assert.equal((await openai.complete({ model: MODEL, system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 9, signal })).text, "ok");
  assert.deepEqual([body.max_completion_tokens, body.max_tokens], [9, undefined]);
});

test("the custom provider's failures carry what the router needs: status, wait time, out of credit, a bad tool call", async () => {
  const failing = (status: number, data: unknown, headers: Record<string, string> = {}) =>
    new OpenAiCompatProvider({ baseUrl: "https://llm.test/v1", fetch: (async () => json(data, status, headers)) as typeof fetch })
      .complete({ model: MODEL, system: "s", messages: [{ role: "user", text: "hi" }], maxTokens: 9, signal })
      .then(() => assert.fail("should have failed"), (e: unknown) => e as ProviderFailure);
  const limited = await failing(429, { error: { message: "slow down" } }, { "retry-after": "7" });
  assert.deepEqual([limited instanceof ProviderFailure, limited.status, limited.retryAfterMs, limited.message], [true, 429, 7000, "slow down"]);
  assert.equal((await failing(402, { error: { message: "pay" } })).billing, true);
  assert.equal((await failing(400, { error: { message: "You exceeded your quota", code: "insufficient_quota" } })).billing, true);
  assert.equal((await failing(400, { error: { message: "Failed to parse tool call arguments", code: "tool_use_failed" } })).badOutput, true);
  assert.equal((await failing(200, { error: "model is loading" })).status, 400);
  const down = new OpenAiCompatProvider({ baseUrl: "https://llm.test/v1", fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
  await assert.rejects(down.complete({ model: MODEL, system: "s", messages: [], maxTokens: 9, signal }), (e: unknown) => e instanceof ProviderFailure && e.transport === "connection");
});

test("with a custom provider configured it answers when Gemini cannot, before the free Groq models", async () => {
  const custom = new FakeProvider("custom", [{ reply: "from the custom model" }]);
  const steps: FakeStep[] = [{ fail: { status: 402 } }];
  const gemini = new FakeProvider("gemini", steps);
  const groq = new FakeProvider("groq", []);
  const { app } = testApp({}, { IMPEX_CUSTOM_BASE_URL: "https://llm.test/v1", IMPEX_CUSTOM_MODEL: "my-model", IMPEX_CUSTOM_NAME: "My endpoint" }, { adapters: [gemini, custom, groq] });
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "hi");
  assert.equal(reply.text, "from the custom model");
  assert.deepEqual([reply.provider, reply.model, reply.costUsd], ["custom", "my-model", 0]);
  // Provider unavailable notices are filtered per user preference
  assert.deepEqual(reply.notices, []);
  assert.deepEqual(app.providers, ["gemini", "custom", "groq"]);
});

// ---- the screen and the PC (ADR-0023)

test("reading the screen: the script quotes the window title, and its output becomes one line per control", () => {
  const script = screenReadScript("Bob's Notes", 150);
  assert.match(script, /\$want = 'Bob''s Notes'/);
  assert.match(script, /UIAutomationClient/);
  assert.match(script, /EnumChildWindows/); // classic controls are read as well
  assert.match(screenReadScript(undefined), /GetForegroundWindow\(\)\);/);
  const out = ["WINDOW\tUntitled - Notepad", "COUNT\t3", "Edit\ttext box\t640,400\t\thello there", "Button\tSave\t100,50\tdisabled\t", "Hyperlink\tHelp\t30,20\t\t"].join("\r\n");
  assert.equal(
    renderScreen(out, 150),
    'Window "Untitled - Notepad" (3 controls; positions are screen pixels):\nEdit "text box" at 640,400 = "hello there"\nButton "Save" at 100,50 (disabled)\nHyperlink "Help" at 30,20',
  );
  assert.match(renderScreen("WINDOW\tGame\nCOUNT\t0", 150), /exposes no readable controls\. Take a screenshot instead/);
  assert.match(renderScreen(`WINDOW\tBig\nCOUNT\t400\n${"Button\tx\t1,1\t\t\n".repeat(150)}`, 150), /\[250 more controls not shown\]$/);
});

test("acting on the screen: one control is found by name, and the text to enter is quoted, never interpreted", () => {
  const click = screenActScript({ window: "Notepad", action: "click", name: "Don't Save", kind: "Button", nth: 2 });
  assert.match(click, /\$want = 'Don''t Save'/);
  assert.match(click, /\$_\.T -eq 'Button'/);
  assert.match(click, /\$i = 2;/);
  assert.match(click, /InvokePattern/);
  const text = screenActScript({ action: "set_text", name: "text box", text: "$(Remove-Item C:\\) 'x'" });
  assert.match(text, /\$text = '\$\(Remove-Item C:\\\) ''x''';/); // single-quoted for PowerShell: nothing in it runs
  assert.match(text, /SetValue\(\$text\)/);
});

function pc(reply: (script: string) => Partial<PcExecResult> = () => ({}), canSee = false) {
  const dir = tmp();
  const scripts: string[] = [];
  const tools = createToolRegistry(pcTools({
    workspace: path.join(dir, "workspace"), shotsDir: path.join(dir, "shots"), now: () => 42, canSee: () => canSee, platform: "win32",
    exec: async (script) => { scripts.push(script); return { stdout: "", stderr: "", code: 0, ...reply(script) }; },
  }));
  const call = (name: string, input: unknown) => tools.execute({ id: "1", name, input }, { signal, now: () => 42, fetch });
  return { dir, tools, scripts, call };
}

test("the screen tools read without asking and ask before they act; speaking aloud never needs a click", async () => {
  const p = pc((script) => (script.includes("FindAll") ? { stdout: "WINDOW\tCalc\nCOUNT\t1\nButton\tEquals\t10,20\t\t" } : {}));
  assert.equal(p.tools.get("screen_read")?.risk, "read_only");
  assert.equal(p.tools.get("screen_read")?.untrustedOutput, true);
  assert.equal(p.tools.get("screen_act")?.risk, "consequential");
  assert.equal(p.tools.get("speak")?.risk, "reversible");
  assert.match((await p.call("screen_read", { window: "Calc" })).text, /Button "Equals" at 10,20/);
  assert.equal((await p.call("screen_act", { action: "set_text", name: "x" })).isError, true); // set_text needs text
  await p.call("speak", { text: "Dinner is **ready** https://x.test" });
  assert.match(p.scripts.at(-1)!, /\$s\.Speak\('Dinner is ready link'\)/);
  await p.call("clipboard", { action: "write", text: "it's" });
  assert.equal(p.scripts.at(-1), "Set-Clipboard -Value 'it''s'");
  assert.equal((await p.call("system_info", {})).text, "(the tool returned no output)"); // a tool that printed nothing says so, never an empty reply
  assert.match(p.scripts.at(-1)!, /Win32_OperatingSystem/);
});

test("a screenshot is attached as a picture only when a model that can see is there; the mouse can then use picture coordinates", async () => {
  const blind = pc(() => ({ stdout: "1920x1080 0 0 1920x1080" }));
  const a = await blind.call("screenshot", {});
  assert.equal(a.images, undefined);
  assert.match(a.text, /cannot see pictures: use screen_read/);
  assert.equal((await blind.call("mouse", { x: 10, y: 10, action: "click", space: "image" })).isError, true);

  const seeing = pc((script) => {
    const jpg = /\$s\.Save\('([^']+\.jpg)'/.exec(script)?.[1];
    if (jpg) fs.writeFileSync(jpg, "JPEGDATA");
    return { stdout: "2560x1440 -100 0 1280x720" };
  }, true);
  fs.mkdirSync(path.join(seeing.dir, "shots"), { recursive: true });
  const b = await seeing.call("screenshot", {});
  assert.deepEqual(b.images, [{ mediaType: "image/jpeg", data: Buffer.from("JPEGDATA").toString("base64") }]);
  assert.match(b.text, /The attached picture is the screen at 1280x720/);
  assert.equal(fs.existsSync(path.join(seeing.dir, "shots", "screen-42.jpg")), false); // only the PNG is kept
  await seeing.call("mouse", { x: 100, y: 50, action: "click", space: "image" });
  assert.match(seeing.scripts.at(-1)!, /SetCursorPos\(100,100\)/); // 100*2 - 100, 50*2
  await seeing.call("mouse", { x: 100, y: 50, action: "move" });
  assert.match(seeing.scripts.at(-1)!, /SetCursorPos\(100,50\)/);
});

test("find_files searches names and contents, newest first, and leaves secret files unopened", async () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, "docs", "old"), { recursive: true });
  fs.mkdirSync(path.join(dir, "node_modules", "x"), { recursive: true });
  fs.writeFileSync(path.join(dir, "docs", "invoice-march.txt"), "Total due: 420 shekels\nThank you");
  fs.writeFileSync(path.join(dir, "docs", "old", "Invoice-feb.pdf"), Buffer.from([37, 80, 68, 70, 0, 1, 2]));
  fs.writeFileSync(path.join(dir, "docs", ".env"), "TOTAL due secret");
  fs.writeFileSync(path.join(dir, "node_modules", "x", "invoice.txt"), "Total due: 1");
  fs.utimesSync(path.join(dir, "docs", "old", "Invoice-feb.pdf"), new Date(1000), new Date(1000));
  const run = (o: { name?: string; contains?: string }) => findFilesIn(dir, { ...o, max: 10, signal, now: Date.now });
  const byName = await run({ name: "invoice" });
  assert.match(byName, /invoice-march\.txt[\s\S]*Invoice-feb\.pdf/); // newest first, case-insensitive
  assert.equal(byName.includes("node_modules"), false);
  assert.match(await run({ name: "*.pdf" }), /Invoice-feb\.pdf/);
  const byText = await run({ contains: "total due" });
  assert.match(byText, /invoice-march\.txt .*\n {3}Total due: 420 shekels/);
  assert.equal(byText.includes(".env"), false);
  assert.match(await run({ name: "nothing-like-this" }), /^Nothing found in/);
  await assert.rejects(findFilesIn(path.join(dir, "missing"), { name: "x", max: 5, signal, now: Date.now }), /There is no folder called “missing”/);
});

// ---- everyday knowledge (ADR-0025)

test("feeds: RSS and Atom entries are read tolerantly, and markup in them is stripped", () => {
  const rss = `<rss><channel><item><title><![CDATA[Rain <b>tomorrow</b>]]></title><link>https://news.test/a</link><pubDate>Sat, 14 Nov 2026 08:00:00 GMT</pubDate><description>Heavy &amp; long</description><source url="x">The Daily</source></item>
    <item><title>No link</title><link>javascript:alert(1)</link></item></channel></rss>`;
  const items = parseFeed(rss, 10);
  assert.deepEqual(items[0], { title: "Rain tomorrow", link: "https://news.test/a", date: "Sat, 14 Nov 2026 08:00:00 GMT", summary: "Heavy & long", source: "The Daily" });
  assert.equal(items[1]!.link, ""); // only http(s) links are kept
  const atom = `<feed><entry><title>Release 2.0</title><link rel="alternate" href="https://blog.test/2"/><updated>2026-11-14T08:00:00Z</updated><summary>Faster</summary></entry></feed>`;
  assert.deepEqual(parseFeed(atom, 10)[0], { title: "Release 2.0", link: "https://blog.test/2", date: "2026-11-14T08:00:00Z", summary: "Faster", source: "" });
  assert.equal(parseFeed("<html>not a feed</html>", 10).length, 0);
});

test("wikipedia, news and exchange_rate answer from their keyless services; read_feed stays on the public web", async () => {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    if (url.includes("list=search")) return json({ query: { search: [{ title: "Ada Lovelace" }, { title: "Ada (programming language)" }] } });
    if (url.includes("/page/summary/")) return json({ title: "Ada Lovelace", description: "English mathematician", extract: "Augusta Ada King was an English mathematician.", content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Ada_Lovelace" } } });
    if (url.includes("news.google.com")) return new Response("<rss><channel><item><title>Chips are back - The Daily</title><link>https://news.google.com/rss/articles/1</link><source>The Daily</source><pubDate>Sat, 14 Nov 2026</pubDate></item></channel></rss>", { status: 200 });
    if (url.endsWith("frankfurter.dev/v2/rate/USD/ILS")) return json({ date: "2026-11-13", base: "USD", quote: "ILS", rate: 3.2107 });
    return new Response("nope", { status: 404 });
  }) as typeof fetch;
  const tools = createToolRegistry(worldTools());
  const call = (name: string, input: unknown) => tools.execute({ id: "1", name, input }, { signal, now: Date.now, fetch: fetchFn });
  const wiki = await call("wikipedia", { topic: "ada lovelace" });
  assert.match(wiki.text, /^Ada Lovelace \(English mathematician\)\nAugusta Ada King was an English mathematician\.\nhttps:\/\/en\.wikipedia\.org\/wiki\/Ada_Lovelace\nOther matches: Ada \(programming language\)$/);
  assert.deepEqual(wiki.urls, ["https://en.wikipedia.org/wiki/Ada_Lovelace"]);
  const news = await call("news", { topic: "chips", region: "il" });
  assert.match(news.text, /^1\. Chips are back \(The Daily\) - Sat, 14 Nov 2026\n {3}https:\/\/news\.google\.com\/rss\/articles\/1$/);
  assert.match(urls.find((u) => u.includes("news.google.com"))!, /q=chips&hl=en-IL&gl=IL&ceid=IL:en/);
  assert.equal((await call("exchange_rate", { from: "usd", to: "ils", amount: 250 })).text, "250 USD = 802.68 ILS (1 USD = 3.2107 ILS, daily rate of 2026-11-13). Not a live price; a bank or card takes a little more.");
  assert.equal((await call("exchange_rate", { from: "usd", to: "xxx" })).isError, true);
  assert.match((await call("read_feed", { url: "http://192.168.1.1/feed" })).text, /not allowed \(local or private address\)/);
  for (const t of worldTools()) assert.deepEqual([t.risk, t.group], ["read_only", "world"]);
});

test("a question about what goes on in the world loads the news, in other words too (E-1854)", () => {
  const groups = [{ name: "world", description: "", tools: [] }] as unknown as Parameters<typeof groupsFor>[1];
  for (const ask of ["whats going on in israel", "catch me up on the election", "did anything big happen today", "what did i miss"]) assert.deepEqual(groupsFor(ask, groups), ["world"], ask);
  for (const ask of ["whats going on with my order", "whats happening at 5", "catch me up on this project"]) assert.deepEqual(groupsFor(ask, groups), [], ask);
});

test("news still answers when Google's feed refuses the server: from the open sources (E-1854)", async () => {
  const week = '<div class="current-events-main x"><span class="bday dtstart">2026-12-24</span><div class="current-events-content"><p><b>Sports</b></p><ul><li>Team Ada wins the cup. <a href="https://s.example/cup" class="external text">(S)</a></li></ul></div></div>';
  const world = (feed: () => Response) => (async (url: string | URL) => (String(url).includes("news.google.com") ? feed() : String(url).includes("Current_events") ? new Response(week) : new Response("", { status: 404 }))) as typeof fetch;
  for (const feed of [() => new Response("no", { status: 503 }), () => { throw new TypeError("fetch failed"); }, () => new Response("<html>Before you continue</html>")]) {
    const news = await createToolRegistry(worldTools()).execute({ id: "1", name: "news", input: {} }, { signal, now: Date.now, fetch: world(feed) });
    assert.match(news.text, /Team Ada wins the cup\. \(S\) https:\/\/s\.example\/cup[^]*CC BY-SA/);
    assert.deepEqual(news.urls, ["https://s.example/cup"]);
  }
});
