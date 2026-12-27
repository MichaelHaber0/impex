// E-362: IMPEX and Ollama come back after a reboot. No real PowerShell or Startup folder is touched (the shell is a stub),
// except by the last test, which runs only on GitHub's throwaway Windows machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fixesToDo } from "../../src/cli/doctor.ts";
import { autostartState, disableImpexAutostart, enableImpexAutostart, impexShortcut, ollamaApp, shellOn, shortcutScript, startupFolder, switchedOffIn } from "../../src/setup/autostart.ts";
import { findChores, fixChore } from "../../src/setup/chores.ts";

const env = { APPDATA: "C:\\Users\\m\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\m\\AppData\\Local" };
const OLLAMA = "C:\\Users\\m\\AppData\\Local\\Programs\\Ollama\\ollama app.exe";
const STARTUP = "C:\\Users\\m\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup";
const win = (files: string[]) => ({ platform: "win32" as const, env, dataDir: "x", exists: (p: string) => files.includes(p), switchedOff: () => false });

test("off Windows there is no autostart state and no chore", () => {
  assert.equal(startupFolder({ platform: "linux", env }), undefined);
  assert.equal(autostartState({ platform: "linux", env }), undefined);
  assert.deepEqual(findChores({ platform: "linux", env, dataDir: "x" }).filter((c) => /autostart/.test(c.id)), []);
});

test("Windows without the shortcuts: IMPEX gets a chore, Ollama only when installed", () => {
  assert.equal(startupFolder({ platform: "win32", env }), STARTUP);
  const none = findChores(win([])).filter((c) => /autostart/.test(c.id));
  assert.deepEqual(none.map((c) => c.id), ["autostart"]);
  const both = findChores(win([OLLAMA])).filter((c) => /autostart/.test(c.id));
  assert.deepEqual(both.map((c) => c.id), ["autostart", "ollama-autostart"]);
  assert.ok(both.every((c) => c.action));
  assert.equal(ollamaApp({ platform: "win32", env, exists: () => false }), undefined);
});

test("shortcuts already there: nothing to do", () => {
  const files = [OLLAMA, `${STARTUP}\\IMPEX.lnk`, `${STARTUP}\\Ollama.lnk`];
  assert.deepEqual(findChores(win(files)).filter((c) => /autostart/.test(c.id)), []);
});

test("a dry run changes nothing; apply runs the shortcut script once and says where", async () => {
  const scripts: string[] = [];
  const shell = async (s: string) => { scripts.push(s); return "C:\\Startup\\IMPEX.lnk"; };
  const dry = await fixChore("autostart", { ...win([]), apply: false, redact: (t) => t, shell });
  assert.equal(dry.ok, true);
  assert.equal(dry.changed, false);
  assert.equal(scripts.length, 0);
  const done = await fixChore("autostart", { ...win([]), apply: true, redact: (t) => t, shell });
  assert.equal(done.changed, true);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0]!, /GetFolderPath\('Startup'\)/);
  assert.match(scripts[0]!, /IMPEX\.lnk/);
  assert.match(done.message, /IMPEX\.lnk/);
});

test("Ollama: the shortcut points at its own app, minimised; without the app it says so", async () => {
  const scripts: string[] = [];
  const shell = async (s: string) => { scripts.push(s); return "C:\\Startup\\Ollama.lnk"; };
  const r = await fixChore("ollama-autostart", { ...win([OLLAMA]), apply: true, redact: (t) => t, shell });
  assert.equal(r.changed, true);
  assert.match(scripts[0]!, /ollama app\.exe/);
  assert.match(scripts[0]!, /WindowStyle=7/);
  const missing = await fixChore("ollama-autostart", { ...win([]), apply: true, redact: (t) => t, shell });
  assert.equal(missing.ok, false);
  assert.equal(scripts.length, 1);
});

test("a second apply when the shortcut exists changes nothing", async () => {
  const shell = async () => { throw new Error("must not run"); };
  const r = await fixChore("autostart", { ...win([`${STARTUP}\\IMPEX.lnk`]), apply: true, redact: (t) => t, shell });
  assert.equal(r.ok, true);
  assert.equal(r.changed, false);
});

// The owner's PC, 2026-12-22: both shortcuts were there but switched off in Task Manager (IMPEX since 2026-12-03), and IMPEX said that it
// starts with Windows. Nothing started it after a reboot.
test("E-1555: a shortcut that is switched off in Task Manager does not start anything, and IMPEX says so", () => {
  const files = [OLLAMA, `${STARTUP}\\IMPEX.lnk`, `${STARTUP}\\Ollama.lnk`];
  const off = (name: string) => ({ ...win(files), switchedOff: (lnk: string) => lnk === name || name === "*" });
  assert.deepEqual(autostartState(off("IMPEX.lnk")), { impex: false, impexOff: true, ollamaInstalled: true, ollama: true, ollamaOff: false });
  assert.deepEqual(autostartState(off("nothing")), { impex: true, impexOff: false, ollamaInstalled: true, ollama: true, ollamaOff: false });
  const chores = findChores(off("*")).filter((c) => /autostart/.test(c.id));
  assert.deepEqual(chores.map((c) => c.id), ["autostart", "ollama-autostart"]);
  for (const c of chores) { assert.match(c.detail, /switched off in Task Manager/); assert.ok(c.action); }
  // A flag without its shortcut (deleted since) changes nothing.
  assert.deepEqual(autostartState({ ...win([]), switchedOff: () => true }), { impex: false, impexOff: false, ollamaInstalled: false, ollama: false, ollamaOff: false });
});

test("E-1555: the button switches it on again; only the button does, a refresh of the shortcut leaves the owner's choice", async () => {
  const scripts: string[] = [];
  const shell = async (s: string) => { scripts.push(s); return "C:\\Startup\\IMPEX.lnk"; };
  const c = { ...win([OLLAMA, `${STARTUP}\\IMPEX.lnk`, `${STARTUP}\\Ollama.lnk`]), switchedOff: () => true, redact: (t: string) => t, shell };
  const dry = await fixChore("autostart", { ...c, apply: false });
  assert.deepEqual([dry.changed, scripts.length], [false, 0]);
  assert.match(dry.message, /Task Manager/);
  const done = await fixChore("autostart", { ...c, apply: true });
  assert.equal(done.changed, true);
  assert.match(scripts[0]!, /Remove-ItemProperty[^;]*StartupApproved\\StartupFolder[^;]*'IMPEX\.lnk'[^;]*SilentlyContinue/);
  assert.match(scripts[0]!, /;\(Join-Path \$dir 'IMPEX\.lnk'\)$/, "the shortcut's path comes last: PowerShell ends with the outcome of its last step, and with nothing to take away that one fails");
  await fixChore("ollama-autostart", { ...c, apply: true });
  assert.match(scripts[1]!, /Remove-ItemProperty[^;]*'Ollama\.lnk'/);
  assert.doesNotMatch(shortcutScript(impexShortcut("Startup")), /StartupApproved/, "npm run setup:desktop refreshes the shortcut with this");
});

test("E-1555: Windows' own note about a startup entry is read as Task Manager writes it", () => {
  const reg = (bytes: string) => `\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder\r\n    IMPEX.lnk    REG_BINARY    ${bytes}\r\n\r\n`;
  assert.equal(switchedOffIn(reg("030000001E7787AA7383DD01")), true, "the owner's PC, off since 2026-12-03");
  assert.equal(switchedOffIn(reg("020000000000000000000000")), false);
  assert.equal(switchedOffIn(""), false, "no entry: on");
});

test("E-1555: doctor --fix for everything leaves what somebody switched off in Task Manager; asked for by name, it is switched on", () => {
  const off = findChores({ ...win([`${STARTUP}\\IMPEX.lnk`]), switchedOff: () => true });
  assert.deepEqual(fixesToDo(["node", "doctor.ts", "--fix", "--apply"], off), []);
  assert.deepEqual(fixesToDo(["node", "doctor.ts", "--fix=autostart", "--apply"], off), ["autostart"]);
  assert.deepEqual(fixesToDo(["node", "doctor.ts", "--fix", "--apply"], findChores(win([OLLAMA]))), ["autostart", "ollama-autostart"], "never set up is nobody's choice");
  assert.deepEqual(fixesToDo(["node", "doctor.ts"], off), []);
});

test("E-1768: a busy machine whose first PowerShell needs 45 seconds still gets its shortcut", async () => {
  const slow = shellOn(async (_script, { timeoutMs }) => {
    if (timeoutMs < 45_000) throw new Error(`timed out after ${timeoutMs / 1000}s`);
    return { stdout: "C:\\Startup\\IMPEX.lnk\r\n", stderr: "", code: 0 };
  });
  assert.equal(await enableImpexAutostart(slow), "C:\\Startup\\IMPEX.lnk");
  await assert.rejects(shellOn(async () => ({ stdout: "", stderr: "Access denied\r\n", code: 1 }))("x"), /^Error: Access denied$/);
});

const REAL = process.platform === "win32" && Boolean(process.env.CI);
test("E-1555: a real Windows: what Task Manager switched off is seen, the button puts it right, and taking it away twice is no error", { skip: !REAL && "writes to this user's Startup folder: only on GitHub's Windows machine" }, async () => {
  const lnk = path.win32.join(startupFolder()!, "IMPEX.lnk");
  const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder";
  const reg = (...args: string[]) => execFileSync("reg.exe", args, { stdio: "ignore" });
  assert.equal(fs.existsSync(lnk), false, "this machine has none yet");
  try {
    assert.equal((await enableImpexAutostart()).toLowerCase(), lnk.toLowerCase(), "nothing to switch on: only the shortcut");
    assert.deepEqual([autostartState()!.impex, autostartState()!.impexOff], [true, false]);
    reg("add", key, "/v", "IMPEX.lnk", "/t", "REG_BINARY", "/d", "030000001E7787AA7383DD01", "/f");
    assert.deepEqual([autostartState()!.impex, autostartState()!.impexOff], [false, true]);
    const done = await fixChore("autostart", { dataDir: "x", redact: (t) => t, apply: true });
    assert.equal(done.changed, true, done.message);
    assert.deepEqual([autostartState()!.impex, autostartState()!.impexOff], [true, false]);
  } finally {
    await disableImpexAutostart();
    try { reg("delete", key, "/v", "IMPEX.lnk", "/f"); } catch { /* gone already */ }
  }
  assert.equal(fs.existsSync(lnk), false);
  await disableImpexAutostart();
});
