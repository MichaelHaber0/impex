// ADR-0401: the exchange of the paid Claude key and count over the SSH link. The commands that would run on the server run
// here in a real shell on a temporary folder; the SSH connection itself is not part of these tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sshClaudeTransport } from "../../src/cli/sync-claude.ts";
import { ssh, type SyncTarget } from "../../src/cli/sync.ts";

const noShell = process.platform === "win32" ? "the server's commands need a Unix shell" : false;
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-sync-claude-"));
const target = (remoteDir: string): SyncTarget => ({ host: "ubuntu@server.test", keyFile: "k", remoteDir });
/** What `ssh` does with a command, on this computer. */
const here = (_t: SyncTarget, command: string, input?: string): string => {
  const r = spawnSync("sh", ["-c", command], { input, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || `exit ${r.status}`);
  return r.stdout;
};

test("claude exchange: reads both files in one go, and tells a missing file from a folder that cannot be read", { skip: noShell }, () => {
  const d = dir();
  const t = sshClaudeTransport(target(`${d}/`), here);
  assert.deepEqual(t.read(), { spend: "\n", key: "" });
  fs.writeFileSync(path.join(d, "claude-spend.jsonl"), '{"t":"begin","id":"b"}\n{"t":"met","id":"pc"}\n');
  assert.equal(t.read().spend.trim(), '{"t":"begin","id":"b"}\n{"t":"met","id":"pc"}');
  assert.equal(t.read().key, "");
  fs.writeFileSync(path.join(d, "paid-claude.json"), '{"v":1}\n');
  assert.equal(t.read().key, '{"v":1}');
  assert.throws(() => sshClaudeTransport(target(path.join(d, "nowhere")), here).read(), /nowhere|cd/);
  fs.rmSync(path.join(d, "claude-spend.jsonl"));
  fs.mkdirSync(path.join(d, "claude-spend.jsonl")); // there, but not readable as a file
  assert.throws(() => t.read(), "a count that cannot be read is not the same as none");
});

test("claude exchange: what is left on the server is whole, and only its user can read it", { skip: noShell }, () => {
  const d = dir();
  const t = sshClaudeTransport(target(d), here);
  t.write("paid-claude.peer.json", '{"v":1,"note":"it\'s $HOME `date`"}');
  const file = path.join(d, "paid-claude.peer.json");
  assert.equal(fs.readFileSync(file, "utf8"), '{"v":1,"note":"it\'s $HOME `date`"}');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(d), ["paid-claude.peer.json"]);
});

test("claude exchange: an answer that was cut off is not taken for an empty one", () => {
  assert.throws(() => sshClaudeTransport(target("/x"), () => "").read(), /not whole/);
  assert.throws(() => sshClaudeTransport(target("/x"), () => '{"t":"begin","id":"b"}\n').read(), /not whole/);
});

test("the SSH link carries a file of several megabytes", { skip: noShell }, () => {
  const d = dir();
  fs.writeFileSync(path.join(d, "ssh"), "#!/bin/sh\nhead -c 3000000 /dev/zero | tr '\\0' 'x'\n", { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${d}${path.delimiter}${before}`;
  try { assert.equal(ssh(target("/x"), "cat big").length, 3_000_000); } finally { process.env.PATH = before; }
});
