// ADR-0402: who may cause a paid call when work goes from one place to another. A job the server hands to his PC and a goal are
// written by a model, so a name in them is not his; what counts is what he said himself in the task that hands them on, and his
// "no" goes along. A repair IMPEX starts by itself, and a command line that anything can start, get free models only.
// Two whole IMPEXes in one process: the PC over its real HTTP server, the Claude API a stand-in, the free models scripted.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { currentTaskOrigin, runWithOrigin, type TaskOrigin } from "../../src/brain/initiative.ts";
import { beginOpenTask, recoverInterrupted } from "../../src/brain/open-tasks.ts";
import { FREE_ONLY, handOn } from "../../src/brain/paid-words.ts";
import { pcBridgeTool } from "../../src/bridge.ts";
import { goalTools, type CloudGoals } from "../../src/goals/tools.ts";
import { runGoalRound } from "../../src/goals/worker.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { ToolCall } from "../../src/models/types.ts";
import { processLine } from "../../src/cli/commands.ts";
import { main } from "../../src/cli/main.ts";
import { createResumeDesk } from "../../src/cli/resume.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho, PROOF } from "../../src/http/who.ts";
import { LINK_KEY_FILE } from "../../src/bridge.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { KEY, ORG, claudeWire, onlyClaude, type WireReply } from "./claude-wire.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "relay-token-0123456789abcdef";
const free = (n: number, text = "A free answer."): FakeStep[] => Array.from({ length: n }, () => ({ reply: text }));
let n = 0;
const call = (name: string, input: unknown = {}): ToolCall => ({ id: `r${++n}`, name, input });
const uses = (...toolCalls: ToolCall[]): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls });

/** Two changes whose tests fail, then whatever comes: what brings Sonnet in when it may help. */
function stuck(): { free: FakeStep[]; claude: WireReply[]; tools: Tool<any>[] } {
  let text = "";
  const edit: Tool<{ text: string }> = { name: "edit_code", description: "Edit the file", risk: "reversible", input: z.object({ text: z.string() }).strict(), run: async (i) => { text = i.text; return "Edited a.ts"; } };
  const run: Tool<Record<string, never>> = { name: "run_checks", description: "Run the tests", risk: "reversible", input: z.object({}).strict(), run: async () => (text === "right" ? "PASSED: npm test\n12 pass" : { text: `FAILED (exit code 1): npm test\n${text} is wrong`, failed: true }) };
  return {
    free: [uses(call("update_plan", { steps: [{ title: "Fix it", status: "in_progress" }] })), uses(call("edit_code", { text: "one" }), call("run_checks")), uses(call("edit_code", { text: "two" }), call("run_checks")), ...free(6, "GOAL: CONTINUE")],
    claude: [{ toolCalls: [{ name: "edit_code", input: { text: "right" } }, { name: "run_checks", input: {} }] }, { text: "GOAL: CONTINUE" }],
    tools: [edit, run],
  };
}

const OWN = "o".repeat(43), LINK = "s".repeat(43); // what his window and his server show
/** One IMPEX with his key in it. */
async function impex(o: { free?: FakeStep[]; claude?: WireReply | WireReply[]; tools?: Tool<any>[] } = {}) {
  const wire = claudeWire(o.claude ?? { text: "Claude's answer." });
  process.env.IMPEX_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "impex-relay-"));
  const t = testApp({ gemini: o.free ?? free(8) }, { IMPEX_AUTONOMY: "full" }, { fetch: onlyClaude(wire), extraTools: o.tools ?? [] });
  assert.deepEqual(await t.app.claude.enter(KEY, ORG), { ok: true });
  const say = (text: string) => t.app.orchestrator.handle(t.app.orchestrator.createSession(), text);
  return { ...t, wire, say };
}
async function pc(t: TestContext, o: Parameters<typeof impex>[0] = {}) {
  const k = await impex(o);
  const srv = await startHttpServer(k.app, { port: 0, token: TOKEN, who: createWho({ windowKey: OWN, linkKey: LINK }) });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const post = async (body: { text: string; via?: string; helper?: string; freeOnly?: boolean }) => (await fetch(`${base}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", [PROOF]: body.via === "phone" ? `server ${LINK}` : `window ${OWN}` }, body: JSON.stringify(body) })).status;
  return { ...k, base, post };
}
const NAMES = "Use Opus 5.6: write a haiku about rain.";

test("relay: a job from the server names no model by its text, only by what he said there himself", async (t) => {
  for (const [body, paid, why] of [
    [{ text: NAMES }, 1, "his own message in the window"],
    [{ text: NAMES, via: "phone" }, 0, "a job a model wrote"],
    [{ text: "Write a haiku.", via: "phone", helper: "opus" }, 1, "a job in a task where he named Opus"],
    [{ text: NAMES, via: "phone", helper: "opus", freeOnly: true }, 0, "free models only is stronger"],
    [{ text: `${NAMES} No paid models.`, via: "phone", helper: "opus" }, 0, "and so is a no that stands in the job"],
    [{ text: "Write a haiku.", helper: "opus" }, 0, "the field means nothing without the way it came"],
  ] as const) {
    const k = await pc(t);
    assert.equal(await k.post(body), 200, why);
    assert.equal(k.wire.paid.length, paid, why);
  }
  const k = await pc(t);
  assert.equal(await k.post({ text: "Write a haiku.", via: "phone", helper: "fable" }), 400, "no other model can be named");
});

test("relay: a job from the server is still helped when its checks keep failing, unless he said no", async (t) => {
  for (const [body, helped] of [[{}, true], [{ freeOnly: true }, false]] as const) {
    const s = stuck();
    const k = await pc(t, { free: s.free, claude: s.claude, tools: s.tools });
    assert.equal(await k.post({ text: "Fix the bug in a.ts and run the tests.", via: "phone", ...body }), 200);
    assert.equal(k.wire.paid.length > 0, helped, JSON.stringify(body));
  }
});

test("relay: what a task hands on is what he said in it, and never more", () => {
  const his = (...wrote: string[]): TaskOrigin => ({ said: wrote, wrote });
  assert.deepEqual(handOn(his("Use Opus 5.6: on my PC, write a haiku")), { helper: "opus" });
  assert.deepEqual(handOn(his("On my PC, write a haiku", "ask Sonnet 5.6 to do it")), { helper: "sonnet" }, "a message sent while it runs counts too");
  assert.deepEqual(handOn(his("On my PC, write a haiku")), {});
  assert.deepEqual(handOn(his("On my PC, write a haiku", "no paid models please")), { freeOnly: true });
  assert.deepEqual(handOn({ ...his("Use Opus 5.6 for it"), freeOnly: true }), { freeOnly: true }, "a caller that gets free models only hands on no more");
  assert.deepEqual(handOn({ said: [], unattended: "a scheduled task", objective: "Use Opus 5.6 for it" }), { freeOnly: true });
  assert.deepEqual(handOn({ said: ["Shall I use Opus 5.6 for it?"], wrote: ["yes"] }), {}, "IMPEX's own offer is not his word");
  assert.deepEqual(handOn(undefined), { freeOnly: true }, "nobody knows whose job it is");
});

test("relay: the task knows his own words: this message, the task it carries on, what he adds, and who gets free models only", async () => {
  const seen: Array<ReturnType<typeof handOn>> = [];
  const look: Tool<Record<string, never>> = { name: "look", description: "Look", risk: "read_only", input: z.object({}).strict(), run: async () => { seen.push(handOn(currentTaskOrigin())); return "Seen."; } };
  const k = await impex({ free: Array.from({ length: 24 }, (_, i) => (i % 2 ? { reply: "Shall I use Opus 5.6 for the rest?" } : uses(call("look")))), claude: Array.from({ length: 4 }, (_, i) => (i % 2 ? { text: "Done." } : { toolCalls: [{ name: "look", input: {} }] })), tools: [look] });
  const s = k.app.orchestrator.createSession();
  const ask = async (text: string, h = {}) => { seen.length = 0; await k.app.orchestrator.handle(s, text, h); return seen.at(-1); };
  assert.deepEqual(await ask("Look at it"), {});
  assert.deepEqual(await ask("yes"), {}, "yes to IMPEX's offer is no order of his to spend money");
  assert.deepEqual(await ask("Look again", { freeOnly: true }), { freeOnly: true });
  assert.deepEqual(await ask("Look again", { unattended: "a scheduled task", request: "Use Opus 5.6" }), { freeOnly: true });
  const added = ["No paid models for this."];
  assert.deepEqual(await ask("Look again", { inbox: () => added.splice(0) }), { freeOnly: true });
  assert.deepEqual(await ask("Use Opus 5.6: look again"), { helper: "opus" });
  // A job with text from outside in it (E-1691): a name there is a stranger's, and only what he wrote himself counts.
  assert.deepEqual(await ask("Use Opus 5.6: look again", { outside: true, request: "Look at the page" }), {});
  assert.deepEqual(await ask("Look again", { outside: true, request: "No paid models. Look at the page" }), { freeOnly: true });
  assert.deepEqual(await ask("Use Opus 5.6: look again", { outside: true, handed: {} }), {}, "nothing of his came with it");
});

/** The server's tool on a stand-in for the PC that knows only the fields it is given. */
async function sent(wish: ReturnType<typeof handOn>, knows: string[], often?: "soon" | "today") {
  const bodies: Array<Record<string, unknown>> = [];
  const f = (async (u: string, init: RequestInit) => {
    if (u.endsWith("/health")) return new Response("{}");
    const b = JSON.parse(String(init.body)) as Record<string, unknown>;
    bodies.push(b);
    const unknown = Object.keys(b).filter((x) => !knows.includes(x));
    return unknown.length ? new Response(JSON.stringify({ error: `Unrecognized key: "${unknown[0]}"` }), { status: 400 }) : new Response(JSON.stringify({ reply: { text: "Done.", steps: [] } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  await pcBridgeTool({ token: TOKEN, fetch: f, paid: () => wish, often: () => often }).run({ task: "Write a haiku." }, { signal: new AbortController().signal } as never);
  return bodies.map((b) => Object.keys(b).filter((x) => x !== "text").sort());
}

test("relay: the job for the PC carries his wish; a PC of an older version gets it without", async () => {
  const older = ["text", "stream", "interactive", "via", "private", "scopes"];
  const now = [...older, "freeOnly", "helper"];
  const base = ["interactive", "stream", "via"];
  assert.deepEqual(await sent({ helper: "opus" }, now), [["helper", ...base].sort()]);
  assert.deepEqual(await sent({ freeOnly: true }, now), [["freeOnly", ...base].sort()]);
  assert.deepEqual(await sent({}, now), [base]);
  // That version has no paid model at all: nothing is lost, and the fields it does know (his limits on the PC among them) stay.
  assert.deepEqual(await sent({ freeOnly: true }, older), [["freeOnly", ...base].sort(), base]);
  assert.deepEqual(await sent({ helper: "sonnet" }, ["text"]), [["helper", ...base].sort(), base, []]);
});

test("E-2162: a frequent job on the server says so to the PC; a PC that does not know the word still gets his wish about paid models", async () => {
  const older = ["text", "stream", "interactive", "via", "private", "scopes", "freeOnly", "helper"];
  const base = ["interactive", "stream", "via"];
  assert.deepEqual(await sent({}, [...older, "often"], "soon"), [["often", ...base].sort()]);
  assert.deepEqual(await sent({ freeOnly: true }, older, "today"), [["freeOnly", "often", ...base].sort(), ["freeOnly", ...base].sort()]);
});

test("relay: from his phone through the server to the PC, with everything in between", async (t) => {
  const run = async (said: string, task: string, h = {}): Promise<number> => {
    const k = await pc(t);
    process.env.IMPEX_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "impex-relay-"));
    process.env.IMPEX_PC_TOKEN = TOKEN;
    try {
      const server = testApp({ gemini: [uses(call("load_tools", { group: "computer" })), uses(call("pc_do", { task })), ...free(3)] }, { IMPEX_AUTONOMY: "full" }, { fetch: ((u: string, i: RequestInit) => fetch(String(u).replace("http://127.0.0.1:17700", k.base), i)) as typeof fetch });
      fs.writeFileSync(path.join(server.dataDir, LINK_KEY_FILE), LINK); // the PC gave it over ssh
      const r = await server.app.orchestrator.handle(server.app.orchestrator.createSession(), said, h);
      assert.ok(r.steps.some((s) => s.tool === "pc_do" && s.ok), `the job arrived: ${JSON.stringify(r.steps.map((s) => s.output.slice(0, 200)))}`);
    } finally { delete process.env.IMPEX_PC_TOKEN; }
    return k.wire.paid.length;
  };
  assert.equal(await run("On my PC, write a haiku.", NAMES), 0, "the model named Opus, he did not");
  assert.equal(await run("Don't use Opus or any paid model. On my PC, write a haiku.", NAMES), 0);
  assert.equal(await run("Use Opus 5.6: on my PC, write a haiku.", "Write a haiku."), 1, "he named Opus, and the PC is where the key is");
  assert.equal(await run("Every morning, write a haiku on the PC. Use Opus 5.6.", NAMES, { unattended: "a scheduled task", request: "Every morning, write a haiku on the PC. Use Opus 5.6." }), 0, "a schedule");
});

// --- the command line -----------------------------------------------------------------------------------------------------
test("relay: a command line, which any program can start, gets free models only and says where Claude answers", async () => {
  const lines: string[] = [];
  const io = { out: (l: string) => void lines.push(l), err: (l: string) => void lines.push(l) };
  const typed = await impex();
  await processLine(typed.app, { session: typed.app.orchestrator.createSession() }, NAMES, io);
  await processLine(typed.app, { session: typed.app.orchestrator.createSession() }, "What is a monad?", io);
  assert.equal(typed.wire.paid.length, 0);
  assert.equal(lines.filter((l) => l === "A free answer.").length, 2);
  assert.equal(lines.filter((l) => /Claude answers only in the IMPEX window and on your phone/.test(l)).length, 1, "said when he names it, not otherwise");
  lines.length = 0;
  const started = await impex();
  assert.equal(await main([NAMES], { ...io, env: { IMPEX_DATA_DIR: started.dataDir, IMPEX_MCP_CONFIG: path.join(started.dataDir, "none.json"), GEMINI_API_KEY: "AIzaTestKeyNotReal0000000000000000000" }, makeApp: () => started.app }), 0);
  assert.equal(started.wire.paid.length, 0);
  assert.ok(lines.includes("A free answer.") && lines.some((l) => /only in the IMPEX window/.test(l)));
});

test("relay: such a task gets free models only even when IMPEX carries it on after a restart; his own keeps his wish", async () => {
  for (const [freeOnly, paid] of [[true, 0], [undefined, 1]] as const) {
    const k = await impex();
    k.app.sessions.save({ id: "s1", messages: [{ role: "user", text: NAMES, at: new Date(Date.now() - 60_000).toISOString() }] });
    beginOpenTask(path.join(k.dataDir, "tasks.jsonl"), { id: "t1", sessionId: "s1", objective: NAMES, startedAt: new Date().toISOString(), ...(freeOnly ? { freeOnly } : {}) }).leave();
    const desk = createResumeDesk(k.app, { signal: new AbortController().signal });
    recoverInterrupted(path.join(k.dataDir, "tasks.jsonl"), { keep: (r) => { assert.deepEqual(desk.take(r), []); } });
    desk.start();
    await desk.idle();
    assert.equal(k.wire.paid.length, paid);
  }
});

// --- goals ----------------------------------------------------------------------------------------------------------------
const OBJECTIVE = "Fix the bug in a.ts in the background until the tests pass.";
async function goalRun(g: { title?: string; objective: string; ask?: string; own?: true; outside?: boolean }): Promise<number> {
  const s = stuck();
  const k = await impex({ free: s.free, claude: s.claude, tools: s.tools });
  const goal = k.app.goals.add({ title: "Fix a.ts", maxRounds: 6, ...g });
  await runGoalRound(k.app, k.app.goals.get(goal.id)!, { signal: new AbortController().signal });
  return k.wire.paid.length;
}

test("relay: a goal whose request says no gets no help, and neither does a repair IMPEX starts by itself", async () => {
  assert.ok(await goalRun({ objective: OBJECTIVE }) > 0, "a goal of his whose tests keep failing is helped");
  assert.equal(await goalRun({ objective: `${OBJECTIVE} Use free models only.` }), 0);
  assert.equal(await goalRun({ objective: OBJECTIVE, ask: `${OBJECTIVE} Don't use Claude.` }), 0);
  assert.equal(await goalRun({ title: "Repair Shop [maint p_1 o_1#1]", objective: OBJECTIVE, ask: "Repair Shop" }), 0, "a repair");
  // Beside a brief written after outside text stand his own words: they need not hold the line that IMPEX put into the brief.
  const read = { ask: OBJECTIVE, outside: true };
  assert.ok(await goalRun({ objective: OBJECTIVE, ...read }) > 0, "he wants it done, and nothing says no");
  assert.equal(await goalRun({ objective: `${OBJECTIVE}\n${FREE_ONLY}`, ...read }), 0, "the line in the brief counts");
});

test("relay: a goal takes his no along, here and on the server; IMPEX's own idea gets free models only", async () => {
  const placed: string[] = [];
  const cloud: CloudGoals = { add: async (g) => { placed.push(g.objective); return "Started goal."; }, list: async () => "", mode: () => "both" };
  const { app } = testApp({ gemini: [] });
  const start = goalTools(app.goals, { maxRounds: 3 }, cloud).find((x) => x.name === "start_goal")!;
  const made = async (origin: TaskOrigin | undefined, objective: string, where: "here" | "cloud" = "here"): Promise<string> => {
    for (const g of app.goals.list()) app.goals.update(g.id, { status: "cancelled" });
    const make = () => start.run({ title: "Archive", objective, where }, { signal: new AbortController().signal } as never);
    await (origin ? runWithOrigin(origin, make) : make());
    return where === "cloud" ? placed.at(-1)! : app.goals.list().find((g) => g.status === "active")!.objective;
  };
  const his = (text: string): TaskOrigin => ({ said: [text], wrote: [text] });
  const plain = "Index the whole archive folder";
  for (const where of ["here", "cloud"] as const) {
    assert.equal(await made(his("Index the archive in the background"), plain, where), plain);
    assert.equal(await made(his("Index the archive in the background, no paid models"), plain, where), `${plain}\n${FREE_ONLY}`);
    assert.equal(await made(his("Index the archive in the background, no paid models"), `${plain} without paid models`, where), `${plain} without paid models`, "said once is enough");
    assert.equal(await made(his("What is in the archive?"), plain, where), `${plain}\n${FREE_ONLY}`, "nobody asked for a goal");
    assert.equal(await made({ said: [], unattended: "a scheduled task", objective: "Index it" }, plain, where), `${plain}\n${FREE_ONLY}`);
    assert.equal(await made(undefined, plain, where), plain, "his own panel");
    const long = await made(his("Index the archive in the background, no paid models"), `Use Opus. ${"x".repeat(3990)}`, where);
    assert.ok(long.length <= 4000 && long.endsWith(`\n${FREE_ONLY}`), "it fits what the server takes");
    assert.equal(handOn(his(long)).freeOnly, true, "and is heard, whatever the brief says");
  }
});

test("relay: his no while a goal runs, or when it goes on, counts from then on", async () => {
  const { app } = testApp({ gemini: [] });
  const resume = goalTools(app.goals, { maxRounds: 3 }).find((x) => x.name === "resume_goal")!;
  const g = app.goals.add({ title: "Archive", objective: "Index the whole archive folder", maxRounds: 3 });
  const go = async (text: string) => { app.goals.update(g.id, { status: "blocked", needs: "a word" }); await runWithOrigin({ said: [text], wrote: [text] }, () => resume.run({ id: g.id, answer: "go on" }, {} as never)); return app.goals.get(g.id)!.objective; };
  assert.equal(await go("go on with the archive"), "Index the whole archive folder");
  assert.equal(await go("go on with the archive, but no paid models"), `Index the whole archive folder\n${FREE_ONLY}`);
  assert.equal(await go("go on, no paid models"), `Index the whole archive folder\n${FREE_ONLY}`, "once");
});

