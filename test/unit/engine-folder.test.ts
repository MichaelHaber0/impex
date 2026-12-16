import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { engineFolderRefusal, guardEngineFolder } from "../../src/tools/engine-folder.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { z } from "zod";

const root = path.resolve("engine-root");
const inEngine = root;
const inWorkspace = path.join(root, "workspace", "game");

test("a build or history-writing command with no cwd, run in the engine folder, is refused", () => {
  for (const c of ["pyinstaller --onefile main.py", "python -m PyInstaller x.py", "git add -A", "git commit -m x", "python -m venv .venv", "npm install foo", "git init"]) {
    assert.match(engineFolderRefusal(c, undefined, root, inEngine) ?? "", /own source folder/, c);
  }
});

test("reading commands, an explicit cwd and workspace folders are untouched", () => {
  assert.equal(engineFolderRefusal("git status", undefined, root, inEngine), undefined);
  assert.equal(engineFolderRefusal("python --version", undefined, root, inEngine), undefined);
  assert.equal(engineFolderRefusal("git commit -m x", path.join(root, "workspace", "game"), root, inEngine), undefined);
  assert.equal(engineFolderRefusal("git commit -m x", root, root, inEngine), undefined, "naming the engine folder on purpose is respected");
  assert.equal(engineFolderRefusal("git commit -m x", undefined, root, inWorkspace), undefined);
  assert.equal(engineFolderRefusal("pyinstaller a.py", undefined, root, path.resolve("elsewhere")), undefined);
});

test("only a background goal is guarded, and only shell and run_command", async () => {
  const ran: string[] = [];
  const mk = (name: string): Tool<{ command: string; cwd?: string }> => ({
    name, description: "x", risk: "consequential", input: z.object({ command: z.string(), cwd: z.string().optional() }).strict(),
    async run(i) { ran.push(i.command); return "ok"; },
  });
  let who: string | undefined = "a background goal";
  const wrap = (name: string) => guardEngineFolder(mk(name), { selfRoot: root, unattended: () => who, goalRun: "a background goal", processCwd: () => inEngine });
  await assert.rejects(() => wrap("shell").run({ command: "git add -A" }, {} as never), /own source folder/);
  await assert.rejects(() => wrap("run_command").run({ command: "pyinstaller a.py" }, {} as never), /own source folder/);
  assert.equal(await wrap("shell").run({ command: "git add -A", cwd: inWorkspace }, {} as never), "ok");
  assert.equal(await wrap("other").run({ command: "git add -A" }, {} as never), "ok");
  who = undefined; // Michael's own message
  assert.equal(await wrap("shell").run({ command: "git add -A" }, {} as never), "ok");
  assert.deepEqual(ran, ["git add -A", "git add -A", "git add -A"]);
});
