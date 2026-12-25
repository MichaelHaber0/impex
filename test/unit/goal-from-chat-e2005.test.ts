import { test } from "node:test";
import assert from "node:assert/strict";
import { testApp } from "./helpers.ts";
import { deliverableStatus } from "../../src/brain/deliverables.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

// The same long request as goal 5, sent as a chat message. Asked "in the background while i'm at work", the live models did the work in the chat
// and no goal was started (E-2005); and the brief a model writes for a goal is all the goal and its final check see of the request (E-1998).

const ASK = "yo work on this in the background while i'm at work. make me a launch kit for a one person mobile car wash in austin texas, everything in a folder launch-kit. "
  + "Competitors.md with 4 businesses that really work in austin and 2 prices of each in quotes. Budget.csv with 12 rows, one per month, i start with 3000 dollars cash. "
  + "Plan.docx, 2-3 pages: services, customers, main risks and what i have to check with the city. Summary.md is one page for my phone with the 3 things i have to decide.";
const start = (id: string, objective: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name: "start_goal", input: { title: "Car wash launch kit", objective } }] });
const run = async (words: string, steps: FakeStep[]) => {
  const { app, gemini } = testApp({ gemini: steps }, { IMPEX_AUTONOMY: "auto" });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), words, { approve: async () => true });
  return { app, r, first: JSON.stringify(gemini.calls[0]!.messages) };
};

test("E-2005: work he wants done without him is led to a goal, a program in the background and an ordinary request are not", async () => {
  for (const words of [ASK, "Research the best heat pumps overnight and write a report", "Compare three CRMs for me while I'm at school", "Don't wait for me; work on the CRM list in the background"]) {
    assert.match((await run(words, [{ reply: "It is running." }])).first, /call start_goal now/, words);
  }
  for (const words of ["Compare three CRMs for me", "Don't do this in the background, compare the CRMs now", "What is running in the background?", "Is the backup, the one from today, running in the background?", "Remove what is in the background of this picture"]) {
    assert.doesNotMatch((await run(words, [{ reply: "All right." }])).first, /call start_goal now/, words);
  }
});

test("E-1998: what the brief of a goal leaves out of a long message is named once, then the goal starts", async () => {
  const short = "Create a launch kit in the folder launch-kit for a one person mobile car wash in Austin, Texas: competitors.md with 4 businesses and 2 quoted prices each, budget.csv with 12 monthly rows from 3000 dollars cash.";
  const { app, r } = await run(ASK, [start("a", short), start("b", `${short} plan.docx, 2-3 pages: services, customers, main risks, what to check with the city. summary.md, one page for the phone with the 3 things to decide.`), { reply: "It is running." }]);
  const refused = String(r.steps[0]?.output);
  assert.match(refused, /Not started yet/);
  assert.match(refused, /Plan\.docx, 2-3 pages/);
  assert.match(refused, /Summary\.md/);
  assert.doesNotMatch(refused, /Budget\.csv/, "what the brief holds is not named");
  assert.equal(app.goals.list().length, 1);
  assert.match(app.goals.list()[0]!.objective, /summary\.md/);
});

test("E-1998: a model that keeps its brief is not held up twice, and a short message is not looked at", async () => {
  const brief = "Create a launch kit for a car wash, whatever that needs.";
  const kept = await run(ASK, [start("a", brief), start("b", brief), { reply: "It is running." }]);
  assert.equal(kept.app.goals.list().length, 1);
  const plain = await run("Set up a goal: find me a better phone plan, under 30 dollars", [start("a", "Find a cheaper phone plan for Michael."), { reply: "It is running." }]);
  assert.equal(plain.app.goals.list().length, 1);
  assert.equal(plain.r.steps.length, 1);
});

test("E-2005: files a goal or a scheduled task makes later are not missing in the chat; those nobody makes are", async () => {
  const WORDS = "Work on this in the background: research three CRMs and make me a PDF report with the prices";
  const running = { reply: "It is running. You get the report when it is done." };
  const handed = await run(WORDS, [start("a", "Research three CRMs and make a PDF report with the prices."), running, { reply: "SECOND" }]);
  assert.deepEqual([handed.r.status, handed.r.text], ["done", running.reply]);
  // A goal that knows nothing of the file is no reason to stop asking for it.
  const other = await run(WORDS, [start("a", "Watch the prices of three CRMs."), running, { reply: "SECOND" }, { reply: "THIRD" }]);
  assert.match(other.r.text, /no tool made a document/);
  const weekly = await run("Every Monday at 9 make me a PDF report of my week", [
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "s", name: "schedule_task", input: { objective: "Make a PDF report of his week", in_seconds: 86_400, repeat: "weekly" } }] }, { reply: "Every Monday at 9 you get it." }, { reply: "SECOND" }, { reply: "THIRD" }]);
  assert.doesNotMatch(weekly.r.text, /no tool made/, JSON.stringify(weekly.r.steps));
});

test("E-2005: a file he wants now is still owed beside a goal or a weekly task, and one that is only being made is not said to be there", async () => {
  const B = "Work on this in the background: research three CRMs and make me a PDF report with the prices", goal = (o: string) => start("a", o);
  const weekly = (objective: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: "s", name: "schedule_task", input: { objective, in_seconds: 86_400, repeat: "weekly" } }] });
  const SHEETS = "Make me an Excel sheet of my towel prices now, and every Monday make me an Excel sheet of the week's sales", G = "Research three CRMs and make a PDF report with the prices.";
  for (const [words, first, answer, stands] of [
    [B, goal(G), "Your PDF report is ready.", false],
    [B, goal(G), "Done! Here is your PDF report: crm-prices.pdf", false],
    [SHEETS, weekly("Make an Excel sheet of the week's sales"), "All set. Every Monday you get the sales sheet.", false],
    [SHEETS, weekly("Make an Excel sheet of the week's sales"), "I made the sheet of towel prices and set up the Monday one.", false],
    ["Write my lease contract as a PDF. Also work in the background on a PDF report about CRMs", goal("Make a PDF report about CRMs"), "The report is being worked on in the background.", false],
    ["Every Monday make a PDF of the sales. And make me a PDF of today's sales right now", weekly("Make a PDF of the sales"), "Every Monday you get it.", false],
    ["Research heat pumps while im at work and put it in a Word doc", goal("Research heat pumps, write a Word document"), "It is running.", true],
    ["Set up a goal: write me a PDF report on competitors", goal("PDF report on competitors"), "It is running.", true],
    ["Create a PDF report on competitors and keep going in the background until its done", goal("PDF report on competitors"), "It is running.", true],
  ] as const) {
    const { r } = await run(words, [first, ...Array.from({ length: 6 }, () => ({ reply: answer }))]);
    assert.equal(r.status === "done" && r.text.trim() === answer, stands, `${words} | ${answer} | ${r.text}`);
  }
});

test("E-2005: only an order in his newest words is led to a goal", async () => {
  for (const words of ["The app runs in the background and crashes, why?", "The backup finished overnight", "Should I run this in the background?", "Play some music in the background", "It crashed while I was out, look at the log of the job that was running in the background"]) {
    assert.doesNotMatch((await run(words, [{ reply: "All right." }])).first, /call start_goal now/, words);
  }
  for (const words of ["Don't do the taxes in the background; work on the CRM list in the background", "My app is slow, find out why overnight", "Can you compare three CRMs in the background?", "The site is done. Research competitors while I sleep"]) {
    assert.match((await run(words, [{ reply: "It is running." }])).first, /call start_goal now/, words);
  }
});

test("E-2005: a day or week that belongs to the thing does not put the file off", async () => {
  const task = (tool: string, objective: string) => [{ tool, ok: true, input: { objective }, output: "started", risk: "reversible" as const }] as never;
  for (const [words, tool, brief] of [
    ["make me an excel sheet of my daily expenses", "schedule_task", "Make an Excel sheet of expenses"],
    ["create a pdf menu with our weekly specials", "start_goal", "Create a PDF menu"],
  ] as const) assert.equal(deliverableStatus(words, task(tool, brief)).length, 1, words);
  for (const [words, tool, brief] of [
    ["set up a daily excel report of new orders", "schedule_task", "Make an Excel report of new orders"],
    ["every morning, make me a pdf of today's meetings", "schedule_task", "Make a PDF of the day's meetings"],
  ] as const) assert.equal(deliverableStatus(words, task(tool, brief)).length, 0, words);
});

test("E-1495: an ordered file nobody made is not handed over because the answer ends with a question", async () => {
  for (const answer of ["Here is report.pdf! What should I name it?", "I made your PDF report: report.pdf. Which address should I send it to?"]) {
    const { r } = await run("Make me a PDF report about heat pumps", Array.from({ length: 6 }, () => ({ reply: answer })));
    assert.ok(!r.text.includes(answer) || /no tool made|was not made|not made/i.test(r.text), r.text);
  }
});
