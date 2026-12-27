// IMPEX needs a fact before it can make what he ordered: the plain question goes out as it is (E-2010), and the fact he gives goes on with the
// order, with its tools and its check of what was made (E-2012). The models are pretend ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { answersQuestion, asksBefore } from "../../src/brain/question-back.ts";
import type { AdapterRequest, AdapterResult } from "../../src/models/types.ts";
import { needsFromHim } from "../../src/shared/his-answer.ts";
import { testApp } from "./helpers.ts";

process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "impex-question-back-"))); // write_document puts its files into ./workspace

test("E-2010: an answer that asks for a fact, a file or a text the work needs is told from one that is done, offers or gives up", () => {
  for (const text of [
    "How many guests are you expecting?", "Which lease do you mean? Please send me the file.", "Send it to me and I'll make the PDF.", "Please give me your costs first: rent, food, gas and phone.",
    "I need the names of the players before I can make the roster.", "There's no contract attached. Please attach it and I'll convert it to Word.", "To write the invoice I need the client's name, the amount and the due date.",
    "Once you tell me the date and the place, I'll make the invitation.", "What should the flyer say, and when is the sale? As soon as I have that, I'll make it.", "I don't see the photo you mention. Could you upload it again?",
    "Happy to make the spreadsheet! Tell me what you spent this month, and on what.", "Here's what I need for the contract: both names, the address and the price.",
    "Let me know the rent and the start date and I'll write the lease.", "I'd love to help. What's the name of your business? (Any colors you like?)", "Before I start: who is the talk for, and how long should it be?",
    "Paste the text here and I'll turn it into a Word file.", "Nothing is attached yet. Share the recipe and I'll get started.", "Would you like the letter to be formal or friendly?",
    "I have a few questions first. Who is it for? When is it due?",
    "Which of the two leases should I turn into a PDF?", "What name should I put on the invoice?", "Whose address should I use, yours or the tenant's?", "Still missing: the wedding date and the venue.",
    "Needed: the list of players and the kickoff time.", "I can't write the invoice without the client's name.", "I can't make the roster until I have the players' names.", "Can't start yet, no photo came through.",
    "How should I split the rent, by room or by person?", "Which months do you want in it?", "Your message ends after \"the prices are\". What are they?",
    "Sure. Just reply with the players' names and their shirt numbers.",
    "I don't see any recipe here, can you paste it or upload the file? Once I have it I can turn it into a PDF (I can't email files myself, but you can download it).",
    "Gladly! Send me the songs, you can type them in or share a screenshot, and I'll make the list for you.", "Do you want it to start on Monday or on Sunday?", "Do you want it to cover the whole year?",
    "Would you like any photos on the flyer?",
    "Once I know the names, I'll make the list.", "If you tell me the date, I'll finish the invitation.",
    "Happy to! Please send the photo, and tell me if you want it on one page or two.", "Upload the list here and let me know when you want it.",
    "Please tell me when it is due.", "Let me know whether the price includes tax.", "Tell me how you want it laid out.", "Tell me if the party is indoors or outdoors.",
    "I require the names of the players before I can print the roster.", "I am unable to start without the photo; upload it when you are ready.", "Still waiting for the venue so that I can finish the invitation.", "What color would you like for the cover. I can begin right away.",
  ]) assert.equal(needsFromHim(text), true, text);
  for (const text of [
    "Your spreadsheet is ready. Do you want any changes?", "I've made the document. Anything else?", "Here is your lease: lease.docx. Let me know what you think.", "The PDF is attached. Please send it to your landlord.",
    "I can't create files here. Copy the text into Word and save it.", "Would you like me to make the PDF now?", "Shall I create the presentation?", "Done! Want me to email it to Bob?",
    "Here's the outline. Tell me if you want more slides.", "The budget is below. Paste it into Excel and you're set.", "I created the flyer; share it with your team and let me know how it goes.",
    "I can make a spreadsheet for that. Want one?", "The report is finished. Which format would you like next?", "I'm unable to make a PowerPoint. Please use Google Slides instead.",
    "It is saved as menu.pdf. Give it a look and tell me if the prices are right.", "Rent 900, food 400, gas 80: 1,380 in all.", "Your deck has six slides now. Should I add a closing one?",
    "Everything is in the workbook. Let me know if you need more.",
    "I can't make a Word file here. Should I give you the text instead?", "I wasn't able to create the PDF. Which other format would you like?", "The invoice is ready. What should I do next?",
    "All six slides are in the deck. Which part should I change?", "Saved. Where should I send it?", "I can't export to PDF. Please copy the text and print it.",
    "One moment, give me a second while I build the sheet.", "Give me a shout if something is off.", "Do you want it now?", "I could make a workbook. Would you like one?", "Would you like any changes?",
    "I don't have a way to make PowerPoint files. I can write the outline here if you have Slides. Let me know how you'd like to go on.", "Sorry, there's no tool for PDFs here. If you have Word, I can give you the text for it.",
    "We do not have any option to create spreadsheets. Which app do you use?",
    "Please send the finished flyer to your printer and tell me how it goes.", "Paste the table into your sheet, and let me know if a column is missing.",
    "Tell me when you're done with it.", "Let me know how it goes.", "Let me know if anything is off.", "Tell me if it looks right.", "Let me know how it turned out.", "Tell me when it's ready to print.",
    "Let me know if you'd like another one.", "The slides are ready when you are.", "I've done what you would like: the deck is saved.", "The upload is still waiting for the server, it will be there in a minute.",
  ]) assert.equal(needsFromHim(text), false, text);
  assert.equal(needsFromHim(`${"A long answer that says what is in the letter. ".repeat(14)}Which date do you want?`), false, "a long answer has given something");
  // Something else he asked for was done, the file still needs a fact of his. With nothing done, or when it is the file that is said to be there, the claim is looked at.
  for (const text of ["The reminder is set. For the PDF I still need the contract: please send it to me.", "I've set up the two reminders. What should the letter say?"]) assert.deepEqual([needsFromHim(text, true), needsFromHim(text)], [true, false], text);
  for (const text of ["Your document is ready. Which color do you want for the heading?", "The spreadsheet is saved. What should I add?"]) assert.equal(needsFromHim(text, true), false, text);
});

test("E-2010: a plain question back about the file he ordered goes out as it is, and nothing is called unfinished", async () => {
  // A question mark costs one more call: E-80 sends a question about work he ordered back once, in case his message already answers it. After that it is his. The
  // playbook of business papers must not push further then ("Make it now"): an invoice with an invented amount is worse than a question.
  for (const [asked, answer, calls] of [
    ["Make a Word document with the prices of my salon", "Happy to. Please send me the list of prices first.", 1],
    ["Convert the contract to PDF", "There's no contract attached. Please attach it and I'll convert it.", 1],
    ["Make an invoice for Dana as a PDF", "Which amount should I put on it, and when is it due?", 2],
    ["Make an invoice for Dana as a PDF", "Sure. Please tell me the amount and the date it is due.", 1],
    ["Make a spreadsheet of what I spent this month", "Sure! Tell me:\n- what you bought\n- what it cost\n\nOnce I have that, I'll make the spreadsheet.", 1],
  ] as const) {
    const { app, gemini } = testApp({ gemini: Array.from({ length: 5 }, () => ({ reply: answer })) });
    try {
      const r = await app.orchestrator.handle(app.orchestrator.createSession(), asked);
      assert.deepEqual([gemini.calls.length, app.recentTasks(1)[0]!.status, r.text], [calls, "done", answer], asked);
    } finally {
      app.close();
    }
  }
});

test("E-2010: an answer that says the file is there, or only offers it, is still sent back, and what was not made is said", async () => {
  for (const answer of ["Your PDF is ready. Do you want any changes?", "I can put that into a PDF for you. Want one?"]) {
    const { app, gemini } = testApp({ gemini: Array.from({ length: 6 }, () => ({ reply: answer })) });
    try {
      const r = await app.orchestrator.handle(app.orchestrator.createSession(), "Make a PDF with three tips for better sleep");
      assert.ok(gemini.calls.length > 1, `sent back: ${answer}`);
      assert.equal(app.recentTasks(1)[0]!.status, "incomplete", answer);
      assert.match(r.text, /not finished: no tool made/, answer);
    } finally {
      app.close();
    }
  }
});

/** A model's turn: its words, or one call of a tool. */
type Turn = string | [tool: string, input: unknown];

/** A talk through the whole app: `say` sends his message, the model answers with these turns (the last one again when it is asked once more). */
function talk() {
  const { app, gemini } = testApp({}, { IMPEX_AUTONOMY: "full" });
  const session = app.orchestrator.createSession(), seen: AdapterRequest[] = [];
  let turns: Turn[] = [], id = 0;
  gemini.complete = async (req): Promise<AdapterResult> => {
    seen.push(req);
    const t = turns.length > 1 ? turns.shift()! : turns[0]!, text = typeof t === "string" ? t : "";
    return { text, model: req.model.id, stopReason: typeof t === "string" ? "end" : "tool_use", tokens: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 }, native: [{ type: "text", text }],
      ...(typeof t === "string" ? {} : { toolCalls: [{ id: `c${++id}`, name: t[0], input: t[1] }] }) };
  };
  return {
    close: () => app.close(),
    reminders: () => app.schedule.list().length,
    async say(text: string, ...answers: Turn[]) {
      turns = [...answers];
      const from = seen.length;
      const r = await app.orchestrator.handle(session, text);
      return { text: r.text, status: app.recentTasks(1)[0]!.status, calls: seen.length - from, tools: (seen[from]!.tools ?? []).map((t) => t.name), system: seen[from]!.system,
        sent: seen.at(-1)!.messages.filter((m) => m.role === "user").map((m) => m.text) };
    },
  };
}
const PRICES = "Make a Word document with the prices of my salon", WHICH = "Happy to. Please send me the list of prices first.";
const GIVEN = "cut 40, color 90, blow dry 25", IN_CHAT = "Here is your price list: cut 40, color 90, blow dry 25.";
const WRITE = (path: string): Turn => ["write_document", { path, title: "Prices", content: "# Prices\n\nCut 40 dollars. Color 90 dollars. Blow dry 25 dollars. Prices are in dollars and include washing." }];

test("E-2012: the fact he gives after a question back goes on with the file he ordered: its tool is there, and a text in the chat is not the file", async () => {
  const t = talk();
  try {
    assert.equal((await t.say(PRICES, WHICH)).text, WHICH);
    const r = await t.say(GIVEN, IN_CHAT);
    assert.ok(r.tools.includes("write_document"), `the tool that makes it is there: ${r.tools.join(" ")}`);
    assert.equal(r.status, "incomplete");
    assert.match(r.text, /not finished: no tool made a document/);
  } finally { t.close(); }
});

test("E-2012: made with the tool after his answer, it is done", async () => {
  const t = talk();
  try {
    await t.say(PRICES, WHICH);
    const r = await t.say(GIVEN, WRITE("salon-prices.docx"), "Your price list is ready: salon-prices.docx.");
    assert.equal(r.status, "done", r.text);
    assert.doesNotMatch(r.text, /not finished/);
  } finally { t.close(); }
});

test("E-2012: which messages give what IMPEX asked for, which may, and which are about something else, put it off or drop it", () => {
  const LOGO = "Do you want a logo on it, or only the text?", FLYER = "Make a flyer for my yard sale as a PDF", FIRM = "Create a presentation about my company", DOES = "What does your company do, and who is it for?";
  const DENTIST = "Remind me to call the dentist.", WHEN = "When should I remind you?", SALE = "Sure! When and where is the sale?", INVOICE = "Make an invoice for Dana as a PDF", AMOUNT = "What amount should I put on it, and when is it due?";
  const all = (expected: "yes" | "maybe" | undefined, reply: string, request: string, said: readonly string[]) => { for (const t of said) assert.equal(answersQuestion(t, reply, request), expected, t); };
  // A number, a date, a list, a link, a file, a choice, or the choice left to IMPEX: given, whatever else he writes with it.
  all("yes", WHICH, PRICES, [
    GIVEN, "1. cut 40\n2. color 90\n3. blow dry 25", "use the ones from last month", "ok: cut 40, color 90", "Sure, cut is 40 and color 90", "just make some up", "I don't have them all, leave the rest blank", "no color, only cut 40 and blow dry 25",
    "cut 40 and put the logo on top please", "can you use the prices from the photo I sent?", "they're in prices.csv", "https://example.com/prices", "make it 40 for a cut and 90 for color", "start with cut 40, then color 90", "I don't know, you choose",
    "Cut 40. Color 90. Send it to Dana when it's done.", "set the cut to 40 and the color to 90", "idk, u pick", "dunno, take the usual ones", "whatever you think is best", "up to you", "just do it", "sorry for the wait! here you go: cut 40, color 90, I'll send you the rest later",
    "here's the list: cut 40, color 90, and can you add my address too?", "Cut 40, color 90. Can you make the title pink?", "hi how's it going, I was out all day. anyway here are the prices: cut 20, color 45, and I'll send the rest later", "the prices are on my website", "I'm not sure how to put them, you figure it out",
    "I already told you, cut is 40", "no, it's 40 for a cut", "just look them up on my website", "(a file)\n\n(Dana sent a file, saved at: /tmp/in/prices.jpg)", "(a picture)", "cut 40 color 90 and the rest later", "idk cut 40 i think color 90", "nvm found them, cut 40 and color 90", "never mind, found them: cut 40, color 90", "I forgot, heres the list", "Wait, can you also make it a PDF instead?", "forgot to say the prices went up, a cut is 45 now",
  ]);
  all("yes", LOGO, FLYER, ["no", "nope", "yes please", "no thanks", "no logo", "only the text", "yes, the red one", "the small one", "June 5", "I don't want a logo", "with the logo", "forget the logo", "never mind the logo, only the text", "skip it"]);
  all("yes", DOES, FIRM, ["My company makes eco-friendly cleaning products for homes.", "we clean offices, mostly at night, for law firms", "honestly it's a coffee roasting business, but i'm not sure how to structure it, you figure it out"]);
  all("yes", "What is the shop called, and what do you sell?", "Build me a website for my shop", ["We call it Blue Door.", "it's called Blue Door", "could be Blue Door, we sell lamps"]);
  all(undefined, "What is the shop called, and what do you sell?", "Build me a website for my shop", ["should i just use the one my sister has", "make a website for my sister's cafe instead"]);
  all("yes", SALE, FLYER, ["when and where... um, this weekend, 8am till noon, my house", "Saturday, in front of my house", "tomorrow", "When: Sat 9-2; Where: 42 Maple St", "sat mornin", "I'll have it on sunday"]);
  all("yes", "What do you want to post about?", "Create a content calendar for my bakery for January", ["cakes, breads and offers", "a sun, balloons, my name"]);
  all("maybe", "What do you want to post about?", "Create a content calendar for my bakery for January", ["cakes and breads"]);
  all("yes", AMOUNT, INVOICE, ["450, due in two weeks", "maybe 200?", "can u also make a copy for my records, and maybe use dana's full name, and put today's date on it"]);
  // Words that may be the answer, or that he does not know: nothing is held against the reply, but the model has the tools and knows what it may be about.
  all("maybe", DOES, FIRM, ["we clean offices at night for law firms", "landscaping for hotels", "a bakery", "u don't know? we do solar panel installation for houses"]);
  all("maybe", LOGO, FLYER, ["text", "a sun and some balloons", "I don't have a logo"]);
  all("maybe", DOES, FIRM, ["we make an app that plans meals for busy families", "actually can you also make a flyer for our new service"]);
  all("maybe", WHICH, PRICES, ["idk", "no clue", "not sure yet", "I don't have them right now", "can't find them, sorry", "can you make one for my brother's shop too", "we close early on fridays, by the way"]);
  all(undefined, WHICH, PRICES, [
    "never mind", "thanks", "ok", "ok thanks", "later", "I'll send them tonight", "I will look for them", "give me a minute", "give me 5 minutes", "back in 10", "what's the capital of France?", "what is the weather in rome", "how do i share a file with you", "tell me a joke",
    "remind me at 5 to send them", "write a poem about rain", "write a poem about rain, 10 lines", "text Bob that I'm late", "hold on", "forget it", "not now", "wait, my phone is dying", "good morning", "lol", "translate hello to french", "set an alarm for 7", "order 3 pizzas",
    "make me a packing list for rome", "", "play some jazz", "find me a plumber", "that's wrong", "why do you need that?", "cancel", "no", "nope", "ask me again later", "I'm busy, later", "ugh, this is so annoying", "what's 15% of 80?", "how much is 40 euros in dollars",
    "this takes forever", "why can't you look them up yourself", "that's all for now", "I already have one, no need", "my back is sore today", "hey how are you doing today", "make a presentation about my dog instead", "tomorrow", "no worries",
    "Forget it, I'll just write it myself", "Forget it, no Word file needed", "I'll do it by hand", "Ugh, your last Word document was wrong", "instead make a grocery list for next week", "gtg, maybe another time", "I can do it myself", "You are too slow", "Nice weather today, huh.", "cancel that", "I'll send them in 10 to 15 minutes", "I'll send them later, remind me tonight", "I'll dig out the old list after dinner", "Last document you made was full of errors", "Hold that thought, somebody is at the door", "You ask too many questions", "just a moment, my son is calling",
    "Can you make documents for free or do I have to pay?", "Skip it, I'm busy", "Just make a poster for the window instead", "Lovely day, isn't it",
  ]);
  all("yes", WHICH, PRICES, ["I have cut, color, perm and styling, and I need to look up the numbers", "you can guess reasonable ones", "I'll take the ones from last year", "I'll charge 40 for a cut", "make it a PDF instead", "use the summer prices instead"]);
  // Not only files: whatever he ordered.
  all("yes", WHEN, DENTIST, ["Monday at 8", "tomorrow", "later today", "maybe tomorrow", "in an hour", "call the dentist tomorrow before work", "schedule it for 5", "please remind me Friday afternoon around three, after my work meeting", "tmrw morning or whenever", "just remind me soon-ish"]);
  all("maybe", WHEN, DENTIST, ["remind me to buy milk too", "I already told you", "while you're at it add lunch with Ann on friday"]);
  all(undefined, WHEN, DENTIST, ["I'm tired, maybe tomorrow", "I'm busy today", "not today", "I'll tell you tomorrow", "instead remind me to pay rent", "I'll figure out the time later", "whatever, forget the dentist", "remind me to buy milk"]);
  all("yes", "What is Dana's email address?", "Email Dana that I'm running late", ["dana@example.com", "email is dana@example.com", "hey, can you remind me to call my mom later? and dana's email is dana@example.com"]);
  all(undefined, "What is Dana's email address, and what is the new time?", "Email Dana that the meeting moved", ["I'll send it later, remind me tonight"]);
  const PASTE = "I don't see a contract here. Can you attach it or paste the text?", CONTRACT = "Turn the contract into a Word file", TEXT = "This agreement is made between the owner and the tenant. The rent is 900 a month. ".repeat(400);
  all("yes", PASTE, CONTRACT, [TEXT, `here:\n\n${TEXT}`]);
  all(undefined, PASTE, CONTRACT, [`Translate this to French: ${TEXT.replaceAll("rent", "price")}`]);
  for (const s of ["…", "?", "a. ", "a, ", "no, ", "or do I ", "so ", "1 a "]) { // long and hostile text is read in no time
    const long = s.repeat(60_000 / s.length), from = performance.now();
    answersQuestion(long, PASTE, CONTRACT);
    asksBefore(long, [{ said: "How long is the drive to the airport?", reply: "Which one?" }, { said: long, reply: "And where do you start?" }]);
    assert.ok(performance.now() - from < 500, s);
  }
  // Nothing was asked for, or it was only talk: a message of its own.
  all(undefined, "Your flyer is ready: flyer.pdf. Anything else?", FLYER, ["the date is wrong, it's June 5"]);
  all(undefined, "What do you feel like doing?", "I'm bored", ["something outside"]);
  all(undefined, "What's your budget?", "What's the best laptop for a student?", ["around 800 dollars"]);
});

test("E-2012: asked twice, answered twice, the order still counts; and a numbered list of facts is no list of work", async () => {
  const t = talk();
  try {
    await t.say("Make an invoice for Dana as a PDF", "Sure. Please tell me the amount.");
    assert.equal((await t.say("200 dollars", "And please tell me when it is due.")).status, "done");
    const r = await t.say("next Friday", "Invoice for Dana: 200 dollars, due next Friday.");
    assert.equal(r.status, "incomplete");
    assert.match(r.text, /not finished: no tool made a document/);
  } finally { t.close(); }
  const two = talk();
  try {
    await two.say(PRICES, WHICH);
    const r = await two.say("1. cut 40\n2. color 90\n3. blow dry 25", WRITE("salon-list.docx"), "Your price list is ready: salon-list.docx.");
    assert.equal(r.status, "done", r.text);
    assert.doesNotMatch(r.text, /[Pp]lan|not finished/);
  } finally { two.close(); }
});

test("E-2012: after \"go ahead\" the file he ordered counts too, whether it was made before or after it", async () => {
  const t = talk();
  try {
    await t.say("Make a Word document with three tips for better sleep", "Do you want pictures in it, or only the text?");
    const r = await t.say("go ahead", "Three tips: a dark room, no phone in bed, the same hour every night.");
    assert.equal(r.status, "incomplete");
    assert.match(r.text, /not finished: no tool made a document/);
  } finally { t.close(); }
  const made = talk();
  try {
    await made.say("Make a Word document with three tips for better sleep", WRITE("sleep.docx"), "It has three tips now. Do you want a title page, or is it fine as it is?");
    const r = await made.say("go ahead", "It stays as it is: sleep.docx has your three tips.");
    assert.doesNotMatch(r.text, /not finished: no tool made/, "it was made before he said go ahead");
  } finally { made.close(); }
});

test("E-2012: a message about something else after the question is a request of its own", async () => {
  for (const [said, reply] of [["never mind", "All right."], ["what's the capital of France?", "Paris."], ["I'll send them tonight", "Good, I'll wait for them."], ["thanks", "Any time."]] as const) {
    const t = talk();
    try {
      await t.say(PRICES, WHICH);
      const r = await t.say(said, reply);
      assert.deepEqual([r.calls, r.status, r.text], [1, "done", reply], said);
      assert.doesNotMatch(r.system, /Make a Word document/, said);
    } finally { t.close(); }
  }
});

test("E-2012: what may be the answer brings the tools and the order along, and nothing is held against the reply", async () => {
  const t = talk();
  try {
    await t.say("Create a presentation about my company", "Sure. What does your company do, and who is it for?");
    const r = await t.say("we clean offices at night for law firms", "That sounds like a good business. How many slides do you want?");
    assert.ok(r.tools.includes("workspace_make"), r.tools.join(" "));
    assert.match(r.system, /may be the answer to what you asked[^.]*Create a presentation about my company/);
    assert.equal(r.status, "done");
    // The talk goes on with the presentation: the next answer is the plain one.
    const next = await t.say("5", "Slide 1: who we are. Slide 2: what we do. Slide 3: prices. Slide 4: clients. Slide 5: contact.");
    assert.equal(next.status, "incomplete");
    assert.match(next.text, /not finished: no tool made a presentation/);
  } finally { t.close(); }
  const odd = talk();
  try {
    await odd.say(PRICES, WHICH);
    const r = await odd.say("we close early on fridays, by the way", "Good to know, I'll keep it in mind for the list.");
    assert.deepEqual([r.status, r.text], ["done", "Good to know, I'll keep it in mind for the list."]);
  } finally { odd.close(); }
  // Only a reply that hands the file over is held to it: then the model took his words for the answer.
  const told = talk();
  try {
    await told.say("Create a presentation about my company", "Sure. What does your company do, and who is it for?");
    const slides = "Here is your presentation:\n\nSlide 1: who we are. Slide 2: what we do. Slide 3: prices.";
    const r = await told.say("we clean offices at night for law firms", slides, slides, slides);
    assert.equal(r.status, "incomplete");
    assert.match(r.text, /not finished: no tool made a presentation/);
  } finally { told.close(); }
  const aside = talk();
  try {
    await aside.say(PRICES, WHICH);
    const r = await aside.say("we close early on fridays, by the way", "Here is what I noted for the document: closed early on Fridays. Now I only need the prices.");
    assert.equal(r.status, "done");
    const other = await aside.say("a colleague of mine is moving to Rome", "Here is the weather in Rome: sunny, 24 degrees.");
    assert.equal(other.status, "done");
  } finally { aside.close(); }
});

test("E-2014: after a question back the reminder is still what he ordered, not an idea of IMPEX's own", async () => {
  // The day does not matter here; "in 7200 seconds" for "Monday 8am" is refused since E-2220.
  const at = new Date(Date.now() + 2 * 86_400_000).toISOString(), set: Turn = ["schedule_task", { message: "Call the dentist", at }], done = "Your reminder is set.";
  for (const talks of [
    [["Remind me to call the dentist.", "Which day?"], ["Monday", "And at what time?"], ["8"]],
    [["Remind me to call the dentist.", "Please tell me the day and the time first."], ["Monday 8am"]],
    [["Remind me to call the dentist.", "Which day?"], ["Monday", "Morning or evening?"], ["evening", "What time exactly?"], ["7"]],
    [["Look up the dentist's number and set a reminder to call them.", "The number is 555 0100. I had to stop there."], ["continue"]], // and when he only says to carry on
  ]) {
    const t = talk();
    try {
      for (const [said, reply] of talks.slice(0, -1)) await t.say(said!, reply!);
      const r = await t.say(talks.at(-1)![0]!, set, done);
      assert.deepEqual([r.status, r.text], ["done", done], talks.flat().join(" / "));
      assert.equal(t.reminders(), 1);
    } finally { t.close(); }
  }
  // What he asked for before that order, and has been done with, licenses nothing now (B-32).
  const t = talk();
  try {
    await t.say("Remind me to call the dentist tomorrow at 8.", set, done);
    await t.say(PRICES, WHICH);
    const r = await t.say(GIVEN, ["schedule_task", { message: "Check the prices", at }], WRITE("prices.docx"), "Your price list is ready: prices.docx.");
    assert.equal(t.reminders(), 1, r.text);
  } finally { t.close(); }
});

test("E-2012: the result a business playbook names is still looked for after a question back, and not asked for twice", async () => {
  const CALENDAR = "Create a content calendar for my bakery for January", IDEAS = "Here is the plan: 5 January cakes, 12 January breads, 19 January offers.";
  const t = talk();
  try {
    await t.say(CALENDAR, "What do you want to post about?");
    const r = await t.say("cakes, breads and offers", IDEAS, IDEAS);
    assert.ok(r.sent.some((m) => /content-calendar playbook is not finished/.test(m)), "the plan in the chat is not the saved calendar");
  } finally { t.close(); }
  const made = talk();
  try {
    const plan: Turn = ["plan_dates", { start: "2027-01-04", count: 3, weekdays: ["mon"], items: ["cakes", "breads", "offers"], save_as: "content-january.xlsx" }];
    const first = await made.say(CALENDAR, plan, "The calendar is saved as content-january.xlsx. Should I write the first two posts in full?");
    assert.equal(first.status, "done", first.text);
    const r = await made.say("go ahead", "Post 1: our almond cake is back. Post 2: rye bread, baked at dawn.");
    assert.ok(!r.sent.some((m) => /playbook is not finished/.test(m)), "made before he said go ahead");
  } finally { made.close(); }
});

test("E-2015: his answer to a question back about a question of his keeps the tools of that question, however long it is and after two questions back", async () => {
  // "JFK, from Stamford" names no tool of its own, and none was used yet: the model was left to guess the drive.
  const t = talk();
  try {
    assert.ok((await t.say("How long does it take to drive to the airport?", "Which airport do you mean?")).tools.includes("directions"));
    const two = await t.say("JFK, the one in Queens, not the one that is closer to my sister's house", "And where do you start?");
    assert.ok(two.tools.includes("directions"), two.tools.join(" "));
    const r = await t.say("Stamford", "About 55 minutes.");
    assert.ok(r.tools.includes("directions"), r.tools.join(" "));
    assert.deepEqual([r.text, r.status, r.calls], ["About 55 minutes.", "done", 1], "it is a question: nothing is held against the answer");
    assert.ok(!(await t.say("great, and who was the first man on the moon?", "Neil Armstrong.")).tools.includes("directions"), "answered: the next question is one of its own");
  } finally { t.close(); }
});

test("E-2015: what his answer goes back to: the question before it, or the one before that; small talk, another request and an answer that asked nothing are none", () => {
  const drive = { said: "How long does it take to drive to the airport?", reply: "Which airport do you mean?" }, from = { said: "JFK, the one in Queens", reply: "And where do you start?" };
  assert.deepEqual(asksBefore("JFK, the one in Queens", [drive]), [drive.said]);
  assert.deepEqual(asksBefore("Stamford", [drive, from]), [drive.said, from.said]);
  assert.deepEqual(asksBefore("Stamford", [{ said: "what is 2+2", reply: "4" }, from]), [from.said], "the message before was answered");
  // Where he is answers "where", and something he wants besides does not take the answer away.
  for (const text of ["I'm at work", "home, I'm at home", "I'm on the train to Hartford", "You pick the closest airport and assume I'm at work", "JFK, and tell me if there is parking", "JFK. Write me a packing list too"]) assert.deepEqual(asksBefore(text, [drive, { said: "JFK", reply: "And where are you now?" }]).at(-1), "JFK", text);
  for (const text of ["I'm at work, later", "I'm driving", "I'm in a meeting", "I'm so tired"]) assert.deepEqual(asksBefore(text, [drive]), [], text);
  for (const [text, ...talk] of [
    ["I need a logo for my bakery", { said: "hey", reply: "Hi! What can I do for you?" }],
    ["what's 12% of 80?", drive], ["never mind", drive], ["write a poem about rain", drive], ["thanks!", drive],
    ["Boston", { said: "How long does it take to drive to the airport?", reply: "About 55 minutes from your place." }],
    ["Boston"],
  ] as [string, ...{ said: string; reply: string }[]][]) assert.deepEqual(asksBefore(text, talk), [], text);
});
