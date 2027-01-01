// Review of PR 548 (E-2911, E-2912): what the independent review found, each seen failing on c8052dac. Pretend models, temp files, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { createMemoryStore } from "../../src/memory/store.ts";
import { createPreferenceLearner, readPreferences } from "../../src/memory/learn.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { TenantStore } from "../../src/public/tenant-store.ts";
import { learnStyle } from "../../src/public/conversation.ts";
import { CODE_IN_REPLY, wantsCodeInReply } from "../../src/shared/code-in-reply.ts";
import { requestedDeliverables } from "../../src/brain/deliverables.ts";
import { testApp } from "./helpers.ts";

const read = (message: string, dim: string) => readPreferences(message).filter((r) => r.dim === dim).map((r) => `${r.value}/${r.scope}`).join();
const units = (message: string) => read(message, "units");

// ---------------------------------------------------------------- a unit said for good
test("E-2911 a sentence that only holds the word of a unit says nothing about his answers", () => {
  for (const t of [
    "I read Fahrenheit 451 last week", "I like Fahrenheit 451", "I need Fahrenheit 451 for school", "I want Fahrenheit 451 by Friday", "I hate Fahrenheit 451",
    "I need the metric that shows how we do", "I want metric bolts", "I use metric wrenches", "I prefer metric threads on my bike", "I like Celsius, the band", "Use the imperial march as my ringtone",
    "I work in Imperial College", "I know Celsius is better but I grew up with Fahrenheit", "My oven is Fahrenheit only", "My doctor uses Celsius only", "Only metric bolts fit",
    "Use Celsius in Europe and Fahrenheit in the US", "I only run 5 km", "Your answer in metric was great", "Typing mistake: farenheit instead of Fahrenheit", "Show Farenheit instead of Fahrenheit",
    "My teacher never uses Fahrenheit in class, only Celsius.", "The device on my wall displays the temperature in Fahrenheit only.", "I need a label for a medicine bottle that includes the dosage in milligrams and the temperature in Celsius.",
    "I prefer imperial over metric for height", // one quantity: no wish for all of them
  ]) assert.equal(units(t), "", t);
});

test("E-2911 what a thing he orders should show is no wish for his answers, unless he says from now on", () => {
  for (const t of [
    "Build me a weather app. Always show temperatures in Celsius.", "Write a report on the heat wave, always use Fahrenheit.", "The report must be in metric units only", "Make the dashboard metric only",
    "Write the recipe in Fahrenheit only", "Translate this manual, always in metric units", "Write a letter to the customer. Never use Fahrenheit.", "widget: temp in celsius only",
    "Hello, I need a website for our community garden. Please display temperatures in Celsius only for the members.", "Our oven guide says Fahrenheit for bread, use Celsius",
  ]) assert.equal(units(t), "", t);
  assert.equal(units("Write me a poem about the sea. From now on use Celsius."), "celsius/always");
});

test("E-2911 both units at once, and an earlier wish taken back, are read as what they are", () => {
  for (const t of ["Use Celsius and Fahrenheit", "Always give me both Celsius and Fahrenheit", "From now on show km and miles", "No more Celsius only, give both", "Always show both units, Celsius and Fahrenheit"]) assert.equal(units(t), "both/always", t);
  for (const t of ["Stop using Celsius only", "You can use Fahrenheit again", "Don't use Celsius only", "Forget what I said about Celsius only", "I no longer need metric only"]) assert.equal(units(t), "either/always", t);
});

test("E-2911 his wishes are read in the words people use for them", () => {
  for (const [t, value] of [
    ["Please answer in Celsius from now on, thank you.", "celsius"], ["Celsius from now on. Not Fahrenheit.", "celsius"], ["Metric from now on. Not miles, not feet, not pounds.", "metric"],
    ["I use centimeters every day, so always reply in metric.", "metric"], ["I'm from Europe so Celsius please, always", "celsius"], ["I only think in Fahrenheit", "fahrenheit"], ["set units to metric", "metric"],
    ["Starting now, answer in Celsius", "celsius"], ["No Fahrenheit please", "celsius"], ["I prefer Celsius over Fahrenheit", "celsius"], ["Always give me temperatures in metric", "celsius"],
    ["I live in the US, so imperial please, never metric.", "imperial"], ["What's 100 F? I use Celsius", "celsius"],
  ] as const) assert.equal(units(t), `${value}/always`, t);
  assert.equal(units("How hot is the sun, in Celsius only"), "celsius/session");
  assert.equal(units("Use Celsius for this one"), "celsius/session");
});

test("E-2911 somebody else's word, or an order to be passed on, is no wish of his: not for a unit, not with never", () => {
  for (const t of [
    "He told me: always use metric units", "My boss says: use Fahrenheit only", "My teacher said, always use metric", "As the professor said, always use metric", "Dad always says, use Fahrenheit", "They told us: from now on metric",
    "In Europe they say, use Celsius", "My doctor told me, always use Celsius", "I was told, always use metric", "He came by and said, always use metric", "Always use metric, my teacher told me", "According to my boss, always use metric",
    "NASA's rule: always use metric", "Rule of the lab: metric only", "Company policy, always use metric", "The teacher's order was: always Celsius, never Fahrenheit", "Our style guide says:\n- always use metric units\n- never use feet", "Bob: from now on only Celsius please",
    "Tell Bob: from now on use Celsius", "Text Sarah: use Celsius from now on", "Tell the team, always use metric", "Let the class know: always use metric units", "Can you message my dad, always use Fahrenheit", "Write on the board: metric only from now on",
    "I told my brother, always use Celsius", "I keep telling my students: always use metric", "I said to her, always Fahrenheit", "Every scientist will tell you, always use metric", "Most doctors say, always use Celsius", "As per my contract, always use metric", "Rules of the gym, always use metric", "Let the class know, always use metric units", "Write on the board, metric only from now on", "Make a poster: From now on, metric!", "Put on the label: Celsius only from now on",
  ]) assert.equal(units(t), "", t);
  for (const t of ["Tell the team, never use emojis", "My editor's rule, never use bullet points", "Company policy, never use slang", "Remind Tom, never use emojis", "I told my son, never use slang", "At work, never use emojis", "When I write to clients, never use emojis"]) assert.deepEqual(readPreferences(t), [], t);
});

test("E-2911 a unit for one subject, place or time, or another unit beside it, is no wish for every answer", () => {
  for (const t of [
    "When I ask about cooking, always use Fahrenheit", "For recipes always use Fahrenheit", "Always use Celsius for the weather", "When I'm in Europe, always use Celsius", "For baking, always Fahrenheit", "Until Friday, always use metric", "At the gym, always use pounds and miles",
    "Always use Celsius unless I ask about cooking", "Always use Celsius for the weather and Fahrenheit for cooking", "From now on Celsius, but Fahrenheit when I cook", "I'm British: always metric but miles for roads and pints for beer",
    "From now on metric, only my height in feet", "Always Celsius, except for recipes", "Always use metric, except miles for driving", "Always use metric units, with miles in brackets", "Always use metric, and add miles too", "Always Celsius, but for cooking use Fahrenheit", "always metric but body weight in pounds", "This week, always use metric", "Always Celsius, only for cooking Fahrenheit",
  ]) assert.equal(units(t), "", t);
});

test("E-2911 a reason, a complaint or a label of his own beside the wish leaves it his", () => {
  for (const [t, value] of [
    ["Listen: always use metric units", "metric"], ["One thing: Celsius only", "celsius"], ["Note: from now on use Celsius", "celsius"], ["New rule for all answers: always metric", "metric"], ["I said it twice: always Celsius", "celsius"], ["So, as I said, always use Celsius", "celsius"],
    ["I told you, always use Celsius", "celsius"], ["I already asked for it: always metric", "metric"], ["You wrote miles again, from now on metric please", "metric"], ["I moved to the US: always use Fahrenheit now.", "fahrenheit"], ["For the last time, always use Celsius!", "celsius"],
    ["If you can, always use metric", "metric"], ["In Canada we use metric, so from now on always metric", "metric"], ["Change of plans: always Fahrenheit", "fahrenheit"], ["Always use metric unless I say otherwise", "metric"], ["Always use metric unless I ask for miles", "metric"],
    ["Whenever you give me temperatures, always use Celsius", "celsius"], ["Find me a flight to Rome, and from now on always use Celsius", "celsius"], ["Remind me at 10:30 to call Bob, and from now on always use Celsius", "celsius"], ["From now on always use Celsius. Tell Bob: I'm late", "celsius"], ["Hey :) from now on Celsius please", "celsius"], ["I want this in every answer: always Celsius", "celsius"], ["what I want: always Celsius", "celsius"], ["Always use Celsius, my old oven is in Fahrenheit", "celsius"],
    ["I asked for metric yesterday, always use metric", "metric"], ["Every answer should follow this: always metric", "metric"], ["From now on always metric, so give me distances in kilometers", "metric"], ["Thanks for telling me, but from now on use Celsius", "celsius"],
    ["Always use metric because my teacher said so", "metric"], ["New rule:\nalways metric", "metric"],
    ["hey, from now on all your answers should use Celsius", "celsius"], ["new rule: all your answers from now on should use Fahrenheit", "fahrenheit"], ["complaint: your last answer used feet, so from now on all your answers should use metric", "metric"],
    ["your last answer said 20 and I was lost, so from now on always Fahrenheit", "fahrenheit"], ["quick one: always use imperial, especially for weights", "imperial"],
  ] as const) assert.equal(units(t), `${value}/always`, t);
  for (const t of ["I told you, never use emojis", "Never use emojis, at my age"]) assert.deepEqual(readPreferences(t).map((r) => `${r.value}/${r.scope}`), ["none/always"], t);
});

function rig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-units-review-")), memory = createMemoryStore(path.join(dir, "memory.json"));
  return { memory, learner: createPreferenceLearner({ memory: () => memory, file: path.join(dir, "learning.json") }) };
}
const HOT = "Paper autoignites at about 233 °C (451 °F).", HOW_HOT = "At what temperature does paper catch fire?";

test("E-2911 a wish for one unit is held until he lifts it; without one the lifting words save nothing", () => {
  const { memory, learner } = rig();
  learner.hear("s1", "You can use Fahrenheit again");
  assert.deepEqual(memory.current(), [], "there was no wish to lift");
  learner.hear("s1", "From now on always Celsius, never Fahrenheit.");
  assert.ok(learner.breach(HOT, HOW_HOT, "s2"));
  learner.hear("s2", "You can use Fahrenheit again");
  for (const session of ["s2", "s3", undefined]) {
    assert.equal(learner.breach(HOT, HOW_HOT, session), undefined, `held no longer in ${session}`);
    assert.equal(learner.unitLine(session), "");
  }
  assert.deepEqual(memory.current().map((m) => m.value), ["either"]);
  learner.hear("s3", "From now on give me both Celsius and Fahrenheit");
  assert.equal(learner.breach(HOT, HOW_HOT, "s4"), undefined);
  assert.match(learner.unitLine("s4"), /both unit systems/);
  assert.doesNotMatch(learner.unitLine("s4"), /converted/);
});

test("E-2911 the public line lifts a wish too, and saves none of the sentences that are no wish", () => {
  const accounts = new Accounts(":memory:", randomBytes(32)), store = accounts.attach((db, key) => new TenantStore(db, key));
  const a = accounts.createPasswordAccount("a@example.test", hashPasswordSync("correct horse battery"), Date.now())!;
  store.provision(a);
  const A = store.tenant(a), rules = () => A.recall("hello").rules.map((m) => m.text);
  for (const t of ["You can use Fahrenheit again", "I read Fahrenheit 451 last week", "I want metric bolts", "Build me a weather app. Always show temperatures in Celsius."]) learnStyle(A, t);
  assert.deepEqual(rules(), []);
  learnStyle(A, "Always give me temperatures in Celsius, never Fahrenheit.");
  assert.deepEqual(rules(), ["The user wants temperatures in Celsius only, never Fahrenheit."]);
  learnStyle(A, "You can use Fahrenheit again");
  assert.deepEqual(rules(), ["The user takes any unit, metric or US: an earlier wish for one of them is lifted."]);
});

test("E-2911 \"never ...\" beside a thing he orders is about that thing; with from now on, or alone, it is his wish", () => {
  for (const t of ["Write a bio for my page, never use bullets", "Write a letter to my landlord. Never use emojis.", "In my app, never use emojis", "Draft the newsletter and never use bullet points"]) {
    assert.deepEqual(readPreferences(t).filter((r) => r.scope === "always"), [], t);
  }
  assert.equal(read("Never use emojis", "emoji"), "none/always");
  assert.equal(read("Write a bio for my page. From now on never use emojis with me.", "emoji"), "none/always");
});

// ---------------------------------------------------------------- a small piece of code, and a second wish beside it
const small = (t: string) => wantsCodeInReply(t) && requestedDeliverables(t).length === 0;

test("E-2912 a second wish beside the code makes it an ordinary message: its reminder, text or search keeps its tools", () => {
  for (const t of [
    "Write a function that adds two numbers and remind me at 5 to call Bob", "Write a regex for emails and text Sarah that I'm late", "Write a bash one-liner to list big files and set a timer for 10 minutes",
    "Write a regex for phone numbers and add milk to the shopping list", "Give me a SQL query for the top customers, and then check the weather for tomorrow", "Write a SQL query for active users and then put a meeting on Friday at 3",
    "Write me a Python function for prime numbers and play some jazz", "Write a python function for fibonacci and turn it into a PDF", "Write a python class for a bank account and a readme", "Write a SQL query for last month's sales and give me the numbers",
    "Write a function that adds two numbers and wake me at 6", "Write a regex for emails, and when does the next train to Boston leave?", "Write a function that adds two numbers and keep an eye on the price of Nvidia",
    "Write a python function for primes. In 10 minutes check the oven.", "Write a function that adds two numbers as well as a flyer for the yard sale", "write a js function for slugs remind me to eat at 5", "write a js function for slugs (and remind me to eat)",
    "After you write a function that adds two numbers, text Bob that it's ready", "Write a python function for primes\n- call the bank at 3\n- buy milk", "Why does this fail? Also remind me at 5 to call Bob.\n```js\nconst x = a.map(f)\n```",
    "Explain this. I need a hotel in Rome too.\n```js\nconst x = a.map(f)\n```", "Write a function that adds two numbers, also the weather in Rome", "Write a regex for emails. Any good pharmacy near me?",
  ]) assert.equal(small(t), false, t);
});

test("E-2912 what is said about the code itself keeps it a small question", () => {
  for (const t of [
    "Write a Python function that takes a list of integers and returns the two largest, without using sort. Explain how it works.", "write a js function to debounce a callback, 300ms default, no lodash",
    "Write a SQL query that returns the 5 latest orders per customer. Table orders(id, customer_id, created_at).", "Table orders(id, customer_id, total). Write one SQL query for the top 3 customers by total spend in 2026.",
    "hi! could you write a small javascript function that takes an array of numbers and returns the sum of the even ones? thanks!", "css to center a div horizontally and vertically", "I need a function that checks if a number is prime",
    "Write a function that returns the nth fibonacci number, iteratively, and tell me its time complexity", "Write a regex for emails. What does each part mean?", "Write a python class for a stack with push, pop and peek",
    "Write a function that calculates the age from a birthday", "Write a Python function to merge two sorted lists. Don't use heapq.", "Write a python function for primes up to n. My teacher says no libraries.",
  ]) assert.equal(small(t), true, t);
});

test("E-2912 a function, algorithm or expression that is no code stays an ordinary message", () => {
  for (const t of [
    "Write a function for the banquet", "I need a function room for 50 people", "Create an event function for 50 people on Friday", "I need a function to celebrate my dad's 60th", "Create a function in Excel that sums A1 to A5",
    "I want a function that plays music in the living room", "I need a function that turns the lights off at 10", "I need a regular expression of interest letter", "need a simple algorithm to split the dinner bill between 6 of us",
    "we need a better algorithm for seating people at the wedding reception",
  ]) assert.equal(small(t), false, t);
});

test("E-2912 a fault in a program of his is work in that program, not a question about the lines he pasted", () => {
  for (const t of [
    "Fix this error:\n```js\nTypeError: x is not a function\n    at App (src/App.jsx:12:20)\n```", "Why does it crash?\n```\nTraceback (most recent call last):\n  File \"main.py\", line 3, in <module>\n    print(items[5])\nIndexError: list index out of range\n```",
    "The build is broken, fix it:\n```\nsrc/index.ts(4,7): error TS2322: Type 'string' is not assignable to type 'number'.\nconst x: number = 'a';\n```", "Fix the login:\n```js\nfunction login(u) { return fetch('/api/login') }\n```",
    "Change the header to this:\n```html\n<header><h1>Hello</h1></header>\n```\nDoes it look right?", "Replace the function with this one and check that everything still works:\n```js\nfunction add(a, b) { return a + b; }\n```",
    "$ npm run dev\nError: listen EADDRINUSE: address already in use :::3000\nFix it", "Why is it so slow here? Check it.\n```powershell\nGet-Process | Sort-Object CPU -Descending | Select-Object -First 5\n```",
  ]) assert.equal(small(t), false, t);
  assert.equal(small("Fix it.\n```js\nfunction add(a, b) { retrun a + b; }\n```"), true);
});

test("E-2912 a long hostile row of its own words does not slow the reader of a second wish", () => {
  for (const bit of ["and ", "foo(", "please can you ", "a short ", "what does it ", "set a timer ", "replace with ", "file.js:", "a.js: 1", ", then "]) {
    const t0 = performance.now();
    wantsCodeInReply(`write a function ${bit.repeat(600 / bit.length)}`.slice(0, 600));
    wantsCodeInReply(`x = 1;\n${bit.repeat(8000 / bit.length)}`.slice(0, 8000));
    assert.ok(performance.now() - t0 < 400, `${JSON.stringify(bit)}: ${performance.now() - t0} ms`);
  }
});

test("E-2912 end to end: a reminder beside the code is given its tools and no word about answering in the reply", async () => {
  const given = async (said: string) => {
    const t = testApp({ gemini: [{ reply: "Done." }, { reply: "Done." }, { reply: "Done." }] });
    await t.app.orchestrator.handle(t.app.orchestrator.createSession(), said);
    const first = t.gemini.calls[0]!;
    return { note: first.system.includes(CODE_IN_REPLY), reminder: (first.tools ?? []).some((x) => x.name === "list_schedules") };
  };
  assert.deepEqual(await given("Write a function that adds two numbers and remind me at 5 pm to call Bob"), { note: false, reminder: true });
  assert.deepEqual(await given("Write a function that adds two numbers"), { note: true, reminder: false });
});

// ---------------------------------------------------------------- the second turn about the unit of an answer
const WISH = "From now on always give me temperatures in Celsius only, never Fahrenheit.";
const ASKED = "At what temperature does paper catch fire?";
const FIRST = "Paper autoignites at about 233 °C (451 °F). It depends on thickness, humidity and time; thin newsprint can go at 218 °C.";

/** He stated his unit before; now a model answers with the other one and is asked once more. What he gets, and what his conversation holds. */
async function secondTry(...after: Array<Record<string, unknown>>) { return tried(ASKED, FIRST, ...after); }
async function tried(asked: string, first: string, ...after: Array<Record<string, unknown>>) {
  const t = testApp({ gemini: [{ reply: "Noted." }, { reply: first }, ...after] as never });
  const o = t.app.orchestrator;
  await o.handle(o.createSession(), WISH);
  const session = o.createSession();
  const r = await o.handle(session, asked);
  const shown = session.messages.filter((m) => m.role === "assistant" && !m.internal && m.text.trim());
  return { r, calls: t.gemini.calls.length, shown: shown.at(-1)?.text ?? "" };
}

test("E-2911 no model answers the second try about the unit: the first answer goes out as a finished one", async () => {
  const { r, calls, shown } = await secondTry({ fail: { status: 401, message: "bad key" } });
  assert.equal(calls, 3, "it was sent back once");
  assert.match(r.text, /^Paper autoignites at about 233 °C/);
  assert.doesNotMatch(r.text, /fail|verif|could not|stopped/i);
  assert.equal(r.status, "done");
  assert.deepEqual(r.notices.filter((n) => /fail|verif|provider/i.test(n)), []);
  assert.match(shown, /^Paper autoignites/, "his conversation holds the answer he read");
});

test("E-2911 a second try that brings no answer does not take the place of the first", async () => {
  for (const second of ["Understood, I will use Celsius only from now on.", "Got it! Celsius only.", "Sure, which answer do you mean?", "Sure! Which of the 2 do you mean?", "I can't see an earlier answer with Fahrenheit in it.", "Understood: for paper I will use Celsius only."]) {
    const { r, calls, shown } = await secondTry({ reply: second });
    assert.equal(calls, 3, second);
    assert.match(r.text, /^Paper autoignites at about 233 °C/, second);
    assert.equal(r.status, "done", second);
    assert.match(shown, /^Paper autoignites/, second);
  }
});

test("E-2911 an empty or refused second try leaves the first answer, finished and in his conversation", async () => {
  for (const second of [{ reply: "" }, { reply: "I can't say what happens at 233 °C.", stopReason: "refusal" }]) {
    const { r, shown } = await secondTry(second, second);
    assert.match(r.text, /^Paper autoignites at about 233 °C/, JSON.stringify(second));
    assert.equal(r.status, "done", JSON.stringify(second));
    assert.deepEqual(r.notices.filter((n) => /declined|fail|empty|verif/i.test(n)), [], "he is told of no failure: nothing of his failed");
    assert.match(shown, /^Paper autoignites/, JSON.stringify(second));
  }
});

test("E-2911 a second try that answers is the one he reads, however short", async () => {
  for (const [second, text] of [
    ["Paper autoignites at about 233 °C. It depends on thickness, humidity and time; thin newsprint can go at 218 °C.", /^Paper autoignites at about 233 °C\. It/],
    ["233 °C.", /^233 °C\.$/], ["About 230 °C, a little less for newsprint.", /^About 230 °C/],
  ] as const) {
    const { r, shown } = await secondTry({ reply: second });
    assert.match(r.text, text, second);
    assert.equal(r.status, "done", second);
    assert.match(shown, text, second);
  }
  // No word and no figure of the first is left where the whole answer was its value.
  assert.equal((await tried("When does water boil?", "At 212 °F.", { reply: "At 100 °C." })).r.text, "At 100 °C.");
});
