// Everything that does not need the Windows desktop works on the Linux server too, with the PC off: bash in place
// of PowerShell, the headless file tools, the code and self-edit tools, and a helpful answer for desktop-only tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { z } from "zod";
import { bash, hostExec, hostShell, pcTools, powershell, type PcExec } from "../../src/tools/builtin/pc.ts";
import { checkCommand } from "../../src/tools/builtin/code.ts";
import { officeText, officeTools } from "../../src/tools/builtin/office.ts";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";
import { createJournal } from "../../src/self/journal.ts";
import { selfTools } from "../../src/self/tools.ts";
import { restartMode } from "../../src/self/restart.ts";
import { OWN_CODE_REFUSAL } from "../../src/bridge.ts";
import { testApp } from "./helpers.ts";

const ctx = (): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
const tmp = (prefix = "impex-server-") => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const ok = (stdout = "") => ({ stdout, stderr: "", code: 0 });
const recorder = (stdout = "") => {
  const scripts: string[] = [];
  const exec: PcExec = async (script) => (scripts.push(script), ok(stdout));
  return { scripts, exec };
};

test("the shell is PowerShell on Windows and bash everywhere else", () => {
  assert.equal(hostExec("win32"), powershell);
  assert.equal(hostExec("linux"), bash);
  assert.equal(hostExec("darwin"), bash);
  assert.equal(hostShell("win32"), "PowerShell");
  assert.equal(hostShell("linux"), "bash");
});

const DESKTOP = ["open_app", "list_windows", "focus_window", "screen_read", "screen_act", "keyboard", "mouse", "screenshot", "clipboard", "speak", "spotify"];
const HEADLESS = ["run_command", "read_file", "write_file", "list_dir", "find_files", "system_info", "read_document",
  "code_search", "code_outline", "read_code", "edit_code", "write_code", "run_checks", "shell", "git", "project_memory",
  "self_info", "self_check", "self_restart", "self_undo", "self_checkpoints", "self_restore", "create_tool", "run_tool"];

function appOn(platform: NodeJS.Platform, env: Record<string, string> = { IMPEX_PC_CONTROL: "on", IMPEX_SELF_IMPROVE: "on" }) {
  const { scripts, exec } = recorder();
  const { app } = testApp({}, env, { platform, pcExec: exec, selfRoot: tmp("impex-self-"), git: async () => ok(), selfRun: async () => ok(), selfBoot: async () => ({ ok: true, detail: "ok" }) });
  return { app, scripts };
}

test("on the Linux server: the headless PC, code and self tools are there, the desktop ones are not", () => {
  const { app } = appOn("linux");
  for (const name of HEADLESS) assert.ok(app.tools.get(name), `${name} should exist on the server`);
  for (const name of DESKTOP) assert.equal(app.tools.get(name), undefined, `${name} needs the Windows desktop`);
  assert.ok(app.self, "the self-edit journal is on");
  assert.match(app.tools.get("shell")!.description, /^Run a bash command/);
  assert.match(app.tools.get("run_command")!.description, /bash command on IMPEX's own always-on Ubuntu server/);
  assert.match(app.tools.get("read_file")!.description, /anywhere on this server/);
  assert.match(app.tools.groups().find((g) => g.name === "pc")!.description, /Ubuntu server/);
  app.close();
});

test("on Windows the tool set is unchanged: the whole desktop, in PowerShell", () => {
  const { app } = appOn("win32");
  for (const name of [...HEADLESS, ...DESKTOP]) assert.ok(app.tools.get(name), `${name} should exist on the PC`);
  assert.match(app.tools.get("shell")!.description, /^Run a PowerShell command/);
  assert.match(app.tools.get("run_command")!.description, /PowerShell command on Michael's Windows PC/);
  assert.match(app.tools.groups().find((g) => g.name === "pc")!.description, /Windows PC/);
  app.close();
});

test("without the switches nothing runs commands, on either platform", () => {
  for (const platform of ["linux", "win32"] as const) {
    const { app } = appOn(platform, {});
    for (const name of ["run_command", "shell", "edit_code", "self_check", "create_tool"]) assert.equal(app.tools.get(name), undefined, `${platform}: ${name}`);
    app.close();
  }
});

test("IMPEX_SERVER_CONTROL=on alone turns the server's own tools on (Linux only)", () => {
  const before = process.env.IMPEX_SERVER_CONTROL;
  process.env.IMPEX_SERVER_CONTROL = "on";
  try {
    const linux = appOn("linux", { IMPEX_SELF_IMPROVE: "on" }).app;
    for (const name of ["run_command", "shell", "edit_code", "self_check", "create_tool", "server_shell"]) assert.ok(linux.tools.get(name), name);
    linux.close();
    const win = appOn("win32", { IMPEX_SELF_IMPROVE: "on" }).app;
    assert.equal(win.tools.get("run_command"), undefined);
    win.close();
  } finally {
    if (before === undefined) delete process.env.IMPEX_SERVER_CONTROL;
    else process.env.IMPEX_SERVER_CONTROL = before;
  }
});

test("on the server a shell command that edits IMPEX's own code is refused, as in server_shell", async () => {
  const { app, scripts } = appOn("linux");
  const r = await app.tools.execute({ id: "1", name: "shell", input: { command: "sed -i 's/a/b/' src/app.ts" } }, ctx());
  assert.equal(r.isError, true);
  assert.ok(r.text.includes(OWN_CODE_REFUSAL));
  const read = await app.tools.execute({ id: "2", name: "shell", input: { command: "grep -n createApp src/app.ts" } }, ctx());
  assert.equal(read.isError, false);
  assert.deepEqual(scripts, ["grep -n createApp src/app.ts"]);
  app.close();
});

test("Linux file tools: read, write, list, find, and system info in bash", async () => {
  const { scripts, exec } = recorder("Linux: Ubuntu 22.04");
  const tools = pcTools({ workspace: tmp(), shotsDir: tmp(), exec, platform: "linux" });
  assert.deepEqual(tools.map((t) => t.name), ["run_command", "read_file", "write_file", "list_dir", "find_files", "system_info"]);
  const reg = createToolRegistry(tools);
  const dir = tmp();
  const file = path.join(dir, "notes", "a.txt");
  assert.match((await reg.execute({ id: "1", name: "write_file", input: { path: file, content: "hello server" } }, ctx())).text, /^Wrote 12 characters/);
  assert.equal((await reg.execute({ id: "2", name: "read_file", input: { path: file } }, ctx())).text, "hello server");
  assert.match((await reg.execute({ id: "3", name: "list_dir", input: { path: path.join(dir, "notes") } }, ctx())).text, /a\.txt \(12 bytes\)/);
  assert.match((await reg.execute({ id: "4", name: "find_files", input: { folder: dir, contains: "hello" } }, ctx())).text, /a\.txt/);
  assert.equal((await reg.execute({ id: "5", name: "system_info", input: {} }, ctx())).text, "Linux: Ubuntu 22.04");
  assert.match(scripts[0]!, /\/proc\/loadavg/);
  assert.doesNotMatch(scripts[0]!, /Get-CimInstance/);
  await reg.execute({ id: "6", name: "run_command", input: { command: "uptime" } }, ctx());
  assert.equal(scripts[1], "uptime");
});

test("self_check runs the tests one file at a time off Windows, in parallel on the PC", async () => {
  for (const [platform, serial] of [["linux", true], ["win32", false]] as const) {
    const root = tmp("impex-self-");
    const calls: string[][] = [];
    const tools = selfTools({
      root, journal: createJournal(root, path.join(tmp(), "backups")), platform,
      run: async (_file, args) => (calls.push(args), ok("ℹ tests 3\nℹ pass 3\nℹ fail 0")), boot: async () => ({ ok: true, detail: "it started" }),
    });
    const check = tools.find((t) => t.name === "self_check")!;
    assert.match(await check.run({}, ctx()) as string, /^PASSED/);
    const testArgs = calls.find((a) => a.includes("--test"))!;
    assert.deepEqual(testArgs.slice(0, 2), ["--import", "./test/temp-sandbox.ts"]);
    assert.equal(testArgs.includes("--test-concurrency=1"), serial, platform);
  }
  const self = tmp("impex-self-");
  assert.match((checkCommand(self, "test", undefined, self, "linux") as { command: string }).command, /^node --import \.\/test\/temp-sandbox\.ts --test --test-concurrency=1 /);
  assert.match((checkCommand(self, "test", undefined, self, "win32") as { command: string }).command, /^node --import \.\/test\/temp-sandbox\.ts --test --test-timeout/);
});

/** A minimal zip archive (deflated entries), the shape of a .docx. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, "utf8");
    const data = zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(name, "utf8");
    const crc = zlib.crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test("read_document on Linux reads Word files in Node and PDFs with pdftotext", async () => {
  const doc = zip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": "<w:document><w:body><w:p><w:r><w:t>Invoice &amp; terms</w:t></w:r></w:p><w:p><w:r><w:t>Total:</w:t></w:r><w:tab/><w:r><w:t>&#8364;12</w:t></w:r></w:p></w:body></w:document>",
  });
  assert.equal(officeText(doc), "== word/document.xml\nInvoice & terms\nTotal: €12\n");
  const dir = tmp();
  const file = path.join(dir, "invoice.docx");
  fs.writeFileSync(file, doc);
  const { scripts, exec } = recorder("PDF text here");
  const tool = officeTools({ exec, platform: "linux" }).find((t) => t.name === "read_document")!;
  assert.match(tool.description, /on this server/);
  assert.equal(await tool.run({ path: file }, ctx()), "== word/document.xml\nInvoice & terms\nTotal: €12");
  assert.equal(scripts.length, 0); // no shell for Office files
  fs.writeFileSync(path.join(dir, "it's.pdf"), "%PDF"); // a file that is not there is said to be missing before anything runs (E-1538)
  assert.equal(await tool.run({ path: path.join(dir, "it's.pdf") }, ctx()), "PDF text here");
  assert.match(scripts[0]!, /pdftotext -layout -- '.*it'\\''s\.pdf' -$/);
  fs.writeFileSync(path.join(dir, "bad.docx"), "not a zip");
  await assert.rejects(tool.run({ path: path.join(dir, "bad.docx") }, ctx()), /not a zip archive/);
});

test("a desktop-only tool called on the server says where it lives and what to do instead", async () => {
  const echo = (name: string): Tool => ({ name, description: name, risk: "read_only", input: z.object({}).passthrough(), run: async () => name });
  const withPc = createToolRegistry([echo("pc_do"), echo("fetch_url"), echo("shell")]);
  const shot = await withPc.execute({ id: "1", name: "screenshot", input: {} }, ctx());
  assert.equal(shot.isError, true);
  assert.match(shot.text, /^Unknown tool: screenshot\. screenshot needs the Windows desktop, so it exists only on Michael's PC/);
  assert.match(shot.text, /call pc_do with the whole job/);
  assert.match(shot.text, /fetch_url reads it here/);
  const alone = await createToolRegistry([echo("shell")]).execute({ id: "2", name: "spotify", input: {} }, ctx());
  assert.doesNotMatch(alone.text, /pc_do/);
  assert.match(alone.text, /needs the Windows desktop/);
  const ps = await withPc.execute({ id: "3", name: "powershell", input: {} }, ctx());
  assert.match(ps.text, /Did you mean: shell/);
});

test("under systemd IMPEX restarts by exiting for the service manager, elsewhere through the helper", () => {
  assert.equal(restartMode({ INVOCATION_ID: "0123abcd" }, "linux"), "service");
  assert.equal(restartMode({}, "linux"), "helper");
  assert.equal(restartMode({ INVOCATION_ID: "0123abcd" }, "win32"), "helper");
});
