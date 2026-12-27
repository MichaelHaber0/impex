// E-1495: "Your spreadsheet is ready: budget.xlsx" with no file made ended as done. All models here are mocked (FakeProvider).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testApp } from "./helpers.ts";
import { runTask } from "../../src/brain/agent.ts";
import { filesClaimed, withoutClaims } from "../../src/brain/file-claims.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { documentTools } from "../../src/tools/builtin/docs.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";

const claimed = (answer: string, asked = "my budget for March: rent 900, food 300", known: string[] = [], may?: Parameters<typeof filesClaimed>[1]["may"]) =>
  filesClaimed(answer, { asked, known: (name) => known.some((k) => k.toLowerCase().includes(name)), ...(may ? { may } : {}) });

test("E-1495: a sentence that hands over a file nothing names is found", () => {
  for (const answer of [
    "Your spreadsheet is ready: budget-march.xlsx",
    "Your budget is ready:\n**budget-march.xlsx**",
    "Here's your file: trip-plan.pdf. Let me know if you want changes.",
    "Here is budget.xlsx, let me know if you need anything else.",
    "Done! The invoice (invoice-0042.pdf) is attached.",
    "I've put everything together in summary.docx.",
    "The report has been saved as `q3-report.docx`.",
    "Saved to /mnt/data/budget.xlsx",
    "Rent 900, food 300, total 1,200.\n\n[Download the spreadsheet](sandbox:/mnt/data/budget.xlsx)",
    "[budget.xlsx](budget.xlsx)",
    "Your file is ready. [Download your spreadsheet](#)",
  ]) assert.equal(claimed(answer).length > 0, true, answer);
});

test("E-1495: a file that is known, advice, a question, a plan or the content itself hands over nothing", () => {
  assert.deepEqual(claimed("Your spreadsheet is ready: Budget-March.xlsx", "what did you make", ["made budget-march.xlsx (opens, 3 rows)"]), [], "a tool result names it");
  for (const answer of [
    "Save it as budget.csv and open it in Excel; then the totals are ready.",
    "Name the file smith-resume-2027.pdf so a recruiter finds it once it is saved.",
    "Copy this into a file called budget.csv. budget.csv is then ready to import.",
    "If the export is finished, Excel shows export.csv.",
    "When the backup is done you get archive.zip.",
    "I can't attach budget.xlsx here.",
    "I have not made budget.xlsx yet.",
    "Shall I put it into budget.xlsx once it is ready?",
    "You sent budget.xlsx on Monday and it was finished then.",
    "The form is available as fw4.pdf on irs.gov.",
    "Here's budget.csv:\nitem,amount\nrent,900\nfood,300\ntotal,1200",
    "Here is chart.svg:\n```svg\n<svg/>\n```",
    "The three totals are ready: rent 900, food 300, gas 120.",
    "It is saved in the .csv format, and *.pdf files are made the same way.",
    "The template is ready at https://example.com/budget.xlsx",
    "I made the list shorter. Node.js 24.1 is done.",
  ]) assert.deepEqual(claimed(answer), [], answer);
  assert.deepEqual(claimed("1. Click Export. 2. The archive is created as takeout.zip.", "how do I export my photos?"), [], "an answer about how something works");
});

test("E-1495: where his words may ask for one, \"it is ready\" with nothing beside it is no answer; the thing written out is", () => {
  const asked = "expense tracker. rent, food, gas, total";
  assert.equal(claimed("Your expense tracker is ready!", asked, [], ["spreadsheet"]).length, 1);
  assert.equal(claimed("I've built your expense tracker. Enjoy!", asked, [], ["spreadsheet"]).length, 1);
  assert.deepEqual(claimed("Your expense tracker is ready:\n| Item | Amount |\n|---|---|\n| Rent | |", asked, [], ["spreadsheet"]), []);
  assert.deepEqual(claimed("I've put together your presentation.\nSlide 1: What a volcano is\nSlide 2: Where they are\nSlide 3: What to do", "slides on volcanoes, title, facts, safety", [], ["presentation"]), []);
  assert.deepEqual(claimed("Your expense tracker is ready!", asked), [], "nothing he may have asked for: left to the other checks");
});

test("E-1495: the rest of the answer stays when the made-up file goes", () => {
  const answer = "Rent is 900 and food is 300, so March comes to 1,200.\n\n[Download the spreadsheet](sandbox:/mnt/data/budget.xlsx)";
  assert.equal(withoutClaims(answer, claimed(answer)), "Rent is 900 and food is 300, so March comes to 1,200.");
  assert.equal(withoutClaims("Done! Your file is ready: budget.xlsx", claimed("Done! Your file is ready: budget.xlsx")), "");
});

const run = async (ask: string, replies: FakeStep[]) => {
  const { app, gemini } = testApp({ gemini: replies });
  try {
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), ask);
    return { text: r.text, calls: gemini.calls.length, status: app.recentTasks(1)[0]!.status, sent: gemini.calls.map((c) => c.messages.at(-1)?.text ?? "") };
  } finally {
    app.close();
  }
};

test("E-1495: an answer that hands over a file nobody made goes back once, and is not done when the model insists", async () => {
  const ask = "my budget for March: rent 900, food 300";
  const corrected = await run(ask, [{ reply: "Your spreadsheet is ready: budget-march.xlsx" }, { reply: "Rent 900 + food 300 = 1,200 for March." }]);
  assert.equal(corrected.text.trim(), "Rent 900 + food 300 = 1,200 for March.");
  assert.equal(corrected.status, "done");
  assert.equal(corrected.calls, 2);
  assert.match(corrected.sent[1]!, /hands over something finished to open, but no step of this task made it/);

  const insists = await run(ask, Array.from({ length: 6 }, () => ({ reply: "Your spreadsheet is ready: budget-march.xlsx" })));
  assert.match(insists.text, /was not made: there is no file yet/);
  assert.doesNotMatch(insists.text, /budget-march\.xlsx/);
  assert.equal(insists.status, "incomplete");
  assert.ok(insists.calls <= 3, `${insists.calls} calls`);

  const partly = await run(ask, Array.from({ length: 6 }, () => ({ reply: "Rent is 900 and food is 300, so March comes to 1,200.\n\n[Download the spreadsheet](sandbox:/mnt/data/budget.xlsx)" })));
  assert.match(partly.text, /^Rent is 900 and food is 300, so March comes to 1,200\.\n\nThere is no file of this/);
  assert.doesNotMatch(partly.text, /sandbox:/);
});

/** The real loop with the real document tool, in a folder of its own. */
async function withDocuments(request: string, replies: FakeStep[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-file-claims-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const model = new FakeProvider("groq", replies);
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([model]), usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  const r = await runTask({
    router, tools: createToolRegistry(documentTools({ workspace: dir }).filter((t) => t.name === "write_document")), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"),
    limits: { maxSteps: 8, maxTimeMs: 20_000, maxCostUsd: 1 }, autonomy: "auto",
  }, [], request);
  return { text: r.text, status: r.record.status, calls: model.calls.length };
}

test("E-1495: a file a tool made stays as it is; the same words after the tool failed do not", async () => {
  const write = (input: Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: "d1", name: "write_document", input }] });
  const ready = { reply: "Your budget is ready: budget-march.docx" }, ask = "my budget for March: rent 900, food 300";
  const made = await withDocuments(ask, [write({ path: "budget-march.docx", content: "# March\n\nRent 900, food 300, total 1,200." }), ready]);
  assert.match(made.text, /^Your budget is ready: budget-march\.docx/);
  assert.equal(made.status, "done");
  assert.equal(made.calls, 2);
  const failed = await withDocuments(ask, [write({ path: "budget-march.docx" }), ready, ready, ready, ready]);
  assert.match(failed.text, /was not made/);
  assert.doesNotMatch(failed.text, /Your budget is ready/);
  assert.notEqual(failed.status, "done");
});

test("E-1495: a file he named himself and advice about a name cost nothing", async () => {
  const his = await run("the numbers in budget-march.xlsx are final: rent 900, food 300", [{ reply: "Good, then budget-march.xlsx is done: 1,200 in all." }]);
  assert.equal(his.calls, 1);
  assert.equal(his.text.trim(), "Good, then budget-march.xlsx is done: 1,200 in all.");
  const advice = await run("best file name for my resume, I'm Sam Smith", [{ reply: "sam-smith-resume.pdf: your name first, and a PDF looks the same everywhere." }]);
  assert.equal(advice.calls, 1);
  assert.equal(advice.status, "done");
});
