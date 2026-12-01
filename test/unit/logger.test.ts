import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLogger, redact, redactRecord } from "../../src/shared/logger.ts";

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
