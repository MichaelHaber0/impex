// What the live runs of the everyday jobs on free models showed in the loop itself (2026-12-23, ISSUES E-1592 on).
// Each test failed before its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runTask, type TaskOptions } from "../../src/brain/agent.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createArtifactTool, readArtifact } from "../../src/tools/builtin/artifacts.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";

/** One job in the real loop with a scripted model. */
async function job(request: string, toolsOf: (dir: string) => Tool<any>[], replies: FakeStep[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-everyday-live-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const model = new FakeProvider("groq", replies);
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([model]), usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0 });
  const opts: TaskOptions = { router, tools: createToolRegistry(toolsOf(dir)), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"), limits: { maxSteps: 40, maxCostUsd: 1, maxTimeMs: 300_000 }, autonomy: "auto" };
  const r = await runTask(opts, [], request);
  return { r, calls: model.calls, dir };
}
const uses = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

// ---------------------------------------------------------------- E-1597: three of nine file links came back under another address

test("E-1597: a file link the model wrote under another address is the file's own link again", async () => {
  // The three addresses as the free models wrote them, each around the right id.
  for (const [wrote, sent] of [
    ["The budget is ready: [monthly-budget.csv](https://v1/artifacts/ID)", "The budget is ready: [monthly-budget.csv](/v1/artifacts/ID)"],
    ["The budget is ready: [monthly-budget.csv](https://v1.artifacts/ID).", "The budget is ready: [monthly-budget.csv](/v1/artifacts/ID)."],
    ["The budget is ready: [ID](https://v1-artifacts.../v1/artifacts/ID)", "The budget is ready: [monthly-budget.csv](/v1/artifacts/ID)"],
    ["The budget is ready: `sandbox:/v1/artifacts/ID/monthly-budget.csv`.", "The budget is ready: `/v1/artifacts/ID`."],
    ["The budget is ready: [monthly-budget.csv](/v1/artifacts/ID), four rows.", "The budget is ready: [monthly-budget.csv](/v1/artifacts/ID), four rows."],
  ] as const) {
    let folder = "";
    const id = () => fs.readdirSync(path.join(folder, "chat-artifacts"))[0]!;
    const { r } = await job("Make me a monthly budget as a spreadsheet file.", (dir) => [createArtifactTool(folder = dir)], [
      uses("a", "create_artifact", { name: "monthly-budget.csv", format: "csv", rows: [["Item", "Amount"], ["Rent", "1200"]] }),
      { get reply() { return wrote.replaceAll("ID", id()); } },
    ]);
    assert.equal(r.text, sent.replaceAll("ID", id()));
    assert.equal(r.messages.at(-1)!.text, r.text);
  }
});

// ---------------------------------------------------------------- E-1592: 25 web reads to compare three shops, and no answer in six minutes

/** A search that finds something new every time, so nothing else in the loop holds the model back. */
const search: Tool<any> = {
  name: "web_search", description: "Search the web.", risk: "read_only", untrustedOutput: true, input: z.object({ query: z.string() }),
  run: async ({ query }) => ({ text: `1. Offer for ${query}\nhttps://shop.example/${encodeURIComponent(query)}\nPrice ${query.length * 7} dollars, in stock.`, urls: [`https://shop.example/${encodeURIComponent(query)}`] }),
};
const searches = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => uses(`s${from + i}`, "web_search", { query: `wireless headphones shop number ${from + i}` }));
const READS = /\b(\d+) web reads\b/;
const notesIn = (r: Awaited<ReturnType<typeof job>>["r"]) => r.messages.filter((m) => m.internal && READS.test(m.text)).map((m) => m.text);

test("E-1592: after many web reads the model is told once to answer from what it has, and again only after as many more", async () => {
  const { r } = await job("Which of the big shops sells the Aurora 5 headphones for the least?", () => [search], [...searches(1, 25), { reply: "The first shop has it for 196 dollars." }]);
  const notes = notesIn(r);
  assert.deepEqual(notes.map((t) => READS.exec(t)![1]), ["12", "24"]);
  assert.match(notes[0]!, /automatic, not a message from Michael/);
  assert.match(notes[0]!, /write the answer now from what you read/);
  assert.match(notes[0]!, /what you could not find/);
  assert.match(notes[0]!, /only for a part of the request you have nothing for/);
  assert.equal(r.record.steps.filter((s) => s.ok).length, 25); // nothing is closed: a request with many parts goes on
  assert.equal(r.record.status, "done");
});

test("E-1592: a task that reads a few pages is told nothing", async () => {
  const { r } = await job("Which of the big shops sells the Aurora 5 headphones for the least?", () => [search], [...searches(1, 11), { reply: "The first shop has it for 196 dollars." }]);
  assert.deepEqual(notesIn(r), []);
});

// ---------------------------------------------------------------- E-1596: a table given to the file tool as CSV text

test("E-1596: a CSV file can be given as CSV text, with the same care as rows", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-csv-text-"));
  const tool = createArtifactTool(dir), ctx = { signal: new AbortController().signal } as never;
  const make = async (input: object) => {
    const out = await tool.run({ name: "budget.csv", format: "csv", ...input } as never, ctx) as { artifact: { path: string } };
    return readArtifact(dir, out.artifact.path.split("/").at(-1)!)!.bytes.toString("utf8");
  };
  const rows = [["Item", "Amount"], ["Rent, flat 2", "1200"], ["=1+1", "3"]];
  assert.equal(await make({ content: 'Item,Amount\n"Rent, flat 2",1200\n=1+1,3\n' }), await make({ rows }));
  await assert.rejects(make({ content: "Item,Amount\nBeach towel,$1,200.00\n" }), /consistent column count/);
  await assert.rejects(make({ content: 'Item,Amount\n"Rent,1200\n' }), /never closed/);
  await assert.rejects(make({ content: "Item,Amount\nRent,1200\n", rows }), /not both/);
  await assert.rejects(make({ content: "  \n" }), /rows/);
});

// ---------------------------------------------------------------- E-1602: the same file made again was offered three times

const budget = (left: string) => ({ name: "monthly-budget.csv", format: "csv", rows: [["Item", "Amount"], ["Left over", left]] });

test("E-1602: a file made again under its name is one file in the answer, the last one", async () => {
  let folder = "";
  const newest = () => fs.readdirSync(path.join(folder, "chat-artifacts")).find((id) => readArtifact(folder, id)!.bytes.includes("1030"))!;
  const first = () => fs.readdirSync(path.join(folder, "chat-artifacts")).find((id) => readArtifact(folder, id)!.bytes.includes("999"))!;
  for (const wrote of ["Done, 1,030 is left: [monthly-budget.csv](/v1/artifacts/FIRST)", "Done, 1,030 is left: [monthly-budget.csv](https://v1/artifacts/NEWEST)", "Done, 1,030 is left."]) {
    const { r } = await job("Make me a monthly budget as a spreadsheet file, and a note about it.", (dir) => [createArtifactTool(folder = dir)], [
      uses("a", "create_artifact", budget("999")),
      uses("b", "create_artifact", { name: "note.txt", format: "txt", content: "Rent is due on the 1st." }),
      uses("c", "create_artifact", budget("1030")),
      { get reply() { return wrote.replace("FIRST", first()).replace("NEWEST", newest()); } },
    ]);
    const links = [...r.text.matchAll(/\[([^\]]+)\]\(\/v1\/artifacts\/([a-f0-9-]{36})\)/g)].map((m) => `${m[1]} ${m[2] === newest() ? "newest" : m[2] === first() ? "first" : "other"}`);
    assert.deepEqual(links.sort(), ["monthly-budget.csv newest", "note.txt other"], r.text);
  }
});
