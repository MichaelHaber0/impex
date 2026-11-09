import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnvFile } from "../../src/config/env-file.ts";

function file(content: Buffer): string {
  const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-env-")), ".env");
  fs.writeFileSync(p, content);
  return p;
}

test("plain UTF-8 .env loads; existing variables win", () => {
  const env: Record<string, string | undefined> = { B: "shell" };
  assert.equal(loadEnvFile(file(Buffer.from("A=1\nB=file\n")), env), true);
  assert.deepEqual(env, { A: "1", B: "shell" });
});

test("UTF-8 BOM does not swallow the first variable", () => {
  const env: Record<string, string | undefined> = {};
  loadEnvFile(file(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("ANTHROPIC_API_KEY=k1\n")])), env);
  assert.equal(env.ANTHROPIC_API_KEY, "k1");
});

test("UTF-16 LE (PowerShell 5.1 `>`) is decoded", () => {
  const env: Record<string, string | undefined> = {};
  loadEnvFile(file(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("GROQ_API_KEY=g1\r\n", "utf16le")])), env);
  assert.equal(env.GROQ_API_KEY, "g1");
});

test("missing file returns false and changes nothing", () => {
  const env: Record<string, string | undefined> = {};
  assert.equal(loadEnvFile(path.join(os.tmpdir(), "definitely-missing-impex.env"), env), false);
  assert.deepEqual(env, {});
});
