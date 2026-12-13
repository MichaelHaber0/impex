// ADR-0240, E-703: a notification survives IMPEX being killed. Real child processes, SIGKILL, a restart on the same folder.
// The phone is a fake that keeps a ledger by message key (as Photon's outbox does) and logs one line per real send.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHILD = path.resolve("test/fixtures/inject-notify-child.ts");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-notify-restart-"));

function run(mode: string, dir: string, killOnAck: boolean): Promise<{ out: string; signal: string | null; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CHILD, mode, dir], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`child ${mode} did not finish: ${out}`)); }, 40_000);
    child.stdout.on("data", (d: Buffer) => {
      out += d.toString();
      if (killOnAck && out.includes("ack 0")) child.kill("SIGKILL");
    });
    child.on("exit", (code, signal) => { clearTimeout(timer); resolve({ out, signal, code }); });
    child.on("error", reject);
  });
}
const phoneLines = (dir: string) => { try { return fs.readFileSync(path.join(dir, "phone.log"), "utf8").split("\n").filter(Boolean); } catch { return []; } };
const history = (dir: string) => (JSON.parse(fs.readFileSync(path.join(dir, "notify-history.json"), "utf8")) as { entries: Array<{ outcome: string; attempts: number }> }).entries;

test("E-703: a completion notice the phone refused is still waiting after a SIGKILL and is delivered once after the restart", async () => {
  const dir = tmp();
  const first = await run("down", dir, true);
  assert.equal(process.platform === "win32" ? true : first.signal, process.platform === "win32" ? true : "SIGKILL");
  assert.equal(phoneLines(dir).length, 0, "the phone heard nothing before the kill");
  assert.equal(history(dir)[0]!.outcome, "pending", "the notice is on disk as pending, not lost with the process");
  const second = await run("restart", dir, false);
  assert.match(second.out, /pending 0/);
  const lines = phoneLines(dir);
  assert.equal(lines.length, 1, `the phone heard it exactly once: ${JSON.stringify(lines)}`);
  assert.match(lines[0]!, /finished building your website/);
  assert.equal(history(dir)[0]!.outcome, "delivered");
});

test("E-703: killed after the phone took the message but before it was written down, the restart does not tell the phone twice", async () => {
  const dir = tmp();
  const first = await run("window", dir, false);
  assert.ok(fs.existsSync(path.join(dir, "killed-here")), "the child reached the crash point");
  assert.ok(!first.out.includes("survived"));
  assert.equal(phoneLines(dir).length, 1, "the phone has it already");
  assert.equal(history(dir)[0]!.outcome, "pending", "IMPEX did not know it had gone");
  const second = await run("restart", dir, false);
  assert.match(second.out, /pending 0/);
  assert.equal(phoneLines(dir).length, 1, "the retry used the same message key, so the phone's ledger kept it to one");
  assert.equal(history(dir)[0]!.outcome, "delivered");
});
