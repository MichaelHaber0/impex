// ADR-0214 (E-540..E-543): what IMPEX spent, said plainly. The ledger (data/usage.jsonl) had every call with its cost, but
// the only views were "today" and "this session" (lost on a restart); nothing showed spend by model or by day, free
// against paid, or whether the $0 rule held. The report reads the ledger and says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { costReport, formatCostReport, readUsage } from "../../src/models/cost-report.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { PAID_SERVICES } from "../../src/config/paid.ts";
import { testApp } from "./helpers.ts";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const DAY = 86_400_000;
const rec = (ago: number, o: Record<string, unknown> = {}) => ({
  ts: new Date(NOW - ago).toISOString(), sessionId: "s1", provider: "groq", model: "openai/gpt-oss-120b",
  tokens: { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, priceEstimated: false, latencyMs: 400, stopReason: "end", fallbackFrom: null, ...o,
});
const O = { now: NOW, days: 7, dailyBudgetUsd: 0, taskBudgetUsd: 0.5, paidServices: [] as string[] };

test("E-540: all free: the report says nothing was spent and counts the calls by day and model", () => {
  const r = costReport([rec(0), rec(1000), rec(DAY, { model: "qwen/qwen3.8-27b" }), rec(2 * DAY, { provider: "gemini", model: "gemini-3.5-flash" })] as never, O);
  assert.equal(r.paidSpendUsd, 0);
  assert.equal(r.freeCalls, 4);
  assert.equal(r.paidCalls, 0);
  assert.deepEqual(r.byDay.map((d) => [d.day, d.calls]), [["2026-12-13", 2], ["2026-12-12", 1], ["2026-12-11", 1]]);
  assert.deepEqual(r.byModel.map((m) => [`${m.provider}/${m.model}`, m.calls]), [["groq/openai/gpt-oss-120b", 2], ["groq/qwen/qwen3.8-27b", 1], ["gemini/gemini-3.5-flash", 1]]);
  assert.match(r.verdict, /^No money was spent on models in the last 7 days: 4 calls, all on free models\./);
});

test("E-540: paid calls are summed, named and compared with the budget; an old call is outside the window", () => {
  const p = { provider: "anthropic", model: "claude-opus-5-5" };
  const r = costReport([rec(0, { ...p, costUsd: 0.12, sessionId: "s2" }), rec(DAY, { ...p, costUsd: 0.08, sessionId: "s3" }), rec(10 * DAY, { ...p, costUsd: 50 })] as never, { ...O, dailyBudgetUsd: 1 });
  assert.equal(r.paidSpendUsd, 0.2);
  assert.equal(r.paidCalls, 2);
  assert.match(r.verdict, /^\$0\.20 was spent on paid models in the last 7 days \(2 calls\); the daily budget is \$1\.00\./);
  assert.deepEqual(r.bySession.map((s) => [s.session, s.costUsd]), [["s2", 0.12], ["s3", 0.08]]);
});

test("E-540: spend while the budget is $0 is a breach and says so", () => {
  const r = costReport([rec(0, { provider: "anthropic", model: "claude-opus-5-5", costUsd: 0.01 })] as never, O);
  assert.equal(r.breach, true);
  assert.match(r.verdict, /BREACH: the daily budget is \$0\.00 but \$0\.01 was spent on paid models/);
});

test("ADR-0401: what the two allowed Claude models cost is said apart and is no breach; any other paid call still is", () => {
  const sonnet = { provider: "anthropic", model: "claude-sonnet-5-6" }, opus = { provider: "anthropic", model: "claude-opus-5-6" };
  const help = [rec(0), rec(0, { ...sonnet, costUsd: 0.3 }), rec(DAY, { ...opus, costUsd: 0.2 })];
  const r = costReport(help as never, { ...O, claude: "Claude (paid, on): $0.30 today of $2.00, $0.50 of $89.00 in all." });
  assert.deepEqual([r.breach, r.claudeUsd, r.paidSpendUsd, r.freeCalls], [false, 0.5, 0.5, 1]);
  assert.equal(r.verdict, "$0.50 went to the Claude models you allowed in the last 7 days (2 calls). Everything else was free: 1 call.");
  assert.match(formatCostReport(r), /\nClaude \(paid, on\): \$0\.30 today of \$2\.00, \$0\.50 of \$89\.00 in all\.\n/);
  const other = costReport([...help, rec(0, { provider: "anthropic", model: "claude-opus-5-5", costUsd: 0.01 })] as never, O);
  assert.equal(other.breach, true);
  assert.match(other.verdict, /^BREACH: the daily budget is \$0\.00 but \$0\.01 was spent on paid models in the last 7 days \(1 call\)\..* \$0\.50 went to the Claude models you allowed/);
  const budget = costReport([...help, rec(0, { provider: "custom", model: "x", costUsd: 0.02 })] as never, { ...O, dailyBudgetUsd: 1 });
  assert.match(budget.verdict, /^\$0\.02 was spent on paid models in the last 7 days \(1 call\); the daily budget is \$1\.00\. \$0\.50 went to the Claude models you allowed/);
  assert.match(costReport([rec(0, { ...sonnet, costUsd: 0.0042 })] as never, O).verdict, /^\$0\.0042 went to/, "less than a cent is not nothing");
});

test("E-541: fallbacks and estimated prices are counted, never hidden", () => {
  const r = costReport([rec(0, { fallbackFrom: "anthropic" }), rec(1, { priceEstimated: true })] as never, O);
  assert.equal(r.fallbackCalls, 1);
  assert.equal(r.estimatedPriceCalls, 1);
  assert.match(formatCostReport(r), /1 call had an estimated price/);
});

test("E-541: paid services are listed as off unless Michael named them", () => {
  assert.match(formatCostReport(costReport([], O)), /Per-use paid services switched on: none \(sms, elevenlabs, openai are off\)\./);
  assert.match(formatCostReport(costReport([], { ...O, paidServices: ["sms"] })), /Per-use paid services switched on: sms \(elevenlabs, openai are off\)\./);
});

test("E-541: the ledger is read as it is on disk, a damaged line skipped, and survives a restart", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-cost-")), "usage.jsonl");
  fs.writeFileSync(file, [JSON.stringify(rec(0)), "{broken", JSON.stringify(rec(1000, { sessionId: "s9" })), JSON.stringify({ ts: "nope" })].join("\n") + "\n");
  const rows = readUsage(file);
  assert.equal(rows.length, 2);
  assert.deepEqual(readUsage(path.join(os.tmpdir(), "does-not-exist.jsonl")), []);
});

test("E-542: the cost_report tool and GET /v1/costs both read the real ledger", async (t) => {
  const ta = testApp({});
  fs.writeFileSync(path.join(ta.dataDir, "usage.jsonl"), [JSON.stringify(rec(0, { ts: new Date().toISOString() }))].join("\n") + "\n");
  const tool = ta.app.tools.get("cost_report")!;
  assert.equal(tool.risk, "read_only");
  assert.equal(tool.group, "dashboard");
  const out = await tool.run({ days: 7 }, { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
  assert.match(typeof out === "string" ? out : out.text, /No money was spent on models in the last 7 days: 1 call, all on free models\./);

  const srv = await startHttpServer(ta.app, { token: "t".repeat(32), port: 0 });
  t.after(() => srv.close());
  const url = `http://127.0.0.1:${srv.port}/v1/costs?days=3`;
  assert.equal((await fetch(url)).status, 401);
  const body = (await (await fetch(url, { headers: { authorization: `Bearer ${"t".repeat(32)}` } })).json()) as { days: number; paidSpendUsd: number; freeCalls: number; breach: boolean };
  assert.deepEqual([body.days, body.paidSpendUsd, body.freeCalls, body.breach], [3, 0, 1, false]);
});

test("E-543: docs/cost-architecture.md names every per-use paid service and every free-model provider IMPEX can use", async () => {
  const doc = fs.readFileSync("docs/cost-architecture.md", "utf8");
  for (const s of PAID_SERVICES) assert.match(doc, new RegExp(`\\b${s}\\b`, "i"), `paid service ${s}`);
  const { FREE_PROVIDERS } = await import("../../src/models/free-providers.ts");
  for (const p of FREE_PROVIDERS) assert.match(doc.toLowerCase(), new RegExp(`\\b${p.id}\\b`), `provider ${p.id}`);
  assert.match(doc, /IMPEX_DAILY_BUDGET_USD/);
  assert.match(doc, /IMPEX_PAID_SERVICES/);
  assert.match(doc, /IMPEX_TASK_BUDGET_USD/);
});
