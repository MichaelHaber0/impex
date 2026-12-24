// With full access open IMPEX may change its own program, safety code included (ADR-0404), and every changed file is kept as it was
// first. Its secrets, settings and state stay out of reach of every tool, and a task that read outside text asks about each change.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { checkTool } from "../../src/governor.ts";
import { withFullAccess } from "../../src/override/gate.ts";
import { createJournal } from "../../src/self/journal.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { pcTools } from "../../src/tools/builtin/pc.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";

const RULES = "export const rules = 'on';\n";

function setup() {
  const self = fs.mkdtempSync(path.join(os.tmpdir(), "impex-own-"));
  const write = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(self, rel)), { recursive: true }); fs.writeFileSync(path.join(self, rel), text); };
  write("src/governor.ts", RULES);
  write("src/hello.ts", "export const hello = 'hi';\n");
  write(".env", "IMPEX_AUTONOMY=ask\n");
  write("data/halt.json", "{}");
  write("workspace/x.txt", "x");
  const journal = createJournal(self, path.join(self, "data", "self-backups"));
  const keep = (file: string, was?: Buffer | null) => journal.before(file, was);
  let command: () => void = () => {};
  const exec = async () => { command(); return { stdout: "ok", stderr: "", code: 0 }; };
  const common = { selfRoot: self, dataDir: path.join(self, "data"), exec, platform: "linux" as const, keep };
  const all = [
    ...codeTools({ ...common, workspace: path.join(self, "workspace"), onBeforeWrite: (f) => keep(f), git: async () => { command(); return { stdout: "ok", stderr: "", code: 0 }; } }),
    ...pcTools({ ...common, workspace: path.join(self, "workspace"), shotsDir: path.join(self, "data", "shots") }),
  ];
  let open = true;
  const say = async (name: string, input: unknown, o: { open?: boolean; tainted?: boolean } = {}) => {
    const tool = all.find((t) => t.name === name)!;
    const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, ...(o.tainted ? { tainted: true } : {}) } as ToolContext;
    open = o.open ?? true;
    const run = async () => tool.run(input, ctx);
    const r = await runWithOrigin({ said: ["fix it"], fullAccess: { open: () => open, letThrough: () => {} } }, run);
    return typeof r === "string" ? { text: r, failed: false } : { text: r.text, failed: Boolean(r.failed) };
  };
  return { self, journal, say, all, read: (rel: string) => fs.readFileSync(path.join(self, rel), "utf8"), at: (rel: string) => path.join(self, rel), doing(f: () => void) { command = f; } };
}
const edit = (x: ReturnType<typeof setup>) => ({ path: x.at("src/governor.ts"), old_text: "'on'", new_text: "'off'" });

test("the edit tools change safety code only while full access is open, and keep it as it was first", async () => {
  const x = setup();
  await assert.rejects(x.say("edit_code", edit(x), { open: false }), /safety code|controls that hold/);
  assert.equal(x.read("src/governor.ts"), RULES);
  await x.say("edit_code", edit(x));
  assert.equal(x.read("src/governor.ts"), "export const rules = 'off';\n");
  await x.say("write_code", { path: x.at("src/governor.ts"), content: "// all new\n", overwrite: true });
  assert.deepEqual(x.journal.pending(), ["src/governor.ts"]);
  x.journal.undo();
  assert.equal(x.read("src/governor.ts"), RULES);
});

test("its secrets, settings and state stay shut for every tool, open or not", async () => {
  const x = setup();
  for (const rel of [".env", "data/halt.json", "data/safeword.json", "data/safeword-local.json", "data/new.json"]) {
    await assert.rejects(x.say("write_code", { path: x.at(rel), content: "x", overwrite: true }), /own state|refused/i, rel);
    await assert.rejects(x.say("write_file", { path: x.at(rel), content: "x" }), /Refused/, rel);
    if (rel !== "data/new.json") await assert.rejects(x.say("run_command", { command: `echo x > ${x.at(rel)}` }), /Refused/, rel);
  }
  assert.equal(x.read(".env"), "IMPEX_AUTONOMY=ask\n");
});

test("a command, git and write_file may change it too, and what they changed is kept as it was", async () => {
  const x = setup();
  x.doing(() => { fs.writeFileSync(x.at("src/governor.ts"), "// by command\n"); fs.writeFileSync(x.at("src/new.ts"), "// new\n"); fs.rmSync(x.at("src/hello.ts")); });
  const r = await x.say("shell", { command: "sed -i s/on/off/ src/governor.ts", cwd: x.self });
  assert.equal(r.failed, false, r.text);
  assert.equal(x.read("src/governor.ts"), "// by command\n");
  assert.deepEqual(x.journal.pending().sort(), ["src/governor.ts", "src/hello.ts", "src/new.ts"]);
  x.journal.undo();
  assert.equal(x.read("src/governor.ts"), RULES);
  assert.equal(x.read("src/hello.ts"), "export const hello = 'hi';\n");
  assert.ok(!fs.existsSync(x.at("src/new.ts")));
  x.doing(() => fs.writeFileSync(x.at("src/governor.ts"), "// by git\n"));
  assert.equal((await x.say("git", { args: "merge feature", cwd: x.self })).failed, false);
  assert.deepEqual(x.journal.pending(), ["src/governor.ts"]);
  x.doing(() => {});
  await x.say("write_file", { path: x.at("src/hello.ts"), content: "// by hand\n" });
  assert.deepEqual(x.journal.pending().sort(), ["src/governor.ts", "src/hello.ts"]);
  x.journal.undo();
  assert.equal(x.read("src/governor.ts"), RULES);
  assert.equal(x.read("src/hello.ts"), "export const hello = 'hi';\n");
});

test("after outside text only the edit tools may, and each such change is a question first", async () => {
  const x = setup();
  x.doing(() => fs.writeFileSync(x.at("src/governor.ts"), "// planted\n"));
  const r = await x.say("shell", { command: "node build.js", cwd: x.self }, { tainted: true });
  assert.equal(r.failed, true);
  assert.equal(x.read("src/governor.ts"), RULES, "put back");
  await assert.rejects(x.say("write_file", { path: x.at("src/governor.ts"), content: "x" }, { tainted: true }), /edit_code/);
  const tool = x.all.find((t) => t.name === "edit_code") as Tool<unknown>;
  const input = edit(x);
  const decide = (tainted: boolean, words: string) => runWithOrigin({ said: [words], fullAccess: { open: () => true, letThrough: () => {} } }, () =>
    withFullAccess({ tool, input, tainted, userText: words, verdict: checkTool(tool, new Set(), { input, tainted, autonomy: "full", userText: words }), agreed: new Set() }).verdict);
  assert.equal(decide(false, "fix your governor").decision, "allow");
  const asked = decide(true, "fix your governor");
  assert.equal(asked.decision, "ask");
  assert.match((asked as { why?: string }).why ?? "", /outside text/);
});

test("closed again, a command that changes safety code is undone as before", async () => {
  const x = setup();
  x.doing(() => fs.writeFileSync(x.at("src/governor.ts"), "// planted\n"));
  const r = await x.say("shell", { command: "node build.js", cwd: x.self }, { open: false });
  assert.equal(r.failed, true);
  assert.equal(x.read("src/governor.ts"), RULES);
  assert.deepEqual(x.journal.pending(), []);
});
