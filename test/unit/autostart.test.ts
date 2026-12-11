// E-362: IMPEX and Ollama come back after a reboot. No real PowerShell or Startup folder is touched: the shell is a stub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { autostartState, ollamaApp, startupFolder } from "../../src/setup/autostart.ts";
import { findChores, fixChore } from "../../src/setup/chores.ts";

const env = { APPDATA: "C:\\Users\\m\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\m\\AppData\\Local" };
const OLLAMA = "C:\\Users\\m\\AppData\\Local\\Programs\\Ollama\\ollama app.exe";
const STARTUP = "C:\\Users\\m\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup";
const win = (files: string[]) => ({ platform: "win32" as const, env, dataDir: "x", exists: (p: string) => files.includes(p) });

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
