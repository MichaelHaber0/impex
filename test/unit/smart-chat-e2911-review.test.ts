// Review of PR 548 (E-2911, E-2912): what the independent review found, each seen failing on c8052dac. Pretend models, temp files, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { createMemoryStore } from "../../src/memory/store.ts";
import { createPreferenceLearner, readPreferences } from "../../src/memory/learn.ts";
import { memoryTools } from "../../src/memory/tools.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { TenantStore } from "../../src/public/tenant-store.ts";
import { learnStyle } from "../../src/public/conversation.ts";
import { CODE_IN_REPLY, wantsCodeInReply } from "../../src/shared/code-in-reply.ts";
import { READS_TAKE_BACKS } from "../../src/shared/unit-wish.ts";
import { requestedDeliverables } from "../../src/brain/deliverables.ts";
import { testApp } from "./helpers.ts";

const read = (message: string, dim: string) => readPreferences(message).filter((r) => r.dim === dim).map((r) => `${r.value}/${r.scope}`).join();
const units = (message: string) => read(message, "units");
/** What a take-back reads as. With the switch off nothing does, and his wish holds until the model corrects its note (E-2916) or he says a new one. */
const lifted = (reading: string) => (READS_TAKE_BACKS ? reading : "");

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
  for (const t of ["Use Celsius and Fahrenheit", "Always give me both Celsius and Fahrenheit", "From now on show km and miles", "Always show both units, Celsius and Fahrenheit"]) assert.equal(units(t), "both/always", t);
  assert.equal(units("No more Celsius only, give both"), READS_TAKE_BACKS ? "both/always" : "both/session");
  for (const t of ["Stop using Celsius only", "You can use Fahrenheit again", "Don't use Celsius only", "Forget what I said about Celsius only", "I no longer need metric only"]) assert.equal(units(t), lifted("either/always"), t);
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
    assert.equal(learner.breach(HOT, HOW_HOT, session) === undefined, READS_TAKE_BACKS, `held in ${session}`);
    assert.equal(learner.unitLine(session) === "", READS_TAKE_BACKS);
  }
  assert.deepEqual(memory.current().map((m) => m.value), [READS_TAKE_BACKS ? "either" : "celsius"]);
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
  assert.deepEqual(rules(), [READS_TAKE_BACKS ? "The user takes any unit, metric or US: an earlier wish for one of them is lifted." : "The user wants temperatures in Celsius only, never Fahrenheit."]);
  learnStyle(A, "Use Fahrenheit from now on");
  assert.deepEqual(rules(), ["The user wants temperatures in Fahrenheit only, never Celsius."]); // a new wish ends the old one either way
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

// ---------------------------------------------------------------- his wish and what a model writes about it (E-2916)
const CELSIUS_ONLY = "From now on always give me temperatures in Celsius only, never Fahrenheit.";
/** He asked for Celsius in the conversation "first"; then a model calls `remember`. */
function wished(message = CELSIUS_ONLY) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-wish-")), memory = createMemoryStore(path.join(dir, "memory.json"));
  const learner = createPreferenceLearner({ memory: () => memory, file: path.join(dir, "learning.json") });
  const tools = memoryTools(memory, undefined, { justSaid: (id: string) => learner.justSaid(id) }), ctx = { now: () => Date.now(), signal: new AbortController().signal } as never;
  const run = async (name: string, input: unknown) => String(await tools.find((t) => t.name === name)!.run(input, ctx));
  learner.hear("first", message);
  const wish = learner.current().get("units")!, held = () => ["first", "another"].map((s) => learner.breach(HOT, HOW_HOT, s) !== undefined);
  return { memory, learner, wish, held, forget: (id: string) => run("forget", { id }), says: (text: string, replaces?: string) => run("remember", { text, kind: "preference", ...(replaces ? { replaces } : {}) }) };
}

test("E-2916 a model's text over his wish leaves the wish only while it says the same wish", async () => {
  for (const text of [ // all seen live or written by a free model
    "Michael wants temperatures in Celsius only. Convert any Fahrenheit value to Celsius.", "Michael wants temperatures in Celsius only: any Fahrenheit value is converted, and no Fahrenheit value is put beside it.",
    "Michael does not use Fahrenheit and wants only Celsius temperatures. Convert as needed and omit the Fahrenheit equivalent, even for common values.", "Michael's preference: always give temperatures in Celsius only; never show Fahrenheit values.",
    "Michael wants temperatures in Celsius only; if a Fahrenheit value is given, convert it and show no second unit beside it.", "Michael wants any Fahrenheit temperature converted to Celsius, with no Fahrenheit shown beside it.",
    "If a source quotes Fahrenheit, convert the number to Celsius before telling Michael.", "Michael has requested that no Fahrenheit values appear in answers to him.",
  ]) {
    const { memory, learner, wish, held, says } = wished();
    learner.hear("first", "Good. Make sure you have that saved.");
    assert.match(await says(text, wish.id), /stays as it is/, text);
    assert.deepEqual([held(), memory.get(wish.id)], [[true, true], wish], text);
  }
  for (const text of [
    "Michael regrets the Celsius-only rule; give him Fahrenheit.", "Michael prefers temperatures in Fahrenheit, not Celsius (changed his mind Jan 2027).", "Michael wants temperatures in Fahrenheit only, never Celsius.",
    "Michael wants Celsius only for the weather, and Fahrenheit for cooking.", "Michael wants temperatures in both Celsius and Fahrenheit.", "Michael wants Celsius, but Fahrenheit is fine too.", "Michael wanted Celsius only until he moved back to Boston.",
    "Michael wants fridge temperatures in Celsius.", "Michael no longer cares which unit is used.", "Michael wants temperatures in Celsius only, unless a recipe says otherwise.", "Michael wants temperatures in Celsius, converted to Fahrenheit.", "Michael wants Celsius; if a Celsius value is given, convert it to Fahrenheit.",
    "Michael asked for Celsius only. Celsius is not wanted now.", "Michael wanted Celsius only; he has no problem with Fahrenheit now.", "Michael used Celsius before.", "Michael wants temperatures in Celsius only. Fahrenheit is not banned.",
  ]) {
    const { memory, learner, wish, held, says } = wished();
    learner.hear("first", "honestly, my wife can't read it");
    assert.match(await says(text, wish.id), /^Updated \[/, text);
    assert.deepEqual(held(), [false, false], text); // neither later nor in the conversation in which he had asked for it
    assert.deepEqual(memory.current().map((m) => m.text), [text]);
  }
});

test("E-2916 in the turn he says it no wording of the model unties his wish, short of one that turns it round", async () => {
  const words = "Michael asked for °C everywhere: kitchen, travel, science."; // names places, so later on it would be a correction
  const now = wished();
  assert.match(await now.says(words, now.wish.id), /stays as it is/);
  assert.deepEqual(now.held(), [true, true]);
  const round = wished();
  assert.match(await round.says("Michael wants temperatures in Fahrenheit only.", round.wish.id), /^Updated \[/);
  const later = wished();
  later.learner.hear("first", "What's the weather like?");
  assert.match(await later.says(words, later.wish.id), /^Updated \[/);
});

test("E-2916 a note the model writes beside his wish ends it when it says so, and not when it is about something else", async () => {
  for (const text of [
    "Michael prefers temperatures in Fahrenheit, not Celsius (changed his mind Jan 2027; give Fahrenheit, converting from Celsius sources if needed).", // seen live, without `replaces`
    "Michael wants temperatures in Fahrenheit again.", "Michael has changed his temperature preference and now wants Fahrenheit instead of Celsius.", "Michael has dropped the Celsius-only rule and now accepts Fahrenheit.",
    "Michael asked to switch back to Fahrenheit for temperatures.", "Michael prefers Fahrenheit over Celsius for temperatures.", "Michael wants temperatures in Fahrenheit now (Celsius only was his earlier rule).",
    "Michael wants temperatures in both Celsius and Fahrenheit.", "Michael wants both Celsius and Fahrenheit side by side.", "Michael wants both units, not Celsius only.",
  ]) {
    const { memory, learner, wish, held, says } = wished();
    learner.hear("first", "you know what, F is easier for me after all");
    assert.ok((await says(text)).includes(`[${wish.id}] "${wish.text}", now marked outdated`), text);
    assert.deepEqual(held(), [false, false], text);
    assert.equal(memory.get(wish.id)?.supersededBy, memory.current()[0]!.id); // kept for the record
  }
  // No new wish in it, only a take-back: with the switch off it is one more note, and the model has to correct or forget his.
  for (const text of ["Michael says the Celsius-only rule was a mistake.", "Michael took back his Celsius-only rule.", "Michael dropped the Celsius-only thing."]) {
    const { held, says } = wished();
    assert.equal((await says(text)).includes("now marked outdated"), READS_TAKE_BACKS, text);
    assert.deepEqual(held(), [!READS_TAKE_BACKS, !READS_TAKE_BACKS], text);
  }
  const again = wished("Show temperatures in Fahrenheit"), old = "Michael prefers Fahrenheit again since his move."; // a note older than the wish, and said once more
  await again.says(old);
  again.learner.hear("first", CELSIUS_ONLY);
  again.learner.hear("first", "my wife can't read it");
  assert.match(await again.says(old), /^Already remembered as .*now marked outdated/);
  assert.deepEqual(again.held(), [false, false]);
  for (const text of [
    "Michael's oven shows only Fahrenheit.", "Celsius-only thermometer order cancelled.", "Michael's son Tom changed his mind and wants Fahrenheit only.", "Michael read Fahrenheit 451 again and liked it.", "Michael's client Acme no longer wants metric only and now wants Fahrenheit.",
    "Michael prefers Fahrenheit for baking.", "Michael cancelled his order for a Celsius-only thermometer.", "Michael's recipe site uses Fahrenheit; convert it for him.", "Michael wants the weather app he is building to show Fahrenheit.", "Michael changed his mind about the trip to Austin.",
    "Michael does not want Fahrenheit; temperatures should be Celsius only. Convert values as needed.", "Michael says the Fahrenheit rule was a mistake.",
    // it speaks of the rule and does not say that it ended
    "Michael does not want the Celsius-only rule dropped.", "Michael does NOT want to drop the Celsius-only rule.", "Michael is thinking about dropping the Celsius-only rule.", "Michael may take back the Celsius-only rule later.", "Michael says the Celsius-only rule was not a mistake.", "Michael's friend thinks the Celsius-only rule was a mistake.",
    "Michael complained that the Celsius-only rule was ignored and Fahrenheit was used.", "Michael asked whether the Celsius-only rule is over.", "Michael has not taken back the Celsius-only rule.",
  ]) {
    const { held, says } = wished();
    assert.doesNotMatch(await says(text), /outdated/, text);
    assert.deepEqual(held(), [true, true], text);
  }
});

test("E-2916 the model is told of the wish that still holds, where its note leaves that open or only a copy went", async () => {
  const { memory, wish, held, says, forget } = wished();
  const copy = "Michael wants temperatures in Celsius only. Convert any Fahrenheit value.", holds = `His own wish [${wish.id}] "${wish.text}" still holds for every answer; only if he took it back, forget that one too.`;
  assert.doesNotMatch(await says(copy), /still holds/);
  for (const text of ["Michael is fine with either unit.", "Michael prefers Fahrenheit for baking.", "Michael wants Fahrenheit next to Celsius in recipes."]) assert.ok((await says(text)).endsWith(holds), text);
  assert.doesNotMatch(await says("Michael's office is in Boston."), /still holds/);
  const idOf = (text: string) => memory.current().find((m) => m.text === text)!.id;
  assert.ok((await forget(idOf(copy))).endsWith(holds)); // the one id a prompt shows is the copy's
  assert.doesNotMatch(await forget(idOf("Michael's office is in Boston.")), /still holds/);
  assert.deepEqual(held(), [true, true]);
  assert.doesNotMatch(await forget(wish.id), /still holds/);
  assert.deepEqual(held(), [false, false]);
  // So does a correction of the copy: it ends the wish it was a copy of.
  const second = wished();
  await second.says(copy);
  second.learner.hear("first", "hm");
  const fixed = await second.says("Michael prefers temperatures in Fahrenheit now.", second.memory.current().find((m) => m.text === copy)!.id);
  assert.match(fixed, /^Updated \[.*now marked outdated/);
  assert.deepEqual([second.held(), second.memory.current().map((m) => m.text)], [[false, false], ["Michael prefers temperatures in Fahrenheit now."]]);
});

test("E-2916 a wish said for good is held in its own conversation no longer than its note", () => {
  const forgotten = wished();
  forgotten.memory.remove(forgotten.wish.id);
  assert.deepEqual([forgotten.held(), forgotten.learner.unitLine("first"), forgotten.learner.styleBlock("first")], [[false, false], "", ""]);
  const elsewhere = wished();
  elsewhere.learner.hear("his phone", "From now on use Fahrenheit for temperatures.");
  assert.match(elsewhere.learner.unitLine("first"), /Fahrenheit only/); // his newest word for good, wherever he said it
  const here = wished("For now give me temperatures in Celsius");
  assert.deepEqual([here.wish, here.held()], [undefined, [true, false]]); // said for now: no note, and held here as before
});

test("E-2911 what a model wrote down of an earlier wish goes with it", async () => {
  const { memory, learner, says } = wished();
  await says("Michael wants temperatures in Celsius only. Convert any Fahrenheit value.");
  await says("Michael's son Tom wants Celsius only.");
  await says("Michael wants Celsius only. He lives in Madrid.");
  const before = memory.current().map((m) => m.text).sort(), kept = ["Michael wants Celsius only. He lives in Madrid.", "Michael's son Tom wants Celsius only."];
  learner.hear("later", "You can use Fahrenheit again");
  assert.deepEqual(memory.current().map((m) => m.text).sort(), READS_TAKE_BACKS ? ["Michael takes any unit, metric or US: an earlier wish for one of them is lifted.", ...kept].sort() : before);
  learner.hear("later", "Use Fahrenheit from now on");
  assert.deepEqual(memory.current().map((m) => m.text).sort(), ["Michael wants temperatures in Fahrenheit only, never Celsius.", ...kept].sort());
  const same = wished("From now on use metric units with me");
  await same.says("Michael wants temperatures in Celsius.");
  await same.says("Michael wants metric units in every answer.");
  same.learner.hear("later", CELSIUS_ONLY);
  for (const text of ["Michael wants temperatures in Celsius.", "Michael wants metric units in every answer."]) assert.ok(same.memory.current().some((m) => m.text === text), text); // the same side: nothing in it is over
  const both = wished("Always give me both Celsius and Fahrenheit");
  await both.says("Michael wants temperatures in both Celsius and Fahrenheit.");
  both.learner.hear("later", CELSIUS_ONLY);
  assert.deepEqual(both.memory.current().map((m) => m.text), ["Michael wants temperatures in Celsius only, never Fahrenheit."]);
});

test("E-2911 on the public line their own sentence, kept beside the wish, goes with it", () => {
  const accounts = new Accounts(":memory:", randomBytes(32)), store = accounts.attach((db, key) => new TenantStore(db, key));
  const a = accounts.createPasswordAccount("a@example.test", hashPasswordSync("correct horse battery"), Date.now())!;
  store.provision(a);
  const A = store.tenant(a), notes = () => A.memories({ limit: 500 }).map((m) => m.text).sort();
  learnStyle(A, CELSIUS_ONLY);
  A.remember({ layer: "preference", text: CELSIUS_ONLY, source: "user" }); // what the line's model did, live on 2027-01-01
  A.remember({ layer: "fact", text: "I live in Madrid and want Celsius only", source: "user" });
  learnStyle(A, "Always Celsius please");
  assert.equal(notes().length, 3);
  learnStyle(A, "You can use Fahrenheit again.");
  if (READS_TAKE_BACKS) assert.deepEqual(notes(), ["I live in Madrid and want Celsius only", "The user takes any unit, metric or US: an earlier wish for one of them is lifted."]);
  else assert.equal(notes().length, 3);
  learnStyle(A, "Use Fahrenheit from now on.");
  assert.deepEqual(notes(), ["I live in Madrid and want Celsius only", "The user wants temperatures in Fahrenheit only, never Celsius."]);
});

test("E-2911 he takes a wish back in everyday words", () => {
  for (const t of [
    "the celsius rule was a mistake, my wife can't read it", "honestly I regret asking for celsius only", "I take back what I said about Celsius", "I was wrong about the celsius rule, fahrenheit is fine", "can you undo the only-metric setting? my recipes are a mess",
    "hey can you turn the unit restriction off? i moved and it's a pain", "okay i give up on the single unit thing", "that one-unit rule was a bad idea. please make it flexible again", "i never should have asked for just one system, can you go back to normal",
    "i know i said only metric, but please go back to mixed units", "can you stop forcing celsius? i'm reading recipes in fahrenheit again", "I changed my mind about the metric only setting",
    "metric only is cancelled, US units are allowed again whenever you need them", "celcius ok again alongside farenheit", "please just use whatever unit makes sense", "we're back in the US so drop the metric stuff", "I don't want the metric rule anymore",
    "Ignore my earlier request about Celsius.", "Scrap the celsius thing, it was a bad idea", "mix the units again like before", "you can mix units again", "the celsius only rule no longer stands", "celcius only is over. farenheit welcome back lol", "I rescind the instruction to use only US units.",
    "You may now use both Celsius and Fahrenheit. The earlier restriction no longer applies.", "ok both metric and imperial are fine again", "ok to mix units again, go for it", "the only-metric rule is off now", "hey you can use fahrenheit again if it fits better", "feel free to use us units again alongside metric", "You can go back to using both metric and US units now.",
    "I think the Celsius rule was a mistake.", "sorry, change of plans: the metric only thing is over", "you no longer need to use only metric", "stop converting everything to metric", "undo the only-us-units thing please", "I take the Celsius rule back", "I was wrong about the celsius rule", "I'm done with the metric rule", "no need to keep everything in metric", "it was a mistake to ask for celsius only", "Forget the only-fahrenheit order from yesterday", "can we lose the only celsius rule?", "change of plans, drop the metric rule", "let's drop the Celsius rule", "let's drop Celsius", "I'm fine with Fahrenheit again", "can we forget Celsius only",
    // small talk, a reason, another question beside it
    "hi, hope you had a good weekend! you can use fahrenheit again", "You can use Fahrenheit again. How hot is it in Austin today?", "drop the celsius rule, and can you remind me about the dentist thursday?", "You can use US units again. The metric thing was for one trip.", "Drop the metric rule, I moved back to Ohio.",
    "Good morning! You can use imperial again.", "You can use Fahrenheit again. Have a great day!", "small thing: forget what I said about metric only", "drop the celsius rule, no reason, haha", "celsius only is over, finally", "use whichever unit fits best now, both are fine again", "You can use metric again. That was temporary.", "scratch that, you can use US units again", "drop the celsius rule, sorry for the trouble", "bring back fahrenheit", "I don't care which unit you use", "any unit is fine with me",
    // as people type on a phone: two halves, no comma
    "drop the celsius rule fahrenheit is fine again", "metric only is over use miles whenever you want", "celsius only was a dumb idea sorry", "fahrenheit only over use celsius again whenever better", "us units only was a mistake metric back on the table again sorry",
  ]) assert.equal(units(t), lifted("either/always"), t);
  for (const t of ["just for now, drop the celsius only thing", "can you switch the only-metric setting off for now?"]) assert.equal(units(t), lifted("either/session"), t);
  assert.equal(units("I'd like Fahrenheit back."), "fahrenheit/always");
});

test("E-2911 a take-back ends the wish for the unit it names, and no other", () => {
  const ENDS = ["Forget X.", "Forget about X.", "Drop X.", "Never mind X.", "You don't have to use X.", "You don't have to stick to X anymore.", "Forget X, it's useless.", "I don't need X", "the X rule was a mistake", "stop forcing X on me", "Stop converting everything to X."];
  const ALLOWS = ["You can use X again", "I don't mind X", "X is fine with me", "you can use X again if it fits better", "hey, X is allowed again"]; // here the unit named is the one that had to stay away
  for (const [wish, own, other] of [
    [CELSIUS_ONLY, "Celsius", "Fahrenheit"], ["From now on always give me temperatures in Fahrenheit only, never Celsius.", "Fahrenheit", "Celsius"], ["From now on use metric units only with me, never miles.", "metric", "imperial"],
  ] as const) {
    const after = (text: string) => { const w = wished(wish); w.learner.hear("later", text); return w.learner.current().get("units")?.value; };
    const held = wished(wish).wish.value, gone = READS_TAKE_BACKS ? "either" : held;
    for (const t of ENDS) assert.deepEqual([after(t.replace("X", other)), after(t.replace("X", own))], [held, gone], `${own}: ${t}`);
    for (const t of ALLOWS) assert.deepEqual([after(t.replace("X", other)), after(t.replace("X", own))], [gone, held], `${own}: ${t}`);
    for (const t of ["I take back what I said about X", "drop the no X rule", "lift the X restriction"]) assert.equal(after(t.replace("X", other)), gone, `${own}: ${t}`); // he had said "never X"
    assert.equal(after(`Forget ${other}, use ${own}.`), held);
  }
  assert.equal(units("Forget Fahrenheit, use Celsius."), "celsius/always");
});

test("E-2911 a take-back counts only where the whole message is one", () => {
  for (const t of [
    "Just kidding, keep it.", "No wait, don't.", "Wait, no.", "Kidding!", "On second thought, keep it.", "Why would I ever say that?", "In your dreams.", "Nice try.", "Oops, wrong chat.", "What was I thinking?", "Is that ok?", "Or maybe not.", "Never mind.", "Scratch that.", "Actually, leave it on.", "I take that back.", "Said nobody.", "My brother typed this.", "My boss told me to write this.", "Bob: keep it.", "That's over?", "Tell Anna.", "You keep giving me Fahrenheit.", "I keep getting Fahrenheit.",
  ]) for (const back of ["Drop the Celsius rule.", "You can use Fahrenheit again.", "Go back to normal units."]) assert.equal(units(`${back} ${t}`), "", `${back} ${t}`);
  for (const t of [
    "Drop the Celsius rule and you're fired.", "Use Fahrenheit again and I'm switching assistants.", "Drop the Celsius rule, then I delete this app.", "Drop the Celsius rule, when I'm in the US.", "Drop the Celsius rule, for the oven only.", "Drop the Celsius rule, in that one email.", "Drop the Celsius rule, but not for the weather.", "Drop the Celsius rule? I don't think so.", "Forget the Celsius rule... is something I'd never say.", "Can you use Fahrenheit again? No.",
    "Hypothetically, drop the Celsius rule.", "Next week, drop the Celsius rule.", "Example: drop the Celsius rule.", "Translate this, drop the Celsius rule.", "Any unit is fine, as long as it's Celsius.", "drop the celsius rule use fahrenheit if i say so",
  ]) assert.doesNotMatch(units(t), /either/, t);
  assert.match(units("go back to normal units, I want only Celsius"), /^celsius/);
  assert.match(units("go back to normal units, I want only Fahrenheit"), /^fahrenheit/);
  assert.equal(units("drop the celsius rule always use fahrenheit"), "fahrenheit/always");
  const { learner } = wished("From now on always give me temperatures in Fahrenheit only, never Celsius.");
  learner.hear("later", "I'm done with the both units rule");
  assert.equal(learner.current().get("units")?.value, "fahrenheit");
});

test("E-2911 on the public line a take-back ends the wish for the unit it names, and no other", () => {
  const accounts = new Accounts(":memory:", randomBytes(32)), store = accounts.attach((db, key) => new TenantStore(db, key));
  const a = accounts.createPasswordAccount("b@example.test", hashPasswordSync("correct horse battery"), Date.now())!;
  store.provision(a);
  const A = store.tenant(a), notes = () => A.memories({ limit: 500 }).map((m) => m.text);
  learnStyle(A, CELSIUS_ONLY);
  const wish = notes();
  for (const t of ["Forget Fahrenheit, it's useless.", "the fahrenheit rule was a mistake", "I don't need Fahrenheit"]) { learnStyle(A, t); assert.deepEqual(notes(), wish, t); }
  learnStyle(A, "Forget Celsius.");
  assert.deepEqual(notes(), READS_TAKE_BACKS ? ["The user takes any unit, metric or US: an earlier wish for one of them is lifted."] : wish);
});

test("E-2911 a complaint that a wish was not kept, or its repetition, takes nothing back", () => {
  for (const [t, wish] of [
    ["stop giving me fahrenheit, celsius only", "celsius"], ["drop the fahrenheit, i only want celsius", "celsius"], ["forget fahrenheit, only celsius from now on", "celsius"], ["get rid of the inches, i said only metric", "metric"], ["forget the celsius rule, always use fahrenheit", "fahrenheit"],
  ] as const) assert.ok(["", wish].includes(units(t).split("/")[0]!), `${t}: ${units(t)}`);
  assert.equal(units("forget fahrenheit, only celsius from now on"), "celsius/always");
  for (const t of [
    "no more fahrenheit please. i asked for celsius and i meant it.", "I asked for Celsius only and you just gave me Fahrenheit again. Please fix it.", "why is there an F in this answer. i said metric only. still want metric.", "you keep mixing units. i said metric only, so no more inches.",
    "Celsius only, please. I'm not taking back my instruction just because you ignored it.", "switch back to celsius, i said celsius only", "revert that to celsius, i asked for celsius only", "i said metric units, this is a mistake", "my teacher said only metric units, no exceptions",
    "the instructions say metric only, so drop the miles and use kilometers.", "is it a bad idea to use only metric units in a US school?", "why did the US never switch back to metric", "i want to cancel my order for 2 single units", "can i return just one unit? i never wanted two", "we sold both units and the storage unit, drop the listing",
    "Build me an app that shows only Celsius and remove the old units", "the old unit is broken, can i return only the unit and not the cable",
    // he insists on it in the very words of a take-back
    "don't forget the celsius only rule", "never drop the metric only rule", "you dropped the celsius only rule again", "I'm sick of saying it: celsius only", "i don't want both, only celsius", "i don't need both units, celsius only", "stop mixing units, no more both, i said only metric", "don't mix the units again", "you mix the units again, i said metric only", "stop switching to Fahrenheit, I said only Celsius", "stop resetting to both, one unit only", "it was a mistake to allow fahrenheit, celsius only please", "allowing both units was a mistake, only celsius",
    "Can you convert 20 Celsius to Fahrenheit?", "you can see both Celsius and Fahrenheit on my thermometer", "Both Celsius and Fahrenheit were invented in the 18th century",
    "I don't regret asking for Celsius only.", "Never take back what I said about Celsius.",
    "The Celsius rule was not a mistake.", "The Celsius only rule was never a mistake.", "Stop ignoring the Celsius rule.", "I won't take back the Celsius rule.", "I'm not done with the Celsius rule.", "Nobody said the Celsius rule is over.", "Who said the Celsius rule was a mistake?", "Was the Celsius rule a mistake?", "Maybe the Celsius rule was a mistake.", "I'm thinking about dropping the Celsius rule.", "I almost dropped the Celsius rule.", "I might drop the Celsius rule some day.",
    "I would drop the Celsius rule if I were American.", "Bob thinks the Celsius rule was a mistake.", "my sister thinks the one-unit rule is weird but I'm not dropping it", "cancel the reminder about my appointment, not the unit rule", "Did I drop the Celsius rule?", "You act like the Celsius rule is over.", "Don't drop the Celsius rule.", "the celsius rule is over my head",
    "You can use Fahrenheit only when I ask for it.", "you can use fahrenheit again when i tell you", "ignore the celsius rule when i say oven",
    // it went without his word, or is to stay
    "my celsius rule was dropped again", "the celsius rule is off again, fix it", "the celsius rule is no longer working", "the celsius rule was removed, put it back", "I changed my mind about the Celsius rule, keep it", "drop the celsius rule? no way", "scrap that, the celsius rule stays", "reset the celsius rule, you forgot it", "go back to my usual units", "no more unit nonsense please",
    "I was wrong about celsius, it's easy once you get used to it", "I changed my mind about Celsius, I like it now", "I regret dropping the celsius rule", "turn the celsius rule back on", "The rule about Celsius stays. The one about short answers was a mistake.",
    // somebody else's word, one to pass on, one that may come, a book
    "My teacher said the Celsius rule was a mistake.", "My wife says the celsius rule was a mistake, but I like it.", "Honestly I regret asking Bob for Celsius only.", "Tell Anna: I take back what I said about Celsius.", "If I ever take back the Celsius rule, remind me why I made it.", "until i drop the metric only rule, keep to it", "When I no longer want Celsius only, I'll say so.", "I was wrong about Fahrenheit 451, it was published in 1953.",
  ]) assert.doesNotMatch(units(t), /either|both/, t);
});

test("E-2911 the second half of a complaint or of a don't is no wish for the other unit", () => {
  for (const t of [
    "you ignored my wish and gave me Fahrenheit", "you ignored the rule again and gave me both units", "last answer was wrong, used fahrenheit", "the last answer ignored me and gave fahrenheit", "you did it again, gave me Fahrenheit", "you just forgot and put fahrenheit", "you slip and write Fahrenheit again", "you go back and use Fahrenheit again",
    "you keep forgetting and giving me fahrenheit", "stop ignoring me and giving me fahrenheit", "why do you ignore me and use fahrenheit", "don't copy the site and give me fahrenheit", "please never forget and use fahrenheit", "your answers skip the rule and use fahrenheit", "you forget it and drop the celsius rule",
  ]) assert.equal(units(t), "", t);
  for (const [t, wish] of [
    ["it would help if you used Celsius", "celsius"], ["I'd appreciate it if you gave me Celsius", "celsius"], ["start using Celsius", "celsius"], ["you forgot the rule, use Celsius", "celsius"], ["you forgot the rule and please use Celsius", "celsius"], ["stop joking and use Celsius", "celsius"], ["don't use Fahrenheit and use Celsius", "celsius"],
    ["never mind and use Celsius", "celsius"], ["you can relax and use Celsius", "celsius"],
  ] as const) assert.equal(units(t).split("/")[0], wish, t);
});

test("E-2916 end to end: he takes it back in words nobody reads, the model corrects the note, and no later answer is turned round", async () => {
  for (const same of [true, false]) {
    const fix = { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "1", name: "remember", input: { kind: "preference", replaces: "", text: "Michael is back in Boston and wants temperatures in Fahrenheit again." } }] };
    const t = testApp({ gemini: [{ reply: "Done: Celsius only from now on." }, fix, { reply: "Fahrenheit it is." }, { reply: "It was 68 °F in Boston." }, { reply: "It was 20 °C in Boston." }] });
    const first = t.app.orchestrator.createSession(), notes = () => (JSON.parse(fs.readFileSync(path.join(t.dataDir, "memory.json"), "utf8")) as { items: { id: string; dim?: string }[] }).items;
    await t.app.orchestrator.handle(first, CELSIUS_ONLY);
    fix.toolCalls[0]!.input.replaces = notes().find((m) => m.dim === "units")!.id;
    assert.equal((await t.app.orchestrator.handle(first, "I moved home to Boston, nobody here knows what 20 means")).text, "Fahrenheit it is.");
    const r = await t.app.orchestrator.handle(same ? first : t.app.orchestrator.createSession(), "How warm was it in Boston yesterday?");
    assert.equal(r.text, "It was 68 °F in Boston.", same ? "the same conversation" : "a later one");
  }
});
