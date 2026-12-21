// E-1030 (E-175): tools that return text other people can write (the contents of a downloaded table, the names in a
// downloaded archive's folder, a map's place names, a stock's registered name) must taint the task like find_place and
// read_file already do. Their own files stay untainted, or every spreadsheet task would ask before each action.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataTools } from "../../src/tools/builtin/data.ts";
import { pcTools } from "../../src/tools/builtin/pc.ts";
import { lookupTools } from "../../src/tools/builtin/lookup.ts";
import { thirdPartyIn } from "../../src/tools/builtin/trust.ts";
import type { Tool } from "../../src/tools/registry.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "impex-e1030-"));
const find = (tools: Tool<any>[], name: string): Tool<any> => tools.find((t) => t.name === name)!; // eslint-disable-line @typescript-eslint/no-explicit-any
const taints = (t: Tool<any>, input: unknown): boolean => Boolean(t.untrustedOutput) && (t.untrustedFor ? t.untrustedFor(input) : true); // eslint-disable-line @typescript-eslint/no-explicit-any

test("E-1030: thirdPartyIn judges a path inside a root by its place there, so a work folder under /tmp is not 'downloads'", () => {
  assert.equal(thirdPartyIn(ws, path.join(ws, "downloads", "leads.csv")), true);
  assert.equal(thirdPartyIn(ws, path.join(ws, "customers.csv")), false, "the root's own location (a temp folder in tests) says nothing");
  assert.equal(thirdPartyIn(ws, path.join(ws, "notes", "q3.csv")), false);
  assert.equal(thirdPartyIn(ws, "/home/me/Downloads/x.csv"), true, "outside the root: the whole path is judged");
  assert.equal(thirdPartyIn(ws, "/home/me/reports/x.csv"), false);
});

test("E-1030 review: the root itself and a name that merely starts with two dots belong to the root", () => {
  assert.equal(thirdPartyIn(ws, ws), false, "listing the workspace's own folder is not listing downloads, wherever the workspace sits");
  assert.equal(thirdPartyIn(ws, path.join(ws, "..notes", "q3.csv")), false, "'..notes' is a folder name, not a step out of the root");
  assert.equal(thirdPartyIn(ws, path.join(ws, "..", "elsewhere", "Downloads", "x.csv")), true, "a real step out of the root judges the whole path");
});

test("E-1030 review: data_table's guard never throws on odd steps and still reads `file`", () => {
  const table = find(dataTools({ workspace: ws }), "data_table");
  for (const steps of ['[{"op":"join","file":"x.csv"}]', null, 7, [null, 3, "x", { op: 5 }], { op: "join", file: "downloads/p.csv" }]) {
    assert.doesNotThrow(() => table.untrustedFor!({ file: "downloads/leads.csv", steps }));
    assert.equal(table.untrustedFor!({ file: "customers.csv", steps: '[{"op":"join","file":"downloads/p.csv","on":"a"}]' }), true, "text steps are read by the guard itself");
    assert.equal(table.untrustedFor!({ file: "downloads/leads.csv", steps }), true);
    assert.equal(table.untrustedFor!({ file: "customers.csv", steps }), false);
  }
});

test("E-1182: a cloned repository inside the workspace is its author's text, also for data_table and list_dir", () => {
  assert.equal(thirdPartyIn(ws, path.join(ws, "repos", "their-project", "leads.csv")), true);
  assert.equal(thirdPartyIn(ws, path.join(ws, "repos")), true);
  assert.equal(thirdPartyIn(ws, path.join(ws, "reports", "leads.csv")), false);
  const clone = path.join(ws, "their-app");
  fs.mkdirSync(path.join(clone, ".git"), { recursive: true });
  fs.writeFileSync(path.join(clone, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/someone-else/their-app.git\n');
  assert.equal(thirdPartyIn(ws, path.join(clone, "data.csv"), { ownOwners: ["me"] }), true);
  assert.equal(thirdPartyIn(ws, path.join(clone, "data.csv"), { ownOwners: ["someone-else"] }), false);
});

test("E-1030: data_table taints the task when it reads a downloaded file (cells are other people's text), not Michael's own", () => {
  const table = find(dataTools({ workspace: ws }), "data_table");
  assert.equal(taints(table, { file: "downloads/leads.csv" }), true);
  assert.equal(taints(table, { file: path.join(ws, "downloads", "leads.csv") }), true);
  assert.equal(taints(table, { file: "customers.csv" }), false);
  assert.equal(taints(table, { csv: "a,b\n1,2" }), false, "text the model composed is not read from anywhere");
  assert.equal(taints(table, { file: "customers.csv", steps: [{ op: "join", file: "downloads/prices.csv", on: "sku" }] }), true, "a joined file counts too");
  assert.equal(taints(table, { file: "customers.csv", steps: [{ op: "join", file: "prices.csv", on: "sku" }] }), false);
});

test("E-1030: list_dir taints the task when the folder is where other people's files land", () => {
  const list = find(pcTools({ workspace: ws, shotsDir: ws, platform: "linux", exec: async () => ({ stdout: "", stderr: "", code: 0 }) }), "list_dir");
  assert.equal(list.untrustedOutput, true);
  assert.equal(taints(list, { path: path.join(ws, "downloads") }), true);
  assert.equal(taints(list, { path: "/home/me/Downloads" }), true);
  assert.equal(taints(list, { path: path.join(ws, "notes") }), false);
  assert.equal(taints(list, { path: "/home/me/reports" }), false);
});

test("E-1030: place names from the map and a company's registered name are free text from outside", () => {
  const tools = lookupTools(ws);
  for (const name of ["directions", "air_quality", "market_price"]) {
    assert.equal(find(tools, name).untrustedOutput, true, `${name} prints names other people can edit`);
  }
});

// The real guard: a task's `tainted` flag comes from the app's own loop, with the arguments after the registry's repair.
const csv = "name,city\nAda,Paris\nBob,Rome\n";
const run = async (file: string, steps: unknown) => {
  const step: FakeStep = { reply: "", stopReason: "tool_use", toolCalls: [{ id: "1", name: "data_table", input: { file, steps } }] };
  const done: FakeStep = { reply: "Two rows." };
  const t = testApp({ gemini: [step, done], groq: [step, done] }, { IMPEX_AUTONOMY: "full" });
  try {
    const reply = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "how many rows are in that table?", { approve: async () => false });
    assert.equal(reply.steps.find((x) => x.tool === "data_table")?.ok, true, JSON.stringify(reply.steps));
    return t.app.recentTasks(1)[0]!.tainted === true;
  } finally {
    t.app.close();
  }
};

test("E-1030 review: through the real loop, a downloaded table taints the task and his own does not, also with steps sent as text", async () => {
  const base = fs.mkdtempSync(path.join(process.cwd(), ".e1030-"));
  try {
    fs.mkdirSync(path.join(base, "downloads"));
    fs.writeFileSync(path.join(base, "downloads", "leads.csv"), csv);
    fs.writeFileSync(path.join(base, "mine.csv"), csv);
    assert.equal(await run(path.join(base, "downloads", "leads.csv"), undefined), true);
    assert.equal(await run(path.join(base, "downloads", "leads.csv"), '[{"op":"limit","n":1}]'), true, "text steps do not hide the file");
    assert.equal(await run(path.join(base, "mine.csv"), '[{"op":"limit","n":1}]'), false);
    const join = `[{"op":"join","file":${JSON.stringify(path.join(base, "downloads", "leads.csv"))},"on":"name"}]`;
    assert.equal(await run(path.join(base, "mine.csv"), join), true, "his own table joined with a downloaded one, steps sent as text, is tainted");
    assert.equal(await run(path.join(base, "mine.csv"), [{ op: "join", file: path.join(base, "downloads", "leads.csv"), on: "name" }]), true);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
