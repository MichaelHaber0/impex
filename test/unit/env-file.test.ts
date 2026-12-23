import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { backupEnvFile, duplicateSettings, envAssignments, loadEnvFile, loadedEnvFile, readEnvText, withSetting, withoutDuplicates, writeEnvText } from "../../src/config/env-file.ts";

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

test("E-1765: a name with nothing but a blank after it is empty, and the next setting is still read", () => {
  const env: Record<string, string | undefined> = {};
  const text = "IMPEX_SALES= \nIMPEX_AUTONOMY=ask\r\n\texport GROQ_API_KEY = \t \r\nIMPEX_API_PORT=7711 # mine\n\nNOTE=\"two\nlines= \"\nIMPEX_TIMEZONE= ";
  loadEnvFile(file(Buffer.from(text)), env);
  assert.deepEqual(env, { IMPEX_SALES: "", IMPEX_AUTONOMY: "ask", GROQ_API_KEY: "", IMPEX_API_PORT: "7711", NOTE: "two\nlines= ", IMPEX_TIMEZONE: "" });
  assert.match(withSetting(text, "IMPEX_SALES", "off"), /^IMPEX_SALES=off\nIMPEX_AUTONOMY=ask\r?\n/, "and a rewrite, which is checked against what was read, still works");
});

// S-06: rewriting .env. What the loader reads must not change unless the change means it to.

test("a setting written twice is found with its line numbers; comments and the inside of a quoted value are not settings", () => {
  const text = "# IMPEX_API_TOKEN=old\nIMPEX_API_TOKEN=first\nKEY=\"line one\nIMPEX_API_TOKEN=inside the quote\"\nGROQ_API_KEY=g\nIMPEX_API_TOKEN=second\n";
  assert.deepEqual(envAssignments(text).map((a) => [a.name, a.start, a.end]), [["IMPEX_API_TOKEN", 1, 1], ["KEY", 2, 3], ["GROQ_API_KEY", 4, 4], ["IMPEX_API_TOKEN", 5, 5]]);
  assert.deepEqual(duplicateSettings(text), [{ name: "IMPEX_API_TOKEN", lines: [2, 6], same: false, emptyWins: false }]);
  assert.equal(parseEnv(text).IMPEX_API_TOKEN, "second"); // the loader uses the last line: that one is kept
});

test("removing repeated lines keeps the last one, the line endings and every value the loader reads", () => {
  const text = "IMPEX_API_TOKEN=first\r\n# keep this comment\r\nA=1\r\nIMPEX_API_TOKEN=second\r\nA=1\r\nB=2";
  const r = withoutDuplicates(text);
  assert.equal(r.text, "# keep this comment\r\nIMPEX_API_TOKEN=second\r\nA=1\r\nB=2");
  assert.deepEqual(r.fixed.sort(), ["A", "IMPEX_API_TOKEN"]);
  assert.deepEqual(parseEnv(r.text), parseEnv(text));
});

test("when the line in use is empty and an earlier one has a value, IMPEX does not guess which was meant", () => {
  const text = "GROQ_API_KEY=gsk_pasted\nGROQ_API_KEY=\nA=1\nA=2\n";
  assert.deepEqual(duplicateSettings(text).map((d) => [d.name, d.emptyWins]), [["GROQ_API_KEY", true], ["A", false]]);
  const r = withoutDuplicates(text);
  assert.equal(r.text, "GROQ_API_KEY=gsk_pasted\nGROQ_API_KEY=\nA=2\n");
  assert.deepEqual(r.left, ["GROQ_API_KEY"]);
});

test("setting one value replaces its line or adds one, quotes a path with spaces, and refuses what cannot read back", () => {
  assert.equal(withSetting("A=1\nIMPEX_DATA_DIR=./data\nB=2\n", "IMPEX_DATA_DIR", "C:\\Users\\Mike\\AppData\\Local\\IMPEX\\data"), "A=1\nIMPEX_DATA_DIR=C:\\Users\\Mike\\AppData\\Local\\IMPEX\\data\nB=2\n");
  assert.equal(withSetting("A=1", "IMPEX_DATA_DIR", "/home/x/.local/share/impex/data"), "A=1\nIMPEX_DATA_DIR=/home/x/.local/share/impex/data\n");
  assert.equal(withSetting("A=1\r\n", "D", "C:\\Users\\Mike Haber\\data #1"), "A=1\r\nD='C:\\Users\\Mike Haber\\data #1'\r\n");
  assert.equal(parseEnv(withSetting("", "D", "C:\\new\\data")).D, "C:\\new\\data"); // no escapes: \n stays two characters
  assert.equal(withSetting("D=1\nX=2\nD=3\n", "D", "4"), "X=2\nD=4\n");
  assert.throws(() => withSetting("", "D", "it's a path with spaces"), /cannot be written/);
});

test("a rewrite keeps the file's encoding (UTF-16 from PowerShell, UTF-8 with BOM) and a dated backup holds the old text", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-env-"));
  const f = path.join(dir, ".env");
  fs.writeFileSync(f, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("A=1\r\nA=2\r\n", "utf16le")]));
  const read = readEnvText(f)!;
  assert.equal(read.encoding, "utf16le-bom");
  const backup = backupEnvFile(f, new Date("2026-12-04T19:55:00Z"));
  assert.equal(path.basename(backup), ".env.backup-20261204-195500");
  writeEnvText(f, withoutDuplicates(read.text).text, read.encoding);
  assert.deepEqual([...fs.readFileSync(f).subarray(0, 2)], [0xff, 0xfe]);
  assert.equal(readEnvText(f)!.text, "A=2\r\n");
  assert.equal(readEnvText(backup)!.text, "A=1\r\nA=2\r\n");
  assert.equal(path.basename(backupEnvFile(f, new Date("2026-12-04T19:55:00Z"))), ".env.backup-20261204-195500-1"); // never overwrites a backup
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.includes("tmp")), []);
  fs.writeFileSync(f, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("B=1\n")]));
  const bom = readEnvText(f)!;
  writeEnvText(f, withSetting(bom.text, "C", "2"), bom.encoding);
  assert.deepEqual([...fs.readFileSync(f).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});

test("the .env this process loaded its settings from is remembered, for the setup fixes", () => {
  const f = file(Buffer.from("IMPEX_TEST_LOADED_FROM=1\n"));
  loadEnvFile(f, {});
  assert.notEqual(loadedEnvFile(), path.resolve(f)); // loading into another object is not "this process's settings"
  try {
    loadEnvFile(f);
    assert.equal(loadedEnvFile(), path.resolve(f));
  } finally {
    delete process.env.IMPEX_TEST_LOADED_FROM;
  }
});
