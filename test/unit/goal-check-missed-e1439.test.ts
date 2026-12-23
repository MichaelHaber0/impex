// E-1439: before a goal with a checklist may end, a fresh session tries to refute its ticks. When that check could not run (every
// free model at its limit, which is likeliest at the end of a long goal), it used up one of the two checks and "done" went through
// as if somebody had looked. And while it ran nothing could stop it: a cancelled goal was reported finished, a restart ended it
// unchecked. Scripted models; the real worker, store, checklist files and notifier.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Goal } from "../../src/goals/store.ts";
import { MAX_AUDIT_MISSES, runGoalRound } from "../../src/goals/worker.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const min = 60_000;
const look = (): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `c-${Math.random().toString(36).slice(2)}`, name: "calculate", input: { expression: "1+1" } }] });
const done: FakeStep = { reply: "The game is finished.\nGOAL: done" };
const passed: FakeStep[] = [look(), look(), look(), { reply: "AUDIT: 0 failed of 1" }];
const limit: FakeStep = { fail: { status: 429, retryAfterMs: 38 * min } };
const limits = Array.from({ length: 30 }, () => limit);

/** A goal whose checklist is ticked, at its last session: what the script says comes after "GOAL: done" is its check. */
function atItsEnd(gemini: FakeStep[] | ((t: () => ReturnType<typeof testApp>, id: () => string) => FakeStep[]), patch: Partial<Goal> = {}) {
  const doc = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-check-")), "acceptance.md");
  fs.writeFileSync(doc, "## Acceptance\n- [x] Pause menu\n");
  let [t, id] = [undefined as unknown as ReturnType<typeof testApp>, ""];
  t = testApp({ gemini: typeof gemini === "function" ? gemini(() => t, () => id) : gemini, groq: limits });
  id = t.app.goals.add({ title: "The game", objective: "Build a small game", maxRounds: 9 }).id;
  t.app.goals.update(id, { docs: [doc], ...patch });
  const told = new Array<{ title: string; text: string }>();
  t.app.notifier.addChannel({ name: "phone", kind: "push", priority: 1, async send(text, o) { told.push({ title: o.title ?? "", text }); } });
  const goal = () => t.app.goals.get(id)!;
  const stop = new AbortController();
  const round = async (signal = stop.signal) => { await runGoalRound(t.app, goal(), { signal, restMs: 0, haltPollMs: 5 }); return goal(); };
  return { ...t, goal, round, told, stop };
}

test("E-1439: a check that no model was free for is not one of the two, and \"done\" waits for one that ran", async () => {
  const k = atItsEnd([look(), done, ...limits]);
  const from = Date.now();
  let g = await k.round();
  assert.deepEqual([g.status, g.audits ?? 0, g.auditMisses, g.refusals ?? 0], ["active", 0, 1, 0], g.notes);
  assert.match(g.notes, /"GOAL: done" waits: the independent check[^\n]*could not run \(no model was available/);
  assert.match(g.notes, /The game is finished/, "its report stays");
  const wait = (Date.parse(g.nextRunAt) - from) / min;
  assert.ok(wait >= 4.9 && wait <= 5.5, `it looks again in minutes, not in 38 and not at once: ${wait}`);
  assert.equal(k.told.length, 0);

  // The models are back (another process here): the check runs, and only then he is told.
  const later = atItsEnd([look(), done, ...passed], { auditMisses: g.auditMisses, notes: g.notes });
  g = await later.round();
  assert.deepEqual([g.status, g.audits, g.auditMisses ?? 0], ["done", 1, 0], g.notes);
  assert.equal(later.told[0]?.title, "Goal finished: The game");
  assert.doesNotMatch(later.told[0]!.text, /check/i);
});

test("E-1439: when the check cannot run again and again, the finished goal ends, and he is told that nobody else checked it", async () => {
  const k = atItsEnd([look(), done, ...limits], { auditMisses: MAX_AUDIT_MISSES - 1 });
  const g = await k.round();
  assert.deepEqual([g.status, g.audits ?? 0], ["done", 0], g.notes);
  assert.equal(k.told[0]?.title, "Goal finished: The game");
  assert.match(k.told[0]!.text, /^The game is finished\.\n\nNot checked independently: /);
  // The same with its last work session: "it is not finished" would be untrue, and there is no session left to wait in.
  const last = atItsEnd([look(), done, ...limits], { rounds: 8 });
  assert.equal((await last.round()).status, "done");
  assert.match(last.told[0]!.text, /Not checked independently/);
});

test("E-1439: a check that looked at too little ends the goal as before, and the message says so", async () => {
  const k = atItsEnd([look(), done, { reply: "AUDIT: 0 failed of 1" }]);
  assert.equal((await k.round()).status, "done");
  assert.match(k.told[0]!.text, /Not checked independently: [^\n]*too little/);
});

test("E-1439: what a check refuted is still open when the next one cannot run, and the goal does not end as finished", async () => {
  const k = atItsEnd([look(), done, ...limits], { audits: 1, unproven: ["Pause menu"], auditMisses: MAX_AUDIT_MISSES - 1 });
  const g = await k.round();
  assert.equal(g.status, "blocked");
  assert.match(g.needs ?? "", /Pause menu/);
});

test("E-1439: IMPEX is shut down while the check runs: the goal goes on at the next start, and the check is made then", async () => {
  const k = atItsEnd(() => [
    look(), done, look(), { ...look(), get toolCalls() { k.stop.abort(); return [{ id: "c-stop", name: "calculate", input: { expression: "2+2" } }]; } } as FakeStep,
    look(), { reply: "I looked again, everything is there.\nGOAL: done" }, ...passed,
  ]);
  let g = await k.round();
  assert.deepEqual([g.status, g.running, g.cutOff?.reason, g.audits ?? 0], ["active", undefined, "stopped", 0], g.notes);
  assert.ok(Date.parse(g.nextRunAt) <= Date.now());
  assert.equal(k.told.length, 0);
  g = await k.round(new AbortController().signal);
  assert.deepEqual([g.status, g.audits, g.rounds], ["done", 1, 1], g.notes); // the same work session, not another one
  assert.deepEqual(k.told.map((m) => m.text), ["I looked again, everything is there."]);
});

test("E-1439: a goal he cancels or halts while the check runs stops there, and is not reported as finished", async () => {
  const during = (act: (t: ReturnType<typeof testApp>, id: string) => void) => atItsEnd((t, id) => [
    look(), done, look(), { ...look(), get toolCalls() { act(t(), id()); return [{ id: "c-act", name: "calculate", input: { expression: "2+2" } }]; } } as FakeStep,
    { delayMs: 60, then: look() }, look(), { reply: "AUDIT: 0 failed of 1" },
  ]);
  const cancelled = during((t, id) => { t.app.goals.update(id, { status: "cancelled" }); });
  assert.equal((await cancelled.round()).status, "cancelled");
  assert.equal(cancelled.told.length, 0);
  assert.ok(cancelled.gemini.calls.length < 7, `the check stopped: ${cancelled.gemini.calls.length} calls`);
  const halted = during((t) => { t.app.halt.halt("stop everything", "test"); });
  const g = await halted.round();
  assert.deepEqual([g.status, g.cutOff?.reason], ["active", "stopped"], g.notes);
  assert.equal(halted.told.length, 0);
});
