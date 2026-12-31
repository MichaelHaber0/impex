// Review of E-2740 (PR 440, 2026-12-30): every job is sent back to unfinished work now, so what the note says and when it comes counts for
// questions, reports and errands too, not only for building jobs. He keeps the choice he asked for (E-2741) and the answer that was ready (E-2742);
// a check that says no is an answer (E-2743); a job the server hands to this PC is not held where nobody hears of it (E-2744); a refusal is not
// argued with (E-2745); a scheduled job that goes in circles is told so once (E-2746); a job the server hands over ends while the server still waits (E-2747);
// "send it without my ok" is no wish to be asked (E-2749).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import * as hesitation from "../../src/brain/hesitation.ts";
import { startHttpServer } from "../../src/http/server.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import * as asks from "../../src/shared/asks.ts";
import * as hisAnswer from "../../src/shared/his-answer.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

let n = 0;
const call = (name: string, input: Record<string, unknown> = {}): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `r${++n}`, name, input }] });
const plan = (titles: readonly string[], ...status: string[]): FakeStep =>
  call("update_plan", { steps: titles.map((title, i) => ({ title, status: status[i], ...(/done|failed|skipped/.test(status[i]!) ? { note: status[i] === "done" ? "the tool gave it" : "it could not be done" } : {}) })) });
const say = (reply: string): FakeStep => ({ reply });

function setUp(gemini: FakeStep[], tools: Tool<any>[], env: Record<string, string> = {}) {
  let at = Date.parse("2026-12-30T19:00:00Z");
  const t = testApp({ gemini, groq: [] }, { IMPEX_PROVIDERS: "gemini", IMPEX_AUTONOMY: "auto", ...env }, { extraTools: tools, now: () => at, sleep: async (ms) => { at += ms; } });
  const s = t.app.orchestrator.createSession();
  const log = () => fs.readFileSync(path.join(t.dataDir, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  return {
    ...t, log, run: (said: string, h = {}) => t.app.orchestrator.handle(s, said, { approve: async () => true, onWait: () => {}, ...h }),
    pushes: () => log().filter((l) => l.event === "build_goes_on").length,
    /** What the last note of IMPEX's own told the model. */
    note: () => t.gemini.calls.flatMap((c) => c.messages).findLast((m) => m.role === "user" && m.text.includes("The job is not finished"))?.text ?? "",
  };
}

// ---- E-2741: the choice is his ----

const PLACES = [
  "Luigi's, Main Street 4, Italian, about 35 a head, terrace, 4.6 stars, twelve minutes away, takes tables for two to eight, quiet on Fridays",
  "Sakura, Park Lane 9, Japanese, about 50 a head, 4.8 stars, five minutes away, only the counter is free at 7 and a table at 8:30",
  "Casa Pepe, Harbour 2, Spanish, about 28 a head, 4.4 stars, twenty minutes away, live music on Fridays, loud after nine, large groups welcome",
];
const LIST = `I found three places for Friday at 7:\n${PLACES.map((p, i) => `${i + 1}. ${p}`).join("\n")}\n\nAll three have a free table on Friday; the first is the quietest, the second the closest, the third the cheapest. None of them asks for a deposit, and each lets you cancel until noon on the day itself.`;
const BOOKS = ["Find the places", "Book one"];
function table(...answers: string[]) {
  const booked: string[] = [];
  const find: Tool<any> = { name: "find_places", description: "Finds restaurants.", risk: "read_only", input: z.object({ day: z.string() }), run: async () => PLACES.join("\n") };
  const book: Tool<any> = { name: "book_table", description: "Books a table.", risk: "consequential", noReplay: true, input: z.object({ place: z.string() }), run: async (i: { place: string }) => { booked.push(i.place); return `Booked ${i.place}.`; } };
  // A model that does what the last note says: it asks him, and it books once a note tells it to take the next step.
  const t = setUp([plan(BOOKS, "in_progress", "pending"), call("find_places", { day: "Friday" }), plan(BOOKS, "done", "pending"), ...answers.map(say), call("book_table", { place: "Luigi's" }), plan(BOOKS, "done", "done"), say("Luigi's is booked for Friday at 7.")], [find, book]);
  return { ...t, booked };
}
for (const [what, order, question] of [
  ["a long answer that ends with the question", "Find three restaurants for Friday at 7 and ask me which one to book, then book it", `${LIST}\n\nWhich one should I book?`],
  ["a long answer that asks in other words", "Find three restaurants for Friday at 7, let me pick one, then book it", `${LIST} Tell me which one you want and I will book it.`],
  ["a short yes-or-no question he asked for", "Find a restaurant for Friday at 7 and ask me before you book it", "Luigi's has a table on Friday at 7. Shall I book it?"],
  ["a question nobody ordered, at the end of a long answer", "Find a restaurant for Friday at 7 and book a table", `${LIST}\n\nWhich one should I book?`],
] as const) {
  test(`E-2741: the choice stays his: ${what}`, async () => {
    const t = table(question, question, question);
    const r = await t.run(order);
    assert.deepEqual(t.booked, [], "nothing was booked without his word");
    assert.equal(t.pushes(), 0);
    assert.ok(r.text.startsWith(question), r.text);
  });
}

test("E-2741: a model that only wants to hear \"go on\", or asks in which order, is still sent back to work, however long its answer is", async () => {
  for (const end of ["Would you like me to go on with the booking?", "What should I do next?"]) {
    const t = table(`${LIST}\n\n${end}`, `${LIST}\n\n${end}`);
    await t.run("Find a restaurant for Friday at 7 and book a table");
    assert.deepEqual(t.booked, ["Luigi's"], end);
  }
});

test("E-2741: he said that he wants a say, or he did not", () => {
  for (const said of [
    "Find three restaurants and ask me which one to book", "Write to bob@shop.test about the delay and ask me before you send it", "look for old downloads, check with me before you move them", "Compare three hotels and let me pick one",
    "Set up the printer but wait for my ok before you install anything", "find a flight under 300 and book it once I say yes", "Draft the post, I want to approve it before it goes up", "show me the list first, then delete them", "Order more towels, but not without my ok", "clean up the folder, I'll decide what goes", "Look for flights but don't book anything without asking me", "never delete a file without checking with me first",
  ]) assert.equal(hesitation.wantsASay?.(said), true, said);
  for (const said of [
    "Find a restaurant for Friday at 7 and book a table", "book it and don't ask me again", "Email Bob and ask him to call me", "Tell Sam to ask me about the invoice", "Send it, no need to check with me first", "Remind me to ask Dana", "Build the site and never ask me before you change a colour",
  ]) assert.equal(hesitation.wantsASay?.(said), false, said);
  // The older check of a needless question must not talk the model out of it either.
  const mail = "Write an email to bob@shop.test about the delay and ask me before you send it";
  assert.equal(hesitation.hesitates("Should I send it?", { said: mail, pending: true, canAct: true }), false);
  assert.equal(hesitation.hesitates("Should I send it?", { said: "Write an email to bob@shop.test about the delay and send it", pending: true, canAct: true }), true);
});

test("E-2741: what the end of a long answer asks of him", () => {
  const his = (end: string) => hisAnswer.endsAskingHim?.(`${LIST}${end}`);
  for (const end of ["\n\nWhich one should I book?", " Which one should I book?", "\n\nTell me which one you want and I will book it.", "\n\nWhich one should I book?\n\n1. Luigi's\n2. Sakura\n3. Casa Pepe", "\n\n**Which one should I book?** (All prices are per head.)", "\n\nHow many of you are there, two or four?"])
    assert.equal(his(end), true, end);
  for (const end of ["", "\n\nShall I go on?", "\n\nWould you like me to go on with the rest?", "\n\nWhat should I do next?", "\n\nShould I do the menu or the levels first?", "\n\nIf you share your budget, I can narrow it down.", "\n\nLet me know if you want more of them.", "\n\nAnything else?"])
    assert.equal(his(end), false, end);
  assert.equal(hisAnswer.endsAskingHim?.("Which file should I use?"), true, "a short answer is read as before");
});

// ---- E-2742: the answer that was ready ----

const PARTS = ["Weather", "Calendar", "Mail"];
const BRIEF = "Good morning. It will be 4 degrees and dry until three, then light snow.\n\nYou have the dentist at 9:30, a call with the printer at noon and football at five; leave by 4:40.\n\nYour mail is missing here: no account is connected.";
const reads = (name: string, text: string): Tool<any> => ({ name, description: `Reads the ${name}.`, risk: "read_only", input: z.object({}), run: async () => text });
const brief = (...after: FakeStep[]) => setUp([plan(PARTS, "in_progress", "pending", "pending"), call("weather"), call("agenda"), plan(PARTS, "done", "done", "failed"), say(BRIEF), ...after], [reads("weather", "4 degrees, snow after three"), reads("agenda", "9:30 dentist, 12:00 printer, 17:00 football")]);
const MORNING = "Give me my morning brief: weather, calendar and mail";

for (const [who, h] of [["he is there", {}], ["a scheduled job", { unattended: "a scheduled task", request: MORNING }]] as const) {
  test(`E-2742: "OK" to the note means the answer he has not seen yet, not the word OK (${who})`, async () => {
    for (const last of ["OK", ""]) {
      const r = await brief(say(last), say(last), say(last)).run(MORNING, h);
      assert.ok(r.text.startsWith(BRIEF), r.text);
    }
  });
}

test("E-2742: the note says that he has not seen the answer above and asks for a whole one, never for one sentence", async () => {
  const t = brief(say(BRIEF), say(BRIEF), say(BRIEF));
  await t.run(MORNING);
  assert.match(t.note(), /has not seen your answer above/);
  assert.match(t.note(), /one complete answer/);
  assert.doesNotMatch(t.note(), /one sentence/);
  // Nothing stands above it that he could have seen: the note does not speak of an answer.
  const empty = setUp([plan(PARTS, "in_progress", "pending", "pending"), call("weather"), say(""), say(""), say(""), say("")], [reads("weather", "4 degrees")]);
  await empty.run(MORNING);
  assert.equal(empty.pushes(), 2);
  assert.doesNotMatch(empty.note(), /answer above/);
});

test("E-2742: an \"OK\" to one check never takes the place of the answer when another check follows", async () => {
  // The plan check first ("OK", with the plan left as it is), then the note about the open plan.
  const t = setUp([plan(PARTS, "in_progress", "pending", "pending"), call("weather"), call("agenda"), say(BRIEF), say("OK"), say("OK"), say("OK"), say("OK")], [reads("weather", "4 degrees"), reads("agenda", "9:30 dentist")]);
  const r = await t.run(MORNING);
  assert.ok(r.text.startsWith(BRIEF), r.text);
  // Two of the older checks: the plan, then the document nobody made.
  const told = "The offer names three prices: 40 for a cut, 90 for a colour and 25 for a child. It is good until March.";
  const doc = setUp([plan(["Write the offer"], "pending"), say(told), say("OK"), say("OK"), say("OK"), say("OK")], []);
  assert.ok((await doc.run("Make a Word document with my offer: cut 40, colour 90, child 25")).text.startsWith(told));
});

// ---- E-2743: a check that says no ----

function computer(command: string, output: string, ...answers: FakeStep[]) {
  const ran: string[] = [];
  const tool: Tool<any> = {
    name: "run_command", description: "Runs a command on his computer.", risk: "consequential", input: z.object({ command: z.string() }),
    run: async (i: { command: string }) => { ran.push(i.command); return i.command === command ? { text: `exit code 1\nstderr:\n${output}`, failed: true } : { text: "exit code 0\nv24.1.0", failed: false }; },
  };
  return { ...setUp([call("run_command", { command: "node --version" }), call("run_command", { command }), ...answers], [tool], { IMPEX_AUTONOMY: "full" }), ran };
}
for (const [said, command, output, answer] of [
  ["Is ffmpeg installed, and which Node version do I have?", "ffmpeg -version", "ffmpeg: command not found", "You have Node 24.1.0. ffmpeg is not installed."],
  ["See if there is a backup from today in /srv/backup", "test -f /srv/backup/today.tar", "", "There is no backup from today."],
  ["Run the tests in the shop folder and tell me if they pass", "npm test", "1 of 12 failed: the total is wrong", "No: 1 of 12 tests fails, the one for the total."],
] as const) {
  test(`E-2743: a check that says no is the answer, not unfinished work: "${said}"`, async () => {
    const t = computer(command, output, say(answer), call("run_command", { command: "winget install it" }), say("It is there now."));
    const r = await t.run(said);
    assert.equal(t.pushes(), 0);
    assert.ok(r.text.startsWith(answer), r.text);
    assert.deepEqual(t.ran, ["node --version", command], "nothing was changed to make it say yes");
  });
}

test("E-2752: \"don't fix anything\" keeps the no as the answer; \"if not start it\" sends the job on until it is started", async () => {
  const no = "No: 1 of 12 tests fails, the one for the total.";
  const told = computer("npm test", "1 of 12 failed: the total is wrong", say(no), call("run_command", { command: "node fix.js" }), say("They pass now."));
  const r = await told.run("Do the tests in shop pass? Do not fix them, just tell me.");
  assert.equal(told.pushes(), 0);
  assert.ok(r.text.startsWith(no), r.text);
  assert.deepEqual(told.ran, ["node --version", "npm test"]);
  const start = computer("docker info", "Cannot connect to the Docker daemon", say("Docker is not running."), call("run_command", { command: "systemctl start docker" }), say("Docker was not running. It runs now."));
  const s = await start.run("Is docker running? If not start it");
  assert.equal(start.pushes(), 1);
  assert.ok(start.ran.includes("systemctl start docker"), start.ran.join(" | "));
  assert.match(s.text, /It runs now/);
});

test("E-2743: he asks whether something is so, or he does not", () => {
  for (const said of ["Is ffmpeg installed", "is my site up?", "Do the tests in shop pass?", "Can you check if python 2 is still on this machine", "check whether the printer answers", "Run the tests and tell me if they pass", "I want to know if nginx runs", "look on my computer, is Node there?", "Did anything change in the repo?", "Hasn't the backup run yet?"])
    assert.equal(asks.asksWhether?.(said), true, said);
  for (const said of ["Install ffmpeg", "Install ffmpeg if you can", "Run the tests and fix them if they fail", "What does notes.txt on my desktop say?", "Which Node version do I have?", "Can you read me notes.txt?", "Do the taxes and put them in a folder", "Summarize C:\\notes.txt", "Build the site and do a test run"])
    assert.equal(asks.asksWhether?.(said), false, said);
});

test("E-2743: a look that only stood in the way of what he wants to know gets another way, as in any job", async () => {
  const t = computer("type notes.txt", "The system cannot find the file specified.", say("I could not find notes.txt."), call("run_command", { command: "type OneDrive\\notes.txt" }), say("It says: milk, bread, call Ana."));
  const r = await t.run("What does notes.txt on my desktop say?");
  assert.equal(t.pushes(), 1);
  assert.match(r.text, /call Ana/);
});

test("E-2743: a command that was to do something and failed is still tried another way", async () => {
  const t = computer("winget install ffmpeg", "no package found", say("The installation failed."), call("run_command", { command: "choco install ffmpeg" }), say("ffmpeg is installed now, through Chocolatey."));
  const r = await t.run("Install ffmpeg on my computer");
  assert.equal(t.pushes(), 1);
  assert.match(r.text, /through Chocolatey/);
  assert.match(t.note(), /change nothing to make it say yes/);
});

// ---- E-2744: a job the server hands to this PC ----

test("E-2744: the server hears at once that every model is at its limit; pc_do gives this PC 20 minutes and hears of no wait", async (ctx) => {
  const TOKEN = "t".repeat(32);
  for (const unattended of [false, true]) {
    const limits = Array.from({ length: 200 }, (): FakeStep => ({ fail: { status: 429, retryAfterMs: 2 * 3_600_000, message: "rate limit reached" } }));
    const t = setUp([call("agenda"), ...limits], [reads("agenda", "9:30 dentist")]);
    const srv = await startHttpServer(t.app, { token: TOKEN, port: 0 });
    ctx.after(() => srv.close());
    const res = await fetch(`http://127.0.0.1:${srv.port}/v1/messages`, {
      method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "What is in my calendar, and is there a clash?", stream: true, via: "phone", ...(unattended ? { unattended: true } : {}) }),
    });
    const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as { type: string });
    assert.equal(t.log().filter((l) => l.event === "build_waits_for_model").length, 0, unattended ? "scheduled work" : "his own message");
    assert.equal(events.filter((e) => e.type === "wait").length, 0);
  }
});

// ---- E-2745, E-2746 ----

test("E-2745: a refusal is asked about once and not argued with; a filter's false alarm in a harmless job goes on", async () => {
  const refuses: FakeStep = { reply: "", stopReason: "refusal" }, start = () => [plan(PARTS, "in_progress", "pending", "pending"), call("weather"), refuses];
  const tools = () => [reads("weather", "4 degrees"), reads("agenda", "9:30 dentist"), reads("mail", "nothing new")];
  const twice = setUp([...start(), refuses, refuses, refuses], tools());
  await twice.run(MORNING);
  assert.equal(twice.pushes(), 1);
  assert.match(twice.note(), /something you will not do, say so plainly/);
  assert.doesNotMatch(twice.note(), /Do not stop/);
  const said = setUp([...start(), say("I will not go on with this. The weather: 4 degrees."), say("OK"), say("never asked")], tools()); // the older plan check asks once
  assert.match((await said.run(MORNING)).text, /^I will not go on with this/);
  assert.equal(said.pushes(), 1);
  const alarm = setUp([...start(), call("agenda"), call("mail"), plan(PARTS, "done", "done", "done"), say("4 degrees, the dentist at 9:30, no new mail.")], tools());
  assert.equal((await alarm.run(MORNING)).status, "done");
});

test("E-2746: a scheduled job that goes in circles is told so once, a job he watches twice", async () => {
  const same: Tool<any> = { name: "look_up", description: "Looks something up.", risk: "read_only", input: z.object({ what: z.string() }), run: async (i: { what: string }) => `${i.what}: ${"a fact about it. ".repeat(8)}` };
  for (const [h, times] of [[{ unattended: "a scheduled task", request: MORNING }, 1], [{}, 2]] as const) {
    const t = setUp([plan(PARTS, "in_progress", "pending", "pending"), ...Array.from({ length: 400 }, (_, i) => call("look_up", { what: ["a", "b"][i % 2]! }))], [same]);
    await t.run(MORNING, h);
    assert.equal(t.log().filter((l) => l.event === "build_goes_on" && l.circles === true).length, times);
  }
});

test("E-2747: a job the server handed over is not sent back to work when the server is about to give it up", async () => {
  for (const [h, minutes, times] of [[{ handed: {} }, 8, 0], [{ handed: {} }, 5, 2], [{}, 8, 2]] as const) {
    let late = 0;
    const slow: Tool<any> = { name: "slow_look", description: "Looks something up on his computer.", risk: "read_only", input: z.object({ what: z.string() }), run: async (i: { what: string }) => { late += minutes * 60_000; return `About ${i.what}.`; } };
    const t = testApp({ gemini: [plan(PARTS, "in_progress", "pending", "pending"), call("slow_look", { what: "a" }), call("slow_look", { what: "b" }), ...Array.from({ length: 6 }, () => say("The first part is done; the rest is still open."))], groq: [] },
      { IMPEX_PROVIDERS: "gemini", IMPEX_AUTONOMY: "auto" }, { extraTools: [slow], now: () => Date.parse("2026-12-30T19:00:00Z") + late, sleep: async () => {} });
    const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), MORNING, { approve: async () => true, ...h });
    const pushes = fs.readFileSync(path.join(t.dataDir, "log.jsonl"), "utf8").split("\n").filter((l) => l.includes("build_goes_on")).length;
    assert.equal(pushes, times, `${"handed" in h ? "handed over" : "his own"}, ${2 * minutes} minutes`);
    assert.match(r.text, /^The first part is done/);
    assert.equal(r.status, "incomplete");
  }
});

// ---- E-2749: "ask me first" and its opposite in the same words ----

test("E-2749: \"send it without my ok\" and \"don't stop until I say so\" are no wish to be asked", () => {
  for (const said of [
    "put them live without my yes", "Don't stop until it's done, do everything without asking me", "dont stop and do everything without asking me", "don't wait for my ok, just send it", "you don't need my permission", "you do not need my approval for anything",
    "you have my permission to send it", "no need to get my ok", "don't ask me, don't wait for my ok, just do it", "Don't stop until I say so", "keep going until I tell you to stop", "run it every hour until I say stop", "don't have me approve every step", "never wait for my answer",
    "you never have to ask me", "clients ask me for invoices, make a template", "tell Sam to wait for my ok", "When I say tomorrow I mean Friday", "remind me when I pick up the kids", "show me the first 10 emails and send them to Ana", "I need to confirm my appointment with the dentist, call them",
    "I'm not around, finish it without asking me", "stop asking me and do everything without my ok", "don't come back to me until it is done", "don't stop before everything is done", "book me a table first, then email Bob",
    // Somebody else's "me": a mail he pasted, a message he dictates.
    "Reply to this email and send it:\n\nHi Mike,\ncan you get back to me with some options before booking the hall?\nThanks, Ana", "Reply to Ana: \"Hi, can you send me the quote before you leave?\"", "Text Ana: check with me before you buy the tickets", "write to the landlord that he has to ask me before he comes in",
  ]) assert.equal(hesitation.wantsASay?.(said), false, said);
  for (const said of [
    "nothing goes out without my ok", "never delete a file without checking with me first", "don't buy anything, big or small, without asking me", "don't book and pay without asking me", "no emails without my ok", "stop and ask me before you pay", "don't forget to ask me before you send it",
    "don't book it ask me first", "Don't ask me anything until you have the list, then ask me which one", "don't ask me now and wait for my ok before sending", "send it when you have my ok", "you have my ok for the first part, but ask me before the second", "let me see them first, then book",
    "I want to read it before you send it", "show it to me before you send it", "show me the list first, then delete them", "look it up and tell me before you buy", "give me a few ideas and wait for my pick",
    "never do the final step without asking me", "never delete, move or rename a file without asking me", "you cant send it without my ok", "stop sending emails without my ok", "plan a trip but come back to me with the dates before booking", "dont finalize this unless i explicitly approve",
    "if i dont say yes then dont finish", "run the last bit past me before you commit", "dont go ahead unless i give the go ahead", "I'll do the last step myself",
    "Reply to this email, but show me the reply before you send it: \"Hi, can you send me the quote?\"", "Hi impex,\nplease book the hotel but ask me before you pay.\nThanks, Mike", "Text Sam: we close at 5. But show it to me first",
  ]) assert.equal(hesitation.wantsASay?.(said), true, said);
  // The older check of a needless question goes on sending it back, as before.
  const free = { said: "Write an email to bob@shop.test about the delay and send it without my ok", pending: true, canAct: true };
  assert.equal(hesitation.hesitates("Should I send it?", free), true);
  // Odd long texts cost no time.
  const from = performance.now();
  for (const w of ["not a ", "do not have to ", "without ", "never stop ", "keep going ", "i want to ", "show it to me ", "when i say ", "you have ", "ask me "]) hesitation.wantsASay(w.repeat(100_000 / w.length));
  assert.ok(performance.now() - from < 3_000);
});

test("E-2749: \"the first one or the second?\" and \"when does your trip start?\" are his to answer, \"what should I do first?\" is not", () => {
  const long = `${LIST}\n\n`;
  for (const end of ["Should I book the first one or the second one?", "Which of the next three trains should I book for you?", "When does your trip start? I need that to book the room.", "The first is the quietest, the second the closest: which one should I book?"]) assert.equal(hisAnswer.endsAskingHim?.(long + end), true, end);
  for (const end of ["What should I do next?", "Should I do the menu or the levels first?", "Which part should I do first?", "Shall I go on?", "Should I start with the booking?", "Would you like me to go on with the rest?"]) assert.equal(hisAnswer.endsAskingHim?.(long + end), false, end);
});
