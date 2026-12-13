import { test } from "node:test";
import assert from "node:assert/strict";
import { rig, ask, say } from "../../evals/benchmark/kit.ts";

// E-419: what every model call carries before the user's words. A booted server measured 12,027 input tokens for a plain
// question; free models allow about 8,000 a minute. These budgets stop the always-sent part growing back.
async function firstRequest(text: string) {
  const r = rig(() => say("741"));
  try {
    await ask(r.app, text);
    return r.model.lastRequest!;
  } finally { r.close(); }
}

test("a plain question's tool specs carry no long regex patterns and stay inside the size budget (E-419)", async () => {
  const req = await firstRequest("What is 18% of 2,450 plus 300?");
  const long: string[] = [];
  const walk = (o: unknown, tool: string) => {
    if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { if (k === "pattern" && typeof v === "string" && v.length > 100) long.push(`${tool}:${v.length}`); walk(v, tool); }
  };
  for (const t of req.tools ?? []) walk(t, t.name);
  assert.deepEqual(long, [], "a date-time regex is validated by the server; the model needs only its format");
  const chars = JSON.stringify(req.tools ?? []).length;
  assert.ok(chars <= 14_300, `the tool specs are ${chars} characters (budget 14,300; was 18,070)`);
  assert.ok(req.system.length <= 4_800, `the system prompt is ${req.system.length} characters`);
});

test("the load_tools listing says what each group is for in a short line, not a paragraph (E-419)", async () => {
  const req = await firstRequest("What is 18% of 2,450 plus 300?");
  const lt = req.tools!.find((t) => t.name === "load_tools")!;
  // 2,500: the site builder group adds one short line (about 35 characters, ADR-0245); each group costs its line in every model call.
  assert.ok(lt.description.length <= 2_500, `the load_tools description is ${lt.description.length} characters`);
  // Every group is still named, with enough words to choose by.
  const groups = (lt.inputSchema as { properties: { group: { enum: string[] } } }).properties.group.enum;
  for (const g of groups) assert.ok(lt.description.includes(`${g} (`), `group ${g} is described`);
});

import { groupsFor } from "../../src/brain/intent.ts";
import { shortGroup } from "../../src/brain/agent.ts";

test("lists and sub-agents are loaded by the words that need them, not sent with every call (E-419)", async () => {
  const req = await firstRequest("What is 18% of 2,450 plus 300?");
  const names = new Set((req.tools ?? []).map((t) => t.name));
  for (const gone of ["list_add", "list_done", "list_show", "list_clear", "delegate", "team"]) assert.ok(!names.has(gone), `${gone} is in the always-sent set`);
  const groups = [{ name: "schedule", description: "" }, { name: "delegation", description: "" }, { name: "code", description: "" }, { name: "data", description: "" }] as never;
  for (const say of ["Add milk and eggs to my groceries list", "put 'call Dan' on my to-do list", "what is on my shopping list?", "tick off the milk"]) assert.ok(groupsFor(say, groups).includes("schedule"), say);
  for (const say of ["Research the top five CRM tools and compare them in depth", "Use a team of researchers to compare these suppliers", "delegate the reading of these ten pages to a sub-agent"]) assert.ok(groupsFor(say, groups).includes("delegation"), say);
  for (const say of ["What is 18% of 2,450 plus 300?", "hi", "What time is it in Tokyo?"]) { const g = groupsFor(say, groups); assert.ok(!g.includes("delegation") && !g.includes("schedule"), `${say} -> ${g}`); }
});

test("shortGroup leaves a short description alone and cuts a long one at a word with its brackets closed", () => {
  assert.equal(shortGroup("reminders and watches"), "reminders and watches");
  const long = `a connected service (${"calendar events, tasks, notes, contacts and files ".repeat(6)}) and more`;
  const cut = shortGroup(long);
  assert.ok(cut.length <= 170, `${cut.length}`);
  assert.equal((cut.match(/\(/g) ?? []).length, (cut.match(/\)/g) ?? []).length);
  assert.ok(cut.endsWith("..."));
});
