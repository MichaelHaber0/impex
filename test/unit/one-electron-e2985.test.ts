// E-2985: the real-window checks (window, Dive, phone) ran on the Electron 33 of the npm package while the Mac and Linux downloads carried 45.8.2,
// where Dive's own pages were refused the film of the screen ("display-capture" instead of "media"): no check could see it. One version for all.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const ROOT = path.join(import.meta.dirname, "..", "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

test("E-2985: the checks run the Electron that every download carries: one exact version in package.json, its lock, the Mac and the Linux build", () => {
  const wanted = (JSON.parse(read("package.json")) as { devDependencies: Record<string, string> }).devDependencies.electron!;
  assert.match(wanted, /^\d+\.\d+\.\d+$/, "an exact version: a range would let the checks and the downloads drift apart again");
  const locked = (JSON.parse(read("package-lock.json")) as { packages: Record<string, { version: string }> }).packages["node_modules/electron"]!.version;
  assert.equal(locked, wanted, "package-lock.json");
  for (const build of ["scripts/build-mac-app.ts", "scripts/build-linux-app.ts"]) {
    assert.equal(/const ELECTRON = \{ version: "([^"]+)"/.exec(read(build))?.[1], wanted, build);
  }
});

test("E-2985: a change of the Electron version runs the real-window checks on Windows, a Mac and Linux", () => {
  for (const workflow of ["windows", "mac", "linux"]) {
    assert.match(read(`.github/workflows/${workflow}.yml`), /^ {6}- "package-lock\.json"$/m, `${workflow}.yml runs when package-lock.json changes`);
  }
});

test("E-2985: Dive's own pages get the film of the screen under either name, and the page of a call still gets neither camera nor microphone", () => {
  const dive = read("src/desktop/electron/dive/dive.cjs");
  assert.match(dive, /const SEES = \["media", "display-capture"\];/);
  assert.equal(dive.match(/SEES\.includes\(perm\)/g)?.length, 2, "asked and checked by the same list");
  const call = read("src/desktop/electron/dive/phone/call.cjs");
  assert.match(call, /own\.setPermissionRequestHandler\(\(_wc, _perm, ok\) => ok\(false\)\)/, "the page of the call is given nothing");
  assert.match(call, /perm === "display-capture" \|\| \(perm === "media" && !d\.mediaTypes\?\.length\)/, "the film: the screen only, never a kind of camera or microphone");
});

test("E-2985: the install step fetches Electron where the package is, and not where it is asked to leave it: the checks and the setup script have no use for it", () => {
  const step = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts.postinstall!;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-electron-"));
  const run = (asked: Record<string, string> = {}) => {
    const { ELECTRON_SKIP_BINARY_DOWNLOAD: _, ...env } = process.env;
    const r = spawnSync(step, { cwd: dir, shell: true, encoding: "utf8", env: { ...env, ...asked } }); // in the shell npm uses
    return [r.status, r.stdout.includes("fetched"), r.stderr];
  };
  try {
    assert.deepEqual(run(), [0, false, ""], "installed without the development packages there is nothing to fetch");
    fs.mkdirSync(path.join(dir, "node_modules", "electron"), { recursive: true });
    fs.writeFileSync(path.join(dir, "node_modules", "electron", "install.js"), 'console.log("fetched");');
    assert.deepEqual(run(), [0, true, ""]);
    assert.deepEqual(run({ ELECTRON_SKIP_BINARY_DOWNLOAD: "1" }), [0, false, ""]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const file of [".github/workflows/check.yml", ".github/workflows/windows.yml", "scripts/codex-setup.sh"]) assert.match(read(file), /ELECTRON_SKIP_BINARY_DOWNLOAD/, `${file} relies on it`);
});
