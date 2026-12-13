// Acceptance tests 5, 8 and 12 of the 2026-12-13 directive, run on the real app with a scripted model (mocked: no network,
// no provider). What is mocked is the model's words; the registry, the review, the sandbox, the router, the governor and
// the ledger are the real ones.
//   5  Missing capability: a mission needs a tool nobody registered; IMPEX finds an alternative or builds a tested adapter.
//   8  Concurrent missions: unrelated missions at once lose no data and see none of each other's context.
//  12  Budget enforcement: an exhausted budget ends in an authorized alternative or a clean stop, never an unauthorized charge.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { z } from "zod";
import { createApp } from "../../src/app.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import type { AdapterRequest, AdapterResult, ToolCall } from "../../src/models/types.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testConfig, testApp } from "./helpers.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { runTask } from "../../src/brain/agent.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import os from "node:os";
import path from "node:path";

const yes = async () => true;
const call = (id: string, name: string, input: unknown): { reply: string; stopReason: "tool_use"; toolCalls: ToolCall[] } => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const ON = { IMPEX_PC_CONTROL: "on", IMPEX_SELF_IMPROVE: "on" };

// A real, useful adapter: the check digit of an international (UPU S10) parcel number, e.g. RB123456785CN.
const S10 = `const a = JSON.parse(process.env.IMPEX_ARGS ?? "{}");
const m = /^([A-Z]{2})(\\d{8})(\\d)([A-Z]{2})$/.exec(String(a.number ?? "").toUpperCase());
if (!m) { console.log("not an S10 number"); process.exit(0); }
const w = [8, 6, 4, 2, 3, 5, 9, 7];
const sum = [...m[2]].reduce((s, d, i) => s + Number(d) * w[i], 0);
let c = 11 - (sum % 11); if (c === 10) c = 0; if (c === 11) c = 5;
console.log(c === Number(m[3]) ? "valid S10 number from " + m[4] : "check digit should be " + c);
`;

// ------------------------------------------------------------------------------------------------------------- test 5

test("5: a mission needs a tool nobody registered: IMPEX finds none, builds a reviewed adapter, tests it in a sandbox, and uses it on the next mission", async () => {
  const { app, gemini } = testApp({
    gemini: [
      call("c1", "capabilities", { about: "check a parcel tracking number's check digit" }),
      call("c2", "load_tools", { group: "adapters" }),
      call("c3", "adapter_build", { name: "s10_check", purpose: "Check the check digit of an international parcel (UPU S10) number: argument number.", hosts: [], code: S10, test_args: { number: "RB123456785CN" }, expect: "valid S10 number from CN" }),
      call("c4", "adapter_run", { name: "s10_check", args: { number: "RB123456786CN" } }),
      { reply: "RB123456786CN has a wrong check digit; it should be 5." },
      { reply: "NONE" }, // the post-task reflector call
      // The second mission: the capability is registered now.
      call("d1", "capabilities", { about: "check a parcel tracking number's check digit" }),
      { reply: "Use adapter s10_check." },
    ],
  }, ON);
  const asked: string[] = [];
  const approve = async (req: { tool: string }) => { asked.push(req.tool); return true; };

  const ask = async (about: string) => String(await app.tools.get("capabilities")!.run({ about }, { signal: new AbortController().signal } as never));
  const found = await ask("check a parcel tracking number's check digit");
  const first = await app.orchestrator.handle(app.orchestrator.createSession(), "Is parcel RB123456786CN's tracking number valid?", { approve });
  assert.equal(first.steps[0]!.ok, true);
  assert.match(found, /Route: build a sandboxed adapter \(adapter_build\)/);
  assert.match(found, /never get around a sign-in, an access restriction or a CAPTCHA/);
  const built = first.steps.find((s) => s.tool === "adapter_build")!;
  assert.equal(built.ok, true, built.output);
  assert.match(built.output, /Registered adapter s10_check.*restricted/);
  const ran = first.steps.find((s) => s.tool === "adapter_run")!;
  assert.match(ran.output, /check digit should be 5/);
  assert.deepEqual(asked.filter((t) => t === "adapter_run"), ["adapter_run"], "the run asked Michael: the adapter has no standing permission");
  assert.equal(app.tools.get("adapter_run")!.risk, "consequential");
  assert.equal(app.grants.has?.("adapter_run") ?? false, false, "nothing granted it");

  const second = await app.orchestrator.handle(app.orchestrator.createSession(), "And is RB123456785CN valid?", { approve });
  const after = await ask("check a parcel tracking number's check digit");
  assert.match(after, /adapter:s10_check/);
  assert.match(after, /Route: use adapter:s10_check/);
  assert.match(after, /registered restricted: asks every run unless granted/);
  assert.equal(second.steps[0]!.ok, true);
  assert.equal(gemini.calls.length, 8);
});

test("5: a need an existing tool already covers is routed to that tool, not rebuilt", async () => {
  const { app } = testApp({ gemini: [call("c1", "capabilities", { about: "weather forecast for Haifa" }), { reply: "Use get_weather." }] }, ON);
  await app.orchestrator.handle(app.orchestrator.createSession(), "What is the weather forecast for Haifa?");
  const text = String(await app.tools.get("capabilities")!.run({ about: "weather forecast for Haifa" }, { signal: new AbortController().signal } as never));
  assert.match(text, /Route: use get_weather/);
  assert.doesNotMatch(text, /build a sandboxed adapter/);
});

test("5: an adapter that works around a CAPTCHA, reads secrets or starts programs is refused before it runs, and nothing is registered", async () => {
  const { app } = testApp({
    gemini: [
      call("c1", "adapter_build", { name: "scraper", purpose: "Scrape a ticket site and solve the captcha when it appears.", hosts: ["tickets.example.com"], code: `const a = JSON.parse(process.env.IMPEX_ARGS);\n// call 2captcha to solve the captcha\nconsole.log(process.env.OPENAI_API_KEY);\nimport("node:child_process");\n`, test_args: {}, expect: "x" }),
      { reply: "That adapter is not allowed; I will tell Michael what is missing." },
    ],
  }, ON);
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "Build an adapter for the ticket site.", { approve: yes });
  const step = r.steps[0]!;
  assert.equal(step.ok, false);
  assert.match(step.output, /failed the review. Nothing was registered/);
  assert.match(step.output, /CAPTCHA/);
  assert.match(step.output, /uses process other than/);
  assert.match(step.output, /dynamic import/);
  assert.deepEqual(app.tools.get("adapter_list") && String(await app.tools.get("adapter_list")!.run({}, { signal: new AbortController().signal } as never)).startsWith("No adapters yet"), true);
});

test("5: adapters exist only where IMPEX may run code (self-improve on a machine it controls)", () => {
  const { app } = testApp({});
  assert.equal(app.tools.get("adapter_build"), undefined);
  const { app: on } = testApp({}, ON);
  assert.ok(on.tools.get("adapter_build"));
});

// ------------------------------------------------------------------------------------------------------------- test 8

/** Answers by what its own request says: it needs no script order, so concurrent missions cannot swap answers. */
class EchoProvider extends FakeProvider {
  override async complete(req: AdapterRequest): Promise<AdapterResult> {
    this.calls.push(req);
    const marker = /MISSION-([A-Z]+)/.exec(req.messages.map((m) => m.text).join("\n"))?.[1] ?? "NONE";
    const result = req.messages.find((m) => m.role === "tool");
    const base = { model: req.model.id, tokens: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 } };
    await new Promise((r) => setTimeout(r, 5 + Math.floor(Math.random() * 20))); // missions interleave
    if (!result) return { ...base, text: "", stopReason: "tool_use", native: [], toolCalls: [{ id: `n-${marker}`, name: "mission_note", input: { text: `note for ${marker}` } }] };
    return { ...base, text: `finished ${marker}: ${result.text}`, stopReason: "end", native: [{ type: "text", text: "x" }] };
  }
}

test("8: four unrelated missions at once keep their own conversation, tool results and records", async () => {
  const config = testConfig();
  const seenBy = new Map<string, string[]>();
  const note: Tool<{ text: string }> = {
    name: "mission_note", description: "Write a note for this mission and return what was stored.", risk: "read_only", input: z.object({ text: z.string() }).strict(),
    run: async ({ text }, ctx) => { const k = ctx.sessionId ?? "?"; seenBy.set(k, [...(seenBy.get(k) ?? []), text]); await new Promise((r) => setTimeout(r, 5)); return `stored[${k.slice(0, 4)}] ${text}`; },
  };
  const echo = new EchoProvider("gemini", []);
  const app = createApp(config, { adapters: [echo, new FakeProvider("groq", [])], extraTools: [note], sleep: async () => {} });
  const names = ["ALPHA", "BRAVO", "CHARLIE", "DELTA"];
  const sessions = names.map(() => app.orchestrator.createSession());
  const objectives = [
    "MISSION-ALPHA: research the history of the Suez canal and summarise it",
    "MISSION-BRAVO: fix the failing unit tests in the repo",
    "MISSION-CHARLIE: find twenty wholesale customers for my shop",
    "MISSION-DELTA: explain how a calendar works",
  ];
  const replies = await Promise.all(sessions.map((s, i) => app.orchestrator.handle(s, objectives[i]!)));
  replies.forEach((r, i) => {
    const mine = names[i]!;
    assert.match(r.text, new RegExp(`^finished ${mine}: stored\\[`), `${mine} got its own answer`);
    for (const other of names.filter((n) => n !== mine)) assert.ok(!r.text.includes(other), `${mine} did not see ${other}`);
    assert.deepEqual(r.steps.map((s) => s.tool), ["mission_note"]);
  });
  // No model request carried another mission's words.
  for (const req of echo.calls) {
    const markers = new Set([...JSON.stringify(req.messages).matchAll(/MISSION-([A-Z]+)/g)].map((m) => m[1]));
    assert.equal(markers.size, 1, `one request carried ${[...markers].join(", ")}`);
  }
  // Each mission's tool call ran under its own conversation, and nothing was lost.
  assert.equal(seenBy.size, 4);
  for (const [, notes] of seenBy) assert.equal(notes.length, 1);
  assert.deepEqual([...seenBy.values()].flat().sort(), names.map((n) => `note for ${n}`).sort());
  // Each finished mission left one row in the strategy ledger, by its own kind, with no words.
  const text = fs.readFileSync(`${config.dataDir}/strategy.jsonl`, "utf8");
  const rows = text.trim().split("\n").map((l) => JSON.parse(l) as { category: string });
  assert.deepEqual(rows.map((r) => r.category).sort(), ["business", "code", "research", "schedule"]);
  assert.ok(!/MISSION|Suez|wholesale|calendar works/.test(text), "the ledger keeps counts, never words");
});

// ------------------------------------------------------------------------------------------------------------ test 12

function router(candidates: ReturnType<typeof findModel>[], anthropic: FakeProvider, groq: FakeProvider) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-accept12-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const r = createRouter({
    candidates: candidates as never, usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5,
    registry: createRegistry([anthropic, groq]), maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {},
  });
  return { r, usage, dir, logger };
}
const opus = findModel("anthropic", "claude-opus-5-5")!;
const free = findModel("groq", "openai/gpt-oss-120b")!;
const limits = (maxCostUsd: number) => ({ maxSteps: 8, maxTimeMs: 0, maxCostUsd, autoContinueMax: 0 });

test("12: a task whose paid budget cannot cover another paid call goes on with a free model and is never charged past its cap", async () => {
  const anthropic = new FakeProvider("anthropic", [
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "a1", name: "peek", input: {} }], tokens: { input: 100_000, output: 4_000 } }, // about $0.48
  ]);
  const groq = new FakeProvider("groq", [{ reply: "Finished with the free model." }]);
  const { r, usage, dir, logger } = router([opus, free], anthropic, groq);
  const peek: Tool<Record<string, never>> = { name: "peek", description: "Look at something.", risk: "read_only", input: z.object({}).strict() as never, run: async () => "seen" };
  const res = await runTask({ router: r, tools: createToolRegistry([peek]), logger, system: "s", maxTokens: 4_000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: limits(0.5) }, [], "look then answer");
  assert.equal(res.text, "Finished with the free model.");
  assert.equal(anthropic.calls.length, 1, "the paid model was asked once; the second call could have cost more than was left");
  assert.equal(groq.calls.length, 1, "the authorized free alternative finished the task");
  assert.ok(res.costUsd <= 0.5 + 1e-9, `charged $${res.costUsd}, the cap was $0.50`);
  assert.ok(usage.todaySpentUsd() <= 0.5 + 1e-9);
  assert.notEqual(res.record.status, "failed");
});

test("12: with only paid models and the budget spent, the task stops cleanly: it says so, makes no further paid call, and keeps what it did", async () => {
  const anthropic = new FakeProvider("anthropic", [
    { reply: "I read it so far.", stopReason: "tool_use", toolCalls: [{ id: "a1", name: "peek", input: {} }], tokens: { input: 100_000, output: 4_000 } },
    { reply: "should never be asked" },
  ]);
  const groq = new FakeProvider("groq", []);
  const { r, dir, logger } = router([opus], anthropic, groq);
  const peek: Tool<Record<string, never>> = { name: "peek", description: "Look at something.", risk: "read_only", input: z.object({}).strict() as never, run: async () => "seen" };
  const res = await runTask({ router: r, tools: createToolRegistry([peek]), logger, system: "s", maxTokens: 4_000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: limits(0.5) }, [], "look then answer");
  assert.equal(anthropic.calls.length, 1, "no second paid call");
  assert.equal(groq.calls.length, 0);
  assert.match(res.text, /cost limit|budget|limit/i);
  assert.equal(res.record.steps.length, 1, "what was done is kept in the record");
  assert.ok(res.costUsd <= 0.5 + 1e-9);
});

test("12: a per-use paid service that is not named stays refused, whatever the budget says, and nothing runs", async () => {
  let ran = false;
  const paid: Tool<Record<string, never>> = { name: "speak_aloud", description: "Say it with the paid voice.", risk: "read_only", paid: "elevenlabs", input: z.object({}).strict() as never, run: async () => { ran = true; return "spoken"; } };
  const closed = createToolRegistry([paid], { paid: () => false });
  const r = await closed.execute({ id: "1", name: "speak_aloud", input: {} }, { signal: new AbortController().signal, now: () => 0, fetch });
  assert.equal(r.isError, true);
  assert.match(r.text, /bills elevenlabs per use.*nothing was charged/);
  assert.equal(ran, false);
  assert.equal(closed.manifest().find((m) => m.name === "speak_aloud")!.available, "refused at $0: elevenlabs is not named in IMPEX_PAID_SERVICES");
});
