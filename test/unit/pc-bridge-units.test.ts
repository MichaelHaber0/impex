// The way from the server's IMPEX, which has a network of its own, to the tunnel to the owner's PC (E-2045): the units in deploy/ as they are.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { BRIDGE_PORT } from "../../src/bridge.ts";

const deploy = path.join(import.meta.dirname, "../../deploy");
const unit = (name: string) => fs.readFileSync(path.join(deploy, name), "utf8");

test("the units open one port, the bridge's, inside IMPEX's network and lead to that port only", () => {
  assert.match(unit("impex-pc-bridge.socket"), new RegExp(`^ListenStream=127\\.0\\.0\\.1:${BRIDGE_PORT}$`, "m"));
  assert.match(unit("impex-pc-bridge.socket"), /^PrivateNetwork=yes$/m);
  assert.match(unit("impex-pc-bridge.socket"), /^ExecStartPre=\S*grep -qw landlock /m, "no way without the fence's kernel part");
  assert.match(unit("impex-pc-bridge.service"), new RegExp(`^ExecStart=\\S+systemd-socket-proxyd .*127\\.0\\.0\\.1:${BRIDGE_PORT}$`, "m"));
  assert.doesNotMatch(unit("impex-pc-bridge.service").replace(/^#.*$/gm, ""), /PrivateNetwork=yes|impex\.service|^(?:Requires|BindsTo|Wants)=/m);
});

// Real systemd, with a stand-in for IMPEX; only on GitHub's throw-away machine, never on a computer that somebody uses.
const runner = process.env.GITHUB_ACTIONS === "true" && process.platform === "linux" && spawnSync("sudo", ["-n", "systemctl", "--version"]).status === 0;
test("real systemd: IMPEX in its own network reaches the tunnel, also after a restart and after stop and start", { skip: runner ? false : "needs a throw-away machine with systemd", timeout: 90_000 }, async (t) => {
  const run = (file: string, ...a: string[]) => new Promise<string>((ok, no) => execFile("sudo", ["-n", file, ...a], (e, out, err) => (e ? no(new Error(err || e.message)) : ok(out))));
  const sys = (...a: string[]) => run("systemctl", ...a);
  const main = "[Service]\nPrivateNetwork=yes\nRestrictAddressFamilies=AF_INET AF_INET6\nRestrictNamespaces=yes\nExecStart=/bin/sleep 600\n";
  const units: Record<string, string> = { "impex.service": main, "impex-pc-bridge.socket": unit("impex-pc-bridge.socket"), "impex-pc-bridge.service": unit("impex-pc-bridge.service") };
  for (const [name, text] of Object.entries(units)) execFileSync("sudo", ["-n", "tee", `/run/systemd/system/${name}`], { input: text });
  const pc = http.createServer((req, res) => { req.resume(); req.on("end", () => res.end(`his PC: ${req.method} ${req.headers["x-impex-proof"] ?? ""}`)); });
  await new Promise<void>((ok) => pc.listen(BRIDGE_PORT, "127.0.0.1", ok)); // the tunnel's end, on the host
  t.after(async () => {
    pc.closeAllConnections(); pc.close();
    await sys("disable", "--runtime", "impex-pc-bridge.socket").catch(() => {});
    await sys("stop", "impex-pc-bridge.socket", "impex-pc-bridge.service", "impex.service").catch(() => {});
    execFileSync("sudo", ["-n", "rm", "-f", ...Object.keys(units).map((n) => `/run/systemd/system/${n}`)]);
    await sys("daemon-reload");
  });
  await sys("daemon-reload");
  /** What IMPEX itself would get: a request from inside its network. */
  const fromInside = async () => {
    const pid = (await sys("show", "impex.service", "-p", "MainPID", "--value")).trim();
    return run("nsenter", "-t", pid, "-n", "curl", "-sS", "-m", "5", "-X", "POST", "-H", "x-impex-proof: server k", "-d", "{}", `http://127.0.0.1:${BRIDGE_PORT}/v1/messages`);
  };
  /** systemctl waits for IMPEX alone; the way opens a moment after it (After=impex.service). Then it must work at the first try. */
  const open = async () => {
    for (let i = 0; i < 100 && !/=active/.test(await sys("show", "impex-pc-bridge.socket", "-p", "ActiveState")); i += 1) await new Promise((r) => setTimeout(r, 50));
    assert.match(await sys("show", "impex-pc-bridge.socket", "-p", "ActiveState"), /=active/, "the way opens with IMPEX");
  };
  await sys("start", "impex.service");
  await assert.rejects(fromInside(), /connect/i, "without the units there is no way, as on the server until now");
  await sys("enable", "--runtime", "--now", "impex-pc-bridge.socket");
  assert.equal(await fromInside(), "his PC: POST server k");
  await sys("restart", "impex.service");
  await open();
  assert.equal(await fromInside(), "his PC: POST server k");
  await sys("stop", "impex.service");
  assert.match(await sys("show", "impex-pc-bridge.socket", "-p", "ActiveState"), /=inactive/);
  await sys("start", "impex.service");
  await open();
  assert.equal(await fromInside(), "his PC: POST server k");
  pc.closeAllConnections(); pc.close(); // the PC is off
  await assert.rejects(fromInside(), /reply|reset|connect/i);
  assert.match(await sys("show", "impex.service", "-p", "ActiveState"), /=active/);
});
