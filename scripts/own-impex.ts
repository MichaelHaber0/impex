// An IMPEX of a check's own: the committed files of this checkout in a temporary folder, with its own data, port and token, no account, no key
// and no setting of the owner's. `npm run live:verify -- --own --only live-goal` (or `live-site`) gives it that test, because the owner's IMPEX takes
// orders only from its own window and his phone (ADR-0408). It asks the open endpoints that need no key, and a local Ollama when one runs.
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { Api } from "./live-verify-lib.ts";

/** All it gets of this computer's environment: where programs are, and the way to the internet. Never a key, a setting of IMPEX or his folders. */
const PASSED = /^(?:path|pathext|systemroot|systemdrive|windir|comspec|lang|tz|https?_proxy|no_proxy|node_extra_ca_certs|ssl_cert_file|programfiles|programfiles\(x86\))$/i;

export function ownEnv(folder: string, env: Record<string, string | undefined> = process.env): Record<string, string> {
  const home = path.join(folder, "home"), temp = path.join(folder, "temp");
  const passed = Object.entries(env).filter((e): e is [string, string] => PASSED.test(e[0]) && e[1] !== undefined);
  return { ...Object.fromEntries(passed), HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: temp, TMP: temp, TMPDIR: temp };
}

/** Its .env: nothing that reaches the owner, his screen, his accounts or the code of the IMPEX he uses. */
export const ownSettings = (port: number, token: string): string => [
  `IMPEX_API_TOKEN=${token}`, `IMPEX_API_PORT=${port}`, "IMPEX_AUTONOMY=auto", "IMPEX_KEYLESS=on", "IMPEX_WINDOW_CHECK=off",
  "IMPEX_PC_CONTROL=off", "IMPEX_SELF_IMPROVE=off", "IMPEX_DESKTOP_NOTIFY=off", "IMPEX_PROACTIVE=off", "IMPEX_NO_WINDOW=1", "",
].join("\n");

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = net.createServer().once("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); });
});

export interface OwnImpex { api: Api & { token: string }; folder: string; stop: () => Promise<void> }

/** Starts it and waits until it answers. After `stop` the folder stays, with what the goal made and its log. */
export async function startOwnImpex(root: string, waitMs = 120_000): Promise<OwnImpex> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex-own-")), app = path.join(folder, "app"), modules = path.join(app, "node_modules");
  // Only what git knows: his own files that lie in the checkout stay out.
  for (const f of execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean)) {
    if (!fs.statSync(path.join(root, f), { throwIfNoEntry: false })?.isFile()) continue;
    fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(app, f));
  }
  // Windows looks for Chrome's usual folder below USERPROFILE; when AppData/Local is missing there, Chrome ends at once (E-2170).
  for (const d of ["home/AppData/Local", "home/AppData/Roaming", "temp"]) fs.mkdirSync(path.join(folder, d), { recursive: true });
  fs.symlinkSync(path.join(root, "node_modules"), modules, "junction");
  fs.writeFileSync(path.join(app, "impex.mcp.json"), '{"servers":{}}\n'); // no helper programs from npm
  const port = await freePort(), token = crypto.randomBytes(24).toString("hex"), base = `http://127.0.0.1:${port}`;
  fs.writeFileSync(path.join(app, ".env"), ownSettings(port, token), { mode: 0o600 });
  const out = fs.openSync(path.join(folder, "output.log"), "a");
  const child = spawn(process.execPath, ["src/cli/serve.ts"], { cwd: app, env: ownEnv(folder), stdio: ["ignore", out, out], windowsHide: true });
  fs.closeSync(out);
  let over = false;
  const ended = new Promise<void>((r) => { child.once("exit", () => { over = true; r(); }); child.once("error", () => { over = true; r(); }); });
  const kill = () => { if (!over) child.kill("SIGKILL"); };
  // The link alone: whoever removes this folder later must not reach the real packages through it. Also when the check itself is broken off.
  const unlink = () => fs.rmSync(modules, { force: true });
  const brokenOff = () => { kill(); try { unlink(); } catch { /* Windows may still hold it */ } };
  const bySignal = () => process.exit(130);
  process.once("exit", brokenOff);
  for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, bySignal);
  const stop = async () => {
    if (!over) child.kill();
    const late = setTimeout(kill, 15_000);
    await ended;
    clearTimeout(late);
    process.off("exit", brokenOff);
    for (const s of ["SIGINT", "SIGTERM"] as const) process.off(s, bySignal);
    // Windows may hold it a moment longer. A link that stays costs a line, never the result of an hour's goal.
    for (let left = 10; ; left -= 1) {
      try { unlink(); return; }
      catch (e) {
        if (!left) return console.error(`the link ${modules} to the real packages could not be removed (${(e as Error).message}): remove the link alone before you delete that folder`);
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  };
  const until = Date.now() + waitMs;
  while (!over && Date.now() < until) {
    if (await fetch(`${base}/health`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false)) return { api: { base, token }, folder, stop };
    await new Promise((r) => setTimeout(r, 300));
  }
  const why = over ? "it ended at once" : "it did not answer in time";
  await stop();
  throw new Error(`the IMPEX of this check did not start (${why}); its output is in ${path.join(folder, "output.log")}`);
}
