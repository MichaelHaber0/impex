// S-05: one table of settings (src/config/registry.ts). These tests keep the table, the code and the generated documents
// together: a setting the code reads must have a row, a row must be read somewhere, new settings go through the loader,
// and `.env.example` and `docs/settings.md` must be what `npm run settings:docs` writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";
import { CHECKED_FIELDS, loadConfig, loaderNames } from "../../src/config/index.ts";
import { DEFAULT_MODEL_ORDER, NOT_SETTINGS, SETTINGS, generatedFiles, renderEnvExample, settingNamed } from "../../src/config/registry.ts";
import { modelTransports } from "../../src/billing/model-broker.ts";
import { FREE_PROVIDERS } from "../../src/models/free-providers.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const FIX = "add a row to src/config/registry.ts (and read a new setting through loadConfig in src/config/index.ts), then run npm run settings:docs";

/** Variables of the operating system, Node, systemd or Electron: not IMPEX settings. */
const PLATFORM = new Set(["GIT_CONFIG_COUNT", 
  "ALL_PROXY", "APPDATA", "CI", "COMPUTERNAME", "COMSPEC", "DISPLAY", "ELECTRON_RUN_AS_NODE", "HOME", "HTTPS_PROXY", "HTTP_PROXY",
  "INVOCATION_ID", "LANG", "LISTEN_FDS", "LISTEN_PID", "LOCALAPPDATA", "MALLOC_ARENA_MAX", "NODE_ENV", "NODE_EXTRA_CA_CERTS", "NODE_OPTIONS",
  "NODE_USE_ENV_PROXY", "NO_PROXY", "PATH", "PATHEXT", "PROGRAMFILES", "SHELL", "STATE_DIRECTORY", "SYSTEMROOT", "TEMP", "TERM",
  "TMP", "TMPDIR", "TZ", "USERNAME", "USERPROFILE", "WAYLAND_DISPLAY", "WINDIR", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_DIRS", "XDG_DATA_HOME", "XDG_RUNTIME_DIR",
  "XDG_SESSION_TYPE", "XDG_STATE_HOME",
]);

/**
 * Settings read straight from the environment instead of through loadConfig, as of S-05 (2026-12-04). This list may only
 * shrink: when a read moves into the loader, or a setting is retired, take its name out. A new setting goes through the loader.
 */
const READ_OUTSIDE_LOADER = [
  "CLAUDE_CODE_OAUTH_TOKEN", "CODEX_HOME", "GITHUB_TOKEN", "IMPEX_ALERT_MUTE", "IMPEX_APP_BROWSER", "IMPEX_AUTO_RESTART",
  "IMPEX_BRIDGE", "IMPEX_BROWSER_PATH", "IMPEX_BUSINESS_OS", "IMPEX_CLAUDE_FIX", "IMPEX_DESKTOP_APP", "IMPEX_EDGE_VOICE",
  "IMPEX_EMAIL_ALERTS", "IMPEX_ENGINEERING_NODE_IMAGE", "IMPEX_FENCE_PROXY", "IMPEX_GOOGLE_CLIENT_ID",
  "IMPEX_GOOGLE_CLIENT_SECRET", "IMPEX_HEALTH", "IMPEX_INITIATIVE", "IMPEX_INITIATIVE_MAX", "IMPEX_INTERNAL_BROWSER",
  "IMPEX_KOKORO_PORT", "IMPEX_LOCK_DIR", "IMPEX_LOGIN_EMAIL", "IMPEX_LOGIN_HASH", "IMPEX_MAGPIE_VOICE",
  "IMPEX_MEETING_ALERTS", "IMPEX_MEETING_LEAD_MIN", "IMPEX_NODE", "IMPEX_NPM_CACHE", "IMPEX_OLLAMA_ONLY", "IMPEX_PC_TOKEN",
  "IMPEX_PROCESS_MAX_MIN", "IMPEX_SCHEDULE_ON_SERVER", "IMPEX_SCHEDULE_TO_TELEGRAM",
  "IMPEX_SERVER_CONTROL", "IMPEX_SYNC_DIR", "IMPEX_SYNC_HOST", "IMPEX_SYNC_KEY", "IMPEX_TELEGRAM_ROLE",
  "IMPEX_VAULT_REMEMBER", "IMPEX_WEB_PUBLISH_DIR", "IMPEX_WORKSPACE_BROWSERS", "IMPEX_WORKSPACE_IMAGE", "IMPEX_WORKSPACE_PROXY",
  "POLLINATIONS_API_KEY",
];

/** Names whose look says "secret" but whose value is not one. */
const NOT_SECRET = new Map([["IMPEX_SYNC_KEY", "the path of the SSH key file, not the key"]]);

// ---- The source the tests read: application code, scripts, deploy units and evaluations (not test fixtures).
function* walk(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules") yield* walk(p);
    } else yield p;
  }
}
function sources(dirs: string[]): Array<{ file: string; text: string }> {
  const out: Array<{ file: string; text: string }> = [];
  for (const dir of dirs) {
    for (const file of walk(path.join(ROOT, dir))) {
      const buf = fs.readFileSync(file);
      if (buf.includes(0)) continue; // pictures and other binary files
      out.push({ file: path.relative(ROOT, file).split(path.sep).join("/"), text: buf.toString("utf8") });
    }
  }
  return out;
}
const CODE = sources(["src", "scripts", "deploy", "evals"]);
const APP = CODE.filter((s) => s.file.startsWith("src/"));

/** Every IMPEX_ name written in the code; a name ending in _ is a prefix in a comment or a pattern, not a setting. */
const IMPEX_NAME = /\bIMPEX_[A-Z0-9_]*[A-Z0-9]\b/g;
/** Environment reads of any other name: process.env.X, env.X, env["X"], os.environ.get("X"), $env:X. */
const ENV_READS = [
  /(?:\bprocess\.env|\benv|\bE|\benv\(\))\.([A-Z][A-Z0-9_]*)\b/g,
  /(?:\bprocess\.env|\benv)\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\]/g,
  /\bos\.environ(?:\.get\(\s*|\[\s*)["']([A-Z][A-Z0-9_]*)["']/g,
  /\$env:([A-Z][A-Z0-9_]*)\b/g,
];

/** The names a function reads from the environment it is given. */
function namesRead(run: (env: Record<string, string | undefined>) => unknown): Set<string> {
  const seen = new Set<string>();
  run(new Proxy<Record<string, string | undefined>>({}, {
    get(target, name) {
      if (typeof name === "string") seen.add(name);
      return Reflect.get(target, name);
    },
  }));
  return seen;
}
const LOADER = loaderNames();
const BROKER = namesRead((env) => modelTransports(env));

const where = (name: string, files: Array<{ file: string; text: string }>) =>
  files.filter((s) => new RegExp(`\\b${name}\\b`).test(s.text)).map((s) => s.file).slice(0, 3).join(", ");

test("every IMPEX_ name in the code is in the settings table", () => {
  const missing = new Map<string, string>();
  for (const { file, text } of CODE) {
    for (const [name] of text.matchAll(IMPEX_NAME)) if (!settingNamed(name) && !NOT_SETTINGS.has(name)) missing.set(name, file);
  }
  assert.deepEqual([...missing].map(([n, f]) => `${n} (${f})`), [], `settings the table lacks: ${FIX}`);
});

test("every other environment name the app reads is in the table or belongs to the platform", () => {
  const missing = new Map<string, string>();
  for (const { file, text } of APP) {
    for (const re of ENV_READS) {
      for (const m of text.matchAll(re)) {
        const name = m[1]!;
        if (!settingNamed(name) && !PLATFORM.has(name) && !NOT_SETTINGS.has(name)) missing.set(name, file);
      }
    }
  }
  assert.deepEqual([...missing].map(([n, f]) => `${n} (${f})`), [], `environment names the table lacks: ${FIX}, or add an OS variable to PLATFORM in this test`);
});

// E-415 (2026-12-16): ZAI_API_KEY and CLOUDFLARE_API_TOKEN were reported missing because a grep of registry.ts found no
// literal; their rows are built from each provider's `keyEnv`. This names every provider key, so a key read only through
// `keyEnv` can never lose its row unseen, whichever reader (loader, broker) stops reading it.
test("every free provider's key name (keyEnv) and the broker's copy of it have a row", () => {
  for (const p of FREE_PROVIDERS) {
    if (!p.keyEnv) continue;
    assert.equal(settingNamed(p.keyEnv)?.secret, true, `${p.id}: ${p.keyEnv}`);
    // A key that may serve only the owner (ADR-0415) has no copy for the broker, which serves the public line.
    if (p.ownerOnly) assert.equal(settingNamed(`IMPEX_BROKER_${p.keyEnv}`), undefined, p.id);
    else if (!p.keyless && p.id !== "ollama") assert.ok(settingNamed(`IMPEX_BROKER_${p.keyEnv}`), `${p.id}: IMPEX_BROKER_${p.keyEnv}`);
  }
  for (const n of ["ZAI_API_KEY", "CLOUDFLARE_API_TOKEN"]) assert.ok(LOADER.has(n) && settingNamed(n), n);
});

test("every name the loader and the model broker read, also the ones built from a provider id, is in the table", () => {
  const missing = [...LOADER, ...BROKER].filter((n) => !settingNamed(n) && !/^(?:IMPEX_)?WHATSAPP_/.test(n));
  assert.deepEqual(missing, [], FIX);
  // The loader also notices any retired WhatsApp setting by its prefix; the three it knows by name are in the table as retired.
  for (const n of ["WHATSAPP_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"]) assert.ok(settingNamed(n)?.retired, n);
  // Likewise IMPEX_SALES* (ADR-0108, S-04): the old outreach engines' settings are kept as retired rows, out of .env.example.
  for (const n of ["IMPEX_SALES", "IMPEX_SALES_OPERATIONS", "IMPEX_SALES_GMAIL_REFRESH_TOKEN", "BREVO_API_KEY", "BRAVE_SEARCH_API_KEY"]) assert.ok(settingNamed(n)?.retired, n);
  assert.ok(BROKER.has("IMPEX_BROKER_GROQ_API_KEY") && BROKER.has("IMPEX_BROKER_GEMINI_API_KEY"), "the broker probe saw its keys");
});

test("every setting in the table is read somewhere (or marked retired)", () => {
  const all = CODE.filter((s) => s.file !== "src/config/registry.ts").map((s) => s.text).join("\n");
  const unread = SETTINGS.filter((s) => !s.retired && !LOADER.has(s.name) && !BROKER.has(s.name) && !new RegExp(`\\b${s.name}\\b`).test(all));
  assert.deepEqual(unread.map((s) => s.name), [], "a row nothing reads: delete it, or mark it retired with the reason");
});

test("new settings are read through the loader: the list read elsewhere only shrinks", () => {
  const outside = SETTINGS.filter((s) => !s.retired && ["any", "pc", "server"].includes(s.where) && !LOADER.has(s.name)).map((s) => s.name);
  const added = outside.filter((n) => !READ_OUTSIDE_LOADER.includes(n));
  const gone = READ_OUTSIDE_LOADER.filter((n) => !outside.includes(n));
  assert.deepEqual(added, [], "read these through loadConfig (src/config/index.ts) instead of process.env");
  assert.deepEqual(gone, [], "now read by the loader or retired: take these out of READ_OUTSIDE_LOADER in this test");
  // The direct reads that exist today really are direct reads somewhere in the code.
  for (const name of READ_OUTSIDE_LOADER) assert.ok(where(name, CODE), `${name} is read somewhere`);
});

test("the table is well formed: unique names, one plain sentence each, secrets marked and without a default", () => {
  const names = SETTINGS.map((s) => s.name);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], "duplicate rows");
  for (const s of SETTINGS) {
    assert.match(s.name, /^[A-Z][A-Z0-9_]*[A-Z0-9]$/, s.name);
    assert.ok(!NOT_SETTINGS.has(s.name), `${s.name} is both a setting and a non-setting`);
    assert.match(s.about, /^[^\n]{8,220}\.$/, `${s.name}: one sentence, ending with a full stop, at most 220 characters`);
    assert.ok(!/\.\s+[A-Z]/.test(s.about.replace(/\b(?:e\.g|i\.e)\./g, "")), `${s.name}: one sentence, not several`);
    assert.ok(s.values.trim().length > 0, `${s.name}: says what a value looks like`);
    if (s.retired !== undefined) assert.match(s.retired, /^[^\n]{8,220}\.$/, `${s.name}: says why it is retired, in one sentence`);
    if (/(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|HASH)(?:_|$)/.test(s.name) && !NOT_SECRET.has(s.name)) assert.ok(s.secret, `${s.name} looks like a secret: mark it secret`);
    if (s.secret) assert.equal(s.default, undefined, `${s.name}: a secret has no default`);
  }
});

test("each checked setting's default is valid and its 'expected' text matches what the loader accepts", () => {
  for (const [name, schema] of Object.entries(CHECKED_FIELDS)) {
    const s = settingNamed(name);
    assert.ok(s && !s.retired && ["any", "pc", "server"].includes(s.where), `${name} has a live row for a .env setting`);
    if (s.default !== undefined) assert.ok(schema.safeParse(s.default).success, `${name}: the default ${s.default} passes its own check`);
    else assert.ok(schema instanceof z.ZodString, `${name}: only a text setting may have no default`);
    if (schema instanceof z.ZodEnum) assert.equal(s.values, schema.options.join(" | "), `${name}: the values text lists exactly what the loader accepts`);
  }
});

test("no behaviour change: the loader's defaults are the ones it had before the table", () => {
  const c = loadConfig({ GROQ_API_KEY: "gsk_x" });
  assert.equal(c.modelEffort, "low");
  assert.equal(c.groq.model, settingNamed("IMPEX_GROQ_MODEL")!.default);
  assert.deepEqual([c.maxTokens, c.timeoutMs, c.dailyBudgetUsd, c.apiPort], [16_000, 120_000, 0, 7700]);
  assert.equal(path.basename(c.dataDir), "data");
  assert.equal(path.basename(c.mcpConfigFile), "impex.mcp.json");
  assert.equal(c.logLevel, "info");
  assert.equal(c.autonomy, "ask");
  assert.deepEqual([c.pcControl, c.selfImprove, c.desktopNotify, c.voice.enabled, c.keyless, c.discover, c.modelScout], [false, false, true, true, true, true, false]);
  assert.deepEqual(c.limits, { maxSteps: 40, maxTimeMs: 0, maxCostUsd: 0.5, autoContinueMax: 100_000 });
  assert.equal(c.compactChars, 120_000);
  assert.equal(c.scoutTrial, "skip");
  assert.equal(c.maxWaitMs, 3 * 60_000);
  assert.equal(c.switchAt, 0.9);
  assert.equal(c.calendarIcs, undefined);
  assert.equal(c.ntfyTopic, undefined);
  assert.equal(c.custom, undefined);
  assert.deepEqual(c.goals, { maxRounds: 100, maxCostUsd: 2, maxHours: 72, sessionMs: 120 * 60_000, pingMs: 6 * 3_600_000, concurrency: 1 });
  assert.deepEqual(c.voice, { enabled: true, calls: true, sttModel: "whisper-large-v3", ttsModel: "canopylabs/orpheus-v1-english", ttsVoice: "troy" });
  assert.deepEqual(c.modelOrder, [...DEFAULT_MODEL_ORDER]);
  const custom = loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_CUSTOM_BASE_URL: "http://127.0.0.1:1234/v1", IMPEX_CUSTOM_MODEL: "m" }).custom;
  assert.deepEqual(custom, { baseUrl: "http://127.0.0.1:1234/v1", model: "m", name: "Custom", vision: false, priceIn: 0, priceOut: 0, maxOutputTokens: 8192, historyChars: 200_000 });
  const stt = loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_LOCAL_STT_URL: "http://127.0.0.1:8178/inference" }).voice.localStt;
  assert.deepEqual(stt, { url: "http://127.0.0.1:8178/inference", model: "whisper" });
});

test("a wrong value is still reported with the table's text, never the value", () => {
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_MAX_STEPS: "9999-secret" }), (e: Error) =>
    e.message.includes(`IMPEX_MAX_STEPS: expected ${settingNamed("IMPEX_MAX_STEPS")!.values}`) && !e.message.includes("9999-secret"));
});

test("safety defaults stay in the table: ask, $0, nothing paid, no outreach", () => {
  assert.equal(settingNamed("IMPEX_AUTONOMY")!.default, "ask");
  assert.equal(settingNamed("IMPEX_DAILY_BUDGET_USD")!.default, "0");
  assert.equal(settingNamed("IMPEX_PAID_SERVICES")!.default, undefined);
  for (const n of ["IMPEX_BUSINESS_OS", "IMPEX_SALES", "IMPEX_SALES_OPERATIONS", "IMPEX_PC_CONTROL", "IMPEX_SELF_IMPROVE", "IMPEX_CLAUDE_FIX"]) {
    assert.equal(settingNamed(n)!.default, "off", n);
  }
});

test("every model provider is in the default order, and each has its key, model and address rows", () => {
  for (const p of FREE_PROVIDERS) {
    if (p.outside) { assert.ok(!DEFAULT_MODEL_ORDER.includes(p.id) && settingNamed(p.keyEnv!)?.secret, p.id); continue; } // ADR-0416
    assert.ok(DEFAULT_MODEL_ORDER.includes(p.id), `${p.id} in DEFAULT_MODEL_ORDER`);
    if (p.keyEnv) assert.ok(settingNamed(p.keyEnv)?.secret, p.keyEnv);
    const pin = p.id === "ollama" ? "OLLAMA_MODEL" : `IMPEX_${p.id.toUpperCase()}_MODEL`;
    const url = p.id === "ollama" ? "OLLAMA_BASE_URL" : `IMPEX_${p.id.toUpperCase()}_BASE_URL`;
    assert.ok(settingNamed(pin) && settingNamed(url)?.default === p.baseUrl, p.id);
  }
});

test(".env.example sets nothing but an empty GROQ_API_KEY, so copying it to .env changes no behaviour", () => {
  assert.deepEqual({ ...parseEnv(renderEnvExample()) }, { GROQ_API_KEY: "" });
});

test("the generated files are up to date (npm run settings:docs writes them)", async () => {
  for (const [file, text] of Object.entries(await generatedFiles())) {
    const onDisk = fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
    assert.ok(onDisk === text, `${file} is out of date: run npm run settings:docs`);
  }
  // Writing them again gives the same text.
  assert.deepEqual(await generatedFiles(), await generatedFiles());
});
