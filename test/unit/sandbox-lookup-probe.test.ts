// Temporary, for the review of the sandbox (E-1437): on Windows, does looking up a module reach another computer's share?
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

test("probe: a module looked up on a share, from inside the permission model", { skip: process.platform !== "win32" }, (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lookup-")));
  const preload = path.resolve("src/workspace/sandbox-preload.mjs");
  fs.writeFileSync(path.join(dir, "p.cjs"), String.raw`
const out = {}; const code = (f) => { const t = Date.now(); let c; try { c = "found " + f(); } catch (e) { c = e.code; } return c + " in " + (Date.now() - t) + " ms"; };
for (const p of ["\\\\localhost\\C$\\Windows\\win.ini", "\\\\localhost\\C$\\Windows\\nope.ini", "\\\\localhost\\C$\\Windows", "\\\\no-such-host-4711.invalid\\s\\x"]) { out[p] = code(() => require.resolve(p)); out["fs " + p] = code(() => require("fs").statSync(p)); }
(async () => { for (const p of ["file://localhost/C$/Windows/win.ini", "file://127.0.0.1/C$/Windows/win.ini", "file://127.0.0.1/C$/Windows/nope.ini", "file://no-such-host-4712.invalid/s/x.mjs"]) { const t = Date.now(); try { await import(p); out[p] = "loaded"; } catch (e) { out[p] = e.code + " in " + (Date.now() - t) + " ms"; } } console.log(JSON.stringify(out)); })();
`);
  const r = spawnSync(process.execPath, ["--permission", `--allow-fs-read=${dir}`, `--allow-fs-read=${preload}`, `--allow-fs-write=${dir}`, "--import", pathToFileURL(preload).href, "--", path.join(dir, "p.cjs")], { cwd: dir, encoding: "utf8", timeout: 120_000, env: { SystemRoot: process.env.SystemRoot ?? "" } });
  t.diagnostic(`LOOKUP-PROBE ${r.status} ${r.stdout.trim()} ${r.stderr.trim().slice(0, 600)}`);
});
