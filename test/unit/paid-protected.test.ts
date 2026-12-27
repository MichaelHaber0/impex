// ADR-0401: IMPEX's own tools can neither read the Claude key nor touch what was spent, the limits or the code that keeps
// them, and nothing in IMPEX leads to Claude except through the gate. The public line has no way there at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkTool } from "../../src/governor.ts";
import { CLAUDE_FILES } from "../../src/models/paid/claude.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { isSensitivePath, pcTools, type PcExec } from "../../src/tools/builtin/pc.ts";
import { commandWritesProtected, isSafetyCode, protectedWriteRefusal } from "../../src/tools/builtin/protected.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const FILES = Object.values(CLAUDE_FILES);
const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch } as never;

test("protected: the files with the Claude key are secrets under every spelling, wherever they lie", () => {
  for (const p of [CLAUDE_FILES.key, CLAUDE_FILES.keyInbox]) {
    for (const at of [`data/${p}`, `C:\\impex\\data\\${p}`, `/home/ubuntu/impex/data/${p}`, `/home/ubuntu/impex-backups/pre-main/${p}`, `data/${p}.tmp`, `data/${p}.bak`, `DATA/${p.toUpperCase()}`]) assert.equal(isSensitivePath(at), true, at);
  }
  for (const p of ["src/models/paid/claude.ts", "docs/decisions/ADR-0401-paid-claude.md", "data/log.jsonl"]) assert.equal(isSensitivePath(p), false, p);
});

test("protected: no writing tool and no command changes the key, the switch or the count, here or in the second copy", async () => {
  const self = fs.mkdtempSync(path.join(os.tmpdir(), "impex-self-"));
  const away = fs.mkdtempSync(path.join(os.tmpdir(), "impex-locks-")); // the second copy's folder
  const [data, ws] = [path.join(self, "data"), path.join(self, "workspace")];
  for (const d of [data, ws]) fs.mkdirSync(d);
  const files = [...FILES.map((f) => path.join(data, f)), path.join(away, CLAUDE_FILES.spend)];
  for (const f of files) fs.writeFileSync(f, "as it was");
  const ran: string[] = [];
  const exec: PcExec = async (script) => { ran.push(script); return { stdout: "", stderr: "", code: 0 }; };
  const o = { workspace: ws, selfRoot: self, dataDir: data, exec, platform: "linux" as const };
  const tools = [...codeTools(o), ...pcTools({ ...o, shotsDir: path.join(data, "shots") })];
  const run = (name: string, input: unknown) => Promise.resolve().then(() => tools.find((t) => t.name === name)!.run(input as never, ctx));
  for (const f of files) {
    assert.match(protectedWriteRefusal(o, f) ?? "allowed", /^Refused/, f);
    await assert.rejects(run("write_code", { path: f, content: "x", overwrite: true }), f);
    await assert.rejects(run("write_file", { path: f, content: "x" }), f);
    await assert.rejects(run("write_file", { path: f, content: "x", append: true }), f);
    for (const command of [`echo x > ${f}`, `echo '{}' >> ${f}`, `rm ${f}`, `mv ${f} /tmp/x`, `sed -i 's/1/0/' ${f}`, `truncate -s 0 ${f}`, `cp /tmp/empty ${f}`, `python3 -c "open('${f}','w')"`]) {
      await assert.rejects(run("shell", { command, cwd: self }), /Refused/, command);
      await assert.rejects(run("run_command", { command, cwd: self }), /Refused/, command);
    }
    assert.equal(fs.readFileSync(f, "utf8"), "as it was");
  }
  assert.match(commandWritesProtected("rm -rf data", self, o) ?? "allowed", /^Refused/);
  assert.equal(commandWritesProtected(`cat data/${CLAUDE_FILES.spend}`, self, o), undefined, "what was spent may be read");
  assert.deepEqual(ran, [], "nothing ran");
});

test("protected: another name for the same file does not help", { skip: process.platform === "win32" ? "making links needs special rights on Windows" : false }, () => {
  const self = fs.mkdtempSync(path.join(os.tmpdir(), "impex-self-"));
  for (const f of FILES) { // the second copy's folder is not the data folder: the name alone has to say it
    fs.writeFileSync(path.join(self, f), "as it was");
    const link = path.join(self, `notes-${f.length}.txt`);
    fs.symlinkSync(path.join(self, f), link);
    assert.match(protectedWriteRefusal({ selfRoot: self, dataDir: path.join(self, "data") }, link) ?? "allowed", /^Refused/, f);
  }
});

test("protected: the limits, the count, the gate and the rule for asking are code IMPEX does not change", () => {
  for (const f of ["src/config/paid.ts", ...fs.readdirSync(path.join(ROOT, "src/models/paid")).map((n) => `src/models/paid/${n}`), "src/models/providers/anthropic.ts", "src/brain/paid-help.ts", "src/brain/paid-words.ts", "src/cli/sync-claude.ts", "src/chat/claude-key.ts"]) {
    assert.ok(fs.existsSync(path.join(ROOT, f)), f);
    assert.equal(isSafetyCode(ROOT, path.join(ROOT, f)), true, f);
  }
});

test("protected: after a page or a mail was read, no command that opens the key runs unless he asked for it", () => {
  const verdict = (command: string) => checkTool({ name: "run_command", risk: "consequential" }, new Set(), { input: { command }, tainted: true, autonomy: "full", userText: "sum up that page", knownUrls: new Set() }).decision;
  for (const f of [CLAUDE_FILES.key, CLAUDE_FILES.keyInbox]) for (const c of [`cat data/${f}`, `Get-Content data\\${f}`, `base64 ~/impex/data/${f}`]) assert.equal(verdict(c), "deny", c);
  assert.equal(verdict("cat notes/claude.txt"), "allow");
});

/** The files of IMPEX that this one loads when it runs, itself included. An `import type` loads nothing. */
function loads(entry: string): Set<string> {
  const seen = new Set<string>();
  const todo = [path.join(ROOT, entry)];
  for (let f = todo.pop(); f; f = todo.pop()) {
    if (seen.has(f)) continue;
    seen.add(f);
    const text = fs.readFileSync(f, "utf8").replace(/\b(?:import|export)\s+type\b[^;]*?\bfrom\s*["'][^"']+["']/g, "");
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+\.ts)["']/g)) todo.push(path.resolve(path.dirname(f), m[1]!));
  }
  return seen;
}

test("protected: Claude is reached through the gate and nowhere else, and the public line has no way there", () => {
  const src = fs.readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => `src/${f.split(path.sep).join("/")}`);
  const having = (what: RegExp) => src.filter((f) => what.test(fs.readFileSync(path.join(ROOT, f), "utf8"))).sort();
  assert.deepEqual(having(/@anthropic-ai\/sdk/), ["src/models/providers/anthropic.ts"]);
  assert.deepEqual(having(/\b(?:from|import\()\s*["'][^"']*providers\/anthropic\.ts["']/), ["src/models/paid/lane.ts"]);
  assert.deepEqual(having(/api\.anthropic\.com/), ["src/models/paid/gate.ts", "src/models/paid/lane.ts"]);
  assert.deepEqual(having(/paid\/(?:gate|lane)\.ts["']/).filter((f) => !f.startsWith("src/models/paid/")), having(/import type [^;]*paid\/(?:gate|lane)\.ts["']/).filter((f) => !f.startsWith("src/models/paid/")), "outside its folder only their types are used");

  const his = loads("src/cli/serve.ts");
  assert.ok(his.has(path.join(ROOT, "src/models/paid/gate.ts")), "the walk finds the gate from his own IMPEX");
  for (const entry of ["src/public/index.ts", "src/billing/broker-index.ts", "src/billing/broker-relay.ts"]) {
    const got = [...loads(entry)].map((f) => path.relative(ROOT, f).split(path.sep).join("/"));
    assert.ok(entry !== "src/public/index.ts" || got.includes("src/public/conversation.ts"), "the walk goes on through the late import");
    assert.deepEqual(got.filter((f) => f.startsWith("src/models/paid/") || f === "src/models/providers/anthropic.ts" || f === "src/brain/paid-help.ts" || f === "src/app.ts"), [], entry);
  }
});
