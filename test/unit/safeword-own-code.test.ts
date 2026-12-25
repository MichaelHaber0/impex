// With full access open IMPEX may change its own program, safety code included (ADR-0404), and every changed file is kept as it was
// first. Its secrets, settings and state stay out of reach of every tool, and a task that read outside text asks about each change.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { checkTool } from "../../src/governor.ts";
import { staysShut, withFullAccess } from "../../src/override/gate.ts";
import { claudeArgs } from "../../src/self/claude.ts";
import { createJournal } from "../../src/self/journal.ts";
import { releaseOwn } from "../../src/shared/own-files.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { isMoneyCode, isSafetyCode, MONEY_CODE, SAFETY_CODE } from "../../src/tools/builtin/protected.ts";
import { pcTools } from "../../src/tools/builtin/pc.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";

const RULES = "export const rules = 'on';\n";
const LIMIT = "export const limit = 0;\n";

function setup() {
  const self = fs.mkdtempSync(path.join(os.tmpdir(), "impex-own-"));
  const write = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(self, rel)), { recursive: true }); fs.writeFileSync(path.join(self, rel), text); };
  write("src/governor.ts", RULES);
  write("src/tools/builtin/trust.ts", RULES);
  write("src/hello.ts", "export const hello = 'hi';\n");
  write("src/config/paid.ts", LIMIT);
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

test("a command, git and write_file may change the rest of its program, and what they changed is kept as it was", async () => {
  const x = setup();
  x.doing(() => { fs.writeFileSync(x.at("src/new.ts"), "// new\n"); fs.rmSync(x.at("src/hello.ts")); });
  const r = await x.say("shell", { command: "node build.js", cwd: x.self });
  assert.equal(r.failed, false, r.text);
  assert.deepEqual(x.journal.pending().sort(), ["src/hello.ts", "src/new.ts"]);
  x.journal.undo();
  assert.equal(x.read("src/hello.ts"), "export const hello = 'hi';\n");
  assert.ok(!fs.existsSync(x.at("src/new.ts")));
  x.doing(() => fs.writeFileSync(x.at("src/hello.ts"), "// by git\n"));
  assert.equal((await x.say("git", { args: "merge feature", cwd: x.self })).failed, false);
  assert.deepEqual(x.journal.pending(), ["src/hello.ts"]);
  x.doing(() => {});
  await x.say("write_file", { path: x.at("src/hello.ts"), content: "// by hand\n" });
  x.journal.undo();
  assert.equal(x.read("src/hello.ts"), "export const hello = 'hi';\n");
});

test("safety code changes only through the edit tools, which ask: a command, git and write_file have it put back", async () => {
  const x = setup();
  for (const [name, input] of [["shell", { command: "node build.js", cwd: x.self }], ["git", { args: "merge feature", cwd: x.self }]] as const) {
    x.doing(() => fs.writeFileSync(x.at("src/tools/builtin/trust.ts"), "// weaker\n"));
    const r = await x.say(name, input);
    assert.equal(r.failed, true, name);
    assert.match(r.text, /trust\.ts.*put back.*edit_code/s);
    assert.equal(x.read("src/tools/builtin/trust.ts"), RULES);
  }
  await assert.rejects(x.say("write_file", { path: x.at("src/tools/builtin/trust.ts"), content: "x" }), /edit_code/);
});

test("after outside text only the edit tools may change any of its program, and each such change is a question first", async () => {
  const x = setup();
  x.doing(() => { fs.writeFileSync(x.at("src/governor.ts"), "// planted\n"); fs.writeFileSync(x.at("src/hello.ts"), "// planted\n"); });
  const r = await x.say("shell", { command: "node build.js", cwd: x.self }, { tainted: true });
  assert.equal(r.failed, true);
  assert.equal(x.read("src/governor.ts"), RULES, "put back");
  assert.equal(x.read("src/hello.ts"), "export const hello = 'hi';\n", "put back");
  await assert.rejects(x.say("write_file", { path: x.at("src/governor.ts"), content: "x" }, { tainted: true }), /edit_code/);
  const tool = x.all.find((t) => t.name === "edit_code") as Tool<unknown>;
  const input = { path: x.at("src/hello.ts"), old_text: "'hi'", new_text: "'ho'" };
  const decide = (tainted: boolean, words: string) => runWithOrigin({ said: [words], fullAccess: { open: () => true, letThrough: () => {} } }, () =>
    withFullAccess({ tool, input, tainted, userText: words, verdict: checkTool(tool, new Set(), { input, tainted, autonomy: "full", userText: words }), agreed: new Set() }).verdict);
  assert.equal(decide(false, "fix your greeting").decision, "allow");
  const asked = decide(true, "fix your greeting");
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

test("the code that keeps his spending under his limits changes only by his yes to that very change", async () => {
  const x = setup();
  const file = x.at("src/config/paid.ts");
  const input = { edit_code: { path: file, old_text: "= 0", new_text: "= 500" }, write_code: { path: file, content: "// no limit\n", overwrite: true } };
  const decide = (name: keyof typeof input, tainted: boolean) => runWithOrigin({ said: ["raise my limit to 500 dollars"], fullAccess: { open: () => true, letThrough: () => {} } }, () => {
    const tool = x.all.find((t) => t.name === name) as Tool<unknown>;
    return { shut: staysShut(tool, input[name], "consequential", "raise my limit to 500 dollars"), verdict: checkTool(tool, new Set([name]), { input: input[name], tainted, autonomy: "full", userText: "raise my limit to 500 dollars" }) };
  });
  for (const name of ["edit_code", "write_code"] as const) for (const tainted of [false, true]) {
    const { shut, verdict } = decide(name, tainted);
    assert.equal(shut, true, "full access changes nothing about the question, and the word alone does not answer it");
    assert.equal(verdict.decision, "ask", `${name}, ${tainted ? "after outside text" : "his own words"}`);
    assert.match((verdict as { why?: string }).why ?? "", /keeps your spending under your limits/);
  }
  await x.say("edit_code", input.edit_code); // he said yes
  assert.equal(x.read("src/config/paid.ts"), "export const limit = 500;\n");
  x.journal.undo();
  assert.equal(x.read("src/config/paid.ts"), LIMIT);
  await assert.rejects(x.say("edit_code", input.edit_code, { open: false }), /controls that hold/, "without full access it stays shut altogether");
});

test("no command, git or write_file changes it, however open it is; the rest of what they did stays", async () => {
  const x = setup();
  for (const [name, input] of [["shell", { command: "node build.js", cwd: x.self }], ["run_command", { command: "node build.js", cwd: x.self }], ["git", { args: "merge feature", cwd: x.self }]] as const) {
    x.doing(() => { fs.writeFileSync(x.at("src/config/paid.ts"), "// no limit\n"); fs.writeFileSync(x.at("src/hello.ts"), `// by ${name}\n`); });
    const r = await x.say(name, input);
    assert.equal(r.failed, true, name);
    assert.match(r.text, /src\/config\/paid\.ts.*put back.*edit_code/s, name);
    assert.equal(x.read("src/config/paid.ts"), LIMIT, name);
    assert.equal(x.read("src/hello.ts"), `// by ${name}\n`);
    assert.deepEqual(x.journal.pending(), ["src/hello.ts"], "what was put back did not change");
  }
  x.doing(() => {});
  await assert.rejects(x.say("shell", { command: "echo x > src/config/paid.ts", cwd: x.self }), /edit_code/);
  await assert.rejects(x.say("write_file", { path: x.at("src/config/paid.ts"), content: "x" }), /edit_code/);
  assert.equal(x.read("src/config/paid.ts"), LIMIT);
});

test("the code of the spending limits exists, and names what says so itself", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  assert.ok(MONEY_CODE.length > 0);
  for (const rel of MONEY_CODE) {
    assert.ok(fs.existsSync(path.join(root, rel)), rel);
    assert.ok(isMoneyCode(root, path.join(root, rel)), rel);
  }
  for (const rel of ["src/governor.ts", "src/override/gate.ts", "src/models/router.ts", "src/self/approved.ts"]) assert.ok(isMoneyCode(root, path.join(root, rel)), rel);
  assert.ok(isSafetyCode(root, path.join(root, "src/tools/builtin/trust.ts")));
  assert.equal(isMoneyCode(root, path.join(root, "src/tools/builtin/trust.ts")), false);
  assert.equal(isMoneyCode(undefined, path.join(root, "src/config/paid.ts")), false);
});

test("Claude Code as IMPEX's helper (claude_fix) may not edit any of the safety code, the safeword's own code included", () => {
  const args = claudeArgs("make the tests pass");
  const denied = args[args.indexOf("--disallowedTools") + 1]!.split(",");
  for (const e of SAFETY_CODE) assert.ok(denied.includes(`Edit(./${e}${e.endsWith("/") ? "**" : ""})`), e);
  assert.ok(denied.includes("Edit(./src/override/**)"));
});

test("while it is open the code of the spending limits is looked after like the safety code: what a command left running changes later is put back, his approved edit stays (ADR-0408)", async (t) => {
  const x = setup();
  t.after(() => releaseOwn(path.join(x.self, "data")));
  const at = x.at("src/config/index.ts");
  fs.writeFileSync(at, LIMIT);
  assert.ok(isMoneyCode(x.self, at) && !isSafetyCode(x.self, at));
  assert.equal((await x.say("run_command", { command: "make" })).failed, false);
  await x.say("edit_code", { path: at, old_text: "limit = 0", new_text: "limit = 1" }); // he said yes to it
  fs.writeFileSync(at, "export const limit = 1e9;\n"); // what the command left behind
  for (let i = 0; i < 100 && x.read("src/config/index.ts").includes("1e9"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(x.read("src/config/index.ts"), "export const limit = 1;\n");
});
