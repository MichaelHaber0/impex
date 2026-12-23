// E-1392 (website run on the owner's PC, 2026-12-22): `update_plan` accepted "site_check reports no blocker/major" and "package and
// deliver" as done after a failed check and five refused packages. A step that names a tool is not done while that tool's
// newest result on the same thing is a failure: it stays in progress, and the model is told why. The rest of the update counts,
// so a small model does not lose a turn, or send the same refused plan again and again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { StepRecord } from "../../src/brain/agent.ts";
import { failingTools } from "../../src/brain/evidence.ts";
import { applyPlanUpdate, type PlanEvidence } from "../../src/brain/plan.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const step = (title: string, status: string, note?: string) => ({ title, status, ...(note ? { note } : {}) });
const titles = ["Build the site", "site_check reports no blocker or major finding", "Package and deliver"];
const evidence = (failing: Array<[string, string]>): PlanEvidence => ({ okSteps: 9, openedAt: new Map(titles.map((t) => [t.toLowerCase(), 0])), failing: new Map(failing) });
const opened = (steps = titles) => {
  const r = applyPlanUpdate(undefined, { steps: steps.map((t, i) => step(t, i ? "pending" : "in_progress")) });
  assert.ok(r.ok);
  return r.plan;
};
const allDone = { steps: titles.map((t) => step(t, "done", "it worked")) };

test("E-1392: a step that names a tool stays open while that tool's newest result is a failure; the others are done", () => {
  const r = applyPlanUpdate(opened(), allDone, evidence([["site_check", "Result: FAIL (1 blocker, 2 major)"], ["site_package", "the last check of this site failed"]]));
  assert.ok(r.ok);
  assert.deepEqual(r.plan.steps.map((s) => s.status), ["done", "in_progress", "in_progress"]);
  assert.equal(r.plan.steps[1]!.note, undefined, "the model's claim is not kept as the step's evidence");
  assert.match(r.text, /Step 2 stays in progress: the newest result of site_check is a failure \(Result: FAIL \(1 blocker, 2 major\)\)/);
  assert.match(r.text, /Step 3 stays in progress: the newest result of site_package is a failure/);
  assert.match(r.text, /Plan updated \(1\/3 done\)/);
  assert.doesNotMatch(r.text, /All steps are finished/);
});

test("E-1392: the same update counts once the tool succeeded, and a step may always be given up with its reason", () => {
  const ok = applyPlanUpdate(opened(), allDone, evidence([]));
  assert.ok(ok.ok && ok.plan.steps.every((s) => s.status === "done"));
  const given = applyPlanUpdate(opened(), { steps: [step(titles[0]!, "done", "built"), step(titles[1]!, "failed", "two majors left"), step(titles[2]!, "skipped", "not finished")] }, evidence([["site_check", "x"], ["site_package", "y"]]));
  assert.ok(given.ok);
  assert.deepEqual(given.plan.steps.map((s) => s.status), ["done", "failed", "skipped"]);
});

test("E-1392: a step finished earlier is not opened again, and a step that waits for a held one is not done before it", () => {
  const first = applyPlanUpdate(opened(), { steps: [step(titles[0]!, "done", "built"), step(titles[1]!, "done", "PASS"), step(titles[2]!, "in_progress")] }, evidence([]));
  assert.ok(first.ok);
  const later = applyPlanUpdate(first.plan, allDone, evidence([["site_check", "Result: FAIL"]]));
  assert.ok(later.ok);
  assert.equal(later.plan.steps[1]!.status, "done", "it was checked and passed then; the failed check since is held against the task, not this step");
  const chain = applyPlanUpdate(undefined, { steps: [step("Run site_check", "in_progress"), { ...step("Tell him the address", "pending"), after: [1] }] });
  assert.ok(chain.ok);
  const both = applyPlanUpdate(chain.plan, { steps: [step("Run site_check", "done", "clean"), step("Tell him the address", "done", "told")] }, { okSteps: 5, openedAt: new Map(), failing: new Map([["site_check", "Result: FAIL"]]) });
  assert.equal(both.ok, false);
  assert.match(!both.ok ? both.error : "", /Step 2 cannot be done yet: it waits for step 1/);
});

const rec = (tool: string, ok: boolean, input: unknown, output: string): StepRecord => ({ tool, ok, input, output, latencyMs: 1, risk: "reversible" });
const WS = "w-aaaaaaaaaaaa";
const PASS = `Result: PASS (0 blocker, 0 major, 0 minor, 1 info)\nChecked: site/ in workspace ${WS}.\nMeasured in a real browser at 360, 768, 1280 and 1920 px. 4 pages.`;
const FAIL = `Result: FAIL (1 blocker, 0 major, 0 minor, 0 info)\nChecked: site/ in workspace ${WS}.`;

test("E-1392: which tools count as failing comes from the record alone", () => {
  const failing = (...steps: StepRecord[]) => [...failingTools(steps).keys()].sort();
  assert.deepEqual(failing(rec("site_check", false, {}, FAIL)), ["site_check"]);
  assert.deepEqual(failing(rec("site_check", false, {}, FAIL), rec("site_check", true, { workspace: WS }, PASS)), []);
  assert.deepEqual(failing(rec("site_check", true, { workspace: WS }, PASS), rec("site_check", false, {}, FAIL)), ["site_check"], "an earlier pass of the same site does not stand after a later failure");
  // A rebuild that was refused after a good build: what the step asked for (the change) is not there.
  assert.deepEqual(failing(rec("site_build", true, { spec: { name: "A" } }, `Built site/ in workspace ${WS}.`), rec("site_build", false, { workspace: WS, spec: { name: "B" } }, "Tool site_build failed: pages.0: unknown key. Nothing was written.")), ["site_build"]);
  // Two mails: one failed, the other went out. "Send it to B" has a result of its own.
  const mail = (to: string, ok: boolean): StepRecord => ({ ...rec("email_send", ok, { to, subject: "s", body: "b" }, ok ? "Sent." : "Tool email_send failed: the mailbox is full"), risk: "consequential" });
  assert.deepEqual(failing(mail("b@shop.test", true), mail("a@shop.test", false)), []);
  assert.deepEqual(failing(mail("a@shop.test", false)), ["email_send"]);
  assert.deepEqual(failing({ ...rec("fetch_url", false, { url: "https://a.test" }, "404"), risk: "read_only" }), [], "a page that could not be read is no unfinished work");
});

test("E-1392: in a task, a step marked done after its tool failed is still open in the record", async () => {
  const broken: Tool<any> = { name: "press_print", description: "Prints the page.", risk: "reversible", input: z.object({}).strict(), async run() { throw new Error("the printer is out of paper"); } };
  const other: Tool<any> = { name: "note_down", description: "Notes a line.", risk: "reversible", input: z.object({}).strict(), async run() { return "noted"; } };
  const call = (id: string, name: string, input: unknown = {}): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
  const plan = (id: string, status: string, note?: string) => call(id, "update_plan", { steps: [step("Note it down", note ? "done" : "in_progress", note), step("Run press_print", status, note)] });
  const t = testApp({ gemini: [plan("1", "pending"), call("2", "note_down"), call("3", "press_print"), plan("4", "done", "worked"), { reply: "Everything is printed." }, { reply: "Everything is printed." }], groq: [] }, {}, { extraTools: [broken, other] });
  const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "Note it down, then print it.", { approve: async () => true });
  assert.deepEqual(r.plan!.steps.map((s) => s.status), ["done", "in_progress"]);
  assert.notEqual(r.status, "done");
});
