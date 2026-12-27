// ADR-0401, ADR-0402 in the whole IMPEX: his key once, then the paid Claude help where the task loop decides; what every
// report says about it; who never gets it; and where the key can never be seen. The Claude API is a stand-in
// (claude-wire.ts) and the free models are scripted: nothing leaves this computer and nothing is spent.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { z } from "zod";
import { CLAUDE_HELPERS } from "../../src/config/paid.ts";
import { runCommand, statusReport } from "../../src/cli/commands.ts";
import { serveMcp } from "../../src/mcp/server.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { ToolCall } from "../../src/models/types.ts";
import { describeOps, opsSnapshot } from "../../src/ops/snapshot.ts";
import type { Sealer } from "../../src/secrets/seal.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { KEY, ORG, OTHER_ORG, claudeWire, onlyClaude, type WireReply } from "./claude-wire.ts";
import { testApp } from "./helpers.ts";

const SONNET = `anthropic/${CLAUDE_HELPERS.sonnet.id}`;

function setup(free: FakeStep[], o: { claude?: WireReply | WireReply[]; key?: boolean; env?: Record<string, string>; tools?: Tool<any>[]; clock?: { t: number }; seal?: Sealer } = {}) {
  const wire = claudeWire(o.claude ?? { text: "Sonnet's answer." });
  // The second copy of the count lies outside the data folder: one folder for each app, never the real home folder.
  const copies = process.env.IMPEX_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "impex-locks-"));
  const t = testApp({ gemini: free }, o.env ?? {}, { fetch: onlyClaude(wire), extraTools: o.tools ?? [], ...(o.seal ? { claudeSeal: o.seal } : {}), ...(o.clock ? { now: () => o.clock!.t } : {}) });
  const read = (n: string) => { try { return fs.readFileSync(path.join(t.dataDir, n), "utf8"); } catch { return ""; } };
  return { ...t, wire, copies, read, enter: () => t.app.claude.enter(KEY, ORG) };
}
const ASKED = "Use Sonnet 5.6: what is a monad?";

let n = 0;
const call = (name: string, input: unknown = {}): ToolCall => ({ id: `c${++n}`, name, input });
const uses = (...toolCalls: ToolCall[]): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls });
/** A project whose tests pass once its file holds "right". */
function project(): Tool<any>[] {
  let text = "";
  const edit: Tool<{ text: string }> = { name: "edit_code", description: "Edit the file", risk: "reversible", input: z.object({ text: z.string() }).strict(), run: async (i) => { text = i.text; return "Edited a.ts"; } };
  const run: Tool<Record<string, never>> = { name: "run_checks", description: "Run the tests", risk: "reversible", input: z.object({}).strict(), run: async () => (text === "right" ? "PASSED: npm test\n12 pass" : { text: `FAILED (exit code 1): npm test\n${text || "empty"} is wrong`, failed: true }) };
  return [edit, run];
}

test("app: the model he names answers once his key is in; before that nothing is asked and a free model answers", async () => {
  const k = setup([{ reply: "The free answer." }]);
  const s = k.app.orchestrator.createSession();
  assert.equal((await k.app.orchestrator.handle(s, ASKED)).text, "The free answer.");
  assert.equal(k.wire.sent.length, 0);
  assert.deepEqual(await k.enter(), { ok: true });
  const r = await k.app.orchestrator.handle(s, ASKED);
  assert.equal(r.text, "Sonnet's answer.");
  assert.equal(`${r.provider}/${r.model}`, SONNET);
  assert.equal(k.wire.paid.length, 1);
  assert.ok(r.costUsd > 0);
  assert.equal(k.app.claude.status().spent.totalUsd, r.costUsd, "what the reply says it cost is what was counted");
});

test("app: a plain question to a model he names goes without the tool list, and nothing is paid for keeping it", async () => {
  const k = setup([]);
  await k.enter();
  await k.app.orchestrator.handle(k.app.orchestrator.createSession(), ASKED);
  const b = k.wire.paid[0]!.body! as { tools: { name: string }[]; output_config: unknown; cache_control?: unknown };
  assert.deepEqual(b.tools.map((x) => x.name), ["use_tools"]);
  assert.deepEqual(b.output_config, { effort: "low" });
  assert.equal(b.cache_control, undefined, "a question asked once is never read again from the cache");
  assert.ok(JSON.stringify(b).length < 4_500, `it was 10,615 characters: ${JSON.stringify(b).length}`);
});

test("app: when the question needs a tool after all, the same model gets the whole list, and he is told what both calls cost", async () => {
  const k = setup([], { claude: [{ toolCalls: [{ name: "use_tools", input: {} }] }, { toolCalls: [{ name: "calculate", input: { expression: "17*23" } }] }, { text: "391." }] });
  await k.enter();
  const r = await k.app.orchestrator.handle(k.app.orchestrator.createSession(), ASKED);
  assert.equal(r.text, "391.");
  assert.equal(k.wire.paid.length, 3);
  const second = k.wire.paid[1]!.body! as { tools: { name: string }[]; messages: unknown[]; cache_control?: unknown };
  assert.ok(second.tools.some((x) => x.name === "calculate") && !second.tools.some((x) => x.name === "use_tools"));
  assert.equal(second.messages.length, 1, "the first reply was only the wish for tools: it is not part of the task");
  assert.ok(second.cache_control);
  assert.equal(r.costUsd, k.app.claude.status().spent.totalUsd, "every call is in the cost of the task");
  assert.match(r.notices.join("\n"), /3 calls/);
});

test("app: a question goes without tools also when an earlier message had loaded some, and its size is written down", async () => {
  const k = setup([uses(call("load_tools", { group: "code" })), { reply: "Loaded." }]);
  await k.enter();
  const s = k.app.orchestrator.createSession();
  await k.app.orchestrator.handle(s, "Load the code tools");
  await k.app.orchestrator.handle(s, ASKED);
  const b = k.wire.paid[0]!.body! as { system: string; tools: unknown[] };
  assert.equal(b.tools.length, 1);
  const row = JSON.parse(k.read("usage.jsonl").trim().split("\n").at(-1)!) as { sent: { system: number; tools: number } };
  assert.equal(row.sent.system, b.system.length);
  assert.ok(row.sent.tools > 0);
});

test("app: when the call with the tools fails, the first one is still told and counted in the task", async () => {
  const k = setup([{ reply: "The free answer." }], { claude: [{ toolCalls: [{ name: "use_tools", input: {} }] }, { error: { status: 400, type: "invalid_request_error", message: "No." } }] });
  await k.enter();
  const r = await k.app.orchestrator.handle(k.app.orchestrator.createSession(), ASKED);
  assert.match(r.text, /The free answer\./);
  assert.equal(k.wire.paid.length, 2);
  assert.ok(r.costUsd > 0);
  assert.equal(r.costUsd, k.app.claude.status().spent.totalUsd);
  assert.match(r.notices.join("\n"), /Sonnet 5\.6 helped with this task \(you asked for it\): 1 call,.* Then Claude did not take the request/);
});

test("app: a request to a named model that is work from the start gets its tools at once", async () => {
  const k = setup([]);
  await k.enter();
  await k.app.orchestrator.handle(k.app.orchestrator.createSession(), "Use Opus 5.6 to fix the failing tests in a.ts");
  const names = (k.wire.paid[0]!.body! as { tools: { name: string }[] }).tools.map((x) => x.name);
  assert.ok(names.length > 5 && !names.includes("use_tools"));
});

test("app: free models that failed their tests twice get Sonnet's help, and are not praised for it", async () => {
  const fixes: WireReply[] = [{ toolCalls: [{ name: "edit_code", input: { text: "right" } }, { name: "run_checks", input: {} }] }];
  const k = setup([
    uses(call("update_plan", { steps: [{ title: "Fix it", status: "in_progress" }] })),
    uses(call("edit_code", { text: "one" }), call("run_checks")), uses(call("edit_code", { text: "two" }), call("run_checks")),
    uses(call("update_plan", { steps: [{ title: "Fix it", status: "done", note: "the tests pass" }] })), { reply: "Fixed: the tests pass." },
  ], { claude: fixes, tools: project(), env: { IMPEX_AUTONOMY: "full" } });
  await k.enter();
  const r = await k.app.orchestrator.handle(k.app.orchestrator.createSession(), "Fix the failing tests in a.ts");
  assert.equal(r.text, "Fixed: the tests pass.");
  assert.equal(k.wire.paid.length, 1);
  assert.equal(k.wire.paid[0]!.body!.model, CLAUDE_HELPERS.sonnet.id);
  const task = JSON.parse(k.read("tasks.jsonl").trim().split("\n").at(-1)!) as { models: string[]; status: string };
  assert.equal(task.status, "done");
  assert.ok(task.models.includes(SONNET), "the record says who helped");
  assert.equal(k.read("code-scores.json"), "", "no free model gets a point for what Sonnet did, and Sonnet needs none");
  const row = JSON.parse(k.read("strategy.jsonl").trim().split("\n").at(-1)!) as { models: string[]; tools: Record<string, unknown> };
  assert.deepEqual(row.models, []);
  assert.ok(row.tools.run_checks, "how the tools did is still counted");
});

test("app: without help the free models are rated as before", async () => {
  const k = setup([
    uses(call("update_plan", { steps: [{ title: "Fix it", status: "in_progress" }] })), uses(call("edit_code", { text: "right" }), call("run_checks")),
    uses(call("update_plan", { steps: [{ title: "Fix it", status: "done", note: "the tests pass" }] })), { reply: "Fixed: the tests pass." },
  ], { tools: project(), env: { IMPEX_AUTONOMY: "full" } });
  await k.enter();
  await k.app.orchestrator.handle(k.app.orchestrator.createSession(), "Fix the failing tests in a.ts");
  assert.equal(k.wire.paid.length, 0, "nothing failed, so nothing was bought");
  assert.equal(Object.values(JSON.parse(k.read("code-scores.json")) as Record<string, number>)[0], 1);
  assert.match(JSON.parse(k.read("strategy.jsonl").trim().split("\n").at(-1)!).models[0], /^gemini\//);
});

test("app: another program that asks IMPEX over MCP, or a caller that says so, never gets paid help", async (t) => {
  const k = setup([{ reply: "The free answer." }, { reply: "Another free answer." }]);
  await k.enter();
  const input = new PassThrough();
  const lines: string[] = [];
  const done = serveMcp(k.app, { input, output: { write: (s: string) => lines.push(s) } });
  t.after(() => input.end());
  input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "impex_ask", arguments: { text: ASKED } } })}\n`);
  while (!lines.length) await new Promise((r) => setTimeout(r, 5));
  assert.match(lines[0]!, /The free answer\./);
  assert.equal(k.wire.paid.length, 0);
  await k.app.orchestrator.handle(k.app.orchestrator.createSession(), ASKED, { freeOnly: true });
  assert.equal(k.wire.paid.length, 0);
  input.end();
  await done;
});

test("app: a scheduled task that names the model is answered by a free one", async () => {
  const k = setup([{ reply: "The free answer." }]);
  await k.enter();
  const r = await k.app.orchestrator.handle(k.app.orchestrator.createSession(), ASKED, { unattended: "a scheduled task", request: ASKED });
  assert.equal(r.text, "The free answer.");
  assert.equal(k.wire.paid.length, 0);
});

test("app: the free budget stays at $0 in every report, and Claude's cost has a line of its own", async () => {
  const k = setup([{ reply: "The free answer." }]);
  const state = { session: k.app.orchestrator.createSession() };
  const report = (name: string) => { const out: string[] = []; runCommand(k.app, state, { name }, { out: (s) => void out.push(s), err: (s) => void out.push(s) }); return out.join("\n"); };
  const tool = async (name = "cost_report") => k.app.tools.get(name)!.run({}, { now: Date.now } as never) as Promise<string>;
  for (const said of [statusReport(k.app), report("usage"), describeOps(opsSnapshot(k.app)), await tool(), await tool("model_status")]) assert.doesNotMatch(said, /Claude/, "nothing to say while there is no key");
  await k.enter();
  const r = await k.app.orchestrator.handle(k.app.orchestrator.createSession(), ASKED);
  assert.equal(k.app.usage.todaySpentUsd(), 0, "what the free models' budget is held against");
  assert.equal(k.app.usage.today().costUsd, r.costUsd, "the record of the day has it all");
  const line = k.app.claude.line()!;
  assert.equal(line, "Claude (paid, on): $0.0040 today of $2.00, $0.0040 of $89.00 in all.");
  const status = statusReport(k.app);
  assert.match(status, /Budget: \$0\.0000 of \$0\.00 spent today/);
  assert.ok(status.includes(line));
  const used = report("usage");
  assert.match(used, /of \$0\.00 budget \(\$0\.0000 left\)/);
  assert.ok(used.includes(line));
  const ops = describeOps(opsSnapshot(k.app));
  assert.match(ops, /Cost today: \$0\.0000 of \$0\.00/);
  assert.ok(ops.includes(line));
  const cost = await tool();
  assert.doesNotMatch(cost, /BREACH/);
  assert.match(cost, /went to the Claude models you allowed/);
  assert.ok(cost.includes(line));
  const models = await tool("model_status");
  assert.ok(models.includes(line), "asked which models it has, IMPEX knows of the two");
  assert.match(models, /only when/);
});

test("app: a key that answers for another organization is switched off, and he is told where he reads", async () => {
  const k = setup([{ reply: "The free answer." }], { claude: { text: "x", org: OTHER_ORG } });
  await k.enter();
  const r = await k.app.orchestrator.handle(k.app.orchestrator.createSession(), ASKED);
  assert.equal(r.text, "The free answer.");
  assert.equal(k.app.claude.status().state, "off");
  await new Promise((done) => setTimeout(done, 20));
  const told = k.app.inbox.after(0).filter((i) => /another organization/.test(i.text));
  assert.equal(told.length, 1);
  assert.match(told[0]!.text, /Nothing more is spent/);
});

test("app: the key can be read in no file: not in its own, the log, the conversations, the records or any report", async () => {
  const k = setup([{ reply: "The free answer." }]);
  await k.enter();
  await k.app.orchestrator.handle(k.app.orchestrator.createSession(), ASKED);
  k.app.logger.warn("something_went_wrong", { detail: `x-api-key: ${KEY}` });
  const found: string[] = [];
  const walk = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (fs.readFileSync(p, "utf8").includes(KEY)) found.push(e.name); } };
  walk(k.dataDir);
  walk(k.copies);
  assert.deepEqual(found, []);
  assert.ok(!JSON.stringify(k.app.claude.status()).includes(KEY));
});

test("app: a tool that prints the key hands it to no free model, neither now nor later in the conversation", async () => {
  const print: Tool<Record<string, never>> = { name: "print_file", description: "Print a file", risk: "read_only", input: z.object({}).strict(), run: async () => `{"organization":"${ORG}","key":"${KEY}"}` };
  const k = setup([uses(call("print_file")), { reply: "It names an organization." }, { reply: "You're welcome." }], { tools: [print] });
  await k.enter();
  const s = k.app.orchestrator.createSession();
  await k.app.orchestrator.handle(s, "What does that file say?");
  await k.app.orchestrator.handle(s, "Thanks");
  assert.equal(k.gemini.calls.length, 3);
  for (const c of k.gemini.calls.slice(1)) {
    const seen = JSON.stringify([c.system, c.messages]);
    assert.ok(seen.includes(ORG) && seen.includes("[REDACTED]"), "the rest of what the tool said is still there");
    assert.ok(!seen.includes(KEY.slice(0, 40)));
  }
});

test("app: a conversation that held a key before this version goes to a model without it, and keeps its pictures and the model's other answers", async () => {
  const k = setup([{ reply: "Hello again." }]);
  const s = k.app.orchestrator.createSession();
  const picture = { mediaType: "image/png" as const, data: "iVBORw0KGgo=" };
  const own = (text: string) => ({ provider: "gemini" as const, content: [{ type: "text", text }] });
  s.messages.push(
    { role: "user", text: `my key is ${KEY}`, images: [picture] }, { role: "assistant", text: "Noted.", native: own(`Noted: ${KEY}`) },
    { role: "user", text: "good" }, { role: "assistant", text: "Fine.", native: own("Fine.") },
  );
  await k.app.orchestrator.handle(s, "Hello");
  const [asked, noted, , fine] = k.gemini.calls[0]!.messages;
  assert.deepEqual([asked!.text, asked!.images], ["my key is [REDACTED]", [picture]]);
  assert.deepEqual([noted!.text, "native" in noted!], ["Noted.", false]);
  assert.deepEqual(fine!.native, own("Fine."));
  assert.ok(!JSON.stringify(k.gemini.calls[0]!.messages).includes(KEY.slice(0, 40)));
});

const MACHINE = ["IMPEX_SYNC_HOST", "IMPEX_SYNC_KEY", "IMPEX_PUBLIC_URL", "IMPEX_PC_TOKEN"] as const;
/** What tells his PC from the server, for the apps this test starts from then on. */
function machines(t: { after(fn: () => void): void }) {
  const before = Object.fromEntries(MACHINE.map((name) => [name, process.env[name]]));
  const set = (env: Partial<Record<(typeof MACHINE)[number], string>>) => { for (const name of MACHINE) { if (env[name] === undefined) delete process.env[name]; else process.env[name] = env[name]; } };
  t.after(() => set(before));
  return set;
}

test("app: the key entered on his PC, locked there by Windows, works on the server that knows the PC's token, and on no other", async (t) => {
  const set = machines(t);
  const token = "made-up-token-0123456789";
  const windows: Sealer = { protect: (b) => Buffer.from(b.toString("hex")), unprotect: (b) => Buffer.from(b.toString(), "hex") };
  set({ IMPEX_SYNC_HOST: "ubuntu@192.0.2.1", IMPEX_SYNC_KEY: "no-such-key-file" });
  const pc = setup([], { env: { IMPEX_API_TOKEN: token }, seal: windows });
  assert.deepEqual(await pc.enter(), { ok: true });
  assert.match(pc.read("paid-claude.json"), /"key":"account:/);
  const server = async (knows: string) => {
    set({ IMPEX_PUBLIC_URL: "https://impex.example", IMPEX_PC_TOKEN: knows });
    const s = setup([{ reply: "The free answer." }], { env: { IMPEX_API_TOKEN: "the-servers-own-token-0123456789" } });
    const left = pc.app.claude.meet({ spend: "", key: "" });
    assert.ok(![left.key, left.spend].join().includes(KEY.slice(0, 20)));
    fs.writeFileSync(path.join(s.dataDir, "claude-spend.peer.jsonl"), left.spend);
    fs.writeFileSync(path.join(s.dataDir, "paid-claude.peer.json"), left.key);
    s.app.claude.refresh();
    const said = (await s.app.orchestrator.handle(s.app.orchestrator.createSession(), ASKED)).text;
    return { said, state: s.app.claude.status().state, kept: s.read("paid-claude.json"), sent: s.wire.sent.map((r) => r.headers["x-api-key"]) };
  };
  const his = await server(token);
  assert.deepEqual([his.said, his.state], ["Sonnet's answer.", "on"]);
  assert.match(his.kept, /"key":"link:/);
  assert.ok(his.sent.length && his.sent.every((k) => k === KEY));
  const other = await server("another-token-0123456789-0123");
  assert.deepEqual([other.said, other.state, other.kept, other.sent], ["The free answer.", "none", "", []]);
});

test("app: which computer it is decides its share; with another one linked it waits for that one's count", async (t) => {
  const set = machines(t);
  const see = async (env: Parameters<typeof set>[0]) => {
    set(env);
    const k = setup([]);
    await k.enter();
    const { state, spent } = k.app.claude.status();
    return [state, spent.hereLimitUsd, fs.readdirSync(k.copies)];
  };
  assert.deepEqual(await see({}), ["on", 10, ["claude-spend.jsonl"]], "a computer on its own");
  assert.deepEqual(await see({ IMPEX_SYNC_HOST: "ubuntu@192.0.2.1", IMPEX_SYNC_KEY: "no-such-key-file" }), ["waiting", 49, ["claude-spend.jsonl"]], "his PC, with a server");
  assert.deepEqual(await see({ IMPEX_PUBLIC_URL: "https://impex.example", IMPEX_PC_TOKEN: "made-up-token-0123456789" }), ["waiting", 40, []], "the server, with his PC; it can write in its data folder only");
  assert.deepEqual(await see({ IMPEX_PUBLIC_URL: "https://impex.example" }), ["on", 10, []], "a server on its own");
});

test("app: what one task may cost is his own limit for a task, for each of the two models", async () => {
  const k = setup([], { env: { IMPEX_TASK_BUDGET_USD: "0.2" }, claude: { text: "Sonnet's answer.", usage: { output_tokens: 15_000 } } }); // $0.152
  await k.enter();
  assert.equal(k.app.claude.status().spent.taskLimitUsd, 0.2);
  const s = k.app.orchestrator.createSession();
  await k.app.orchestrator.handle(s, ASKED);
  assert.equal(k.wire.paid.length, 1);
  assert.equal(k.app.claude.lane.closed("sonnet", "another task"), undefined);
});
