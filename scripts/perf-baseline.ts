// Local overhead of IMPEX's durable state, measured on this machine (E-466, ADR-0200). Nothing here calls a model, a
// network or a real account: it times the code IMPEX itself runs around them. Run: `node scripts/perf-baseline.ts`.
// Numbers are for comparing before and after a change on the same machine, not absolute promises.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createGoalStore } from "../src/goals/store.ts";
import { createSentLedger, mailKey } from "../src/email/sent-ledger.ts";
import { createSchedule } from "../src/scheduler/store.ts";
import { createLogger } from "../src/shared/logger.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-perf-"));
const rows: Array<{ what: string; n: number; totalMs: number; perOpMs: number }> = [];

function time(what: string, n: number, f: (i: number) => void): void {
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f(i);
  const totalMs = performance.now() - t0;
  rows.push({ what, n, totalMs: Math.round(totalMs * 10) / 10, perOpMs: Math.round((totalMs / n) * 1000) / 1000 });
}

// Start-up: the whole app built with a fake model (no key, no network), as every long-running entry point does it.
const { testApp } = await import("../test/unit/helpers.ts");
const a0 = performance.now();
const built = testApp({ gemini: [] });
const appBuildMs = performance.now() - a0;
void built;

const t0 = performance.now();
const goals = createGoalStore(path.join(dir, "goals.json"));
const startupMs = performance.now() - t0;
const ids = Array.from({ length: 30 }, (_, i) => goals.add({ title: `g${i}`, objective: `objective ${i}`, maxRounds: 100 }).id);
time("goal store update (30 goals on file)", 200, (i) => goals.update(ids[i % ids.length]!, { notes: `round ${i}`.repeat(50) }));

const ledger = createSentLedger(path.join(dir, "email-sent.json"));
time("sent ledger begin+sent, growing to 2000 entries", 2000, (i) => {
  const key = mailKey({ from: "a@x.com", to: `b${i}@y.com`, subject: "s", body: `body ${i}` });
  ledger.begin(key);
  ledger.sent(key, `id${i}`);
});
time("sent ledger lookup at 2000 entries", 500, (i) => ledger.get(mailKey({ from: "a@x.com", to: `b${i}@y.com`, subject: "s", body: `body ${i}` })));

const schedule = createSchedule(path.join(dir, "schedule.json"));
for (let i = 0; i < 100; i++) schedule.add({ objective: `job ${i}`, message: `m${i}`, at: Date.now() + 3_600_000, repeat: "none" });
time("schedule due() with 100 jobs", 500, () => schedule.due());

const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] });
time("logger.info (redacted, appended)", 5000, (i) => logger.info("perf", { i, detail: "x".repeat(80) }));

const mem = process.memoryUsage();
console.log(JSON.stringify({
  node: process.version, platform: `${process.platform}/${process.arch}`, cpus: os.cpus().length,
  storeOpenMs: Math.round(startupMs * 10) / 10,
  appBuildMs: Math.round(appBuildMs),
  rssMb: Math.round(mem.rss / 1048576), heapUsedMb: Math.round(mem.heapUsed / 1048576),
  rows,
}, null, 2));
fs.rmSync(dir, { recursive: true, force: true });
