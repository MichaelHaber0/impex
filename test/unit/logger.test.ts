import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLogger, redact, redactRecord, redactValue } from "../../src/shared/logger.ts";

function tmpFile(...parts: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-log-"));
  return path.join(dir, ...parts);
}

function lines(file: string): Record<string, unknown>[] {
  return fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
}

test("redacts exact secret values", () => {
  assert.equal(redact("key=abc123secret!", ["abc123secret!"]), "key=[REDACTED]");
});

test("ignores empty secrets", () => {
  assert.equal(redact("hello", [""]), "hello");
});

test("redacts key-shaped patterns", () => {
  const tail = redact("key sk-ant-usr-AbC12345.dEf67890/Gh+I135/79KlMnOpQrStUvWxYz12== end", []);
  assert.equal(tail, "key [REDACTED] end", "no part of a key after a dot or a slash stays (E-1896)");
  assert.equal(redact("see sk-ant-x/readme.md", []), "see [REDACTED]/readme.md");
  const out = redact("a sk-ant-api03-XYZ_1-q b gsk_ABC123 c", []);
  assert.equal(out, "a [REDACTED] b [REDACTED] c");
  // Keys Michael might paste into a chat: Pollinations, OpenAI, NVIDIA, Google, GitHub, Telegram, Brevo.
  const fake = ["sk_AbCdEfGhIjKlMnOpQrStUv12", "sk-proj-AbCdEfGhIjKlMnOpQrStUv12", "nvapi-AbCdEfGhIjKlMnOpQrStUv12", "AIzaSyAbCdEfGhIjKlMnOpQrStUv1234567", "ghp_AbCdEfGhIjKlMnOpQrStUv1234567890ab", "1234567890:AAAbCdEfGhIjKlMnOpQrStUv1234567890", "xkeysib-AbCdEfGhIjKlMnOpQrStUv12"];
  for (const k of fake) assert.equal(redact(`key ${k} here`, []), "key [REDACTED] here", k);
  // Ordinary words and ids are left alone.
  for (const s of ["risk_assessment", "task-1234", "sk_short", "a9178981-b0b3-4e32-8eae-df285df14026"]) assert.equal(redact(s, []), s);
});

test("writes JSON lines with ts, level, event and metadata", () => {
  const file = tmpFile("log.jsonl");
  const log = createLogger({ file, level: "info", secrets: [] });
  log.info("started", { providers: ["groq"] });
  const [line] = lines(file);
  assert.equal(line?.level, "info");
  assert.equal(line?.event, "started");
  assert.deepEqual(line?.providers, ["groq"]);
  assert.ok(typeof line?.ts === "string" && !Number.isNaN(Date.parse(line.ts)));
});

test("respects level", () => {
  const file = tmpFile("log.jsonl");
  const log = createLogger({ file, level: "info", secrets: [] });
  log.debug("noise");
  log.info("kept");
  assert.deepEqual(lines(file).map((l) => l.event), ["kept"]);
});

test("redacts secrets inside metadata", () => {
  const file = tmpFile("log.jsonl");
  const log = createLogger({ file, level: "debug", secrets: ["s3cr3t-value"] });
  log.error("boom", { detail: "header was s3cr3t-value" });
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /s3cr3t-value/);
});

test("warn and error echo one redacted line to stderr; info does not", () => {
  const file = tmpFile("log.jsonl");
  const written: string[] = [];
  const log = createLogger({ file, level: "debug", secrets: ["topsecret"], stderr: { write: (s) => written.push(s) } });
  log.info("quiet");
  log.warn("model_attempt_failed", { provider: "anthropic", detail: "bad topsecret" });
  assert.equal(written.length, 1);
  assert.match(written[0] ?? "", /^warn model_attempt_failed provider=anthropic/);
  assert.doesNotMatch(written[0] ?? "", /topsecret/);
  assert.ok(written[0]?.endsWith("\n"));
});

test("creates missing directory", () => {
  const file = tmpFile("nested", "deeper", "log.jsonl");
  createLogger({ file, level: "info", secrets: [] }).info("x");
  assert.ok(fs.existsSync(file));
});

test("logger.redact uses configured secrets", () => {
  const log = createLogger({ file: tmpFile("log.jsonl"), level: "info", secrets: ["zzz-key"] });
  assert.equal(log.redact("x zzz-key y"), "x [REDACTED] y");
});

test("stderr line omits undefined metadata", () => {
  const written: string[] = [];
  const log = createLogger({ file: tmpFile("log.jsonl"), level: "info", secrets: [], stderr: { write: (s) => written.push(s) } });
  log.warn("x", { a: 1, requestId: undefined });
  assert.equal(written[0], "warn x a=1\n");
});

test("records scrub a password said in words; ordinary talk about passwords stays readable (audit B-11)", () => {
  assert.equal(redactRecord("log in with email a@b.com, password is Secret1! ok", []), "log in with email a@b.com, password is [REDACTED] ok");
  assert.equal(redactRecord("Password: hunter22x", []), "Password: [REDACTED]");
  assert.equal(redactRecord("the password is required", []), "the password is required");
  assert.equal(redactRecord("the password is wrong", []), "the password is wrong");
  // the key-paste check in Telegram uses plain redact, so a normal sentence is never deleted
  assert.equal(redact("my password is Secret1!", []), "my password is Secret1!");
});

test("records: credentials handed to a command or config by name are redacted, ordinary fields are kept (audit 2026-12-02)", () => {
  // A task step as it is written to data/tasks.jsonl: the command sits inside a JSON string.
  const step = JSON.stringify({ tool: "server_shell", input: { command: "export AWS_ACCESS_KEY_ID=AKIAABCDEFGHIJKLMNOP AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY && HF_TOKEN=Zx9yW8vU7tS6rQ5pO4nM3lK2 aws s3 ls" } });
  const out = redactRecord(step, []);
  for (const leaked of ["AKIAABCDEFGHIJKLMNOP", "wJalrXUtnFEMI", "Zx9yW8vU7tS6rQ5pO4nM3lK2"]) assert.doesNotMatch(out, new RegExp(leaked), leaked);
  assert.match(out, /AWS_SECRET_ACCESS_KEY=\[REDACTED\]/);
  assert.match(out, /aws s3 ls/, "the rest of the command stays readable");
  assert.doesNotThrow(() => JSON.parse(out), "the record is still valid JSON");
  const cases: [string, RegExp][] = [
    ['{"input":{"apiKey":"q8Hk2Lm9Pz7Rt4Vw"}}', /q8Hk2Lm9/],
    ["curl https://api.example.com/v1?api_key=q8Hk2Lm9Pz7Rt4Vw&q=1", /q8Hk2Lm9/],
    ["oci setup --secret-key q8Hk2Lm9Pz7Rt4Vw --region eu", /q8Hk2Lm9/],
    ["tool --token=hunterhunter2 go", /hunterhunter2/],
    ["git clone https://bob:q8Hk2Lm9Pz@example.com/r.git", /q8Hk2Lm9Pz/],
    ["the bearer token is q8Hk2Lm9Pz7Rt4Vw0x", /q8Hk2Lm9/],
    [JSON.stringify({ text: JSON.stringify({ client_secret: "q8Hk2Lm9Pz7Rt4Vw" }) }), /q8Hk2Lm9/],
  ];
  for (const [text, secret] of cases) assert.doesNotMatch(redactRecord(text, []), secret, text);
  // Left alone: counts, references, plain names, ids and ordinary flags.
  for (const text of ['{"maxTokens":4096,"tokens":{"input":123456789}}', "echo $HF_TOKEN", '{"primaryKey":"customer_email"}', "keyboard=us-intl", "--max-tokens 4096", "--secret-name prod-db", "https://example.com:8443/a@b", "risk_assessment task-1234"]) {
    assert.equal(redactRecord(text, []), text, text);
  }
});

// ISSUES E-87: the serialized line was redacted, so `\"` after a secret was cut in half and the line no longer parsed.
test("E-87: a line whose secret sits before an escaped quote still parses, with the secret gone", () => {
  const file = tmpFile("log.jsonl");
  const log = createLogger({ file, level: "debug", secrets: ["Hunter2Secret!"] });
  log.info("asked", { request: 'say "password: Secret12!" now', other: 'password: Secret12\\" ok', cmd: 'export TOKEN="abc123def456" && run', known: 'x"Hunter2Secret!"y' });
  const [rec] = lines(file);
  assert.equal(rec!.request, 'say "password: [REDACTED]" now');
  assert.equal(rec!.other, 'password: [REDACTED]" ok');
  assert.equal(rec!.known, 'x"[REDACTED]"y');
  assert.doesNotMatch(JSON.stringify(rec), /Secret12|abc123def456|Hunter2/);
});

test("E-87: a value under a credential-named key is still removed; ordinary keys and values stay", () => {
  const hits = { n: 0 };
  const out = redactValue({ apiKey: "9f8e7d6c5b4a", nested: [{ HF_TOKEN: "hf-1234-5678" }], maxTokens: 4096, primaryKey: "customer_email", note: "ok", when: new Date(0) }, (t) => redactRecord(t, []), hits);
  assert.deepEqual(out, { apiKey: "[REDACTED]", nested: [{ HF_TOKEN: "[REDACTED]" }], maxTokens: 4096, primaryKey: "customer_email", note: "ok", when: "1970-01-01T00:00:00.000Z" });
  assert.equal(hits.n, 2);
});

test("E-87: a cycle or a repeated object does not throw", () => {
  const shared = { a: "x" };
  const cyc: Record<string, unknown> = { shared, again: shared };
  cyc.self = cyc;
  const out = redactValue(cyc, (t) => t) as Record<string, unknown>;
  assert.deepEqual(out.again, { a: "x" });
  assert.equal(out.self, undefined);
});
