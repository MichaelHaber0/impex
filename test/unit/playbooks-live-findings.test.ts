// Findings of the first live run of the business playbooks on real free models (2026-12-03, ISSUES E-37 to E-39).
// Each test failed on main before its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { effortFor } from "../../src/brain/agent.ts";
import { playbookResultMissing } from "../../src/playbooks/gate.ts";
import { documentTools } from "../../src/tools/builtin/docs.ts";

test("E-37: a business playbook request is hard work, so the stronger free models get it first", () => {
  for (const words of ["make an instagram content calendar for December for my towel shop", "chase my overdue invoices", "clean up customers.csv: remove duplicate customers", "go through my customer emails and draft replies", "find 5 leads: gift shops in Portland that could stock towels"]) {
    assert.equal(effortFor(words, {}), "high", words);
  }
  assert.equal(effortFor("hello", {}), "low");
  assert.equal(effortFor("what's the weather tomorrow", {}), "medium", "an ordinary request keeps its effort");
});

test("E-38: a playbook's result that no step tried sends the model back; a tried one (even failed) does not", () => {
  const cal = "make an instagram content calendar for December";
  const step = (tool: string, input: unknown, ok = true) => ({ tool, ok, input });
  assert.match(playbookResultMissing(cal, [step("use_skill", { name: "content-calendar" }), step("web_search", { query: "x" })]) ?? "", /content-calendar playbook is not finished.*plan_dates/);
  assert.match(playbookResultMissing(cal, [step("plan_dates", { start: "2026-12-07" })]) ?? "", /plan_dates/, "a plan that was not saved is not the result");
  assert.equal(playbookResultMissing(cal, [step("plan_dates", { start: "2026-12-07", save_as: "content-december.xlsx" })]), undefined);
  assert.equal(playbookResultMissing(cal, [step("plan_dates", { save_as: "c.xlsx" }, false)]), undefined, "a failed try is reported by the evidence, not nudged");
  // A lead list must be saved; the weekly report is a file only when he asked for a report.
  assert.match(playbookResultMissing("find 5 leads: gift shops in Portland", [step("web_search", { query: "gift shops" })]) ?? "", /lead list/);
  assert.equal(playbookResultMissing("find 5 leads: gift shops in Portland", [step("data_table", { file: "leads.csv", save_as: "leads.xlsx" })]), undefined);
  assert.match(playbookResultMissing("give me a weekly report on the business", [step("compare_periods", { file: "sales.csv" })]) ?? "", /write_document/);
  assert.equal(playbookResultMissing("how are my sales doing", [step("compare_periods", { file: "sales.csv" })]), undefined, "a question is not made to write a file");
  assert.equal(playbookResultMissing("Check the weekly numbers and report", [step("compare_periods", { file: "sales.csv" })]), undefined, "'report' as a verb asks for an answer, not a file");
  // No playbook, or one without a named result: nothing to check.
  assert.equal(playbookResultMissing("what's the weather", []), undefined);
  assert.equal(playbookResultMissing("go through my customer emails and draft replies", []), undefined);
  // A playbook loaded with use_skill counts even when his words do not name it.
  assert.match(playbookResultMissing("do it", [step("use_skill", { name: "chase-invoices" })]) ?? "", /receivables_aging/);
});

test("E-1990: files he named, worked out by a program from his data, are the result: nothing sends that work back", () => {
  const step = (tool: string, input: unknown, ok = true) => ({ tool, ok, input });
  const words = "orders.csv in your workspace is my list of customer orders. 1) Make overdue.csv with the columns order_id,customer,amount. 2) Make summary.md with the total overdue amount. 3) Draft one payment reminder email per customer.";
  const skill = step("use_skill", { name: "chase-invoices" });
  const program = (out: string) => `python3 - <<'PY'\nimport csv\nrows = list(csv.DictReader(open('/w/orders.csv')))\nout = '/w/overdue.csv'\nwith open(out, 'w') as f:\n    csv.writer(f).writerows(rows)\n${out}PY`;
  const both = step("run_command", { command: program("open('/w/summary.md', 'w').write('total')\n") });
  // Before the fix all of these were sent back for the playbook's own aging, and a live model then wrote wrong figures over right files.
  assert.equal(playbookResultMissing(words, [skill, both]), undefined);
  assert.equal(playbookResultMissing(words, [skill, step("run_command", { command: program("") }), step("write_file", { path: "/w/summary.md", content: "total 4410.50" })]), undefined, "the figures came out of a program");
  assert.equal(playbookResultMissing(words, [skill, step("write_code", { path: "work.py", content: program("open('summary.md', 'w')\n") }), step("shell", { command: "python3 work.py" })]), undefined, "a script that was written and run");
  // Nothing else is taken for the result.
  const sent = (steps: Parameters<typeof playbookResultMissing>[1], asked = words) => assert.match(playbookResultMissing(asked, [skill, ...steps]) ?? "", /receivables_aging/);
  sent([step("write_file", { path: "overdue.csv", content: "1,2,3" }), step("write_file", { path: "summary.md", content: "total" })]); // typed figures
  sent([step("run_command", { command: program("") })]); // summary.md is missing
  sent([step("run_command", { command: program("open('/w/summary.md', 'w')\n") }, false)]); // the program failed
  sent([step("run_command", { command: "cat orders.csv overdue.csv summary.md" })]);
  sent([step("run_command", { command: "rm overdue.csv summary.md orders.csv" })]);
  sent([step("write_code", { path: "work.py", content: program("open('summary.md', 'w')\n") })]); // written, never run
  sent([both], "chase my overdue invoices from orders.csv");
  assert.match(playbookResultMissing("make calendar.csv, an instagram content calendar for December", [step("run_command", { command: "python3 -c \"open('calendar.csv','w').write('2026-12-01,post')\"" })]) ?? "", /plan_dates/, "dates a program only typed");
});

test("E-1730: a Word or PDF file made with the project tools is the playbook's document, and is not asked for a second time", () => {
  const letter = "Write a letter to Ms. Lopez and save it as note-es.docx";
  const step = (tool: string, input: unknown, ok = true) => ({ tool, ok, input });
  assert.equal(playbookResultMissing(letter, [step("workspace_make", { workspace: "w-tt8r0u5vwpt9", path: "note-es.docx", markdown: "Estimada Sra. López" })]), undefined);
  assert.equal(playbookResultMissing("give me a weekly report on the business", [step("workspace_make", { path: "report-2026-12-21.pdf", markdown: "# Report" })]), undefined);
  // The text alone is no document, and neither is another kind of file.
  assert.match(playbookResultMissing(letter, [step("workspace_write", { path: "note-es.md", content: "Estimada Sra. López" })]) ?? "", /write_document/);
  assert.match(playbookResultMissing(letter, [step("workspace_make", { path: "prices.xlsx", table: { columns: ["a"], rows: [] } })]) ?? "", /write_document/);
  // A cleaned table stays the table tool's work: it counts and changes the rows itself, nobody types them again.
  assert.match(playbookResultMissing("clean up customers.csv: remove duplicate customers", [step("workspace_make", { path: "customers-clean.xlsx" })]) ?? "", /data_table/);
});

test("E-39: write_document saves a report named .md or .txt as a real Word file instead of failing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-docs-md-"));
  const [tool] = documentTools({ workspace: dir });
  const ctx = { signal: new AbortController().signal } as never;
  const out = String(await tool!.run({ path: "weekly-report.md", content: "# Weekly report\n\nSales 175, up from 100." }, ctx));
  assert.match(out, /Wrote .*weekly-report\.docx .*Saved as Word \(\.docx\)/);
  assert.equal(fs.readFileSync(path.join(dir, "weekly-report.docx")).subarray(0, 2).toString(), "PK");
  assert.equal(fs.existsSync(path.join(dir, "weekly-report.md")), false);
  await tool!.run({ path: "notes", content: "# Notes" }, ctx);
  assert.ok(fs.existsSync(path.join(dir, "notes.docx")), "no extension: a Word file");
  await assert.rejects(tool!.run({ path: "x.rtf", content: "# X" }, ctx), /\.docx, \.pdf or \.html \(not \.rtf\), for example x\.docx/);
});

test("E-40: a missing table file's error lists the data files that are there, for every data and playbook tool", async () => {
  const { dataTools } = await import("../../src/tools/builtin/data.ts");
  const { playbookTools } = await import("../../src/playbooks/tools.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-nofile-"));
  fs.writeFileSync(path.join(dir, "sales-2026.csv"), "Order date,Product,Total\n2026-11-24,Towels,100\n");
  fs.writeFileSync(path.join(dir, "notes.docx"), "x");
  const ctx = { signal: new AbortController().signal, now: () => Date.UTC(2026, 11, 2) } as never;
  const table = dataTools({ workspace: dir }).find((t) => t.name === "data_table")!;
  await assert.rejects(table.run({ file: "sales.csv" }, ctx), /No file at .*sales\.csv\. Data files in .*: sales-2026\.csv\.$/);
  const compare = playbookTools({ workspace: dir }).find((t) => t.name === "compare_periods")!;
  await assert.rejects(compare.run({ file: "sales.csv", period: "week" }, ctx), /Data files in .*: sales-2026\.csv\./);
  await assert.rejects(table.run({ file: "gone/x.csv" }, ctx), /There are no data files in/);
});

test("E-41: data_table takes a table as csv text, so a lead list can be saved where no file tool exists", async () => {
  const { dataTools } = await import("../../src/tools/builtin/data.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-csvtext-"));
  const ctx = { signal: new AbortController().signal } as never;
  const table = dataTools({ workspace: dir }).find((t) => t.name === "data_table")!;
  const out = String(await table.run({ csv: "Name,Website,City,Score\nMadeHere,madehereonline.com,Portland,3\nCrafty Wonderland,craftywonderland.com,Portland,2\n\n", steps: [{ op: "sort", by: "Score", desc: true }], save_as: "leads-2026-12-03.xlsx" }, ctx));
  assert.match(out, /Loaded 2 rows × 4 columns from the csv text/);
  assert.equal(fs.readFileSync(path.join(dir, "leads-2026-12-03.xlsx")).subarray(0, 2).toString(), "PK");
  await assert.rejects(table.run({}, ctx), /Give either file .* or csv/);
  await assert.rejects(table.run({ file: "a.csv", csv: "a\n1" }, ctx), /not both/);
  assert.equal(table.riskFor!({ csv: "a\n1" } as never), "read_only");
});

test("E-43: start-up discovery never picks NVIDIA's trial-only endpoints or an aggregator's router that can land on them", async () => {
  const { freeProvider, pickModels, FREE_PROVIDERS } = await import("../../src/models/free-providers.ts");
  // Kilo's free list as served on 2026-12-03 (with the auto router that answered from nvidia/nemotron-3-ultra).
  const kilo = freeProvider("kilo")!;
  const kiloIds = ["kilo-auto/free", "openrouter/free", "nvidia/nemotron-3-ultra-550b-a55b:free", "nvidia/nemotron-3.5-super-vl:free", "baidu/ernie-5.5-flash-preview:free", "recursive/flint-v1.1:free", "reflection/beam-contributor"];
  const picked = pickModels(kilo, kiloIds, 8);
  assert.ok(picked.includes("baidu/ernie-5.5-flash-preview:free"));
  assert.deepEqual(picked.filter((id) => /^nvidia\/|^kilo-auto\/|^openrouter\//.test(id)), []);
  assert.equal(kilo.avoid.test(kilo.fallbackModel), false, "the model used before discovery is a real one, not the router");
  const openrouter = freeProvider("openrouter")!;
  assert.deepEqual(pickModels(openrouter, ["nvidia/nemotron-3-ultra-550b-a55b:free", "openai/gpt-oss-120b:free"], 5).filter((id) => id.startsWith("nvidia/")), []);
  assert.ok(FREE_PROVIDERS.every((p) => !p.avoid.test(p.fallbackModel)));
});

test("E-45: a playbook's web research is bounded: told once at the budget, no more reads at twice it, and the result still gets made", async () => {
  const { z } = await import("zod");
  const { runTask } = await import("../../src/brain/agent.ts");
  const { createToolRegistry } = await import("../../src/tools/registry.ts");
  const { createRouter } = await import("../../src/models/router.ts");
  const { createRegistry } = await import("../../src/models/registry.ts");
  const { createUsageTracker } = await import("../../src/models/usage.ts");
  const { createLogger } = await import("../../src/shared/logger.ts");
  const { findModel } = await import("../../src/models/catalog.ts");
  const { FakeProvider } = await import("../../src/models/providers/fake.ts");
  const { DEFAULT_RESEARCH_BUDGET } = await import("../../src/playbooks/gate.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-research-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  let searched = 0;
  let saved = 0;
  const search = { name: "web_search", description: "Search the web.", risk: "read_only" as const, input: z.object({ query: z.string() }).strict(), run: async ({ query }: { query: string }) => { searched++; return `results for ${query}: shop ${searched}`; } };
  const table = { name: "data_table", description: "Save a table.", risk: "read_only" as const, input: z.object({ csv: z.string(), save_as: z.string() }).strict(), run: async () => { saved++; return "Saved 3 rows to leads.xlsx."; } };
  // A model that searches forever (seen live: 35 searches in 15 minutes) and saves only when nothing else is left.
  const turns = [
    ...Array.from({ length: 40 }, (_, i) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: `s${i}`, name: "web_search", input: { query: `gift shops portland ${i}` } }] })),
    { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "save", name: "data_table", input: { csv: "Name\nA\nB\nC", save_as: "leads.xlsx" } }] },
    { reply: "3 leads saved in leads.xlsx." },
  ];
  const groq = new FakeProvider("groq", turns);
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([groq]), usage, logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  const r = await runTask({ router, tools: createToolRegistry([search, table] as never), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: { maxSteps: 100, maxTimeMs: 60_000, maxCostUsd: 1 } }, [], "find 5 leads: gift shops in Portland that could stock towels");
  assert.equal(searched, DEFAULT_RESEARCH_BUDGET * 2, "reads past twice the budget are not run");
  assert.equal(saved, 1);
  assert.equal(r.messages.filter((m) => m.internal && /enough research/.test(m.text)).length, 1, "told once");
  assert.ok(r.record.steps.some((s) => s.tool === "web_search" && /research budget is used up/.test(s.output)));
});

test("E-46: while a playbook runs, saving over the file it read is held unless his words ask for it", async () => {
  const { overwriteHold } = await import("../../src/playbooks/gate.ts");
  const said = (s: string) => ({ said: [s] }) as never;
  const ask = "clean up customers.csv: remove duplicate customers and sort it by name";
  const read = [{ tool: "data_table", ok: true, input: { file: "customers.csv" } }];
  const over = { tool: "data_table", risk: "reversible" as const, input: { file: "customers-clean.csv", save_as: "customers.csv", overwrite: true }, earlier: read };
  assert.match(overwriteHold(over, said(ask))?.text ?? "", /customers\.csv is Michael's own file/);
  assert.ok(overwriteHold({ ...over, input: { file: "customers.csv", save_as: "/workspace/customers.csv", overwrite: true }, earlier: [] }, said(ask)), "the same file under another spelling");
  assert.equal(overwriteHold(over, said("clean up customers.csv in place")), undefined, "his words ask for it");
  assert.equal(overwriteHold({ ...over, input: { file: "customers.csv", save_as: "customers-clean.xlsx", overwrite: true } }, said(ask)), undefined, "a new name");
  assert.equal(overwriteHold({ ...over, input: { file: "customers.csv", save_as: "customers.csv" } }, said(ask)), undefined, "no overwrite: the tool itself refuses");
  assert.equal(overwriteHold(over, said("what's the weather")), undefined, "no playbook in force");
});

test("E-1475: a file this task made itself is not his own file: saving it again after reading it back is not held", async () => {
  const { overwriteHold } = await import("../../src/playbooks/gate.ts");
  const said = { said: ["Clean up products.csv: remove the empty rows and the duplicate SKUs, and save the result as products-clean.xlsx."] } as never;
  const step = (input: Record<string, unknown>, ok = true) => ({ tool: "data_table", ok, input });
  const made = step({ file: "products.csv", save_as: "products-clean.xlsx" }), readBack = step({ file: "products-clean.xlsx" });
  const again = (earlier: unknown[], save_as = "products-clean.xlsx") => overwriteHold({ tool: "data_table", risk: "reversible", input: { file: "products.csv", save_as, overwrite: true }, earlier } as never, said);
  assert.equal(again([made, readBack]), undefined);
  assert.equal(again([made, readBack], "/workspace/products-clean.xlsx"), undefined, "the same file under another spelling");
  assert.ok(again([readBack, made]), "it was there before this task wrote it");
  assert.ok(again([step({ file: "products.csv", save_as: "products-clean.xlsx" }, false), readBack]), "the save failed, so what was read is his");
  assert.ok(again([made, readBack], "products.csv"), "the file he sent stays his");
});

test("E-47: '/workspace/...' in a data or document tool means IMPEX's workspace, not the machine's root", async () => {
  const { inWorkspace } = await import("../../src/tools/builtin/data.ts");
  const ws = path.resolve(os.tmpdir(), "impex-ws-test");
  assert.equal(inWorkspace(ws, "/workspace/quotes/acme.docx"), path.join(ws, "quotes", "acme.docx"));
  assert.equal(inWorkspace(ws, "workspace/report.docx"), path.join(ws, "report.docx"));
  assert.equal(inWorkspace(ws, "./workspace"), ws);
  assert.equal(inWorkspace(ws, "report.docx"), path.join(ws, "report.docx"));
  const elsewhere = path.join(os.tmpdir(), "elsewhere.docx"); // absolute on every platform (Windows CI: a drive letter)
  assert.equal(inWorkspace(ws, elsewhere), elsewhere, "any other absolute path is kept");
  assert.equal(inWorkspace(ws, "workspaces/x.csv"), path.join(ws, "workspaces", "x.csv"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-ws-doc-"));
  const [tool] = documentTools({ workspace: dir });
  await tool!.run({ path: "/workspace/quotes/acme.docx", content: "# Quote" }, { signal: new AbortController().signal } as never);
  assert.ok(fs.existsSync(path.join(dir, "quotes", "acme.docx")));
});

test("E-491: a playbook that writes a document does not ask for one when his words name a spreadsheet or slides for the same thing", () => {
  const table = [{ tool: "data_table", ok: true, input: { csv: "Customer,Total\nDana,120", save_as: "dana-invoices.xlsx" } }];
  for (const words of [
    "Make me a spreadsheet of Dana's invoices", "create an Excel price list from my notes", "Prepare the quote for Dana as a spreadsheet",
    "Make the invoice in Excel", "put together slides for the proposal to the hotel", "make me a csv with the weekly report on the business",
  ]) {
    assert.equal(playbookResultMissing(words, table), undefined, words);
    assert.equal(playbookResultMissing(words, []), undefined, `${words}: a file nobody made is the deliverables check's business, in the right format`);
  }
  // The document is still what is asked for when the spreadsheet is only where the figures come from, or a second thing.
  for (const words of [
    "Write a quote for Dana", "Write a quote from the price list in Excel", "write a quote for Dana from the csv of invoices",
    "Make a spreadsheet of Dana's invoices and a PDF quote for the garden job", "Write a business plan and make a spreadsheet with the forecast",
    "Make the invoice as a PDF from the spreadsheet", "Write a proposal for the hotel. The numbers are attached as a spreadsheet",
  ]) assert.match(playbookResultMissing(words, table) ?? "", /write_document/, words);
});
