// The site builder inside the real app and agent loop: a scripted model, the real tools and a real headless Chrome (skipped
// where none is installed), local pages only. One request builds, tests, packages and stages a website; one builds an app
// whose behaviour is clicked through; one tries to finish after its own test failed and is not let off.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findChrome } from "../../src/browser/internal.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { bistro, todoApp, TODO_JS } from "../fixtures/site-specs.ts";
import { testApp } from "./helpers.ts";

const chrome = findChrome();
const skip = chrome ? false : "no Chrome, Edge or Chromium on this computer";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "site-agent-"));
const call = (name: string, input: Record<string, unknown>, id = name): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const later = (calls: () => Array<{ name: string; input: Record<string, unknown> }>): FakeStep => {
  let n = 0;
  return { reply: "", stopReason: "tool_use", get toolCalls() { return calls().map((c) => ({ id: `l${++n}-${c.name}`, ...c })); } } as FakeStep;
};

function run(request: string, steps: (wsId: () => string) => FakeStep[]) {
  let dataDir = "";
  const wsId = () => fs.readdirSync(path.join(dataDir, "workspaces", "owner")).find((n) => n.startsWith("w-"))!;
  const outputs = tmp();
  const script = steps(wsId);
  const t = testApp({ gemini: [...script], groq: [...script] }, {}, { workspaceOutputs: outputs });
  dataDir = t.dataDir;
  const asked: string[] = [];
  const go = async () => {
    const reply = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), request, { approve: async (r) => (asked.push(r.tool), false) });
    return reply;
  };
  return { t, go, asked, outputs, wsId };
}

test("a website is requested in plain words: the site tools load by themselves, it is built, tested in a browser, packaged and staged, and nothing asks", { skip, timeout: 240_000 }, async () => {
  // Every fact of the site stands in the request, so the answer needs no line about facts the owner never gave (E-1414).
  const r = run("Build me a website for my bistro, Olive & Thyme, 88 Harbor Lane, Seattle, open Tue-Sat 11:00-22:00 and Sun 10:00-15:00, hello@oliveandthyme.test, +44 20 7946 0958. Menu: roast carrots $14, braised lamb $32. Guests need a way to reserve.", (ws) => [
    call("site_build", { spec: bistro() }),
    later(() => [{ name: "site_check", input: { workspace: ws(), kind: "restaurant", flows: [{ name: "menu", steps: [{ do: "click", target: "Menu" }, { do: "expect", text: "Roast carrots" }] }] } }]),
    later(() => [{ name: "site_package", input: { workspace: ws(), name: "olive-thyme", stage: true } }]),
    { reply: "Your website is built and tested. It is packaged as olive-thyme.zip; nothing is published." },
  ]);
  try {
    const reply = await r.go();
    assert.deepEqual(r.asked, [], "building, testing and packaging in a workspace asks nothing");
    const done = reply.steps.map((s) => `${s.tool}:${s.ok}`);
    for (const k of ["site_build:true", "site_check:true", "site_package:true"]) assert.ok(done.includes(k), `${k} in ${done.join(", ")}`);
    assert.match(reply.steps.find((s) => s.tool === "site_check")!.output, /Result: PASS/);
    assert.doesNotMatch(reply.text, /IMPEX's check of what was made/, "a tested website needs no caveat line:\n" + reply.text);
    const staged = fs.readdirSync(r.outputs, { recursive: true, encoding: "utf8" }).map((p) => p.replace(/\\/g, "/"));
    assert.ok(staged.some((p) => p.endsWith("olive-thyme-site/index.html")), staged.join(","));
  } finally { r.t.app.close(); }
});

test("an app is built and its behaviour is clicked through; the finished answer carries no caveat", { skip, timeout: 240_000 }, async () => {
  const r = run("Make me a simple to-do web app that remembers my tasks in the browser", (ws) => [
    call("site_build", { spec: todoApp() }),
    later(() => [{ name: "workspace_write", input: { workspace: ws(), path: "site/assets/main.js", content: TODO_JS } }]),
    later(() => [{ name: "site_check", input: { workspace: ws(), viewports: ["mobile"], flows: [{ name: "add a task", steps: [{ do: "type", target: "New task", text: "Call Dana", submit: true }, { do: "expect", text: "Call Dana" }] }] } }]),
    { reply: "The to-do app is built; I added a task by clicking through it and it appeared." },
  ]);
  try {
    const reply = await r.go();
    assert.deepEqual(r.asked, []);
    const check = reply.steps.find((s) => s.tool === "site_check")!;
    assert.ok(check.ok, check.output);
    assert.match(check.output, /Flow "add a task" \(mobile[^)]*\): passed/);
    assert.doesNotMatch(check.output, /form-delivery-unknown/, "a to-do list sends no message anywhere (E-1397)");
    assert.doesNotMatch(reply.text, /not finished|still fails/);
  } finally { r.t.app.close(); }
});

test("a model that says it is done after its own test failed is not believed: the answer says the site still fails", { skip, timeout: 240_000 }, async () => {
  const r = run("Build me a website for my bistro with a menu", (ws) => [
    call("site_build", { spec: bistro() }),
    later(() => [{ name: "site_check", input: { workspace: ws(), viewports: ["mobile"], pages: ["index.html"], flows: [{ name: "a button that does not exist", steps: [{ do: "click", target: "Frobnicate the widget" }] }] } }]),
    { reply: "All done, the website is perfect and fully tested." },
    { reply: "All done, the website is perfect and fully tested." },
    { reply: "All done, the website is perfect and fully tested." },
  ]);
  try {
    const reply = await r.go();
    assert.equal(reply.steps.find((s) => s.tool === "site_check")!.ok, false);
    assert.match(reply.text, /still fails/);
  } finally { r.t.app.close(); }
});
