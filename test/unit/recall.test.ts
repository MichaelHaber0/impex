// How both lines find what was said earlier (ADR-0387): word forms, near words, days, and which earlier talk belongs to a message.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inTheirVoice, namesIn } from "../../src/shared/lasting.ts";
import { notesFor } from "../../src/shared/notes.ts";
import { near, stem, wordsOf } from "../../src/shared/words.ts";
import { pastSpan } from "../../src/shared/days.ts";
import { earlier, leadOf, mostOf, rank, readAsk, shelf, talkLine, type Talk } from "../../src/shared/recall.ts";
import { FIRST, saidAt, SECOND, type Person } from "../../evals/recall-cases.ts";

const NOW = Date.parse("2026-12-22T14:00:00Z"); // a Tuesday, 9:00 in New York
const ZONE = "America/New_York";
const DAY = 86_400_000;

// ---- words ---------------------------------------------------------------------------------------------------------

test("the forms of a word are one word", () => {
  for (const same of ["birthday birthdays birthday's bday", "party parties", "invoice invoices invoiced invoicing", "run runs running ran", "book booked booking", "allergy allergies allergic",
    "marry married", "recommend recommended recommendation", "child children", "move moved moving", "shoe shoes", "plan planned planning", "tomato tomatoes", "box boxes", "knife knives", "wife wives", "buy bought",
    "pay paid", "drive drove driven", "size sizes", "class classes", "favourite favorite fav", "colour color", "city cities", "stop stopped stopping", "reservation reserve reserved", "15 15th", "2,150 2150"]) {
    const [first, ...rest] = same.split(" ").map(stem);
    for (const [i, s] of rest.entries()) assert.equal(s, first, `${same.split(" ")[i + 1]} and ${same.split(" ")[0]}`);
  }
  for (const [a, b] of [["news", "new"], ["universe", "university"], ["business", "busy"], ["thing", "the"], ["morning", "more"], ["red", "re"], ["king", "k"], ["string", "str"], ["boss", "bo"], ["ticket", "tick"], ["wedding", "wed"]] as const) assert.notEqual(stem(a), stem(b), `${a} is not ${b}`);
});

test("only words that say something are looked for, and common ones count little", () => {
  assert.deepEqual(wordsOf("what is it that you have for me").map((w) => w.stem), []);
  const w = wordsOf("Can you please find me a good hotel in Lisbon?");
  assert.deepEqual(w.filter((x) => !x.weak).map((x) => x.stem), [stem("hotel"), stem("lisbon")]);
  assert.ok(w.some((x) => x.weak && x.stem === "good"));
});

test("the small words of other languages say nothing either; as a name they do", () => {
  const said = (t: string) => wordsOf(t).map((w) => w.stem);
  assert.deepEqual(said("qué es lo que hay en el cielo"), [stem("cielo")]);
  assert.deepEqual(said("où est la clé de la maison"), [stem("clé"), stem("maison")]);
  assert.deepEqual(said("wo ist der Schlüssel für den Keller"), [stem("Schlüssel"), stem("Keller")]);
  assert.ok(said("my flight to LA is on Friday").includes("la") && said("she studies at MIT now").includes("mit"));
  for (const t of ["my son broke his arm", "the plants die in winter", "when is bin day", "leave a comment on it", "my daughter mia"]) assert.ok(wordsOf(t).some((w) => !w.weak && /^(?:son|die|dy|bin|comment|mia)$/.test(w.stem)), t);
});

test("a note is read the way the person would say it", () => {
  for (const [note, own] of [["The user's sister is called Noa", "my sister is called Noa"], ["User is allergic to peanuts", "I am allergic to peanuts"], ["Shoe size is 10.5", "my Shoe size is 10.5"], ["I hate cilantro", "I hate cilantro"], ["Michael lives in Boston", "my Michael lives in Boston"]] as const)
    assert.equal(inTheirVoice(note), own);
  for (const [note, own] of [["Michael lives in Boston", "I live in Boston"], ["Michael has asthma", "I have asthma"], ["Michael's sister is called Noa", "my sister is called Noa"]] as const) assert.equal(inTheirVoice(note, ["Michael"]), own);
});

test("words that mean nearly the same are near, a different child is not", () => {
  assert.ok(near(stem("couch")).has(stem("sofa")) && near(stem("sofa")).has(stem("couch")));
  assert.ok(near(stem("kid")).has(stem("daughter")) && near(stem("daughter")).has(stem("kid")));
  assert.ok(!near(stem("son")).has(stem("daughter")) && !near(stem("dog")).has(stem("cat")));
  assert.ok(near(stem("sneakers")).has(stem("shoe")));
  assert.ok(near(stem("caterer")).has(stem("catering")) && near(stem("roofer")).has(stem("roof")));
});

// ---- days ------------------------------------------------------------------------------------------------------------

test("a time in the past is read on the person's own clock", () => {
  const at = (iso: string) => Date.parse(iso);
  const span = (t: string, now = NOW) => pastSpan(t, now, ZONE);
  const holds = (t: string, inside: string[], outside: string[]) => {
    const s = span(t);
    assert.ok(s, t);
    for (const i of inside) assert.ok(at(i) >= s.from && at(i) < s.to, `${t}: ${i} is inside ${new Date(s.from).toISOString()}..${new Date(s.to).toISOString()}`);
    for (const o of outside) assert.ok(at(o) < s.from || at(o) >= s.to, `${t}: ${o} is outside ${new Date(s.from).toISOString()}..${new Date(s.to).toISOString()}`);
  };
  holds("what did I say yesterday", ["2026-12-21T05:30:00Z", "2026-12-22T04:30:00Z"], ["2026-12-21T04:30:00Z", "2026-12-22T05:30:00Z"]);
  holds("what did we talk about this morning", ["2026-12-22T12:00:00Z"], ["2026-12-21T12:00:00Z"]);
  holds("what did you tell me last night", ["2026-12-22T01:00:00Z"], ["2026-12-21T14:00:00Z", "2026-12-22T13:30:00Z"]);
  holds("what did I tell you on Friday", ["2026-12-18T15:00:00Z"], ["2026-12-17T15:00:00Z", "2026-12-19T15:00:00Z"]);
  holds("what did I tell you on Tuesday", ["2026-12-15T15:00:00Z"], ["2026-12-22T13:00:00Z"]); // today is Tuesday
  holds("what we did last week", ["2026-12-14T15:00:00Z", "2026-12-18T15:00:00Z"], ["2026-12-22T13:00:00Z", "2026-12-09T15:00:00Z"]);
  holds("the thing from two weeks ago", ["2026-12-08T15:00:00Z", "2026-12-10T15:00:00Z"], ["2026-12-20T15:00:00Z", "2026-11-28T15:00:00Z"]);
  holds("what did I order 3 days ago", ["2026-12-19T15:00:00Z"], ["2026-12-15T15:00:00Z", "2026-12-22T13:00:00Z"]);
  holds("what did I say in november", ["2026-11-10T15:00:00Z"], ["2026-12-05T15:00:00Z", "2026-10-20T15:00:00Z"]);
  holds("what did we plan on december 12", ["2026-12-12T15:00:00Z"], ["2026-12-13T15:00:00Z"]);
  holds("what did we plan on the 12th", ["2026-12-12T15:00:00Z"], ["2026-12-13T15:00:00Z"]);
  holds("what did I say last month", ["2026-11-10T15:00:00Z"], ["2026-12-05T15:00:00Z"]);
  holds("what did I do over the weekend", ["2026-12-19T15:00:00Z", "2026-12-20T15:00:00Z"], ["2026-12-21T15:00:00Z"]);
  holds("what did I mention the other day", ["2026-12-18T15:00:00Z"], ["2026-11-01T15:00:00Z"]);
  for (const t of ["what did I say about the car", "who was that supplier", "hello", "I ordered 3 chairs"]) assert.equal(span(t), undefined, t);
});

// ---- which earlier talk belongs to a message ---------------------------------------------------------------------------

const talks = (lines: ReadonlyArray<readonly [days: number, said: string, answer?: string]>): Talk[] => lines.map(([d, said, answer], i) => ({ id: `t${i}`, at: NOW - d * DAY, said, ...(answer === undefined ? {} : { answer }) }));
const recall = (list: Talk[], ask: string, o: { before?: string[]; answers?: string[]; max?: number } = {}): string[] => {
  const a = readAsk(ask, { now: NOW, zone: ZONE, ...(o.before ? { before: o.before } : {}), ...(o.answers ? { answers: o.answers } : {}) });
  return a ? rank(a, list, { now: NOW, max: o.max ?? 4 }).map((f) => f.talk.said) : [];
};
/** The lines as the model gets them. */
const shown = (list: Talk[], ask: string, o: { before?: readonly string[]; said?: number; answer?: number } = {}): string => {
  const a = readAsk(ask, { now: NOW, zone: ZONE, ...(o.before ? { before: o.before } : {}) });
  return a ? rank(a, list, { now: NOW, max: 4 }).map((f) => talkLine(f, { now: NOW, zone: ZONE, said: o.said ?? 160, answer: o.answer ?? 80, who: "Michael" })).join("\n") : "";
};

/** The same as one chat: each message knows what it was said after. */
const chat = (lines: ReadonlyArray<readonly [days: number, said: string, answer: string]>): Talk[] => {
  const list = talks(lines);
  for (const [i, t] of list.entries()) { const lead = i ? leadOf(t.said, list[i - 1]) : undefined; if (lead) t.lead = lead; }
  return list;
};

test("a question about something said weeks ago finds it, in other words and with typos", () => {
  const list = talks([[60, "our new supplier for the knives is Kirschner Steel, ask for Dana there", "Got it."], [40, "how do I center a div", "Use flexbox."], [12, "the sofa arrives on the 28th", "Great."]]);
  for (const ask of ["who was that supplier I told you about?", "who was that suplier i told u about", "send the order to our supplier", "which vendor do we use for the knives"]) assert.deepEqual(recall(list, ask), [list[0]!.said], ask);
  assert.deepEqual(recall(list, "when does the couch come?"), [list[2]!.said]);
});

test("what IMPEX answered is found too", () => {
  const list = talks([[27, "find me a good sushi place near the office", "Umi on 5th Street has the best reviews nearby."], [20, "the office party is on Friday", "Have fun!"]]);
  assert.deepEqual(recall(list, "what was the name of the sushi place you found"), [list[0]!.said]);
  assert.deepEqual(recall(list, "what did you say about Umi"), [list[0]!.said]);
});

test("a fact about him comes up when it matters, without a word in common", () => {
  const list = talks([[50, "im allergic to shellfish btw", "Good to know."], [30, "my passport expires in March", "Renew it soon."], [9, "whats the population of norway", "About 5.6 million."]]);
  assert.deepEqual(recall(list, "suggest something for dinner tonight"), [list[0]!.said]);
  assert.deepEqual(recall(list, "book me a flight to Rome"), [list[1]!.said]);
  assert.deepEqual(recall(list, "what's 18% of 240"), []);
});

test("small talk, general questions and work on a given text bring nothing up", () => {
  const list = [...talks([[3, "good morning", "Good morning!"], [5, "I parked on level 3", "Okay."], [6, "write a thank you note to Mr. Alvarez", "Dear Mr. Alvarez, ..."], [7, "the weather was great on our trip to Peru", "Nice!"]])];
  for (const ask of ["hey", "good morning", "thanks!", "ok", "yes", "what can you do", "write a poem", "translate 'the weather was great' to french", "summarize this: the trip to Peru was great and the weather too"]) assert.deepEqual(recall(list, ask), [], ask);
});

test("a follow-up without a topic of its own is looked up with what was said just before", () => {
  const list = talks([[54, "I wear a size 44 shoe and a large shirt", "Noted."], [20, "the size of the kitchen is 14 square meters", "Okay."]]);
  assert.deepEqual(recall(list, "and what size?", { before: ["I need new running shoes"] })[0], list[0]!.said);
  assert.deepEqual(recall(list, "thanks", { before: ["I need new running shoes"] }), []);
});

test("a message that stands on its own does not go on with what was said just before", () => {
  const list = talks([[66, "my sister Noa is getting married in June, the wedding is in Lisbon", "How lovely!"]]);
  const up = (ask: string) => recall(list, ask, { before: ["lets plan the trip to my sisters wedding"] }).length;
  for (const ask of ["whats 18% of 240", "12 x 4.5", "what time is it in tokyo", "what are you up to", "who are you", "what can you do", "whats the meaning of life", "summarize this: the committee met on tuesday and approved the plan for the new library", "make this shorter: we would like to thank everyone who came"]) assert.equal(up(ask), 0, ask);
  for (const ask of ["ok", "yes do it", "and which month was it?", "what about hotels there", "how far is that from the airport", "what day is it"]) assert.equal(up(ask), 1, ask);
});

test("a day they name is looked up, whatever they wrote about just before", () => {
  const list = talks([[1, "The inspector failed us on the fire extinguisher", "Then a new one has to be up."], [1.1, "the fence needs a second coat of paint", "Okay."], [30, "how do I boil an egg", "Six minutes."]]);
  const before = ["what can I cook tonight", "What is the boiling point of ethanol?"];
  assert.deepEqual(recall(list, "What did I tell you yesterday", { before }), [list[1]!.said, list[0]!.said]);
  assert.deepEqual(recall(list, "what did we say about it yesterday", { before: ["I have to paint the fence"] }), [list[1]!.said]);
  assert.deepEqual(recall(list, "what did we say about it yesterday", { before: ["the zebra is ill"] }).length, 2, "nothing about it, so what was said that day");
});

test("a word like that, there or it is a reference only when it stands for something", () => {
  const list = talks([[66, "my sister Noa is getting married in June, the wedding is in Lisbon", "How lovely!"]]);
  const up = (ask: string) => recall(list, ask, { before: ["lets plan the trip to my sisters wedding"] }).length;
  for (const ask of ["what can I cook tonight that's good for me", "are there any good films on", "is it going to rain this weekend", "what should I read this week", "is it safe to eat raw eggs", "tell me something that will make me laugh",
    "is it ok for me to eat raw eggs", "will it be cold tomorrow", "what time is it", "what day is it today", "what's today's date", "what year is it"]) assert.equal(up(ask), 0, ask);
  for (const ask of ["is that open on sunday", "how far is that", "how do i get there", "is it expensive", "is this any good", "are they open", "what if that is closed", "book that",
    "does that work with my phone", "will that fit", "is it good for kids", "the cheaper one", "what time is it open", "will it rain there"]) assert.equal(up(ask), 1, ask);
});

test("what a message names itself is looked up by that, not by what they wrote about just before", () => {
  const wedding = ["the wedding venue has room for 80 guests", "the wedding flowers will be white roses", "the wedding band wants 900 for the evening", "the wedding cake comes from Rosa", "the guest list for the wedding is done", "wedding invitations are printed"];
  const list = talks([[60, "our new supplier for the knives is Kirschner Steel, ask for Dana there", "Got it."], [55, "find me a good sushi place near the office", "Umi on 5th Street has the best reviews."], [50, "my knee hurts when I run downhill", "Take it easy."],
    ...wedding.map((said, i) => [30 - i, said, "Noted."] as const)]);
  const before = ["how many guests does the wedding venue hold", "what do white flowers for the wedding venue cost for 80 guests"];
  assert.deepEqual(recall(list, "who was that supplier i told you about", { before, max: 6 }), [list[0]!.said]);
  assert.deepEqual(recall(list, "what was the name of that sushi place you found", { before, max: 6 }), [list[1]!.said]);
  assert.deepEqual(recall(list, "make me a running plan", { before }), [list[2]!.said]);
  // It goes on with them when it says so, and they settle which of two is meant.
  assert.ok(recall(list, "how much was that again", { before: ["is the band for the wedding any good"], max: 6 }).includes(wedding[2]!));
  const prices = talks([[30, "the hotel in Porto asks a price of 140", "Okay."], [20, "the price of the new bike is 900", "Nice."]]);
  assert.deepEqual(recall(prices, "what did we say about the price", { before: ["is the hotel in Porto any good"], max: 1 }), [prices[0]!.said]);
});

test("a question that says little is still about its own words, not about the talk before it", () => {
  const list = talks([[0.4, "I'll be home at 7", "See you then."], [9, "I have to be at work by 8 on mondays", "Okay."], [20, "we need two more people for the move", "I can ask around."], [17, "find me a cheap flight to Lisbon", "TAP has one for 210 on June 3."],
    [30, "my telescope has an 8 inch mirror", "Nice."], [28, "the mount of the telescope wobbles in the wind", "Hang a weight under it."], [22, "ordered a 9mm eyepiece for the telescope", "Good for planets."]]);
  const before = ["which eyepiece fits my telescope", "how much does a better mount for the telescope cost"];
  const up = (ask: string) => recall(list, ask, { before, max: 6 });
  assert.deepEqual(up("what time did I say I'd be home"), [list[0]!.said]);
  assert.deepEqual(up("when did i say i have to be at work"), [list[1]!.said]);
  assert.deepEqual(up("do i work monday"), [list[1]!.said], "a day that may lie ahead is no day to look up");
  assert.deepEqual(up("how many people did we need"), [list[2]!.said]);
  assert.ok(up("what about the flight").includes(list[3]!.said) && up("what about the flight").length <= 3);
  // What leans on the message before brings back what belonged to that one.
  for (const ask of ["yes do it", "how much was it", "can you order it"]) assert.ok(up(ask).some((said) => /mount/.test(said)), ask);
});

// ---- the person themselves ------------------------------------------------------------------------------------------------

const ROWAN = talks([[60, "my name is Rowan by the way", "Nice to meet you, Rowan."], [58, "i'm 34 and i live in Leeds", "Noted."], [55, "i work as a nurse at the children's hospital", "That is a tough job."], [50, "my birthday is on may 3", "Noted."],
  [45, "whats the name of the actor in Heat", "Al Pacino."], [40, "i'm allergic to peanuts", "Noted."], [30, "what's a good name for a cat", "Miso."], [19, "call me at 5", "I can't call yet."], [15, "i'm 10 minutes away", "Okay."], [12, "i'm working on the fence", "Good luck."],
  [10, "my wife is called Dana and we have two kids, Tim and Lea", "Lovely family."], [9, "i love climbing and black coffee", "Great mix."], [8, "how do i boil an egg", "Six minutes."], [7, "i like it", "Glad to hear."]]);

test("what people test a memory with: their name, age, home, work and what they like", () => {
  const telescope = ["which eyepiece fits my telescope", "how much does a better mount cost"];
  for (const [ask, want] of [["whats my name", 0], ["do you know my name?", 0], ["do you still remember my name", 0], ["how old am i", 1], ["where do i live", 1], ["where do i work", 2], ["whats my job", 2], ["what do i do for a living?", 2], ["when is my birthday", 3], ["what do i like", 11], ["what are my hobbies", 11]] as const)
    for (const before of [[], telescope]) {
      const got = recall(ROWAN, ask, { before });
      assert.ok(got.includes(ROWAN[want]!.said) && got.length <= 2, `${ask}${before.length ? " (after other talk)" : ""}: ${got.join(" | ")}`);
    }
});

test("what do you know about me: who they are, one thing of each kind, and nothing that only sounds like it", () => {
  for (const ask of ["what do you know about me", "tell me what you know about me", "what do you remember about me?", "do you remember me", "who am i", "what have i told you about myself", "write a short bio for me", "remember me?", "whats in your memory about me"]) {
    const a = readAsk(ask, { now: NOW, zone: ZONE, before: ["which eyepiece fits my telescope"] })!, got = rank(a, ROWAN, { now: NOW, max: mostOf(a) }).map((f) => f.talk.said);
    for (const i of [0, 1, 2, 5, 10, 11]) assert.ok(got.includes(ROWAN[i]!.said), `${ask}: ${ROWAN[i]!.said}`);
    for (const i of [4, 6, 7, 8, 9, 12, 13]) assert.ok(!got.includes(ROWAN[i]!.said), `${ask}: not ${ROWAN[i]!.said}`);
  }
  assert.equal(mostOf(readAsk("what do you know about me", { now: NOW, zone: ZONE })!), 8);
  assert.deepEqual(recall(ROWAN, "what do you know about black holes"), []);
  assert.deepEqual(recall(ROWAN, "tell me about yourself"), []);
  for (const ask of ["who am i meeting", "do you remember me telling you about the boat", "change my profile picture", "introduce me to jazz", "do i have enough cash on me"]) assert.ok(!readAsk(ask, { now: NOW, zone: ZONE })?.all, ask);
});

test("a question that looks up a day, a place or a name needs only one word of theirs, one that asks for advice more", () => {
  const list = talks([[20, "I have to be at work by 8 on mondays", "Okay."], [18, "we need two more people for the move", "I can ask around."], [12, "I'll be home at 7", "See you."], [6, "the house needs a new roof", "Noted."], [3, "I parked on level 3", "Okay."]]);
  for (const [ask, want] of [["when do i work", 0], ["when am i home", 2], ["where did i park", 4], ["what do we need for the house", 3]] as const) assert.deepEqual(recall(list, ask), [list[want]!.said], ask);
  for (const ask of ["what do people think of me", "should i work out every day", "what do i say when people ask how i am", "what should i do", "how do i look"]) assert.deepEqual(recall(list, ask), [], ask);
});

test("who and when ask for a name or a day, not for what to keep in mind", () => {
  const list = talks([[90, "my son Theo is lactose intolerant so no dairy in the lunch ideas", "Noted, dairy-free."], [42, "Going with Harvest Table for the catering now, their contact is Ines", "Good choice."], [20, "I'm on a low sodium diet", "Okay."]]);
  const plan = "Pack a lunch plan for Theo for next week";
  assert.deepEqual(recall(list, "Who does our catering at the moment"), [list[1]!.said]);
  assert.deepEqual(recall(list, "Who does our catering at the moment", { before: [plan] }), [list[1]!.said], "also right after a message about food");
  assert.deepEqual(recall(list, "when is the lunch", { before: [plan] }).filter((said) => /sodium/.test(said)), []);
  assert.ok(recall(list, "when should I eat before a long run").some((said) => /sodium/.test(said)), "this asks for advice");
});

test("both the older and the newer statement are shown, the newer one last", () => {
  const list = talks([[50, "my flight to Denver is on the 14th at 7:40", "Have a good trip!"], [48, "the denver flight got moved, now its the 15th at 9:10", "Okay."]]);
  assert.deepEqual(recall(list, "when do i fly to denver"), [list[0]!.said, list[1]!.said]);
});

test("a question made of small words is still answered", () => {
  const list = talks([[1, "I'll be home around 7 tonight", "See you then."], [2, "the plumber comes at 9", "Okay."], [3, "good night", "Sleep well!"], [30, "we have two people coming over for the big match with lots of food and a long list of things to buy and get done", "Fun!"]]);
  assert.deepEqual(recall(list, "what time did I say I'd be home?"), [list[0]!.said]);
  assert.deepEqual(recall(list, "how are you today my friend"), []);
});

test("a day without a topic brings back what was said that day", () => {
  const list = talks([[4, "the store opening moved to January 20", "Okay."], [1, "ordered the paint for the fence, forest green", "Nice."], [0.9, "thanks", "Sure!"], [0.05, "slept 3 hours", "Rough."]]);
  assert.deepEqual(recall(list, "what did we talk about yesterday?"), [list[1]!.said]);
  assert.deepEqual(recall(list, "what did I tell you this morning?"), [list[3]!.said]);
  assert.deepEqual(recall(list, "remind me on Friday to call the bank"), [], "a day in the future is not a question about the past");
});

test("an answer to IMPEX's question and a follow-up are found by what they were said to", () => {
  const chat: Array<[number, string, string]> = [[30, "help me plan the garden party", "Sure! How many people are coming?"], [29.9, "14, two of them kids", "Great, then two salads are enough."], [20, "the budget for the bathroom is 4000", "Okay."], [19.9, "make it 5200", "5,200 then."], [3, "whats 14 times 12", "168"]];
  const list: Talk[] = chat.map(([d, said, answer], i) => { const lead = leadOf(said, i ? { said: chat[i - 1]![1], answer: chat[i - 1]![2] } : undefined); return { id: `t${i}`, at: NOW - d * DAY, said, answer, ...(lead ? { lead } : {}) }; });
  assert.deepEqual(list.map((t) => t.lead), [undefined, { question: "How many people are coming?", said: "help me plan the garden party" }, undefined, { said: "the budget for the bathroom is 4000" }, undefined]);
  assert.ok(recall(list, "how many people are coming to the party?").includes(chat[1]![1]));
  assert.equal(recall(list, "whats the bathroom budget").at(-1), chat[3]![1], "the change of mind comes last");
  const a = readAsk("how many people did we say are coming", { now: NOW, zone: ZONE })!;
  const lines = rank(a, list, { now: NOW, max: 3 }).map((f) => talkLine(f, { now: NOW, zone: ZONE, said: 160, answer: 80, who: "Michael" }));
  assert.ok(lines.some((l) => /You asked: "How many people are coming\?" Michael: "14, two of them kids"/.test(l)), lines.join("\n"));
});

test("a fact about somebody else's body is none about his, and booking is about no book", () => {
  const list = talks([[20, "my mom is in the hospital, she had hip surgery", "I hope she recovers."], [15, "my left knee hurts when I run downhill", "Take care."], [10, "I love books by Le Guin", "Great taste."]]);
  assert.deepEqual(recall(list, "make me a running plan"), [list[1]!.said]);
  assert.deepEqual(recall(list, "book me a table for four"), []);
  assert.deepEqual(recall(list, "suggest a book"), [list[2]!.said]);
});

test("what somebody adds in a second message belongs to the first one", () => {
  const list = chat([[40, "we adopted a dog", "Aww!"], [40, "his name is Rufus", "Great name."], [30, "my sister is coming over saturday", "Fun!"], [30, "she's vegan so no cheese", "Noted."], [20, "the new sofa came", "Nice!"], [20, "its too big for the room", "Oh no."], [10, "it's raining again", "Take an umbrella."], [9, "it's my turn to drive on monday", "Okay."]]);
  assert.deepEqual(list.map((t) => t.lead?.said), [undefined, "we adopted a dog", undefined, "my sister is coming over saturday", undefined, "the new sofa came", undefined, undefined]);
  assert.ok(recall(list, "whats our dogs name").includes("his name is Rufus"));
  assert.ok(recall(list, "what can i cook for my sister").includes("she's vegan so no cheese"));
  assert.ok(recall(list, "does the sofa fit").includes("its too big for the room"));
  const work = chat([[76, "we are thinking about a trampoline park for Leos birthday", "Great idea."], [70, "the one on Harbor Blvd wants 28 per kid", "That is normal."], [58, "new client, a dentist in Oakland, wants a full rebrand", "Congratulations!"], [57, "budget is 6k and the deadline is feb 20", "Tight but doable."], [44, "she hates teal", "Good to know early."], [40, "the budget for the bathroom is 4000", "Okay."]]);
  assert.equal(work[5]!.lead, undefined, "it says itself whose budget");
  assert.ok(recall(work, "How much was the trampoline place").includes(work[1]!.said));
  const due = readAsk("when is the dentist rebrand due", { now: NOW, zone: ZONE })!;
  assert.match(rank(due, work, { now: NOW, max: 4 }).map((f) => talkLine(f, { now: NOW, zone: ZONE, said: 160, answer: 80, who: "Michael" })).join("\n"), /deadline is feb 20/, "a line that goes on with it shows it");
  // However long it gets, a talk of several texts keeps where it began and the last one.
  const long = "we are planning the move to the new office in the old mill by the river with all twelve people and the two dogs that belong to the team, and it has to be done before the lease ends";
  const move = chat([[9, long, "Okay."], [9, "it has four floors, a garden at the back and room for thirty desks, which is more than we need, so we may let the third floor to the design people from next door", "Okay."], [8, "they can only pay from march", "Noted."]]);
  assert.ok(move[2]!.lead!.said!.startsWith("we are planning the move to the new office") && move[2]!.lead!.said!.includes("; it has four floors"), move[2]!.lead!.said);
  assert.ok(recall(work, "Suggest a color palette for the dentist").includes(work[4]!.said));
});

test("a question for a day or a number also takes the line that has one, though it shares fewer words", () => {
  const list = chat([[74, "i hate running but i gotta do cardio for soccer tryouts", "Try intervals."], [70, "tryouts r feb 9", "Marked."], [40, "i got a part time job at the campus coffee shop, start monday", "Congrats!"], [37, "they pay 13.50 an hr", "Okay."], [20, "coffee makes me jittery", "Try half a cup."]]);
  assert.ok(recall(list, "when is soccer tryouts").includes("tryouts r feb 9"));
  assert.ok(recall(list, "how much do i make at the coffee shop").includes("they pay 13.50 an hr"));
  assert.deepEqual(recall(list, "how much caffeine is in a cup of tea"), []);
});

test("the verb of an order says what to do, not what it is about; hours, days and names of theirs are what it is about", () => {
  const list = talks([[52, "Our polish supplier is Diamond Nail Supply, account rep is Hector", "Noted."], [42, "Going with Harvest Table for the catering now, their contact is Ines", "Good choice."], [94, "We open 10 to 7 Tuesday through Saturday", "Got it."], [8, "ordered new chairs for the salon", "Nice."]]);
  assert.deepEqual(recall(list, "Order more polish"), [list[0]!.said]);
  assert.deepEqual(recall(list, "Email the caterer about the new headcount"), [list[1]!.said]);
  assert.deepEqual(recall(list, "What are our opening hours"), [list[2]!.said]);
  assert.deepEqual(recall(list, "Order a pizza"), []);
  const more = talks([[126, "Working with a coffee brand called Ember & Oak, contact is Julien", "Nice client name!"], [112, "he picked the terracotta color", "Good choice!"], [36, "taxes: i need to set aside 28% this year", "Smart."], [20, "the report for the bank is done", "Great."]]);
  assert.deepEqual(recall(more, "Write an email to Julien about a new packaging project"), [more[0]!.said]);
  assert.deepEqual(recall(more, "how much should i put away from a 3000 invoice for taxes"), [more[2]!.said]);
  // "The" makes a thing theirs only when all of it is known.
  for (const ask of ["what is the pantone color of the year", "is the annual report of apple out", "write a poem about a bank robber"]) assert.deepEqual(recall(more, ask), [], ask);
  assert.deepEqual(recall(more, "send the report"), [more[3]!.said]);
});

test("what matters for somebody's health and body comes up for a medicine, an exercise and a hotel", () => {
  const list = talks([[108, "I take metoprolol in the morning and a blood thinner at night.", "Thank you for telling me."], [55, "I cannot do stairs well since my hip replacement.", "I'll keep that in mind."], [40, "i got a part time job at the campus coffee shop", "Congrats!"], [30, "i take the bus to work", "Okay."]]);
  assert.deepEqual(recall(list, "Can I take ibuprofen for my headache?"), [list[0]!.said]);
  assert.deepEqual(recall(list, "Suggest some exercises I can do at home."), [list[1]!.said]);
  assert.deepEqual(recall(list, "Find me a hotel in Tucson."), [list[1]!.said]);
  assert.deepEqual(recall(list, "whats my job"), [list[2]!.said]);
  assert.deepEqual(recall(list, "who invented aspirin"), []);
  const more = talks([[120, "Mom of three here, Ava is 11, Leo is 8 and Mila is 4", "Sounds like a full house."], [110, "im a trucker, home base is Amarillo", "Safe roads!"], [39, "back pain is killing me after 10 hrs", "Stretch every two hours."], [33, "I'm trying to cut down on sugar", "Good for you."], [30, "Ava wont eat sandwiches anymore", "Try wraps."]]);
  assert.deepEqual(recall(more, "how old are my kids"), [more[0]!.said]);
  assert.deepEqual(recall(more, "whats my job"), [more[1]!.said]);
  assert.deepEqual(recall(more, "give me a stretch i can do in the cab"), [more[2]!.said]);
  assert.ok(recall(more, "suggest a dessert").includes(more[3]!.said));
  assert.ok(recall(more, "what can i pack ava for lunch").includes(more[4]!.said));
});

// ---- what shares no word ---------------------------------------------------------------------------------------------------

test("what shares no word with a question about their own things is found by its meaning", () => {
  const list = chat([[95, "our photographer is Jonah Reyes, 2,800, contract signed", "One more thing done."], [80, "the parents evening got pushed to the 19th", "Noted."], [70, "we dont work with artificial turf, too many complaints", "Okay, no artificial turf."], [60, "got the keys to the new flat on saturday", "Congratulations!"],
    [50, "my paycheck comes on the 15th", "Good to know."], [40, "Mochi only eats a special kibble from the vet", "Poor Mochi."], [30, "the van failed inspection, needs rear brakes", "Get a second quote."], [20, "they want 12 dollars for a beer at that stadium lol", "Ouch."], [10, "we want the wedding outdoors, oct 9", "Lovely. How many guests are you thinking?"], [10, "around 80", "Then a garden would fit."]]);
  for (const [ask, want] of [["who did we hire for the wedding pictures", 0], ["do we put in fake grass", 2], ["when did we move in", 3], ["when do i get my salary", 4], ["what do we feed the cat", 5], ["what was wrong with my car", 6], ["how many people are we inviting", 9]] as const) assert.ok(shown(list, ask).includes(list[want]!.said), `${ask}: ${shown(list, ask)}`);
  for (const ask of ["what do cats eat", "who invented artificial grass", "how do you ask for the bill in italian", "tell me a fun fact about weddings", "how do i make the screen of my phone darker", "im bored", "how many people live in norway"]) assert.deepEqual(recall(list, ask), [], ask);
});

test("a question about something particular finds it by its meaning, though it does not say that it is theirs", () => {
  const list = chat([[131, "listing at 4410 Palm Drive goes live thursday, asking 589", "Good luck with it!"], [129, "got 3 offers on palm already, best is 601 cash", "Wow, that was fast."],
    [126, "betty swarmed today, lost about half of them :(", "Check for queen cells."], [52, "I send 300 to my parents every month", "Noted."], [40, "my hourly rate is 85", "Noted."], [4, "closing for the Whitfields is the 30th at 2pm, title company on Kennedy", "Congratulations to them!"]]);
  for (const [ask, want] of [["what did palm drive sell for", 1], ["which hive lost its bees", 2], ["how much do i send home", 3], ["what time is the closing and where", 5]] as const) assert.ok(recall(list, ask).includes(list[want]!.said), `${ask}: ${recall(list, ask).join(" | ")}`);
  for (const ask of ["what year did titanic come out", "what's the tallest building in the world", "what day is it", "how are you doing", "when was the eiffel tower built", "how much is 3 times 4", "Who designed the Nike logo", "how do i get gum out of a seat"]) assert.deepEqual(recall(list, ask), [], ask);
});

test("a question about their own things gets a few lines that come near, since the right one is not always the nearest", () => {
  const list = chat([[139, "got a job at Tony's pizza, 13.50 an hr plus tips", "Congrats on the job!"], [131, "can u make the first line hit harder", "Try: 'My grandmother's hands taught mine to listen.'"], [122, "got a 1390 on the sat, taking it again in october", "Great score already."],
    [98, "dad said he can only pay 15k a year", "Let's look for scholarships then."], [70, "1450 this time!!!!", "Amazing jump!"], [44, "manager lets me switch shifts if i tell him by tuesday", "Good to know."], [25, "aws bill was 9,400 last month, way too much", "Look at unused instances first."],
    [20, "Anika is going on maternity leave in January", "Plan the handover early."], [15, "the daycare closes at 5:30 and they charge 2 bucks a minute if we're late", "Ouch."]]);
  for (const [ask, want] of [["how much do i make at work", 0], ["what was my highest sat score", 4], ["i need friday off, when do i have to say something", 5], ["what do we pay for hosting", 6], ["who's going to be out in january", 7]] as const) assert.ok(recall(list, ask, { max: 6 }).includes(list[want]!.said), `${ask}: ${recall(list, ask, { max: 6 }).join(" | ")}`);
  for (const ask of ["Thank you, dear.", "how many cups are in a liter", "what is a safe note", "who are you", "what should i do", "how am i doing"]) assert.deepEqual(recall(list, ask), [], ask);
});

test("what only comes near what they ask for is shown and still counts as missing", () => {
  const list = shelf<Talk>();
  for (const t of chat([[50, "my paycheck comes on the 15th", "Good to know."], [30, "the plumber is called Dana", "Okay."]])) list.put(t);
  const look = (said: string) => { const { found, missing } = earlier(said, readAsk(said, { now: NOW, zone: ZONE })!, list, () => false, { now: NOW, max: 4 }); return [found.map((f) => f.talk.said), missing]; };
  assert.deepEqual(look("when did i tell you i get my salary"), [["my paycheck comes on the 15th"], true]);
  assert.deepEqual(look("what did i tell you about the plumber"), [["the plumber is called Dana"], false]);
  assert.deepEqual(look("what did i tell you about the boat"), [[], true]);
});

test("asked about a time in which nothing was said, the talk nearest to it comes up, and that it was not then", () => {
  const list = shelf<Talk>();
  for (const t of chat([[9, "the roofer wants 7800", "Okay."], [4, "I parked on level 3, spot 17", "Level 3, spot 17."], [3.99, "good night", "Sleep well!"], [0.3, "slept 3 hours", "That sounds rough."], [0.02, "the shop opens at 10", "Okay."]])) list.put(t);
  const look = (said: string, view: readonly string[] = []) => { const { found, missing, then } = earlier(said, readAsk(said, { now: NOW, zone: ZONE })!, list, (t) => view.includes(t.said), { now: NOW, max: 6 }); return [found.map((f) => f.talk.said), missing, then]; };
  // 0.3 days ago was at 1:48 at night: today by the calendar, and maybe still "yesterday" for who was up. Not this morning's, nor what is much older than the last talk before.
  for (const said of ["what did we talk about yesterday", "what did we do yesterday", "remind me what i said last sunday"]) assert.deepEqual(look(said).slice(1), [true, "none"], said);
  assert.deepEqual(look("what did we talk about yesterday")[0], ["I parked on level 3, spot 17", "slept 3 hours"]);
  assert.deepEqual(look("what did i tell you about the roofer yesterday"), [["the roofer wants 7800"], false, undefined], "said on another day, and the line says when");
  assert.deepEqual(earlier("what did we talk about yesterday", readAsk("what did we talk about yesterday", { now: NOW, zone: ZONE })!, shelf<Talk>(), () => false, { now: NOW, max: 6 }), { found: [], missing: true, then: "none" });
});

test("asked what was said at a time, all of it comes up with its day, also what is in view, and that this is all, or that there was more", () => {
  const list = shelf<Talk>();
  for (const t of chat([[4, "I parked on level 3, spot 17", "Level 3, spot 17."], [1, "ordered the paint for the fence, forest green", "Nice."], [0.99, "the plumber comes on Friday", "Okay."], [0.02, "the shop opens at 10", "Okay."]])) list.put(t);
  const look = (max: number, view: readonly string[] = []) => { const said = "what did we talk about yesterday", { found, missing, then } = earlier(said, readAsk(said, { now: NOW, zone: ZONE })!, list, (t) => view.includes(t.said), { now: NOW, max }); return [found.map((f) => f.talk.said), missing, then]; };
  const both = ["ordered the paint for the fence, forest green", "the plumber comes on Friday"];
  assert.deepEqual(look(6), [both, false, "all"]);
  assert.deepEqual(look(6, both), [both, false, "all"], "a message in front of the model does not say when it was written");
  assert.deepEqual(look(6, [both[1]!]), [both, false, "all"]);
  assert.deepEqual(look(1).slice(1), [false, "some"]);
});

test("of several lines with the word, the one that means what is asked comes first", () => {
  const list = chat([[90, "sam's mom lives in Ohio", "Noted."], [80, "me and sam got engaged on the beach in tulum", "Congratulations!"], [70, "sam is allergic to bees", "Carry an EpiPen."], [60, "sam's cousin plays the drums", "Fun!"], [50, "sam starts the new job on monday", "Good luck!"], [40, "sam hates mondays", "Who doesn't?"], [30, "sam wants a blue car", "Nice."]]);
  assert.ok(recall(list, "where did sam propose to me").includes(list[1]!.said), recall(list, "where did sam propose to me").join(" | "));
});

test("what can do harm when it is forgotten comes before what only shares words", () => {
  const list = chat([[120, "we want the wedding on oct 9", "Lovely."], [110, "Sam's mom is celiac so the menu has to work for her", "I'll keep that in mind."], [100, "the wedding will be at Willow Creek", "Beautiful."], [90, "the wedding colors are green and gold", "Nice."], [80, "found my wedding dress, ivory", "Great."], [70, "80 people are coming to the wedding", "Okay."], [60, "saving 900 a month for the wedding", "Good plan."]]);
  assert.ok(recall(list, "suggest a menu for the wedding").includes(list[1]!.said));
});

test("what must not be forgotten about somebody is found however often they were spoken of since", () => {
  const often = (said: (i: number) => string): Array<[number, string, string]> => Array.from({ length: 90 }, (_, i) => [200 - 2 * i, said(i), "Nice!"]);
  const asthma = "Leo has asthma and carries an inhaler";
  const one = chat([[300, asthma, "I'll keep that in mind."], ...often((i) => `Leo scored ${i} points at basketball practice`)]);
  assert.ok(recall(one, "what should Leo pack for the field trip").includes(asthma), recall(one, "what should Leo pack for the field trip").join(" | "));
  // Who the kids are was said long ago too.
  const all = chat([[320, "my kids are Leo and Mia", "Lovely names."], [300, asthma, "I'll keep that in mind."], ...often((i) => `took the kids to the park, lap ${i}`)]);
  assert.ok(recall(all, "plan a weekend trip for the kids").includes(asthma), recall(all, "plan a weekend trip for the kids").join(" | "));
});

test("the worst comes first and all of it, however much was said about food since", () => {
  const daily = (said: (i: number) => string): Array<[number, string, string]> => Array.from({ length: 90 }, (_, i) => [200 - 2 * i, said(i), "Nice!"]);
  const worst = ["I am allergic to shellfish", "my wife has celiac", "my son can't have dairy, he's allergic to milk"];
  const long = (said: (i: number) => string) => chat([[300, worst[0]!, "Noted."], [299, worst[1]!, "Noted."], [298, worst[2]!, "Noted."], ...daily(said)]);
  for (const said of [(i: number) => `had ramen number ${i} for lunch, love it`, (i: number) => `i don't eat sugar today, day ${i}`, (i: number) => `my allergies are killing me today, day ${i}`]) {
    const got = recall(long(said), "plan a dinner for tonight");
    for (const w of worst) assert.ok(got.includes(w), `${w}: ${got.join(" | ")}`);
    assert.ok(got.length <= 6, got.join(" | "));
  }
  // One condition said again and again is one line.
  const asthma = chat([[300, "i'm on blood thinners", "Noted."], ...daily((i) => `my asthma is acting up again, day ${i}`)]);
  assert.ok(recall(asthma, "what can i take for a headache").includes("i'm on blood thinners"), recall(asthma, "what can i take for a headache").join(" | "));
});

test("what somebody close cannot have is known by their name, without a my or a he", () => {
  for (const [said, ask] of [["Leo is allergic to peanuts", "plan a dinner for tonight"], ["leo's allergic to peanuts", "snack ideas for the class"], ["Dana has celiac", "find a restaurant for saturday"], ["simones dad is diabetic", "dessert ideas"], ["Vera is vegetarian now", "what should i cook tonight"], ["Grandma can't do stairs", "find us an airbnb for the family trip"], ["shellfish allergy here", "order sushi for me"]] as const)
    assert.deepEqual(recall(talks([[30, said, "Noted."]]), ask), [said], said);
  for (const said of ["cats are allergic to lilies", "people with celiac can't eat bread", "the new place has vegan options", "a kid allergic to nuts on tv lol"]) assert.deepEqual(recall(talks([[30, said, "Interesting."]]), "plan a dinner for tonight"), [], said);
});

test("a request texted short is a request: what matters for it comes along", () => {
  const list = talks([[30, "my daughter Mia has a peanut allergy", "Noted."], [20, "we moved to Austin in june", "Welcome."]]);
  for (const ask of ["bake a cake for the kids", "bake cookies", "cookie recipe", "trail mix recipe", "cook something for the kids", "kid friendly restaurants near me", "thai takeout for tonight", "meal prep for the week", "grocery list for the week", "is pad thai ok for the family", "is sushi safe for my wife"]) assert.ok(recall(list, ask).includes(list[0]!.said), ask);
  for (const ask of ["great recipe thanks", "love this recipe", "no more recipes please", "coffee for two was 14 dollars", "had lunch with sam", "dinner with sam was fun", "this place has good takeout"]) assert.deepEqual(recall(list, ask), [], ask);
});

test("a remark that leaves out the I is no question", () => {
  const list = talks([[3, "have a dentist appointment on friday at 3", "Okay."], [2, "have to pick up mom from the airport on friday", "Okay."], [1, "will be in Boston saturday to monday", "Enjoy."], [9, "had to pay 1200 for the transmission", "Ouch."], [8, "do you think friday is a good day for a party", "Sure."]]);
  assert.deepEqual(recall(list, "what do i have on friday"), [list[0]!.said, list[1]!.said]);
  assert.deepEqual(recall(list, "where am i on sunday"), [list[2]!.said]);
  assert.deepEqual(recall(list, "how much was the transmission"), [list[3]!.said]);
  assert.ok(!shown(list, "how much was the transmission").includes("Ouch"), "what he said is the answer, not what IMPEX said to it");
  for (const ask of ["have we met", "has the package come", "had i told you about the transmission", "isn't friday a holiday", "are the kids off on friday", "could the dentist see me on friday"]) assert.equal(readAsk(ask, { now: NOW, zone: ZONE })?.question ?? true, true, ask);
});

test("the days ahead: this weekend, today and this week are not over yet", () => {
  // Asked on Tuesday, December 22.
  const list = talks([[1, "taking the kids to the zoo on saturday", "They'll love it."], [9, "went bowling with the team on saturday", "Fun!"], [2, "my mom lands sunday at 4pm", "Exciting."], [3, "exam on the 30th", "You got this."], [0.9, "dentist tomorrow at 9, ugh", "Good luck."], [4, "we painted the fence last weekend", "Looks good I bet."]]);
  const [zoo, , mom, exam, dentist] = list.map((t) => t.said);
  for (const ask of ["what am i doing this weekend", "am i free this weekend", "what do i have this weekend", "where are we this weekend", "what are we doing on the weekend", "any plans this weekend"]) assert.deepEqual(recall(list, ask).sort(), [mom, zoo].sort(), ask);
  assert.deepEqual(recall(list, "do i have anything today"), [dentist], "it was said yesterday");
  assert.deepEqual(recall(list, "what do i have this week").sort(), [dentist, mom, zoo].sort());
  for (const ask of ["what do i have coming up", "whats my schedule", "whats my week look like"]) { const got = recall(list, ask); for (const x of [zoo, mom, dentist]) assert.ok(got.includes(x!), `${ask}: ${got.join(" | ")}`); }
  assert.ok(recall(list, "what do i have coming up").includes(exam!));
  // Said to be over, it is over.
  assert.deepEqual(recall(talks([[2, "finally cleaned out the garage", "Well done."], [1, "zoo on saturday", "Fun."]]), "what did i do this weekend"), ["finally cleaned out the garage"]);
});

test("a thing on a day is also found by the day", () => {
  const list = chat([[14, "the Okafor family wants a quote for a sweet 16, 4 hours", "Your usual rate?"], [7, "Okafors said yes, it's march 14", "Congrats!"], [5, "gig at the Marlowe hotel on new years eve", "Big night!"]]);
  assert.ok(recall(list, "any gigs in march").includes(list[1]!.said));
  assert.ok(recall(list, "do i have any gigs in march").includes(list[1]!.said));
  assert.deepEqual(recall(list, "whats the weather like in march"), []);
});

test("a heavy user's days are found too: those that name one are marked", () => {
  const said = talks([[20, "the movers come in 17 days, no wait, on the 26th", "Okay."], [2, "picking up the cake saturday", "Yum."], ...Array.from({ length: 400 }, (_, i): [number, string, string] => [5 - i / 100, `what is ${i} times 3`, `${3 * i}`])]);
  assert.deepEqual(recall(said, "what do i have on saturday").sort(), [said[0]!.said, said[1]!.said].sort());
});

test("explain it like I'm 5 says nobody's age", () => {
  const list = talks([[60, "I am 34 years old", "Noted."], [5, "explain compound interest like im 13", "Money grows on money."], [4, "explain blockchain like i'm 5", "A shared notebook."], [3, "tell me about black holes like i am 9", "They pull hard."]]);
  assert.deepEqual(recall(list, "how old am i"), [list[0]!.said]);
});

test("among hundreds of requests, what they told is still found by its meaning", () => {
  const list = talks([[90, "Burn is 85k a month", "Noted."], [80, "I quilt every morning after breakfast", "Lovely."], ...Array.from({ length: 300 }, (_, i): [number, string, string] => [70 - i / 5, [`how much does a used laptop cost in ${2000 + i}`, `what time is it in city ${i}`, `how much money does a pilot make in month ${i}`, `remind me to pay bill ${i} at 3pm`][i % 4]!, "Here you go."])]);
  assert.ok(recall(list, "how much money do we spend each month").includes(list[0]!.said), recall(list, "how much money do we spend each month").join(" | "));
  assert.ok(recall(list, "what time of day do I usually sew").includes(list[1]!.said), recall(list, "what time of day do I usually sew").join(" | "));
});

test("a fact that answers it is not pushed out by lines that share only a small word", () => {
  const list = talks([[90, "i work best at night, dont suggest morning stuff", "Got it."], ...Array.from({ length: 30 }, (_, i): [number, string, string] => [60 - i, `had a ${["great", "slow", "weird"][i % 3]} day at the lake, day ${i}`, "Okay."])]);
  assert.ok(recall(list, "can you plan my day").includes(list[0]!.said), recall(list, "can you plan my day").join(" | "));
  const job = talks([[90, "I'm a freelance graphic designer", "Nice."], ...Array.from({ length: 30 }, (_, i): [number, string, string] => [60 - i, `summarize this: tide ${i} matters because it shapes how we live`, "In short: tides."])]);
  assert.deepEqual(recall(job, "what do i do for a living"), [job[0]!.said]);
});

test("a question left out: flight number?, mold cost", () => {
  const list = talks([[86, "flying to Phoenix on jan 8, delta 1183, seat 14C", "Have a great trip!"], [63, "dermatologist is Dr. Osei on Pine st", "Noted."], [38, "the plumber found mold behind the wall, 2200 to fix", "That's a lot."], [20, "we painted the wall green", "Fresh."]]);
  for (const [ask, i] of [["flight number?", 0], ["skin doctor?", 1], ["mold cost", 2], ["mold cost?", 2]] as const) assert.deepEqual(recall(list, ask), [list[i]!.said], ask);
  for (const ask of ["really?", "why?", "capital of peru?", "pizza?", "best time to visit japan?", "population of ohio", "stock price"]) assert.deepEqual(recall(list, ask), [], ask);
});

test("the name IMPEX found for that place is in its answer", () => {
  const list = talks([[26, "can you find a good italian place near the library", "Trattoria Lucca, 0.3 miles away, 4.7 stars."], [25, "we went to that italian place, loved the gnocchi", "Yum!"]]);
  for (const ask of ["name of that italian restaurant", "whats that italian place called"]) assert.ok(shown(list, ask).includes("Trattoria Lucca"), shown(list, ask));
  assert.equal(readAsk("what is the name of the longest river", { now: NOW, zone: ZONE })?.past ?? false, false);
});

test("hey im Tessa is a name, i'm tired is none", () => {
  for (const said of ["hey im Tessa", "Yo this is Kwame", "it's Marcus, I do IT support", "Dana here", "Hi, I'm Priya and I run a bakery"]) assert.deepEqual(recall(talks([[90, said, "Hi!"], [3, "my ring size is 6", "Okay."]]), "whats my name"), [said], said);
  for (const said of ["im tired", "it's Monday again", "I'm Christmas shopping", "it's raining here", "This is great"]) assert.ok(!recall(talks([[90, said, "Okay."], [3, "my husbands name is Raul", "Okay."]]), "whats my name").includes(said), said);
  const list = talks([[84, "my husbands name is Raul and our kids are Nico and Vera", "Lovely."]]);
  assert.deepEqual(recall(list, "who am i married to"), [list[0]!.said]);
});

test("found them! goes with what was lost, and sold it with what was sold", () => {
  const list = chat([[5, "lost my good headphones at the Foxglove site visit", "Call them."], [4, "found them! they were in the van", "Phew."], [3, "listed my old mixer online", "Good luck."], [2, "sold it for 300", "Nice!"]]);
  for (const ask of ["did i ever find my headphones", "where were my headphones"]) assert.ok(recall(list, ask).includes(list[1]!.said), `${ask}: ${recall(list, ask).join(" | ")}`);
  assert.ok(recall(list, "how much did i get for the mixer").includes(list[3]!.said));
  assert.ok(shown(chat([[81, "can you write a contract for my dj gigs", "Here is a one-page DJ contract: fee, deposit, cancellation."]]), "pull up my contract").includes("one-page DJ contract"));
});

test("what goes into the bag, the name for the baby, the days they work and when they open again", () => {
  const wasp = "Got stung by a wasp and my arm blew up. Doc says I'm allergic and gave me an epipen";
  for (const [said, ask] of [[wasp, "plan a camping trip for me and Dev"], [wasp, "what should i pack for the lake"], ["we're expecting in January!", "what should I pack for the hospital"], ["my wife is expecting", "plan a dinner for tonight"],
    ["closing dec 24 to jan 2, we all need a break", "when are we back open"], ["closed mondays, open till 9 the rest of the week", "are we still open on mondays"], ["we're thinking Nora or June for the name", "what are we naming her"],
    ["we park at the brewery thursdays and at the farmers market sundays", "what days do we work"], ["I drive a 2015 F-150 with 140k on it", "what kind of truck do i have"], ["im vegetarian and the dining hall is so bad for that", "easy dorm meals"],
    ["im Priyanka but everyone calls me Pri", "do you know what i go by"], ["my friends call me Bo", "whats my nickname"]] as const) assert.deepEqual(recall(talks([[40, said, "Okay."], [20, "we painted the fence green", "Nice."]]), ask), [said], ask);
  for (const [said, ask] of [["I'm expecting a package on tuesday", "plan a dinner for tonight"], ["everyone calls me when the wifi is down", "whats my name"], ["closing the deal took forever", "when are we open"], ["what are we eating", "what are we naming her"]] as const)
    assert.ok(!recall(talks([[40, said, "Okay."]]), ask).includes(said), `${ask}: ${said}`);
  const list = talks([[60, "ended up buying a used one from a diner that closed, 650", "Good deal."], [18, "closing dec 24 to jan 2, we all need a break", "Well earned."], [5, "told them yes, we go back in february", "Nice."]]);
  assert.ok(recall(list, "when are we back open").includes(list[1]!.said), "when they open is asked for with when");
});

test("of a long message the part is shown for which it came up", () => {
  const filler = "We talked about the garden for a while and then about the roof and the neighbors and how the summer went by so fast. ".repeat(4);
  const list = talks([[30, `${filler}Oh and I am allergic to shellfish by the way. ${filler}`, "Good to know."], [3, `${filler}The dentist moved me to friday at 3. ${filler}`, "Okay."], [40, `${filler}Leo has asthma, so the inhaler comes along everywhere. ${filler}`, "Okay."]]);
  assert.match(shown(list, "plan a dinner for tonight"), /allergic to shellfish/);
  assert.match(shown(list, "what do i have on friday"), /dentist moved me to friday at 3/);
  assert.match(shown(list, "what should Leo take to camp"), /Leo has asthma/);
  // Without a full stop anywhere, as people text.
  const run = "so today we went to the market with everybody and it was so much fun and then we walked all the way home along the river and at the stand i told them that i am allergic to shellfish and they were really nice about it and gave us extra bread and we sat there until it got dark";
  assert.match(shown(talks([[30, run, "Sounds lovely."]]), "plan a dinner for tonight"), /allergic to shellfish/);
});

test("what they answered when IMPEX asked back belongs to what they had asked for", () => {
  const list = chat([[40, "help me write a toast for my dad", "Of course. What do you admire most about him?"], [40, "that he never missed one of my games", "That is a perfect opening."], [20, "can you find me a plumber", "Sure! Which part of town?"], [20, "the old harbor", "Harbor Plumbing has good reviews."]]);
  assert.ok(recall(list, "continue the toast").includes(list[1]!.said));
  assert.ok(recall(list, "who was that plumber").includes(list[3]!.said));
});

test("where they work, who works for them, what they watched and what hurts, however they put it", () => {
  const list = chat([[90, "hey! im priya, i work nights in the ER at st marys", "Hi Priya!"], [80, "it's just me and three guys, Hector, Mike and Tyrell", "A good size for a crew."], [70, "ugh i keep getting migraines after 3 nights in a row", "Rest helps."], [60, "watched whiplash last night, wow", "Intense film."], [50, "my son is allergic to bees", "Carry an EpiPen."], [40, "just finished reading Dune", "A classic."]]);
  for (const [ask, want] of [["where do i work", 0], ["who works for me", 1], ["my head is killing me again", 2], ["recommend me a movie", 3], ["what should be in our first aid kit", 4], ["any book ideas", 5]] as const) assert.ok(recall(list, ask).includes(list[want]!.said), `${ask}: ${recall(list, ask).join(" | ")}`);
});

test("somebody who stopped drinking is not sent to a bar, and what guests cannot eat matters for a party", () => {
  const list = chat([[72, "i quit drinking in august, 4 months sober", "That's a real achievement."], [60, "my niece is allergic to eggs", "Noted."], [50, "the amp is fixed", "Great."]]);
  for (const ask of ["suggest a bar for friday", "what's a good cocktail to order", "help me plan a birthday party"]) assert.ok(recall(list, ask).includes(list[0]!.said), `${ask}: ${recall(list, ask).join(" | ")}`);
  assert.ok(recall(list, "help me plan a birthday party").includes(list[1]!.said));
  for (const ask of ["add a progress bar to the page", "what party was lincoln in", "drink more water they say"]) assert.deepEqual(recall(list, ask), [], ask);
});

// ---- days ahead -----------------------------------------------------------------------------------------------------------

test("what do i have on friday: everything said for that day, however it was put, and nothing said for another one", () => {
  // Asked on Tuesday, December 22.
  const list = talks([[95, "soccer practice for Emma is every wednesday at the north field with coach Ramos", "Noted."], [33, "the dentist on wednesday was awful", "Oh no."], [21, "lunch with Priya on wednesday", "Enjoy."], [6, "we're closed Dec 24 to 26", "Noted."], [5, "dinner with the Kims this saturday at 7", "Have fun."],
    [1, "the plumber comes wednesday morning", "Okay."], [0.2, "i have a haircut tomorrow at 3", "Got it."], [0.1, "Mei wants fridays off in january", "Okay."], [1.1, "picking up mom tomorrow at 5", "Okay."], [0.3, "remind me what a gerund is", "A verb form."]]);
  const at = (ask: string) => recall(list, ask, { max: 6 }).sort();
  const lines = (...i: number[]) => i.map((x) => list[x]!.said).sort();
  assert.deepEqual(at("what do i have tomorrow"), lines(0, 5, 6));
  assert.deepEqual(at("what am i doing on wednesday?"), lines(0, 5, 6));
  assert.deepEqual(at("whats on for today"), lines(8));
  assert.deepEqual(at("am i free on saturday"), lines(3), "the dinner was last Saturday");
  assert.deepEqual(at("any plans for the 24th?"), lines(3));
  assert.deepEqual(at("Make the January schedule"), lines(7));
  // Where something is to be arranged for a day, what is on already matters too.
  assert.ok(at("book a table at Umi for wednesday").includes(list[0]!.said));
  assert.deepEqual(at("where am i on christmas"), lines(3));
  const off = talks([[5, "im off the 24th and 25th but working new years eve", "At least Christmas is free."], [4, "the shop is closed jan 3, 4 and 6", "Noted."]]);
  for (const ask of ["am i working on christmas", "do i work on christmas eve", "am i off on the 31st"]) assert.ok(recall(off, ask).includes(off[0]!.said), ask);
  for (const ask of ["are we open on january 4", "what do i have on jan 6"]) assert.ok(recall(off, ask).includes(off[1]!.said), ask);
  for (const ask of ["whats the weather tomorrow", "call me tomorrow", "remind me on wednesday to call the bank", "what day is tomorrow", "see you on wednesday", "is there school on wednesday in france", "wake me up at 7 tomorrow"]) assert.deepEqual(at(ask), [], ask);
});

test("what they do every week on a day belongs to that day, beside what is said for this one", () => {
  const list = chat([[141, "we park at the brewery on 3rd street friday and saturday, and at the hospital on mondays", "Good spots."], [113, "i bartend at The Rusty Nail wed thru sat", "Busy week."], [90, "im off friday and saturday", "Enjoy!"], [6, "closed from dec 24 to jan 2", "Enjoy the rest!"]]);
  assert.deepEqual(recall(list, "where are we on saturday"), [list[0]!.said, list[1]!.said, list[3]!.said]);
  assert.deepEqual(recall(list, "what do i have on monday"), [list[0]!.said, list[3]!.said]);
  assert.ok(!recall(list, "what do i have on tuesday").includes(list[1]!.said));
});

test("a question nobody could answer is not evidence", () => {
  const list = talks([[3, "when is noas wedding", "I don't have any information about that."], [60, "my sister Noa is getting married in June", "How lovely!"]]);
  assert.deepEqual(recall(list, "when is Noa's wedding?"), [list[1]!.said]);
});

test("a line shows the day, his words and the part that fits, and the answer only when it says something", () => {
  const long = `${"We had a long day and talked about nothing in particular. ".repeat(12)}The code for the garage door is on the blue note. ${"And then we went home and slept. ".repeat(12)}`;
  const a = readAsk("where is the garage door code?", { now: NOW, zone: ZONE })!;
  const line = (said: string, answer: string) => talkLine(rank(a, [{ id: "x", at: NOW - 21 * DAY, said, answer }], { now: NOW, max: 3 })[0]!, { now: NOW, zone: ZONE, said: 160, answer: 80, who: "Michael" });
  const told = line(long, "Understood, I will keep that in mind.");
  assert.match(told, /Dec 1, 3 weeks ago/);
  assert.match(told, /garage door is on the blue note/);
  assert.ok(!/Understood/.test(told), "a nod to something he told is left out");
  assert.ok(told.length < 240, `${told.length}`);
  assert.match(line("what is the code of the garage door", "It is on the blue note."), /what is the code of the garage door" You: "It is on the blue note\."/);
});

// ---- the made-up chats ---------------------------------------------------------------------------------------------------

export function score(p: Person): { found: number; asked: number; extra: number; plain: number; missed: string[]; noise: string[] } {
  const list: Talk[] = p.talk.map((l, i) => ({ id: `t${i}`, at: saidAt(l), said: l[3], answer: l[4] }));
  const r = { found: 0, asked: 0, extra: 0, plain: 0, missed: [] as string[], noise: [] as string[] };
  for (const c of p.cases) {
    const got = shown(list, c.ask, { ...(c.before ? { before: c.before } : {}), said: 220, answer: 160 });
    if (c.want) { r.asked++; if (c.want.test(got)) r.found++; else r.missed.push(`${c.ask} -> ${got.replace(/\n/g, " / ") || "nothing"}`); } else { r.plain++; if (got) { r.extra++; r.noise.push(`${c.ask} -> ${got.replace(/\n/g, " / ")}`); } }
  }
  return r;
}

test("the made-up chat it was built against: what is asked for is found, and nothing is brought up for the rest", () => {
  const r = score(FIRST);
  assert.ok(r.found >= r.asked - 1, `${r.found} of ${r.asked}\n${r.missed.join("\n")}`);
  assert.ok(r.extra <= 1, `${r.extra} of ${r.plain}\n${r.noise.join("\n")}`);
});

test("a second made-up chat it was not built against", () => {
  const r = score(SECOND);
  assert.ok(r.found >= Math.ceil(r.asked * 0.8), `${r.found} of ${r.asked}\n${r.missed.join("\n")}`);
  assert.ok(r.extra <= Math.floor(r.plain * 0.1), `${r.extra} of ${r.plain}\n${r.noise.join("\n")}`);
});

// ---- saved notes --------------------------------------------------------------------------------------------------------

const notes = ["The user is allergic to peanuts", "Shoe size is 10.5", "I take the train to work", "Our supplier for knives is Kirschner Steel", "The user's sister is called Noa", "The chiropractor is Dr. Feldman", "Michael is my brother", ...Array.from({ length: 30 }, (_, i) => `Shelf ${i} in the garage holds paint`)].map((text) => ({ text }));
const noted = (request: string, before: string[] = []) => notesFor(request, notes, 6, { before }).map((n) => n.text);

test("a note comes up by a telling word in any form, by a near one, and through a slip of the finger", () => {
  assert.deepEqual(noted("whos our knife vendor"), ["Our supplier for knives is Kirschner Steel"]);
  assert.deepEqual(noted("whats my sisters name"), ["The user's sister is called Noa"]);
  assert.deepEqual(noted("call the chiropracter"), ["The chiropractor is Dr. Feldman"]);
  assert.deepEqual(noted("what is michaels job"), ["Michael is my brother"], "a name is a name, unless it is the person's own");
  assert.equal(noted("what is on the shelf in the garage").length, 6);
  for (const t of ["whats a good name for a boat", "hi", "good job", "how high is the eiffel tower", ""]) assert.deepEqual(noted(t), [], t);
});

test("what matters for a request comes without a shared word, also for what they ask right after it", () => {
  assert.deepEqual(noted("plan a dinner for friday"), ["The user is allergic to peanuts"]);
  assert.deepEqual(noted("find me new sneakers"), ["Shoe size is 10.5"]);
  assert.deepEqual(noted("make it for 6 people", ["plan a dinner for friday"]), ["The user is allergic to peanuts"]);
  assert.deepEqual(noted("swap the chicken for something else", ["plan a dinner for friday"]), ["The user is allergic to peanuts"]);
  assert.deepEqual(noted("how high is the eiffel tower", ["plan a dinner for friday"]), []);
  assert.deepEqual(noted("we had dinner at eight"), [], "nothing is asked for");
});

test("a limit that can do harm when forgotten comes before tastes", () => {
  const tastes = [...["pizza", "sushi", "curry", "salad", "soup", "rice", "pasta", "bread"].map((x) => `The user loves ${x}`), "The user is allergic to shellfish"].map((text) => ({ text }));
  assert.equal(notesFor("find a recipe for tonight", tastes, 3)[0]!.text, "The user is allergic to shellfish");
});

test("earlier talk that matters for a request also comes for what they ask right after it", () => {
  const talks: Talk[] = [{ id: "a", at: NOW - 40 * DAY, said: "i'm allergic to shellfish btw", answer: "Good to know." }];
  const found = (text: string, before: string[]) => { const ask = readAsk(text, { now: NOW, zone: "America/New_York", before }); return ask ? rank(ask, talks, { now: NOW, max: 4 }).map((f) => f.talk.id) : []; };
  assert.deepEqual(found("swap the beef for something else", ["plan a dinner for friday"]), ["a"]);
  assert.deepEqual(found("make it for 6 people", ["plan a dinner for friday"]), ["a"]);
  assert.deepEqual(found("how high is the eiffel tower", ["plan a dinner for friday"]), []);
});

test("a name they gave somebody is known from then on, also written small", () => {
  for (const [said, names] of [["my dog rex is a 9 year old beagle", ["rex"]], ["noa is my sister", ["noa"]], ["i went with my friend Dan to the lake", ["dan"]], ["my wife's name is maya", ["maya"]], ["we named the boat luna", ["luna"]], ["our cat is called miso", ["miso"]],
    ["Kasey called, daughter Kasey got into Texas Tech", ["kasey"]], ["Mom of three here, Ava is 11, Leo is 8", ["ava", "leo"]], ["load to Memphis paid well", ["memphis"]], ["we read The Covenant of Water on Harbor Blvd", []], ["send me a PDF by Friday", []],
    ["my dog ate the couch", []], ["my boss wants the report on monday", []], ["my sister lives in boston", []], ["i called customer service", []], ["my son called yesterday", []], ["is rex my dog?", []], ["this is my brother", []]] as const) assert.deepEqual(namesIn(said).sort(), names.map(stem).sort(), said);
  const said = ["my dog rex is a 9 year old beagle", "rex sleeps a lot lately", "noa is my sister, she loves pottery", "my boss wants the quarterly report on monday", "the lake house was cold"];
  const talks: Talk[] = said.map((t, i) => ({ id: String(i), at: NOW - (20 - i) * DAY, said: t, answer: "Okay." }));
  const found = (text: string) => { const ask = readAsk(text, { now: NOW, zone: "America/New_York" }); return ask ? rank(ask, talks, { now: NOW, max: 4 }).map((f) => f.talk.said) : []; };
  assert.deepEqual(found("what food is good for rex"), said.slice(0, 2));
  assert.deepEqual(found("gift ideas for noa"), [said[2]]);
  assert.deepEqual(found("is the annual report of apple out"), [], "a thing is not a name");
  assert.deepEqual(found("a story about a house in the woods"), []);
});

test("what must be known about somebody comes up when they are named, whatever is asked", () => {
  const list = talks([[118, "Leo has asthma so we always carry the blue inhaler", "Good to know."], [100, "my mother in law Carol can't have gluten", "Noted."], [50, "Leo loves dinosaurs", "Fun."], [40, "Ava needs new skates", "Which size?"], [10, "leo lost a tooth", "Tooth fairy time!"]]);
  assert.ok(recall(list, "What does Leo need for the field trip").includes(list[0]!.said));
  assert.ok(recall(list, "what does leo need for the field trip").includes(list[0]!.said), "also written small");
  assert.ok(recall(list, "book a table for four, carol is coming").includes(list[1]!.said));
  assert.deepEqual(recall(list, "what does Ava need for the field trip").filter((said) => /asthma|gluten/.test(said)), []);
});

test("the kids stand for each of them: what must be known about one comes up for both", () => {
  const list = chat([[144, "i got my kids wed and every other weekend, zoe is 9 and eli is 6", "Noted."], [139, "eli's scared of dogs so keep that in mind if u suggest stuff", "I will."], [138, "zoe can't have dairy", "Noted."], [137, "marla has asthma", "Noted."], [60, "zoe got an A in math", "Great!"]]);
  assert.ok(recall(list, "where can i take the kids saturday").includes(list[1]!.said), recall(list, "where can i take the kids saturday").join(" | "));
  assert.ok(recall(list, "what should i cook for my kids").includes(list[2]!.said), recall(list, "what should i cook for my kids").join(" | "));
  assert.ok(!recall(list, "what should i cook for my kids").includes(list[3]!.said));
});

test("what they or their guests cannot have matters for what is eaten, however either is put", () => {
  const list = chat([[109, "one of my students, Jaylen, has a peanut allergy, the bad kind", "Noted."], [71, "we're trying to get pregnant, started ivf this month", "I'm rooting for you both."], [84, "my knees hurt from standing all day", "Good shoes and a mat can help."]]);
  assert.ok(recall(list, "what do i need to know before i bring cupcakes to class").includes(list[0]!.said));
  assert.ok(recall(list, "is sushi ok for me right now").includes(list[1]!.said));
  assert.ok(recall(list, "suggest shoes for work").includes(list[2]!.said));
  assert.deepEqual(recall(chat([[88, "doc says my blood pressure is 150 over 95, gotta cut the salt", "Small changes help."]]), "recommend something for dinner tonight"), ["doc says my blood pressure is 150 over 95, gotta cut the salt"]);
  for (const ask of ["what does ivf stand for", "who invented the cupcake", "how much salt is in the sea"]) assert.deepEqual(recall(list, ask), [], ask);
});

test("what their business is comes up for what they have written for it", () => {
  const list = chat([[145, "Hi, I am Lucia. I have a food truck, Sazon, we make peruvian food", "Welcome, Lucia!"], [121, "best seller is the lomo saltado, 14 dollars", "Sounds delicious."], [60, "the tire on the back left loses air", "Have it checked."]]);
  assert.deepEqual(recall(list, "write a job ad"), [list[0]!.said]);
  assert.deepEqual(recall(list, "make a flyer for our grand opening"), [list[0]!.said]);
  assert.ok(recall(list, "write an instagram post about our most popular dish").includes(list[1]!.said), recall(list, "write an instagram post about our most popular dish").join(" | "));
  assert.deepEqual(recall(list, "write a poem about the sea"), []);
});

test("what somebody wants written about something of theirs is found by its meaning too", () => {
  const list = chat([[150, "Hey, Dev here. I'm building Parcelo, we do same day delivery for pharmacies", "Nice to meet you, Dev!"], [144, "We're 7 people, all remote except me and Anika", "Good size to move fast."], [52, "my bf jordan and i broke up", "I'm sorry."], [9, "the plumber comes at 3", "Okay."]]);
  for (const [ask, want] of [["write a one line description of my company", 0], ["how big is the team", 1], ["what's my ex's name", 2]] as const) assert.ok(recall(list, ask).includes(list[want]!.said), `${ask}: ${recall(list, ask).join(" | ")}`);
  assert.deepEqual(recall(list, "write a haiku about the moon"), []);
});

test("an injury, a medicine and the hours somebody keeps free matter for what is planned", () => {
  const list = chat([[95, "Dr. Lindqvist changed my heart pills to 25 milligrams.", "Noted."], [90, "tore my acl at practice :((( surgery is on the 22nd", "Rest up."], [54, "I don't take calls before 10, that's my deep work time", "Mornings stay free."], [46, "I fell in the bathroom last week but nothing is broken.", "I'm glad."], [22, "trying to stay off caffeine, it messes with my sleep", "Good call."]]);
  for (const [ask, want] of [["Is grapefruit alright with what I take?", 0], ["can u give me a leg workout", 1], ["schedule a call with a candidate tomorrow", 2], ["How can I make my home safer?", 3], ["suggest an afternoon pick me up", 4]] as const) assert.ok(recall(list, ask).includes(list[want]!.said), `${ask}: ${recall(list, ask).join(" | ")}`);
});

test("things of a household, a job and a hobby are found by other words for them", () => {
  const list = talks([[90, "the kitchen faucet drips", "Tighten the cartridge."], [80, "my bike has a flat", "Patch it."], [70, "left my suitcase at grand central", "Call lost and found."], [60, "I don't work for tobacco firms", "Fair enough."], [50, "our boiler is from 1998", "That is old."], [40, "my physio is on 5th street", "Noted."], [30, "I quit cigarettes in may", "Well done."], [20, "the parcel from ikea is late", "Annoying."]]);
  for (const [ask, want] of [["who can fix our leaking sink", 0], ["where is my luggage", 2], ["a vape company wants a logo from me, should i take it", 3], ["how old is our furnace", 4], ["when did my package from ikea ship", 7]] as const) assert.ok(recall(list, ask).includes(list[want]!.said), ask);
});

test("advice IMPEX gave before is shown with what it was given for", () => {
  const list = talks([[100, "the lemon cake turned out too dry. I baked it for 50 minutes at 350.", "Try 38 minutes next time, and add a spoon of yogurt."], [50, "we painted the hall", "Lovely. Give it 2 coats."]]);
  assert.match(shown(list, "how long should i bake the lemon cake"), /Try 38 minutes/);
  assert.doesNotMatch(shown(list, "what color did we paint the hall"), /2 coats/, "only when the kind of thing they ask for is in it");
});

test("what they charge comes up for a quote, and how their day goes for a plan of it", () => {
  const list = talks([[133, "my hourly rate is 85, rush jobs 120", "Noted."], [29, "i work best at night, dont suggest morning stuff", "Got it."], [20, "our hours are 10 to 6", "Noted."], [10, "the vet charges 60 a visit", "That is fair."]]);
  assert.deepEqual(recall(list, "Draft a quote for a 10 hour logo job"), [list[0]!.said]);
  assert.deepEqual(recall(list, "write an invoice for the Miller job"), [list[0]!.said]);
  assert.deepEqual(recall(list, "can you plan my day"), [list[1]!.said]);
  assert.deepEqual(recall(list, "write a post about our holiday hours"), [list[2]!.said]);
  assert.deepEqual(recall(list, "give me a quote from lincoln"), []);
  assert.deepEqual(recall(list, "who designed the Nike rate card"), [], "a word in common is not enough for a question about the world");
  const shop = talks([[94, "We open 10 to 7 Tuesday through Saturday", "Got it."], [20, "we'll be closed Dec 24 to 26", "Noted."], [9, "is the garage door open", "I can't tell from here."]]);
  for (const ask of ["write a post about our holiday hours", "a customer asks if we're open on Monday", "make a sign with our opening times"]) assert.deepEqual(recall(shop, ask), [shop[0]!.said, shop[1]!.said], ask);
});

test("what they answered when IMPEX asked about them is known from then on", () => {
  const list = chat([[60, "hey can you help me with some stuff", "Of course! What's your name?"], [60, "Rowan", "Nice to meet you, Rowan!"], [50, "suggest something for dinner tonight", "Sure! Any allergies or foods you avoid?"], [50, "shellfish", "Then lemon chicken with rice."],
    [40, "i need new running shoes", "Happy to help. What size do you wear?"], [40, "10.5", "Got it."], [30, "plan a trip to the coast", "Sounds good. Where do you live?"], [30, "Leeds", "Then Whitby is close."], [20, "we got a puppy", "Aww, what's her name?"], [20, "Biscuit", "Cute!"],
    [15, "what should i cook tonight", "What do you feel like eating?"], [15, "why do you ask", "To suggest something you like."]]);
  assert.ok(recall(list, "whats my name").includes("Rowan"));
  assert.deepEqual(recall(list, "plan a dinner for four"), ["shellfish"], "a request that only got a question back says nothing");
  assert.ok(recall(list, "find me some sneakers under 100").includes("10.5"));
  assert.ok(recall(list, "any good bakeries near me").includes("Leeds"));
  assert.ok(recall(list, "what can biscuit chew on").includes("Biscuit"), "a name is one, also written small");
  for (const ask of ["who won the league", "whats 12 times 9", "why do cats purr"]) assert.deepEqual(recall(list, ask), [], ask);
  const a = readAsk("plan a dinner for four", { now: NOW, zone: ZONE })!;
  assert.match(talkLine(rank(a, list, { now: NOW, max: 3 })[0]!, { now: NOW, zone: ZONE, said: 160, answer: 80, who: "Michael" }), /You asked: "Any allergies or foods you avoid\?" Michael: "shellfish"/);
});

test("who is coming, staying or working on a certain day: what was said for that day, also over the end of a month", () => {
  const list = talks([[9, "my wife's parents are here from the 23rd to the 2nd, they only speak Portuguese", "A full house!"], [2, "guy named Trevor paid a deposit for the 27th, 4 people", "Noted."], [5, "we're off between christmas and new years", "Enjoy."], [40, "i stay home with our twins", "Two at once!"], [30, "Lena works from 2 to 9", "Okay."]]);
  const at = (ask: string) => recall(list, ask).sort(), lines = (...i: number[]) => i.map((x) => list[x]!.said).sort();
  for (const ask of ["whos coming on the 27th", "who is booked on the 27th?", "who's here on the 27th"]) assert.deepEqual(at(ask), lines(0, 1, 2), ask);
  for (const ask of ["who's staying with us over new years", "who will be visiting on january 1"]) assert.deepEqual(at(ask), lines(0, 2), ask);
  assert.deepEqual(at("who's here on january 2"), lines(0));
  for (const ask of ["whos coming", "who's playing tonight", "who works for nasa"]) assert.deepEqual(at(ask), [], ask);
});

test("a question about the world brings up nothing for a word in common or for being near in meaning", () => {
  const list = talks([[36, "The judges said our rumba was stiff", "Work on it."], [2, "guy named Trevor paid a deposit for the 27th, 4 people, first timers", "Noted."], [61, "I decided Ilse dies at the end", "Bold."], [155, "boat's a 34 foot Contender, named her Second Wind", "Nice."], [20, "aunt may won the pie contest", "Go aunt May!"]]);
  for (const ask of ["Who invented the rumba?", "who won the marlins game", "what year did tolkien die", "how many feet in a fathom", "when was the zipper invented", "how many ounces are in a cup"]) assert.deepEqual(recall(list, ask), [], ask);
  assert.deepEqual(recall(list, "who won the pie contest"), [list[4]!.said]);
});

test("what they charge, however short they put it; who they are for a bio; and how old the twins are", () => {
  const list = talks([[160, "I run fishing charters out of Islamorada", "Good to meet you!"], [149, "half day is 700, full day 1100, six people max", "Got it."], [140, "our twins, Maya and June, just turned 3", "Happy birthday to them!"], [120, "maya bit another kid today", "It happens."], [15, "my knee is shot from crawling around on the floor", "Kneepads!"], [12, "the drive is 2 days", "Long."]]);
  for (const ask of ["what do i charge for a full day", "what are my rates", "write a quote for a half day trip"]) assert.ok(recall(list, ask).includes(list[1]!.said), ask);
  for (const ask of ["write a short bio for my website", "write the about us page", "help me with my linkedin headline"]) assert.ok(recall(list, ask).includes(list[0]!.said), ask);
  for (const ask of ["how old are my kids", "how old are the girls"]) assert.ok(recall(list, ask).includes(list[2]!.said), ask);
  for (const ask of ["easy workout i can do at home", "a good workout we can do on the beach"]) assert.deepEqual(recall(list, ask), [list[4]!.said], ask);
  const back = talks([[8, "back's been killing me after long days on the tower", "Stretch."], [6, "back in the office tomorrow", "Okay."]]);
  assert.deepEqual(recall(back, "suggest a workout for tonight"), [back[0]!.said]);
  for (const said of ["i can do ten pushups now", "so i can do the dishes later", "the bio of lincoln is long"]) assert.deepEqual(recall(list, said), [], said);
});

test("somebody in a wheelchair gets places they can enter; fasting days and what goes badly with their pills are kept in mind at table", () => {
  const list = talks([[170, "I'm in a wheelchair btw so ramps matter when u suggest places", "Thanks for telling me."], [94, "I can't have anything with grapefruit because of my heart pills.", "That's an important one."], [48, "I fast on Wednesdays.", "Noted."], [20, "the hotel was nice", "Good."]]);
  for (const ask of ["find a brunch spot for saturday", "book me a hotel in Osaka", "any good museums near me", "plan a trip to Rome", "where can we go for my birthday"]) assert.ok(recall(list, ask).includes(list[0]!.said), ask);
  for (const ask of ["Suggest a breakfast for me.", "Can you suggest lunch for Wednesday?", "what juice should i buy"]) assert.ok([1, 2].every((i) => recall(list, ask).includes(list[i]!.said)), ask);
  for (const ask of ["how tall is the louvre museum", "tell me a joke", "translate hotel to french", "how does a wheelchair ramp work"]) assert.ok(!recall(list, ask).includes(list[1]!.said) && !recall(list, ask).includes(list[2]!.said), ask);
  for (const ask of ["how tall is the louvre museum", "tell me a joke", "translate hotel to french", "write a poem"]) assert.deepEqual(recall(list, ask), [], ask);
});

test("a line that comes very near is shown whatever kind of question it is, and one that shares the telling word before one that does not", () => {
  const list = talks([[144, "I send 300 dollars every month through Remitly.", "That's a great help to them."], [106, "I got the grant!! It pays half.", "Congratulations!"], [128, "Number 114 has mastitis, on antibiotics till Friday.", "Keep her milk out of the tank."], [94, "I can't have grapefruit because of my heart pills.", "Right."], [146, "The bulk tank quit cooling last night.", "Call the dairy service."], [145, "Repairman was here, it was the compressor. $2,300.", "Ouch."], [20, "My church choir sings on Christmas Eve at 7.", "Beautiful."]]);
  for (const [ask, want] of [["How do I send money home?", 0], ["Which cow was on antibiotics?", 2], ["What did the tank repair cost?", 5]] as const) assert.ok(recall(list, ask).includes(list[want]!.said), ask);
  for (const said of ["God bless you.", "amen", "how do i boil an egg", "what is the capital of peru"]) assert.deepEqual(recall(list, said), [], said);
});

test("what matters also comes up when they only say what they are about to do", () => {
  const list = talks([[100, "my passport expires in January", "Renew it soon."], [80, "my left knee hurts when I run downhill", "Take care."], [60, "my mother in law Carol can't have gluten", "Noted."]]);
  for (const [said, want] of [["we're flying to Rome after new year", 0], ["just signed up for a half marathon", 1], ["thinking about a marathon in spring", 1], ["we are having people over for dinner on saturday", 2], ["im so hungry", 2]] as const) assert.deepEqual(recall(list, said), [list[want]!.said], said);
  for (const said of ["our flight was awful", "dinner was great", "im running late", "we ran out of milk", "the marathon is on tv", "book me a train to Boston", "i was hungry all day yesterday"]) assert.deepEqual(recall(list, said).filter((x) => x !== list[0]!.said || !/train/.test(said)), [], said);
});

test("people leave out who when they text: it is about them all the same", () => {
  const list = talks([[90, "allergic to walnuts btw", "Noted."], [80, "moved to Leeds last month", "How is it?"], [70, "hurt my knee playing football", "Rest it."], [60, "working as a nurse now", "Congrats!"], [50, "love hiking", "Nice."], [40, "have a good day", "You too."], [30, "got it", "Good."], [20, "hate to say it but the soup was bad", "Oh no."]]);
  for (const [ask, want] of [["suggest a cake", 0], ["any good bakeries near me", 1], ["whats my job", 3], ["what do i like", 4]] as const) assert.deepEqual(recall(list, ask), [list[want]!.said], ask);
  assert.deepEqual(recall(list, "make me a workout plan"), [list[2]!.said, list[4]!.said]);
});

const NAMED_THERE = talks([[60, "took the kids to Barton Springs, freezing but they loved it", "Ha, sounds refreshing!"], [58, "dinner at Loro was 96 for two, way too loud", "Noted, a loud one."], [48, "dr haddad charged 180 for the cleaning", "Okay."],
  [44, "i started The Overstory, got to page 120", "Enjoy it!"], [38, "tried blue apron for a month, cancelled it, too much packaging", "Makes sense."], [33, "saw Dune 2 with Nadia, fell asleep halfway", "Long movie!"], [22, "flew frontier to Denver in march, they lost our bag", "Ugh."],
  [18, "we painted the bedroom blue", "Nice."], [12, "the Peloton is still in its box in the garage", "It is waiting for you."], [9, "Uncle Ray moved to Tulsa", "A big change."], [6, "the honey jar broke in my bag", "Sticky!"]]);

test("a message that leans on what IMPEX just wrote is about what was named there (E-1685)", () => {
  for (const [said, answer, ask, want] of [
    ["any ideas for dinner on friday", "Loro is great for two: smoked brisket and a lively patio. Want me to find a table?", "how much was it last time", 1],
    ["where can we swim this weekend", "Barton Springs is open till 10 and stays at 68 degrees all year.", "did we like it there", 0],
    ["my tooth hurts", "That needs a look soon. Dr. Haddad has openings on Thursday at 9 and 2.", "how much did he take last time", 2],
    ["what should i read on the plane", "How about *The Overstory*? It's long, but perfect for a flight.", "where did i stop", 3],
    ["i need to eat better", "A meal kit could help. Blue Apron starts at $9 a serving.", "why did i quit that one", 4],
    ["what should we watch tonight", "**Dune 2** is on Max now and it's gorgeous on a big screen.", "have i seen it", 5],
    ["whats the cheapest flight to denver", "Frontier, $78 round trip, leaving Friday at 6:10 AM.", "how did it go with them last time", 6],
    ["how can i get fit at home", "Use what you have: 20 minutes on the Peloton three times a week.", "where is that thing", 8],
    ["who could help us move", "You could ask Uncle Ray, he has the truck.", "where does he live now", 9],
  ] as const) assert.deepEqual(recall(NAMED_THERE, ask, { before: [said], answers: [answer] }), [NAMED_THERE[want]!.said], ask);
});

test("what IMPEX named also counts when they name the thing by its kind and nothing holds that word, and after a question in between (E-1685)", () => {
  const after = (ask: string, before: string[], answers: string[]) => recall(NAMED_THERE, ask, { before, answers });
  const tooth = "That needs a look soon. Dr. Haddad has openings on Thursday at 9 and 2.";
  assert.ok(after("what did the last visit cost", ["my tooth hurts"], [tooth]).includes(NAMED_THERE[2]!.said));
  assert.deepEqual(after("what did i pay for mine", ["whats a good meal kit"], ["Blue Apron starts at $9 a serving."]), [NAMED_THERE[4]!.said]);
  assert.deepEqual(after("how much was it last time", ["any ideas for dinner on friday", "is it open late"], ["Loro is great for two, with a lively patio.", "Yes, until 11."]), [NAMED_THERE[1]!.said]);
  // Asked short, they leave out where; and a name they use themselves is one, also at the start of a sentence.
  assert.deepEqual(after("what did we pay", ["any ideas for dinner on friday"], ["Loro is great for two, with a lively patio."]), [NAMED_THERE[1]!.said]);
  assert.deepEqual(recall(talks([[8, "our realtor Simone says we could list at 540", "Good number."]]), "what price did she think", { before: ["should we sell now"], answers: ["Spring is stronger. Simone could run the numbers."] }), ["our realtor Simone says we could list at 540"]);
  // Of several, each they ever spoke of.
  assert.deepEqual(after("have we been to any of them", ["where can we go with the kids"], ["Three ideas:\n1. Barton Springs\n2. Zilker Park\n3. Loro, it has a big patio"]), [NAMED_THERE[0]!.said, NAMED_THERE[1]!.said]);
});

test("what IMPEX named brings up nothing for a message about something else, for words of a sentence or for a text it wrote for them (E-1685)", () => {
  const loro = "Loro is great for two: smoked brisket and a lively patio.", none = (ask: string, said: string, answer: string) => assert.deepEqual(recall(NAMED_THERE, ask, { before: [said], answers: [answer] }), [], `${ask} / ${answer}`);
  for (const ask of ["whats a good movie for tonight", "how do i center a div", "what is the capital of peru", "translate hello to french", "thanks!", "tell me a joke about cats"]) none(ask, "any ideas for dinner on friday", loro);
  none("how is that possible", "tell me a fun fact", "Honey never spoils. Jars from ancient Egypt were still good.");
  none("why is that", "what color suits a small office", "Blue calms people down. Darker tones make a room look smaller.");
  none("make it shorter", "write a review of last night", "We had dinner at Loro and loved every bite. The patio is lovely, and the staff could not be kinder.");
  none("who is in it", "whats a good new movie", "Oppenheimer is worth three hours of your time.");
  // What it is about is what IMPEX named, and they never spoke of that: a price of something else would only mislead.
  none("how much was it last time", "find me a place for sushi", "Hoshi on 5th Street has 4.6 stars.");
  none("could we live there", "tell me about mars", "Mars is the fourth planet.");
});

test("a remark about something IMPEX had just named is found under that name later, and shown with it (E-1686)", () => {
  const list = chat([[30, "find me a good sushi place", "Umi on 5th Street: 4.6 stars, open until 11."], [30, "we hated it there, the rice was cold", "Noted, I will skip it."], [28, "who can fix my shoulder", "Dr. Feldman has an opening on Thursday."], [28, "he was rude to my mom, no thanks", "Understood."],
    [25, "what should we watch", "**The Bear**, season 3 just came out."], [25, "too stressful for me", "Fair."], [22, "where can we take the kids", "Zilker Park has a new playground."], [22, "leo broke his arm there", "Oh no."], [20, "whats the capital of peru", "Lima. It has 10 million people."], [20, "i had pasta for lunch", "Yum."]]);
  const at = (i: number) => list[i]!.said;
  assert.deepEqual(recall(list, "book a table at Umi for friday"), [at(1)], "with what IMPEX wrote, so not the request before it as well");
  assert.ok(recall(list, "should i see dr feldman or dr cole").includes(at(3)));
  assert.ok(recall(list, "put on the bear").includes(at(5)));
  assert.ok(recall(list, "lets go to Zilker Park sunday").includes(at(7)));
  assert.ok(!recall(list, "is Lima a nice city").includes(at(9)), "what does not point at it has nothing to do with it");
  assert.match(shown(list, "book a table at Umi for friday"), /You wrote: "Umi on 5th Street: 4\.6 stars, open until 11\." Michael: "we hated it there, the rice was cold"/);
  // Where IMPEX's words must not stand in one line with theirs, they do not.
  const a = readAsk("book a table at Umi for friday", { now: NOW, zone: ZONE })!, line = rank(a, list, { now: NOW, max: 4 }).find((f) => f.talk.said === at(1))!;
  assert.match(talkLine(line, { now: NOW, zone: ZONE, said: 160, answer: 80, who: "Michael", own: "  You: " }), /\n {2}You: "Umi on 5th Street[^\n]*\n {2}Michael: "we hated it there/);
});

test("notes about the person come up for a question about themselves, however they were saved", () => {
  const notes = ["Name is Rowan", "Allergic to peanuts", "Works as a nurse", "Is 34 years old", "Wife is called Dana", "Lives in Leeds", "Likes climbing", "The store opens on January 20"].map((text) => ({ text }));
  const found = (ask: string, most = 6) => notesFor(ask, notes, most).map((n) => n.text);
  for (const [ask, want] of [["whats my name", "Name is Rowan"], ["whats my job", "Works as a nurse"], ["where do i work", "Works as a nurse"], ["how old am i", "Is 34 years old"], ["where do i live", "Lives in Leeds"], ["what do i like", "Likes climbing"]] as const) assert.deepEqual(found(ask), [want], ask);
  assert.deepEqual(found("what do you know about me", 20).sort(), notes.map((n) => n.text).sort(), "all of it");
});
