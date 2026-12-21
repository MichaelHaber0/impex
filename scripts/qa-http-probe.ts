// Black-box probe of the real HTTP API (QA 2026-12-20, ADR-0291): boots `src/cli/serve.ts` on a private port with an empty
// data folder, no keys and no tool servers, then checks what any stranger on the network can do, and times it under load.
// No model call is made and nothing leaves the machine. `npm run qa:probe` (about 15 s); exit 1 when a check fails.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-qa-probe-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const token = "qa-probe-token-0123456789abcdef";
fs.writeFileSync(path.join(dir, "mcp.json"), '{"servers":{}}');
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [path.join(root, "src/cli/serve.ts")], {
  cwd: root, stdio: "ignore",
  env: { PATH: process.env.PATH ?? "", HOME: dir, TMPDIR: dir, IMPEX_DATA_DIR: dir, IMPEX_API_PORT: String(port), IMPEX_API_TOKEN: token, IMPEX_MCP_CONFIG: path.join(dir, "mcp.json"), IMPEX_NO_WINDOW: "1" },
});
const rows: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail = "") => rows.push([name, ok, detail]);
child.on("error", (e) => check("the server process started", false, e.message));
// The path exactly as written: fetch() would fold `/../` away before sending it.
const rawGet = (p: string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, path: p, method: "GET", timeout: 10_000 }, (res) => { let t = ""; res.on("data", (c) => (t += c)); res.on("end", () => resolve({ status: res.statusCode ?? 0, text: t })); });
  req.on("error", reject); req.on("timeout", () => req.destroy(new Error("timeout"))); req.end();
});
const call = async (p: string, init: RequestInit & { raw?: boolean } = {}) => {
  const r = await fetch(base + p, { ...init, signal: AbortSignal.timeout(15_000) });
  const text = await r.text();
  return { status: r.status, text, headers: r.headers };
};
const auth = { authorization: `Bearer ${token}` };
const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))]!;

try {
  const t0 = Date.now();
  for (;;) {
    try { if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* not up yet */ }
    if (Date.now() - t0 > 60_000) throw new Error("the server did not answer /health within 60 s");
    await new Promise((r) => setTimeout(r, 300));
  }
  check("start-up to /health", Date.now() - t0 < 30_000, `${Date.now() - t0} ms`);

  check("no token is refused", (await call("/v1/overview")).status === 401);
  check("a wrong token is refused", (await call("/v1/overview", { headers: { authorization: "Bearer nope" } })).status === 401);
  check("the token in the query string is not accepted", (await call(`/v1/overview?token=${token}`)).status === 401);
  check("the right token is accepted", (await call("/v1/overview", { headers: auth })).status === 200);
  for (const m of ["POST", "DELETE", "PUT"]) check(`${m} without a token is refused`, [401, 404, 405].includes((await call("/v1/settings", { method: m })).status));

  const traversal = ["/../../etc/passwd", "/sites/..%2f..%2f..%2fetc/passwd", "/sites/../../package.json", "/%2e%2e/%2e%2e/etc/passwd", "/sites//etc/passwd", "/sites/.env", "/sites/..%5c..%5cpackage.json"];
  for (const p of traversal) {
    const r = await rawGet(p);
    check(`path ${p} serves no file`, r.status === 404 && !/root:|"name"/.test(r.text), String(r.status));
  }
  check("a 200 KB body is refused (413)", (await call("/v1/messages", { method: "POST", headers: auth, body: "a".repeat(200_000) })).status === 413);
  check("broken JSON is a 400, not a crash", (await call("/v1/messages", { method: "POST", headers: auth, body: "{" })).status === 400);
  check("an unsigned webhook is not a message", [400, 401, 403, 404, 503].includes((await call("/photon/webhook", { method: "POST", body: "{}" })).status));
  const page = await call("/");
  check("the page sends the security headers", page.headers.get("x-frame-options") === "DENY" && /default-src 'none'/.test(page.headers.get("content-security-policy") ?? "") && page.headers.get("x-content-type-options") === "nosniff");
  let locked = 0;
  for (let i = 0; i < 12; i++) if ((await call("/v1/login", { method: "POST", body: JSON.stringify({ password: `x${i}` }) })).status === 429) locked++;
  check("repeated wrong logins are rate-limited (429)", locked > 0, `${locked} of 12 locked out`);

  const rss = () => Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${child.pid}/status`, "utf8"))?.[1] ?? 0) / 1024;
  const before = process.platform === "linux" ? rss() : 0;
  for (const conc of [1, 10, 100, 500]) {
    const total = Math.max(200, conc * 4), lat: number[] = [];
    let bad = 0, next = 0;
    const t = performance.now();
    await Promise.all(Array.from({ length: conc }, async () => {
      while (next++ < total) {
        const s = performance.now();
        try { const r = await fetch(`${base}/v1/overview`, { headers: auth, signal: AbortSignal.timeout(30_000) }); await r.arrayBuffer(); if (!r.ok) bad++; } catch { bad++; }
        lat.push(performance.now() - s);
      }
    }));
    const secs = (performance.now() - t) / 1000;
    check(`/v1/overview at ${conc} concurrent`, bad === 0 && pct(lat, 0.95) < 2000, `${(total / secs).toFixed(0)}/s, p50 ${pct(lat, 0.5).toFixed(0)} ms, p95 ${pct(lat, 0.95).toFixed(0)} ms, failed ${bad}`);
  }
  if (before) check("memory after 3,000 requests", rss() - before < 150, `${before.toFixed(0)} MB to ${rss().toFixed(0)} MB`);
} catch (e) {
  check("probe ran to the end", false, e instanceof Error ? e.message : String(e));
} finally {
  child.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
for (const [name, ok, detail] of rows) console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
console.log(`\n${rows.filter((r) => r[1]).length}/${rows.length} checks pass.`);
process.exit(rows.every((r) => r[1]) ? 0 : 1);
