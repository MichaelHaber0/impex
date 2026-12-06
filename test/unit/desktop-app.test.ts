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
  assert.match(main, /fs\.watch\(dir/); // phone web publishing still watches for changes
});

test("desktop file changes and idle polling do not restart IMPEX or reload an active window", () => {
  const main = fs.readFileSync(path.join(DESKTOP_APP_DIR, "main.cjs"), "utf8");
  assert.doesNotMatch(main, /IMPEX_AUTO_RESTART|app\.relaunch\(|watch\(SELF/);
  assert.doesNotMatch(main, /watch\(WEB,[^\n]*(?:reloadWaiting|reloadIgnoringCache)/);
  assert.match(main, /label: "Restart IMPEX", click: \(\) => requestImpexRestart\(/);
  assert.doesNotMatch(main, /async function checkForUpdates\(\) \{[^}]*requestImpexRestart/);
});
