// Load test of the public platform with synthetic users and a mocked AI provider (ADR-0096). It measures the
// platform itself (HTTP, sessions, SQLite, memory recall, quotas), not real inference, which is limited by the free
// providers' allowances and is reported separately. Run: node scripts/load-public.ts [registered...] -- [concurrent...]
// Defaults: 100 1000 10000 registered; 10 25 50 100 concurrent, 5 messages each. Uses a temporary folder.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Accounts } from "../src/public/accounts.ts";
import { PublicAssistant } from "../src/public/assistant.ts";
import { hashPassword, hashPasswordSync, verifyPassword } from "../src/public/passwords.ts";
import { createPlatform } from "../src/public/platform.ts";
import { publicServer } from "../src/public/server.ts";

const args = process.argv.slice(2);
const split = args.indexOf("--");
const registered = (split >= 0 ? args.slice(0, split) : args).map(Number).filter(Boolean);
const concurrent = (split >= 0 ? args.slice(split + 1) : []).map(Number).filter(Boolean);
const REGISTERED = registered.length ? registered : [100, 1000, 10_000];
const CONCURRENT = concurrent.length ? concurrent : [10, 25, 50, 100];
const MESSAGES = 5;
const MODEL_DELAY_MS = 40;
const origin = "https://public.example";

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]! * 10) / 10 : 0; };
const mb = (n: number) => Math.round(n / 1048576 * 10) / 10;

async function run(users: number) {
  const dir = mkdtempSync(join(tmpdir(), "impex-load-"));
  const file = join(dir, "accounts.sqlite");
  const accounts = new Accounts(file, randomBytes(32));
  const platform = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, jobs: { global: 4 },
    policies: [{ provider: "mock", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000_000, tokensPerDay: 1e12 } }],
    candidates: [{ provider: "mock", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 64_000, tools: true }],
    providers: () => ({ async complete(req) {
      await new Promise((r) => setTimeout(r, MODEL_DELAY_MS));
      return { text: `ok ${req.messages.length}`, toolCalls: [], model: "m", stopReason: "end", tokens: { input: 300, output: 50, cacheRead: 0, cacheWrite: 0 }, native: null };
    } }),
  });
  platform.control.update("load", { userRequestsPerDay: 100_000, userTokensPerDay: 1e9 });
  // Registration in bulk with one precomputed hash: the scrypt cost is measured separately below.
  const hash = hashPasswordSync("load test password");
  const t0 = performance.now();
  const ids: string[] = [];
  for (let i = 0; i < users; i++) {
    const id = accounts.createPasswordAccount(`user${i}@load.test`, hash, Date.now())!;
    platform.store.provision(id);
    const t = platform.store.tenant(id);
    const c = t.conversations()[0]!;
    t.addMessage(c.id, "user", `hello, my project ${i} is about logistics and invoices`);
    t.addMessage(c.id, "assistant", "Noted, I can help with that.");
    t.remember({ layer: "fact", text: `User ${i} works in logistics`, source: "user" });
    ids.push(id);
  }
  const registerMs = performance.now() - t0;
  const dbBytes = statSync(file).size + (() => { try { return statSync(`${file}-wal`).size; } catch { return 0; } })();

  const { server } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin, platform: platform.api });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const results: Record<string, unknown>[] = [];
  for (const c of CONCURRENT.filter((n) => n <= users)) {
    const sessions = ids.slice(0, c).map((id) => ({ cookie: `__Host-impex=${accounts.startSession(id, Date.now())}`, conv: platform.store.tenant(id).conversations()[0]!.id }));
    const lat: number[] = [];
    let failed = 0, peakRss = 0;
    const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 20);
    const cpu0 = process.cpuUsage();
    const w0 = performance.now();
    await Promise.all(sessions.map(async (s) => {
      for (let m = 0; m < MESSAGES; m++) {
        const t1 = performance.now();
        const res = await fetch(`${base}/api/say`, { method: "POST", headers: { origin, cookie: s.cookie, "content-type": "application/json" }, body: JSON.stringify({ conversation: s.conv, text: `question ${m} about invoices and logistics` }) });
        const body = await res.json() as { reply?: string; limited?: string };
        lat.push(performance.now() - t1);
        if (res.status !== 200 || body.limited) failed++;
      }
    }));
    const wall = performance.now() - w0;
    clearInterval(sampler);
    const cpu = process.cpuUsage(cpu0);
    results.push({
      concurrent: c, requests: lat.length, failed, p50ms: pct(lat, 0.5), p95ms: pct(lat, 0.95), maxMs: pct(lat, 1),
      throughputPerSec: Math.round(lat.length / (wall / 1000) * 10) / 10, cpuShareOfOneCore: Math.round((cpu.user + cpu.system) / 1000 / wall * 100) / 100, peakRssMb: mb(peakRss),
    });
  }
  await new Promise<void>((r) => server.close(() => r()));
  platform.api.close();
  accounts.close();
  rmSync(dir, { recursive: true, force: true });
  return { registered: users, registerMsPerUser: Math.round(registerMs / users * 100) / 100, dbMb: mb(dbBytes), dbBytesPerUser: Math.round(dbBytes / users), runs: results };
}

const hashCost = async () => {
  const t = performance.now();
  const h = await hashPassword("measure me please");
  const hashMs = performance.now() - t;
  const v = performance.now();
  await Promise.all(Array.from({ length: 10 }, () => verifyPassword("measure me please", h)));
  return { hashMs: Math.round(hashMs), tenParallelLoginsMs: Math.round(performance.now() - v) };
};

const report = { node: process.version, platform: `${process.platform}/${process.arch}`, modelDelayMs: MODEL_DELAY_MS, messagesPerUser: MESSAGES, password: await hashCost(), scenarios: [] as unknown[] };
for (const n of REGISTERED) report.scenarios.push(await run(n));
console.log(JSON.stringify(report, null, 2));
