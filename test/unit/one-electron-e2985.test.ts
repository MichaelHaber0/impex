// E-2985: the real-window checks (window, Dive, phone) ran on the Electron 33 of the npm package while the Mac and Linux downloads carried 45.8.2,
// where Dive's own pages were refused the film of the screen ("display-capture" instead of "media"): no check could see it. One version for all.
import assert from "node:assert/strict";
import fs from "node:fs";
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
