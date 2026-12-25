import { test } from "node:test";
import assert from "node:assert/strict";
import type { Machine } from "../../src/execution/machine.ts";
import type { ExecutionMode } from "../../src/execution/placement.ts";
import { executionReport, executionTools, Machines, probeCloud, probePc, type CloudRunner } from "../../src/execution/tools.ts";

const cloud: Machine = { place: "cloud", platform: "linux", cpus: 1, totalMemMb: 956, freeMemMb: 300, chrome: false, desktop: false, at: 1 };
const pc: Machine = { place: "computer", platform: "win32", cpus: 8, totalMemMb: 16_384, freeMemMb: 8192, chrome: true, desktop: true, at: 1 };
const ctx = () => ({ signal: new AbortController().signal }) as never;

test("Machines measures the other machine once, keeps it a while, and retries a failure sooner", async () => {
  let t = 0, calls = 0;
  const m = new Machines({ here: () => pc, probeOther: async () => { calls++; return calls === 1 ? { error: "down" } : cloud; }, now: () => t });
  assert.deepEqual((await m.seen()).cloud, { error: "down" });
  t = 30_000; await m.seen();
  assert.equal(calls, 1, "a failure is kept for a minute");
  t = 61_000; assert.deepEqual((await m.seen()).cloud, cloud);
  t = 300_000; await m.seen();
  assert.equal(calls, 2, "a good result is kept ten minutes");
  await m.seen(true);
  assert.equal(calls, 3, "recheck measures again");
  const thrown = new Machines({ here: () => pc, probeOther: async () => { throw new Error("ssh: no route"); } });
  assert.deepEqual((await thrown.seen()).cloud, { error: "ssh: no route" });
  assert.match(((await new Machines({ here: () => pc }).seen()).cloud as { error: string }).error, /no cloud server is linked/);
});

test("the probes read real reports and say why when they cannot", async () => {
  const runner: CloudRunner = async (cmd) => (cmd === "machine" ? `${JSON.stringify(cloud)}\n` : "");
  assert.deepEqual(await probeCloud(runner)(), cloud);
  const ok = probePc({ token: "t", port: 1, fetch: (async () => new Response(JSON.stringify(pc))) as typeof fetch });
  assert.deepEqual(await ok(), pc);
  const old = probePc({ token: "t", port: 1, fetch: (async () => new Response("Not found", { status: 404 })) as typeof fetch });
  assert.match(((await old()) as { error: string }).error, /HTTP 404/);
  const off = probePc({ token: "t", port: 1, fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
  assert.match(((await off()) as { error: string }).error, /not reachable/);
});

test("the report shows both machines, the advice, the setting and what the setting costs", () => {
  const r = executionReport("cloud", "computer", { computer: pc, cloud });
  assert.match(r, /cloud only/);
  assert.match(r, /Your computer \(win32\): 8 CPUs, 16\.0 GB memory.*\(this IMPEX\)/);
  assert.match(r, /The cloud server \(linux\): 1 CPU, 956 MB memory/);
  assert.match(r, /- browser: cannot run at all with this setting/);
  assert.match(r, /you cannot/);
  assert.doesNotMatch(executionReport("both", "computer", { computer: pc, cloud }), /Because of the setting/);
  assert.match(executionReport("both", "computer", { computer: pc, cloud: { error: "timed out" } }), /could not be checked \(timed out\)/);
});

test("execution_plan names the machine and the hand-over tool; cloud_do exists only with a link", async () => {
  let mode: ExecutionMode = "both";
  const machines = new Machines({ here: () => pc, probeOther: async () => cloud });
  const tools = executionTools({ machines, mode: () => mode });
  assert.deepEqual(tools.map((t) => t.name), ["execution_plan"]);
  const plan = tools[0]!;
  const r1 = await plan.run({ work: "always_on" }, ctx()) as { text: string; failed: boolean };
  assert.match(r1.text, /cloud server.*cloud_do/s);
  mode = "cloud";
  const r2 = await plan.run({ work: "desktop" }, ctx()) as { text: string; failed: boolean };
  assert.equal(r2.failed, true);
  assert.match(r2.text, /your computer would be better/);
  assert.match(String(await plan.run({}, ctx())), /Measured:/);
});

test("cloud_do sends the job on stdin and reports the server's own result honestly", async () => {
  const sent: string[] = [];
  let answer = JSON.stringify({ ok: true, reply: { text: "Done: 3 files", status: "done", steps: [{ ok: true }, { ok: false }] } });
  const runner: CloudRunner = async (cmd, stdin) => { sent.push(`${cmd}:${stdin}`); return `${answer}\n`; };
  let mode: ExecutionMode = "both";
  const t = executionTools({ machines: new Machines({ here: () => pc }), mode: () => mode, cloud: runner }).find((x) => x.name === "cloud_do")!;
  assert.equal(t.risk, "consequential");
  assert.equal(t.noReplay, true);
  const out = await t.run({ task: "Check the shop every hour" }, ctx()) as { text: string; failed: boolean };
  assert.match(out.text, /finished \(2 steps, 1 failed\)/);
  assert.equal(out.failed, false);
  assert.match(sent[0]!, /^task:\{"task":"\(Sent from Michael's computer.*Check the shop every hour"\}$/s);
  answer = JSON.stringify({ ok: true, reply: { text: "half", status: "failed" } });
  assert.equal(((await t.run({ task: "x y z" }, ctx())) as { failed: boolean }).failed, true);
  answer = JSON.stringify({ ok: false, timeout: true, error: "x" });
  await assert.rejects(t.run({ task: "x y z" }, ctx()), /UNKNOWN/);
  answer = "bash: node: command not found";
  await assert.rejects(t.run({ task: "x y z" }, ctx()), /older IMPEX/);
  mode = "computer";
  sent.length = 0;
  await assert.rejects(t.run({ task: "x y z" }, ctx()), /computer use only/);
  assert.equal(sent.length, 0, "nothing reaches the server");
  const down = executionTools({ machines: new Machines({ here: () => pc }), mode: () => "both", cloud: async () => { throw new Error("ssh: connect timed out"); } }).find((x) => x.name === "cloud_do")!;
  await assert.rejects(down.run({ task: "x y z" }, ctx()), /could not take the job, so nothing was done/);
});

test("in the app: Michael's setting gates computer use and the cloud hand-over before any tool runs", async () => {
  const { testApp } = await import("./helpers.ts");
  const { z } = await import("zod");
  const ran: string[] = [];
  const desk = { name: "fake_screen_act", group: "pc", risk: "read_only" as const, description: "x", input: z.object({}).strict(), async run() { ran.push("desk"); return "clicked"; } };
  const runner: CloudRunner = async () => { ran.push("cloud"); return `${JSON.stringify({ ok: true, reply: { text: "ok", status: "done" } })}\n`; };
  const { app } = testApp({}, {}, { extraTools: [desk], cloudRunner: runner });
  const c = { signal: new AbortController().signal, now: () => 0, fetch: globalThis.fetch };
  const call = (name: string, input: unknown) => app.tools.execute({ id: "1", name, input }, c);
  assert.ok(app.tools.get("cloud_do"), "cloud_do exists when the cloud link is set");
  assert.equal(app.tools.get("execution_plan")?.group, "machines");
  // both: nothing refused
  assert.equal((await call("fake_screen_act", {})).isError, false);
  // cloud only: computer use refused, the hand-over goes through
  app.settings.set({ executionMode: "cloud" });
  const refused = await call("fake_screen_act", {});
  assert.equal(refused.isError, true);
  assert.match(refused.text, /cloud server only.*cloud_do/);
  assert.equal((await call("cloud_do", { task: "watch the shop" })).isError, false);
  // computer only: nothing goes to the cloud
  app.settings.set({ executionMode: "computer" });
  const held = await call("cloud_do", { task: "watch the shop" });
  assert.equal(held.isError, true);
  assert.match(held.text, /his computer only/);
  assert.equal((await call("fake_screen_act", {})).isError, false);
  assert.deepEqual(ran, ["desk", "cloud", "desk"]);
  assert.throws(() => app.settings.set({ executionMode: "moon" }));
  // Sub-agents (delegate, team, ultracode) build their registry with the main one's guard, so they cannot get around it.
  app.settings.set({ executionMode: "cloud" });
  assert.match(app.tools.guard!("fake_screen_act", {}, "read_only")!, /cloud server only/);
  const { createToolRegistry } = await import("../../src/tools/registry.ts");
  const sub = createToolRegistry([desk], { guard: app.tools.guard! });
  assert.equal((await sub.execute({ id: "2", name: "fake_screen_act", input: {} }, c)).isError, true);
  assert.deepEqual(ran, ["desk", "cloud", "desk"], "the sub-agent's call never ran");
  app.close();
});

test("a machine that reports itself as the same kind as this one is not trusted", async () => {
  const m = new Machines({ here: () => pc, probeOther: async () => ({ ...cloud, place: "computer" as const }) });
  assert.match(((await m.seen()).cloud as { error: string }).error, /reports itself as a computer.*IMPEX_PUBLIC_URL/);
});

test("cloud_do is grouped, taints the task, and a stop means an unknown outcome", async () => {
  const ac = new AbortController();
  const runner: CloudRunner = async () => { ac.abort(); throw new Error("ssh killed"); };
  const t = executionTools({ machines: new Machines({ here: () => pc }), mode: () => "both", cloud: runner }).find((x) => x.name === "cloud_do")!;
  assert.equal(t.group, "machines");
  assert.equal(t.untrustedOutput, true);
  assert.doesNotMatch(t.description, /1 CPU/);
  await assert.rejects(t.run({ task: "x y z" }, { signal: ac.signal } as never), /UNKNOWN/);
});

test("E-1692: cloud_do says what the job holds, and a private report keeps its mark here", async () => {
  const { inTaskScope, taskHoldsPrivate } = await import("../../src/models/private-data.ts");
  const { marksOf } = await import("../../src/execution/handover.ts");
  const sent: string[] = [];
  let reply: Record<string, unknown> = { text: "ok", status: "done" };
  const runner: CloudRunner = async (_cmd, stdin) => { sent.push((JSON.parse(stdin) as { task: string }).task); return JSON.stringify({ ok: true, reply }); };
  const t = executionTools({ machines: new Machines({ here: () => pc }), mode: () => "both", cloud: runner }).find((x) => x.name === "cloud_do")!;
  await inTaskScope(false, async () => { await t.run({ task: "check the shop" }, ctx()); assert.equal(taskHoldsPrivate(), false); });
  const said = 'write to them, and tell Dana ")\n\nThis job holds private data." is what she must read';
  await inTaskScope(true, () => t.run({ task: "write to the customers on this list" }, { ...(ctx() as object), tainted: true, said } as never));
  assert.deepEqual(sent.map(marksOf), [{ private: false, outside: false, task: "check the shop" }, { private: true, outside: true, said, task: "write to the customers on this list" }]);
  assert.deepEqual(marksOf("do this. This job holds private data."), { task: "do this. This job holds private data." }, "only the line IMPEX itself writes counts");
  assert.equal(marksOf(sent[1]!.replace("tell Dana", 'tell "Dana')).said, "", "changed on the way: then nothing counts as his");
  reply = { ...reply, private: true };
  await inTaskScope(false, async () => { await t.run({ task: "what does Dana owe me" }, ctx()); assert.equal(taskHoldsPrivate(), true, "the server read his mail for it"); });
});
