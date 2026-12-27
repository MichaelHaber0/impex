// First run (ADR-0103): a new person gets a working setup without editing a file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { loadConfig } from "../../src/config/index.ts";
import { ensureEnvFile, ensureFirstRun, firstRunSettings, isFreshInstall } from "../../src/setup/first-run.ts";
import { runSetup } from "../../src/cli/setup.ts";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-first-")), ".env");
const tok = () => "T".repeat(32);

test("a fresh install gets a sign-in code, the recommended defaults and no keys", () => {
  assert.deepEqual(firstRunSettings({}, tok, { platform: "win32" }), ["IMPEX_API_TOKEN=" + tok(), "IMPEX_PC_CONTROL=on", "IMPEX_SELF_IMPROVE=on", "IMPEX_AUTONOMY=auto"]);
  // PC control drives Windows; elsewhere it is not switched on.
  assert.deepEqual(firstRunSettings({}, tok, { platform: "linux" }), ["IMPEX_API_TOKEN=" + tok(), "IMPEX_SELF_IMPROVE=on", "IMPEX_AUTONOMY=auto"]);
});

test("a copy that was already set up keeps its own choices, even when it left autonomy out", () => {
  const mine = { IMPEX_API_TOKEN: "mine-mine-mine-mine-mine-mine" };
  assert.equal(isFreshInstall(mine), false);
  const lines = firstRunSettings(mine, tok, { platform: "win32" });
  assert.deepEqual(lines, ["IMPEX_PC_CONTROL=on", "IMPEX_SELF_IMPROVE=on"]); // the two `setup:desktop` always added
  assert.ok(!lines.some((l) => l.startsWith("IMPEX_AUTONOMY") || l.startsWith("IMPEX_API_TOKEN")));
  assert.deepEqual(firstRunSettings({ ...mine, IMPEX_PC_CONTROL: "off", IMPEX_SELF_IMPROVE: "off" }, tok, { platform: "win32" }), []);
});

test("ensureEnvFile makes a .env that loads with no key at all, and is safe to run again", () => {
  const file = tmp();
  const first = ensureEnvFile(file, { newToken: tok, platform: "win32" });
  assert.equal(first.created, true);
  assert.deepEqual(first.added, ["IMPEX_API_TOKEN", "IMPEX_PC_CONTROL", "IMPEX_SELF_IMPROVE", "IMPEX_AUTONOMY"]);
  const env = parseEnv(fs.readFileSync(file, "utf8"));
  assert.equal(env.IMPEX_AUTONOMY, "auto");
  assert.equal(env.GROQ_API_KEY, undefined); // never a key
  const config = loadConfig(env);
  assert.equal(config.autonomy, "auto");
  assert.equal(config.pcControl, true);
  assert.ok(config.keyless);
  const again = ensureEnvFile(file, { newToken: () => "X".repeat(32), platform: "win32" });
  assert.deepEqual(again, { created: false, added: [] });
  assert.equal(parseEnv(fs.readFileSync(file, "utf8")).IMPEX_API_TOKEN, tok()); // the code did not change
});

test("it never changes a value that is already there, and keeps a UTF-16 file UTF-16", () => {
  const file = tmp();
  fs.writeFileSync(file, Buffer.from("﻿GROQ_API_KEY=gsk_mine\r\nIMPEX_AUTONOMY=ask\r\n", "utf16le"));
  const r = ensureEnvFile(file, { newToken: tok, platform: "win32" });
  assert.ok(!r.added.includes("IMPEX_AUTONOMY") && !r.created);
  const buf = fs.readFileSync(file);
  assert.equal(buf[0], 0xff); // still UTF-16 with its BOM
  const text = buf.toString("utf16le").replace(/^﻿/, "");
  assert.match(text, /GROQ_API_KEY=gsk_mine/);
  assert.match(text, /IMPEX_AUTONOMY=ask/);
  assert.match(text, /IMPEX_API_TOKEN=T{32}/);
});

test("E-1765: a sign-in code below a name with nothing but a blank after it is seen: no second one is added", () => {
  const setUp = tmp(), text = `GROQ_API_KEY= \nIMPEX_API_TOKEN=${"a".repeat(30)}\n`;
  fs.writeFileSync(setUp, text);
  assert.deepEqual(ensureFirstRun(setUp, {}, { newToken: tok, platform: "win32" }), { created: false, added: [] });
  assert.equal(fs.readFileSync(setUp, "utf8"), text);
  assert.deepEqual(ensureEnvFile(setUp, { newToken: tok, platform: "win32" }).added, ["IMPEX_PC_CONTROL", "IMPEX_SELF_IMPROVE"]);
});

test("starting the window makes .env only on a copy that was never set up", () => {
  const fresh = tmp();
  assert.equal(ensureFirstRun(fresh, {}, { newToken: tok, platform: "win32" }).created, true);
  const setUp = tmp();
  fs.writeFileSync(setUp, "IMPEX_API_TOKEN=" + "a".repeat(30) + "\n");
  const before = fs.readFileSync(setUp, "utf8");
  assert.deepEqual(ensureFirstRun(setUp, {}, { newToken: tok, platform: "win32" }), { created: false, added: [] });
  assert.equal(fs.readFileSync(setUp, "utf8"), before); // not even PC control is added behind someone's back
  const viaShell = tmp();
  assert.deepEqual(ensureFirstRun(viaShell, { IMPEX_API_TOKEN: "s".repeat(30) }, { newToken: tok }), { created: false, added: [] });
  assert.equal(fs.existsSync(viaShell), false); // the token came from the shell: nothing to make
});

test("npm run setup says what it did, never prints a key, and reports a bad setting in plain words", () => {
  const root = path.dirname(tmp());
  // Run from another IMPEX folder that has a stored key (as on Michael's PC): setup must read the folder it sets up.
  const elsewhere = path.dirname(tmp());
  fs.mkdirSync(path.join(elsewhere, "data"), { recursive: true });
  fs.writeFileSync(path.join(elsewhere, "data", "model-keys.json"), JSON.stringify({ GROQ_API_KEY: "gsk_fromanotherfolder" }));
  const cwd = process.cwd();
  const savedGroq = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  process.chdir(elsewhere);
  try {
  const lines: string[] = [];
  let icons = 0;
  const code = runSetup({ root, platform: "win32", out: (l) => lines.push(l), shortcuts: () => { icons += 1; } });
  assert.equal(code, 0);
  assert.equal(icons, 1);
  const text = lines.join("\n");
  assert.match(text, /Made \.env/);
  assert.match(text, /No free model key yet/); // the note about open endpoints
  assert.doesNotMatch(text, /IMPEX_API_TOKEN=|[A-Za-z0-9_-]{32}/);
  lines.length = 0;
  assert.equal(runSetup({ root, platform: "linux", out: (l) => lines.push(l) }), 0);
  assert.match(lines.join("\n"), /already set up; nothing changed/);
  fs.appendFileSync(path.join(root, ".env"), "IMPEX_API_PORT=banana\n");
  lines.length = 0;
  const saved = process.env.IMPEX_API_PORT;
  try {
    assert.equal(runSetup({ root, platform: "linux", out: (l) => lines.push(l) }), 1);
  } finally {
    if (saved === undefined) delete process.env.IMPEX_API_PORT; else process.env.IMPEX_API_PORT = saved;
  }
  assert.match(lines.join("\n"), /IMPEX_API_PORT/);
  assert.match(lines.join("\n"), /What to do:/);
  } finally {
    process.chdir(cwd);
    if (savedGroq === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = savedGroq;
  }
});
