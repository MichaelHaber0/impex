// The workspace inside the real app and agent loop (scripted model): chat in, files built, tested in the sandbox and
// delivered, nothing asked; an ordinary question starts no workspace.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { groupsFor } from "../../src/brain/intent.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ws-agent-"));

/** A step whose tool calls are computed when the model is called (the workspace id is random). */
const later = (calls: () => Array<{ name: string; input: Record<string, unknown> }>): FakeStep => {
  let n = 0;
  return { reply: "", stopReason: "tool_use", get toolCalls() { return calls().map((c) => ({ id: `t${++n}-${c.name}`, ...c })); } } as FakeStep;
};

test("intent: building or making files loads the workspace group; small talk and plain questions do not", () => {
  const groups = [{ name: "workspace", description: "", tools: [] }, { name: "code", description: "", tools: [] }, { name: "data", description: "", tools: [] }];
  assert.ok(groupsFor("build me a website for my bakery", groups).includes("workspace"));
  assert.ok(groupsFor("make me a powerpoint about Q3", groups).includes("workspace"));
  assert.ok(groupsFor("continue building the website", groups).includes("workspace"));
  assert.deepEqual(groupsFor("what is 17 times 23?", groups), []);
  assert.deepEqual(groupsFor("good morning! how are you", groups), []);
});

test("E-1466: whatever words stand around the thing he asks for, the tools that make it are there from the first call", async () => {
  const offered = async (say: string): Promise<string[]> => {
    const { app, gemini } = testApp({ gemini: [{ reply: "Is that all?" }] });
    await app.orchestrator.handle(app.orchestrator.createSession(), say, { approve: async () => false }).catch(() => undefined);
    return (gemini.calls[0]?.tools ?? []).map((t) => t.name);
  };
  for (const say of ["Make a 5-slide presentation about the benefits of composting at home.", "I need a 10 slide pitch deck for my bakery", "Can you put together a quick presentation on recycling?"]) {
    assert.ok((await offered(say)).includes("workspace_make"), say);
  }
  assert.ok((await offered("Build me a simple tip calculator app")).includes("workspace_write"));
  assert.ok((await offered("Make a small web page for my bakery")).includes("site_build"));
  // Already served by the group its own words load: nothing on top of it, every tool costs room in every call.
  const sheet = await offered("Make a monthly budget spreadsheet with rent 1200 and food 300");
  assert.ok(sheet.includes("data_table") && !sheet.includes("workspace_make"), sheet.join(" "));
  for (const say of ["What is 17 times 23?", "How do I make a good presentation?", "Write a short toast for my sister's wedding"]) assert.ok(!(await offered(say)).includes("workspace_make"), say);
});

test("Test A in the app: 'build me a website' runs end to end through the agent with no approval asked", { timeout: 120_000 }, async () => {
  let dataDir = "";
  const wsId = () => {
    const root = path.join(dataDir, "workspaces", "owner");
    return fs.readdirSync(root).find((n) => n.startsWith("w-"))!;
  };
  const artifactLink = () => {
    const dir = path.join(dataDir, "chat-artifacts");
    const meta = fs.readdirSync(dir).find((n) => n.endsWith(".meta.json"))!;
    return `/v1/artifacts/${meta.replace(".meta.json", "")}`;
  };
  const outputs = tmp();
  const t = testApp({
    groq: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "o", name: "workspace_open", input: { title: "Bakery website", objective: "One-page bakery website" } }] },
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "p", name: "update_plan", input: { steps: [{ title: "Write the page", status: "in_progress" }, { title: "Check it", status: "pending" }, { title: "Deliver", status: "pending" }] } }] },
      later(() => [
        { name: "workspace_write", input: { workspace: wsId(), path: "package.json", content: '{"type":"module"}' } },
        { name: "workspace_write", input: { workspace: wsId(), path: "site/index.html", content: "<!doctype html><html><head><title>Bakery</title></head><body><h1>Bakery</h1></body></html>" } },
        { name: "workspace_write", input: { workspace: wsId(), path: "site.test.mjs", content: 'import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";\ntest("title", () => assert.match(fs.readFileSync("site/index.html", "utf8"), /<title>Bakery/));\n' } },
      ]),
      later(() => [{ name: "workspace_run", input: { workspace: wsId(), kind: "test" } }]),
      later(() => [{ name: "workspace_deliver", input: { workspace: wsId(), path: "site/index.html" } }]),
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "p2", name: "update_plan", input: { steps: [{ title: "Write the page", status: "done", note: "site/index.html" }, { title: "Check it", status: "done", note: "1/1 tests pass" }, { title: "Deliver", status: "done", note: "download link" }] } }] },
      { get reply() { return `Built and tested the bakery page (1 test passes). Download: [index.html](${artifactLink()})`; } } as FakeStep,
    ],
  }, {}, { workspaceOutputs: outputs });
  dataDir = t.dataDir;
  const asked: string[] = [];
  const reply = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "build me a website for my bakery", { approve: async (r) => (asked.push(r.tool), false) });
  assert.deepEqual(asked, [], "nothing in the workspace asks for approval");
  assert.match(reply.text, /\/v1\/artifacts\/[a-f0-9-]{36}/);
  const steps = reply.steps.map((s) => `${s.tool}:${s.ok}`);
  for (const s of ["workspace_open:true", "workspace_run:true", "workspace_deliver:true"]) assert.ok(steps.includes(s), `${s} in ${steps.join(", ")}`);
  assert.ok(fs.readdirSync(outputs).length === 1, "a copy for the chat channels");
  assert.ok(t.groq.calls[0]!.tools!.some((x) => x.name === "workspace_run"), "the group was loaded from the request's own words");
  t.app.close();
});

test("an ordinary question is answered without a workspace or any execution", async () => {
  const t = testApp({ gemini: [{ reply: "17 × 23 = 391." }], groq: [{ reply: "17 × 23 = 391." }] }, {}, { workspaceOutputs: tmp() });
  const reply = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "what is 17 times 23?");
  assert.equal(reply.text, "17 × 23 = 391.");
  assert.equal(reply.steps.length, 0);
  assert.equal(fs.existsSync(path.join(t.dataDir, "workspaces", "owner")), false);
  assert.ok(![...t.gemini.calls, ...t.groq.calls][0]!.tools!.some((x) => x.name.startsWith("workspace_")), "the workspace tools were not even sent");
  t.app.close();
});

for (const wrong of ["v1/artifacts", "v1.artifacts"]) test(`E-2133, live 2026-12-25: a download's path that the model wrote as a web address is put right (https://${wrong})`, async () => {
  const link = (): string => /v1\/artifacts\/[a-z0-9-]+/.exec(t.gemini.calls.at(-1)!.messages.map((m) => m.text).join("\n"))![0];
  const made = { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "a", name: "create_artifact", input: { name: "list.md", format: "md", content: "# List\n\nMilk" } }] };
  const last: FakeStep = { get reply() { return `Here it is: [list.md](https://${link().replace("v1/artifacts", wrong)}). Enjoy.`; } };
  const t = testApp({ gemini: [made, last, last, last], groq: [] });
  const r = await t.app.orchestrator.handle({ id: "s-link", messages: [] }, "Write my shopping list as a markdown file: milk", { approve: async () => true });
  assert.ok(r.text.includes(`[list.md](/${link()})`), r.text);
  assert.ok(!r.text.includes("https://"), r.text);
});
