// What the live run of 56 chat questions showed on 2026-12-31 (evals/smart-live.ts, docs/evals/smart-live-2026-12-31.md):
// the answers were right, and around them IMPEX did work nobody had asked for. Each case below is one of those, held here
// without a model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { requestedDeliverables } from "../../src/brain/deliverables.ts";
import { readFile } from "node:fs/promises";
import { UNSEEN_DRAFT, asFirstAnswer } from "../../src/brain/unseen-draft.ts";
import { COMPACT_SYSTEM_PROMPT, SYSTEM_PROMPT } from "../../src/orchestrator.ts";
import { TOLD_ONLY, onlyTells } from "../../src/shared/common-sense.ts";
import { SongDesk, songCheck } from "../../src/tools/builtin/song.ts";

const kinds = (t: string) => requestedDeliverables(t).map((d) => d.kind as string);

// E-2900. "If 5 machines take 5 minutes to make 5 widgets, how long do 100 machines take?" was told "This asks for an app.
// Finished means: it builds, its tests pass ...", and the answer to a riddle became a project with a test file and a README
// (102 s, 23 model calls). The verb stands in the scene the question describes; nobody ordered anything.
test("E-2900: a question about a scene in which something is made orders nothing", () => {
  for (const t of [
    "If 5 machines take 5 minutes to make 5 widgets, how long do 100 machines take to make 100 widgets?",
    "A factory can make 12 widgets an hour. How many does it make in a 7.5 hour shift?",
    "If I make a calculator in Python, should I use eval?",
    "My friend wants to build an app like Uber, how much would that cost him roughly?",
    "Suppose you create a tool that flips a coin 10 times; what's the chance of 10 heads?",
    "A baker needs to make a dashboard of 24 cupcakes in a 6 by 4 grid. How many edges touch?",
    "The company wants to create a report by Friday. Is 3 days enough for 40 pages at 2 pages an hour?",
    "Three students build a website in 12 days. How long would four students take?",
    "She said she would make a spreadsheet of the costs, but who checks it?",
    "When people design a landing page, what do they usually put first?",
    "Engineers at the plant produce a report each week; why would it take longer in winter?",
  ]) assert.deepEqual(kinds(t), [], t);
});

test("E-2900: an order stays an order when a question follows it or words it", () => {
  for (const [t, kind] of [
    ["Make me a tip calculator. What should the default tip be?", "app"],
    ["Build a website for my bakery, ok?", "website"],
    ["Can you build me a calculator for mortgage payments?", "app"],
    ["could you make a spreadsheet of my workouts?", "spreadsheet"],
    ["Please create a presentation about bike safety. Is six slides enough?", "presentation"],
    ["I need you to build a dashboard for my sales, what do you need from me?", "app"],
    ["Hey, make me a landing page for the shop. How long will it take?", "website"],
    ["The old one broke. Build me a new calculator app, will you?", "app"],
  ] as const) assert.ok(kinds(t).includes(kind), `${t} -> ${kinds(t).join(", ") || "nothing"}`);
});

// E-2901. Every answer is held against the song desk (ADR-0378). An answer that put its result in bold ("it's **5:00 PM in
// London**") read as "it is the song “5:00 PM in London”": the runtime looked that "song" up at the music services, and the model
// got "Their words could not be held against the text of ..." about a time zone. Seen on 2 of 56 questions.
const look = (asked: string, answer: string) => songCheck(new SongDesk(), "c1", { asked, answer, since: 0, said: [], answered: "" }, Date.now()).look?.input.guess;

test("E-2901: an answer with its result in bold names no song", () => {
  for (const [asked, answer] of [
    ["what time is it in london when its noon in new york", "London is 5 hours ahead of New York (GMT vs EST). So when it's noon in New York, it's **5:00 PM in London**."],
    ["how tall is that one in feet?", "**Aconcagua: ~22,858 feet** (6,967 m × 3.28084 = 22,857.6 ft, which rounds to the 22,858 ft figure Wikipedia gives)."],
    ["which planet is the biggest one", "It's **Jupiter**. That's **The Gas Giant** of the solar system."],
    ["is the capital of australia sydney", "No. It's **Canberra, Australian Capital Territory**."],
    ["my favourite book is dune by frank herbert", "Great pick. It's **Dune** by Frank Herbert, 1965."],
    ["we watched the film heat by michael mann last night", "A classic. That's **Heat** by Michael Mann, 1995."],
  ] as const) assert.equal(look(asked, answer), undefined, asked);
});

test("E-2901: a line somebody typed is still held against the song an answer names", () => {
  assert.equal(look("im blue da ba dee da ba di", "That's **Blue (Da Ba Dee)** by Eiffel 65."), "Eiffel 65 - Blue (Da Ba Dee)");
  assert.equal(look("is this the real life is this just fantasy", "That's “Bohemian Rhapsody” by Queen."), "Queen - Bohemian Rhapsody");
  assert.equal(look("is this the real life is this just fantasy", "That's the opening line of the song “Bohemian Rhapsody”."), "Bohemian Rhapsody");
});

// E-2902. A check sent the first answer back; the second opened with "Correction: my earlier answer cited two addresses I had not
// actually opened." He never saw an earlier answer (moon-distance, 2026-12-31).
test("E-2902: an answer that follows a check does not speak of the try he never saw", () => {
  const moon = "**The Moon averages about 384,400 km (238,855 miles) from Earth**, roughly 30 Earth-diameters.";
  assert.equal(asFirstAnswer(`Correction: my earlier answer cited two addresses I had not actually opened. Here is the same answer with only the sources this task fetched.\n\n${moon}`, "how far is the moon"), moon);
  assert.equal(asFirstAnswer(`**Corrected answer:** ${moon}`, "how far is the moon"), moon);
  assert.equal(asFirstAnswer(`I apologize for the previous reply. ${moon}`, "how far is the moon"), moon);
  assert.equal(asFirstAnswer("Correction: the meeting is at 3.30 pm, not 3 pm.", "when is the meeting"), "The meeting is at 3.30 pm, not 3 pm.");
});

test("E-2902: what is his business stays", () => {
  const moon = "The Moon averages about 384,400 km from Earth.";
  for (const [answer, asked] of [
    [moon, "how far is the moon"],
    [`You're right, my earlier answer was wrong. ${moon}`, "that is wrong, check again"],
    ["My earlier answer still stands.", "how far is the moon"], // nothing would be left
    [`My earlier answer about Mars still holds. ${moon}`, "and the moon?"], // one he has read
    [`The first version of the film was shot in 1927. ${moon}`, "tell me about the film and the moon"],
    [`Autocorrect is a correction tool. ${moon}`, "what is autocorrect"],
  ] as const) assert.equal(asFirstAnswer(answer, asked), answer, answer);
});

test("E-2902: the check that sends an answer back says that he has not seen it", async () => {
  const src = await readFile(new URL("../../src/brain/agent.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /Correct the answer using successful tool results/); // the wording that asked for a "Correction:"
  assert.match(UNSEEN_DRAFT, /has not seen that answer/);
});

// E-2903. "I'm planning a trip: I fly out on May 14 ..." was told, not asked: the model looked the hotel up twice, planned a
// "trip brief" and asked for directions (21 model calls). What the prompt says is here; what a model does with it is measured live
// (`npm run eval:smart:live memory`), not by this test.
test("E-2903: both forms of the prompt say that something told is no job", () => {
  assert.match(SYSTEM_PROMPT, /a message that only tells you something \(a plan, a fact about him\) is no job\. Answer it briefly and remember what lasts\./);
  assert.match(COMPACT_SYSTEM_PROMPT, /what he only tells you is no job/);
});

// E-2903, the part code can settle: which message only tells something. The line in the long prompt alone did not keep a free
// model from searching for "the Marlowe hotel" (2 of 2 runs), and the search then held the note back ("remember ... after
// untrusted content was read"). Such a message now comes with one sentence of its own, as a turned-down answer does (ADR-0379).
test("E-2903: a message that states something and asks for nothing is told apart", () => {
  for (const told of [
    "I'm planning a trip: I fly out on May 14 and fly back on May 23, staying at the Marlowe hotel.",
    "I got the senior manager job at Brightwell today!",
    "My flight to Lisbon lands at 6pm on Friday.",
    "We're moving to Denver in June, by the way.",
    "btw my car's in the shop until Thursday",
    "I had sushi for lunch.",
    "Oh, and the dentist moved my appointment to the 12th.",
  ]) assert.equal(onlyTells(told), true, told);
  for (const asks of [
    "How many nights is my trip?",
    "My sister Priya's birthday is March 9. Remember that.",
    "I'm allergic to peanuts, by the way. Keep that in mind.",
    "I need a hotel in Lisbon for the 14th.",
    "My car's licence plate is 7KLM342, keep it for me.",
    "I want to learn Spanish.",
    "I'd like a table for two on Friday.",
    "My site is down, can you look?",
    "Book the Marlowe for May 14.",
    "I wonder what the weather is like in Lisbon.",
    "I fly out on May 14, so remind me the day before.",
    "From now on always give me temperatures in Celsius only, never Fahrenheit.",
    "The build fails with TypeError: x is undefined in src/app.ts",
    "I have the report at https://example.com/report.pdf",
    "yes",
    "no, the second one",
    "thanks",
    "hi",
  ]) assert.equal(onlyTells(asks), false, asks);
  assert.match(TOLD_ONLY, /asks for nothing/);
});

test("E-2903: the sentence goes with such a message, and with no other", async () => {
  const src = await readFile(new URL("../../src/orchestrator.ts", import.meta.url), "utf8");
  assert.match(src, /toldOnly \? TOLD_ONLY/);
  // An answer to a question of IMPEX's ("Which dates?" - "I fly out on May 14") is part of a job.
  assert.match(src, /const toldOnly = [^\n]*!askedSomething\(answered\)[^\n]*onlyTells\(text\)/);
});
