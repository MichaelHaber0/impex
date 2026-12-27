/** For tests of what must never run away: a piece of code in a process of its own, ended when it takes more memory or time than it may. */
import { spawn } from "node:child_process";
import fs from "node:fs";

const CAP_MB = 450;
const CAP_S = 30;

/** Runs `code` in its own process (`src` is the address of the source folder); resolves with what it printed, or with "ended" when it took more than it may. `flags` are Node's; `mb` is for a test that itself makes large files in there. */
export function underCap(code: string, seconds = CAP_S, flags: readonly string[] = [], mb = CAP_MB): Promise<{ out: string; end: string }> {
  const src = new URL("../../src/", import.meta.url).href;
  // Without V8's background threads: Node 24 can hang in process.exit() for good when one of them waits for a clean-up of memory that only the main
  // thread can do (E-2278, nodejs/node#54918). Under load that was 8 of 176 runs, and 0 of 315 with this.
  const child = spawn(process.execPath, ["--single-threaded", ...flags, "--input-type=module", "-e", `const src = ${JSON.stringify(src)};\n${code}`], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let end = "";
  child.stdout.on("data", (d: Buffer) => { out += d; });
  child.stderr.on("data", (d: Buffer) => { out += d; });
  const since = performance.now();
  const watch = setInterval(() => {
    if (performance.now() - since > seconds * 1000) { end ||= `ended: no answer in ${seconds} s`; child.kill("SIGKILL"); }
    let kb = 0;
    try { kb = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${child.pid}/status`, "utf8"))?.[1] ?? 0); } catch { return; } // Linux only
    if (kb / 1024 > mb) { end = `ended: more than ${mb} MB`; child.kill("SIGKILL"); }
  }, 10);
  return new Promise((resolve) => child.on("close", (code) => { clearInterval(watch); resolve({ out, end: end || `exit ${code}` }); }));
}
