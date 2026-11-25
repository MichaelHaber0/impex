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
  assert.equal(c.claude.model, "auto");
  assert.equal(c.claude.effort, "auto");
  assert.equal(c.maxTokens, 16000);
  assert.equal(c.timeoutMs, 120000);
  assert.equal(c.dailyBudgetUsd, 5);
  assert.match(c.dataDir, /data$/);
  assert.equal(c.logLevel, "info");
  assert.ok(c.groq.model.length > 0);
});

test("no keys -> ConfigError naming both variables", () => {
  const e = errorOf(() => loadConfig({}));
  assert.match(e.message, /ANTHROPIC_API_KEY/);
  assert.match(e.message, /GROQ_API_KEY/);
});

test("one key -> warning about the missing one", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x" });
  assert.equal(c.warnings.length, 1);
  assert.match(c.warnings[0] ?? "", /ANTHROPIC_API_KEY/);
  assert.equal(c.secrets.anthropicApiKey, undefined);
  assert.equal(c.secrets.groqApiKey, "gsk_x");
});

test("invalid value names the variable, never the value", () => {
  const e = errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_CLAUDE_EFFORT: "turbo-secret" }));
  assert.match(e.message, /IMPEX_CLAUDE_EFFORT/);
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
  const e = errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_CLAUDE_MODEL: "nope" }));
  assert.match(e.message, /IMPEX_CLAUDE_MODEL/);
  assert.match(e.message, /claude-opus-5-5/);
});

test("trims whitespace and CR from values; empty string is unset", () => {
  const c = loadConfig({ ANTHROPIC_API_KEY: "sk-ant-abc \r", GROQ_API_KEY: "", IMPEX_CLAUDE_EFFORT: " high " });
  assert.equal(c.secrets.anthropicApiKey, "sk-ant-abc");
  assert.equal(c.secrets.groqApiKey, undefined);
  assert.equal(c.claude.effort, "high");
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

test(".env.example placeholder keys are treated as unset", () => {
  const c = loadConfig({ ANTHROPIC_API_KEY: "sk-ant-your-key-here", GROQ_API_KEY: "gsk_x" });
  assert.equal(c.secrets.anthropicApiKey, undefined);
  assert.match(c.warnings[0] ?? "", /ANTHROPIC_API_KEY/);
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
  assert.deepEqual(loadConfig({ GROQ_API_KEY: "gsk_x" }).telegramChats, [3473307461]);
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
  assert.deepEqual(c.email, { address: "me+bot@gmail.com", allow: ["sales@x.com", "b@y.org"] });
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_EMAIL_ALLOW: "a@bcom" }), /IMPEX_EMAIL_ALLOW/);
  assert.deepEqual(loadConfig({ GROQ_API_KEY: "gsk_x" }).email, { allow: [] });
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

test("WhatsApp settings: all four secrets connect it; numbers are normalized to digits", () => {
  const env = { GROQ_API_KEY: "gsk_x", WHATSAPP_TOKEN: "EAAG", WHATSAPP_PHONE_NUMBER_ID: "1111", WHATSAPP_APP_SECRET: "sec", WHATSAPP_VERIFY_TOKEN: "ver", IMPEX_WHATSAPP_NUMBERS: "+972 50-123-4567, 15551234567" };
  const c = loadConfig(env);
  assert.deepEqual(c.secrets.whatsapp, { token: "EAAG", phoneNumberId: "1111", appSecret: "sec", verifyToken: "ver" });
  assert.deepEqual(c.whatsapp, { numbers: ["972501234567", "15551234567"], port: 7701, host: "127.0.0.1", version: "v24.0" });
  assert.equal(loadConfig({ ...env, IMPEX_WHATSAPP_HOST: "0.0.0.0" }).whatsapp.host, "0.0.0.0");
  assert.throws(() => loadConfig({ ...env, IMPEX_WHATSAPP_HOST: "example.com" }), /IMPEX_WHATSAPP_HOST/);
  const partial = loadConfig({ GROQ_API_KEY: "gsk_x", WHATSAPP_TOKEN: "EAAG" });
  assert.equal(partial.secrets.whatsapp, undefined);
  assert.ok(partial.warnings.some((w) => /WhatsApp not connected/.test(w)));
  assert.throws(() => loadConfig({ ...env, IMPEX_WHATSAPP_NUMBERS: "12" }), /IMPEX_WHATSAPP_NUMBERS/);
  assert.throws(() => loadConfig({ ...env, WHATSAPP_API_VERSION: "latest" }), /WHATSAPP_API_VERSION/);
});

test("IMPEX_API_TOKEN shorter than 24 characters is a configuration error", () => {
  assert.match(errorOf(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_API_TOKEN: "short-token" })).message, /IMPEX_API_TOKEN: expected at least 24 characters/);
});
