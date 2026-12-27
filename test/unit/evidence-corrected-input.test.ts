// E-96: a call refused for its input did nothing; when the model puts it right with another path or another tool,
// the task is done. Live run 2026-12-04/05 (S-01): presentation, research-doc and customer-inbox were reported
// "not done" although their result was made and delivered.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runTask, type StepRecord, type TaskOptions } from "../../src/brain/agent.ts";
import { taskEvidence, unsettledActions } from "../../src/brain/evidence.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createArtifactTool } from "../../src/tools/builtin/artifacts.ts";
import { documentTools } from "../../src/tools/builtin/docs.ts";
import { NotAttempted } from "../../src/tools/outcome.ts";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";
import { NodePermissionBackend } from "../../src/workspace/sandbox.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { workspaceTools } from "../../src/workspace/tools.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "e96-"));
const ctx = (): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network in unit tests"); }) as never });
const step = (s: Partial<StepRecord> & { tool: string }): StepRecord => ({ input: {}, ok: true, output: "", latencyMs: 0, risk: "reversible", ...s });
const rejected = (s: Partial<StepRecord> & { tool: string }) => step({ ok: false, errorClass: "invalid", rejected: true, ...s });

test("E-96: the three live sequences end done once the result was made another way", () => {
  // presentation: a path with no extension, then the deck under a proper name
  const presentation = [
    rejected({ tool: "workspace_make", input: { workspace: "w-1", path: "slides", slides: [{ title: "Compost" }] }, output: "Tool workspace_make failed: workspace_make makes .docx, ..." }),
    step({ tool: "workspace_make", input: { workspace: "w-1", path: "composting.pptx", slides: [{ title: "Compost" }] } }),
    step({ tool: "workspace_deliver", input: { workspace: "w-1", path: "composting.pptx" } }),
  ];
  assert.deepEqual(unsettledActions(presentation), []);
  assert.equal(taskEvidence(presentation).ok, true);
  // research-doc: create_artifact cannot make .docx, workspace_make can
  const researchDoc = [
    rejected({ tool: "create_artifact", input: { name: "heat-pumps.docx", format: "docx" }, output: "Invalid input for create_artifact: format: Invalid enum value" }),
    step({ tool: "workspace_make", input: { workspace: "w-2", path: "heat-pumps.docx", markdown: "# Heat pumps" } }),
  ];
  assert.equal(taskEvidence(researchDoc).ok, true);
  // customer-inbox: two drafts without `to`, then both saved with it
  const draft = (to?: string) => ({ ...(to ? { to } : {}), subject: "Re: your order", body: "Hi" });
  const inbox = [
    rejected({ tool: "email_draft", risk: "consequential", input: draft(), output: "Invalid input for email_draft: to: Required" }),
    rejected({ tool: "email_draft", risk: "consequential", input: { ...draft(), body: "Hello" }, output: "Invalid input for email_draft: to: Required" }),
    step({ tool: "email_draft", risk: "consequential", input: draft("rita@shop.test") }),
    step({ tool: "email_draft", risk: "consequential", input: draft("sam@shop.test") }),
  ];
  assert.equal(taskEvidence(inbox).ok, true);
});

test("E-96: what a refused call did not do is still reported", () => {
  // the review-3 case: an email to A that failed, then an email to B, stays unsettled (rejected or not)
  for (const r of [{}, { rejected: true, errorClass: "invalid" as const }]) {
    const steps = [
      step({ tool: "email_send", risk: "consequential", input: { to: "a@x.test", body: "hi" }, ok: false, output: "Tool email_send failed: HTTP 400 bad address", ...r }),
      step({ tool: "email_send", risk: "consequential", input: { to: "b@x.test", body: "hi" } }),
    ];
    assert.deepEqual(unsettledActions(steps).map((u) => u.tool), ["email_send"], JSON.stringify(r));
  }
  // a failure that is not a refusal of the input (the tool may have acted) still needs the same target
  const failedWrite = step({ tool: "workspace_make", input: { workspace: "w", path: "a.docx", markdown: "x" }, ok: false, errorClass: "permanent", output: "Tool workspace_make failed: disk full" });
  assert.equal(unsettledActions([failedWrite, step({ tool: "workspace_make", input: { workspace: "w", path: "b.docx", markdown: "x" } })]).length, 1);
  // another kind of action never settles it
  const badDraft = rejected({ tool: "email_draft", risk: "consequential", input: { subject: "s", body: "b" } });
  assert.equal(unsettledActions([badDraft, step({ tool: "workspace_make", input: { workspace: "w", path: "reply.docx" } })]).length, 1);
  // a read never settles it, and Michael's or the governor's refusal is never a rejected input
  assert.equal(unsettledActions([badDraft, step({ tool: "email_read", risk: "read_only", input: { id: "1" } })]).length, 1);
  const refused = rejected({ tool: "email_draft", risk: "consequential", denied: true, input: { subject: "s", body: "b" } });
  assert.equal(unsettledActions([refused, step({ tool: "email_draft", risk: "consequential", input: { to: "x@y.test", subject: "s", body: "b" } })]).length, 1);
  // a refused call that named a target id is settled only on that id
  const badMove = rejected({ tool: "calendar_move", risk: "consequential", input: { id: "ev-1", when: "tomorrow-ish" } });
  assert.equal(unsettledActions([badMove, step({ tool: "calendar_move", risk: "consequential", input: { id: "ev-2", when: "2026-12-10T10:00" } })]).length, 1);
  assert.equal(unsettledActions([badMove, step({ tool: "calendar_move", risk: "consequential", input: { id: "ev-1", when: "2026-12-10T10:00" } })]).length, 0);
});

test("E-1605: a refused delivery of a file that lies in no workspace leaves nothing undone", () => {
  // live 2026-12-23: both files were finished; their path in the answer hands them over
  const deliver = (input: Record<string, unknown>) => rejected({ tool: "workspace_deliver", input, output: "Tool workspace_deliver failed: No file there in this workspace." });
  const table = step({ tool: "data_table", input: { file: "products.csv", save_as: "products-clean.xlsx" }, output: "Saved 4 rows to products-clean.xlsx" });
  const letter = step({ tool: "write_document", input: { path: "heat-pumps.md", title: "Heat pumps", content: "# Heat pumps" }, output: "Wrote heat-pumps.docx" });
  assert.deepEqual(unsettledActions([table, deliver({ workspace: "w-t0zgcin6dpmn", path: "products-clean.xlsx" })]), []);
  assert.deepEqual(unsettledActions([letter, deliver({ path: "/home/m/workspace/heat-pumps.docx" })]), []);
  // Still open: a file nothing made, the table that was only read, a file that waits in a workspace, one whose making failed.
  assert.equal(unsettledActions([table, deliver({ workspace: "w-t0zgcin6dpmn", path: "report.pdf" })]).length, 1);
  assert.equal(unsettledActions([table, deliver({ workspace: "w-t0zgcin6dpmn", path: "products.csv" })]).length, 1);
  assert.equal(unsettledActions([step({ tool: "workspace_make", input: { workspace: "w-t0zgcin6dpmn", path: "deck.pptx" }, output: "Made deck.pptx" }), deliver({ path: "deck.pptx" })]).length, 1);
  assert.equal(unsettledActions([{ ...table, ok: false, output: "Tool data_table failed: disk full" }, deliver({ workspace: "w-t0zgcin6dpmn", path: "products-clean.xlsx" })]).length, 2);
  // ... and a delivery that began and found the file broken.
  const broken = step({ tool: "workspace_deliver", ok: false, errorClass: "permanent", input: { workspace: "w-t0zgcin6dpmn", path: "products-clean.xlsx" }, output: "Not delivered: products-clean.xlsx failed its check" });
  assert.equal(unsettledActions([table, broken]).length, 1);
});

test("E-1605, E-1606: a delivery of a file that is not there and a sandbox run of no program are refused before anything happened", async () => {
  const tools = workspaceTools({ store: new WorkspaceStore({ root: tmp() }), tenant: "owner", dataDir: tmp(), backends: [new NodePermissionBackend({ pollMs: 100 })], outputsDir: tmp() });
  const reg = createToolRegistry(tools);
  const opened = await reg.execute({ id: "o", name: "workspace_open", input: { title: "Products", objective: "Clean the product list" } }, ctx());
  const workspace = /w-[a-z0-9]{12}/.exec(opened.text)![0];
  const call = (name: string, input: Record<string, unknown>) => reg.execute({ id: name, name, input: { workspace, ...input } }, ctx());
  for (const [name, input, words] of [
    ["workspace_deliver", { path: "products-clean.xlsx" }, /No file products-clean\.xlsx/],
    ["workspace_run", { kind: "node", entry: "cat products.csv" }, /runs JavaScript or TypeScript/],
    ["workspace_run", { kind: "node" }, /which file to run/],
    ["workspace_run", { kind: "node", entry: "missing.js" }, /No file missing\.js/],
    ["workspace_run", { kind: "test" }, /No test files/],
    ["workspace_run", { kind: "test", files: ["notes.txt"] }, /No runnable test file/],
  ] as const) {
    const r = await call(name, input);
    assert.match(r.text, words);
    assert.deepEqual([r.isError, r.errorClass, r.rejected], [true, "invalid", true], r.text);
  }
});

test("E-1606: a run the sandbox refused before it started is no failed check of the program that then ran", async () => {
  // Live 2026-12-23, "write a program that prints the first 20 primes, run it": the first run named no file, the next two printed the sum.
  const write = step({ tool: "workspace_write", input: { workspace: "w-s0cy7n01zxnv", path: "primes.js", content: "console.log(639)" }, output: "Created primes.js (17 bytes)." });
  const nameless = rejected({ tool: "workspace_run", input: { kind: "node", workspace: "w-s0cy7n01zxnv" }, output: "Tool workspace_run failed: Say which file to run." });
  const run = (ok: boolean) => step({ tool: "workspace_run", input: { kind: "node", entry: "primes.js", workspace: "w-s0cy7n01zxnv" }, ok, output: `Ran node primes.js in the sandbox: exit ${ok ? 0 : 1} in 0.1 s.` });
  assert.deepEqual(taskEvidence([write, nameless, run(true)]), { ok: true, unsettled: [] });
  // It proves nothing by itself, and a run that did start still counts.
  assert.match(taskEvidence([write, nameless]).unverifiedCode ?? "", /no test or typecheck ran/);
  assert.match(taskEvidence([write, nameless, run(false)]).unverifiedCode ?? "", /last code change failed/);
});

test("E-1735: a sandbox run that was refused because its program was a reading command was only a look", () => {
  // Live 2026-12-23, "clean up products.csv": data_table read, cleaned and saved the table, and the job still read "not done".
  const run = (entry: string, s: Partial<StepRecord> = {}) => rejected({ tool: "workspace_run", input: { workspace: "w-t0zgcin6dpmn", kind: "node", entry }, output: "Tool workspace_run failed: This sandbox runs JavaScript or TypeScript files (.js, .mjs, .cjs, .ts, .mts, .cts).", ...s });
  const cleaned = step({ tool: "data_table", input: { file: "products.csv", steps: [{ op: "dedupe", by: ["SKU"] }], save_as: "products-clean.xlsx" }, output: "Saved products-clean.xlsx" });
  const delivery = rejected({ tool: "workspace_deliver", input: { workspace: "w-t0zgcin6dpmn", path: "products-clean.xlsx" }, output: "Tool workspace_deliver failed: No file products-clean.xlsx in this workspace." });
  assert.deepEqual(taskEvidence([run("cat products.csv"), cleaned, delivery]), { ok: true, unsettled: [] });
  for (const entry of ["head -5 products.csv", "ls -la", "type products.csv", "wc -l products.csv"]) assert.deepEqual(unsettledActions([run(entry), cleaned]), [], entry);
  // What was to make or change something is still said, and so is a run that started or was not allowed.
  for (const entry of ["clean.py", "cat products.csv > clean.csv", "cat products.csv | tee clean.csv", "cat a.csv; rm a.csv", "cat a.csv && rm a.csv", "cat $(rm a.csv)", "cat `rm a.csv`", "cat a.csv\nrm a.csv", "npm run build", "catalog build"]) {
    assert.equal(unsettledActions([run(entry), cleaned]).length, 1, entry);
  }
  assert.equal(unsettledActions([run("cat products.csv", { rejected: false }), cleaned]).length, 1);
  assert.equal(unsettledActions([run("cat products.csv", { denied: true }), cleaned]).length, 1);
});

test("E-96: a schema failure and a tool's NotAttempted are classed invalid and marked rejected; other errors are not", async () => {
  const tool: Tool<{ path: string; mode?: string | undefined }> = {
    name: "maker", description: "x", risk: "reversible", input: z.object({ path: z.string(), mode: z.string().optional() }).strict(),
    run: async ({ path: p, mode }) => {
      if (mode === "boom") throw new Error("disk full");
      if (!p.includes(".")) throw new NotAttempted("Give the file an extension.");
      return `made ${p}`;
    },
  };
  const reg = createToolRegistry([tool]);
  const schema = await reg.execute({ id: "1", name: "maker", input: { nope: 1 } }, ctx());
  assert.deepEqual([schema.isError, schema.errorClass, schema.rejected], [true, "invalid", true]);
  const own = await reg.execute({ id: "2", name: "maker", input: { path: "slides" } }, ctx());
  assert.deepEqual([own.isError, own.errorClass, own.rejected], [true, "invalid", true]);
  assert.match(own.text, /Give the file an extension/);
  const other = await reg.execute({ id: "3", name: "maker", input: { path: "a.txt", mode: "boom" } }, ctx());
  assert.equal(other.rejected, undefined);
});

test("E-96: the real document tools refuse bad input as rejected before they write anything", async () => {
  const dataDir = tmp();
  const tools = [...workspaceTools({ store: new WorkspaceStore({ root: tmp() }), tenant: "owner", dataDir, backends: [new NodePermissionBackend({ pollMs: 100 })], outputsDir: tmp() }), createArtifactTool(dataDir)];
  const reg = createToolRegistry(tools);
  const opened = await reg.execute({ id: "o", name: "workspace_open", input: { title: "Deck", objective: "A deck about composting" } }, ctx());
  const ws = /w-[a-z0-9]{12}/.exec(opened.text)![0];
  const noExt = await reg.execute({ id: "a", name: "workspace_make", input: { workspace: ws, path: "slides", slides: [{ title: "Compost" }] } }, ctx());
  assert.deepEqual([noExt.isError, noExt.rejected], [true, true], noExt.text);
  const noTable = await reg.execute({ id: "b", name: "workspace_make", input: { workspace: ws, path: "t.xlsx" } }, ctx());
  assert.equal(noTable.rejected, true, noTable.text);
  const mismatch = await reg.execute({ id: "c", name: "create_artifact", input: { name: "notes.txt", format: "md", content: "x" } }, ctx());
  assert.equal(mismatch.rejected, true, mismatch.text);
  const badJson = await reg.execute({ id: "d", name: "create_artifact", input: { name: "a.json", format: "json", content: "{nope" } }, ctx());
  assert.deepEqual([badJson.rejected, badJson.errorClass], [true, "invalid"], badJson.text);
  assert.equal(fs.existsSync(path.join(dataDir, "chat-artifacts")) ? fs.readdirSync(path.join(dataDir, "chat-artifacts")).length : 0, 0, "nothing was stored");
});

test("E-96 end to end: a deck made after a rejected file name is a done task, with no evidence note", async () => {
  const dir = tmp();
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const groqModel = findModel("groq", "openai/gpt-oss-120b")!;
  const tools = workspaceTools({ store: new WorkspaceStore({ root: tmp() }), tenant: "owner", dataDir: dir, backends: [new NodePermissionBackend({ pollMs: 100 })], outputsDir: tmp() });
  const reg = createToolRegistry(tools);
  const opened = await reg.execute({ id: "o", name: "workspace_open", input: { title: "Deck", objective: "A deck about composting" } }, ctx());
  const ws = /w-[a-z0-9]{12}/.exec(opened.text)![0];
  // Three slides: a one-slide deck is sent back by the deliverable check (ADR-0206), which this test is not about.
  const slides = [{ title: "Composting" }, { title: "Why compost", bullets: ["Less waste"] }, { title: "Start today" }];
  const script: FakeStep[] = [
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "workspace_make", input: { workspace: ws, path: "slides", slides } }] },
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t2", name: "workspace_make", input: { workspace: ws, path: "composting.pptx", slides } }] },
    { reply: "Made composting.pptx with three slides." },
  ];
  const router = createRouter({ candidates: [groqModel], registry: createRegistry([new FakeProvider("groq", script)]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5 });
  const opts: TaskOptions = {
    router, tools: reg, logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"),
    limits: { maxSteps: 8, maxTimeMs: 20_000, maxCostUsd: 1 },
  };
  const r = await runTask(opts, [], "Make a short presentation about composting");
  assert.deepEqual(r.record.steps.map((s) => [s.tool, s.ok, s.rejected ?? false]), [["workspace_make", false, true], ["workspace_make", true, false]]);
  assert.equal(r.record.status, "done", r.text);
  assert.doesNotMatch(r.text, /workspace_make failed/);
});

test("E-2130, live 2026-12-25: a call that does not fit the tool's input is recorded as rejected in a real task, so the right call settles it", async () => {
  // The loop checks the input itself before the registry does, and lost the mark on the way: finished work of every kind ended "not finished".
  const dir = tmp();
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const tools = workspaceTools({ store: new WorkspaceStore({ root: tmp() }), tenant: "owner", dataDir: dir, backends: [new NodePermissionBackend({ pollMs: 100 })], outputsDir: tmp() });
  const reg = createToolRegistry(tools);
  const ws = /w-[a-z0-9]{12}/.exec((await reg.execute({ id: "o", name: "workspace_open", input: { title: "Notes", objective: "notes" } }, ctx())).text)![0];
  const use = (id: string, name: string, input: Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
  const script: FakeStep[] = [
    use("t1", "workspace_write", { workspace: "w-placeholder", path: "notes.txt", content: "Water the plants" }),
    use("t2", "workspace_write", { workspace: ws, path: "notes.txt", content: "Water the plants" }),
    { reply: "Your notes are in notes.txt." },
  ];
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([new FakeProvider("groq", script)]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5 });
  const r = await runTask({ router, tools: reg, logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: { maxSteps: 8, maxTimeMs: 20_000, maxCostUsd: 1 } }, [], "Write my notes into notes.txt");
  assert.deepEqual(r.record.steps.map((s) => [s.tool, s.ok, s.rejected ?? false]), [["workspace_write", false, true], ["workspace_write", true, false]]);
  assert.equal(r.record.status, "done", r.text);
});

// The live translate-doc job (2026-12-23): the rule above needs the step to be marked, and the loop, which checks a call's input
// itself before it asks anything, left the mark out. So it never held for a wrong input in a real task.
test("E-1595: a call the loop refuses for its input did nothing: the document made with another tool is a done task", async () => {
  const dir = tmp();
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const tools = [
    ...workspaceTools({ store: new WorkspaceStore({ root: tmp() }), tenant: "owner", dataDir: dir, backends: [new NodePermissionBackend({ pollMs: 100 })], outputsDir: tmp() }),
    ...documentTools({ workspace: dir }).filter((t) => t.name === "write_document"),
  ];
  const script: FakeStep[] = [
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "workspace_write", input: { path: "note-es.docx.md", content: "Querida Sra. López" } }] },
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t2", name: "write_document", input: { path: "note-es.docx", content: "Querida Sra. López:\n\nGracias por su pedido.\n\nSam" } }] },
    { reply: "The Spanish note is in note-es.docx." },
  ];
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([new FakeProvider("groq", script)]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 5 });
  const r = await runTask({
    router, tools: createToolRegistry(tools), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"),
    limits: { maxSteps: 8, maxTimeMs: 20_000, maxCostUsd: 1 }, autonomy: "auto",
  }, [], "Translate this note into Spanish and save it as a Word document called note-es.docx: Dear Ms. Lopez, thank you for your order. Sam");
  assert.deepEqual(r.record.steps.map((s) => [s.tool, s.ok, s.rejected ?? false]), [["workspace_write", false, true], ["write_document", true, false]]);
  assert.equal(r.record.status, "done", r.text);
  assert.doesNotMatch(r.text, /workspace_write/);
});
