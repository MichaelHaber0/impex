// E-1429, seen in a live goal on the free models: of its first hundred calls, seven came back as "Invalid input" for a slip
// that leaves no doubt about what was meant. Three sent null for an optional field ("entry": null), four left out the
// workspace the goal had worked in from its first call, once with the id under another name, and each time the model wrote
// the whole call, with the file in it, a second time. Scripted model and real tools here; the live record is in
// docs/evals/live-goals-2026-12-22.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { ProjectInUse } from "../../src/brain/project-in-use.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch };

function registryWith(risk: "read_only" | "consequential") {
  const got: unknown[] = [];
  const send: Tool<Record<string, unknown>> = {
    name: "send_note", description: "", risk,
    input: z.object({
      to: z.string(), copy: z.string().optional(), tone: z.enum(["warm", "plain"]).default("plain"), until: z.string().nullable().optional(),
      parts: z.array(z.object({ text: z.string(), bold: z.boolean().optional() }).strict()).optional(),
    }).strict(),
    async run(i) { got.push(i); return "sent"; },
  };
  return { got, registry: createToolRegistry([send]) };
}

test("E-1429: null for a field that may be left out is read as left out, also for a tool that sends", async () => {
  const { got, registry } = registryWith("consequential");
  const r = await registry.execute({ id: "1", name: "send_note", input: { to: "Ada", copy: null, tone: null, parts: [{ text: "Hi", bold: null }], extra: null } }, ctx);
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(got, [{ to: "Ada", tone: "plain", parts: [{ text: "Hi" }] }]);
});

test("E-1429: a null the tool has a use for reaches it, and a null for a needed field is still an error that names it", async () => {
  const { got, registry } = registryWith("consequential");
  assert.equal((await registry.execute({ id: "1", name: "send_note", input: { to: "Ada", until: null } }, ctx)).isError, false);
  assert.deepEqual(got, [{ to: "Ada", tone: "plain", until: null }]);
  const bad = await registry.execute({ id: "2", name: "send_note", input: { to: null, copy: null } }, ctx);
  assert.match(bad.text, /^Invalid input for send_note: to: [^;]*\. Accepted: to \(string, required\)/);
  assert.equal(got.length, 1, "nothing was sent");
  // A field the tool does not know, with something in it, is never dropped from a call that acts.
  assert.match((await registry.execute({ id: "3", name: "send_note", input: { to: "Ada", bcc: "Bob" } }, ctx)).text, /Unrecognized key: "bcc"/);
  // A list keeps its places: null is no element that could be left out.
  assert.match((await registry.execute({ id: "4", name: "send_note", input: { to: "Ada", parts: [null, { text: "Hi" }] } }, ctx)).text, /parts\.0/);
});

test("E-1429: a field with a default is not shown to the model as one it must send", async () => {
  const { registry } = registryWith("consequential");
  assert.deepEqual(registry.specs()[0]!.inputSchema.required, ["to"]);
  assert.match((await registry.execute({ id: "1", name: "send_note", input: {} }, ctx)).text, /Accepted: to \(string, required\), copy \(string\), tone \(one of "warm"\|"plain"\),/);
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "left-out-"));
type Calls = Array<{ name: string; input: Record<string, unknown> }>;
/** A turn whose calls are worked out when the model is asked (workspace ids are random). */
const later = (calls: () => Calls): FakeStep => {
  let n = 0;
  return { reply: "", stopReason: "tool_use", get toolCalls() { return calls().map((c) => ({ id: `t${++n}-${c.name}`, ...c })); } } as FakeStep;
};
const plan = { name: "update_plan", input: { steps: [{ title: "Write the files", status: "in_progress" }] } };
const planDone = { name: "update_plan", input: { steps: [{ title: "Write the files", status: "done", note: "written" }] } };

function app(script: (projects: () => string[]) => FakeStep[]) {
  let dataDir = "";
  const projects = () => { try { return fs.readdirSync(path.join(dataDir, "workspaces", "owner")).filter((n) => n.startsWith("w-")); } catch { return []; } };
  const t = testApp({ groq: script(projects) }, {}, { workspaceOutputs: tmp() });
  dataDir = t.dataDir;
  const file = (id: string, rel: string) => { try { return fs.readFileSync(path.join(dataDir, "workspaces", "owner", id, "files", rel), "utf8"); } catch { return undefined; } };
  return { ...t, projects, file };
}

test("E-1429: a project call that leaves out the project gets the one this task works in, and the record says which", async () => {
  const t = app((projects) => [
    later(() => [{ name: "workspace_open", input: { title: "Expense tracker", objective: "A small tool" } }]),
    later(() => [plan]),
    later(() => [{ name: "workspace_write", input: { path: "store.js", content: "module.exports = 1;\n" } }]),
    later(() => [{ name: "workspace_write", input: { workdir: projects()[0]!, path: "report.js", content: "module.exports = 2;\n" } }]),
    later(() => [planDone]),
    { reply: "I wrote store.js and report.js." },
  ]);
  const reply = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "build me a small program for my expenses in a workspace");
  const [id] = t.projects();
  assert.deepEqual([t.file(id!, "store.js"), t.file(id!, "report.js")], ["module.exports = 1;\n", "module.exports = 2;\n"], reply.steps.map((s) => `${s.tool} ${s.ok} ${s.output}`).join("\n"));
  const writes = reply.steps.filter((s) => s.tool === "workspace_write");
  assert.deepEqual(writes.map((s) => [s.ok, (s.input as { workspace?: string }).workspace, "workdir" in (s.input as object)]), [[true, id, false], [true, id, false]]);
  const told = t.groq.calls.at(-1)!.messages.filter((m) => m.role === "tool").map((m) => m.text).filter((x) => x.includes("No workspace was named"));
  assert.equal(told.length, 2, "the model is told which project it was");
  assert.ok(told[0]!.includes(id!));
  t.app.close();
});

test("E-1429: with two projects in one task the call is not guessed", async () => {
  const t = app(() => [
    later(() => [{ name: "workspace_open", input: { title: "Expense tracker", objective: "A" } }]),
    later(() => [plan]),
    later(() => [{ name: "workspace_open", input: { title: "Bakery page", objective: "B" } }]),
    later(() => [{ name: "workspace_write", input: { path: "store.js", content: "module.exports = 1;\n" } }]),
    later(() => [planDone]),
    { reply: "I could not tell which project." }, { reply: "I could not tell which project." }, { reply: "I could not tell which project." },
  ]);
  const reply = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "build me a small program for my expenses in a workspace");
  const write = reply.steps.find((s) => s.tool === "workspace_write")!;
  assert.equal(write.ok, false);
  assert.match(write.output, /Invalid input for workspace_write: workspace:/);
  assert.deepEqual(t.projects().map((id) => t.file(id, "store.js")), [undefined, undefined]);
  t.app.close();
});

test("E-1706: the browser's workspace is no second project, and an id written together with the path is read apart", () => {
  // Live: a goal with web pages in one workspace and its files in another had eleven such calls refused; each meant what is read here.
  const [files, pages] = ["w-aaaaaaaaaaaa", "w-bbbbbbbbbbbb"], field = { type: "string", pattern: "^w-[a-z0-9]{12}$" };
  const schema = { properties: { workspace: field, path: { type: "string" } }, required: ["workspace", "path"] };
  const p = new ProjectInUse();
  const read = (input: unknown, name = "workspace_read") => p.complete({ id: `c${JSON.stringify(input)}${name}`, name, input }, schema).input;
  p.saw("web_go", { workspace: pages, url: "https://example.com" });
  assert.deepEqual(read({ path: "downloads/a.pdf" }), { workspace: pages, path: "downloads/a.pdf" }, "the only one there is");
  p.saw("workspace_open", { title: "Comparison" }, `Created workspace ${files}: "Comparison".`);
  assert.deepEqual(read({ path: "data.csv" }), { workspace: files, path: "data.csv" });
  assert.deepEqual(read({ path: "x" }, "web_read"), { workspace: pages, path: "x" });
  assert.match(p.noteFor(`c${JSON.stringify({ path: "data.csv" })}workspace_read`), new RegExp(`No workspace was named: this used ${files}`));
  // The id in the wrong place says which project it is, whatever else is open.
  p.saw("workspace_write", { workspace: "w-cccccccccccc", path: "other.md" });
  assert.deepEqual(read({ path: "data.csv" }), { path: "data.csv" }, "two projects: not guessed");
  assert.deepEqual(read({ path: `${files}/data.csv` }), { workspace: files, path: `${files}/data.csv` });
  assert.deepEqual(read({ path: "w-dddddddddddd/data.csv" }), { path: "w-dddddddddddd/data.csv" }, "one this task never used");
  assert.deepEqual(read({ workspace: `${files}/notes/wave.md` }), { workspace: files, path: "notes/wave.md" });
  assert.match(p.noteFor(`c${JSON.stringify({ workspace: `${files}/notes/wave.md` })}workspace_read`), /notes\/wave\.md in w-aaaaaaaaaaaa/);
  for (const input of [{ workspace: `${files}/notes`, path: "wave.md" }, { workspace: "notes/wave.md" }, { workspace: `${files}/` }]) assert.deepEqual(read(input), input);
});

test("E-1429: the project of an earlier request in the same chat is not taken for this one's", async () => {
  const t = app(() => [
    later(() => [{ name: "workspace_open", input: { title: "Expense tracker", objective: "A" } }]),
    { reply: "The project is open." },
    later(() => [plan]),
    later(() => [{ name: "workspace_write", input: { path: "index.html", content: "<h1>Bakery</h1>\n" } }]),
    later(() => [planDone]),
    { reply: "I could not write it." }, { reply: "I could not write it." }, { reply: "I could not write it." },
  ]);
  const chat = t.app.orchestrator.createSession();
  await t.app.orchestrator.handle(chat, "open a workspace called Expense tracker for me");
  const reply = await t.app.orchestrator.handle(chat, "now build me a website for my bakery in a workspace");
  assert.equal(reply.steps.find((s) => s.tool === "workspace_write")!.ok, false);
  assert.equal(t.file(t.projects()[0]!, "index.html"), undefined);
  t.app.close();
});
