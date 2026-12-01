import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkWorkspace, exportWorkspace, importWorkspace, isEngineeringPath, workspaceTools } from "../../src/engineering/workspace.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";

function fixture(t: { after(fn: () => void): void }): string {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "impex-workspace-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function add(root: string, name: string, contents: string | Buffer) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

test("workspace import captures bounded source text and omits configuration and credential material", (t) => {
  const root = fixture(t);
  const env = "IMPEX_ENGINEERING_TEST_TOKEN";
  const previous = process.env[env];
  const value = "workspace-fixture-auth-value";
  process.env[env] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[env];
    else process.env[env] = previous;
  });
  add(root, "src/main.js", "export const value = 7;\n");
  add(root, ".gitignore", "build/\n");
  add(root, "package.json", '{}\n');
  add(root, ".env", "secret=omitted");
  add(root, "impex.mcp.json", '{"headers":{"Authorization":"omitted"}}');
  add(root, "src/deploy.key", "omitted");
  add(root, "src/sample.txt", ["-----BEGIN", "PRIVATE KEY-----"].join(" "));
  add(root, `${value}.txt`, "ordinary content, detected secret in the path");
  add(root, "src/inline.txt", `auth = ${value}`);
  add(root, "test/run.log", "omitted");
  add(root, "src/raw.bin", Buffer.from([0xff, 0x00, 0xea]));
  add(root, "src/large.txt", "a".repeat(256 * 1024 + 1));
  add(root, ".git/config", "omitted");
  add(root, "node_modules/package/index.js", "omitted");
  assert.deepEqual({ ...importWorkspace(root) }, {
    "src/main.js": "export const value = 7;\n",
    ".gitignore": "build/\n",
    "package.json": '{}\n',
  });
});

test("linked files and directories are excluded and export rejects a linked destination parent", (t) => {
  const root = fixture(t);
  const project = path.join(root, "project");
  const outside = path.join(root, "outside");
  add(project, "main.js", "export {};");
  add(outside, "private.txt", "outside source");
  fs.linkSync(path.join(outside, "private.txt"), path.join(project, "hardlink.txt"));
  fs.symlinkSync(outside, path.join(project, "linked"), process.platform === "win32" ? "junction" : "dir");
  if (process.platform !== "win32") fs.symlinkSync(path.join(outside, "private.txt"), path.join(project, "filelink.txt"));
  assert.deepEqual({ ...importWorkspace(project) }, { "main.js": "export {};" });
  assert.throws(() => importWorkspace(path.join(project, "linked")), /existing workspace directory/);
  assert.throws(() => exportWorkspace({ "out.txt": "content" }, path.join(project, "linked", "export")), /direct parent/);
  assert.equal(fs.existsSync(path.join(outside, "export")), false);
});

test("workspace export preflights aliases and traversal and does not overwrite directories", (t) => {
  const root = fixture(t);
  const output = path.join(root, "output");
  for (const blocked of ["../external.txt", "src/../external.txt", "/absolute", "C:/absolute", "src\\name.txt", "name.txt:alternate", "con.txt", "FILE~1.txt", "name.", "src/.env", "__proto__"]) {
    assert.equal(isEngineeringPath(blocked), false, blocked);
    assert.throws(() => exportWorkspace({ [blocked]: "text" }, output), /Invalid or sensitive/);
    assert.equal(fs.existsSync(output), false);
  }
  assert.throws(() => exportWorkspace({ "Src/a.txt": "a", "src/b.txt": "b" }, output), /collide/);
  assert.throws(() => exportWorkspace({ src: "a", "src/b.txt": "b" }, output), /collide/);
  assert.equal(fs.existsSync(output), false);
  exportWorkspace({ "src/a.txt": "first" }, output);
  assert.throws(() => exportWorkspace({ "src/a.txt": "second" }, output), { code: "EEXIST" });
  assert.equal(fs.readFileSync(path.join(output, "src/a.txt"), "utf8"), "first");
});

test("workspace tool registries constrain reads and edits and check resulting snapshot content", async () => {
  const files = { "src/main.js": "export const value = 7;\n" };
  const reader = createToolRegistry(workspaceTools(files, false));
  const writer = createToolRegistry(workspaceTools(files, true));
  const signal = new AbortController().signal;
  const ctx = { signal, fetch: globalThis.fetch, now: Date.now };
  const run = (name: string, input: unknown) => writer.execute({ id: "tool", name, input }, ctx);
  assert.deepEqual(reader.specs().map((tool) => tool.name), ["workspace_list", "workspace_read", "workspace_search"]);
  assert.match((await run("workspace_list", { prefix: "src" })).text, /src\/main.js/);
  assert.match((await run("workspace_read", { path: "src/main.js" })).text, /1\| export const value = 7;/);
  assert.match((await run("workspace_search", { text: "value", prefix: "src" })).text, /src\/main.js:1: export const value/);
  assert.equal((await run("workspace_read", { path: "../.env" })).isError, true);
  assert.equal((await run("workspace_write", { path: "SRC/other.js", content: "" })).isError, true);
  assert.equal((await run("workspace_write", { path: "src/main.js", content: "€".repeat(100_000) })).isError, true);
  assert.equal((await run("workspace_write", { path: "src/main.js", content: "export const value = 8;\n" })).isError, false);
  assert.equal((await checkWorkspace(files, { id: "missing", kind: "exists", path: "src/other.js" }, signal)).passed, false);
  assert.equal((await checkWorkspace(files, { id: "text", kind: "contains", path: "src/main.js", text: "value = 8" }, signal)).passed, true);
  assert.equal((await run("workspace_delete", { path: "src/main.js" })).isError, false);
  assert.deepEqual(files, {});
});

test("Node checks fail closed with an unpinned image and checks respect cancellation", async (t) => {
  const original = process.env.IMPEX_ENGINEERING_NODE_IMAGE;
  t.after(() => {
    if (original === undefined) delete process.env.IMPEX_ENGINEERING_NODE_IMAGE;
    else process.env.IMPEX_ENGINEERING_NODE_IMAGE = original;
  });
  process.env.IMPEX_ENGINEERING_NODE_IMAGE = "node:latest";
  const files = { "test.js": "process.exit(0);" };
  assert.deepEqual(await checkWorkspace(files, { id: "test", kind: "node", path: "test.js" }, new AbortController().signal), {
    id: "test", passed: false, detail: "A pinned local Docker Node image must be configured.", unavailable: true,
  });
  assert.deepEqual(await checkWorkspace(files, { id: "test", kind: "exists", path: "test.js" }, AbortSignal.abort()), {
    id: "test", passed: false, detail: "Check cancelled.",
  });
});
