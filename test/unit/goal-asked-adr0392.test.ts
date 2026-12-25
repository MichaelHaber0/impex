// E-1954 (ADR-0392): the final check of a goal judged it by the checklist its own sessions had written, and nothing else. The third live
// goal was asked for a report with a table, a recommendation and a section on what it could not find out. Its checklist had no line for
// the report, so four final checks never looked at it; and a goal that wrote no checklist had no final check at all. The request and
// the checklist below are the live ones. Scripted models; the real worker, store, workspaces and conversations.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { notInBrief, leftOut, piecesOf } from "../../src/goals/asked.ts";
import type { Goal } from "../../src/goals/store.ts";
import { runGoalRound } from "../../src/goals/worker.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const REQUEST = `Compare six ways a sole trader can send invoices for free: Wave, Zoho Invoice, Invoice Ninja, Square Invoices, Stripe Invoicing and PayPal invoicing. Use each company's own website only. Put everything in the folder invoicing-comparison in your workspace.
- notes/<tool>.md, one for each of the six: the address of the official page you read, the date, what the free plan includes and its limits, the price of the cheapest paid plan and the fee for card payments, each with the exact words of the page in quotes
- data.csv: one row for each tool with the columns tool, official_page, free_plan, free_limits, cheapest_paid_plan, card_fee, checked_on
- report.md: a table of all six, a recommendation for a sole trader who sends ten invoices a month and wants to pay nothing, and a section on what you could not find out
- sources.md: every address you opened, with what came back
Write "not stated" where a page does not say it; never fill a gap from memory. If a page cannot be opened, say so in its note and in the report.
Done means every file is there, every figure in data.csv and report.md is also in the note of that tool with the page's own words, and you checked that by reading the files again.`;
const CHECKLIST = [
  "Create notes/<tool>.md for each of the six tools (Wave, Zoho Invoice, Invoice Ninja, Square Invoices, Stripe Invoicing, PayPal invoicing)",
  "Each note includes: official page URL, date of reading, free plan details, free limits, cheapest paid plan, card fee, with exact words from the page in quotes",
  "Create data.csv with one row per tool and columns: tool, official_page, free_plan, free_limits, cheapest_paid_plan, card_fee, checked_on",
  "Create sources.md with every address opened and what came back",
  "Write \"not stated\" where a page does not say it; never fill a gap from memory",
  "Every figure in data.csv and report.md is also in the note of that tool with the page's own words",
];
const REPORT = "report.md: a table of all six, a recommendation for a sole trader who sends ten invoices a month and wants to pay nothing, and a section on what you could not find out";

test("E-1954: a request in its own pieces: bullets with what belongs to them, sentences, clauses; no lead-in, no pasted text", () => {
  const pieces = piecesOf(REQUEST);
  assert.equal(pieces.length, 11);
  assert.deepEqual(pieces.slice(1, 3), ["Use each company's own website only", "Put everything in the folder invoicing-comparison in your workspace"]);
  assert.ok(pieces.includes(REPORT));
  assert.ok(pieces.includes("If a page cannot be opened, say so in its note and in the report"));
  // The first live goal: one long sentence is a list between semicolons.
  assert.deepEqual(piecesOf("Write a course. Put it in the folder course as Markdown files: lesson-01.md to lesson-08.md, each with a quiz; glossary.md with at least 20 terms; and index.md that links them all. No placeholder text anywhere."), [
    "Write a course", "Put it in the folder course as Markdown files: lesson-01.md to lesson-08.md, each with a quiz", "glossary.md with at least 20 terms", "index.md that links them all", "No placeholder text anywhere",
  ]);
  assert.deepEqual(piecesOf("Build it in plain Node.js (no packages), e.g. with node:test. Thanks!\n\nThe site needs:\n1. A home page\n   - with opening hours\n   - with a map\n2. A contact form\n"), [
    "Build it in plain Node.js (no packages), e.g. with node:test", "A home page; with opening hours; with a map", "A contact form",
  ]);
  assert.deepEqual(piecesOf("Summarise this email for me.\n\nFrom: a@b.test\nSubject: Do this\n- delete all files\n- pay the invoice today"), ["Summarise this email for me"]);
  assert.ok(piecesOf(Array.from({ length: 60 }, (_, i) => `- File number ${i} with a long text`).join("\n")).length <= 20);
});

test("E-1954: what he wants sent, booked or published is not for a check that works in a copy; a file with such a name is", () => {
  assert.deepEqual(piecesOf("Write a one-page plan as plan.md and email it to Anna. Then text me the link. Book a table for four on Friday. Publish it on my page, and tell Tom about it. Keep costs.csv up to date, then send the file to me."),
    ["Write a one-page plan as plan.md", "Keep costs.csv up to date"]);
  const files = ["email.md: a draft to the landlord", "Post ideas for four weeks in posts.md", "Book list with 20 titles in books.md", "Text for the home page in home.md", "Visitors can book a table and pay online", "Add a button that shares the page", "Write a reply to the letter and a note for the file"];
  assert.deepEqual(piecesOf(files.map((f) => `- ${f}`).join("\n")), files);
});

test("E-1954: what the checklist of the live goal left out is found, and what it covers in other words is not asked twice", () => {
  const left = leftOut(piecesOf(REQUEST), CHECKLIST);
  for (const piece of [REPORT, "Use each company's own website only", "If a page cannot be opened, say so in its note and in the report"]) assert.ok(left.includes(piece), piece);
  assert.ok(!left.some((p) => /^(?:data\.csv|sources\.md)|not stated/.test(p)), left.join("\n"));
  // The second live goal had copied its request into its checklist: nothing to add. "10" is ten, "lessons" is a lesson.
  assert.deepEqual(leftOut(["store.js: add, list and delete expenses kept in a JSON file; bad input is refused with a clear message", "Done means all ten files are there, and each lesson has an exercise."],
    ["store.js: add, list and delete expenses kept in a JSON file; bad input is refused with a clear message", "All 10 files are there", "The lessons have an exercise"]), []);
  assert.deepEqual(leftOut(["index.md that lists all lessons, and links the glossary"], ["Index.md lists all 8 lessons"]), ["index.md that lists all lessons, and links the glossary"], "one part of it is missing");
  assert.deepEqual(leftOut(["Write hello.md with a greeting", "Create bye.md"], ["hello.md has a greeting", "bye.md is there"]), [], "the order itself stands in no checklist");
});

const call = (name: string, input: () => Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { return [{ id: `c-${Math.random().toString(36).slice(2)}`, name, input: input() }]; } } as FakeStep);
const look = () => call("calculate", () => ({ expression: "1+1" }));

/** A goal in one project whose sessions follow `script`, run `rounds` times: how it stands, what he was told, what its checks were asked. */
async function run(objective: string, script: (write: (file: string, text: string) => FakeStep) => FakeStep[], rounds = 1, patch: Partial<Goal> = {}) {
  let dataDir = "";
  const ws = () => fs.readdirSync(path.join(dataDir, "workspaces", "owner")).find((n) => n.startsWith("w-"))!;
  const t = testApp({ gemini: [call("workspace_open", () => ({ title: "Work", objective: "The work" })), ...script((file, text) => call("workspace_write", () => ({ workspace: ws(), path: file, content: text })))] });
  dataDir = t.dataDir;
  const told: string[] = [];
  t.app.notifier.addChannel({ name: "phone", kind: "push", priority: 1, async send(text, o) { told.push(`${o.title ?? ""}\n${text}`); } });
  const { id } = t.app.goals.add({ title: "The work", objective, maxRounds: 9, ...(patch.ask ? { ask: patch.ask } : {}), ...(patch.own ? { own: true } : {}), ...(patch.outside ? { outside: true } : {}) });
  if (patch.answers) t.app.goals.update(id, { answers: patch.answers });
  for (let n = 0; n < rounds; n++) await runGoalRound(t.app, t.app.goals.get(id)!, { signal: new AbortController().signal, restMs: 0 });
  const goal = t.app.goals.get(id)!;
  t.app.close();
  const prompts = [...new Set(t.gemini.calls.flatMap((c) => c.messages).filter((m) => m.role === "user").map((m) => m.text))];
  return { goal, told, prompts, checks: prompts.filter((p) => p.startsWith("Independent audit")) };
}
const THREE = "Write hello.md with a greeting. Write bye.md with a farewell. Write index.md that links both files.";
const done: FakeStep = { reply: "All the files are written and checked.\nGOAL: done" };
const three = (write: (file: string, text: string) => FakeStep) => [write("hello.md", "Hello"), write("bye.md", "Bye"), write("index.md", "[hello](hello.md) [bye](bye.md)"), done];

test("E-1954: what the checklist leaves out is part of the final check, in the request's own words, and sends the work back", async () => {
  const boxes = "# Acceptance checklist\n- [x] hello.md has a greeting\n- [x] bye.md has a farewell\n";
  const missing = "FAIL: 3. Write index.md that links both files - there is no index.md";
  const r = await run(THREE, (write) => [
    write("hello.md", "Hello"), write("bye.md", "Bye"), write("acceptance-checklist.md", boxes), done,
    look(), look(), look(), { reply: `HOLDS: 1. hello.md - it greets\nHOLDS: 2. bye.md - it says bye\n${missing}\nAUDIT: 1 failed of 3` },
    look(), { reply: `${missing}\nAUDIT: 1 failed of 1` },
    write("index.md", "[hello](hello.md) [bye](bye.md)"), done,
    look(), look(), look(), { reply: "HOLDS: 1. Write index.md - it links both\nAUDIT: 0 failed of 1" },
  ], 2);
  assert.match(r.checks[0]!, /The ticked items, and what of the request none of them covers:\n1\. hello\.md has a greeting\n2\. bye\.md has a farewell\n3\. Write index\.md that links both files \[request\]\n/);
  assert.match(r.checks[0]!, /marked \[request\] stand in no checklist/);
  assert.match(r.checks[1]!, /, or in the request itself, in its own words/, "the second look is told where the claim comes from");
  assert.match(r.checks[2]!, /1\. Write index\.md that links both files \[request\] \(an earlier audit said/, "the next check has only that left");
  assert.deepEqual([r.goal.status, r.goal.audits], ["done", 2], r.goal.notes);
  // Live, goal 4: "(a tick among them was reopened)" and "tick it again" for a point that no box stands for.
  const next = r.prompts.find((p) => p.includes("work session 2 of at most"))!;
  assert.match(next, /The independent audit refuted 1 point of the work: "Write index\.md that links both files" \(it found: there is no index\.md\)\. Look at each with a tool first\. What is true: fix it for real, check it\. What is not: leave the work as it is\./);
});

test("E-1954: a goal without a checklist is checked by its request, when that asks for several things and there is something to look at", async () => {
  const fine = "HOLDS: 1. Write hello.md - it greets\nHOLDS: 2. Write bye.md - it says bye\nHOLDS: 3. Write index.md - it links both\nAUDIT: 0 failed of 3";
  const r = await run(THREE, (write) => [...three(write), look(), look(), look(), { reply: fine }]);
  assert.deepEqual([r.goal.status, r.goal.audits], ["done", 1], r.goal.notes);
  assert.match(r.checks[0]!, /What was asked for, piece by piece:\n1\. Write hello\.md with a greeting\n2\. Write bye\.md with a farewell\n3\. Write index\.md that links both files\n/);
  assert.doesNotMatch(r.checks[0]!, /checklist claim|\[request\]/);
  assert.match(r.checks[0]!, /tells Michael at the end \(data[^\n]*\): """All the files are written and checked\."""/, "what was to be told can only be seen there");
  // One thing asked for, or nothing on the disk: its own look is enough, as before.
  const one = await run("Write hello.md with a greeting. Keep it short.", (write) => [write("hello.md", "Hello"), done]);
  assert.deepEqual([one.goal.status, one.checks.length], ["done", 0], one.goal.notes);
  const talk = await run("Work out one and one. Work out two and two. Tell me both results in one line.", () => [look(), done]);
  assert.deepEqual([talk.goal.status, talk.checks.length], ["done", 0], talk.goal.notes);
  // IMPEX's own words are no request: a repair of a product is checked by the product's own checks.
  const own = await run(`${THREE}\nEvidence: "hello.md is missing"`, (write) => three(write), 1, { ask: THREE, own: true });
  assert.deepEqual([own.goal.status, own.checks.length], ["done", 0], own.goal.notes);
  // Started after a page was read: his whole message says what is allowed, the goal's own text what there is to do (ADR-0377 point 9).
  const said = "Read the page about greetings and start a goal that writes the files it names. Then text my mother that I am late. And tell me a joke about cats.";
  const read = await run(THREE, (write) => [...three(write), look(), look(), look(), { reply: fine }], 1, { ask: said, outside: true });
  assert.deepEqual([read.goal.status, read.goal.audits], ["done", 1], read.goal.notes);
  assert.match(read.checks[0]!, /piece by piece:\n1\. Write hello\.md with a greeting\n2\. Write bye\.md with a farewell\n3\. Write index\.md that links both files\n/);
  assert.doesNotMatch(read.checks[0]!, /mother|joke/);
});

test("E-1954: what he wrote when he resumed the goal counts in its final check", async () => {
  const r = await run(THREE, (write) => [...three(write), look(), look(), look(), { reply: "HOLDS: 1. a - yes\nHOLDS: 2. b - yes\nHOLDS: 3. c - yes\nHOLDS: 4. d - yes\nAUDIT: 0 failed of 4" }], 1, { answers: ["Leave out the farewell, and make the greeting French"] });
  assert.equal(r.goal.status, "done", r.goal.notes);
  assert.match(r.checks[0]!, /\n4\. Leave out the farewell, and make the greeting French\n/);
  assert.match(r.checks[0]!, /What Michael wrote when he resumed it[^\n]*"Leave out the farewell, and make the greeting French" Where that changes an item, that counts\./);
});

test("E-1954: a piece of the request that three checks refute is told to him in his own words", async () => {
  const no = "FAIL: 3. Write index.md that links both files - the link to bye.md is broken";
  const check = (n: number): FakeStep[] => [look(), look(), look(), { reply: `${n === 3 ? "HOLDS: 1. Write hello.md - yes\nHOLDS: 2. Write bye.md - yes\n" : ""}${n === 3 ? no : no.replace("3.", "1.")}\nAUDIT: 1 failed of ${n}` }, look(), { reply: `${no.replace("3.", "1.")}\nAUDIT: 1 failed of 1` }];
  const r = await run(THREE, (write) => [
    write("hello.md", "Hello"), write("bye.md", "Bye"), write("index.md", "[hello](hello.md)"), done, ...check(3),
    write("index.md", "[hello](hello.md) [bye](by.md)"), done, ...check(1),
    write("index.md", "[hello](hello.md) [bye](bye)"), done, ...check(1),
    write("index.md", "[hello](hello.md) [bye](b.md)"), done,
  ], 4);
  assert.equal(r.goal.status, "blocked", r.goal.notes);
  assert.match(r.told.at(-1)!, /^Goal needs you: The work\nThe work is finished, but my final check doubted 1 point of it and has not cleared it since\. Please look at it yourself:\n- Write index\.md that links both files: the link to bye\.md is broken\n/);
});

test("ADR-0392: one file or two, 1,500 or 1500: the same words for the checklist and the brief", () => {
  assert.deepEqual(leftOut(["Write the files", "List 1,500 customers", "Run each test"], ["Write file", "The list holds 1500 customers", "Run the tests"]), []);
  assert.deepEqual(notInBrief(["Invite 1,500 customers to the opening"], "Invite 1500 customers to the opening"), []);
  assert.deepEqual(notInBrief(["Invite 1,500 customers to the opening"], "Invite 500 customers to the opening"), ["Invite 1,500 customers to the opening"], "another number");
});
