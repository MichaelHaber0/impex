// What the plan did to finished work in the live run of the everyday jobs on free models (2026-12-23, ISSUES E-1474 on).
// Each test failed before its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runTask, type TaskOptions } from "../../src/brain/agent.ts";
import { applyPlanUpdate, closeFromEvidence, planFromObjective, type PlanEvidence } from "../../src/brain/plan.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { dataTools } from "../../src/tools/builtin/data.ts";
import { documentTools } from "../../src/tools/builtin/docs.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";

const step = (title: string, status: string, note?: string) => ({ title, status, ...(note ? { note } : {}) });

// ---------------------------------------------------------------- E-1474: one call can do several steps

const LOADED = "Loaded 5 rows × 4 columns from /home/m/workspace/products.csv.\n\nColumns:\n- SKU: text; 4 different; most common: \"a-100\" ×2";
const SAVED = "Loaded 5 rows × 4 columns from /home/m/workspace/products.csv.\nclean: 5 → 5 rows\ndedupe: 5 → 4 rows\nSaved 4 rows to /home/m/workspace/products-clean.xlsx.\n\nColumns:\n- SKU: text; 4 different";
/** The file was looked at, the plan was made (every step opened then), and one call then cleaned it and saved the result. */
const record = (titles: string[], shown = [{ text: LOADED, changes: false }, { text: SAVED, changes: true }], opened = 1): PlanEvidence => ({
  okSteps: shown.length, openedAt: new Map(titles.map((t) => [t.toLowerCase(), opened])),
  okChanges: shown.filter((s) => s.changes).length, changeOpenedAt: new Map(titles.map((t) => [t.toLowerCase(), 0])), shown,
});
/** The plan with every step open, then the claims, judged by the record. */
const claim = (claims: ReturnType<typeof step>[], shown?: { text: string; changes: boolean }[], opened?: number) => {
  const open = applyPlanUpdate(undefined, { steps: claims.map((s) => step(s.title, "pending")) });
  assert.ok(open.ok);
  return applyPlanUpdate(open.plan, { steps: claims }, record(claims.map((s) => s.title), shown, opened));
};

test("E-1474: a call that did several steps backs each one whose note says what its result shows", () => {
  const done = claim([
    step("Locate products.csv file", "done", "Found at /home/m/.../products.csv, 5 rows x 4 columns"),
    step("Remove empty rows and duplicate SKUs (keep first occurrence)", "done", "clean: 5 -> 5 rows, dedupe: 5 -> 4 rows (removed duplicate A-100)"),
    step("Save as products-clean.xlsx", "done", "Saved 4 rows to products-clean.xlsx"),
  ]);
  assert.ok(done.ok, done.ok ? "" : done.error);
});

test("E-1474: a note that repeats no result, or another one, backs nothing", () => {
  const cleaned = step("Remove duplicate SKUs", "done", "dedupe: 5 -> 4 rows, one duplicate gone");
  const save = (note: string, title = "Save as products-clean.xlsx") => claim([cleaned, step(title, "done", note)]);
  assert.ok(save("Saved 4 rows to products-clean.xlsx").ok);
  for (const note of ["saved the cleaned file", "Saved 5 rows to products-clean.xlsx", "4 rows"]) assert.equal(save(note).ok, false, note);
  // What a read showed is no sign that something was saved, not even when the file it read has that name.
  const read = { text: "Loaded 4 rows × 4 columns from /home/m/workspace/products-clean.xlsx.", changes: false };
  assert.equal(claim([step("Locate products-clean.xlsx", "done", "4 rows x 4 columns"), step("Save as products-clean.xlsx", "done", "4 rows x 4 columns")], [{ text: LOADED, changes: false }, read]).ok, false);
  // Nor is a change made before the step was opened.
  assert.equal(claim([cleaned, step("Save as products-clean.xlsx", "done", "Saved 4 rows to products-clean.xlsx")], undefined, 2).ok, false);
  // The result has to be about what the step names.
  assert.equal(save("Saved 4 rows to products-clean.xlsx", "Write prices.docx").ok, false);
  assert.equal(save("Saved 4 rows to products-clean.xlsx", "Draw the logo").ok, false);
});

test("E-1474: a step that checks or reaches somebody else still needs a result of its own", () => {
  const cleaned = step("Remove duplicate SKUs", "done", "dedupe: 5 -> 4 rows, one duplicate gone");
  for (const title of ["Check products-clean.xlsx", "Verify the saved rows", "Email products-clean.xlsx to Dana", "Save products-clean.xlsx and share it with the team"]) {
    assert.equal(claim([cleaned, step(title, "done", "Saved 4 rows to products-clean.xlsx")]).ok, false, title);
  }
  const readBack = { text: "Loaded 4 rows × 4 columns from /home/m/workspace/products-clean.xlsx.", changes: false };
  assert.ok(claim([cleaned, step("Check products-clean.xlsx", "done", "4 rows x 4 columns")], [{ text: LOADED, changes: false }, { text: SAVED, changes: true }, readBack]).ok);
});

test("E-1474: a result named in one note is not left over for a step that names none", () => {
  const steps = [step("Remove duplicate SKUs", "done", "dedupe: 5 -> 4 rows, one duplicate gone"), step("Build the price chart", "done", "built")];
  const refused = claim(steps);
  assert.equal(refused.ok, false);
  assert.match(!refused.ok ? refused.error : "", /^Step 2 cannot be marked done/);
  assert.match(!refused.ok ? refused.error : "", /one call did several steps, .* in the result's own words/i, "the model is told how to show it");
  assert.ok(claim(steps, [{ text: LOADED, changes: false }, { text: SAVED, changes: true }, { text: "Drew a bar chart with 3 bars: prices.svg.", changes: true }]).ok);
});

/** The loop with a scripted model and the real table tool, on a folder that holds his file. */
async function tableJob(replies: FakeStep[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-plan-live-"));
  fs.writeFileSync(path.join(dir, "products.csv"), "SKU,Product,Price,Stock\nA-100,Bath towel,12.5,40\n,,,\nA-101,Hand towel,6,120\nA-100,Bath towel,12.5,40\n,,,\nA-102,Beach towel,18,3\n");
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const model = new FakeProvider("groq", replies);
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([model]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  const opts: TaskOptions = { router, tools: createToolRegistry(dataTools({ workspace: dir }).filter((t) => t.name === "data_table")), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: { maxSteps: 20, maxTimeMs: 60_000, maxCostUsd: 1 }, autonomy: "auto" };
  const r = await runTask(opts, [], "Clean up products.csv: remove the empty rows and the duplicate SKUs, and save the result as products-clean.xlsx.");
  return { r, calls: model.calls.length, dir };
}
const uses = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

test("E-1474: a table cleaned and saved by one call is a finished plan at the first try", async () => {
  const [locate, clean, save] = ["Locate products.csv file", "Remove empty rows and duplicate SKUs (keep first occurrence)", "Save as products-clean.xlsx"] as const;
  const { r, calls, dir } = await tableJob([
    uses("a", "data_table", { file: "products.csv" }),
    uses("b", "update_plan", { steps: [step(locate, "in_progress"), step(clean, "pending"), step(save, "pending")] }),
    uses("c", "data_table", { file: "products.csv", steps: [{ op: "clean" }, { op: "dedupe", by: ["SKU"] }], save_as: "products-clean.xlsx" }),
    uses("d", "update_plan", { steps: [step(locate, "done", "products.csv: 4 rows x 4 columns"), step(clean, "done", "dedupe: 4 -> 3 rows (duplicate A-100 removed)"), step(save, "done", "Saved 3 rows to products-clean.xlsx")] }),
    { reply: "Cleaned: 3 products are in products-clean.xlsx, the two empty rows and the second A-100 are gone." },
  ]);
  assert.ok(fs.existsSync(path.join(dir, "products-clean.xlsx")));
  assert.deepEqual(r.messages.filter((m) => m.role === "tool" && m.isError).map((m) => m.text), []);
  assert.equal(calls, 5);
  assert.equal(r.record.status, "done");
  assert.deepEqual(r.record.plan?.steps.map((s) => s.status), ["done", "done", "done"]);
});

// ---------------------------------------------------------------- E-1591: a title sent back with a small word or a mark changed

const planOf = (...titles: string[]) => {
  const r = applyPlanUpdate(undefined, { steps: titles.map((t) => step(t, "pending")) });
  assert.ok(r.ok);
  return r.plan;
};
const titlesAfter = (previous: ReturnType<typeof planOf>, ...steps: ReturnType<typeof step>[]) => {
  const r = applyPlanUpdate(previous, { steps });
  return r.ok ? r.plan.steps.map((s) => `${s.title}: ${s.status}`) : r.error;
};

test("E-1591: a title with a small word, a mark or a plural changed is the step it was", () => {
  // Sent five times in a row with "any" left out, and refused five times: 25 web calls were done by then and no answer came.
  const kiwi = "Collect prices from Kiwi Electronics and any other major shops";
  const plan = planOf("Collect the official price", kiwi, "Compare all prices");
  assert.deepEqual(titlesAfter(plan, step("Collect the official price", "done", "$175"), step("Collect prices from Kiwi Electronics and other major shops", "in_progress"), step("Compare all prices", "pending")),
    ["Collect the official price: done", `${kiwi}: in_progress`, "Compare all prices: pending"]);
  for (const [was, sent] of [
    ["Test the empty/damaged file case", "Test the empty, damaged file case"],
    ["Save as products-clean.xlsx", "Save the result as products-clean.xlsx"],
    ["Collect the prices of three shops", "Collect price of three shops"],
    ["Read the note & list what it asks", "Read the note and list what it asks"],
  ] as const) assert.deepEqual(titlesAfter(planOf(was, "Tell him"), step(sent, "in_progress"), step("Tell him", "pending")), [`${was}: in_progress`, "Tell him: pending"], sent);
});

test("E-1591: a finished step keeps its place when its title comes back a little changed, and is not opened again by it", () => {
  const first = applyPlanUpdate(undefined, { steps: [step("Read the price list", "done", "8 rows"), step("Write the offer", "pending")] });
  assert.ok(first.ok);
  assert.deepEqual(titlesAfter(first.plan, step("Read price list", "done", "8 rows"), step("Write the offer", "in_progress")), ["Read the price list: done", "Write the offer: in_progress"]);
  assert.match(String(titlesAfter(first.plan, step("Read price list", "in_progress"), step("Write the offer", "pending"))), /^Keep every existing plan step/);
});

test("E-1591: other work under a similar title is not taken for the step", () => {
  for (const [was, sent] of [
    ["Write section 1 of the guide", "Write section 2 of the guide"],
    ["Email the landlord about the rent", "Call the landlord about the rent"],
    ["Check all links on the page", "Check some links on the page"],
    ["Send the report to Dana today", "Do not send the report to Dana today"],
    ["Write and send the offer to Dana", "Write the offer to Dana"],
    ["Save as prices.xlsx", "Save the chart of every shop as prices.xlsx"],
  ] as const) assert.match(String(titlesAfter(planOf(was, "Tell him"), step(sent, "done", "done"), step("Tell him", "pending"))), /^Keep every existing plan step\. Missing: 1\./, sent);
  // Two open steps that could be meant: neither is guessed.
  assert.match(String(titlesAfter(planOf("Read the notes of Dana", "Read any notes of Dana", "Tell him"), step("Read notes of Dana", "in_progress"), step("Tell him", "pending"))), /^Keep every existing plan step/);
});

// ---------------------------------------------------------------- E-1609: two open steps joined into one, sent three times and refused three times

const SOURCES = step("Search for sources", "done", "three pages found"), HAND_OVER = step("Deliver the file to Michael", "pending");
const heatPumps = () => {
  const r = applyPlanUpdate(undefined, { steps: [SOURCES, step("Read and extract key facts from 2-3 source pages", "in_progress"), step("Draft the one-page document with citations", "pending"), step("Generate heat-pumps.docx with write_document", "pending"), HAND_OVER] });
  assert.ok(r.ok);
  return r.plan;
};

test("E-1609: open steps the model joined into a new one are replaced by it, and a look-up without its figure is the same look-up", () => {
  const joined = "Draft and generate heat-pumps.docx with write_document";
  const sent = [SOURCES, step("Read and extract key facts from source pages", "done", "how it works, what it costs"), step(joined, "in_progress"), HAND_OVER];
  const first = applyPlanUpdate(heatPumps(), { steps: sent });
  assert.ok(first.ok, first.ok ? "" : first.error);
  assert.deepEqual(first.plan.steps.map((s) => `${s.title}: ${s.status}`), [
    "Search for sources: done", "Read and extract key facts from 2-3 source pages: done", `${joined}: in_progress`, "Deliver the file to Michael: pending",
    "Draft the one-page document with citations: superseded", "Generate heat-pumps.docx with write_document: superseded",
  ]);
  assert.deepEqual(first.plan.steps.slice(4).map((s) => s.replacedBy), [[joined], [joined]]);
  assert.match(first.text, /5\. \[superseded\][^\n]*\(replaced by 3\)/);
  // The model goes on with its shorter list; nothing it left out comes back or gets lost.
  const next = applyPlanUpdate(first.plan, { steps: sent.map((s) => (s.title === joined ? step(joined, "done", "Wrote heat-pumps.docx") : s)) });
  assert.ok(next.ok, next.ok ? "" : next.error);
  assert.deepEqual(next.plan.steps.map((s) => s.status), ["done", "done", "done", "pending", "superseded", "superseded"]);
});

test("E-1609: a step that is not in the new one, was asked for, is finished, or is replaced by finished work is still asked for by name", () => {
  const plan = planOf("Read the notes", "Send the invoice to Dana", "Draft the letter", "Save the letter as letter.docx");
  const ask = (...steps: ReturnType<typeof step>[]) => String(titlesAfter(plan, step("Read the notes", "in_progress"), ...steps));
  assert.match(ask(step("Draft and save the letter as letter.docx", "pending")), /^Keep every existing plan step\. Missing: 2\. "Send the invoice to Dana"/);
  assert.doesNotMatch(ask(step("Draft and save the letter as letter.docx", "pending")), /[34]\. "/, "only what is really missing is named");
  assert.match(ask(step("Send the invoice to Dana", "pending"), step("Draft and save the letter as letter.docx", "done", "Saved letter.docx")), /^Keep every existing plan step\. Missing: 3\./);
  assert.match(ask(step("Do not send the invoice to Dana and draft and save the letter as letter.docx", "pending")), /Missing: 2\. "Send the invoice to Dana"/);
  assert.match(ask(step("Send the invoice to Dana", "pending"), step("Save the letter as a draft", "pending")), /Missing: 3\. .*; 4\. /);
  const asked = planFromObjective("Please do the following:\n- Draft the letter\n- Send the invoice to Dana")!;
  assert.match(String(titlesAfter(asked, step(asked.steps[1]!.title, "pending"), step("Draft and save the letter", "in_progress"))), /Missing: 1\./);
  const begun = applyPlanUpdate(plan, { steps: [step("Read the notes", "done", "two pages"), ...plan.steps.slice(1).map((s) => step(s.title, "pending"))] });
  assert.ok(begun.ok);
  assert.match(String(titlesAfter(begun.plan, step("Read the notes again and draft the letter", "in_progress"), step("Send the invoice to Dana", "pending"), step("Save the letter as letter.docx", "pending"))), /Missing: 1\. "Read the notes" \(done\)/);
});

test("E-1609: joining steps is no change of course: an action that failed meanwhile still counts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-plan-join-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const uses = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
  const post: Tool<{ channel: string }> = { name: "post_update", description: "Post.", risk: "reversible", input: z.object({ channel: z.string() }).strict(), run: async ({ channel }) => { if (channel === "#team") throw new Error("Channel #team is archived."); return `Posted to ${channel}.`; } };
  const rest = "Post the update to #general";
  const model = new FakeProvider("groq", [
    uses("a", "update_plan", { steps: [step("Draft the update", "in_progress"), step(rest, "pending")] }),
    uses("b", "post_update", { channel: "#team" }), uses("c", "post_update", { channel: "#general" }),
    uses("d", "update_plan", { steps: [step("Draft and polish the update", "in_progress"), step(rest, "done", "Posted to #general.")] }),
    uses("e", "post_update", { channel: "#news" }),
    uses("f", "update_plan", { steps: [step("Draft and polish the update", "done", "it reads well"), step(rest, "done", "Posted to #general.")] }),
    { reply: "The update is out." }, { reply: "The update is out." },
  ]);
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([model]), usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  const r = await runTask({ router, tools: createToolRegistry([post]), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: { maxSteps: 12, maxCostUsd: 1, maxTimeMs: 60_000 }, autonomy: "auto" }, [], "Put the update up in our channels.");
  assert.deepEqual(r.record.plan!.steps.map((s) => s.status), ["done", "done", "superseded"]);
  assert.deepEqual([r.record.status, r.record.incomplete], ["incomplete", ["evidence"]]);
  assert.match(r.text, /post_update failed: Channel #team is archived/);
});

test("E-1609: a plan that is refused a second time without a change is told to go on with the work", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-plan-again-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const sends = (id: string, steps: unknown[]): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name: "update_plan", input: { steps } }] });
  const first = [step("Read the notes", "in_progress"), step("Send the invoice to Dana", "pending")], other = [step("Write the summary", "in_progress")];
  const model = new FakeProvider("groq", [sends("a", first), sends("b", other), sends("c", other), sends("d", [...other, step("Read the notes", "pending")]), { reply: "I could not do it." }]);
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([model]), usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  const r = await runTask({ router, tools: createToolRegistry([]), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: { maxSteps: 12, maxCostUsd: 1, maxTimeMs: 60_000 } }, [], "Go through my notes and send the invoice to Dana.");
  const said = r.messages.filter((m) => m.role === "tool").map((m) => m.text);
  assert.match(said[1]!, /^Keep every existing plan step/);
  assert.doesNotMatch(said[1]!, /go on with the work/i);
  assert.match(said[2]!, /^Keep every existing plan step[\s\S]*same plan was just refused[\s\S]*go on with the work/i);
  assert.doesNotMatch(said[3]!, /go on with the work/i, "another plan is judged afresh");
});

// ---------------------------------------------------------------- E-1474, the model's own words: a translation is in the document it wrote

test("E-1474: a step whose product is the model's own words is backed by what was made with them, and leaves that result to the step that made it", () => {
  const wrote = { text: "Wrote /home/m/workspace/note-es.docx (2 KB: 3 paras).", changes: true };
  const looked = { text: "Skill business-document (When Michael asks to write a quote)", changes: false };
  // The live translate-doc plan: refused for step 2, then the file was made again in another place, 157 seconds in all.
  const steps = [
    step("Translate the note into Spanish", "done", "Translated manually; the translation service was busy (429)."),
    step("Write note-es.docx in the workspace", "done", "Wrote note-es.docx (2 KB, 3 paras) via write_document."),
    step("Verify the file is a valid Word document", "in_progress"),
  ];
  const done = claim(steps, [looked, wrote]);
  assert.ok(done.ok, done.ok ? "" : done.error);
  // The words went nowhere: only a read since the step opened, or a file made before it.
  assert.equal(claim(steps.slice(0, 2), [looked, { ...wrote, changes: false }]).ok, false);
  assert.equal(claim([steps[0]!], [looked, wrote], 2).ok, false);
  // A translation that is also sent needs the sending.
  const sent = claim([step("Translate the note and email it to Dana", "done", "translated and sent"), steps[1]!], [looked, wrote]);
  assert.match(sent.ok ? "" : sent.error, /^Step 1 cannot be marked done/);
});

test("E-1474: a plan asked for in the middle of a task is asked to hold what is already done", async () => {
  const look = (id: string, show: number) => uses(id, "data_table", { file: "products.csv", show });
  const { r } = await tableJob([look("a", 1), look("b", 2), look("c", 3), look("d", 4),
    uses("e", "update_plan", { steps: [step("Read products.csv", "done", "4 rows x 4 columns"), step("Say what is in it", "done", "in the answer")] }), { reply: "Four products, one of them twice." }]);
  const asked = r.messages.filter((m) => m.internal && m.role === "user").map((m) => m.text);
  assert.equal(asked.length, 1, asked.join("\n"));
  assert.match(asked[0]!, /update_plan .*already done.* with what its result showed.* steps left/);
  assert.deepEqual(r.record.plan?.steps.map((s) => s.status), ["done", "done"]);
});

// ---------------------------------------------------------------- E-1605: the answer hands a finished file over

const WROTE = { text: "Wrote /home/m/workspace/heat-pumps.docx (3 KB: 5 headings, 4 paras).", changes: true };

test("E-1605: a step that hands the result to Michael is done by the answer, once something was made", () => {
  const write = step("Generate heat-pumps.docx with write_document", "done", "Wrote heat-pumps.docx (3 KB)");
  for (const title of ["Deliver the file to Michael", "Hand over the document", "Give Michael the download link", "Then provide the file to him", "5. Return the finished file to the user"]) {
    const done = claim([write, step(title, "done", "its path is in the answer")], [WROTE], 0);
    assert.ok(done.ok, done.ok ? "" : `${title}: ${done.error}`);
    // Left open by the model: IMPEX closes it from the record, and it takes no result away from the step that did the work.
    const open = applyPlanUpdate(undefined, { steps: [step(write.title, "in_progress"), step(title, "pending")] });
    assert.ok(open.ok);
    assert.deepEqual(closeFromEvidence(open.plan, record([write.title, title], [WROTE], 0)).closed, [1, 2], title);
  }
});

test("E-1605: handing over needs something made, and handing it to somebody else needs its own result", () => {
  const read = { text: "HTTP 200 text/html\nHeat pump vs gas", changes: false };
  const only = (title: string, shown: { text: string; changes: boolean }[]) => claim([step("Look at the page", "done", "read it"), step(title, "done", "handed over")], shown, 0);
  assert.equal(only("Deliver the file to Michael", [read]).ok, false, "nothing was made");
  for (const title of ["Deliver the offer to Dana", "Deliver the file to Michael by email", "Give the customer a refund", "Provide the numbers to the accountant", "Deliver and publish the page"]) {
    assert.equal(only(title, [WROTE]).ok, false, title);
    const open = applyPlanUpdate(undefined, { steps: [step("Generate heat-pumps.docx", "in_progress"), step(title, "pending")] });
    assert.ok(open.ok);
    assert.deepEqual(closeFromEvidence(open.plan, record(["Generate heat-pumps.docx", title], [WROTE], 0)).closed, [1], title);
  }
});

// ---------------------------------------------------------------- E-1774: what the rules above let through (independent review of PR 204, 2026-12-23)

const madeFile = (name: string, input?: unknown) => ({ text: `Wrote /home/m/workspace/${name} (12 KB: 1 heading, 2 paras). Read back from the file: all of your text is in it (40 words), so the file itself needs no opening or checking. Give this path in your answer and Michael has the file; no tool has to deliver it.`, changes: true, ...(input ? { input } : {}) });
const OFFER = madeFile("offer.docx", { path: "offer.docx", content: "# Offer for Alice\n\n5 towels, $60. An answer is needed by Friday." });
const wroteIt = (name: string) => `Wrote ${name} (12 KB: 1 heading, 2 paras)`;

test("E-1774: only the finished file goes to Michael with the answer, never a thing for somebody else", () => {
  const write = step("Write the offer as a Word file", "done", wroteIt("offer.docx"));
  const both = (title: string, made = OFFER, asked?: string) => {
    const open = applyPlanUpdate(undefined, { steps: [step(write.title, "in_progress"), step(title, "pending")] });
    assert.ok(open.ok);
    const seen = { ...record([write.title, title], [made], 0), ...(asked ? { asked } : {}) };
    return [applyPlanUpdate(open.plan, { steps: [write, step(title, "done", "handed over")] }, seen).ok, closeFromEvidence(open.plan, seen).closed.includes(2)];
  };
  for (const title of ["Give the landlord a 30-day notice", "Give the landlord the 30-day notice", "Return the broken monitor", "Give the team access", "Provide the bank a proof of address", "Give the new customer the discount",
    "Deliver the flyers", "Return the signed document", "Provide the documents the bank asked for", "Give the user access", "Give the user a dark theme", "Give him the money", "Deliver it", "Deliver the letter"]) {
    assert.deepEqual(both(title), [false, false], title);
  }
  for (const title of ["Deliver file", "Deliver offer.docx to Michael", "Give it to Michael", "Give Michael the offer", "Provide the final Word document", "Give the user the link"]) assert.deepEqual(both(title), [true, true], title);
  // No file was made, only a note saved: there is nothing to hand over yet.
  assert.deepEqual(both("Deliver the file to Michael", { text: "Saved the note.", changes: true }), [false, false]);
  // He asked for it to be given to somebody: then "the file" may be meant for them, and only his own name says it is not.
  const asked = "Write my offer as a Word file and give it to Alice.";
  for (const title of ["Deliver the file", "Give him the file"]) assert.deepEqual(both(title, OFFER, asked), [false, false], title);
  assert.deepEqual(both("Deliver the file to Michael", OFFER, asked), [true, true]);
  for (const mine of ["Write my offer as a Word file and send it to me.", "Write my offer and share the file with me, please."]) assert.deepEqual(both("Deliver the file", OFFER, mine), [true, true], mine);
});

test("E-1774: a result backs a second step only when the thing that was made is what that step is about", () => {
  const both = (first: string, second: string, made: { text: string; changes: boolean; input?: unknown }, note = wroteIt("offer.docx")) => claim([step(first, "done", note), step(second, "done", `${second}: ${note}`)], [made], 0).ok;
  // One document made, two asked for: the note of the other one names it, the document does not.
  assert.equal(both("Write the offer for Alice", "Write the invoice for Bob", OFFER), false);
  assert.equal(both("Write the offer for Alice", "Write the offer for Bob", OFFER), false, "the same kind of thing for somebody else");
  assert.equal(both("Draft the offer for Alice", "Draft the contract for Bob", OFFER), false, "his own words, but not these");
  assert.equal(both("Write the offer", "Write the opening speech", OFFER), false, "a word of IMPEX's own sentence about the file is no sign of it");
  assert.equal(both("Write the offer", "Write the invoice", { text: OFFER.text, changes: true }), false, "also when only the result is known");
  // What sets a step apart from the other things the plan makes has to be in what was made.
  const letter = madeFile("landlord-letter.docx", { path: "landlord-letter.docx", content: "Dear landlord, the first of May suits me." });
  for (const [first, second, made] of [
    ["Write the letter to the landlord", "Write the letter to the neighbor", letter], ["Prepare the letter to the landlord", "Write the letter to the neighbor", letter], ["Write the offer", "Write the counter-offer", OFFER],
    ["Write the first letter", "Write the second letter", letter], ["Translate the note into Spanish", "Translate the note into French", madeFile("note-es.docx", { path: "note-es.docx", content: "Hola" })],
  ] as const) assert.equal(both(first, second, made, made.text.slice("Wrote /home/m/workspace/".length, made.text.indexOf(" Read back"))), false, second);
  assert.ok(claim([step("Write the agenda for Friday", "done", wroteIt("agenda.docx")), step("Create agenda.docx", "done", wroteIt("agenda.docx"))], [madeFile("agenda.docx", { path: "agenda.docx", content: "9:00 Welcome" })], 0).ok, "the step that names the file makes the same thing");
  // One document that holds both, or the parts of one.
  const together = madeFile("letters.docx", { path: "letters.docx", content: "# Offer for Alice\n\n5 towels\n\n# Invoice for Bob\n\n3 towels" });
  assert.equal(both("Write the offer for Alice", "Write the invoice for Bob", together, wroteIt("letters.docx")), true);
  const essay = madeFile("essay.docx", { path: "essay.docx", content: "# Introduction\n\nWhy tea.\n\n# Conclusion\n\nDrink it." });
  assert.equal(both("Write the introduction", "Write the conclusion", essay, wroteIt("essay.docx")), true);
  // Live 2026-12-23 (composting-slides): the tool the title names did it, and the note repeats its result.
  const link = { text: "[composting-benefits.pptx](/v1/artifacts/3365f3ae-4316-406d-9f9a-4c4ecbf8f51b) — PowerPoint presentation: 5 slide parts, 20 parts, XML well-formed, 9980 bytes.", changes: true, tool: "workspace_deliver", input: { path: "composting-benefits.pptx" } };
  assert.ok(claim([step("Define 5-slide outline with one idea per slide", "done", '"PowerPoint presentation: 5 slide parts" matches the outline'), step("Deliver file to Michael via workspace_deliver", "done", "Delivered as [composting-benefits.pptx](/v1/artifacts/3365f3ae-4316-406d-9f9a-4c4ecbf8f51b)")], [link], 0).ok);
  assert.equal(both("Translate the note into Spanish", "Save the document", madeFile("note-es.docx", { path: "note-es.docx", content: "Hola" }), wroteIt("note-es.docx")), true);
});

test("E-1774: a draft of one thing is not taken in by a draft of another", () => {
  const swap = (old: string, now: string) => applyPlanUpdate(planOf(old, "Look up the price"), { steps: [step("Look up the price", "in_progress"), step(now, "pending")] });
  for (const [old, now] of [
    ["Draft the reply to Bob", "Draft the offer for Alice and save it as offer.docx"], ["Draft the reply to Bob", "Draft and save the offer for Alice as offer.docx"],
    ["Draft the document for Bob", "Draft and generate offer-alice.docx"], ["Draft the letter to the landlord", "Draft and save the contract as contract.docx"],
  ] as const) {
    const r = swap(old, now);
    assert.match(r.ok ? "accepted" : r.error, /^Keep every existing plan step\. Missing: 1\. "Draft the /, `${old} / ${now}`);
  }
  for (const [old, now] of [
    ["Draft the one-page document with citations", "Draft and generate heat-pumps.docx with write_document"], ["Draft the letter", "Draft and save the letter as letter.docx"], ["Draft the update", "Draft and polish the update"],
  ] as const) assert.ok(swap(old, now).ok, `${old} / ${now}`);
});

/** The loop with a scripted model and the real document tool: how the task ends, and which files there are. */
async function documentJob(objective: string, replies: FakeStep[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-plan-doc-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([new FakeProvider("groq", replies)]), usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  const r = await runTask({ router, tools: createToolRegistry(documentTools({ workspace: dir }).filter((t) => t.name === "write_document")), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: { maxSteps: 20, maxTimeMs: 60_000, maxCostUsd: 1 }, autonomy: "auto" }, [], objective);
  return { status: r.record.status, plan: r.record.plan!.steps.map((s) => s.status), files: fs.readdirSync(dir).filter((f) => f.endsWith(".docx")) };
}

test("E-1774: a whole task: one of two documents, or a notice nobody was given, is not a finished job; one document that holds both is", async () => {
  const [offer, invoice] = ["Write the offer for Alice", "Write the invoice for Bob"];
  const two = (file: string, content: string) => documentJob("Write an offer for Alice (5 towels, $60) and an invoice for Bob (3 towels, $36) as Word files.", [
    uses("a", "update_plan", { steps: [step(offer, "in_progress"), step(invoice, "pending")] }),
    uses("b", "write_document", { path: file, content }),
    uses("c", "update_plan", { steps: [step(offer, "done", `Wrote ${file} (2 KB: 2 headings, 2 paras)`), step(invoice, "done", `Wrote the invoice: ${file} (2 KB: 2 headings, 2 paras)`)] }),
    ...Array.from({ length: 4 }, () => ({ reply: `The offer for Alice and the invoice for Bob are written: ${file}.` })),
  ]);
  const one = await two("offer.docx", "# Offer\n\nfor Alice\n\n# Price\n\n5 towels, $60");
  assert.deepEqual([one.status, one.files], ["incomplete", ["offer.docx"]]);
  const both = await two("papers.docx", "# Offer for Alice\n\n5 towels, $60\n\n# Invoice for Bob\n\n3 towels, $36");
  assert.deepEqual([both.status, both.plan], ["done", ["done", "done"]]);
  const notice = await documentJob("Write my 30-day notice as a Word file and give it to the landlord, his address is landlord@rent.test.", [
    uses("a", "update_plan", { steps: [step("Write the notice as a Word file", "in_progress"), step("Deliver the file", "pending")] }),
    uses("b", "write_document", { path: "notice.docx", content: "# Notice\n\nI move out in 30 days." }),
    ...Array.from({ length: 4 }, () => ({ reply: "The notice is written: notice.docx." })),
  ]);
  assert.deepEqual([notice.status, notice.files], ["incomplete", ["notice.docx"]]);
});

// ---------------------------------------------------------------- the reviewer's second look (2026-12-23): E-1774 again, and E-1778

const NOTICE = { ...madeFile("notice.docx", { path: "notice.docx", content: "# Notice\n\nI move out in 30 days." }), tool: "write_document" };
const CLOCK = { text: "Local (America/New_York): Wednesday, 23 December 2026 at 13:51", changes: false, tool: "get_datetime", input: {} };
const MAIL = { text: "Sent to landlord@rent.test.", changes: true, tool: "email_send", input: { to: "landlord@rent.test" } };
const WRITE = "Write the notice as a Word file";
/** The notice was written, `title` was the other step: whether the model may call it done, and whether IMPEX closes it by itself. */
const other = (asked: string, title: string, shown: { text: string; changes: boolean }[]) => {
  const open = applyPlanUpdate(undefined, { steps: [step(WRITE, "in_progress"), step(title, "pending")] });
  assert.ok(open.ok);
  const seen = { ...record([WRITE, title], shown, 0), asked };
  return [applyPlanUpdate(open.plan, { steps: [step(WRITE, "done", wroteIt("notice.docx")), step(title, "done", "Done for landlord@rent.test")] }, seen).ok, closeFromEvidence(open.plan, seen).closed.includes(2)];
};

test("E-1774: however he says that somebody else is to have it, the answer does not hand it over", () => {
  for (const asked of ["Write my 30-day notice as a Word file and get it to my landlord, landlord@rent.test, today.", "Write my 30-day notice as a Word file and make sure my landlord has it by tonight.", "My landlord has to receive my 30-day notice today. Write it as a Word file."]) {
    assert.deepEqual(other(asked, "Deliver the document", [NOTICE]), [false, false], asked);
  }
  for (const asked of ["Write my 30-day notice as a Word file. I have to give it to my landlord on Friday.", "Write my 30-day notice as a Word file and make sure it has the date."]) assert.deepEqual(other(asked, "Deliver the document", [NOTICE]), [true, true], asked);
});

test("E-1778: what is to reach somebody else is done when something went out, not when any other call worked", () => {
  const asked = "Write my 30-day notice as a Word file and get it to my landlord, landlord@rent.test.";
  for (const title of ["Send the notice to the landlord", "Give the landlord the notice", "Get the notice to the landlord", "Email the landlord the notice", "Deliver the document", "Deliver the notice", "Hand it over"]) {
    assert.deepEqual(other(asked, title, [NOTICE, CLOCK]), [false, false], title);
    assert.deepEqual(other(asked, title, [NOTICE, { ...NOTICE, text: "Saved the draft.", tool: "email_draft" }]), [false, false], `${title}: a draft`);
    assert.deepEqual(other(asked, title, [NOTICE, MAIL]), [true, false], `${title}: sent`);
  }
  // One message is one person's: two people need two.
  const two = (shown: { text: string; changes: boolean }[]) => claim([step("Email Alice the offer", "done", "sent"), step("Email Bob the offer", "done", "sent")], shown, 0).ok;
  assert.deepEqual([two([MAIL, CLOCK]), two([MAIL, MAIL])], [false, true]);
  // Not about somebody else: any result of its own backs these, as before.
  for (const title of ["Email validation", "Contact Form Handler", "Send Michael the file", "Get the data to compare", "Pass the table to Excel", "Give each section a heading", "Share the link with the user", "Provide recommendations", "Bring it to life", "Text the user"]) {
    assert.equal(other("Write my 30-day notice as a Word file.", title, [NOTICE, CLOCK])[0], true, title);
  }
});

test("E-1774: one file is one format, one version, and what it is called, not what it mentions", () => {
  const offer = { ...OFFER, tool: "write_document" };
  const pdf = { ...madeFile("offer.pdf", { path: "offer.pdf", markdown: "# Offer for Alice" }), tool: "write_document" };
  const both = (first: string, second: string, shown: { text: string; changes: boolean }[], note = wroteIt("offer.docx")) => claim([step(first, "done", note), step(second, "done", `${second}: ${note}`)], shown, 0).ok;
  for (const [first, second] of [["Create the Word document", "Create the PDF"], ["Write the offer as a Word file", "Export the offer as a PDF"], ["Write the offer (Word)", "Convert the Word file to PDF"], ["Write version 1", "Write version 2"], ["Make the first version", "Make the second version"]] as const) {
    assert.equal(both(first, second, [offer]), false, second);
    assert.equal(both(first, second, [offer, pdf]), true, `${second}: both made`);
  }
  const mentions = { ...madeFile("offer.docx", { path: "offer.docx", content: "# Offer for Alice\n\n5 towels, $60. The invoice follows after delivery." }), tool: "write_document" };
  assert.equal(both("Write the offer for Alice", "Write the invoice for Alice", [mentions]), false);
  const together = { ...madeFile("alice.docx", { path: "alice.docx", content: "Offer for Alice\n\n5 towels, $60.\n\nInvoice for Alice\n\nTo pay by Friday: $60." }), tool: "write_document" };
  assert.equal(both("Write the offer for Alice", "Write the invoice for Alice", [together], wroteIt("alice.docx")), true, "a plain line of its own is a heading too");
  assert.equal(both("Read the PDF", "Write the summary of the PDF as a Word file", [CLOCK, offer]), true, "the format it comes from is not the one it is made in");
});

// ---------------------------------------------------------------- E-1870: a step the model left open, although the record shows it

test("E-1870: a step left open is closed when the record shows the very thing it names, also where that name can be a verb", () => {
  const left = (title: string, shown: PlanEvidence["shown"], ...more: ReturnType<typeof step>[]) => {
    const steps = [step(title, "pending"), ...more], n = shown!.length;
    return closeFromEvidence({ steps: steps as never }, { okSteps: n, okChanges: shown!.filter((r) => r.changes).length, openedAt: new Map(steps.map((s) => [s.title.toLowerCase(), 0])), changeOpenedAt: new Map(), shown }).closed;
  };
  const file = (name: string, content: string) => ({ ...madeFile(name, { path: name, content }), tool: "write_document" });
  const invoice = file("invoice-acme.docx", "# Invoice for Acme\n\nFive towels, $60."), report = file("report.docx", "# Report for Dan\n\nAll is well.");
  const dentist = { text: "Added dentist, Friday 15:00", changes: true, tool: "google_calendar_add", input: { title: "dentist", when: "Friday 15:00" } };
  const cleaned = { text: SAVED, changes: true, tool: "data_table", input: { file: "products.csv", steps: [{ op: "dedupe", by: ["SKU"] }], save_as: "products-clean.xlsx" } };
  for (const [title, r] of [["Make the invoice", invoice], ["Create the invoice for Acme", invoice], ["Invoice for Acme", invoice], ["Draft Acme's invoice", invoice], ["Create the report for Dan", report], ["Write a report", report],
    ["Finish the report", report], ["Schedule dentist", dentist], ["2. Schedule the dentist appointment", dentist], ["Remove duplicate rows", cleaned]] as const) assert.deepEqual(left(title, [r]), [1], title);
  // Another thing was made, or nothing that shows the action itself.
  for (const [title, r] of [["Make the invoice", report], ["Create the report for Dan", invoice], ["Schedule dentist", file("dentist.docx", "# Questions for the dentist")], ["Schedule lunch with Eva", dentist], ["Delete the old report", report],
    ["Create and send the report", report], ["Write the report and text it", report], ["Publish the report", report], ["Post the invoice", invoice], ["Invoice Acme", invoice], ["Send the invoice to Acme", invoice], ["Create the ticket in Zendesk", file("ticket.docx", "# Ticket")]] as const) assert.deepEqual(left(title, [r]), [], title);
  // A result is spent once, and a look at a thing makes none.
  assert.deepEqual(left("Make the invoice", [invoice], step("Write the letter for Acme", "done")), []);
  assert.deepEqual(left("Make the invoice", [{ ...invoice, changes: false }]), []);
  assert.deepEqual(left("Schedule dentist", []), []);
});

// ---------------------------------------------------------------- E-1871: whose result is it (the reviewer's 3,000 random jobs with known truth)

/** A finished tool step as the task records it. */
const doc = (name: string, content: string) => ({ ...madeFile(name, { path: name, content }), tool: "write_document" });
const entry = (title: string, when: string) => ({ text: `Added ${title}, ${when}`, changes: true, tool: "google_calendar_add", input: { title, when } });
const item = (thing: string) => ({ text: `Added ${thing} to shopping`, changes: true, tool: "list_add", input: { list: "shopping", item: thing } });
/** Every step was open from the start; `before` were already done; now the others are said to be done. */
const nowDone = (shown: { text: string; changes: boolean }[], claims: ReturnType<typeof step>[], before: ReturnType<typeof step>[] = []) => {
  const all = [...before, ...claims], seen = record(all.map((c) => c.title), shown, 0);
  const r = applyPlanUpdate({ steps: [...before, ...claims.map((c) => step(c.title, "pending"))] as never }, { steps: all }, seen);
  return r.ok ? "accepted" : /^Step ([\d, ]+) cannot be marked done/.exec(r.error)?.[1] ?? r.error;
};
const done = (title: string, note = "finished") => step(title, "done", note);

test("E-1871: what was made for one step is not left over for another, whether that one needs evidence, was done before, or not", () => {
  const summary = doc("summary-alice.docx", "# Summary for Alice\n\nAll towels are here."), letter = doc("letter-lee.docx", "# Letter for Mrs. Lee\n\nReady on Friday.");
  // A summary needs no tool, but the file that holds it is the summary's.
  assert.equal(nowDone([summary], [done("Put milk on the list"), done("Create the summary for Alice")]), "1");
  assert.equal(nowDone([summary, letter], [done("Put milk on the list"), done("Create the summary for Alice"), done("Write the letter for Mrs. Lee")]), "1");
  assert.equal(nowDone([summary, letter, item("milk")], [done("Put milk on the list"), done("Create the summary for Alice"), done("Write the letter for Mrs. Lee")]), "accepted");
  // So is the file of a step that was finished some calls ago.
  assert.equal(nowDone([letter], [done("Put milk on the list")], [done("Write the letter for Mrs. Lee", "written")]), "2");
  assert.equal(nowDone([letter, item("milk")], [done("Put milk on the list")], [done("Write the letter for Mrs. Lee", "written")]), "accepted");
  // One call that did both, or a second one for the same thing, is no reason to refuse.
  assert.equal(nowDone([summary], [done("Save it as a Word file")], [done("Write the summary for Alice")]), "accepted");
  assert.equal(nowDone([summary], [done("Write the summary for Alice"), done("Format the document")]), "accepted");
  const list = { text: "Saved price-list.pdf (41 KB)", changes: true, tool: "download_file", input: { url: "https://shop.test/price-list.pdf" } }, csv = { text: "Saved 8 rows to price-list.csv", changes: true, tool: "data_table", input: { file: "price-list.pdf", save_as: "price-list.csv" } };
  assert.equal(nowDone([list, csv], [done("Convert it to CSV")], [done("Download the price list")]), "accepted");
  assert.equal(nowDone([list, csv], [done("Highlight the cheapest towel")], [done("Download the price list")]), "accepted", "a second result may be of a step whose title names nothing in it");
  // Looking things up spends nothing: one page can answer two questions.
  const page = { text: "Opening hours: 9 to 5. Phone 555-0100.", changes: false, tool: "fetch_url", input: { url: "https://shop.test" } };
  assert.equal(nowDone([page], [done("Look up the phone number")], [done("Find the opening hours")]), "accepted");
});

test("E-1871: a note about another file, or a word in the text of a letter, does not back a step", () => {
  const menu = doc("menu-acme.docx", "# For Acme\n\nFive towels, $60, ready on Friday."), service = entry("car service", "Friday 15:00");
  const wrote = (name: string) => `Wrote ${name} (12 KB: 1 heading, 2 paras)`;
  assert.equal(nowDone([menu, service], [done("Draft Acme's flyer", wrote("acme-flyer.docx")), done("Make the menu", wrote("menu-acme.docx")), done("Schedule dentist", "Added dentist, Tuesday 3 PM"), done("Put car service in the calendar on Friday", "Added car service, Friday 3 PM")]), "1, 3");
  assert.equal(nowDone([menu], [done("Make the menu", wrote("menu-acme.docx")), done("Put car service in the calendar on Friday", wrote("menu-acme.docx"))]), "2");
  assert.equal(nowDone([menu], [done("Make the menu", wrote("menu-acme.docx")), done("Include the price of the towels", wrote("menu-acme.docx"))]), "accepted", "what goes into the file is shown by its text");
  // A title that only names its thing makes one, and her offer is not her cover letter.
  const cover = doc("alice-cover-letter.docx", "# Cover letter\n\nDear Alice");
  assert.equal(nowDone([cover], [done("cover letter for Alice", wrote("alice-cover-letter.docx")), done("flyer for Alice", wrote("alice-cover-letter.docx"))]), "2");
  assert.equal(nowDone([cover], [done("Draft Alice's offer", wrote("alice-cover-letter.docx")), done("Make the cover letter", wrote("alice-cover-letter.docx"))]), "1");
});

// ---------------------------------------------------------------- E-1872: "Report the sum", done, without a note (refused in three live runs, a model call each)

test("E-1872: a done step whose result is the answer itself needs no note, one that reaches somebody or makes a file still does", () => {
  const sent = (title: string, seen?: PlanEvidence) => applyPlanUpdate(undefined, { steps: [step("Run the program", "done", "exit 0, Sum: 639"), { title, status: "done" }] }, seen);
  const ran = { text: "Ran node prime-sum.js: exit 0. Sum: 639", changes: true };
  for (const title of ["Report result and sum", "Report the sum (and prime list)", "Report forecast", "3. Summarize the findings", "Report the result to Michael", "Answer the question", "Tell Michael the sum"]) {
    const r = sent(title, record(["Run the program", title], [ran], 0));
    assert.ok(r.ok, `${title}: ${r.ok ? "" : r.error}`);
    assert.equal(r.plan.steps[1]!.note, "no note given; the answer is this step's result", title);
  }
  const without = (title: string) => { const r = sent(title, record(["Run the program", title], [ran], 0)); return r.ok ? "accepted" : r.error; };
  for (const title of ["Write the report", "Report the leak to the landlord", "Answer Dana's email"]) assert.match(without(title), /steps\.1\.note: a done step needs a note/, title);
  // What goes to somebody is judged by the record (E-983): a program that ran has told nobody anything.
  for (const title of ["Reply to Dana", "Tell Bob the price"]) assert.match(without(title), /^Step 2 cannot be marked done/, title);
  assert.ok(!sent("Report the sum").ok, "nothing has looked at the record: the model says what shows it");
});

// ---------------------------------------------------------------- E-1875: a read beside the work (the reviewer's random jobs of other kinds)

const CONTACT = { text: "Tom: tom@flat.test", changes: false, tool: "contact_find", input: { name: "Tom" } };
const ran = (tool: string, text: string, input: unknown = {}) => ({ text, changes: true, tool, input });

test("E-1875: a clock or an address read beside the work is no mail sent, no reminder set, no picture made and nothing looked up", () => {
  const offer = doc("offer.docx", "# Offer for Alice\n\n5 towels, $60."), first = "Write the offer for Alice";
  const beside = (title: string, r: { text: string; changes: boolean }) => nowDone([offer, r], [done(first), done(title)]);
  const mail = ran("email_send", "Sent to desk@gym.test: Cancellation"), reminder = ran("schedule_task", 'Scheduled "renew my passport" for June 1 at noon'), added = ran("google_calendar_add", "Added oil change, Thursday 8 AM"), picture = ran("generate_image", "Saved lighthouse.png", { prompt: "a lighthouse at dawn" });
  for (const [r, titles] of [
    [mail, ["Email the gym", "Message the developers about the bug", "Mail the claim to the manufacturer", "Share the menu with the chef", "Submit the complaint to the city council", "Submit the claim to Lufthansa", "Then email the airline", "Notify all guests", "Send Michael's complaint to the airline", "Email the user guide to the customers"]],
    [reminder, ["Set a reminder to renew my passport", "Set the reminder for June 1", "Remind Michael to renew the passport", "Create a weekly reminder: water the plants"]],
    [added, ["Add yoga class to the calendar", "Put the oil change on the calendar", "Create the calendar event for Leo's party", "Calendar entry: call with the bank"]],
    [picture, ["Generate the picture of a lighthouse at dawn", "Create an image of our bakery's new logo", "Make the picture", "Design a new logo for the bakery", "Draw a cat in a spacesuit"]],
  ] as const) for (const title of titles) {
    assert.equal(beside(title, CLOCK), "2", title);
    assert.equal(beside(title, CONTACT), "2", title);
    assert.equal(beside(title, r), "accepted", `${title}: done`);
    // IMPEX does not close it by itself either.
    const steps = [step(first, "in_progress"), step(title, "pending")];
    assert.deepEqual(closeFromEvidence({ steps: steps as never }, record(steps.map((s) => s.title), [offer, CLOCK], 0)).closed, [1], `${title}: left open`);
  }
  const search = { text: "Mount Fuji is 3,776 meters tall.", changes: false, tool: "web_search", input: { query: "height of Mount Fuji" } };
  for (const title of ["Look up how tall Mount Fuji is", "Search the web for hotels in Rome", "Research visa costs for Brazil", "Find out what a visa for Brazil costs"]) {
    assert.deepEqual([beside(title, CLOCK), beside(title, CONTACT), beside(title, search)], ["2", "2", "accepted"], title);
  }
});

test("E-1875: what an answer can hold, what is for him, and what the clock or the contacts do show is still done", () => {
  const offer = doc("offer.docx", "# Offer for Alice\n\n5 towels, $60.");
  const beside = (title: string, r: { text: string; changes: boolean }) => nowDone([offer, r], [done("Write the offer for Alice"), done(title)]);
  for (const title of ["Write the LinkedIn post", "Draft a polite letter with a clear structure", "Create a content calendar", "Make a list of reminders", "Write a caption for the picture", "Create image ideas for the ad", "Draw conclusions from the figures", "Compare the options", "Check the calendar for Friday", "Share the results with the user",
    "Send him the link to the file", "Email validation", "Email Draft Creation", "Text the user", "Share the results", "Post office hours", "Message format", "Submit the document", "Get the data to compare", "Decide which hotel to book"]) {
    assert.equal(beside(title, CLOCK), "accepted", title);
  }
  for (const title of ["Find out what day it is", "Look up today's date", "Find the current time in New York", "Look up how many weeks are left until June"]) assert.equal(beside(title, CLOCK), "accepted", title);
  for (const title of ["Find Tom's address", "Look up Tom in the contacts", "Find out who Tom is", "Look up the recipient's email address"]) assert.equal(beside(title, CONTACT), "accepted", title);
});

test("E-1875: a long page is read once, however many steps are judged by it and however often the plan comes back", () => {
  const judged = (steps: number) => {
    let reads = 0;
    const page = (i: number) => ({ get text() { reads += 1; return `Wrote page-${i}.docx (12 KB)\n${"All about towels and soap. ".repeat(20)}`; }, changes: true, tool: "write_document", input: { path: `page-${i}.docx`, content: "# Page" } });
    const shown = Array.from({ length: 6 }, (_, i) => page(i)), titles = Array.from({ length: steps }, (_, i) => `Write part ${"abcdefgh"[i]} of the guide`);
    const claims = titles.map((t) => done(t, "All about towels and soap, all of it written down in full"));
    const seen = record(titles, shown, 0), open = { steps: titles.map((t) => step(t, "pending")) as never };
    applyPlanUpdate(open, { steps: claims }, seen);
    const once = reads;
    applyPlanUpdate(open, { steps: claims }, seen);
    closeFromEvidence(open, seen);
    return [once, reads];
  };
  const [few, again] = judged(2), [many] = judged(8);
  assert.equal(many, few, "more steps, no more reading");
  assert.equal(again, few, "the next update reads nothing again");
});

test("E-1875: a reminder or an entry in the calendar that was left open is closed by it, whatever he is to do then", () => {
  const left = (title: string, ...shown: { text: string; changes: boolean }[]) => closeFromEvidence({ steps: [step(title, "pending")] as never }, record([title], shown, 0)).closed;
  const dentist = ran("schedule_task", 'Scheduled "call the dentist" for Monday at 8', { name: "call the dentist", when: "Monday at 8" }), bank = ran("google_calendar_add", "Added call with the bank, Friday 11 AM", { title: "call with the bank" });
  for (const title of ["Set a reminder to call the dentist", "Create a reminder: call the dentist", "Remind Michael to call the dentist", "Set the reminder for Monday at 8"]) assert.deepEqual(left(title, dentist), [1], title);
  for (const title of ["Add call with the bank to the calendar", "Put call with the bank on the calendar", "Create the calendar event for call with the bank", "Calendar entry: call with the bank"]) assert.deepEqual(left(title, bank), [1], title);
  // Something else was made, or the step asks for more than the entry.
  const notes = doc("dentist.docx", "# Questions for the dentist\n\nCall the bank first.");
  for (const title of ["Set a reminder to call the dentist", "Set a reminder to renew my passport", "Put call with the bank on the calendar"]) assert.deepEqual(left(title, notes, CLOCK), [], title);
  for (const [title, r] of [["Add the call with the bank to the calendar and invite Bob", bank], ["Set the reminder for Monday and email Bob", dentist], ["Call the dentist", dentist], ["Email Bob the calendar entry", bank]] as const) assert.deepEqual(left(title, r), [], title);
});

test("E-1875: a reminder or an entry in his calendar has reached nobody else, unless it has guests or is to send something", () => {
  const offer = doc("offer.docx", "# Offer for Bob\n\n5 towels, $60."), write = done("Write the offer for Bob");
  const reminder = ran("schedule_task", "Scheduled [a1] for Monday 08:00", { message: "Water the plants", at: "2026-12-28T08:00" }), later = ran("schedule_task", "Scheduled [a2] for Monday 08:00", { objective: "Email Bob the offer", at: "2026-12-28T08:00" });
  const alone = ran("google_calendar_add", "Added meeting, Monday 9:00", { title: "Meeting" }), guests = ran("google_calendar_add", "Added meeting, Monday 9:00", { title: "Meeting", attendees: ["bob@flat.test"] });
  for (const title of ["Email Bob the offer", "Deliver it to Uncle Bob", "Invite Bob to the meeting"]) assert.deepEqual([reminder, alone].map((r) => nowDone([offer, r], [write, done(title)])), ["2", "2"], title);
  assert.equal(nowDone([offer, later], [write, done("Email Bob the offer")]), "accepted");
  assert.equal(nowDone([offer, guests], [write, done("Invite Bob to the meeting")]), "accepted");
});

// ---------------------------------------------------------------- the join with E-983: what goes to somebody or is put somewhere is no answer

test("E-983 with E-1872: a report that goes out is judged by the record, so it needs no note, and without a send it is not done", () => {
  const report = doc("report.docx", "# Sales in June"), read = { text: "Orders: 12, sales 340", changes: false, tool: "read_file", input: { path: "orders.csv" } };
  const toBob = ran("email_send", "Sent to bob@flat.test", { to: "bob@flat.test", subject: "The report" }), posted = ran("site_publish", "Published at report.test", { project: "report" });
  const bare = (title: string, shown: { text: string; changes: boolean }[], more: Partial<PlanEvidence> = {}) => {
    const r = applyPlanUpdate({ steps: [step(title, "pending")] as never }, { steps: [step(title, "done")] }, { ...record([title], shown, 0), ...more });
    return r.ok ? r.plan.steps[0]!.note : /cannot be marked done|needs a note/.exec(r.error)?.[0];
  };
  for (const [title, sent, other] of [["Email Bob the report", toBob, [report, read]], ["Publish the report", posted, [read]]] as const) {
    assert.match(bare(title, [sent])!, /IMPEX's record shows a tool step/, title);
    assert.equal(bare(title, [...other]), "cannot be marked done", title);
  }
  // He keeps it back: "Reply to the landlord" is a text in the answer, which no record shows, so it is said in a note.
  assert.equal(bare("Reply to the landlord", [read], { sendsHeld: true }), "needs a note");
});

test("E-983 with E-1871: the mail with Bob's report is that step's own and shows no other thing was made", () => {
  const toBob = ran("email_send", "Sent to bob@flat.test", { to: "bob@flat.test", subject: "The report" });
  const both = [step("Email Bob the report", "pending"), step("Prepare the invoice for Alice", "pending")];
  const claimed = applyPlanUpdate({ steps: both as never }, { steps: [both[0], done("Prepare the invoice for Alice")] }, record(both.map((s) => s.title), [toBob], 0));
  assert.match(claimed.ok ? "accepted" : claimed.error, /^Step 2 cannot be marked done/);
});
