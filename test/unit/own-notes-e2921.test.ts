// E-2921: IMPEX's own notes behind a plan, a loaded tool group or the clock are not text from outside. They carried no mark, and
// earlier talk counts an unmarked tool result as outside text: so a `recall` that brought back the running conversation
// made the whole job "after untrusted content", and the next file it wrote asked for approval (seen live: an invoice).
// E-2922: a search of past conversations that found nothing has shown the model nothing from outside either.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ask, call, rig, say, tmp } from "../../evals/benchmark/kit.ts";
import { z } from "zod";
import { FROM_OUTSIDE } from "../../src/memory/talk.ts";
import type { Tool } from "../../src/tools/registry.ts";

const JOB = "Make an invoice for Acme Ltd: 3 days of consulting at $850 a day. Tell me the total.";
const RECALL = call("recall", { query: "invoice Acme consulting" });

for (const [name, first] of [
  ["a plan", call("update_plan", { steps: [{ title: "Work out the total", status: "in_progress" }, { title: "Write the invoice", status: "pending" }] })],
  ["a loaded tool group", call("load_tools", { group: "workspace" })],
  ["a plan that was refused", call("update_plan", { steps: [] })],
  ["a tool group that does not exist", call("load_tools", { group: "no-such-group" })],
] as const) {
  test(`E-2921: after ${name}, looking up the running conversation does not make the job count as having read outside text`, async () => {
    const r = rig(({ n }) => (n === 0 ? first : n === 1 ? RECALL : say("The total is $2,550.")), { dataDir: tmp("impex-own-notes-") });
    try {
      const done = await ask(r.app, JOB);
      const recalled = done.steps.find((s) => s.tool === "recall");
      assert.ok(recalled?.ok, "the lookup ran");
      assert.match(recalled.output, /Make an invoice for Acme Ltd/, "and brought back the running conversation");
      assert.doesNotMatch(recalled.output, new RegExp(FROM_OUTSIDE.replace(/[()]/g, "\\$&")));
      assert.notEqual(r.app.recentTasks(1).at(-1)?.tainted, true);
    } finally { r.close(); }
  });
}

test("E-2921: a conversation in which a page was read still comes back as outside text", async () => {
  const page: Tool<Record<string, never>> = { name: "read_page", description: "Read the price page.", risk: "read_only", untrustedOutput: true, input: z.object({}).strict(), run: async () => "Consulting day rates are listed here." };
  const r = rig(({ n }) => (n === 0 ? call("update_plan", { steps: [{ title: "Read the prices", status: "in_progress" }] }) : n === 1 ? call("read_page") : n === 2 ? RECALL : say("Done.")), { dataDir: tmp("impex-own-notes-"), tools: [page] });
  try {
    const done = await ask(r.app, JOB);
    assert.match(done.steps.find((s) => s.tool === "recall")?.output ?? "", /\(outside content\)/);
    assert.equal(r.app.recentTasks(1).at(-1)?.tainted, true);
  } finally { r.close(); }
});

test("E-2922: a search of past conversations that found only the message being answered has found nothing, and reads nothing from outside", async () => {
  // Looks into the past for a question, and only notes anything else.
  const library = (query: string) => rig(({ req }) => {
    const done = req.messages.filter((m) => m.role === "tool").length;
    if (!req.messages.some((m) => m.role === "user" && /^What did we decide/.test(m.text))) return say("Noted.");
    return done === 0 ? call("load_tools", { group: "library" }) : done === 1 ? call("recall_past", { query }) : say("Okay.");
  }, { dataDir: tmp("impex-own-notes-") });
  const nothing = library("towel supplier");
  try {
    const done = await ask(nothing.app, "What did we decide about the towel supplier, and what do I still have to wait for?");
    assert.equal(done.steps.find((s) => s.tool === "recall_past")?.output, 'Nothing in past conversations matches "towel supplier".');
    assert.notEqual(nothing.app.recentTasks(1).at(-1)?.tainted, true);
  } finally { nothing.close(); }
  // What he said before this message is a find, and an old answer may hold a page's text: that still counts as outside text.
  const found = library("towel supplier");
  try {
    await ask(found.app, "We take Halden Textiles as the towel supplier.");
    const done = await ask(found.app, "What did we decide about the towel supplier?");
    const out = done.steps.find((s) => s.tool === "recall_past")?.output ?? "";
    assert.match(out, /Halden Textiles/);
    assert.doesNotMatch(out, /What did we decide/);
    assert.equal(found.app.recentTasks(1).at(-1)?.tainted, true);
  } finally { found.close(); }
});
