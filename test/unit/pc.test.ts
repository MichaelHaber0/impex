import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkTool } from "../../src/governor.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { decodeClixml, isInside, isSensitivePath, pcTools, powershell, psQuote, sendKeysLiteral, type PcExec } from "../../src/tools/builtin/pc.ts";
import { testApp } from "./helpers.ts";

function setup(reply: { stdout?: string; stderr?: string; code?: number | null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-pc-"));
  const scripts: string[] = [];
  const exec: PcExec = async (script) => {
    scripts.push(script);
    return { stdout: reply.stdout ?? "", stderr: reply.stderr ?? "", code: reply.code === undefined ? 0 : reply.code };
  };
  // The desktop tools are tested on every platform with a stand-in PowerShell: name the platform they describe.
  const tools = pcTools({ workspace: path.join(dir, "workspace"), shotsDir: path.join(dir, "shots"), exec, now: () => 42, platform: "win32" });
  const registry = createToolRegistry(tools);
  const ctx = { signal: new AbortController().signal, now: () => 42, fetch: globalThis.fetch };
  const call = (name: string, input: unknown) => registry.execute({ id: "1", name, input }, ctx);
  const verdict = (name: string, input: unknown, extra: { tainted?: boolean } = {}) => checkTool(registry.get(name)!, new Set(), { input, ...extra }).decision;
  return { dir, scripts, call, verdict };
}

test("run_command always asks and reports exit code, output and stderr", async () => {
  const { call, verdict, scripts } = setup({ stdout: "hello\n", stderr: "warn", code: 3 });
  assert.equal(verdict("run_command", { command: "dir" }), "ask");
  const r = await call("run_command", { command: "echo hello" });
  assert.equal(r.isError, true); // exit code 3: a failed step, not a success (audit P1)
  assert.equal(r.text, "exit code 3\nhello\nstderr:\nwarn");
  assert.deepEqual(scripts, ["echo hello"]);
});

test("read_file runs freely for ordinary files and asks for secrets", async () => {
  const { dir, call, verdict } = setup();
  const file = path.join(dir, "notes.txt");
  fs.writeFileSync(file, "abc");
  assert.equal(verdict("read_file", { path: file }), "allow");
  assert.equal((await call("read_file", { path: file })).text, "abc");
  for (const p of [path.join(dir, ".env"), "C:\\Users\\x\\.ssh\\id_rsa", "C:\\a\\server.pem", "C:\\Chrome\\Default\\Login Data"]) {
    assert.equal(verdict("read_file", { path: p }), "ask", p);
  }
  assert.equal(isSensitivePath("C:\\code\\environment.ts"), false);
  // IMPEX's own secret stores (audit B-01)
  for (const p of ["C:\\impex\\data\\model-keys.json", "C:\\impex\\data\\vault.json", "C:\\impex\\data\\vault.json.bak", "C:\\impex\\data\\connections.json", "C:\\impex\\data\\connections.json.bak-2026-11-26", "C:\\impex\\data\\push.json", "C:\\impex\\impex.mcp.json", "C:\\impex\\data\\business\\settings.json"]) {
    assert.equal(isSensitivePath(p), true, p);
  }
  assert.equal(isSensitivePath("C:\\impex\\data\\settings.json"), false);
  assert.equal(isSensitivePath("C:\\impex\\src\\secrets\\vault.ts"), false);
});

test("read_file truncates long files and names binary ones", async () => {
  const { dir, call } = setup();
  fs.writeFileSync(path.join(dir, "long.txt"), "x".repeat(50));
  assert.match((await call("read_file", { path: path.join(dir, "long.txt"), max_chars: 10 })).text, /^x{10}\n\[truncated: file is 50 bytes\]$/);
  fs.writeFileSync(path.join(dir, "bin.dat"), Buffer.from([1, 0, 2]));
  assert.match((await call("read_file", { path: path.join(dir, "bin.dat") })).text, /binary file \(3 bytes\)/);
});

test("write_file is reversible inside the workspace and consequential outside", async () => {
  const { dir, call, verdict } = setup();
  const inside = path.join(dir, "workspace", "sub", "a.txt");
  assert.equal(checkTool(pcTools({ workspace: path.join(dir, "workspace"), shotsDir: dir })[2]!, new Set(["write_file"]), { input: { path: inside, content: "x" } }).decision, "allow");
  assert.equal(verdict("write_file", { path: path.join(dir, "outside.txt"), content: "x" }), "ask");
  assert.equal(isInside(path.join(dir, "workspace"), path.join(dir, "workspace", "..", "escape.txt")), false);
  await call("write_file", { path: inside, content: "one" });
  await call("write_file", { path: inside, content: "two", append: true });
  assert.equal(fs.readFileSync(inside, "utf8"), "onetwo");
});

test("list_dir marks folders and sizes", async () => {
  const { dir, call } = setup();
  fs.mkdirSync(path.join(dir, "folder"));
  fs.writeFileSync(path.join(dir, "f.txt"), "12345");
  const text = (await call("list_dir", { path: dir })).text;
  assert.match(text, /folder\//);
  assert.match(text, /f\.txt \(5 bytes\)/);
});

test("open_app quotes its target and asks once the task is tainted", async () => {
  const { call, verdict, scripts } = setup();
  assert.equal(verdict("open_app", { target: "https://x.test/?q=secret" }, { tainted: true }), "ask");
  await call("open_app", { target: "it's.txt", args: ["a b"] });
  assert.ok(scripts[0]!.startsWith("$t = 'it''s.txt';"));
  assert.ok(scripts[0]!.endsWith("Start-Process -FilePath $t -ArgumentList 'a b'"));
  // A bare program name is resolved to the real program first (a stray file of that name on PATH is not opened).
  assert.ok(scripts[0]!.includes("Get-Command $t -CommandType Application"));
});

test("keyboard types text literally, needs exactly one of text or keys, and asks", async () => {
  const { call, verdict, scripts } = setup();
  assert.equal(verdict("keyboard", { text: "hi" }), "ask");
  await call("keyboard", { text: "50% (a+b)\nok" });
  assert.match(scripts[0]!, /=@\('50\{%\} \{\(\}a\{\+\}b\{\)\}','\{ENTER\}','ok'\);/); // in pieces, with a look at the window before each (ADR-0408)
  assert.equal((await call("keyboard", {})).isError, true);
  assert.equal((await call("keyboard", { text: "a", keys: "^c" })).isError, true);
  assert.equal(sendKeysLiteral("{x}"), "{{}x{}}");
  assert.equal(psQuote("a'b"), "'a''b'");
});

test("mouse clicks ask; a failed PowerShell call is an error result", async () => {
  const ok = setup();
  assert.equal(ok.verdict("mouse", { x: 1, y: 2, action: "click" }), "ask");
  await ok.call("mouse", { x: 10, y: 20, action: "double_click" });
  assert.match(ok.scripts[0]!, /SetCursorPos\(10,20\)/);
  assert.equal(ok.scripts[0]!.match(/mouse_event\(2,/g)?.length, 2);
  const bad = setup({ code: 1, stderr: "boom" });
  const r = await bad.call("focus_window", { title: "x" });
  assert.equal(r.isError, true);
  assert.match(r.text, /boom/);
});

test("screenshot saves under the screenshots folder and runs without asking", async () => {
  const { dir, call, verdict, scripts } = setup({ stdout: "1920x1080 0 0 1920x1080" });
  assert.equal(verdict("screenshot", {}), "allow");
  const r = await call("screenshot", {});
  assert.ok(r.text.startsWith(`Saved ${path.join(dir, "shots", "screen-42.png")} (1920x1080).`));
  assert.match(r.text, /cannot see pictures: use screen_read/);
  assert.match(scripts[0]!, /CopyFromScreen/);
});

test("PC tools exist only when IMPEX_PC_CONTROL=on (the desktop only on Windows, commands and files on a Mac and the Linux server)", () => {
  assert.equal(testApp({}).app.tools.get("run_command"), undefined);
  for (const [platform, commands, desktop] of [["win32", true, true], ["linux", true, false], ["darwin", true, false]] as const) {
    const tools = testApp({}, { IMPEX_PC_CONTROL: "on" }, { platform, pcExec: async () => ({ stdout: "", stderr: "", code: 0 }) }).app.tools;
    assert.equal(tools.get("run_command") !== undefined, commands, platform);
    assert.equal(tools.get("screenshot") !== undefined, desktop, platform);
  }
});

test("desktop setup adds only the settings that are missing", async () => {
  const { missingSettings } = await import("../../src/cli/desktop-setup.ts");
  assert.deepEqual(missingSettings({}, () => "tok"), ["IMPEX_API_TOKEN=tok", "IMPEX_PC_CONTROL=on", "IMPEX_SELF_IMPROVE=on"]);
  assert.deepEqual(missingSettings({ IMPEX_API_TOKEN: "mine", IMPEX_PC_CONTROL: "off", IMPEX_SELF_IMPROVE: "off" }, () => "tok"), []);
});

test("PowerShell errors come back as plain text, not CLIXML (audit B-07)", () => {
  const clixml = '#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><S S="Error">head : The term \'head\' is not recognized _x000D__x000A_</S><S S="Error">At line:1 char:5 &lt;here&gt;_x000D__x000A_</S></Objs>';
  assert.equal(decodeClixml(clixml), "head : The term 'head' is not recognized \nAt line:1 char:5 <here>");
  assert.equal(decodeClixml("plain stderr"), "plain stderr");
  assert.equal(decodeClixml(""), "");
});

test("the real PowerShell keeps accents and returns readable errors", { skip: process.platform !== "win32" }, async () => {
  const sig = new AbortController().signal;
  const r = await powershell("Write-Output 'café €'; Get-Item no_such_item_zz", { signal: sig, timeoutMs: 30_000 });
  assert.match(r.stdout, /café €/);
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stderr, /CLIXML|_x000D_/);
  assert.match(r.stderr, /no_such_item_zz/);
});

test("on Windows the command tools tell the model the host shell is PowerShell, not bash (audit B-23)", () => {
  const tools = pcTools({ workspace: "w", shotsDir: "s", platform: "win32", exec: async () => ({ stdout: "", stderr: "", code: 0 }) });
  assert.match(tools.find((t) => t.name === "run_command")!.description, /not bash/);
  const linux = pcTools({ workspace: "w", shotsDir: "s", platform: "linux", exec: async () => ({ stdout: "", stderr: "", code: 0 }) });
  assert.doesNotMatch(linux.find((t) => t.name === "run_command")!.description, /PowerShell/);
});

test("a link inside a folder that leads outside it is not inside (audit B-29)", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "impex-link-"));
  const work = path.join(base, "workspace");
  const outside = path.join(base, "outside");
  fs.mkdirSync(work);
  fs.mkdirSync(outside);
  assert.equal(isInside(work, path.join(work, "new", "file.txt")), true); // not there yet: still inside
  fs.symlinkSync(outside, path.join(work, "door"), "junction");
  assert.equal(isInside(work, path.join(work, "door", "secret.txt")), false);
  assert.equal(isInside(work, path.join(work, "door")), false);
});
