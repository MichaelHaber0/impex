// ADR-0402: when a paid Claude model may help. The owner's rule (2026-12-23): usage as low as possible, and only "when IMPEX
// deems them necessary (mainly for coding and very hard tasks)". What IMPEX deems necessary is read from the task's own
// record, never from a model's wish: free models go first, and a paid one is asked only where they were seen to fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { StepRecord } from "../../src/brain/agent.ts";
import type { Plan } from "../../src/brain/plan.ts";
import { checkOf, createPaidHelp, failedRounds, type PaidMoment } from "../../src/brain/paid-help.ts";
import { declinesHelp, namedHelper } from "../../src/brain/paid-words.ts";
import type { ClaudeHelper } from "../../src/config/paid.ts";
import { ModelError } from "../../src/models/errors.ts";
import type { LaneClosed, PaidLane, PaidRequest } from "../../src/models/paid/lane.ts";
import type { ChatMessage, ModelResponse } from "../../src/models/types.ts";

// --- steps as the runtime records them ----------------------------------------------------------------------------------
const step = (tool: string, over: Partial<StepRecord> = {}): StepRecord => ({ tool, input: {}, ok: true, output: "", latencyMs: 1, risk: "reversible", ...over });
const change = () => step("edit_code", { input: { path: "a.ts" }, output: "Edited a.ts" });
const tests = (passed: boolean) => step("run_checks", { input: { kind: "test" }, ok: passed, output: passed ? "PASSED: npm test" : "FAILED (exit code 1): npm test" });
const types = (passed: boolean) => step("run_checks", { input: { kind: "typecheck" }, ok: passed, output: passed ? "PASSED: tsc" : "FAILED (exit code 2): tsc" });
const read = () => step("read_code", { risk: "read_only", output: "text" });
const site = (verdict: "PASS" | "FAIL") => step("site_check", { risk: "read_only", ok: verdict === "PASS", output: `Result: ${verdict} (1 blocker, 0 major). Tested in headless Chrome` });
/** The task was changed and its tests failed, `n` times over. */
const failing = (n: number) => Array.from({ length: n }, () => [change(), tests(false)]).flat();

const hardPlan: Plan = { steps: ["a", "b", "c", "d", "e", "f"].map((title) => ({ title, status: "pending" as const })) } as Plan;
const easyPlan: Plan = { steps: [{ title: "a", status: "pending" }] } as Plan;

const reply = (over: Partial<ModelResponse> = {}): ModelResponse => ({
  text: "ok", provider: "groq", model: "openai/gpt-oss-120b", stopReason: "end", tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  native: undefined, costUsd: 0, latencyMs: 1, attempts: [], ...over,
} as ModelResponse);

function kit(o: { goal?: string; hard?: boolean; closed?: (h: ClaudeHelper) => LaneClosed | undefined; nothing?: boolean; costUsd?: number } = {}) {
  const asked: PaidRequest[] = [];
  const notices: string[] = ["a notice of another kind"];
  let at = Date.parse("2026-12-24T12:00:00Z");
  const lane: PaidLane = {
    closed: (h) => o.closed?.(h),
    ask: async (r) => { asked.push(structuredClone({ ...r, signal: undefined }) as unknown as PaidRequest); return o.nothing ? undefined : reply({ provider: "anthropic", model: r.helper, costUsd: o.costUsd ?? 0.02 }); },
  };
  const help = createPaidHelp({
    lane, ...(o.goal ? { goal: o.goal } : {}), sessionId: "s1", request: "Fix the tests", capUsd: 0.5, hard: o.hard ?? false, notices, now: () => at,
    shorten: (m) => m.map((x, i) => (x.role === "tool" && i < m.length - 2 ? { ...x, text: x.text.slice(0, 20) } : x)),
  });
  let free = 0;
  const moment = (over: Partial<PaidMoment> = {}): PaidMoment => ({ steps: [], said: "Fix the tests", coding: true, loaded: true, circles: 0, system: "SYSTEM", tools: () => [], messages: [{ role: "user", text: "Fix the tests" }], earlier: 0, ...over });
  /** One turn of the loop; says who answered. */
  const turn = async (over: Partial<PaidMoment> = {}, freely?: () => Promise<ModelResponse>) =>
    (await help.reply(moment(over), freely ?? (async () => { free += 1; return reply(); }))).provider === "anthropic" ? asked.at(-1)!.helper : "free";
  return { help, turn, asked, notices, wait: (ms: number) => { at += ms; }, get free() { return free; } };
}

// --- what counts as a failed attempt ------------------------------------------------------------------------------------
test("paid help: a round is a change followed by a check that fails; nothing else is", () => {
  assert.equal(failedRounds([]), 0);
  assert.equal(failedRounds([tests(false)]), 0, "tests that failed before anybody changed anything are the task, not a failed attempt");
  assert.equal(failedRounds([tests(false), change(), tests(false)]), 1);
  assert.equal(failedRounds([change(), tests(false), tests(false), read(), tests(false)]), 1, "the same failure looked at again is no second attempt");
  assert.equal(failedRounds([change(), change(), tests(false), change(), tests(false)]), 2);
  assert.equal(failedRounds([...failing(3), change(), tests(true)]), 0, "a pass ends the count");
  assert.equal(failedRounds([...failing(3), change(), tests(true), change(), tests(false)]), 1);
  assert.equal(failedRounds([change(), tests(false), step("edit_code", { ok: false }), tests(false)]), 1, "a change that failed changed nothing");
  assert.equal(failedRounds([change(), tests(false), step("run_checks", { ok: false, denied: true, output: "Denied" })]), 1, "a check that was not run is none");
});

test("paid help: type checks and test runs are counted apart, so an easy pass does not hide a hard failure", () => {
  assert.equal(failedRounds([change(), types(true), tests(false), change(), types(true), tests(false)]), 2);
  assert.equal(failedRounds([change(), types(false), change(), types(false), tests(true)]), 2);
  assert.equal(failedRounds([change(), types(false), change(), tests(false)]), 1, "one of each is one attempt each");
});

test("paid help: every kind of check IMPEX knows counts, with its verdict", () => {
  const shell = (command: string, code: number) => step("shell", { input: { command }, ok: code === 0, output: `exit code ${code}\n...`, risk: "consequential" });
  for (const [s, kind, passed] of [
    [tests(true), "run", true], [tests(false), "run", false], [types(true), "types", true], [types(false), "types", false],
    [shell("cd app && npm test", 1), "run", false], [shell("npx tsc --noEmit", 2), "types", false], [shell("npx tsc --noEmit", 0), "types", true], [shell("node --test a.test.ts", 0), "run", true],
    [step("run_checks", { input: { kind: "build" }, ok: false, output: "FAILED (exit code 1): npm run build" }), "types", false],
    [step("workspace_run", { input: { workspace: "w", kind: "test" }, ok: false, output: "boom" }), "run", false],
    [step("self_check", { ok: false, output: "FAILED: 2 tests" }), "run", false],
    [site("FAIL"), "run", false], [site("PASS"), "run", true],
    [step("ui_check", { ok: false, output: "FAILED:\n- a button" }), "run", false], [step("ui_check", { output: "PASSED: the app loads" }), "run", true],
  ] as const) assert.deepEqual(checkOf(s), { kind, passed }, JSON.stringify([s.tool, s.input, s.output]));
  for (const s of [read(), change(), shell("ls", 0), shell("npm install", 1), step("ui_check", { output: "SKIPPED: there is no Chrome" }), step("site_check", { ok: false, output: "No such folder" }), step("run_checks", { input: { kind: "lint" }, ok: false, output: "FAILED: eslint" })]) assert.equal(checkOf(s), undefined, JSON.stringify([s.tool, s.output]));
});

// --- free models first --------------------------------------------------------------------------------------------------
test("paid help: everyday work, coding that goes well and hard tasks that move on cost nothing", async () => {
  const k = kit();
  for (const m of [
    {}, { said: "What's the weather in Paris?", coding: false }, { steps: [change(), tests(true)] }, { steps: failing(1) }, { steps: [...failing(1), change(), tests(true)] },
    { plan: hardPlan }, { plan: hardPlan, circles: 1 }, { plan: easyPlan, circles: 3 }, { plan: easyPlan, sentBack: "my answer" }, { plan: hardPlan, sentBack: "my plan" },
  ]) assert.equal(await k.turn(m), "free", JSON.stringify(m).slice(0, 80));
  assert.deepEqual([k.asked.length, k.free, k.help.usd, k.notices.length], [0, 10, 0, 1]);
});

test("paid help: after two failed rounds Sonnet works until the checks pass, then the free models go on", async () => {
  const k = kit();
  assert.equal(await k.turn({ steps: failing(1) }), "free");
  const steps = failing(2);
  assert.equal(await k.turn({ steps }), "sonnet");
  assert.equal(await k.turn({ steps: [...steps, read()] }), "sonnet");
  assert.equal(await k.turn({ steps: [...steps, read(), change()] }), "sonnet", "a change alone is not a pass");
  assert.equal(await k.turn({ steps: [...steps, read(), change(), tests(true)] }), "free");
  assert.deepEqual([k.asked.length, k.free], [3, 2]);
  assert.deepEqual([...new Set(k.asked.map((r) => `${r.why} ${r.effort} ${r.capUsd}`))], ["checks medium 0.5"]);
  assert.equal(k.help.usd.toFixed(2), "0.06");
});

test("paid help: a website that fails its check twice is coding that is stuck", async () => {
  const k = kit();
  const build = () => step("site_build", { output: "Built" });
  assert.equal(await k.turn({ coding: false, steps: [build(), site("FAIL")] }), "free");
  assert.equal(await k.turn({ coding: false, steps: [build(), site("FAIL"), step("workspace_edit"), site("FAIL")] }), "sonnet");
});

test("paid help: Opus only after Sonnet had its chance, and then nobody", async () => {
  const k = kit();
  let steps = failing(2);
  const who: string[] = [];
  for (let i = 0; i < 9; i++) who.push(await k.turn({ steps }));
  assert.deepEqual(new Set(who), new Set(["sonnet"]), "many calls without a new failed attempt are not a reason");
  steps = [...steps, ...failing(1)];
  assert.equal(await k.turn({ steps }), "sonnet");
  steps = [...steps, ...failing(1)];
  assert.equal(await k.turn({ steps }), "opus", "eight calls and two more failed rounds");
  for (let i = 0; i < 8; i++) assert.equal(await k.turn({ steps: [...steps, ...failing(1)] }), "opus");
  assert.equal(await k.turn({ steps: [...steps, ...failing(3)] }), "free", "what Opus could not do in as many tries is not paid for any longer");
  assert.equal(await k.turn({ steps: [...steps, ...failing(4)] }), "free");
  assert.equal(await k.turn({ steps: [...steps, ...failing(4), change(), tests(true), ...failing(2)] }), "free", "nor later in the same task");
});

test("paid help: once the checks passed, the next trouble in the same task begins with Sonnet again, and with its whole chance", async () => {
  const over = new Set<ClaudeHelper>();
  const k = kit({ closed: (h) => (over.has(h) ? "task" : undefined) });
  for (let i = 0; i < 9; i++) assert.equal(await k.turn({ steps: failing(2) }), "sonnet");
  const fixed = [...failing(2), change(), tests(true)];
  assert.equal(await k.turn({ steps: fixed }), "free");
  for (const n of [2, 3, 4, 5]) assert.equal(await k.turn({ steps: [...fixed, ...failing(n)] }), "sonnet", `${n} rounds, ${n - 1} calls`);
  over.add("sonnet");
  assert.equal(await k.turn({ steps: [...fixed, ...failing(5)] }), "opus");
  over.clear();
  const again = [...fixed, ...failing(5), change(), tests(true)];
  assert.equal(await k.turn({ steps: again }), "free");
  assert.equal(await k.turn({ steps: [...again, ...failing(2)] }), "sonnet", "the cheaper one first, also after Opus");
});

test("paid help: two failed rounds soon after Sonnet came are not enough for Opus", async () => {
  const k = kit();
  for (const n of [2, 3, 4, 5, 6]) assert.equal(await k.turn({ steps: failing(n) }), "sonnet");
});

test("paid help: when Sonnet's limit for the task is used up and the checks still fail, Opus gets its own", async () => {
  const over = new Set<ClaudeHelper>();
  const k = kit({ closed: (h) => (over.has(h) ? "task" : undefined) });
  assert.equal(await k.turn({ steps: failing(2) }), "sonnet");
  over.add("sonnet");
  assert.equal(await k.turn({ steps: failing(2) }), "opus");
  over.add("opus");
  assert.equal(await k.turn({ steps: failing(3) }), "free");
  // Any other reason why Sonnet cannot be asked is no reason for the dearer model.
  for (const why of ["day", "busy", "credit", "declined", "lifetime", "off", "count", "console-limit"] as const) {
    const j = kit({ closed: (h) => (h === "sonnet" ? why : undefined) });
    assert.equal(await j.turn({ steps: failing(5) }), "free", why);
  }
  const without = kit({ closed: (h) => (h === "sonnet" ? "model" : undefined) });
  assert.equal(await without.turn({ steps: failing(2) }), "opus", "a key without Sonnet has only Opus");
});

test("paid help: a very hard task that goes in circles, or whose answer was sent back, gets a few calls once", async () => {
  for (const [why, m] of [["circles", { circles: 2 }], ["answer", { sentBack: "my answer" }], ["answer", { sentBack: "the file you asked for" }]] as const) {
    for (const hard of [{ plan: hardPlan }, undefined] as const) {
      const k = kit({ hard: hard === undefined });
      const at = { coding: false, ...hard };
      assert.equal(await k.turn({ ...at, ...m }), "sonnet", why);
      const who: string[] = [];
      for (let i = 0; i < 7; i++) who.push(await k.turn(at));
      assert.deepEqual(who, ["sonnet", "sonnet", "sonnet", "sonnet", "sonnet", "free", "free"], "six calls in all");
      assert.equal(await k.turn({ ...at, ...m }), "free", "not a second time in one task");
      assert.deepEqual([...new Set(k.asked.map((r) => r.why))], [why]);
    }
  }
});

test("paid help: no free model answers: Claude goes on for a few calls, for coding and hard work he waits for", async () => {
  const down = async () => { throw new ModelError("ALL_PROVIDERS_FAILED", "All model providers failed."); };
  const k = kit();
  for (let i = 0; i < 6; i++) assert.equal(await k.turn({ steps: [change()] }, down), "sonnet");
  await assert.rejects(k.turn({}, down), /All model providers failed/, "after six calls the task waits for the free models as before");
  assert.deepEqual([...new Set(k.asked.map((r) => `${r.why} ${r.effort}`))], ["free-down low"]);
  assert.equal(await kit({ hard: true }).turn({ coding: false }, down), "sonnet");
  assert.equal(await kit().turn({ coding: false, steps: [step("site_build")] }, down), "sonnet");
  await assert.rejects(kit().turn({ coding: false }, down), /All model/, "a plain question waits");
  await assert.rejects(kit({ goal: "g1" }).turn({}, down), /All model/, "so does work he is not waiting for");
  await assert.rejects(kit({ nothing: true }).turn({}, down), /All model/, "the error is the free models' own when Claude does not answer either");
  for (const kind of ["CANCELLED", "BAD_REQUEST", "TOO_LARGE"] as const) await assert.rejects(kit().turn({}, async () => { throw new ModelError(kind, kind); }), new RegExp(kind));
  await assert.rejects(kit().turn({}, async () => { throw new TypeError("a defect"); }), /a defect/);
});

test("paid help: a goal that works unattended is helped only when its checks keep failing, and has one limit in all", async () => {
  const k = kit({ goal: "goal-7", hard: true });
  for (const m of [{ circles: 5 }, { sentBack: "my answer" }, { said: "use opus" }]) assert.equal(await k.turn(m), "free");
  assert.equal(await k.turn({ steps: failing(2) }), "sonnet");
  assert.equal(k.asked[0]!.task, "goal-7");
});

// --- he names it --------------------------------------------------------------------------------------------------------
test("paid help: a model he names works on the whole task", async () => {
  const k = kit();
  for (let i = 0; i < 8; i++) assert.equal(await k.turn({ said: "Use Opus 5.6 for this: write my business plan", coding: false }), "opus");
  assert.deepEqual([...new Set(k.asked.map((r) => r.why))], ["asked"]);
});

test("paid help: naming a model, and what only looks like it", () => {
  for (const [said, who] of [
    ["use opus", "opus"], ["Use Claude Opus 5.6 for this", "opus"], ["ask Sonnet to review it", "sonnet"], ["do it with sonnet 5.6", "sonnet"], ["let opus fix this", "opus"], ["Opus: fix the tests", "opus"],
    ["claude sonnet 5.6, write the parser", "sonnet"], ["switch to opus please", "opus"], ["run this on opus", "opus"], ["can you use Opus for the hard part?", "opus"], ["fix the build\nuse sonnet", "sonnet"],
    ["write a sonnet about my dog", undefined], ["answer with a sonnet", undefined], ["write it using sonnet form", undefined], ["convert the song with opus codec", undefined], ["Use Opus audio for the calls", undefined], ["What is Opus Dei?", undefined],
    ["Explain these words: concerto, opus, sonata", undefined], ["I like three things: jazz, claude sonnet 5.6, tea", undefined],
    ["how much did using opus cost me?", undefined], ["should I use opus or sonnet for coding?", undefined], ["his magnum opus", undefined], ["don't use opus for this", undefined], ["fix the tests, without opus", undefined],
    [`Summarise this article: ${"word ".repeat(200)} we use opus in production ${"word ".repeat(200)}`, undefined], ["fix it", undefined],
  ] as const) assert.equal(namedHelper(said), who, said.slice(0, 60));
});

test("paid help: when he says no paid model, there is none, whatever happens", async () => {
  for (const said of ["Fix the tests, but don't use opus or sonnet", "fix it with free models only", "fix it, only use free models", "never use the paid models for this", "do it without Claude Sonnet", "don't spend any Claude credit on this", "no paid models please"]) {
    assert.equal(declinesHelp(said), true, said);
    const k = kit({ hard: true });
    assert.equal(await k.turn({ said, steps: failing(4) }), "free", said);
    await assert.rejects(k.turn({ said }, async () => { throw new ModelError("NO_PROVIDER", "none"); }), /none/);
  }
  for (const said of ["Fix the tests", "the page must say: no credit card needed", "the client must never call Claude in tests", "do not write a sonnet", "use opus"]) assert.equal(declinesHelp(said), false, said);
});

// --- what he is told ----------------------------------------------------------------------------------------------------
test("paid help: one line says who helped, why, and what it cost; it grows with the task", async () => {
  const over = new Set<ClaudeHelper>();
  const k = kit({ costUsd: 0.031, closed: (h) => (over.has(h) ? "task" : undefined) });
  await k.turn({ steps: failing(2) });
  assert.deepEqual(k.notices.slice(1), ["Claude Sonnet 5.6 helped with this task (its checks kept failing): 1 call, $0.03 of your Claude credit."]);
  await k.turn({ steps: failing(2) });
  k.notices.push("another notice");
  over.add("sonnet");
  await k.turn({ steps: failing(2) });
  assert.deepEqual(k.notices.slice(1), ["Claude Sonnet 5.6 and Claude Opus 5.6 helped with this task (its checks kept failing): 3 calls, $0.09 of your Claude credit.", "another notice"]);
  const cheap = kit({ costUsd: 0.0004 });
  await cheap.turn({ steps: failing(2) });
  assert.match(cheap.notices[1]!, /1 call, less than \$0\.01 of your Claude credit\.$/);
});

test("paid help: a model he named that cannot be asked is said once, with the reason, and the free models do the work", async () => {
  for (const [why, words] of [["off", /no Claude key/], ["day", /today's limit/], ["credit", /credit/], ["lifetime", /lifetime limit/], ["busy", /busy|reached/]] as const) {
    const k = kit({ closed: () => why });
    assert.equal(await k.turn({ said: "use opus" }), "free");
    assert.equal(await k.turn({ said: "use opus" }), "free");
    assert.equal(k.notices.length, 2, why);
    assert.match(k.notices[1]!, /^You asked for Claude Opus 5\.6/);
    assert.match(k.notices[1]!, words);
  }
  const quiet = kit({ closed: () => "off" });
  await quiet.turn({ steps: failing(3) });
  assert.equal(quiet.notices.length, 1, "nobody asked for it, so nothing is missing");
  // Used up on the way: the same line says so.
  let left = 2;
  const k = kit({ closed: () => (left > 0 ? undefined : "task") });
  for (let i = 0; i < 4; i++, left--) await k.turn({ said: "use opus" });
  assert.equal(k.notices.length, 2);
  assert.match(k.notices[1]!, /2 calls, \$0\.04 of your Claude credit\. Then this task's limit was reached, so the free models went on\.$/);
});

// --- cheap to ask -------------------------------------------------------------------------------------------------------
const long = (n: number, c = "x") => c.repeat(n);
const talk = (n: number, text = (i: number) => `result ${i} ${long(100)}`): ChatMessage[] => [
  { role: "user", text: "Fix the tests" },
  ...Array.from({ length: n }, (_, i): ChatMessage[] => [{ role: "assistant", text: "", toolCalls: [{ id: `c${i}`, name: "read_code", input: { path: `${i}.ts` } }] }, { role: "tool", text: text(i), toolCallId: `c${i}` }]).flat(),
];
const failed2 = { steps: failing(2) };

test("paid help: the first call gets the shortened conversation, the next ones the same beginning and what is new", async () => {
  const k = kit();
  const all = talk(7);
  await k.turn({ ...failed2, messages: all.slice(0, 9) });
  const first = k.asked[0]!.messages;
  assert.equal(first[2]!.text, "result 0 xxxxxxxxxxx", "older results are shortened as for the free models");
  assert.equal(first[8]!.text, all[8]!.text, "the newest is whole");
  k.wait(60_000);
  await k.turn({ ...failed2, messages: all });
  const second = k.asked[1]!.messages;
  assert.deepEqual(second.slice(0, first.length), first, "byte for byte: this part is read from the cache for a twentieth of the price");
  assert.deepEqual(second.slice(first.length), all.slice(9));
  assert.deepEqual([k.asked[1]!.system, k.asked[1]!.tools], [k.asked[0]!.system, k.asked[0]!.tools]);
  assert.match(k.asked[0]!.system, /^SYSTEM\n\n/);
});

test("paid help: once the cache is gone, or the beginning changed, the conversation is shortened anew", async () => {
  const k = kit();
  const all = talk(6);
  await k.turn({ ...failed2, messages: all.slice(0, 9) });
  k.wait(4 * 60_000);
  await k.turn({ ...failed2, messages: all });
  assert.equal(k.asked[1]!.messages[8]!.text, all[8]!.text, "still the old beginning");
  k.wait(4 * 60_000);
  await k.turn({ ...failed2, messages: all });
  assert.equal(k.asked[2]!.messages[8]!.text, all[8]!.text, "each use keeps it cheap for five more minutes");
  k.wait(5 * 60_000);
  await k.turn({ ...failed2, messages: all });
  assert.equal(k.asked[3]!.messages[8]!.text.length, 20, "five minutes on, nothing is left to be read cheaply");
  const other = [...all];
  other[1] = { ...other[1]!, text: "changed" };
  await k.turn({ ...failed2, messages: other });
  assert.equal(k.asked[4]!.messages[1]!.text, "changed");
  // Another set of tools, or another reason, is another beginning too.
  await k.turn({ ...failed2, messages: talk(5) });
  const same = talk(5);
  await k.turn({ ...failed2, messages: same });
  await k.turn({ ...failed2, messages: [...same, { role: "assistant", text: "a" }, { role: "user", text: "b" }], tools: () => [{ name: "x", description: "", inputSchema: {} }] });
  assert.equal(k.asked[7]!.messages[10]!.text.length, 20);
});

test("paid help: a long result or argument is cut in the middle, and says so", async () => {
  const k = kit();
  const messages = talk(1, () => `START${long(40_000)}END`);
  messages[1] = { ...messages[1]!, toolCalls: [{ id: "c0", name: "write_code", input: { path: "a.ts", content: `HEAD${long(40_000)}TAIL`, lines: [1, 2] } }] };
  await k.turn({ ...failed2, messages });
  const [, call, result] = k.asked[0]!.messages;
  for (const text of [result!.text, (call!.toolCalls![0]!.input as { content: string }).content]) {
    assert.ok(text.length < 17_000, String(text.length));
    assert.match(text, /^(START|HEAD)x+\n\[IMPEX: 2\d,?\d{3} characters are left out here[^\]]*\]\nx+(END|TAIL)$/);
  }
  assert.deepEqual((call!.toolCalls![0]!.input as { lines: number[] }).lines, [1, 2]);
});

test("paid help: a repair is sent no mail, memory or clock tools, unless the task used them; the list stays the same while it lasts", async () => {
  const tool = (name: string) => ({ name, description: name, inputSchema: {} });
  const tools = () => ["edit_code", "run_checks", "email_send", "remember", "recall", "calculate", "web_search", "load_tools"].map(tool);
  const k = kit();
  const steps = [step("recall", { risk: "read_only" }), ...failing(2)];
  await k.turn({ steps, tools });
  await k.turn({ steps: [...steps, step("calculate", { risk: "read_only" })], tools });
  for (const r of k.asked) assert.deepEqual(r.tools.map((t) => t.name), ["edit_code", "run_checks", "recall", "web_search", "load_tools"]);
  assert.equal(k.asked.length, 2);
});

test("paid help: only a plain question at the start goes without tools", async () => {
  const said = "Use Sonnet 5.6: what is a monad?";
  const plain = { said, coding: false, loaded: false };
  const light = async (over: Partial<PaidMoment>, hard = false) => { const k = kit({ hard }); await k.turn({ ...plain, ...over }); return k.asked[0]!.once === true; };
  assert.equal(await light({}), true);
  assert.equal(await light({ loaded: true }), false);
  assert.equal(await light({ coding: true }), false);
  assert.equal(await light({ steps: [read()] }), false);
  assert.equal(await light({ sentBack: "my answer" }), false);
  assert.equal(await light({ plan: easyPlan }), false);
  assert.equal(await light({}, true), false);
  const k = kit();
  await k.turn(plain);
  await k.turn(plain);
  assert.deepEqual(k.asked.map((r) => r.once), [true, undefined], "once in a task: whatever comes after it has the tools");
});

test("paid help: a conversation too long to send keeps his request, the plan and the newest steps", async () => {
  const k = kit();
  const messages = talk(40, (i) => `result ${i} ${long(12_000)}`);
  const plan = { ...hardPlan, steps: hardPlan.steps.map((s, i) => (i === 0 ? { ...s, status: "done" as const, note: "seen" } : s)) } as Plan;
  // Nothing is shortened by the caller here: the size alone has to be held.
  const raw = createPaidHelp({ lane: { closed: () => undefined, ask: async (r) => { k.asked.push(r); return reply({ provider: "anthropic" }); } }, sessionId: "s", request: "r", capUsd: 1, hard: false, notices: [], now: () => 0, shorten: (m) => m });
  await raw.reply({ steps: failing(2), plan, said: "", coding: true, loaded: true, circles: 0, system: "S", tools: () => [], messages, earlier: 0 }, async () => reply());
  const sent = k.asked[0]!.messages;
  assert.ok(Buffer.byteLength(JSON.stringify(sent)) < 130_000, String(Buffer.byteLength(JSON.stringify(sent))));
  assert.equal(sent[0]!.text, "Fix the tests");
  assert.match(sent[1]!.text, /1\. \[done\] a - seen/);
  assert.match(sent[1]!.text, /left out/);
  assert.equal(sent[2]!.role, "assistant", "the newest part begins with a whole step");
  assert.deepEqual(sent.at(-1), messages.at(-1));
  assert.ok(sent.length > 6);
});

test("paid help: one step with many long results is held to the same size, and every result keeps its start and end", async () => {
  const k = kit();
  const calls = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, name: "read_code", input: { path: `${i}.ts` } }));
  const messages: ChatMessage[] = [{ role: "user", text: "Fix the tests" }, { role: "assistant", text: "", toolCalls: calls }, ...calls.map((c, i): ChatMessage => ({ role: "tool", text: `START${i} ${long(20_000)} END${i}`, toolCallId: c.id }))];
  const raw = createPaidHelp({ lane: { closed: () => undefined, ask: async (r) => { k.asked.push(r); return reply({ provider: "anthropic" }); } }, sessionId: "s", request: "r", capUsd: 1, hard: false, notices: [], now: () => 0, shorten: (m) => m });
  await raw.reply({ steps: failing(2), said: "", coding: true, loaded: true, circles: 0, system: "S", tools: () => [], messages, earlier: 0 }, async () => reply());
  const sent = k.asked[0]!.messages;
  assert.ok(Buffer.byteLength(JSON.stringify(sent)) < 75_000, String(Buffer.byteLength(JSON.stringify(sent))));
  const results = sent.filter((m) => m.role === "tool");
  assert.equal(results.length, 30, "Claude wants a result for every call");
  results.forEach((m, i) => { assert.ok(m.text.startsWith(`START${i} `) && m.text.endsWith(` END${i}`), m.text.slice(0, 40)); });
});

test("paid help: what grew past the most that is sent is put together anew, short again", async () => {
  const k = kit();
  const all = talk(14, (i) => `result ${i} ${long(12_000)}`);
  await k.turn({ ...failed2, messages: all.slice(0, 5) });
  const sizes: number[] = [];
  for (const n of [9, 13, 17, 21, 25, 29]) {
    await k.turn({ ...failed2, messages: all.slice(0, n) });
    sizes.push(Buffer.byteLength(JSON.stringify(k.asked.at(-1)!.messages)));
  }
  assert.ok(Math.max(...sizes) < 125_000, sizes.join(" "));
  assert.ok(sizes.some((s, i) => i > 0 && s < sizes[i - 1]! / 2), `shortened anew once: ${sizes.join(" ")}`);
  assert.equal(k.asked.at(-1)!.messages.at(-1)!.text, all.at(-1)!.text, "the newest is whole all the same");
});

test("paid help: of an earlier conversation only its end is sent along", async () => {
  const k = kit();
  const before: ChatMessage[] = Array.from({ length: 30 }, (_, i): ChatMessage[] => [
    { role: "user", text: `question ${i} ${long(400)}` }, { role: "assistant", text: "", toolCalls: [{ id: `e${i}`, name: "read_code", input: {} }] }, { role: "tool", text: `an earlier result ${i}`, toolCallId: `e${i}` },
    { role: "user", text: `a note of the program ${i}`, internal: true }, { role: "assistant", text: `answer ${i} ${long(400)}` },
  ]).flat();
  await k.turn({ ...failed2, messages: [...before, ...talk(2)], earlier: before.length });
  const sent = k.asked[0]!.messages;
  const at = sent.findIndex((m) => m.text === "Fix the tests");
  assert.ok(at >= 10 && at <= 14, `${at} messages of about 400 characters: up to 6,000 in all`);
  assert.ok(sent.slice(0, at).every((m) => /^(?:question|answer) 2\d /.test(m.text) && !m.toolCalls), "only what he and IMPEX said, nothing of the tools or the program's own notes");
  assert.match(sent[at - 1]!.text, /^answer 29 /);
  assert.equal(sent.at(-1)!.text, talk(2).at(-1)!.text);
  // A continued task is one task: nothing of it is an earlier conversation.
  const j = kit();
  await j.turn({ ...failed2, messages: [...before.slice(0, 4), ...talk(2)], earlier: 0 });
  assert.equal(j.asked[0]!.messages.length, 4 + talk(2).length);
});

test("paid help: a task that is carried on keeps its limit; another task, or the same words another day, has its own", async () => {
  const task = async (over: { sessionId?: string; request?: string; at?: string }) => {
    let name = "";
    const help = createPaidHelp({ lane: { closed: () => undefined, ask: async (r) => { name = r.task; return reply({ provider: "anthropic" }); } }, sessionId: over.sessionId ?? "s1", request: over.request ?? "Fix it", capUsd: 0.5, hard: false, notices: [], now: () => Date.parse(over.at ?? "2026-12-24T12:00:00Z"), shorten: (m) => m });
    await help.reply({ steps: failing(2), said: "", coding: true, loaded: true, circles: 0, system: "S", tools: () => [], messages: [{ role: "user", text: "x" }], earlier: 0 }, async () => reply());
    return name;
  };
  const one = await task({});
  assert.equal(await task({ at: "2026-12-24T18:00:00Z" }), one, "after a restart it is the same task");
  for (const other of [{ sessionId: "s2" }, { request: "Fix that" }, { at: "2026-12-26T12:00:00Z" }]) assert.notEqual(await task(other), one, JSON.stringify(other));
  assert.doesNotMatch(one, /Fix/, "his words do not go into the count");
});
