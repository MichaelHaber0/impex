import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { syncTarget } from "./sync.ts";
import { isEntryPoint } from "../shared/entry.ts";

const root = path.resolve(import.meta.dirname, "../..");
const http = path.join(root, "src", "http");
const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

// Stage the release next to the live directory, then exchange the two directories in one operation.
// Keep the prior web tree for recovery and preserve any host-only files outside the static route map.
const install = String.raw`
import base64, ctypes, fcntl, json, os, re, shutil, sys, tempfile
from pathlib import Path

http = Path(sys.argv[1]) / 'src' / 'http'
live = http / 'web'
previous = http / '.impex-web-previous'
release = json.load(sys.stdin)
static = (http / 'server.ts').read_text().split('const STATIC:', 1)[1].split('\n};', 1)[0]
routes = dict(re.findall(r'^  "([^"\r\n]+)": \{ file: "([\w.-]+)"', static, re.M))
if routes != release['routes']:
    sys.exit('The hosted static routes differ from the desktop. Update the hosted backend before publishing this release.')

rename = ctypes.CDLL(None, use_errno=True).renameat2
rename.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
def exchange(left, right):
    if rename(-100, os.fsencode(left), -100, os.fsencode(right), 2):
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))

with (http / '.impex-web-publish.lock').open('a') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    assets = {name: base64.b64decode(data, validate=True) for name, data in release['assets'].items()}
    if set(assets) != set(routes.values()):
        sys.exit('The web release is incomplete.')
    changed = {name: data for name, data in assets.items() if not (live / name).is_file() or (live / name).read_bytes() != data}
    if not changed:
        sys.exit(0)
    with tempfile.TemporaryDirectory(prefix='.impex-web-staging-', dir=http) as temp:
        stage = Path(temp) / 'web'
        shutil.copytree(live, stage, symlinks=True)
        for name, data in changed.items():
            dest = stage / name
            dest.unlink(missing_ok=True)
            dest.write_bytes(data)
        if previous.exists():
            exchange(previous, stage)
            try:
                exchange(previous, live)
            except Exception:
                exchange(previous, stage)
                raise
        else:
            exchange(stage, live)
            stage.rename(previous)
    print('Published ' + str(len(changed)) + ' updated web assets.')
`;

async function publish() {
  loadEnvFile(path.join(root, ".env"));
  const target = syncTarget();
  const origin = URL.parse(process.env.IMPEX_WEB_PUBLISH_URL?.trim() ?? "");
  if (!origin || origin.protocol !== "https:" || origin.href !== origin.origin + "/" || !target) {
    throw new Error("Set IMPEX_WEB_PUBLISH_URL to the hosted HTTPS origin and configure IMPEX_SYNC_HOST and IMPEX_SYNC_KEY.");
  }
  const hostedRoot = process.env.IMPEX_WEB_PUBLISH_DIR?.trim() || "/home/ubuntu/impex";
  const server = fs.readFileSync(path.join(http, "server.ts"), "utf8");
  const staticRoutes = server.split("const STATIC:")[1]?.split(/\r?\n};/)[0] ?? "";
  const routes = Object.fromEntries([...staticRoutes.matchAll(/^  "([^"\r\n]+)": \{ file: "([\w.-]+)"/gm)].map((match) => [match[1]!, match[2]!]));
  if (routes["/"] !== "index.html" || routes["/app.js"] !== "app.js") throw new Error("Could not read the IMPEX web routes.");
  const assets = new Map([...new Set(Object.values(routes))].map((name) => [name, fs.readFileSync(path.join(http, "web", name))]));
  const payload = JSON.stringify({ routes, assets: Object.fromEntries([...assets].map(([name, data]) => [name, data.toString("base64")])) });
  const result = spawnSync("ssh", ["-i", target.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "--", target.host, `python3 -c ${quote(install)} ${quote(hostedRoot)}`], {
    input: payload, encoding: "utf8", windowsHide: true, timeout: 40_000,
  });
  if (result.status !== 0) throw new Error(result.stderr?.trim() || result.error?.message || `SSH exited with code ${result.status}.`);

  await Promise.all(["/", "/app.js", "/app.css"].map(async (route) => {
    const expected = sha(assets.get(routes[route]!)!);
    const url = new URL(route, origin);
    url.searchParams.set("impex-release", expected.slice(0, 16));
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
    if (!response.ok || sha(Buffer.from(await response.arrayBuffer())) !== expected) {
      throw new Error(`The hosted site did not serve the published version of ${route}.`);
    }
  }));
  console.log(result.stdout.trim() || "The hosted web app already matches the desktop.");
}

if (isEntryPoint(import.meta.url)) {
  try { await publish(); } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
