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
