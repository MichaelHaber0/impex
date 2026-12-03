// Chrome runs web pages (with --no-sandbox on Linux): it is started without IMPEX's keys and tokens in its environment.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkUi } from "../../src/http/ui-check.ts";

test("the UI check's Chrome gets no IMPEX keys or tokens", { skip: process.platform === "win32" ? "a shebang script stands in for Chrome" : false }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chrome-env-"));
  const seen = path.join(dir, "env.json");
  const fake = path.join(dir, "chrome");
  // Records its environment, then answers like Chrome with a port nobody listens on, so the check ends quickly.
  fs.writeFileSync(fake, `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.env));
const profile = process.argv.find((a) => a.startsWith("--user-data-dir="))?.slice(16);
if (profile) fs.writeFileSync(path.join(profile, "DevToolsActivePort"), "1\\n/devtools/browser/x\\n");
`, { mode: 0o755 });
  const saved = { key: process.env.GROQ_API_KEY, token: process.env.IMPEX_API_TOKEN };
  process.env.GROQ_API_KEY = "canary-key";
  process.env.IMPEX_API_TOKEN = "canary-token";
  try {
    await checkUi("http://127.0.0.1:1", "t", { chrome: fake, timeoutMs: 5_000 }).catch(() => undefined);
    const env = JSON.parse(fs.readFileSync(seen, "utf8")) as Record<string, string>;
    assert.ok(env.PATH, "an ordinary environment otherwise");
    assert.doesNotMatch(JSON.stringify(env), /canary/);
  } finally {
    if (saved.key === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = saved.key;
    if (saved.token === undefined) delete process.env.IMPEX_API_TOKEN; else process.env.IMPEX_API_TOKEN = saved.token;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a Chrome that exits while starting is reported at once, not after the whole start-up wait", { skip: process.platform === "win32" ? "a shebang script stands in for Chrome" : false }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chrome-exit-"));
  const fake = path.join(dir, "chrome");
  fs.writeFileSync(fake, `#!${process.execPath}\nprocess.exit(3);\n`, { mode: 0o755 });
  try {
    const started = Date.now();
    const r = await checkUi("http://127.0.0.1:1", "t", { chrome: fake, timeoutMs: 5_000 });
    assert.equal(r.ok, false);
    assert.match(r.problems.join("\n"), /exited while starting/);
    assert.ok(Date.now() - started < 8_000, "no waiting for a port from a process that is gone");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
