// E-1439: before a goal with a checklist may end, a fresh session tries to refute its ticks. When that check could not run (every
// free model at its limit, which is likeliest at the end of a long goal), it used up one of the two checks and "done" went through
// as if somebody had looked. And while it ran nothing could stop it: a cancelled goal was reported finished, a restart ended it
// unchecked. E-1562, seen live an hour later: the machine died nine minutes and 150 messages into such a check, and it began again
// from nothing, after one more work session. Scripted models; the real worker, store, checklist files, conversations and notifier.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FREE_ONLY } from "../../src/brain/paid-words.ts";
import { recordFirst, taskEvidence, withoutAccount } from "../../src/brain/evidence.ts";
import type { Goal } from "../../src/goals/store.ts";
import { auditGoesOn, auditPrompt, auditVerdict, secondLookPrompt } from "../../src/goals/acceptance.ts";
import { MAX_AUDIT_MISSES, recoverGoals, runGoalRound } from "../../src/goals/worker.ts";
import { missionState } from "../../src/missions/state.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { ToolCall } from "../../src/models/types.ts";
import { testApp } from "./helpers.ts";

const min = 60_000;
const look = (): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `c-${Math.random().toString(36).slice(2)}`, name: "calculate", input: { expression: "1+1" } }] });
const done: FakeStep = { reply: "The game is finished.\nGOAL: done" };
const passed: FakeStep[] = [look(), look(), look(), { reply: "AUDIT: 0 failed of 1" }];
/** A verdict that refutes something, and the second look that finds the same (E-1578). */
const twice = (verdict: string): FakeStep[] => [{ reply: verdict }, look(), { reply: verdict }];
const limit: FakeStep = { fail: { status: 429, retryAfterMs: 38 * min } };
const limits: FakeStep[] = Array.from({ length: 30 }, () => limit);

type Kit = ReturnType<typeof testApp>;
/** The goal `id` of this app, run one session at a time, and what he is told. */
function drive(t: Kit, id: () => string) {
  const told = new Array<{ title: string; text: string }>();
  t.app.notifier.addChannel({ name: "phone", kind: "push", priority: 1, async send(text, o) { told.push({ title: o.title ?? "", text }); } });
  const goal = () => t.app.goals.get(id())!;
  const stop = new AbortController();
  const round = async (signal = stop.signal) => { await runGoalRound(t.app, goal(), { signal, restMs: 0, haltPollMs: 5 }); return goal(); };
  /** What the model is asked first in the n-th call: the prompt that starts its task. */
  const asked = (n: number) => t.gemini.calls[n]!.messages.filter((m) => m.role === "user").map((m) => m.text).join("\n");
  return { ...t, goal, round, told, stop, asked };
}
/** A goal whose checklist is ticked, at its last session: what the script says comes after "GOAL: done" is its check. */
function atItsEnd(gemini: FakeStep[] | ((t: () => Kit, id: () => string) => FakeStep[]), patch: Partial<Goal> = {}, groq = limits, extra: Parameters<typeof testApp>[2] = {}) {
  const doc = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-check-")), "acceptance.md");
  fs.writeFileSync(doc, "## Acceptance\n- [x] Pause menu\n");
  let [t, id] = [undefined as unknown as Kit, ""];
  t = testApp({ gemini: typeof gemini === "function" ? gemini(() => t, () => id) : gemini, groq }, {}, extra);
  id = t.app.goals.add({ title: "The game", objective: "Build a small game", maxRounds: 9 }).id;
  t.app.goals.update(id, { docs: [doc], ...patch });
  return { ...drive(t, () => id), doc, id };
}
/** The same goal in a new process: IMPEX started again on this data folder, when every model is free again (their rests are kept there). */
const restarted = (dataDir: string, id: string, gemini: FakeStep[]) => {
  fs.rmSync(path.join(dataDir, "model-limits.json"), { force: true });
  return drive(testApp({ gemini, groq: limits }, { IMPEX_DATA_DIR: dataDir }), () => id);
};

test("E-1439: a check that no model was free for is not one of the two, and \"done\" waits for one that ran", async () => {
  const k = atItsEnd([look(), done, ...limits]);
  const from = Date.now();
  let g = await k.round();
  assert.deepEqual([g.status, g.audits ?? 0, g.auditMisses, g.refusals ?? 0], ["active", 0, 1, 0], g.notes);
  assert.match(g.notes, /independent check[^\n]*could not run[^\n]*no model was available/);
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
  // Waiting takes none of its work sessions, and its hours are for work: a finished goal is never "paused, not finished".
  const last = atItsEnd([look(), done, ...limits], { rounds: 8 });
  assert.deepEqual([(await last.round()).status, last.goal().rounds], ["active", 9]);
  last.app.goals.update(last.id, { startedAt: "2026-01-01T00:00:00.000Z", auditMisses: MAX_AUDIT_MISSES - 1 });
  assert.equal((await last.round()).status, "done");
  assert.match(last.told[0]!.text, /Not checked independently/);
});

test("E-1439: a check that looked at too little ends the goal as before, and the message says so", async () => {
  const k = atItsEnd([look(), done, { reply: "AUDIT: 0 failed of 1" }]);
  assert.equal((await k.round()).status, "done");
  assert.match(k.told[0]!.text, /Not checked independently: [^\n]*too little/);
});

test("E-1439: what a check refuted is still open when the next one cannot run, and the goal does not end as finished", async () => {
  const k = atItsEnd([look(), done, ...limits], { audits: 1, unproven: [{ item: "Pause menu", found: "" }], auditMisses: MAX_AUDIT_MISSES - 1 });
  const g = await k.round();
  assert.equal(g.status, "blocked");
  assert.match(g.needs ?? "", /Pause menu/);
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

// ---------------------------------------------------------------- E-1562: the check itself goes on where it was cut off

test("E-1562: a check cut off by the model limit goes on where it stopped, and the finished work is not done again", async () => {
  const k = atItsEnd([look(), done, look(), look(), ...limits]);
  let g = await k.round();
  assert.deepEqual([g.status, g.rounds, g.auditMisses], ["active", 1, 1], g.notes);
  const after = restarted(k.dataDir, k.id, [look(), { reply: "AUDIT: 0 failed of 1" }]); // one look: enough only with the two before the cut
  g = await after.round();
  assert.deepEqual([g.status, g.audits, g.rounds, after.gemini.calls.length], ["done", 1, 1, 2], g.notes);
  assert.match(after.asked(0), /Independent audit of "The game"[\s\S]*cut off/);
  assert.equal(after.gemini.calls[0]!.messages.filter((m) => m.role === "tool").length, 2, "it sees what it looked at before");
  assert.deepEqual(after.told, [{ title: "Goal finished: The game", text: "The game is finished." }]);
});

test("E-1709: a check goes on where it stopped also when a small model had refused it as too long while the others were down", async () => {
  const fails = (status: number) => Array.from({ length: 30 }, (): FakeStep => ({ fail: { status } }));
  const k = atItsEnd([look(), done, look(), look(), ...fails(503)], {}, fails(413));
  let g = await k.round();
  assert.deepEqual([g.status, g.auditMisses], ["active", 1], g.notes);
  assert.match(g.notes, /no model was available/);
  const after = restarted(k.dataDir, k.id, [look(), { reply: "AUDIT: 0 failed of 1" }]);
  g = await after.round();
  assert.deepEqual([g.status, g.audits, after.gemini.calls.length], ["done", 1, 2], g.notes);
  assert.match(after.asked(0), /cut off/);
  // A conversation that no model takes does not get shorter by going on: that one begins again.
  const long = atItsEnd([look(), done, look(), look(), ...fails(413)], {}, fails(413));
  g = await long.round();
  assert.match(g.notes, /ended with an error/);
  assert.equal(g.claim?.audit, undefined);
});

test("E-1562: shut down, or killed, while the check runs: the next start goes on with the check", async () => {
  const during = (act: (k: Kit) => void): FakeStep => ({ ...look(), get toolCalls() { act(k); return [{ id: "c-act", name: "calculate", input: { expression: "2+2" } }]; } } as FakeStep);
  let k = atItsEnd((t) => [look(), done, look(), look(), during(() => { k.stop.abort(); })]);
  let g = await k.round();
  assert.deepEqual([g.status, g.running, g.cutOff?.reason, g.audits ?? 0], ["active", undefined, "stopped", 0], g.notes);
  assert.ok(Date.parse(g.nextRunAt) <= Date.now());
  assert.equal(k.told.length, 0);
  let after = restarted(k.dataDir, k.id, [look(), { reply: "AUDIT: 0 failed of 1" }]);
  g = await after.round();
  assert.deepEqual([g.status, g.audits, g.cutOff, after.gemini.calls.length], ["done", 1, undefined, 2], g.notes);

  // Killed: what is on the disk in that moment is all the next process has.
  const dead = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dead-"));
  k = atItsEnd((t) => [look(), done, look(), look(), during(() => { fs.cpSync(k.dataDir, dead, { recursive: true }); }), look(), { reply: "AUDIT: 0 failed of 1" }]);
  await k.round();
  after = restarted(dead, k.id, [look(), ...twice("FAIL: Pause menu - there is none\nAUDIT: 1 failed of 1"), look(), { reply: "I built it.\nGOAL: continue" }]);
  assert.equal(after.goal().running?.round, 1, "it died in the middle");
  await recoverGoals(after.app);
  g = await after.round();
  assert.match(after.asked(0), /Independent audit of "The game"[\s\S]*cut off/);
  // What it refutes sends the goal back to work, as ever.
  assert.deepEqual([g.status, g.audits, g.rounds], ["active", 1, 1], g.notes);
  assert.equal(fs.readFileSync(k.doc, "utf8"), "## Acceptance\n- [ ] Pause menu\n");
  g = await after.round();
  assert.match(after.asked(4), /work session 2 of at most 9/);
  assert.equal(g.rounds, 2);
});

test("E-1562: what he adds while the check waits is worked on, and a box opened meanwhile is not finished", async () => {
  const pausing: FakeStep = { ...look(), get toolCalls() { k.app.goals.pause(k.id); return [{ id: "c-pause", name: "calculate", input: { expression: "2+2" } }]; } } as FakeStep;
  let k = atItsEnd([look(), done, look(), pausing]);
  await k.round();
  assert.deepEqual([k.goal().status, k.goal().paused !== undefined, k.goal().claim?.report], ["active", true, "The game is finished."]);
  k.app.goals.resume(k.id, undefined, "Also add a help page");
  let after = restarted(k.dataDir, k.id, [look(), { reply: "Working on the help page.\nGOAL: continue" }]);
  await after.round();
  assert.match(after.asked(0), /work session 2 of at most 9\.[\s\S]*Also add a help page/); // a new session, not the finished one "carried on"

  k = atItsEnd([look(), done, look(), ...limits]);
  await k.round();
  fs.writeFileSync(k.doc, "## Acceptance\n- [ ] Pause menu\n");
  after = restarted(k.dataDir, k.id, []);
  const g = await after.round();
  assert.deepEqual([g.status, after.gemini.calls.length], ["active", 0]);
  assert.match(g.notes, /"GOAL: done" was refused[\s\S]*Pause menu/);
});

// ---------------------------------------------------------------- E-1563: a check that gives no verdict

test("E-1563: a check that ends without a verdict has cleared nothing; it goes on and is asked for one", async () => {
  // A limit, a stall or a slip of a small model leaves "so far so good": no FAIL line in it, so it counted as passed.
  const k = atItsEnd([look(), done, look(), look(), look(), { reply: "So far everything looks fine. Next I will try the pause menu." }, { reply: "FAIL: Pause menu - no key opens it\nAUDIT: 1 failed of 1" }]);
  let g = await k.round();
  assert.deepEqual([g.status, g.audits ?? 0, g.auditMisses], ["active", 0, 1], g.notes);
  assert.match(g.notes, /could not run to its end yet \([^)]*no verdict/);
  g = await k.round();
  assert.match(k.asked(6), /Independent audit of "The game"[\s\S]*AUDIT: <failed> failed of <checked>/);
  assert.deepEqual([g.status, g.audits, g.auditMisses ?? 0], ["active", 1, 0], g.notes);
  assert.equal(fs.readFileSync(k.doc, "utf8"), "## Acceptance\n- [ ] Pause menu\n");
});

test("E-1957: a check that always finds one more thing to look at is asked for its verdict before its time is up", async () => {
  // Live, the fourth goal: a check knew the answer to all sixteen items, looked on, and was cut off after 30 minutes without a verdict.
  let shift = 0;
  /** Looks at something new as long as it has tools, `minutes` each time; `verdict` is what it says without them. */
  const looking = (t: () => Kit, minutes: number, verdict: (secondLook: boolean) => string): FakeStep => {
    const request = () => t().gemini.calls.at(-1)!, tools = () => Boolean(request().tools?.length);
    let calls: ToolCall[] | undefined;
    return {
      get reply() { return tools() ? "" : verdict(request().messages.some((m) => m.role === "user" && m.text.includes("second look"))); },
      get stopReason() { return tools() ? "tool_use" : "end"; },
      get toolCalls() {
        if (!tools()) return undefined;
        if (!calls) { shift += minutes * min; calls = [{ id: `c-${shift}`, name: "calculate", input: { expression: `${shift}+1` } }]; }
        return calls;
      },
    } as FakeStep;
  };
  const endless = (verdict: (secondLook: boolean) => string) => atItsEnd((t) => [look(), done, ...Array.from({ length: 12 }, () => looking(t, 7, verdict))], {}, limits, { now: () => Date.now() + shift });
  const k = endless(() => "HOLDS: 1. Pause menu - P opens it\nAUDIT: 0 failed of 1");
  let g = await k.round();
  assert.deepEqual([g.status, g.audits, g.auditMisses ?? 0], ["done", 1, 0], g.notes);
  const check = k.gemini.calls.slice(2);
  assert.equal(check.length, 5, "four looks of seven minutes, then the verdict");
  assert.match(check.at(-1)!.messages.at(-1)!.text, /give your verdict now/);
  assert.match(auditGoesOn([{ item: "Pause menu", found: "" }]), /When the results above answer them all, give your verdict at once/, "one that was cut off all the same");

  // The second look at what it refutes has less time, and is asked too: what it clears is cleared.
  const cleared = endless((second) => (second ? "HOLDS: 1. Pause menu - main.js opens it on P\nAUDIT: 0 failed of 1" : "FAIL: 1. Pause menu - no key opens it\nAUDIT: 1 failed of 1"));
  g = await cleared.round();
  assert.deepEqual([g.status, g.audits], ["done", 1], g.notes);
  assert.equal(cleared.gemini.calls.length, 2 + 5 + 3, "two looks of seven minutes, then its verdict");
});

test("E-1563: a check that settled only some of the items goes on with the rest", async () => {
  const k = atItsEnd([look(), done, look(), look(), look(), { reply: "AUDIT: 0 failed of 1" }, { reply: "AUDIT: 0 failed of 3" }]);
  fs.writeFileSync(k.doc, "## Acceptance\n- [x] Pause menu\n- [x] Sound\n- [x] High scores\n");
  let g = await k.round();
  assert.deepEqual([g.status, g.auditMisses], ["active", 1], g.notes);
  assert.match(g.notes, /1 of the 3 items/);
  g = await k.round();
  assert.deepEqual([g.status, g.audits], ["done", 1], g.notes);
});

test("E-1563: a check that counts failures it does not name never ends as a finished goal", async () => {
  const unnamed: FakeStep = { reply: "Two things are broken.\nAUDIT: 2 failed of 2" };
  const k = atItsEnd([look(), done, look(), look(), look(), unnamed, unnamed], { auditMisses: MAX_AUDIT_MISSES - 2 });
  let g = await k.round();
  assert.deepEqual([g.status, g.auditMisses], ["active", MAX_AUDIT_MISSES - 1], g.notes);
  g = await k.round();
  assert.equal(g.status, "blocked", g.notes);
  assert.match(g.needs ?? "", /my final check counted 2 faults and did not say which/);
});

test("E-1563: the forms small models write a verdict in", () => {
  const items = ["Settings menu with volume", "Fullscreen toggle", "Pause menu", "Sound"];
  const reply = [
    "1. FAIL: Settings menu with volume - no settings code in src", "- **FAIL:** Fullscreen toggle — nothing found", "❌ **FAIL**: Pause menu - no key opens it", "> FAILED: Sound - no audio file",
    "", "**AUDIT: 4 failed of 7**",
  ].join("\n");
  const v = auditVerdict(reply)!;
  assert.deepEqual([v.failed.map((f) => f.item), v.unnamed, v.checked], [items, 0, 7]);
  assert.deepEqual(v.failed.map((f) => f.found), ["no settings code in src", "nothing found", "no key opens it", "no audio file"]);
  for (const [line, checked] of [["AUDIT: 0 failed of 7", 7], ["AUDIT: 0/7 failed", 7], ["_AUDIT_: none failed of 7.", 7], ["AUDIT: 7 of 7 passed", 7], ["AUDIT: all 7 items passed", 7]] as const) {
    assert.deepEqual(auditVerdict(`All good. Failed: 0\nFailed: none\n${line}`), { failed: [], unnamed: 0, checked }, line);
  }
  for (const none of ["All good.", "AUDIT: still running", "I will now audit: 0 of 7 done", "AUDIT: 3 of 7 passed", "The AUDIT: 0 failed of 7 line comes later"]) assert.notDeepEqual(auditVerdict(none)?.failed.length === 0 && auditVerdict(none)?.unnamed === 0, true, none);
  // An item with a dash of its own is known by the checklist.
  assert.deepEqual(auditVerdict("FAIL: Export - CSV and PDF - only CSV is there - see export.js\nAUDIT: 1 failed of 2", ["Sound", "Export - CSV and PDF"])!.failed, [{ item: "Export - CSV and PDF", found: "only CSV is there - see export.js" }]);
});

test("E-1566: the next session is told what the check found, not only which box it opened", async () => {
  // Without the reason it looked again, found nothing, ticked the box again, and the second check refuted it again (run 4).
  const k = atItsEnd([look(), done, look(), look(), look(), ...twice("FAIL: Pause menu - the README says P pauses, but no key handler reads P\nAUDIT: 1 failed of 1"), look(), { reply: "I added it.\nGOAL: continue" }]);
  await k.round();
  await k.round();
  assert.match(k.asked(8), /"Pause menu"[^\n]*the README says P pauses, but no key handler reads P/);
});

// ---------------------------------------------------------------- E-1569: the check after a repair

const threeItems = "## Acceptance\n- [x] Pause menu\n- [x] Sound\n- [x] High scores\n";
/** A work session that writes the checklist and says "done"; an audit that looked at three things and answers `verdict`. */
const repaired = (doc: () => string, text = threeItems): FakeStep[] => [{ ...look(), get toolCalls() { fs.writeFileSync(doc(), text); return [{ id: `c-${Math.random().toString(36).slice(2)}`, name: "calculate", input: { expression: "3+3" } }]; } } as FakeStep, { reply: "Repaired and checked.\nGOAL: done" }];
const audit = (verdict: string): FakeStep[] => [look(), look(), look(), ...(verdict.startsWith("FAIL") ? twice(verdict) : [{ reply: verdict }])];
/** The goal with three ticked items, run to its n-th session; `prompt(n)`: what the n-th audit was asked. */
async function audited(script: (doc: () => string) => FakeStep[], rounds: number) {
  let doc = "";
  const k = atItsEnd(script(() => doc));
  doc = k.doc;
  fs.writeFileSync(doc, threeItems);
  let g = k.goal();
  for (let n = 0; n < rounds; n++) g = await k.round();
  const prompts = [...new Set(k.gemini.calls.flatMap((c) => c.messages).filter((m) => m.role === "user" && m.text.startsWith("Independent audit") && !m.text.includes("second look")).map((m) => m.text))];
  return { ...k, g, prompts };
}

test("E-1569: the check after a repair settles what the last one refuted, told what it found, and a repaired goal is finished", async () => {
  // Live: every check began from nothing and looked at all seven items again. A small model that looks for faults in everything finds
  // one somewhere, so a goal whose first two checks both named something could only end "needs you", however well it was repaired.
  const k = await audited((doc) => [look(), done, ...audit("FAIL: Pause menu - no key handler reads P\nAUDIT: 1 failed of 3"), ...repaired(doc), ...audit("AUDIT: 0 failed of 1")], 2);
  assert.deepEqual([k.g.status, k.g.audits], ["done", 2], k.g.notes);
  assert.match(k.prompts[0]!, /try to REFUTE each ticked item/);
  assert.match(k.prompts[1]!, /1\. Pause menu[^\n]*no key handler reads P/);
  assert.doesNotMatch(k.prompts[1]!, /Sound|High scores/);
  assert.match(k.prompts[1]!, /run them once/, "a repair may have broken something else");
});

test("E-1569: what no check has settled yet is not left out: a new item, a reworded one, one that was taken off the list", async () => {
  const first = "FAIL: Pause menu - no key handler reads P\nAUDIT: 1 failed of 3";
  const more = await audited((doc) => [look(), done, ...audit(first), ...repaired(doc, "## Acceptance\n- [x] Pause menu\n- [x] Sound with a volume slider\n- [x] High scores\n- [x] Help page\n"), ...audit("AUDIT: 0 failed of 1"), ...audit("AUDIT: 0 failed of 3")], 2);
  assert.match(more.prompts[1]!, /1\. Pause menu[^\n]*\n2\. Sound with a volume slider\n3\. Help page/);
  assert.deepEqual([more.g.status, more.g.auditMisses], ["active", 1], "one of three settled is no verdict");
  const gone = await audited((doc) => [look(), done, ...audit(first), ...repaired(doc, "## Acceptance\n- [x] Sound\n- [x] High scores\n"), ...audit("FAIL: Pause menu - still none\nAUDIT: 1 failed of 1")], 2);
  assert.match(gone.prompts[1]!, /1\. Pause menu/);
  assert.equal(gone.g.status, "active");
  // A check that says it looked at one of three has confirmed nothing about the others.
  const part = await audited((doc) => [look(), done, ...audit("FAIL: Pause menu - no key handler reads P\nAUDIT: 1 failed of 1"), ...repaired(doc), ...audit("AUDIT: 0 failed of 3")], 2);
  assert.match(part.prompts[1]!, /1\. Pause menu[^\n]*\n2\. Sound\n3\. High scores/);
  assert.equal(part.g.status, "done", part.g.notes);
});

test("E-1569: refuted again after a repair, it is repaired and checked once more; refuted a third time, he is told", async () => {
  const refuted = audit("FAIL: Pause menu - no key handler reads P\nAUDIT: 1 failed of 3");
  const again = audit("FAIL: Pause menu - P opens it and nothing closes it\nAUDIT: 1 failed of 1");
  const cleared = await audited((doc) => [look(), done, ...refuted, ...repaired(doc), ...again, ...repaired(doc), ...audit("AUDIT: 0 failed of 1")], 3);
  assert.deepEqual([cleared.g.status, cleared.g.audits], ["done", 3], cleared.g.notes);
  assert.match(cleared.prompts[2]!, /nothing closes it/);
  assert.doesNotMatch(cleared.prompts[2]!, /no key handler reads P/, "only what the last one found");
  const lasting = await audited((doc) => [look(), done, ...refuted, ...repaired(doc), ...again, ...repaired(doc), ...again, ...repaired(doc)], 4);
  assert.deepEqual([lasting.g.status, lasting.g.audits], ["blocked", 3], lasting.g.notes);
  assert.match(lasting.g.needs ?? "", /Pause menu[^\n]*nothing closes it/, "with what was found");
});

// ---------------------------------------------------------------- E-1564: the check works in a copy

/** The finished goal with its checklist and a file in a project; the check's calls name the project its prompt named. */
function inProject(check: (project: () => string) => FakeStep[], env: Record<string, string> = {}) {
  let t = undefined as unknown as Kit;
  const named = () => /workspace (w-[a-z0-9]{12})/.exec(t.gemini.calls.flatMap((c) => c.messages).find((m) => m.role === "user" && m.text.startsWith("Independent audit"))!.text)![1]!;
  t = testApp({ gemini: [look(), done, ...check(named)], groq: limits }, env);
  const id = t.app.goals.add({ title: "The tracker", objective: "Build an expense tracker", maxRounds: 9 }).id;
  const ws = t.app.workspaces.create({ title: "Expense tracker" });
  ws.write("tracker/acceptance.md", "## Acceptance\n- [x] The export prints what the README says\n");
  ws.write("tracker/README.md", "It prints: Exported 30 expenses\n");
  t.app.goals.update(id, { did: [{ tool: "workspace_write", input: { workspace: ws.id, path: "tracker/README.md" } }] });
  const files = () => Object.fromEntries(ws.list().map((f) => [f.path, ws.read(f.path).toString("utf8")]));
  return { ...drive(t, () => id), id, ws, named, files, before: files() };
}
const call = (name: string, input: () => Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { return [{ id: `c-${Math.random().toString(36).slice(2)}`, name, input: input() }]; } } as FakeStep);

test("E-1564: what the check writes, adds or deletes never reaches the finished project", async () => {
  // Live: a check ran the program's "add" in the project, the next one took those expenses for the project's own, and deleted a file of it.
  let seen: string[] = [];
  const k = inProject((project) => [
    call("workspace_read", () => ({ workspace: project(), path: "tracker/acceptance.md" })),
    call("workspace_write", () => ({ workspace: project(), path: "expenses.json", content: "[1,2]" })),
    call("workspace_move", () => ({ workspace: project(), path: "tracker/README.md" })),
    call("workspace_write", () => { seen = [...k.app.workspaces.list(), ...k.app.workspaces.find("expense tracker")].map((m) => m.id); return { workspace: project(), path: "tracker/acceptance.md", content: "## Acceptance\n- [ ] Nothing\n" }; }),
    { reply: "AUDIT: 0 failed of 1" },
  ]);
  const g = await k.round();
  assert.deepEqual(k.gemini.calls.at(-1)!.messages.filter((m) => m.role === "tool" && m.isError).map((m) => m.text), [], "its calls worked");
  assert.equal(g.status, "done", g.notes);
  assert.deepEqual(k.files(), k.before);
  assert.notEqual(k.named(), k.ws.id);
  assert.deepEqual([...new Set(seen)], [k.ws.id], "no list and no search shows the copy");
  assert.equal(k.app.workspaces.get(k.named()), undefined, "the copy is gone afterwards");
  assert.doesNotMatch(k.told[0]!.text, /expenses\.json/);
});

test("E-1564: a check that was cut off goes on in the same copy, and a box it refutes is opened in the project", async () => {
  const k = inProject((project) => [
    call("workspace_read", () => ({ workspace: project(), path: "tracker/acceptance.md" })), call("workspace_write", () => ({ workspace: project(), path: "out.csv", content: "id" })), ...limits,
  ]);
  let g = await k.round();
  const copy = k.named();
  assert.deepEqual([g.status, g.auditMisses, k.app.workspaces.get(copy)?.exists("out.csv")], ["active", 1, true], g.notes);
  const after = restarted(k.dataDir, k.id, [call("workspace_read", () => ({ workspace: copy, path: "out.csv" })), { reply: "FAIL: The export prints what the README says - it exports 2\nAUDIT: 1 failed of 1" }]);
  g = await after.round();
  assert.deepEqual([g.status, g.audits], ["active", 1], g.notes);
  assert.equal(after.gemini.calls[1]!.messages.at(-1)!.isError, undefined);
  assert.deepEqual(k.files(), { ...k.before, "tracker/acceptance.md": "## Acceptance\n- [ ] The export prints what the README says\n" });
  assert.equal(after.app.workspaces.get(copy), undefined);
});

test("E-1564: the copy of a check that nobody goes on with is deleted; the one of a waiting check stays", async () => {
  const k = inProject((project) => [call("workspace_read", () => ({ workspace: project(), path: "tracker/acceptance.md" })), ...limits]);
  await k.round();
  const copy = k.named();
  await recoverGoals(k.app);
  assert.ok(k.app.workspaces.get(copy), "the check still waits for a model");
  k.app.goals.update(k.id, { status: "cancelled" });
  await recoverGoals(k.app);
  assert.equal(k.app.workspaces.get(copy), undefined);
  assert.ok(k.app.workspaces.get(k.ws.id));
});

test("E-1565: what the check cost counts for the goal's allowance", async () => {
  const k = atItsEnd([look(), done, ...passed]);
  const handle = k.app.orchestrator.handle.bind(k.app.orchestrator);
  k.app.orchestrator.handle = async (session, text, o) => ({ ...(await handle(session, text, o)), costUsd: /^Independent audit/.test(text) ? 0.25 : 0.5 });
  assert.equal((await k.round()).costUsd, 0.75);
});

// ---------------------------------------------------------------- E-1572: a verdict that was given counts

const item = "All tests pass when run, and the README examples print what it says";
/** The finished goal of `inProject` with the item above: its check writes a script, runs it (it fails: the check tries bad input), then goes on with `then`. */
const probing = (...then: Array<FakeStep | ((project: () => string) => FakeStep)>) => {
  const k = inProject((project) => [
    call("workspace_read", () => ({ workspace: project(), path: "tracker/acceptance.md" })),
    call("workspace_read", () => ({ workspace: project(), path: "tracker/README.md" })),
    call("workspace_write", () => ({ workspace: project(), path: "probe.js", content: "console.error('Damaged file'); process.exit(1);\n" })),
    call("workspace_run", () => ({ workspace: project(), kind: "node", entry: "probe.js" })),
    ...then.map((s) => (typeof s === "function" ? s(project) : s)),
  ]);
  k.ws.write("tracker/acceptance.md", `## Acceptance\n- [x] ${item}\n`);
  return k;
};
const given: FakeStep = { reply: `One item does not survive.\n\nFAIL: ${item} - the export example prints 0 expenses, not 30\n\nAUDIT: 1 failed of 1` };
const stands: FakeStep = { reply: "Tests run again. The audit result stands, as reported." };

test("E-1572: a check's verdict is taken as it is, whatever the check itself left broken in its copy", async () => {
  // Live: 17 minutes of work and a right verdict. The check had tried bad input, so IMPEX sent it back to "run the tests after your
  // last change"; it answered "the audit result stands", and that answer has no verdict in it. It began to check again.
  const k = probing(given, stands);
  const g = await k.round();
  assert.deepEqual([g.status, g.audits, g.auditMisses ?? 0], ["active", 1, 0], g.notes);
  assert.match(g.notes, /refuted 1 of your ticks[^\n]*the export example prints 0 expenses, not 30/);
  assert.match(k.files()["tracker/acceptance.md"]!, /- \[ \] All tests pass when run/);
});

test("E-1572: a verdict it gave before its last words counts", async () => {
  const plan = (status: string) => call("update_plan", () => ({ steps: [{ title: "Run the examples", status: "done", note: "ran them" }, { title: "Read the source", status }] }));
  const k = probing(plan("in_progress"), given, plan("done"), { reply: "Every step of my plan is done now. The verdict above stands." });
  const g = await k.round();
  assert.deepEqual([g.status, g.audits, g.auditMisses ?? 0], ["active", 1, 0], g.notes);
  assert.match(g.notes, /prints 0 expenses, not 30/);
  // Changed while it did what was left of its plan: the newest counts.
  const changed = probing(plan("in_progress"), { reply: "AUDIT: 0 failed of 1" }, plan("done"), given, look(), stands);
  const newest = await changed.round();
  assert.deepEqual([newest.status, newest.audits], ["active", 1], newest.notes);
  assert.match(newest.notes, /prints 0 expenses, not 30/);
});

test("E-1755: a verdict that settles the whole list and refutes something is taken at once, open plan or not", async () => {
  // Live: "5 failed of 8" was sent back to close the check's own plan. The next model gave its "complete final answer" again: 8 failed
  // of 8, three of them made up ("report.md has one table row": it has six).
  const plan = (status: string) => call("update_plan", () => ({ steps: [{ title: "Run the examples", status: "done", note: "ran them" }, { title: "Read the source", status }] }));
  const seen = (k: ReturnType<typeof probing>) => k.gemini.calls.map((c) => c.messages.filter((m) => m.role === "user").at(-1)!.text);
  const k = probing(plan("in_progress"), given, look(), given);
  const g = await k.round();
  assert.deepEqual([g.status, g.audits], ["active", 1], g.notes);
  assert.ok(!seen(k).some((t) => /Your plan still has unfinished steps/.test(t)), "it is not asked for its plan");
  assert.match(g.notes, /prints 0 expenses, not 30/);
  // One that clears everything has to have done what it planned.
  const cleared = probing(plan("in_progress"), { reply: "AUDIT: 0 failed of 1" }, plan("done"), { reply: "All of it done.\nAUDIT: 0 failed of 1" });
  assert.equal((await cleared.round()).status, "done", cleared.goal().notes);
  assert.ok(seen(cleared).some((t) => /Your plan still has unfinished steps/.test(t)));
});

test("E-1761: a check may write its plan anew, and is reminded of its verdict and not of its plan", async () => {
  // Live: "Probe each of the 7 audit items" came back as "... the six audit items". Thirteen of the check's 44 calls went into plan updates
  // that were refused, each time because IMPEX's own reminder had asked for one.
  const steps = (...rest: Array<{ title: string; status: string; note?: string }>) => call("update_plan", () => ({ steps: [{ title: "Run the examples", status: "done", note: "ran them" }, ...rest] }));
  const again = Array.from({ length: 16 }, () => (project: () => string) => call("workspace_read", () => ({ workspace: project(), path: "tracker/README.md" })));
  const k = probing(
    steps({ title: "Probe each of the 7 audit items with tool output", status: "pending" }),
    steps({ title: "Probe each of the six audit items with tool output", status: "in_progress" }),
    steps({ title: "Probe item 1", status: "pending" }, { title: "Probe item 1", status: "pending" }),
    ...again, given, look(), given,
  );
  const g = await k.round();
  assert.deepEqual([g.status, g.audits], ["active", 1], g.notes);
  assert.match(g.notes, /prints 0 expenses, not 30/);
  const check = k.gemini.calls.filter((c) => c.messages.some((m) => m.role === "user" && m.text.startsWith("Independent audit") && !/second look/.test(m.text))).at(-1)!.messages;
  const refused = check.filter((m) => m.role === "tool" && m.isError && /plan/i.test(m.text)).map((m) => m.text);
  assert.equal(refused.length, 1, `only the one with a title twice: ${refused.join(" | ")}`);
  assert.match(refused[0]!, /titles must be unique[^\n]*A check needs no plan/);
  const told = check.filter((m) => m.role === "user" && m.text.startsWith("[IMPEX progress check")).map((m) => m.text);
  assert.ok(told.length > 0 && told.every((t) => /give your verdict now/.test(t) && !/update_plan/.test(t)), told.join("\n"));
});

test("E-1761: a check that reaches its limit is asked for its verdict in the form it was given, and that counts", async () => {
  // Without a plan nobody asks for one, and at its limit it owes the verdict, not "a final report for Michael" in prose.
  const read = (project: () => string, file: string) => call("workspace_read", () => ({ workspace: project(), path: `tracker/${file}` }));
  const k = inProject((project) => [read(project, "acceptance.md"), read(project, "README.md"), read(project, "acceptance.md"), read(project, "README.md"),
    { reply: "Every test passes now.\n\nFAIL: The export prints what the README says - it prints 0 expenses, not 30\nAUDIT: 1 failed of 1" },
    look(), { reply: "FAIL: The export prints what the README says - it prints 0 expenses, not 30\nAUDIT: 1 failed of 1" }], { IMPEX_MAX_STEPS: "4", IMPEX_AUTO_CONTINUE: "0" });
  const g = await k.round();
  assert.deepEqual([g.status, g.audits, g.auditMisses ?? 0], ["active", 1, 0], g.notes);
  assert.match(g.notes, /prints 0 expenses, not 30/);
  const users = k.gemini.calls.flatMap((c) => c.messages).filter((m) => m.role === "user").map((m) => m.text);
  assert.ok(users.some((t) => /limit for this check[^\n]*give your verdict now/.test(t)));
  assert.ok(!users.some((t) => /final report for Michael/.test(t)));
});

test("E-1572: killed after the check gave its verdict: the next start takes it and does not ask for it again", async () => {
  const dead = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dead-"));
  const k = probing(given, stands);
  const handle = k.app.orchestrator.handle.bind(k.app.orchestrator);
  k.app.orchestrator.handle = async (session, text, o) => {
    const r = await handle(session, text, o);
    if (/^Independent audit/.test(text)) fs.cpSync(k.dataDir, dead, { recursive: true });
    return r;
  };
  await k.round();
  const after = restarted(dead, k.id, [look(), given]);
  assert.equal(after.goal().running?.round, 1, "it died before the goal knew");
  await recoverGoals(after.app);
  const g = await after.round();
  assert.deepEqual([g.status, g.audits, after.gemini.calls.length], ["active", 1, 2], g.notes);
  assert.match(after.asked(0), /second look/, "only the second look is made anew");
  assert.match(g.notes, /prints 0 expenses, not 30/);
});

// ---------------------------------------------------------------- E-1578: what a check refutes gets a second look

test("E-1578: a fault that only the check saw does not send a finished goal back to work", async () => {
  // Live: the third check of an expense tracker refuted four items. "store.test.js has no test for an empty or a damaged file": it has
  // five, and the check had read them itself. The work went back for another session, and after it the goal could only end "not proven".
  const wrong = "FAIL: Pause menu - no key handler reads P\nFAIL: Sound - nothing plays it\nAUDIT: 2 failed of 3";
  const k = await audited(() => [look(), done, look(), look(), look(), { reply: wrong }, look(), { reply: "Both are there: game.js:14 and sound.js:3.\nAUDIT: 0 failed of 2" }], 1);
  assert.deepEqual([k.g.status, k.g.audits, k.g.rounds], ["done", 1, 1], k.g.notes);
  assert.equal(fs.readFileSync(k.doc, "utf8"), threeItems, "no box was opened");
  assert.deepEqual(k.told, [{ title: "Goal finished: The game", text: "The game is finished." }]);
  // It is somebody else who looks: told the claims and what was found, not the conversation before.
  const second = k.gemini.calls[6]!.messages.filter((m) => m.role === "user" || m.role === "assistant");
  assert.equal(second.length, 1);
  assert.match(second[0]!.text, /second look[\s\S]*1\. Pause menu[^\n]*no key handler reads P[^\n]*\n2\. Sound[^\n]*nothing plays it/);
  assert.doesNotMatch(second[0]!.text, /High scores/);

  // One of the two is there: only that one goes back, with what the second look saw.
  const half = await audited(() => [look(), done, look(), look(), look(), { reply: wrong }, look(), { reply: "FAIL: Sound - sound.js is never loaded (index.html:8)\nAUDIT: 1 failed of 2" }], 1);
  assert.equal(half.g.status, "active");
  assert.equal(fs.readFileSync(half.doc, "utf8"), "## Acceptance\n- [x] Pause menu\n- [ ] Sound\n- [x] High scores\n");
  assert.match(half.g.notes, /refuted 1 of your ticks[^\n]*never loaded \(index\.html:8\)[^\n]*What is not: leave the work as it is/);
  assert.deepEqual([...half.g.confirmed!].sort(), ["high scores", "pause menu"], "the other two are settled");
});

test("E-1578: a second look that looked at nothing, settled nothing or could not be made takes nothing away", async () => {
  const wrong = "FAIL: Pause menu - no key handler reads P\nAUDIT: 1 failed of 3";
  for (const [why, second] of [
    ["it looked at nothing", [{ reply: "AUDIT: 0 failed of 1" }]],
    ["it gave no verdict", [look(), { reply: "I think that is fine." }]],
    ["it names something else", [look(), { reply: "FAIL: Loading screen - none\nAUDIT: 1 failed of 1" }]],
    ["no model was free", limits],
  ] as Array<[string, FakeStep[]]>) {
    const k = await audited(() => [look(), done, look(), look(), look(), { reply: wrong }, ...second], 1);
    assert.deepEqual([k.g.status, k.g.audits, k.g.unproven], ["active", 1, [{ item: "Pause menu", found: "no key handler reads P" }]], `${why}: ${k.g.notes}`);
  }
  // A failure it counts and does not name is not cleared by the second look at the one it names.
  const unnamed = await audited(() => [look(), done, look(), look(), look(), { reply: "FAIL: Pause menu - no key handler reads P\nAUDIT: 2 failed of 3" }, look(), { reply: "AUDIT: 0 failed of 1" }], 1);
  assert.deepEqual([unnamed.g.status, unnamed.g.auditMisses, unnamed.g.confirmed ?? []], ["active", 1, []], unnamed.g.notes);
});

test("E-1578: a goal is not given up as long as each check leaves less open", async () => {
  const ten = Array.from({ length: 5 }, (_x, n) => `Part ${"abcde"[n]!.repeat(3)}`);
  const list = `## Acceptance\n${ten.map((t) => `- [x] ${t}\n`).join("")}`;
  const failing = (n: number, of: number) => audit(`${ten.slice(0, n).map((t) => `FAIL: ${t} - it is empty`).join("\n")}\nAUDIT: ${n} failed of ${of}`);
  const first = (doc: () => string): FakeStep[] => repaired(doc, list);
  const k = await audited((doc) => [...first(doc), ...failing(3, 5), ...repaired(doc, list), ...failing(2, 3), ...repaired(doc, list), ...failing(1, 2), ...repaired(doc, list), ...audit("AUDIT: 0 failed of 1")], 4);
  assert.deepEqual([k.g.status, k.g.audits], ["done", 4], k.g.notes);
  const stuck = await audited((doc) => [...first(doc), ...failing(2, 5), ...repaired(doc, list), ...failing(2, 2), ...repaired(doc, list), ...failing(2, 2), ...repaired(doc, list)], 4);
  assert.deepEqual([stuck.g.status, stuck.g.audits], ["blocked", 3], stuck.g.notes);
});

// ---------------------------------------------------------------- E-1702: a check may only speak about what is on the checklist

/** The checklist of the live goal, and what a small model answered that had been sent the last 5,000 of the check's 56,000 characters. */
const tracker = [
  "store.js: add, list and delete expenses kept in a JSON file; amounts are whole cents, never floats; bad input is refused with a clear message (verified: add/list/delete round-trip, bad input refused; delete works for ids from hand-edited files)",
  "report.js: totals per month and category, and a CSV export with correct quoting of commas, quotes and line breaks (verified: month/category totals and total; CSV round-trips via strict parser)",
  "cli.js: the commands add, list, delete, report and export, and help text for each (verified: all commands work; help text present for each command)",
  "Tests for each of the three modules that run with node --test and cover bad input, an empty file and a damaged JSON file (verified: node --test passes 49/49)",
  "README.md: how to start it, every command with an example and what it prints, and the file format",
  "sample-data.json: 30 realistic expenses over three months",
  "Every file is there, all tests pass when run, and every README example prints what the README says",
];
const invented = [
  "Implement a working expense tracker that logs income and expenses, allows categorization, and generates summary reports",
  "Support adding new expense entries with date, amount, category, and description",
  "Support viewing existing expense entries in a list",
  "Support editing or deleting expense entries",
  "Generate summary reports (totals per category, month-over-month trends)",
];

test("E-1702: a line of a verdict counts for the item it names, however a small model writes it, and a claim that is on no list counts for none", () => {
  const read = (name: string) => auditVerdict(`FAIL: ${name} - it is broken\nAUDIT: 1 failed of 7`, tracker)!;
  for (const [name, n] of [
    ["store.js", 1], ["README.md: how to start it, every command with an example and what it prints", 5], ["3. cli.js: the commands add, list, delete, report and export", 3], ["Item 4", 4], ["#6", 6], ["claim 2 (report.js)", 2],
    ["Tests for each module run with node --test and cover bad input, an empty file and damaged JSON", 4], ["Every README example prints what the README says", 7], ["sample-data.json has 30 realistic expenses over three months", 6],
  ] as const) assert.deepEqual(read(name), { failed: [{ item: tracker[n - 1], found: "it is broken" }], unnamed: 0, checked: 7 }, name);
  for (const name of invented) assert.deepEqual(read(name), { failed: [], unnamed: 1, strange: [name], checked: 7 }, name);
  assert.deepEqual(auditVerdict("FAIL: Pause menu - no key\nFAIL: 1. Pause menu - and nothing closes it\nAUDIT: 2 failed of 2", ["Pause menu", "Sound"]), { failed: [{ item: "Pause menu", found: "no key; and nothing closes it" }], unnamed: 0, checked: 2 }, "one item named twice is one item");
  assert.deepEqual(auditVerdict("FAIL: Soundtrack for each level - none\nAUDIT: 1 failed of 2", ["Sound", "Pause menu"])!.failed, [], "another word that begins the same is another thing");
  assert.deepEqual(auditVerdict("Failed: 2\nAUDIT: 2 failed of 7", tracker), { failed: [], unnamed: 2, checked: 7 }, "a count is no item number");
});

test("E-1702: what a check made up is no work for the goal; it is shown the list and asked again", async () => {
  // Live: the goal added incomes, their sum and a trend to a finished expense tracker, and three of its 30 sample expenses became incomes.
  const wrong = `${invented.map((i) => `FAIL: ${i} - none found`).join("\n")}\nAUDIT: 5 failed of 5`;
  const k = atItsEnd([look(), done, look(), look(), look(), { reply: wrong }, { reply: "AUDIT: 0 failed of 2" }]);
  fs.writeFileSync(k.doc, "## Acceptance\n- [x] Pause menu\n- [x] Sound\n");
  let g = await k.round();
  assert.deepEqual([g.status, g.rounds, g.audits ?? 0, g.auditMisses, g.unproven ?? []], ["active", 1, 0, 1, []], g.notes);
  assert.match(g.notes, /could not run to its end yet \([^)]*5 claims that are not on the checklist/);
  assert.equal(fs.readFileSync(k.doc, "utf8"), "## Acceptance\n- [x] Pause menu\n- [x] Sound\n");
  g = await k.round();
  const again = k.gemini.calls[6]!.messages.findLast((m) => m.role === "user")!.text;
  assert.match(again, /goes on now[\s\S]*\n1\. Pause menu\n2\. Sound\n/, "the newest message is the one that no small window shortens, so the list is in it");
  assert.match(again, /not on this list[^\n]*Support editing or deleting expense entries/);
  assert.deepEqual([g.status, g.rounds, g.audits], ["done", 1, 1], g.notes);
});

test("E-1702: the first check gets the list too, and a later one may name an item that was settled or the project's own tests", async () => {
  const three = await audited((doc) => [look(), done, ...audit("FAIL: Pause menu - no key handler reads P\nAUDIT: 1 failed of 3"), ...repaired(doc), ...audit("FAIL: Sound - silent since the repair\nFAIL: The project's own tests pass - 2 of 9 fail\nAUDIT: 2 failed of 1")], 2);
  assert.match(three.prompts[0]!, /\n1\. Pause menu\n2\. Sound\n3\. High scores\n/);
  assert.deepEqual(three.g.unproven!.map((u) => [u.item, u.found]), [["Sound", "silent since the repair"], ["The project's own tests pass", "2 of 9 fail"]], three.g.notes);
  assert.equal(fs.readFileSync(three.doc, "utf8"), "## Acceptance\n- [x] Pause menu\n- [ ] Sound\n- [x] High scores\n");
});

// ---------------------------------------------------------------- E-1764: words in quotation marks, looked up for the check

test("E-1764: a check is told which quoted words the goal really read, also from before a summary, and so is the second look", async () => {
  // Live: "Online 3.3% + 30¢" was on Square's page when the goal read it. Hours later the page gave the check only its menu, so two checks
  // in a row refuted "with the exact words of the page", and nothing the goal could do would have proved it.
  const page = (text: string, id: string) => [
    { role: "assistant" as const, text: "", toolCalls: [{ id, name: "fetch_url", input: { url: "https://squareup.com/us/en/pricing" } }] },
    { role: "tool" as const, text, toolCallId: id },
  ];
  const k = inProject((project) => [
    call("workspace_read", () => ({ workspace: project(), path: "notes/square.md" })), look(), look(),
    { reply: "FAIL: The export prints what the README says - the fee cannot be found\nAUDIT: 1 failed of 1" }, look(), { reply: "AUDIT: 0 failed of 1" },
  ]);
  k.ws.write("notes/square.md", "- \"Online 3.3% + 30¢\"\n- \"Free to use. Only pay when you process a payment.\"\n");
  k.ws.write("notes/wave.md", "- \"Create unlimited estimates, invoices, bills\"\n");
  k.ws.write("todo.md", "Say \"nothing that anybody ever read here\" twice.\n");
  const session = k.app.orchestrator.createSession();
  session.messages.push({ role: "user", text: "Read the pages." }, ...page("Create unlimited estimates, invoices, bills, and bookkeeping records", "p2"), { role: "assistant", text: "Read." });
  k.app.sessions.save(session);
  const archive = path.join(k.dataDir, "sessions", "archive");
  fs.mkdirSync(archive, { recursive: true });
  fs.writeFileSync(path.join(archive, `${session.id}-1798034875890.json`), JSON.stringify({ id: session.id, messages: page("Square\nOnline 3.3% + 30¢ per transaction", "p1") }));
  k.app.goals.update(k.id, { sessionId: session.id, objective: "A note for each tool, each with the exact words of the page in quotes" });
  const g = await k.round();
  assert.equal(g.status, "done", g.notes);
  const asked = k.gemini.calls.flatMap((c) => c.messages.filter((m) => m.role === "user").map((m) => m.text)), prompts = asked.filter((t) => t.startsWith("Independent audit"));
  // Whoever repairs is told too, and before the check: only what is not there.
  const work = asked.find((t) => t.startsWith("Background goal ["))!;
  assert.match(work, /nothing this goal has read says, looked up by IMPEX: notes\/square\.md: 1 of 2 found, not found: "Free to use\. Only pay when you process a payment\."/);
  assert.doesNotMatch(work, /wave\.md \(1\)/);
  const [first, second] = [prompts.find((t) => !/second look/.test(t))!, prompts.find((t) => /second look/.test(t))!];
  for (const t of [first, second]) {
    assert.match(t, /IMPEX looked up[^\n]*\n/);
    assert.match(t, /- found, all of them: notes\/wave\.md \(1\)/);
    assert.match(t, /- notes\/square\.md: 1 of 2 found, not found: "Free to use\. Only pay when you process a payment\."/);
    assert.match(t, /todo\.md: 0 of 1 found/);
  }
});

test("E-1764: a goal that asks for nobody's exact words has nothing looked up", async () => {
  const k = inProject((project) => [call("workspace_read", () => ({ workspace: project(), path: "tracker/README.md" })), look(), look(), { reply: "AUDIT: 0 failed of 1" }]);
  k.ws.write("notes.md", "He said \"nothing that anybody ever read here\".\n");
  await k.round();
  assert.doesNotMatch(k.gemini.calls.flatMap((c) => c.messages).filter((m) => m.role === "user").map((m) => m.text).join("\n"), /looked up/);
});

// ---------------------------------------------------------------- E-1797: a word for what holds

test("E-1797: a verdict has a line for every item, with a word for what holds; the lines count before the sum below them", () => {
  const items = ["Settings menu with volume", "Fullscreen toggle", "Export - CSV and PDF"];
  const read = (text: string) => auditVerdict(text, items);
  const clean = { failed: [], unnamed: 0, checked: 3 };
  assert.deepEqual(read("HOLDS: 1. Settings menu - settings.js:12\nFAIL: 2. Fullscreen - no key opens it\nHOLDS: 3. Export - CSV and PDF - export.js writes both\nAUDIT: 1 failed of 3"),
    { failed: [{ item: items[1], found: "no key opens it" }], unnamed: 0, checked: 3 });
  // Live the last line said "7 failed of 7" from habit. A sum is no fault: every item has its own word.
  assert.deepEqual(read("- **HOLDS:** 1 - settings.js:12\n- **HOLDS:** 2. Fullscreen toggle - F opens it\n- PASS: 3. Export - both are written\n\n**AUDIT: 3 failed of 3**"), clean);
  assert.deepEqual(read("HOLDS: 1. Settings menu\nHOLDS: 2. Fullscreen toggle\nHOLDS: 3. Export"), clean, "cut off before the last line: everything is said");
  assert.deepEqual(read("HOLDS: 1. Settings menu\nHOLDS: 2. Fullscreen toggle\nHOLDS: 3. Export\nFAIL: Loading screen - none\nAUDIT: 1 failed of 4"), { ...clean, checked: 4 }, "what is on no list is no fault beside a word for every item");
  assert.deepEqual(read("HOLDS: 1. Settings menu\nHOLDS: 2. Fullscreen toggle - F opens it\nHOLDS: 3. Export\nFAIL: 2. Fullscreen toggle - and nothing closes it\nAUDIT: 1 failed of 3")!.failed, [{ item: items[1], found: "and nothing closes it" }], "both words: it failed");
  // Not every item has its line: the sum counts as it did, and without one the check has said only so much.
  assert.deepEqual(read("HOLDS: 1. Settings menu\nAUDIT: 0 failed of 3"), clean);
  assert.deepEqual(read("HOLDS: 1. Settings menu\nAUDIT: 2 failed of 3"), { failed: [], unnamed: 2, checked: 3 });
  assert.deepEqual(read("HOLDS: 1. Settings menu - settings.js:12\nHOLDS: 2. Fullscreen"), { failed: [], unnamed: 0, checked: 2 });
  assert.equal(read("Passed: 44 tests\nIt holds: everything is there. OK: next I look at the export."), undefined, "prose is no verdict");
  // The number comes before words that several items begin with.
  assert.deepEqual(auditVerdict("FAIL: 2. Tests - exit 1\nAUDIT: 1 failed of 3", ["Tests for the store", "Tests for the commands", "Tests for the report"])!.failed, [{ item: "Tests for the commands", found: "exit 1" }]);
});

test("E-1797: every form of the check asks for a word on each item, and what an earlier check said is a question", () => {
  const [list, copy] = [["acceptance.md in the workspace w-copy1"], ["w-copy1"]], open = [{ item: "Pause menu", found: "no key handler reads P" }, { item: "Sound", found: "" }];
  const [first, later, second, onward] = [auditPrompt("The game", list, copy, open.map((o) => ({ ...o, found: "" })), false), auditPrompt("The game", list, copy, open, true), secondLookPrompt("The game", list, copy, open), auditGoesOn(open)];
  for (const p of [first, later, second, onward]) {
    assert.match(p, /one line for every (?:item|claim)[^\n]*\nHOLDS: <its number and first words> - <[^\n]*>\nFAIL: <its number and first words> - <[^\n]*>\nThen one last line[^\n]*AUDIT: <failed> failed of (?:<checked>|2)$/);
    assert.doesNotMatch(p, /none for/);
  }
  // Live: the third check gave back what the second had found, nearly word for word, though it had read the repaired files itself.
  assert.match(later, /1\. Pause menu \([^\n]*an earlier audit said[^\n]*"""no key handler reads P"""\)/);
  assert.match(later, /may be out of date[^\n]*not so[^\n]*the item holds/i);
  assert.doesNotMatch(first, /earlier audit/);
  assert.match(second, /what the checker found is not so[^\n]*the claim holds/i);
});

test("E-1797: a second look that finds every fault untrue ends the matter, whatever its sum says", async () => {
  // Live: it read every file, disproved all seven faults, and wrote "FAIL: <claim> - <why the finding is wrong>" seven times, because the
  // form had a word for a failure only. The finished goal went back to work and could then only end "needs you".
  const wrong = "FAIL: 1. Pause menu - no key handler reads P\nHOLDS: 2. Sound - sound.js:3\nHOLDS: 3. High scores - scores.js:20\nAUDIT: 1 failed of 3";
  const k = await audited(() => [look(), done, look(), look(), look(), { reply: wrong }, look(), { reply: "HOLDS: 1. Pause menu - what the checker found is not so: game.js:14 reads P\nAUDIT: 1 failed of 1" }], 1);
  assert.deepEqual([k.g.status, k.g.audits, k.g.rounds], ["done", 1, 1], k.g.notes);
  assert.equal(fs.readFileSync(k.doc, "utf8"), threeItems, "no box was opened");
});

// ---------------------------------------------------------------- E-1798: what he reads when the check and the work disagree

test("E-1798: what the final check still doubts is told him in plain words, a line for each point, cut where a word ends", async () => {
  // Live, the first words of "Goal needs you": "7 claim(s) the independent audit refuted were ticked again without a passing audit (Create
  // notes/<tool>.md for each of the six tools (Wave, Zoho: notes/zoho-invoice.md line 5 labels the India page a ...".
  const points = [
    ["Create notes/<tool>.md for each of the six tools (Wave, Zoho Invoice, Invoice Ninja, Square Invoices, Stripe Invoicing, PayPal invoicing)", "notes/zoho-invoice.md line 5 labels the India page a \"Second page checked\" and lines 22-25 place three limits of a login session in a section of their own, while the US page shows only \"Not stated\", so nothing under the US heading says how many hours a session lasts"],
    ["Create sources.md with every address opened and what came back", "the India page is not in it"],
    ["Write \"not stated\" where a page does not say it", ""], ["Create data.csv with one row per tool", "line 8 is empty"], ["Create report.md", "one row only"], ["Check that every file exists", "nothing did"],
  ].map(([item, found]) => ({ item: item!, found: found! }));
  const k = atItsEnd([look(), done], { disputes: 3, unproven: points });
  let g = await k.round();
  assert.equal(g.status, "blocked", g.notes);
  assert.equal(k.told[0]!.title, "Goal needs you: The game");
  const [first, ...rest] = k.told[0]!.text.split("\n\n"), lines = first!.split("\n");
  assert.equal(lines[0], "The work is finished, but my final check doubted 6 points of it and has not cleared them since. Please look at them yourself:");
  assert.deepEqual(lines.slice(2), ["- Create sources.md with every address opened and what came back: the India page is not in it", "- Write \"not stated\" where a page does not say it", "- Create data.csv with one row per tool: line 8 is empty", "- and 2 more"]);
  const cut = /^- (.+)…: (.+)…$/.exec(lines[1]!)!;
  for (const [n, whole] of [points[0]!.item, points[0]!.found].entries()) assert.ok(cut[n + 1]!.length > 60 && whole.startsWith(cut[n + 1]!) && /\s/.test(whole[cut[n + 1]!.length]!), cut[n + 1]);
  assert.match(rest.join("\n\n"), /^The game is finished\.[\s\S]*Say "resume goal /);
  assert.doesNotMatch(k.told[0]!.text, /claim|audit|refuted|ticked/);
  // The list of goals has one line for it, and words of the checklist ("session", "hours") do not make it a goal that ran out of its allowance.
  assert.match(g.needs!, /^The work is finished, but my final check doubted 6 points of it and has not cleared them since: Create notes[^\n]*; and 2 more$/);
  assert.equal(missionState(g, { now: Date.now() }).state, "waiting_for_authorization");
  const one = atItsEnd([look(), done], { disputes: 3, unproven: [{ item: "Pause menu", found: "P opens it and nothing closes it" }] });
  g = await one.round();
  assert.match(one.told[0]!.text, /^The work is finished, but my final check doubted 1 point of it and has not cleared it since\. Please look at it yourself:\n- Pause menu: P opens it and nothing closes it\n\n/);
});

test("E-2149: the report of an accepted goal does not begin with the steps of its last session; an unchecked one keeps them", async () => {
  // Live, 2026-12-25: "...e (path coffee-course/tmp/audit4.cjs): done - workspace_write (path ...): done", then the report.
  const steps = [{ tool: "workspace_write", ok: true, input: { path: "tmp/audit4.cjs" }, output: "ok", risk: "reversible" as const }] as never;
  const reply = recordFirst("The game is finished: open index.html.", taskEvidence(steps, "The game is finished: open index.html."), steps, "tiny-4").text;
  assert.match(reply, /^What IMPEX's record of this task shows:\n- workspace_write/);
  const clean = withoutAccount(reply);
  assert.match(clean, /^The game is finished: open index\.html\.\s+\(Answered by a small model \(tiny-4\)/);
  assert.equal(withoutAccount("The game is finished."), "The game is finished.");
  // Only the list of steps goes: what the record says against the reply stays, ahead of it (E-2152).
  const site = (tool: string, ok: boolean, output: string) => ({ tool, ok, input: { workspace: "w-abcdefghijkl", dir: "site" }, output, risk: "reversible" as const });
  const failed = [site("site_build", true, "Built 5 pages"), site("site_check", false, "Result: FAIL (0 blocker, 1 major, 2 minor, 4 info). Tested in headless Chrome at mobile 360")] as never;
  for (const [text, led] of [
    ["Your site is a beauty.", /^IMPEX's record of this task: the last site_check failed \(0 blocker, 1 major\)\. Where the reply below says otherwise, this counts\.\n\nYour site is a beauty\.\s+\(Answered by a small model/],
    ["It has five pages. All checks passed.", /^IMPEX's record of this task: the last site_check failed .*was taken out\.\n\nIt has five pages\.\s+\(Answered by a small model/],
  ] as const) {
    const whole = recordFirst(text, taskEvidence(failed, text), failed, "tiny-4").text;
    assert.match(whole, /^What IMPEX's record of this task shows:\n- site_build/);
    assert.match(withoutAccount(whole), led);
  }

  const said: FakeStep = { reply: `${reply}\nGOAL: done` };
  const good = atItsEnd([look(), said, ...passed]);
  assert.equal((await good.round()).status, "done");
  assert.doesNotMatch(good.told[0]!.text, /audit4|record of this task/);
  assert.match(good.told[0]!.text, /The game is finished: open index\.html/);
  const unchecked = atItsEnd([look(), said, ...limits], { auditMisses: MAX_AUDIT_MISSES - 1 });
  assert.equal((await unchecked.round()).status, "done");
  assert.match(unchecked.told[0]!.text, /audit4/);
});

test("E-2151: IMPEX's own line about free models is no part of the request: neither the work nor its check is told to prove it", async () => {
  // Live, 2026-12-25: "Use free models only" came on the checklist, "cannot be verified from the project artifacts", and the goal went back to work.
  const k = atItsEnd([look(), done, ...passed], { objective: `Build a small game. The start screen names the three levels.\n${FREE_ONLY}` });
  assert.equal((await k.round()).status, "done");
  const all = JSON.stringify(k.gemini.calls.map((c) => c.messages));
  assert.match(all, /start screen names the three levels/);
  assert.doesNotMatch(all, /free models only/i);
  assert.match(k.goal().objective, /\nUse free models only\.$/, "it stays with the goal, where IMPEX reads it");
});
