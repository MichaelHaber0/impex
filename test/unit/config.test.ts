import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig, ConfigError } from "../../src/config/index.ts";

function errorOf(fn: () => unknown): ConfigError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof ConfigError, `expected ConfigError, got ${String(e)}`);
    return e;
  }
  assert.fail("expected loadConfig to throw");
}

test("defaults applied", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x" });
  assert.equal(c.modelEffort, "low");
  assert.equal(c.maxTokens, 16000);
  assert.equal(c.timeoutMs, 120000);
  assert.equal(c.dailyBudgetUsd, 0);
  assert.match(c.dataDir, /data$/);
  assert.equal(c.logLevel, "info");
  assert.ok(c.groq.model.length > 0);
});

test("no keys: starts on the open endpoints; with those off -> ConfigError naming Groq", () => {
  assert.equal(loadConfig({}).secrets.groqApiKey, undefined);
  const e = errorOf(() => loadConfig({ IMPEX_KEYLESS: "off" }));
  assert.match(e.message, /GROQ_API_KEY/);
});

test("Groq works without a Claude key", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x" });
  assert.equal(c.warnings.length, 0);
  assert.equal(c.secrets.groqApiKey, "gsk_x");
});

test("invalid value names the variable, never the value", () => {
  const e = errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_MODEL_EFFORT: "turbo-secret" }));
  assert.match(e.message, /IMPEX_MODEL_EFFORT/);
  assert.doesNotMatch(e.message, /turbo-secret/);
});

test("all invalid values reported together", () => {
  const e = errorOf(() =>
    loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_MAX_TOKENS: "0", IMPEX_TIMEOUT_MS: "abc", IMPEX_DAILY_BUDGET_USD: "-1", IMPEX_LOG_LEVEL: "loud" }),
  );
  for (const name of ["IMPEX_MAX_TOKENS", "IMPEX_TIMEOUT_MS", "IMPEX_DAILY_BUDGET_USD", "IMPEX_LOG_LEVEL"]) {
    assert.match(e.message, new RegExp(name));
  }
});

test("unknown model lists catalog ids", () => {
  const e = errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_GROQ_MODEL: "nope" }));
  assert.match(e.message, /IMPEX_GROQ_MODEL/);
  assert.match(e.message, /openai\/gpt-oss-120b/);
});

test("trims whitespace and CR from values; empty string is unset", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x \r", ELEVENLABS_API_KEY: "", IMPEX_MODEL_EFFORT: " high " });
  assert.equal(c.secrets.groqApiKey, "gsk_x");
  assert.equal(c.secrets.elevenLabsApiKey, undefined);
  assert.equal(c.modelEffort, "high");
});

test("numeric overrides parsed", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_MAX_TOKENS: "2000", IMPEX_TIMEOUT_MS: "5000", IMPEX_DAILY_BUDGET_USD: "0.5" });
  assert.equal(c.maxTokens, 2000);
  assert.equal(c.timeoutMs, 5000);
  assert.equal(c.dailyBudgetUsd, 0.5);
});

test("config is frozen", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x" });
  assert.ok(Object.isFrozen(c));
  assert.ok(Object.isFrozen(c.secrets));
});

test("a legacy Anthropic key no longer enables a provider", () => {
  assert.throws(() => loadConfig({ ANTHROPIC_API_KEY: "sk-ant-legacy", IMPEX_KEYLESS: "off" }), /No model provider key set/);
  const c = loadConfig({ ANTHROPIC_API_KEY: "sk-ant-legacy" });
  assert.equal(c.secrets.groqApiKey, undefined);
  assert.deepEqual(c.freeProviders.map((p) => p.id), ["ovh", "llm7", "pollinations", "kilo", "zen"]); // only the open endpoints
});

test("task limits: defaults and validation", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x" });
  // No time limit and no asking to continue by default (Michael, 2026-11-21).
  assert.deepEqual(c.limits, { maxSteps: 40, maxTimeMs: 0, maxCostUsd: 0.5, autoContinueMax: 100_000 });
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_TASK_TIMEOUT_MS: "3600000" }).limits.maxTimeMs, 3_600_000);
  const e = errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_MAX_STEPS: "0", IMPEX_TASK_TIMEOUT_MS: "1", IMPEX_TASK_BUDGET_USD: "0" }));
  for (const n of ["IMPEX_MAX_STEPS", "IMPEX_TASK_TIMEOUT_MS", "IMPEX_TASK_BUDGET_USD"]) assert.match(e.message, new RegExp(n));
});

test("MCP config path defaults to ./impex.mcp.json", () => {
  assert.match(loadConfig({ GROQ_API_KEY: "gsk_x" }).mcpConfigFile, /impex\.mcp\.json$/);
});

test("API settings: port default 7700; token is a secret", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_API_TOKEN: " abcdefghijklmnopqrstuvwxyz123 " });
  assert.equal(c.apiPort, 7700);
  assert.equal(c.secrets.apiToken, "abcdefghijklmnopqrstuvwxyz123");
  assert.match(errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_API_PORT: "99999" })).message, /IMPEX_API_PORT/);
});

test("API token must be URL-safe characters (so redaction can always find it)", () => {
  assert.match(errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_API_TOKEN: 'abc"def\ghijklmnopqrstuvwxyz' })).message, /IMPEX_API_TOKEN/);
});

test("Telegram: token is a secret; chat ids parsed; bad ids rejected", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x", TELEGRAM_BOT_TOKEN: "123:abc", IMPEX_TELEGRAM_CHAT_IDS: "111, -100222" });
  assert.equal(c.secrets.telegramToken, "123:abc");
  assert.deepEqual(c.telegramChats, [111, -100222]);
  assert.deepEqual(loadConfig({ GROQ_API_KEY: "gsk_x" }).telegramChats, []); // no one is allowed until the owner says who (ADR-0103)
  assert.deepEqual(loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_TELEGRAM_CHAT_IDS: "111, 222" }).telegramChats, [111, 222]);
  assert.match(errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_TELEGRAM_CHAT_IDS: "me" })).message, /IMPEX_TELEGRAM_CHAT_IDS/);
});

test("Gmail settings: all three connect it; client id+secret alone warn to run gmail:auth", () => {
  const full = loadConfig({ GROQ_API_KEY: "gsk_x", GMAIL_CLIENT_ID: "id.apps", GMAIL_CLIENT_SECRET: "GOCSPX-s", GMAIL_REFRESH_TOKEN: "1//r" });
  assert.deepEqual(full.secrets.gmail, { clientId: "id.apps", clientSecret: "GOCSPX-s", refreshToken: "1//r" });
  assert.ok(!full.warnings.some((w) => /Gmail/.test(w)));
  const half = loadConfig({ GROQ_API_KEY: "gsk_x", GMAIL_CLIENT_ID: "id.apps", GMAIL_CLIENT_SECRET: "GOCSPX-s" });
  assert.equal(half.secrets.gmail, undefined);
  assert.deepEqual(half.secrets.gmailClient, { clientId: "id.apps", clientSecret: "GOCSPX-s" });
  assert.ok(half.warnings.some((w) => /npm run gmail:auth/.test(w)));
  const none = loadConfig({ GROQ_API_KEY: "gsk_x" });
  assert.equal(none.secrets.gmail, undefined);
  assert.ok(!none.warnings.some((w) => /Gmail/.test(w)));
});

test("email interface settings: address and allowlist are validated and lowercased", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_EMAIL_ADDRESS: "Me+Bot@Gmail.com", IMPEX_EMAIL_ALLOW: "sales@x.com, B@Y.org" });
  assert.deepEqual(c.email, { address: "me+bot@gmail.com", allow: ["sales@x.com", "b@y.org"], owner: [] });
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_EMAIL_ALLOW: "a@bcom" }), /IMPEX_EMAIL_ALLOW/);
  assert.deepEqual(loadConfig({ GROQ_API_KEY: "gsk_x" }).email, { allow: [], owner: [] });
  // E-131: his own addresses, for "send me" and "cc me".
  assert.deepEqual(loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_OWNER_EMAILS: "Mike@Me.test, m@work.test" }).email.owner, ["mike@me.test", "m@work.test"]);
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_OWNER_EMAILS: "me" }), /IMPEX_OWNER_EMAILS/);
  const e = errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_EMAIL_ADDRESS: "nope", IMPEX_EMAIL_ALLOW: "a@x.com, bad" }));
  assert.match(e.message, /IMPEX_EMAIL_ADDRESS/);
  assert.match(e.message, /IMPEX_EMAIL_ALLOW/);
});

test("autonomy: IMPEX_GRANTS adds tools that may run without asking, IMPEX_ASK takes them away", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_GRANTS: "schedule_task, notes__add_label", IMPEX_ASK: "remember" });
  assert.deepEqual(c.grants, { add: ["schedule_task", "notes__add_label"], remove: ["remember"] });
  assert.deepEqual(loadConfig({ GROQ_API_KEY: "gsk_x" }).grants, { add: [], remove: [] });
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_GRANTS: "ok, not a tool!" }), /IMPEX_GRANTS/);
});

test("legacy WhatsApp settings are ignored and old credentials are retained for redaction", () => {
  const c = loadConfig({
    GROQ_API_KEY: "gsk_x", WHATSAPP_TOKEN: "EAAG", IMPEX_WHATSAPP_NUMBERS: "12",
    IMPEX_WHATSAPP_PORT: "invalid", IMPEX_WHATSAPP_HOST: "example.com", WHATSAPP_API_VERSION: "latest",
  });
  assert.equal(c.secrets.retiredWhatsApp?.token, "EAAG");
  assert.ok(c.warnings.some((w) => /WhatsApp integration has been retired/.test(w)));
});

test("IMPEX_API_TOKEN shorter than 24 characters is a configuration error", () => {
  assert.match(errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_API_TOKEN: "short-token" })).message, /IMPEX_API_TOKEN: expected at least 24 characters/);
});
