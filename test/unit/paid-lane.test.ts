// ADR-0402: one call to a paid Claude model, for a task that needs it. What it is sent is made for Claude (nothing it
// would refuse, and the same beginning every time, so the cache makes it cheap); whatever goes wrong, the free models go on.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLAUDE_CAPS, CLAUDE_HELPERS, usdToMicro } from "../../src/config/paid.ts";
import { createGate, type PaidAccount } from "../../src/models/paid/gate.ts";
import { createLane, wireMessages, type LaneClosed, type LaneOptions, type LaneProblem, type PaidRequest } from "../../src/models/paid/lane.ts";
import { createSpend, type SpendCaps } from "../../src/models/paid/spend.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import type { ChatMessage } from "../../src/models/types.ts";
import { KEY, ORG, claudeWire, netError, type WireReply } from "./claude-wire.ts";

const SONNET = CLAUDE_HELPERS.sonnet.id;
const TOOLS = [{ name: "read_code", description: "Read a file.", inputSchema: { type: "object", properties: { path: { type: "string" } } } }];

function kit(script: WireReply | WireReply[] = { text: "ok" }, o: { caps?: Partial<SpendCaps>; free?: WireReply; needsPeer?: boolean; usage?: LaneOptions["usage"] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-lane-"));
  const wire = claudeWire(script, o.free);
  let at = Date.parse("2026-12-24T12:00:00Z");
  const now = () => at;
  const account: { now: PaidAccount | "locked" | undefined } = { now: { key: KEY, organization: ORG } };
  const logs: string[] = [];
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [KEY], stderr: { write: (s: string) => logs.push(s) } });
  const spend = createSpend({ file: path.join(dir, "claude-spend.jsonl"), role: "pc", caps: { ...CLAUDE_CAPS, ...o.caps }, now, needsPeer: () => o.needsPeer ?? false });
  spend.begin();
  const problems: LaneProblem[] = [];
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now });
  const gate = createGate({ account: () => account.now, spend, fetch: wire.fetch, now, onAlarm: () => { account.now = undefined; } });
  const lane = createLane({ ready: () => account.now !== undefined, gate, usage: o.usage ?? usage, logger, now, onProblem: (p) => problems.push(p) });
  const ask = (over: Partial<PaidRequest> = {}) => lane.ask({ helper: "sonnet", task: "t1", capUsd: 0.5, why: "checks", system: "You are IMPEX.", tools: TOOLS, messages: [{ role: "user", text: "Fix the tests." }], effort: "medium", sessionId: "s1", ...over });
  return { dir, wire, spend, usage, lane, ask, problems, account, now, wait: (ms: number) => { at += ms; }, file: (n: string) => fs.readFileSync(path.join(dir, n), "utf8") };
}

test("paid lane: a reply comes back as any model's reply, with its real cost, and stands in the usage record", async () => {
  const k = kit({ text: "looking", toolCalls: [{ id: "toolu_9", name: "read_code", input: { path: "a.ts" } }], usage: { input_tokens: 100, cache_creation_input_tokens: 2000, output_tokens: 300 } });
  const r = (await k.ask())!;
  assert.deepEqual([r.text, r.provider, r.model, r.stopReason, r.priceEstimated], ["looking", "anthropic", SONNET, "tool_use", false]);
  assert.deepEqual(r.toolCalls, [{ id: "toolu_9", name: "read_code", input: { path: "a.ts" } }]);
  assert.equal(r.costUsd, (100 * 2 + 2000 * 2.5 + 300 * 10) / 1e6);
  assert.deepEqual(r.attempts.map((a) => [a.provider, a.outcome]), [["anthropic", "ok"]]);
  assert.equal(k.usage.today().costUsd, r.costUsd);
  assert.equal(k.usage.session("s1").calls, 1);
  const sent = k.wire.paid[0]!.body!;
  assert.deepEqual([sent.model, sent.max_tokens, sent.output_config], [SONNET, 16_000, { effort: "medium" }]);
  assert.equal(r.native, undefined, "Claude's thinking is not kept: it would have to be paid again on every later call");
});

test("paid lane: what is sent is what Claude accepts, whatever the free models left behind", () => {
  const messages: ChatMessage[] = [
    { role: "assistant", text: "Hello" }, // a conversation has to begin with him
    { role: "user", text: "Fix it" },
    { role: "assistant", text: "   ", native: { provider: "groq", content: { odd: 1 } }, toolCalls: [{ id: "call:1/odd id", name: "read_code", input: { path: "a" } }, { id: "call:1/odd id2", name: "read_code", input: "not json" }] },
    { role: "tool", text: "", toolCallId: "call:1/odd id" },
    { role: "user", text: "a note from the program", internal: true },
    { role: "tool", text: "result of a call nobody made", toolCallId: "ghost" },
    { role: "assistant", text: "  " },
    { role: "user", text: " " },
    { role: "assistant", text: "Done?" },
    { role: "user", text: "go on" },
  ];
  assert.deepEqual(wireMessages(messages), [
    { role: "user", text: "Fix it" },
    { role: "assistant", text: "", toolCalls: [{ id: "t1", name: "read_code", input: { path: "a" } }, { id: "t2", name: "read_code", input: {} }] },
    { role: "tool", text: "(empty)", toolCallId: "t1" },
    { role: "tool", text: "(no result)", toolCallId: "t2", isError: true },
    { role: "user", text: "a note from the program" },
    { role: "assistant", text: "Done?" },
    { role: "user", text: "go on" },
  ]);
  assert.equal(wireMessages([{ role: "user", text: "a" }, { role: "assistant", text: "b" }]), undefined, "nothing is asked of Claude when the last word is a model's");
  assert.equal(wireMessages([]), undefined);
});

test("paid lane: a result stays with the call that asked for it, also when calls share a name or a result is missing", () => {
  const call = (path: string) => ({ id: "x", name: "read_code", input: { path } });
  const result = (text: string): ChatMessage => ({ role: "tool", text, toolCallId: "x" });
  const sent = wireMessages([
    { role: "user", text: "go" },
    { role: "assistant", text: "", toolCalls: [call("a")] }, // its result is lost
    { role: "assistant", text: "", toolCalls: [call("b"), call("c")] }, result("of b"), result("of c"),
  ])!;
  assert.deepEqual(sent.filter((m) => m.role === "tool").map((m) => [m.toolCallId, m.text]), [["t1", "(no result)"], ["t2", "of b"], ["t3", "of c"]]);
});

test("paid lane: a tool's odd name is made one Claude accepts; a failed result and a picture arrive as what they are", async () => {
  const k = kit();
  const image = { mediaType: "image/png" as const, data: "iVBORw0KGgo=" };
  await k.ask({ messages: [
    { role: "user", text: "", images: [image] },
    { role: "assistant", text: "", toolCalls: ["my tool/é", "a".repeat(200), ""].map((name, i) => ({ id: `c${i}`, name, input: {} })) },
    { role: "tool", text: "no such file", toolCallId: "c0", isError: true },
    { role: "tool", text: "a screenshot", toolCallId: "c1", images: [image] },
    { role: "tool", text: "fine", toolCallId: "c2" },
  ] });
  const [asked, calls, results] = k.wire.paid[0]!.body!.messages;
  const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } };
  assert.deepEqual(asked.content[0], picture);
  assert.deepEqual(calls.content.map((c: { name: string }) => c.name), ["my_tool__", "a".repeat(128), "tool"]);
  assert.deepEqual(results.content, [
    { type: "tool_result", tool_use_id: "t1", content: "no such file", is_error: true },
    { type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "a screenshot" }, picture] },
    { type: "tool_result", tool_use_id: "t3", content: "fine" },
  ]);
});

test("paid lane: a later call of a task repeats the earlier one byte for byte, so its beginning is read from the cache", async () => {
  const k = kit();
  const first: ChatMessage[] = [{ role: "user", text: "Fix it" }, { role: "assistant", text: "", toolCalls: [{ id: "x", name: "read_code", input: { path: "a" } }] }, { role: "tool", text: "one", toolCallId: "x" }];
  await k.ask({ messages: first });
  await k.ask({ messages: [...first, { role: "assistant", text: "", toolCalls: [{ id: "x", name: "read_code", input: { path: "b" } }] }, { role: "tool", text: "two", toolCallId: "x" }] });
  const [a, b] = k.wire.paid.map((s) => s.body!);
  assert.deepEqual([b!.system, b!.tools], [a!.system, a!.tools]);
  assert.ok(JSON.stringify(b!.messages).startsWith(JSON.stringify(a!.messages).slice(0, -1)));
  assert.equal(new Set(JSON.stringify(b!.messages).match(/"t\d+"/g)).size, 2, "one name for one call, also when a model used the same name twice");
});

test("paid lane: nothing to ask, no key or switched off: no call, and nothing goes wrong", async () => {
  const k = kit();
  assert.equal(await k.ask({ messages: [{ role: "assistant", text: "hi" }] }), undefined);
  k.account.now = undefined;
  assert.equal(k.lane.closed("sonnet", "t1"), "off");
  assert.equal(await k.ask(), undefined);
  assert.equal(k.wire.sent.length, 0);
});

test("paid lane: a key this computer cannot open rests for an hour, he is told, and then it is tried again", async () => {
  const k = kit();
  k.account.now = "locked";
  assert.equal(await k.ask(), undefined);
  assert.equal(k.lane.closed("sonnet", "t1"), "locked");
  assert.equal(k.lane.closed("opus", "t2"), "locked", "both models have the same key");
  assert.deepEqual(k.problems, ["locked"]);
  k.account.now = { key: KEY, organization: ORG };
  k.wait(3_599_000);
  assert.equal(await k.ask(), undefined);
  assert.equal(k.wire.sent.length, 0);
  k.wait(1_000);
  assert.ok(await k.ask());
});

test("paid lane: his own stop ends the task; every other failure only means that the free models go on", async () => {
  const stop = new AbortController();
  const k = kit({ text: "ok", during: () => stop.abort() });
  await assert.rejects(k.ask({ signal: stop.signal }), (e: { kind?: string }) => e.kind === "CANCELLED");
  for (const r of [{ throws: netError("ECONNRESET") }, { cut: "at once" as const }, { cut: "error event" as const }, { error: { status: 500, type: "api_error" } }, { error: { status: 400, type: "invalid_request_error" } }]) assert.equal(await kit(r).ask(), undefined, JSON.stringify(r));
});

const MIN = 60_000;
test("paid lane: out of credit, his own limit at Claude, busy: not asked again for a while, and he is told what is his to do", async () => {
  const cases: Array<[WireReply, number, LaneClosed, LaneProblem[]]> = [
    [{ error: { status: 400, type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }, 6 * 60 * MIN, "credit", ["credit"]],
    [{ error: { status: 402, type: "billing_error" } }, 6 * 60 * MIN, "credit", ["credit"]],
    [{ error: { status: 400, type: "invalid_request_error", message: "You have reached your specified workspace API usage limits. You will regain access on 2027-01-01." } }, 24 * 60 * MIN, "console-limit", ["console-limit"]],
    [{ error: { status: 429, type: "rate_limit_error", code: "enforced_spend_limit_reached" } }, 24 * 60 * MIN, "console-limit", ["console-limit"]],
    [{ error: { status: 429, type: "rate_limit_error", headers: { "retry-after": "300" } } }, 5 * MIN, "busy", []],
    [{ error: { status: 429, type: "rate_limit_error" } }, MIN, "busy", []],
    [{ error: { status: 529, type: "overloaded_error" } }, 2 * MIN, "busy", []],
    [{ throws: netError("ENOTFOUND") }, 2 * MIN, "busy", []],
  ];
  for (const [r, ms, why, problems] of cases) {
    const k = kit([r, { text: "ok" }]);
    assert.equal(await k.ask(), undefined);
    assert.deepEqual(k.problems, problems, JSON.stringify(r));
    const sent = k.wire.sent.length;
    k.wait(ms - 1000);
    assert.deepEqual([k.lane.closed("sonnet", "t2"), k.lane.closed("opus", "t2")], [why, why], JSON.stringify(r));
    assert.equal(await k.ask({ task: "t2" }), undefined);
    assert.equal(k.wire.sent.length, sent, "nothing is sent meanwhile");
    k.wait(2000);
    assert.equal(k.lane.closed("sonnet", "t2"), undefined);
    assert.equal((await k.ask({ task: "t2" }))?.text, "ok");
  }
});

test("paid lane: a request Claude does not accept, or declines, is not paid for a second time in that task", async () => {
  for (const r of [{ error: { status: 400, type: "invalid_request_error", message: "messages: something is wrong" } }, { error: { status: 413, type: "request_too_large" } }, { text: "", stop: "refusal" }]) {
    const k = kit([r, { text: "ok" }]);
    assert.equal(await k.ask(), undefined, "a declined request is the free models' again");
    assert.equal(k.lane.closed("sonnet", "t1"), "declined");
    assert.equal(k.lane.closed("sonnet", "t2"), undefined, "another task may ask");
    assert.equal((await k.ask({ task: "t2" }))?.text, "ok");
    assert.deepEqual(k.problems, []);
  }
});

test("paid lane: a request whose cost cannot be bounded is not sent, and not tried again in that task", async () => {
  const cases: Array<[string, Partial<PaidRequest>]> = [["dearer than any call may be", { system: "x".repeat(600_000) }], ["a form the gate does not know", { tools: [{ name: "a", description: "", inputSchema: [] as unknown as Record<string, unknown> }] }]];
  for (const [what, over] of cases) {
    const k = kit();
    assert.equal(await k.ask(over), undefined, what);
    assert.deepEqual([k.wire.paid.length, k.lane.closed("sonnet", "t1"), k.lane.closed("sonnet", "t2"), k.problems], [0, "declined", undefined, []], what);
  }
});

test("paid lane: a reply that holds nothing, or was declined in the middle, is no reply", async () => {
  for (const r of [{ text: "" }, { text: "I can start, but", stop: "refusal" }] as WireReply[]) {
    const k = kit(r);
    assert.equal(await k.ask(), undefined, JSON.stringify(r));
    assert.equal(k.lane.closed("sonnet", "t1"), "declined");
    assert.ok(k.spend.state().total > 0, "it was paid, so it is counted");
  }
});

test("paid lane: a model this organization does not have is left out, the other one still helps", async () => {
  const k = kit([{ error: { status: 404, type: "not_found_error" } }, { text: "ok" }]);
  assert.equal(await k.ask({ helper: "opus" }), undefined);
  assert.deepEqual([k.lane.closed("opus", "t2"), k.lane.closed("sonnet", "t1")], ["model", undefined]);
  assert.equal((await k.ask())?.text, "ok");
});

test("paid lane: a used-up task, day or lifetime share says no without sending, and only the lifetime one is told", async () => {
  const day = 86_400_000;
  const task = kit();
  assert.equal(await task.ask({ capUsd: 0.001 }), undefined);
  assert.deepEqual([task.lane.closed("sonnet", "t1"), task.lane.closed("sonnet", "t2"), task.lane.closed("opus", "t1"), task.problems], ["task", undefined, undefined, []]);
  const today = kit({ text: "ok" }, { caps: { day: 1000 } });
  assert.equal(await today.ask(), undefined);
  assert.deepEqual([today.lane.closed("sonnet", "t2"), today.problems], ["day", []]);
  today.wait(day);
  assert.equal(today.lane.closed("sonnet", "t2"), undefined);
  const all = kit({ text: "ok" }, { caps: { alone: 1000 } });
  assert.equal(await all.ask(), undefined);
  assert.deepEqual([all.lane.closed("sonnet", "t2"), all.problems], ["lifetime", ["lifetime"]]);
  all.wait(day - 1);
  assert.equal(all.lane.closed("sonnet", "t2"), "lifetime", "looked at again once a day");
  all.wait(29 * day);
  await all.ask();
  for (const k of [task, today, all]) assert.equal(k.wire.paid.length, 0);
});

test("paid lane: the day's limit ends with the day on this computer's clock", async () => {
  const k = kit({ text: "ok" }, { caps: { day: 1000 } });
  const midnight = new Date(k.now()).setHours(24, 0, 0, 0);
  k.wait(midnight - k.now() - 10 * MIN);
  await k.ask();
  k.wait(9 * MIN);
  assert.equal(k.lane.closed("sonnet", "t2"), "day");
  k.wait(2 * MIN);
  assert.equal(k.lane.closed("sonnet", "t2"), undefined);
});

test("paid lane: while nobody can say whose key it is, or what the other computer has spent, it waits two minutes and says which", async () => {
  for (const [k, why] of [[kit({ text: "ok" }, { free: { throws: netError("ENOTFOUND") } }), "busy"], [kit({ text: "ok" }, { needsPeer: true }), "peer"]] as const) {
    assert.equal(await k.ask(), undefined);
    assert.deepEqual([k.lane.closed("sonnet", "t2"), k.lane.closed("opus", "t2"), k.wire.paid.length, k.problems], [why, why, 0, []]);
    k.wait(2 * MIN - 1000);
    assert.equal(k.lane.closed("sonnet", "t2"), why);
    k.wait(2000);
    assert.equal(k.lane.closed("sonnet", "t2"), undefined);
  }
});

test("paid lane: however long Claude asks to be left alone, it is asked again after an hour at the latest", async () => {
  const k = kit([{ error: { status: 429, type: "rate_limit_error", headers: { "retry-after": "86400" } } }, { text: "ok" }]);
  await k.ask();
  k.wait(59 * MIN);
  assert.equal(k.lane.closed("sonnet", "t1"), "busy");
  k.wait(2 * MIN);
  assert.equal((await k.ask())?.text, "ok");
});

test("paid lane: another address or key in the environment changes nothing", async () => {
  const names = ["ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_CUSTOM_HEADERS"];
  const before = names.map((n) => process.env[n]);
  names.forEach((n, i) => { process.env[n] = ["https://elsewhere.test", "sk-ant-api03-somebody-elses", "a-personal-sign-in", "x-api-key: sk-ant-api03-somebody-elses"][i]; });
  try {
    const k = kit();
    assert.equal((await k.ask())?.text, "ok");
    assert.equal(k.wire.paid[0]!.url.startsWith("https://api.anthropic.com/v1/messages"), true);
    assert.equal(k.wire.paid[0]!.headers["x-api-key"], KEY);
    assert.ok(!JSON.stringify(k.wire.sent).match(/elsewhere|somebody|personal/));
  } finally {
    names.forEach((n, i) => { if (before[i] === undefined) delete process.env[n]; else process.env[n] = before[i]; });
  }
});

test("paid lane: a paid reply is not lost because the usage record cannot be written", async () => {
  const k = kit({ text: "ok" }, { usage: { record: () => { throw new Error("disk full"); } } });
  assert.equal((await k.ask())?.text, "ok");
});

test("paid lane: a count that cannot be read stops the help and is told", async () => {
  const k = kit();
  fs.writeFileSync(path.join(k.dir, "claude-spend.jsonl"), "");
  assert.equal(await k.ask(), undefined);
  assert.deepEqual([k.wire.paid.length, k.lane.closed("opus", "t9"), k.problems], [0, "count", ["count"]]);
  k.wait(10 * 60_000);
  assert.equal(k.lane.closed("opus", "t9"), undefined, "it is looked at again after ten minutes");
});

test("paid lane: neither the log nor the usage record holds the key, the request or the reply", async () => {
  const k = kit([{ text: "a secret answer" }, { error: { status: 400, type: "invalid_request_error", message: "messages.0: a secret request" } }]);
  await k.ask({ messages: [{ role: "user", text: "a secret request" }] });
  await k.ask({ messages: [{ role: "user", text: "a secret request" }] });
  const all = k.file("log.jsonl") + k.file("usage.jsonl") + k.file("claude-spend.jsonl");
  assert.match(all, /paid_call/);
  assert.ok(!all.includes("secret") && !all.includes(KEY), all);
});

test("paid lane: what one task may spend comes from the caller, in dollars", async () => {
  const k = kit({ text: "ok", usage: { input_tokens: 0, output_tokens: 12_000 } }); // $0.12 a call
  for (let i = 0; i < 6; i++) await k.ask({ capUsd: 0.5 });
  assert.deepEqual([k.wire.paid.length, k.spend.state().total], [4, usdToMicro(0.48)], "a fifth would most likely pass $0.50");
  await k.ask({ task: "t2", capUsd: 0.02 });
  assert.equal(k.wire.paid.length, 4, "not even one usual call fits into $0.02");
});

test("paid lane: after he changed something, what rested is asked again, but not what a task's request was refused for", async () => {
  const k = kit([{ error: { status: 400, type: "invalid_request_error", message: "Your credit balance is too low to access the Claude API." } }, { stop: "refusal" }, { text: "ok" }]);
  await k.ask();
  assert.equal(k.lane.closed("sonnet", "t1"), "credit");
  k.lane.wake();
  assert.equal(k.lane.closed("sonnet", "t1"), undefined);
  await k.ask();
  assert.equal(k.lane.closed("sonnet", "t1"), "declined");
  k.lane.wake();
  assert.equal(k.lane.closed("sonnet", "t1"), "declined");
});
