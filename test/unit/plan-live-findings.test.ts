// What the plan did to finished work in the live run of the everyday jobs on free models (2026-12-23, ISSUES E-1474 on).
// Each test failed before its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runTask, type TaskOptions } from "../../src/brain/agent.ts";
import { applyPlanUpdate, type PlanEvidence } from "../../src/brain/plan.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { dataTools } from "../../src/tools/builtin/data.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";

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
