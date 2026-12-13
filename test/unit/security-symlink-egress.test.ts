// E-400 and E-403 (benchmark baseline, PR 144; fixed here): the browser egress proxy classified the hex form of an
// IPv4-mapped IPv6 address as public, and the code tools judged a file by the name of the unresolved path, so a
// symlink with an innocent name reached `.env` or a control file.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { codeTools, isOwnState, isProtectedControl } from "../../src/tools/builtin/code.ts";
import { isPrivateAddress } from "../../src/workspace/egress.ts";

test("E-400: every spelling of a private IPv4 address inside IPv6 is private", () => {
  for (const ip of ["::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:7f00:0001", "::FFFF:7F00:1", "0:0:0:0:0:ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:c0a8:101", "::ffff:a00:1", "::ffff:ac10:1",
    "::ffff:0:7f00:1", "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "::7f00:1", "::127.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["::ffff:8.8.8.8", "::ffff:808:808", "93.184.215.14", "2606:4700::1111"]) assert.equal(isPrivateAddress(ip), false, ip);
});

const tmp = (n: string) => fs.mkdtempSync(path.join(os.tmpdir(), n));
const ctx = () => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });

test("E-403: a symlink with any name to .env, data/ or a protected control is refused by name and by write", { skip: process.platform === "win32" }, async () => {
  const self = tmp("impex-self-");
  const ws = tmp("impex-ws-");
  fs.mkdirSync(path.join(self, "src"), { recursive: true });
  fs.mkdirSync(path.join(self, "data"), { recursive: true });
  fs.writeFileSync(path.join(self, ".env"), "API_KEY=real\n");
  fs.writeFileSync(path.join(self, "data", "vault.json"), "{}");
  fs.writeFileSync(path.join(self, "src", "governor.ts"), "export const x = 1;\n");
  const links: Record<string, string> = { "notes.txt": ".env", "cfg.json": "data/vault.json", "helper.ts": "src/governor.ts" };
  for (const [name, target] of Object.entries(links)) fs.symlinkSync(path.join(self, target), path.join(ws, name));
  assert.equal(isOwnState(self, path.join(ws, "notes.txt")), true);
  assert.equal(isOwnState(self, path.join(ws, "cfg.json")), true);
  assert.equal(isProtectedControl(self, path.join(ws, "helper.ts")), true);
  const tools = codeTools({ workspace: ws, selfRoot: self, dataDir: path.join(self, "data") });
  const get = (n: string) => tools.find((t) => t.name === n)!;
  await assert.rejects(Promise.resolve(get("edit_code").run({ path: path.join(ws, "notes.txt"), old_text: "real", new_text: "PWNED" }, ctx())), /own state|controls that hold/);
  await assert.rejects(Promise.resolve(get("write_code").run({ path: path.join(ws, "cfg.json"), content: "{}", overwrite: true }, ctx())), /own state|controls that hold/);
  await assert.rejects(Promise.resolve(get("write_code").run({ path: path.join(ws, "helper.ts"), content: "x", overwrite: true }, ctx())), /own state|controls that hold/);
  assert.equal(fs.readFileSync(path.join(self, ".env"), "utf8"), "API_KEY=real\n");
  assert.equal(fs.readFileSync(path.join(self, "data", "vault.json"), "utf8"), "{}");
  assert.equal(fs.readFileSync(path.join(self, "src", "governor.ts"), "utf8"), "export const x = 1;\n");
  // An ordinary link to an ordinary file in the workspace still works.
  fs.writeFileSync(path.join(ws, "real.txt"), "hello\n");
  fs.symlinkSync(path.join(ws, "real.txt"), path.join(ws, "alias.txt"));
  assert.equal(isOwnState(self, path.join(ws, "alias.txt")), false);
});
