// E-2155 (seen on the server 2026-12-25): one job that ran every 30 minutes used about 683,000 tokens by the early morning,
// nearly the whole day of all three Groq models, so Michael's own private chats would have failed too. FakeProvider only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLedger } from "../../src/models/limits.ts";
import { createRouter } from "../../src/models/router.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createSchedule, repeatsOften, type Repeat } from "../../src/scheduler/store.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import type { AdapterResult, CatalogEntry, ModelRequest, ProviderAdapter, ProviderId } from "../../src/models/types.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const T0 = Date.parse("2026-12-25T16:00:00Z"), MIN = 60_000, HOUR = 60 * MIN;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-e2155-"));
const free = (provider: ProviderId, id: string): CatalogEntry => ({ provider, id, maxOutputTokens: 8_192, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "test" });

/** Models that take 10,000 tokens a request; the listed ones have a day of 200,000, as Groq's have. */
function rig(entries: CatalogEntry[], daily: string[]) {
  const dir = tmp(), clock = { t: T0 };
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const adapter = (id: ProviderId): ProviderAdapter => ({ id, complete: async (r): Promise<AdapterResult> => ({ text: "ok", model: r.model.id, stopReason: "end", tokens: { input: 9_900, output: 100, cacheRead: 0, cacheWrite: 0 }, native: null }) });
  const ledger = createLedger({ now: () => clock.t });
  for (const k of daily) ledger.limited(k, { message: "Rate limit reached on tokens per day (TPD): Limit 200000, Used 199000, Requested 9000.", retryAfterMs: 1 });
  clock.t += 25 * HOUR; // a new day: the limit is known, nothing is used
  const router = createRouter({ candidates: entries, registry: createRegistry([...new Set(entries.map((e) => e.provider))].map(adapter)), ledger, usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0, now: () => clock.t, sleep: async (ms) => { clock.t += ms; } });
  const ask = async (n: number, more: Partial<ModelRequest>) => {
    const by: string[] = [];
    for (let i = 0; i < n; i++) {
      try { by.push((await router.complete({ system: "s", messages: [{ role: "user", text: "hello" }], maxTokens: 100, sessionId: "s", ...more })).provider); } catch { by.push("none"); }
      clock.t += 2 * MIN;
    }
    return by;
  };
  return { ask, ledger };
}
const count = (by: string[], who: string) => by.filter((b) => b === who).length;

test("E-2155: background work leaves half of a day's TOKENS too, and still uses them when nothing else answers", async () => {
  const both = rig([free("groq", "g"), free("kilo", "k")], ["groq/g"]);
  assert.equal(both.ledger.limitsOf("groq/g").tpd, 200_000);
  assert.equal(count(await both.ask(16, { background: true }), "groq"), 10, "100,000 of 200,000");
  assert.equal(count(await both.ask(3, {}), "groq"), 3, "his own messages still get it");
  const alone = rig([free("groq", "g")], ["groq/g"]);
  assert.ok(count(await alone.ask(18, { background: true }), "groq") > 15, "a goal is not stopped while an allowance is left");
});

test("E-2155: a job that repeats often stops at three quarters of a day, and his own message is still answered", async () => {
  const a = rig([free("groq", "g")], ["groq/g"]);
  const by = await a.ask(20, { background: true, recurring: true });
  assert.equal(count(by, "groq"), 15, "150,000 of 200,000");
  assert.deepEqual(await a.ask(3, {}), ["groq", "groq", "groq"]);
});

test("E-2155: OpenRouter's 50 a day, shared by its models, keep their quarter too", async () => {
  const a = rig([free("openrouter", "a:free"), free("openrouter", "b:free")], []);
  assert.equal(count(await a.ask(45, { background: true, recurring: true }), "openrouter"), 38);
  assert.equal(count(await a.ask(3, {}), "openrouter"), 3);
});

test("E-2155: which jobs repeat often", () => {
  const often = (o: { repeat?: Repeat; everyMs?: number; cron?: string }) => repeatsOften({ repeat: "none", ...o }, T0);
  assert.equal(often({ everyMs: 30 * MIN }), true);
  assert.equal(often({ repeat: "hourly" }), true);
  assert.equal(often({ cron: "*/30 9-17 * * 1-5" }), true);
  assert.equal(often({ cron: "0 7 * * *" }), false);
  assert.equal(often({ cron: "0 8,20 * * *" }), false);
  assert.equal(often({ repeat: "daily" }), false);
  assert.equal(often({ repeat: "weekly" }), false);
  assert.equal(often({}), false);
});

const loops = (n: number): FakeStep[] => Array.from({ length: n }, (_, i) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: `c${i}`, name: "recall", input: { query: `thing ${i}` } }] }));
const quiet = { deliver: async () => {}, signal: new AbortController().signal, now: () => T0 };

for (const [repeat, everyMs, continues] of [["hourly", undefined, 1], ["daily", undefined, 3]] as const) test(`E-2155: a ${repeat} job goes on after its step limit at most ${continues} times`, async () => {
  const t = testApp({ gemini: loops(60), groq: loops(60) }, { IMPEX_MAX_STEPS: "3", IMPEX_AUTO_CONTINUE: "3" });
  const s = createSchedule(path.join(tmp(), "schedule.json"), () => T0);
  s.add({ objective: "Look at what is new", at: T0 - 1000, repeat, ...(everyMs ? { everyMs } : {}) });
  await runDueJobs(t.app, s, quiet as never);
  const log = fs.readFileSync(path.join(t.dataDir, "log.jsonl"), "utf8");
  assert.equal(log.split("task_auto_continue").length - 1, continues);
});

test("E-2155: a job that repeats often waits for its next turn after a failure; a daily one is tried again as before", async () => {
  const failing = Array.from({ length: 60 }, () => ({ fail: { status: 503, message: "fake outage" } }));
  const run = async (repeat: "hourly" | "daily") => {
    const { app } = testApp({ gemini: failing, groq: failing });
    const s = createSchedule(path.join(tmp(), "schedule.json"), () => T0);
    const job = s.add({ objective: "Check the prices", at: T0 - 1000, repeat });
    await runDueJobs(app, s, quiet as never);
    return { retryAt: s.list()[0]!.retryAt, failures: app.recovery.streak(`job:${job.id}`)?.failures };
  };
  assert.deepEqual(await run("hourly"), { retryAt: undefined, failures: 1 });
  assert.ok((await run("daily")).retryAt);
});
