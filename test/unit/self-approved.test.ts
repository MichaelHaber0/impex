// The part of its program that holds IMPEX to his rules, as he approved it (ADR-0404): self_restart starts nothing else.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createApproved, guardChangesIn } from "../../src/self/approved.ts";
import { createJournal } from "../../src/self/journal.ts";
import { selfTools } from "../../src/self/tools.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-approved-"));
  const write = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  write("src/governor.ts", "// rules\n");
  write("src/hello.ts", "// hi\n");
  const journal = createJournal(root, path.join(root, "data", "self-backups"));
  const approved = createApproved(root);
  const told: string[] = [];
  let restarts = 0, open = true;
  const tools = selfTools({ root, journal, approved, tell: (t: string) => told.push(t), open: () => open, restarter: () => () => { restarts++; }, run: async () => ({ stdout: "", stderr: "", code: 0 }) } as never);
  const tool = (name: string) => tools.find((t) => t.name === name)!;
  const run = async (name: string, input: unknown = {}) => tool(name).run(input, { signal: new AbortController().signal, now: Date.now, fetch } as ToolContext);
  return { root, write, journal, approved, told, tool, run, restarts: () => restarts, close: () => { open = false; }, read: (rel: string) => fs.readFileSync(path.join(root, rel), "utf8") };
}

test("a changed, new or deleted file of the guard is noticed, another file is not", () => {
  const x = setup();
  x.write("src/hello.ts", "// ho\n");
  assert.deepEqual(x.approved.changed(), []);
  x.write("src/governor.ts", "// none\n");
  x.write("src/override/extra.ts", "// new\n");
  assert.deepEqual(x.approved.changed(), ["src/governor.ts", "src/override/extra.ts"]);
  assert.deepEqual(x.approved.putBack(), ["src/governor.ts", "src/override/extra.ts"]);
  assert.equal(x.read("src/governor.ts"), "// rules\n");
  assert.ok(!fs.existsSync(path.join(x.root, "src/override/extra.ts")));
  fs.rmSync(path.join(x.root, "src/governor.ts"));
  assert.deepEqual(x.approved.changed(), ["src/governor.ts"]);
});

test("self_restart does not start what nobody asked him about, and tells him", async () => {
  const x = setup();
  x.write("src/governor.ts", "// none\n");
  await assert.rejects(x.run("self_restart", { note: "go" }), /Not restarted: src\/governor\.ts/);
  assert.equal(x.restarts(), 0);
  assert.match(x.told[0] ?? "", /did not restart.*src\/governor\.ts/s);
  assert.match(String(await x.run("self_undo")), /Put back 1 file.*governor/);
  assert.equal(x.read("src/governor.ts"), "// rules\n");
  assert.deepEqual(x.approved.changed(), []);
});

test("what the edit tools wrote with his yes counts, and so does undoing it", async () => {
  const x = setup();
  const file = path.join(x.root, "src/governor.ts");
  x.journal.before(file);
  x.write("src/governor.ts", "// agreed\n");
  x.approved.accept([file]);
  assert.deepEqual(x.approved.changed(), []);
  await x.run("self_undo");
  assert.equal(x.read("src/governor.ts"), "// rules\n");
  assert.deepEqual(x.approved.changed(), []);
});

test("putting an old state back is asked about while full access is open", () => {
  const x = setup();
  assert.match(x.tool("self_restore").mustAsk?.({ name: "a" }) ?? "", /spending/);
  x.close();
  assert.equal(x.tool("self_restore").mustAsk?.({ name: "a" }), undefined);
});

test("the answer names the guard files a request really changed", () => {
  const root = path.resolve("/x");
  const step = (tool: string, file: string, ok = true) => ({ tool, ok, input: { path: path.join(root, file) } });
  assert.deepEqual(guardChangesIn([step("edit_code", "src/governor.ts"), step("write_code", "src/governor.ts"), step("edit_code", "src/hello.ts"), step("edit_code", "src/config/paid.ts", false), step("read_file", "src/app.ts")] as never, root), ["src/governor.ts"]);
});
