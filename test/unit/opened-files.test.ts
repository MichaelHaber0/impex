// E-11 (ISSUES.md; security audit 2026-12-02 "Open" 3): on a fenced server the in-process tools checked the path
// before running and then opened it, so a folder swapped for a link between the check and the open led into IMPEX's
// state (data/) unchecked. The tools now check the file they actually opened (/proc/self/fd). Linux only: the fence
// and /proc exist only there.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hiddenInput, hiddenPath } from "../../src/shell/hidden.ts";
import { readChecked, setOpenCheck, writeChecked } from "../../src/shell/opened.ts";
import { pcTools } from "../../src/tools/builtin/pc.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { dataTools } from "../../src/tools/builtin/data.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";

const linux = process.platform === "linux" && fs.existsSync("/proc/self/fd");
const ctx = { signal: new AbortController().signal, now: Date.now } as unknown as ToolContext;

function world() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "impex-e11-")));
  const folders = { root: path.join(base, "impex"), home: path.join(base, "home"), dataDir: path.join(base, "impex", "data") };
  fs.mkdirSync(folders.dataDir, { recursive: true });
  fs.mkdirSync(folders.home, { recursive: true });
  fs.writeFileSync(path.join(folders.dataDir, "model-keys.json"), '{"groq":"gsk_secret"}');
  const work = path.join(base, "work", "notes");
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, "model-keys.json"), "my own notes");
  setOpenCheck((real, write) => hiddenPath(real, folders, write));
  /** The guard passes for the path as it is now; then the folder is swapped for a link into data/. */
  const checkThenSwap = (input: Record<string, unknown>, risk: "read_only" | "reversible" | "consequential") => {
    assert.equal(hiddenInput(input, folders, risk), undefined, "the path check passes before the swap");
    fs.rmSync(work, { recursive: true });
    fs.symlinkSync(folders.dataDir, work);
  };
  return { base, folders, work, checkThenSwap };
}

const tool = (tools: Tool<any>[], name: string): Tool<any> => tools.find((t) => t.name === name)!; // eslint-disable-line @typescript-eslint/no-explicit-any
const pc = (ws: string) => pcTools({ workspace: ws, shotsDir: ws, platform: "linux", exec: async () => ({ stdout: "", stderr: "", code: 0 }) });
const code = (ws: string) => codeTools({ workspace: ws, platform: "linux", exec: async () => ({ stdout: "", stderr: "", code: 0 }) });

afterEach(() => setOpenCheck(undefined));

test("E-11: read_file refuses a file reached through a link swapped in after the path check", { skip: !linux }, async () => {
  const w = world();
  const input = { path: path.join(w.work, "model-keys.json") };
  w.checkThenSwap(input, "read_only");
  await assert.rejects(() => tool(pc(w.base), "read_file").run(input, ctx), /off limits/);
});

test("E-11: write_file and write_code do not write or truncate IMPEX's state through a swapped link", { skip: !linux }, async () => {
  const w = world();
  const input = { path: path.join(w.work, "model-keys.json"), content: "{}" };
  w.checkThenSwap(input, "consequential");
  await assert.rejects(() => tool(pc(w.base), "write_file").run(input, ctx), /off limits/);
  await assert.rejects(() => tool(code(w.base), "write_code").run({ ...input, overwrite: true }, ctx), /off limits/);
  await assert.rejects(() => tool(code(w.base), "write_code").run({ path: path.join(w.work, "new.txt"), content: "x" }, ctx), /off limits/);
  assert.equal(fs.readFileSync(path.join(w.folders.dataDir, "model-keys.json"), "utf8"), '{"groq":"gsk_secret"}', "the key file is untouched");
  assert.equal(fs.existsSync(path.join(w.folders.dataDir, "new.txt")), false, "nothing new is created in data/");
});

test("E-11: list_dir, read_code and data_table do not reach data/ through a swapped link", { skip: !linux }, async () => {
  const w = world();
  w.checkThenSwap({ path: w.work }, "read_only");
  await assert.rejects(() => tool(pc(w.base), "list_dir").run({ path: w.work }, ctx), /off limits/);
  const read = await tool(code(w.base), "read_code").run({ path: path.join(w.work, "model-keys.json") }, ctx);
  assert.doesNotMatch(String(read), /gsk_secret/);
  await assert.rejects(() => tool(dataTools({ workspace: w.base }), "data_table").run({ file: path.join(w.work, "model-keys.json") }, ctx), /off limits/);
});

test("E-1964: find_files, started above the private folders or behind a swapped link, does not look into them", { skip: !linux }, async () => {
  const w = world();
  fs.writeFileSync(path.join(w.folders.dataDir, "memory.json"), '{"note":"a private line"}');
  fs.writeFileSync(path.join(w.folders.home, "diary.txt"), "a private line");
  fs.writeFileSync(path.join(w.work, "mine.txt"), "not a private line");
  const find = async (input: { folder: string; contains?: string; name?: string }) => {
    assert.equal(hiddenInput(input, w.folders, "read_only"), undefined, "the path check lets the folder through");
    return String(await tool(pc(w.base), "find_files").run(input, ctx));
  };
  for (const input of [{ folder: w.base, contains: "a private line" }, { folder: w.folders.root, contains: "a private line" }, { folder: w.base, name: "*" }]) {
    assert.doesNotMatch(await find(input), /memory\.json|diary\.txt/, JSON.stringify(input).replace(w.base, ""));
  }
  assert.match(await find({ folder: w.base, contains: "a private line" }), /mine\.txt/, "the rest is still searched");
  w.checkThenSwap({ folder: w.work }, "read_only");
  assert.doesNotMatch(String(await tool(pc(w.base), "find_files").run({ folder: w.work, contains: "a private line" }, ctx)), /memory\.json/);
});

test("E-1964: find_files opens nothing behind a link that was put there after it had listed the folder", { skip: !linux }, async (t) => {
  const w = world();
  fs.writeFileSync(path.join(w.folders.dataDir, "notes.txt"), "a private line");
  const mine = path.join(w.work, "notes.txt");
  fs.writeFileSync(mine, "my own line");
  const real = fs.statSync;
  let swapped = false;
  t.mock.method(fs, "statSync", ((...a: Parameters<typeof fs.statSync>) => {
    if (!swapped && a[0] === mine) { swapped = true; w.checkThenSwap({ folder: w.work }, "read_only"); }
    return real(...a);
  }) as typeof fs.statSync);
  assert.doesNotMatch(String(await tool(pc(w.base), "find_files").run({ folder: w.work, contains: "line" }, ctx)), /private/);
  assert.ok(swapped, "the folder was swapped while the search ran");
});

test("E-11: with the check on, ordinary files still read and write; a link to an allowed place is fine", { skip: !linux }, async () => {
  const w = world();
  const file = path.join(w.work, "plan.md");
  await tool(pc(w.base), "write_file").run({ path: file, content: "one" }, ctx);
  await tool(pc(w.base), "write_file").run({ path: file, content: " two", append: true }, ctx);
  assert.equal(await tool(pc(w.base), "read_file").run({ path: file }, ctx), "one two");
  writeChecked(file, "short");
  assert.equal(readChecked(file, "utf8"), "short", "an overwrite truncates the old content");
  const elsewhere = path.join(w.base, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, "a.txt"), "fine");
  fs.symlinkSync(elsewhere, path.join(w.base, "work", "link"));
  assert.equal(await tool(pc(w.base), "read_file").run({ path: path.join(w.base, "work", "link", "a.txt") }, ctx), "fine");
  assert.throws(() => writeChecked(path.join(w.work, "plan.md"), "x", { exclusive: true }), /EEXIST/);
});

test("E-11: without a fence nothing changes (plain file calls)", async () => {
  setOpenCheck(undefined);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-e11-off-"));
  const file = path.join(dir, "a.txt");
  writeChecked(file, "x");
  writeChecked(file, "y", { append: true });
  assert.equal(readChecked(file, "utf8"), "xy");
});
