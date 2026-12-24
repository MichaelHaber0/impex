// The IMPEX desktop app (2026-11-26): how it is started, and that its files are there.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DESKTOP_APP_DIR, desktopCommand } from "../../src/desktop/launch.ts";

test("the desktop app starts through Electron with IMPEX's node; without Electron there is none", () => {
  const c = desktopCommand({ electron: "C:\e\electron.exe", node: "C:\nodejs\node.exe", wake: true });
  assert.deepEqual(c, { file: "C:\e\electron.exe", args: [DESKTOP_APP_DIR, "--node=C:\nodejs\node.exe", "--wake"] });
  assert.equal(desktopCommand({ electron: undefined }), undefined);
  for (const f of ["main.cjs", "package.json", "icon.ico"]) assert.ok(fs.existsSync(path.join(DESKTOP_APP_DIR, f)), f);
  const main = fs.readFileSync(path.join(DESKTOP_APP_DIR, "main.cjs"), "utf8");
  assert.match(main, /requestSingleInstanceLock/); // one window, brought forward when opened again
  assert.match(main, /watchFolder\(dir/); // updates arrive by themselves (desktop-changes.test.ts)
});

test("the desktop app does not restart IMPEX on every new commit unless IMPEX_AUTO_RESTART is on", () => {
  const main = fs.readFileSync(path.join(DESKTOP_APP_DIR, "main.cjs"), "utf8");
  assert.match(main, /function autoRestartOn\(\)[^\n]*IMPEX_AUTO_RESTART/);
  assert.match(main, /if \(autoRestartOn\(\)\) restartImpexIfNew\(false\)/); // the timer only restarts when asked to
  assert.doesNotMatch(main, /applyWaiting\(\); restartImpexIfNew\(false\)/); // the old unconditional call is gone
  assert.match(main, /checkForUpdates[\s\S]*restartImpexIfNew\(byHand\)/); // "Check for updates" still does it on demand
});
