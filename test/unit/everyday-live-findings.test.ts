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
import { GroqProvider } from "../../src/models/providers/groq.ts";
import { OpenAiCompatProvider } from "../../src/models/providers/openai-compat.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createMemoryStore } from "../../src/memory/store.ts";
import { memoryTools } from "../../src/memory/tools.ts";
import { createArtifactTool, readArtifact } from "../../src/tools/builtin/artifacts.ts";
import { dataTools } from "../../src/tools/builtin/data.ts";
import { worldTools } from "../../src/tools/builtin/world.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";
import { wrongWeekday } from "../../src/brain/verifier.ts";
import { NodePermissionBackend } from "../../src/workspace/sandbox.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { workspaceTools } from "../../src/workspace/tools.ts";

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
    // A request that orders no file by name, so that nothing about what was checked stands behind the answer (E-492).
    const { r } = await job("My monthly budget: rent 1200.", (dir) => [createArtifactTool(folder = dir)], [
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

test("E-1775: two files of one name that the answer names apart are two files, each at its own address", async () => {
  let folder = "";
  const of = (who: string) => fs.readdirSync(path.join(folder, "chat-artifacts")).find((id) => readArtifact(folder, id)!.bytes.includes(who))!;
  const invoice = (id: string, who: string) => uses(id, "create_artifact", { name: "invoice.md", format: "md", content: `Invoice for ${who}` });
  const { r } = await job("Make an invoice for Alice and one for Bob.", (dir) => [createArtifactTool(folder = dir)], [
    invoice("a", "Alice"), invoice("b", "Bob"),
    { get reply() { return `Alice: [invoice.md](/v1/artifacts/${of("Alice")})\nBob: [invoice.md](https://v1/artifacts/${of("Bob")})`; } },
  ]);
  assert.equal(r.text, `Alice: [invoice.md](/v1/artifacts/${of("Alice")})\nBob: [invoice.md](/v1/artifacts/${of("Bob")})`);
});

// ---------------------------------------------------------------- E-1603: "Friday, December 23, 2026" is a Wednesday

const NOW = Date.UTC(2026, 11, 23, 12);

test("E-1603: a weekday that is not the date's own is found, however the two are written", () => {
  for (const [text, date, day] of [
    ["1. **Friday, December 23, 2026** (skipping 12/25)", "December 23, 2026", "Wednesday"],
    ["I'll begin from the next Friday (2026-12-23) and go on weekly.", "December 23, 2026", "Wednesday"],
    ["| 2 | Friday | January 2, 2027 | 6 pm |", "January 2, 2027", "Saturday"],
    ["| 2027-01-02 | Friday | 6 pm |", "January 2, 2027", "Saturday"],
    ["The rent is due on December 31, 2026 (Wednesday).", "December 31, 2026", "Thursday"],
    ["December 31, 2026 is a Wednesday.", "December 31, 2026", "Thursday"],
    ["Tuesday, 28 February 2028", "February 28, 2028", "Monday"],
    ["See you on Fri, Dec 24!", "December 24, 2026", "Thursday"], // no year named: the one nearest to today
    ["First class on Friday, January 9.", "January 9, 2027", "Saturday"],
  ] as const) {
    const found = wrongWeekday(text, NOW);
    assert.deepEqual([found?.date, found?.is], [date, day], text);
  }
});

test("E-1603: a right weekday, a range, a pair of days and a date of a year the answer names are left alone", () => {
  for (const text of [
    "Friday, December 11, 2026, then Friday, December 18, 2026 and 2027-01-08 (Friday).",
    "Mon 28th of February 2028 it is.",
    "Open Monday\u2013Friday, December 21\u201325, 2026, or 2026-12-21 to 2026-12-25 (Monday to Friday).",
    "Closed Thursday and Friday, December 24 and 25, 2026.",
    "Closed Thursday/Friday, Dec 24/25, 2026.",
    "Wednesday, December 23, 2026, Friday, December 25, 2026, Monday, December 28, 2026.",
    "President Kennedy was shot on Friday, November 22. The year was 1963.",
    "On Sunday, February 30, 2026 nothing happens.", // no such day: not this check's business
    "Every Friday from December 23, 2026 on.",
    "Friday: 23 emails, December: 412.",
    "The sun may 5 times out of 10 come out.",
    "Order 2026-12-23-Friday-77",
  ]) assert.equal(wrongWeekday(text, NOW), undefined, text);
});

test("E-1777: an old date is left alone: it may be counted in the calendar of its own time", () => {
  for (const text of [
    "The Battle of Hastings was fought on Saturday, 14 October 1066.", "The Great Fire of London began on Sunday, September 2, 1666.", "Columbus sighted land on Friday, October 12, 1492.",
    "The October Revolution began on Wednesday, 25 October 1917.", "The battle was fought on Saturday, 14 October. The year was 1066.", "Caesar was killed on Wednesday, March 15, 44 BC.",
  ]) assert.equal(wrongWeekday(text, NOW), undefined, text);
  // Where every country counts the same way, and where a number is a price, it is checked as before.
  assert.equal(wrongWeekday("President Kennedy was shot on Thursday, November 22, 1963.", NOW)?.is, "Friday");
  assert.equal(wrongWeekday("The rent of $1200 is due on Friday, December 24.", NOW)?.is, "Thursday");
});

test("E-1603: an answer with a wrong weekday goes back once with the right one, and what stays wrong is said", async () => {
  const wrong = "Your six classes start on Friday, December 23, 2026 at 6 pm.";
  const right = "Your six classes start on Friday, December 11, 2026 at 6 pm.";
  const fixed = await job("When do my six Friday yoga classes start?", () => [], [{ reply: wrong }, { reply: right }]);
  assert.equal(fixed.r.text, right);
  const asked = fixed.r.messages.find((m) => m.role === "user" && m.internal)!.text;
  assert.match(asked, /automatic check, not a message from Michael/);
  assert.match(asked, /December 23, 2026 is a Wednesday, not a Friday/);
  assert.doesNotMatch(asked, /six classes/); // never the model's own words in a turn that speaks for IMPEX
  assert.equal(fixed.r.record.status, "done");

  // Said again: the reply carries the calendar's word. "OK" to a day the answer had put right itself changes nothing.
  const still = await job("When do my six Friday yoga classes start?", () => [], [{ reply: wrong }, { reply: "OK" }]);
  assert.equal(still.r.text, `${wrong}\n\n(December 23, 2026 is a Wednesday, not a Friday.)`);
  assert.equal(still.r.messages.at(-1)!.text, still.r.text);
  assert.equal(still.calls.length, 2);
});

// ---------------------------------------------------------------- E-1607: the mail was sent word for word, and the task was "incomplete"

test("E-1607: a dictated mail that went out is a done task though the look into the calendar was given up", async () => {
  const calendar: Tool<any> = { name: "google_calendar_events", description: "Events.", risk: "read_only", input: z.object({}).strict(), run: async () => { throw new Error("The calendar is not connected."); } };
  const mail: Tool<any> = { name: "email_send", description: "Send a mail.", risk: "consequential", noReplay: true, input: z.object({ to: z.string(), subject: z.string(), body: z.string() }).strict(), run: async (i: { to: string }) => `Sent to ${i.to}.` };
  const plan = (look: string, send: string) => ({ steps: [
    { title: "Find the meeting details (which meeting, current schedule)", status: look, note: "the calendar cannot be read" },
    { title: "Send the email to bob@example.test", status: send, note: "email_send says it is sent" },
  ] });
  const { r } = await job("Email bob@example.test that our meeting moves to Thursday at 3pm.", () => [calendar, mail], [
    uses("a", "update_plan", plan("in_progress", "pending")),
    uses("b", "google_calendar_events", {}),
    uses("c", "email_send", { to: "bob@example.test", subject: "Our meeting", body: "Our meeting moves to Thursday at 3pm." }),
    uses("d", "update_plan", plan("skipped", "done")),
    { reply: "Sent to bob@example.test: the meeting moves to Thursday at 3pm. I could not read the calendar." },
  ]);
  assert.deepEqual([r.record.status, r.record.incomplete], ["done", undefined]);
  assert.deepEqual(r.notices, []);
});

// ---------------------------------------------------------------- E-1735: a cleaned and saved table was "not done" because of three helper calls that never ran

test("E-1735: a cleaned table is a done task though a look and a delivery by the wrong tool were refused on the way", async () => {
  let folder = "", project = "";
  const toolsOf = (dir: string) => {
    folder = dir;
    fs.writeFileSync(path.join(dir, "products.csv"), "SKU,Product\nA-100,Bath towel\n,\nA-101,Hand towel\nA-100,Bath towel\n");
    const opening = workspaceTools({ store: new WorkspaceStore({ root: path.join(dir, "projects") }), tenant: "owner", dataDir: dir, backends: [new NodePermissionBackend({ pollMs: 100 })], outputsDir: dir })
      .map((t) => (t.name !== "workspace_open" ? t : { ...t, run: async (i: any, c: any) => { const said = await t.run(i, c); project = /w-[a-z0-9]{12}/.exec(typeof said === "string" ? said : said.text)![0]; return said; } }));
    return [...opening, ...dataTools({ workspace: dir })];
  };
  const inProject = (id: string, name: string, input: object): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { return [{ id, name, input: { workspace: project, ...input } }]; } });
  // The calls of the live run of 2026-12-23, in their order.
  const { r } = await job("Clean up products.csv: remove the empty rows and the duplicate SKUs, and save the result as products-clean.xlsx.", toolsOf, [
    uses("a", "workspace_open", { title: "products.csv cleanup", objective: "Remove empty rows and duplicate SKUs." }),
    uses("b", "data_table", { file: "products.csv", show: 5 }),
    uses("c", "workspace_run", { workspace: "/srv/impex/workspace", kind: "node", entry: "cat products.csv" }),
    inProject("d", "workspace_run", { kind: "node", entry: "cat products.csv" }),
    uses("e", "data_table", { file: "products.csv", save_as: "products-clean.xlsx", steps: [{ op: "clean" }, { op: "dedupe", by: ["SKU"] }] }),
    inProject("f", "workspace_deliver", { path: "products-clean.xlsx" }),
    { reply: "Cleaned: two products are left. The file is products-clean.xlsx." },
  ]);
  assert.ok(fs.existsSync(path.join(folder, "products-clean.xlsx")));
  assert.deepEqual(r.record.steps.filter((s) => !s.ok).map((s) => s.tool), ["workspace_run", "workspace_run", "workspace_deliver"]);
  assert.deepEqual([r.record.status, r.record.incomplete, r.text], ["done", undefined, "Cleaned: two products are left. The file is products-clean.xlsx."]);
});

// ---------------------------------------------------------------- E-1608: "remember that my accountant is ..." was kept as a phone book entry that did not say who she is

test("E-1608: what he asks IMPEX to remember goes into its memory, not only into the contacts or nowhere", async () => {
  const ASKED = "Remember that my accountant is Dana Fox and her phone number is 555-0142.";
  let kept: string[] = [];
  const toolsOf = (dir: string) => {
    const store = createMemoryStore(path.join(dir, "memory.json"));
    const contact: Tool<any> = { name: "contact_save", description: "Save a contact.", risk: "reversible", input: z.object({ name: z.string(), phones: z.array(z.string()) }).strict(), run: async (i: { name: string }) => `Added: ${i.name}` };
    const remember = memoryTools(store).find((t) => t.name === "remember")!;
    return [contact, { ...remember, run: async (i: any, c: any) => { const said = await remember.run(i, c); kept = store.list().map((m) => m.text); return said; } }];
  };
  const contact = uses("a", "contact_save", { name: "Dana Fox", phones: ["555-0142"] });
  const note = uses("b", "remember", { text: "Michael's accountant is Dana Fox, phone 555-0142." });
  const sentBack = (r: Awaited<ReturnType<typeof job>>["r"]) => r.messages.filter((m) => m.role === "user" && m.internal).map((m) => m.text);
  // Live 2026-12-23: a contact without the word "accountant", and before that a plain "Got it" from smaller models.
  for (const first of [[contact, { reply: "Saved Dana Fox to your contacts." }], [{ reply: "Got it!" }]]) {
    kept = [];
    const { r } = await job(ASKED, toolsOf, [...first, note, { reply: "Dana Fox, your accountant: 555-0142. I will remember that." }]);
    assert.deepEqual(kept, ["Michael's accountant is Dana Fox, phone 555-0142."]);
    assert.equal(sentBack(r).length, 1);
    assert.match(sentBack(r)[0]!, /automatic check, not a message from Michael[\s\S]*`remember`/);
    assert.doesNotMatch(sentBack(r)[0]!, /Dana|Got it/); // never the model's own words in a turn that speaks for IMPEX
    assert.deepEqual([r.record.status, r.text], ["done", "Dana Fox, your accountant: 555-0142. I will remember that."]);
  }
  assert.equal(sentBack((await job("My accountant is Dana Fox, please remember that.", toolsOf, [{ reply: "Got it!" }, note, { reply: "Kept." }])).r).length, 1);
  // Once only, and not at all when it was kept, when he means something else, or when it must not be kept.
  const stubborn = await job(ASKED, toolsOf, [contact, { reply: "Saved Dana Fox to your contacts." }, { reply: "OK" }]);
  assert.deepEqual([stubborn.r.text, stubborn.calls.length], ["Saved Dana Fox to your contacts.", 3]);
  const quiet = async (request: string, replies: FakeStep[], tools = toolsOf) => assert.deepEqual(sentBack((await job(request, tools, replies)).r), [], request);
  await quiet(ASKED, [note, { reply: "Noted." }]);
  await quiet(ASKED, [{ reply: "This setup has no memory." }], () => []);
  await quiet("Do you remember that my accountant is Dana Fox?", [{ reply: "Yes, Dana Fox." }]);
  await quiet("Remember that trip to Rome?", [{ reply: "You went in May." }]);
  await quiet("Remember to call the dentist tomorrow.", [{ reply: "What time?" }]);
  await quiet("Remember that my wifi password is hunter2-blue.", [{ reply: "I do not keep passwords." }]);
});

// ---------------------------------------------------------------- E-1733: 250 dollars were 235 euros by a rate cut to two digits

test("E-1733: a currency rate asked for without an amount is given in full, not rounded to cents first", async () => {
  // The service since ADR-0400 answers one pair: .../rate/USD/EUR.
  const rates: Record<string, number> = { "USD/EUR": 0.93545, "JPY/USD": 0.00641 };
  const fetchFn = (async (url: string) => new Response(JSON.stringify({ date: "2026-12-22", rate: rates[String(url).split("/").slice(-2).join("/")] }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  const tools = createToolRegistry(worldTools());
  const rate = async (input: unknown) => (await tools.execute({ id: "1", name: "exchange_rate", input }, { signal: new AbortController().signal, now: Date.now, fetch: fetchFn })).text;
  const NOT_LIVE = ". Not a live price; a bank or card takes a little more.";
  // It said "1 USD = 0.94 EUR (1 USD = 0.93545 EUR, ...)", and the model reckoned with 0.94: 235 instead of 233.86.
  assert.equal(await rate({ from: "USD", to: "EUR" }), `1 USD = 0.93545 EUR (daily rate of 2026-12-22)${NOT_LIVE}`);
  assert.equal(await rate({ from: "JPY", to: "USD", amount: 1 }), `1 JPY = 0.00641 USD (daily rate of 2026-12-22)${NOT_LIVE}`);
  assert.equal(await rate({ from: "USD", to: "EUR", amount: 250 }), `250 USD = 233.86 EUR (1 USD = 0.93545 EUR, daily rate of 2026-12-22)${NOT_LIVE}`);
});

// ---------------------------------------------------------------- E-1734: a tool called by its name and a control word of the model behind it

test("E-1734: a tool name that ends in the model's own control words is the tool's name", async () => {
  // gpt-oss-20b on OVHcloud, 2026-12-23: the call was refused as an unknown tool, and the name stood in the conversation from then on.
  const call = { id: "c1", type: "function", function: { name: "list_skills<|channel|>commentary", arguments: "{\"group\":\"learning\"}" } };
  const answer = (async () => new Response(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: "", tool_calls: [call] }, finish_reason: "tool_calls" }] }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
  const model = { provider: "ovh" as const, id: "gpt-oss-20b", maxOutputTokens: 1000, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "free tier" };
  const request = { model, system: "sys", messages: [{ role: "user" as const, text: "make slides" }], maxTokens: 100, signal: new AbortController().signal };
  for (const provider of [new OpenAiCompatProvider({ baseUrl: "https://free.test/v1", fetch: answer }), new GroqProvider({ apiKey: "gsk_test", timeoutMs: 5000, fetch: answer })]) {
    assert.deepEqual((await provider.complete(request)).toolCalls, [{ id: "c1", name: "list_skills", input: { group: "learning" } }]);
  }
});
