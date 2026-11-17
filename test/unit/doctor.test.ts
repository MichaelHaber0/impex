import { test } from "node:test";
import assert from "node:assert/strict";
import { checkServices, checkSetup, commentedOut, render } from "../../src/cli/doctor.ts";
import { testConfig } from "./helpers.ts";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

test("doctor: a value pasted on a line that still starts with # is found; template lines are not", () => {
  const env = [
    "ANTHROPIC_API_KEY=sk-ant-real",
    "# IMPEX_CLAUDE_MODEL=auto            # or always one of: claude-opus-5-5",
    "# IMPEX_MAX_STEPS=12                 # model calls per task",
    "# GMAIL_CLIENT_ID=",
    "# TELEGRAM_BOT_TOKEN=123456:ABCdef_pasted_here",
    "#IMPEX_TELEGRAM_CHAT_IDS=987654321          # your chat id(s)",
    "# WHATSAPP_TOKEN=EAAGpasted                    # permanent access token",
    "# WHATSAPP_API_VERSION=v24.0",
    "# IMPEX_WHATSAPP_NUMBERS=15551234567",
    "IMPEX_WHATSAPP_NUMBERS=15551234567",
    "# IMPEX_AUTONOMY=ask",
    "# IMPEX_AUTONOMY=full",
  ].join("\r\n");
  assert.deepEqual(commentedOut(env), ["TELEGRAM_BOT_TOKEN", "IMPEX_TELEGRAM_CHAT_IDS", "WHATSAPP_TOKEN", "IMPEX_AUTONOMY"]);
  assert.deepEqual(commentedOut(""), []);
});

test("doctor: the setup check says what is on, what is off, and never shows a secret", () => {
  const config = testConfig({ IMPEX_API_TOKEN: "t".repeat(32), TELEGRAM_BOT_TOKEN: "123456:SECRETTOKEN", IMPEX_TELEGRAM_CHAT_IDS: "111" });
  const out = render(checkSetup(config, { envText: "# WHATSAPP_TOKEN=EAAGpasted", nodeVersion: "24.12.0", platform: "win32", exists: () => true }));
  assert.match(out, /\[ok\] {2}Node\.js 24\.12\.0/);
  assert.match(out, /\[!\] {3}WHATSAPP_TOKEN has a value in \.env, but its line starts with "#"/);
  assert.match(out, /\[ok\] {2}IMPEX can message your phone on: Telegram/);
  assert.match(out, /PC control is off/);
  assert.match(out, /Autonomy from \.env: ask/);
  assert.equal(/SECRET|EAAGpasted/.test(out), false);
  const old = render(checkSetup(testConfig(), { nodeVersion: "20.1.0", platform: "linux" }));
  assert.match(old, /\[x\] {3}Node\.js 20\.1\.0 is too old/);
  assert.match(old, /IMPEX cannot message your phone yet/);
  assert.match(old, /The chat window is not set up/);
});

test("doctor: each service is asked once and the answer is put in plain words", async () => {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    if (url.includes("anthropic.com")) return json({ error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }, 400);
    if (url.endsWith("/models")) return json({ data: [{ id: "openai/gpt-oss-120b" }, { id: "whisper-large-v3-turbo" }, { id: "whisper-large-v3" }] });
    if (url.includes("/audio/speech")) return json({ error: { message: "requires terms acceptance", code: "model_terms_required" } }, 400);
    if (url.includes("api.telegram.org")) return json({ ok: true, result: { username: "impex_bot" } });
    return json({}, 404);
  }) as typeof fetch;
  const config = testConfig({ TELEGRAM_BOT_TOKEN: "123456:SECRETTOKEN", IMPEX_TELEGRAM_CHAT_IDS: "111" });
  const out = render(await checkServices(config, fetchFn));
  assert.match(out, /\[!\] {3}Claude: the account has no credit/);
  assert.match(out, /\[ok\] {2}Groq answers \(free models, and speech-to-text with whisper-large-v3\)/);
  assert.match(out, /Studio voice: the model's terms are not accepted yet/);
  assert.match(out, /\[ok\] {2}Telegram bot @impex_bot is ready/);
  assert.equal(out.includes("SECRETTOKEN"), false);
  assert.equal(urls.length, 8); // the four services, the three keyless endpoints, and a look for an Ollama running on this PC
  assert.match(out, /OVHcloud AI Endpoints answers/);
  assert.match(out, /More free brains you can add[\s\S]*GEMINI_API_KEY {2}from aistudio\.google\.com\/apikey/);
  const down = render(await checkServices(testConfig(), (async () => { throw new Error("getaddrinfo ENOTFOUND"); }) as typeof fetch));
  assert.match(down, /\[x\] {3}Claude\n {6}Could not reach the service: getaddrinfo ENOTFOUND/);
});
