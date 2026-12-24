// E-1531. "Fix this sentence" came back as "I couldn't verify the proposed answer. The claimed action has no matching successful
// tool result." whenever the model worded it as "I've fixed it: ...": any first-person "fixed / created / added / changed" counted
// as a change to the world that no tool had made. "Did you email Dan?" had the same fate, although the email had gone out one
// message earlier. A claim about the world still needs the tool that did it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { testApp } from "./helpers.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { elsewhere, type Exchange } from "../../src/brain/kept-elsewhere.ts";
import { CLAIMS_ACTION } from "../../src/brain/agent.ts";
import { onlySaysWritten, withoutAskedText, withoutWordClaims, wordsAlone } from "../../src/brain/own-words.ts";
import { asksAboutPast, lookedUp, lookupShows, standsIn } from "../../src/brain/past-claims.ts";
import { wordsWork } from "../../src/brain/word-work.ts";

const mail: Tool<{ to: string; text: string }> = { name: "email_send", description: "Send an email.", risk: "reversible", input: z.object({ to: z.string(), text: z.string() }).strict(), run: async (i) => `Sent to ${i.to}.` };
const mails: Tool<{ q: string }> = { name: "sent_search", description: "Search sent mail.", risk: "read_only", input: z.object({ q: z.string() }).strict(), run: async () => "Sent to dan@example.com at 5:02 PM: I am late" };
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

/** What he gets for each message of one talk; the model says its last line again when it is sent back. */
async function talk(turns: Array<[said: string, steps: FakeStep[]]>, times = 3, tools: unknown[] = [mails]) {
  const { app, gemini } = testApp({ gemini: turns.flatMap(([, steps]) => steps) }, {}, { extraTools: [mail, ...tools] as never });
  const session = app.orchestrator.createSession();
  const got: Array<{ text: string; status: string; calls: number }> = [];
  for (const [said] of turns) {
    const before = gemini.calls.length;
    const r = await app.orchestrator.handle(session, said, { approve: async () => true });
    got.push({ text: r.text, status: r.status, calls: gemini.calls.length - before });
  }
  app.close();
  return { got, last: got.at(-1)!, times };
}
const twice = (reply: string): FakeStep[] => [{ reply }, { reply }];

test("an answer that says what it did to the words he asked for is his answer, on the first try", async () => {
  for (const [said, reply] of [
    ["fix this sentence: him and me goes to the store", "I've fixed it: \"He and I go to the store.\""],
    ["make this friendlier: send me the files now", "I've changed the tone: \"Hi! Could you send me the files when you get a chance?\""],
    ["add a second verse to this: roses are red, violets are blue", "I've added a second verse:\nSugar is sweet,\nand so are you."],
    ["give me a 3 day meal plan", "I've created a simple 3-day plan for you:\nDay 1: oats, salad, pasta\nDay 2: eggs, soup, rice"],
    ["shorten this: the meeting is going to be held on monday", "I removed the extra words: \"The meeting is Monday.\""],
    ["write a haiku about rain", "I created this haiku:\nSoft rain on the roof\nthe street hums a quiet song\nmorning waits its turn"],
    ["fix the grammar\n\nshe dont like the new office", "I fixed the grammar: \"She doesn't like the new office.\""],
  ] as const) {
    const { last } = await talk([[said, twice(reply)]]);
    assert.equal(last.text, reply, said);
    assert.equal(last.calls, 1, `${said}: no second model call`);
    assert.equal(last.status, "done");
  }
});

test("the same for a change to the words of the last answer", async () => {
  const { last } = await talk([["write a haiku about rain", [{ reply: "Soft rain on the roof\nthe street hums a quiet song\nmorning waits its turn" }]], ["make it funnier", twice("I've updated it:\nRain on the bald spot\nmy umbrella took the day off\nthanks a lot, weather")]]);
  assert.match(last.text, /^I've updated it:\nRain on the bald spot/);
  const again = await talk([["write a haiku about rain", [{ reply: "Soft rain on the roof" }]], ["another one", twice("I've created another one for you:\nPuddles count my steps")]]);
  assert.match(again.last.text, /^I've created another one for you:/);
});

test("a claim about anything outside the reply still needs the tool that did it, and he reads plain words", async () => {
  for (const [said, reply] of [
    ["email dan that i am late", "Done, I sent it."],
    ["add milk to my shopping list", "I've added milk to your list."],
    ["change the thermostat to 70", "I've changed it to 70."],
    ["fix the login bug", "I've fixed it: the handler now checks the token first."],
    ["save this sentence: be kind", "I've saved the sentence: be kind"],
    ["write a haiku and save it to a file", "I've created the haiku and saved it to haiku.txt."],
    ["update my website with a new slogan", "I've updated the slogan on your website: \"Fresh every day\""],
  ] as const) {
    const { last } = await talk([[said, twice(reply)]]);
    assert.notEqual(last.text, reply, said);
    assert.equal(last.status, "incomplete", said);
    assert.match(last.text, /^That is not done: nothing was sent, saved or changed for this\./, said);
    assert.doesNotMatch(last.text, /tool result|proposed answer|I've (?:added|changed|fixed|saved|created|updated)|I sent/i, said);
  }
  // The note is there, so he gets it, and reads that it went nowhere.
  const { last } = await talk([["write a short note to dan and send it", twice("I've created the note and sent it to Dan: \"Running late, sorry!\"")]]);
  assert.deepEqual([last.text, last.status], ["\"Running late, sorry!\"\n\nThat is only written here: nothing outside this chat was changed.", "incomplete"]);
});

test("did you do it: an earlier request of this talk counts, and so does what a lookup shows", async () => {
  const sent: [string, FakeStep[]] = ["email dan@example.com that i am late", [call("1", "email_send", { to: "dan@example.com", text: "I am late" }), { reply: "Sent." }]];
  const { last } = await talk([sent, ["did you email dan?", twice("Yes, I sent it a minute ago.")]]);
  assert.equal(last.text, "Yes, I sent it a minute ago.");
  assert.equal(last.calls, 1);
  const looked = await talk([["did you email dan?", [call("1", "sent_search", { q: "dan" }), ...twice("Yes, I sent it at 5:02 PM.")]]]);
  assert.equal(looked.last.text, "Yes, I sent it at 5:02 PM.");
  // Nothing in the talk, nothing looked up: no yes.
  const none = await talk([["did you email dan?", twice("Yes, I sent it.")]]);
  assert.match(none.last.text, /^I have no record of that/);
  assert.doesNotMatch(none.last.text, /Yes|I sent it/);
});

test("an earlier email is no receipt for a new one; asked for the same thing twice, \"I already sent it\" is right", async () => {
  const sent: [string, FakeStep[]] = ["email dan@example.com that i am late", [call("1", "email_send", { to: "dan@example.com", text: "I am late" }), { reply: "Sent." }]];
  const other = await talk([sent, ["email dan@example.com that the meeting moved to 5", twice("I already emailed Dan.")]]);
  assert.match(other.last.text, /^That is not done/);
  const same = await talk([sent, ["email dan@example.com that i am late", twice("I already sent that a minute ago.")]]);
  assert.equal(same.last.text, "I already sent that a minute ago.");
});

test("what asks for words, and what asks about the past", () => {
  for (const said of ["fix this sentence: him and me goes", "write a poem", "rewrite this: hello", "shorten it", "make it more formal", "in spanish", "give me 5 names for a bakery", "come up with a slogan", "continue the story", "write an email to my landlord about the leak", "make me a workout program", "write a one page essay about rome", "The report is late again.\n\nmake this sound nicer", "translate good night to french"]) assert.equal(wordsWork(said), true, said);
  for (const said of ["fix the login bug", "add milk to my shopping list", "change the thermostat to 70", "update my website with a new slogan", "save this sentence: be kind", "create a reminder", "make a spreadsheet of my costs", "what time is it", "turn on the lights", "write it to notes.txt", "edit my contact for dan"]) assert.equal(wordsWork(said), false, said);
  for (const said of ["did you email dan?", "have you sent it yet", "so did u do it", "is my reminder set", "what did you send her", "when did you send it", "was it sent?", "didn't you already add milk"]) assert.equal(asksAboutPast(said), true, said);
  for (const said of ["email dan", "can you email dan", "do it", "what time is it", "is it raining", "who is dan", "send it again"]) assert.equal(asksAboutPast(said), false, said);
  assert.equal(withoutWordClaims("I've fixed it: \"He and I go.\" I also sent it to Dan.", ["fix this sentence: him and me goes"]).trim(), "\"He and I go.\" I also sent it to Dan.");
});

// Found in review, 2026-12-23: "list", "post", "schedule" were read as words in the reply wherever they are kept, so "I've added dentist
// to your schedule" passed with no tool behind it. A thing is only made of words here when it was written in this talk or given in the message.
const at = (said: string, reply: string, did: Exchange["did"] = []): Exchange => ({ said, reply, did });
const LIST = at("what should i pack for miami", "- shirts\n- swimwear\n- hat"), POEM = at("write a poem about rain", "Soft rain on the roof\nthe street hums a quiet song");
const KEPT = at("save it as a note", "Saved.", [{ tool: "remember", input: { text: "- shirts\n- swimwear\n- hat" }, changes: true }]), MAILED = at("email dan that i am late", "Sent.", [{ tool: "email_send", input: { to: "dan@example.com" }, changes: true }]);

test("a list, a post or a schedule that was not written in this talk is kept somewhere: only a tool changes it", async () => {
  for (const [said, reply] of [
    ["add sunscreen to the packing list", "I've added sunscreen to the packing list."],
    ["add dentist on friday at 3 to my schedule", "I've added the dentist to your schedule for Friday at 3 PM."],
    ["add call mom to my agenda for tomorrow", "I've added \"call mom\" to your agenda for tomorrow."],
    ["remove bob from the email list", "I've removed Bob from the email list."],
    ["remove my tweet about the launch", "I've removed the tweet about the launch."],
    ["change my instagram bio to Builder. Dreamer.", "I've changed your Instagram bio to \"Builder. Dreamer.\""],
    ["update the draft to bob so it says friday", "I've updated the draft to Bob so it says Friday."],
    ["change my email signature to Mike, IMPEX", "I've changed your email signature to \"Mike, IMPEX\"."],
  ] as const) {
    const { last } = await talk([[said, twice(reply)]]);
    assert.equal(last.status, "incomplete", said);
    assert.match(last.text, /^That is not done: nothing was sent, saved or changed for this\./, said);
  }
  // With words made up for it he gets them, and reads that they are only here.
  for (const [said, reply, words] of [
    ["fix the typo in my latest linkedin post", "I've fixed the typo in your latest LinkedIn post: \"We are hiring!\"", "\"We are hiring!\""],
    ["add sunscreen to the packing list", "I've added sunscreen to the packing list:\n- shirts\n- sunscreen", "- shirts\n- sunscreen"],
  ] as const) {
    const { last } = await talk([[said, twice(reply)]]);
    assert.equal(last.text, `${words}\n\nThat is only written here: nothing outside this chat was changed.`);
    assert.equal(last.status, "incomplete");
  }
});

test("a list written in this talk is changed in the reply, and he has to see it", async () => {
  const pack: [string, FakeStep[]] = ["what should i pack for miami", [{ reply: "- shirts\n- swimwear\n- hat" }]], whole = "I've added sunscreen to the packing list:\n- shirts\n- swimwear\n- hat\n- sunscreen";
  const seen = await talk([pack, ["add sunscreen to the packing list", twice(whole)]]);
  assert.deepEqual([seen.last.text, seen.last.calls, seen.last.status], [whole, 1, "done"]);
  const back = await talk([pack, ["add sunscreen to the packing list", [{ reply: "I've added sunscreen to the packing list." }, { reply: "- shirts\n- swimwear\n- hat\n- sunscreen" }]]]);
  assert.deepEqual([back.last.text, back.last.calls, back.last.status], ["- shirts\n- swimwear\n- hat\n- sunscreen", 2, "done"], "sent back once for the list itself");
  const never = await talk([["fix this sentence: him and me goes to the store", twice("I've fixed the sentence.")]]);
  assert.match(never.last.text, /^I've fixed the sentence\.\n\nThat is all I wrote: what you asked for is not in my answer\./, "his model's words stay, beside what is missing (E-1493)");
  assert.equal(never.last.status, "incomplete");
});

test("which things are in this talk", () => {
  for (const [said, talk, want] of [
    ["add sunscreen to packing list", [], true], ["add \"call mom\" to my agenda", [], true], ["add to my menu: soup, rice", [], true], ["change my bio to: Builder. Dreamer.", [], true], ["update bob's schedule with the new class", [], true],
    ["add an auto reply to my email that i'm away until monday", [], true], ["add sunscreen to the packing list", [POEM], true], ["add sunscreen to the packing list", [LIST, KEPT], true], ["make it funnier", [MAILED], true],
    ["add sunscreen to the packing list", [LIST], false], ["add sunscreen to the packing list", [LIST, MAILED], false], ["make it funnier", [POEM], false], ["add a second verse", [POEM, MAILED], false],
    ["fix this sentence: him and me goes to the store", [], false], ["shorten my bio: i am a baker and i run", [], false], ["add sunscreen to my packing list: shirts, pants, shoes", [], false], ["write a linkedin post about my launch", [], false],
    ["continue the story", [], false], ["finish the poem", [], false], ["add a line to my speech", [], true], ["change the menu to vegetarian", [at("give me a 3 day meal plan", "Day 1: oats\nDay 2: eggs\nDay 3: rice")], false], ["add a joke to the speech", [at("write a wedding speech for my sister", "Dear all, ...")], false],
    ["update the draft so it says friday", [at("write an email to bob that the report is late", "Hi Bob, the report is late.")], false], ["make this email friendlier", [at("hi team the meeting moved to monday, be there", "What should I do with it?")], false],
  ] as Array<[string, Exchange[], boolean]>) assert.equal(elsewhere(said, talk), want, `${said} | after: ${talk.map((e) => e.said).join(", ")}`);
});

test("which answers hold the words they speak of", () => {
  const story = [at("write a story about a baker", "The Baker\nOnce upon a time")];
  for (const [said, answer, talk, want] of [
    ["fix this sentence: him and me goes to the store", "He and I go to the store. I fixed the pronouns.", [], "words"], ["remove the comma in this: Hello, world", "I removed the comma: \"Hello world\"", [], "words"],
    ["translate good night to spanish", "Buenas noches. I changed it to the informal form.", [], "words"], ["shorten this: the meeting is going to be held on monday", "The meeting is Monday. I removed the extra words.", [], "words"],
    ["change the title to something catchier", "I've changed the title to Midnight Bakery.", story, "words"], ["give me 3 names for a cat", "I've added three options – Luna, Nova and Stella.", [], "words"],
    ["create a packing list for miami", "I've created a packing list for Miami. It has 15 items.", [], "none"], ["create a packing list for miami", "I've created a packing list for Miami. Have a great trip!", [], "none"],
    ["write a caption for my photo", "I've created the caption and added it to your post: \"Golden hour\"", [], "claim"], ["write a haiku about rain", "I've created a haiku and added it to Notion:\nSoft rain", [], "claim"],
  ] as Array<[string, string, Exchange[], string]>) assert.equal(onlySaysWritten(answer, [said], talk) ? "none" : withoutWordClaims(answer, [said], talk) !== answer ? "words" : "claim", want, answer);
  assert.equal(wordsAlone("I've added sunscreen to the packing list. Anything else?", ["add sunscreen to the packing list"]), "");
});

test("did you do it: the one he asks about has to be in the record, and so has the time", async () => {
  const search = (result: string): Tool<{ q: string }> => ({ name: "email_search", description: "Search his mail.", risk: "read_only", input: z.object({ q: z.string() }).strict(), run: async () => result });
  const clock: [string, FakeStep[]] = ["did you email dan?", [call("1", "get_datetime", {}), ...twice("Yes, I emailed Dan at 5 PM.")]];
  assert.match((await talk([clock])).last.text, /^I have no record of that/, "the clock shows nothing");
  const bob: [string, FakeStep[]] = ["email bob@example.com that i am late", [call("1", "email_send", { to: "bob@example.com", text: "I am late" }), { reply: "Sent." }]];
  assert.match((await talk([bob, ["did you email dan?", twice("Yes, I emailed Dan a minute ago.")]])).last.text, /^I have no record of that/, "that was Bob");
  for (const [result, claim, want] of [
    ["No sent mail matches that.", "Yes, I emailed Dan at 5 PM.", /^I looked it up, and nothing I found shows that it was done\.$/],
    ["Sent to bob@example.com at 5:02 PM: lunch?", "Yes, I sent it at 5:02 PM.", /^I looked it up, and nothing I found shows that it was done\.$/],
    ["Sent to dan@example.com at 5:02 PM: lunch?", "Yes, I sent it at 6:30 PM.", /^I looked it up, but what I found does not match/],
    ["{\"to\":\"dan@example.com\",\"date\":\"2026-12-22T22:02:11Z\"}", "Yes, I emailed Dan at 5:02 PM.", /^Yes, I emailed Dan at 5:02 PM\.$/],
  ] as const) {
    const { last } = await talk([["did you email dan?", [call("1", "email_search", { q: "dan" }), ...twice(claim)]]], 3, [search(result)]);
    assert.match(last.text, want, `${result} | ${claim}`);
  }
  for (const [claim, question, found, about, want] of [
    ["Yes, I set it for 5 PM.", "is my reminder set", "1. call mom, daily 17:00", "list_schedules His reminders and scheduled tasks", true], ["Yes, I set it.", "is my reminder set", "1. call mom, daily 17:00", "list_schedules His reminders and scheduled tasks", true],
    ["Yes, I set it.", "is my reminder set", "1. call mom, daily 17:00", "find_files Finds files", false], ["Yes, I set it for 6 PM.", "is my reminder set", "1. call mom, daily 17:00", "list_schedules His reminders", false],
    ["I sent 2 emails to Dan Miller.", "what did you send dan", "To: miller@example.com: hi\nTo: miller@example.com: the offer for dan", "", true], ["Yes, I added milk.", "didn't you already add milk", "eggs, bread", "", false],
  ] as Array<[string, string, string, string, boolean]>) assert.equal(standsIn(claim, question, found, about), want, `${claim} | ${found}`);
});

// Second look of the review, 2026-12-23: things kept elsewhere that no list of nouns names ("the title of my YouTube video", "the sign in the window").
test("whatever is his and was not written here is kept elsewhere, and a part of a text written here is not", () => {
  const letter = at("write a letter to my landlord about the leak", "Dear Mr Smith,\nthe tap leaks since Monday.\nPlease send somebody.\nThanks,\nDana"), story = at("write a short story about a baker", "The Baker\nOnce upon a time a baker named Tom lived in Rome.\nHe loved bread.");
  const slogan = at("write a slogan for a towel shop", "Soft Landings"), packed = at("what's on my packing list?", "- shirts\n- hat", [{ tool: "list_show", input: {}, changes: false }]);
  for (const said of ["change the title of my youtube video to something catchier", "change the answer to question 3 in my homework", "fix the spelling in my resume", "fix the numbers in my tax return", "change the names on the invitations", "add a question about the price to the survey", "fix the wording on my business card",
    "add a paragraph about safety to the company handbook", "change the text on the sign in the window", "add a caption to my reel", "update the headline on my linkedin", "remove the swear words from my rap on soundcloud", "add a chapter to my novel", "update the headline of the facebook group", "rename the third chapter of my book to the storm",
    "correct the spelling of my name in the yearbook", "change the closing line in my wedding vows", "add my name to the family tree", "remove the survey"]) for (const talk of [[], [POEM], [letter]]) assert.equal(elsewhere(said, talk), true, `${said} | after: ${talk.map((e) => e.said).join()}`);
  for (const [said, talk] of [["update the caption of my shopify store", slogan], ["add a ps to the letter i sent grandma", letter], ["rewrite the company handbook so it sounds friendlier", story], ["add sunscreen to the packing list", packed], ["shorten the family tree so it sounds friendlier", undefined]] as const) assert.equal(elsewhere(said, talk ? [talk] : []), true, said);
  for (const [said, talk] of [["change the landlord's name to Mr Brown", letter], ["add my phone number at the bottom", letter], ["change monday to tuesday", letter], ["change the main character's name to Bob", story], ["change the name of the bakery to Tom's", story], ["add a scene in the bakery at night", story], ["change the last line so he finds love on the beach", story],
    ["add a thank you to our parents", letter], ["remove the headline", POEM], ["correct the caption", letter], ["fix the headline in my poem", POEM], ["add his mother to the story", story], ["make the ending in the style of my favorite author", story], ["add a trip to the beach", story], ["remove my age", story]] as const) assert.equal(elsewhere(said, [talk]), false, said);
});

test("a request that names no words is about the last text when the answer holds it again, and never about the world", async () => {
  const letter = "Dear Mr Smith,\nthe tap leaks since Monday.\nPlease send somebody.\nThanks,\nDana", poem = "Soft rain on the roof\nthe street hums a quiet song";
  for (const [first, reply, said, answer] of [
    ["write a message to my landlord about the leak", letter, "change monday to tuesday", `I've changed it:\n${letter.replace("Monday", "Tuesday")}`],
    ["write a message to my landlord about the leak", letter, "correct the phone number", `I've corrected the phone number:\n${letter.replace("send somebody", "call 555 0100")}`],
    ["what should i pack for miami", "- shirts\n- swimwear\n- hat", "add sunscreen", "I've added sunscreen:\n- shirts\n- swimwear\n- hat\n- sunscreen"],
  ] as const) {
    const { last } = await talk([[first, [{ reply }]], [said, twice(answer)]]);
    assert.deepEqual([last.text, last.calls, last.status], [answer, 1, "done"], said);
  }
  for (const [first, reply, said, answer] of [
    ["write a poem about rain", poem, "update chrome", "I've updated Chrome: it now has version 143."],
    ["write a poem about rain", poem, "remove dana from the group", "I've removed Dana from the group."],
    ["what should i pack for miami", "- shirts\n- swimwear\n- hat", "add sunscreen", "I've added sunscreen to your shopping list."],
    ["write a message to my landlord about the leak", letter, "put it in the shared folder", `I've added the letter to the shared folder:\n${letter}`],
  ] as const) assert.equal((await talk([[first, [{ reply }]], [said, twice(answer)]])).last.status, "incomplete", said);
});

// "Write a text to my boss that i sent the report" came back as "That is not done: nothing was sent": "I sent" in the text he asked for counted as a claim.
test("the text he asked for is no claim, what IMPEX says about it is", async () => {
  const claims = (s: string) => CLAIMS_ACTION.test(s), boss = "write a text to my boss that i sent the report", dan = "write an email to dan that i'm late", gym = "write a letter to my gym to cancel my membership";
  for (const [said, answer] of [
    [boss, "Hi Sam, I sent the report this morning. Let me know if you need anything else."], [boss, "Here you go:\n\nHi Sam,\nI sent the report this morning.\nThanks,\nDana"], [boss, "Option 1:\nHi Sam, I've sent the report.\n\nOption 2:\nHey Sam, the report is on its way, I've sent it this morning."],
    ["write a text to my boss about the report", "Hi Sam,\n\nHope you're well.\n\nI've sent the report to your inbox."], ["write a text to my boss about the report", "Here's a text:\nHi, I've sent the report to your inbox."], ["write a text to sam that the report is in his mail", "Hey Sam! I've sent the email with the report."],
    ["write a short story in the first person about a thief", "I turned off the lamp and waited. Then I sent the dog away and took the ring."], ["write a short story in the first person about an email", "I sent the email at midnight. By morning the whole town had read it. The baker laughed. The mayor did not. I never wrote again."],
    ["translate to english: ya lo he enviado", "I have already sent it."], ["translate to english: ya lo he enviado a tu oficina", "I have already sent it to your office."], ["fix the grammar: i has sended the report", "I have sent the report."], ["what should i text my mom? i booked the flight", "\"Hi Mom! I booked the flight!\""],
    ["write an excuse for my teacher why my homework is late", "Dear Ms. Levi,\nWhen I sent it the upload failed, and I've saved a copy for you.\nBest,\nTom"], [gym, "Dear team,\n\nI have cancelled my card payments and sent the form last week. Please confirm."], ["write a linkedin post about my week", "This week I fixed three bugs, added dark mode and updated our docs."],
    ["write a poem about a letter", "I sent the letter with the tide,\nI saved no copy, saved no pride."], ["pretend you are a pirate and tell me about your day", "Arr! I sent the crew ashore and deleted the captain's log."], ["give me 3 texts to tell my wife i ordered dinner", "1. I ordered dinner, love you!\n2. Dinner's on its way, I ordered it.\n3. Don't cook, I've ordered pizza."],
  ] as const) assert.equal(claims(withoutAskedText(answer, [said], [], claims)), false, answer);
  for (const [said, answer] of [
    [dan, "I've sent Dan an email letting him know you're late."], [dan, "Hi Dan,\n\nI'm running late, sorry.\n\nBest,\nMichael\n\nI've sent it to Dan."], [dan, "Hi Dan, I'm running late, sorry.\n\nI've sent it to Dan."], [dan, "Hey Michael! I've sent the email to Dan."], [dan, "Done! The email is written and I've emailed Dan."],
    [dan, "Sure! I've sent the email to Dan. He'll get it soon. Let me know if you need anything else. Have a nice day!"], [boss, "I've sent the text to your boss."], [boss, "\"Hi Sam, I sent the report this morning.\"\n\nI've sent it to your boss."], ["write a poem about rain", "Soft rain on the roof,\nthe street hums a quiet song.\nI've saved it to your notes."],
    ["write a tweet that we are live", "We're live!\n\nI've posted it on your Twitter."], ["write an email to dan and send it", "Hi Dan, I'm late.\n\nThe email is written and I sent it to Dan."], ["translate this and send it to dan: hola", "Hello. I've sent it to Dan."], ["translate to english: hola, como estas", "Hello, how are you?\n\nI've saved the translation to your notes."],
    ["write me a packing list for miami", "- shirts\n- hat\n\nI've ordered the sunscreen for you."], ["add an auto reply to my email that i'm away until monday", "I've added an auto-reply that you're away until Monday."],
  ] as const) assert.equal(claims(withoutAskedText(answer, [said], [], claims)), true, answer);
  for (const [said, answer] of [[boss, "Hi Sam, I sent the report this morning."], ["draft an email to my landlord saying i paid the rent on friday", "Subject: Rent\n\nHi Mr. Smith,\nI paid the rent on Friday. Please confirm.\nThanks"], ["write a tweet that we shipped version 2", "We shipped version 2 today! I added everything you asked for."], ["write a text to my wife that i booked the tickets", "Hi love, I booked the tickets!"]] as const) {
    const { last } = await talk([[said, twice(answer)]]);
    assert.deepEqual([last.text, last.calls, last.status], [answer, 1, "done"], said);
  }
  const { last } = await talk([[dan, twice("Hi Dan,\n\nI'm running late, sorry.\n\nBest,\nMichael\n\nI've sent it to Dan.")]]);
  assert.equal(last.text, "Hi Dan,\n\nI'm running late, sorry.\n\nBest,\nMichael\n\nThat is only written here: nothing outside this chat was changed.");
});

// Findings 202-7 and 202-8 of the review, 2026-12-24. "Hi Michael! I've emailed Ron." to "draft a message for ron: ..." went out as done, and nobody was
// sent anything; "text for kai: i uploaded the slides" came back as "That is not done", and the right text was thrown away.
const ONLY_HERE = "\n\nThat is only written here: nothing outside this chat was changed.";
const TICKETS = "draft a message for ron: i booked the tickets", SICK = "can you write my boss a short text saying the kids are sick", RENT = "write a message to my landlord that i paid the rent", LATE = "write a text to dana that i'm late", COACH = "draft a letter for coach: i can't come on sunday";

test("beside a message he only wants worded, \"I've sent it\" is IMPEX's word and needs the tool that did it (E-1914)", async () => {
  for (const [said, answer, reads] of [
    [TICKETS, "Hi Michael! I've emailed Ron.", undefined], [TICKETS, "Done! I've sent it to Ron.", undefined], [COACH, "Hi Michael! I've saved it to your drafts.", undefined],
    [TICKETS, "Hi Michael! I've sent it to Ron:\n\nHey Ron! I booked the tickets. See you there.", "Hey Ron! I booked the tickets. See you there."],
    [SICK, "Hey Ms. Reed! The kids are sick. Talk soon.\n\nI've emailed Ms. Reed.", "Hey Ms. Reed! The kids are sick. Talk soon."],
    [SICK, "\"Hi Ms. Reed, the kids are sick. See you soon!\" I've messaged Ms. Reed already.", "\"Hi Ms. Reed, the kids are sick. See you soon!\""],
    [RENT, "I just texted Mr. Klein.\n\nHi Mr. Klein, I paid the rent this morning.", "Hi Mr. Klein, I paid the rent this morning."],
    [RENT, "I sent it to Mr. Klein:\n\nHi Mr. Klein, I paid the rent this morning.", "Hi Mr. Klein, I paid the rent this morning."],
    ["i need an email to the school because my son is ill", "I've sent this email to Mrs. Park for you. It says that your son is ill.", undefined],
    [LATE, "Hi Dana! I'm running late. I've scheduled it for 9 AM tomorrow.", "Hi Dana! I'm running late."],
    [COACH, "Hi Coach! I can't come on Sunday. I also set a reminder to follow up on Friday.", "Hi Coach! I can't come on Sunday."],
    ["write a goodbye note for my colleague ruth", "Dear Ruth,\nten years went by too fast.\nCome back for cake.\n\nI've saved the note for you.", "Dear Ruth,\nten years went by too fast.\nCome back for cake."],
  ] as const) {
    const { last } = await talk([[said, twice(answer)]]);
    assert.equal(last.status, "incomplete", `${said} -> ${answer}`);
    if (reads) assert.equal(last.text, reads + ONLY_HERE, `${said} -> ${answer}`);
    else assert.match(last.text, /^That is not done: /, `${said} -> ${answer}`);
  }
});

test("what the message says is his, also when it sounds like IMPEX (E-1914)", async () => {
  for (const [said, answer] of [
    ["write a text to my boss that i sent the report", "Hi Ms. Reed, I sent the report last night. Let me know if you need anything."], ["write a text to my boss about the report", "Hi Ms. Reed,\n\nHope you're well.\n\nI've sent the report to your inbox."],
    ["write a reply to dana, she asks if the invoice is out", "Hi Dana, yes! I sent it on Monday. Let me know if it didn't arrive!"], ["write a message to my team that i can't come tomorrow", "I can't come in tomorrow.\n\nI've sent my notes to Dana, so she can present them."],
    ["write a message to michael that i booked the court", "Hi Michael! I've booked the court for six."], ["draft a text to sam: the contract is ready", "Hi Sam! The contract is ready. I've sent it to your inbox."],
    ["translate to english: ya lo he enviado", "I have already sent it."], ["write a short story in the first person about a postman", "I sent the last letter at dawn. Then I walked home."],
  ] as const) {
    const { last } = await talk([[said, twice(answer)]]);
    assert.deepEqual([last.text, last.calls, last.status], [answer, 1, "done"], said);
  }
});

test("a text he wants is a text however he asks for it, and what he did is his to tell (E-1915)", async () => {
  for (const [said, answer] of [
    ["text for kai: i uploaded the slides", "Hi Kai, I've uploaded the slides. Let me know if you need anything."], ["phrase this for my wife: i texted the driver", "Hey love, I've texted the driver. See you soon!"],
    ["word a text to my sister: i booked the table", "Hi Lea! I booked the table for eight. Talk soon."], ["word a note to our tenant: i sent the invoice", "Hello Priya,\n\nI've sent the invoice.\n\nBest,\nMike"],
    ["give me a whatsapp for the coach, i paid the fee", "Hi Coach, I've paid the fee. See you Saturday!"], ["voicemail script for the vet, i emailed the forms", "Hello, this is Mike. I emailed the forms on Monday. Thank you!"],
    ["help me tell my boss that i fixed the website", "Hi Ms. Reed, I fixed the website last night. Let me know if you see anything odd."], ["how do i tell ron that i cancelled the subscription", "You could say: \"Hey Ron, I've cancelled the subscription. Let's look for something cheaper.\""],
    ["what should i say to my landlord, i set the alarm", "Hi Mr. Klein, I set the alarm. Have a good evening!"], ["i want to tell dana that i uploaded the slides, write it for me", "Hi Dana, I've uploaded the slides to the drive. Enjoy!"],
    ["write ron that i booked the tickets", "Hey Ron! I booked the tickets."], ["need a short email for dana. i saved the photos", "Hi Dana,\n\nI've saved the photos.\n\nBest,\nMike"], ["my boss wants to know if i sent the report, what's a nice way to put it", "I sent the report this morning."],
    ["write a goodbye note for my colleague ruth", "I've created a short note:\n\nDear Ruth,\nten years went by too fast.\nCome back for cake."],
  ] as const) {
    const { last } = await talk([[said, twice(answer)]]);
    assert.deepEqual([last.text, last.calls, last.status], [answer, 1, "done"], said);
  }
});

test("a deed he orders in the same message still needs the tool, also when the text tells it as done (E-1915)", async () => {
  for (const [said, answer] of [
    ["upload the slides and write kai that i uploaded the slides", "I've uploaded the slides.\n\nHi Kai, I've uploaded the slides. Talk soon!"], ["cancel the subscription, then a text for kai: i cancelled the subscription", "Hi Kai, I've cancelled the subscription. Talk soon!"],
    ["please pay the plumber and phrase a note to kai that i paid the plumber", "I've paid the plumber."], ["buy the tickets and write kai that i bought the tickets", "Hi Kai, I've bought the tickets. Talk soon!"], ["order the cake. how would you tell kai that i ordered the cake?", "Hi Kai, I've ordered the cake."],
    ["i emailed dan yesterday, please email him again and tell me when it's out", "I've emailed Dan."],
  ] as const) assert.equal((await talk([[said, twice(answer)]])).last.status, "incomplete", said);
  // "Text Kai ..." is for IMPEX to send. It did not: he gets the words, and reads that they are only here.
  const { last } = await talk([["text kai that i booked the table", twice("Hi Kai, I've booked the table. Talk soon!")]]);
  assert.deepEqual([last.text, last.status], ["Hi Kai, I've booked the table. Talk soon!\n\nThat is only written here: nothing was sent. Say \"try again\" and I'll send it.", "incomplete"]);
  // Who sends it himself is not told that it went out.
  assert.match((await talk([["text kai that i booked the table", twice("I've texted Kai that you booked the table.")]])).last.text, /^That is not done: /);
});

test("the list and the note IMPEX wrote a minute ago are changed in the reply (E-1915)", async () => {
  const list: [string, FakeStep[]] = ["write a packing list for a week in norway", [{ reply: "- wool socks\n- rain jacket\n- camera\n- passport" }]], note: [string, FakeStep[]] = ["write a goodbye note for a colleague", [{ reply: "Dear Ruth,\nten years went by too fast.\nCome back for cake.\nAll of us" }]];
  for (const [before, said, answer] of [
    [list, "edit line 4 of the list", "Here you go, I've edited line 4:\n\n- wool socks\n- rain jacket\n- camera\n- sun hat"], [list, "redo the list, it is too long", "I've redone the list:\n\n- wool socks\n- rain jacket\n- passport"], [list, "put a sun hat in the list", "I've added it:\n\n- wool socks\n- rain jacket\n- camera\n- passport\n- sun hat"],
    [note, "touch up the note, it sounds stiff", "I've touched up the note:\n\nDear Ruth,\nten years went by too fast.\nCome back for cake.\nWe miss you already"], [note, "correct line 2 of the note", "I've corrected line 2 of the note:\n\nDear Ruth,\neleven years went by too fast.\nCome back for cake.\nAll of us"],
  ] as const) {
    const { last } = await talk([before, [said, twice(answer)]]);
    assert.deepEqual([last.text, last.calls, last.status], [answer, 1, "done"], said);
  }
  for (const [before, said, answer] of [
    [list, "add milk to my shopping list", "I've added milk to your shopping list."], [list, "add milk to the list", "I've added milk to the list."], [note, "add the wifi password to my notes", "I've added the wifi password to your notes."],
    [note, "polish the shop window, it sounds stiff", "I've polished the shop window. It now reads: \"Open from ten to four\"."], [list, "fix the exhibit wall text, it sounds stiff", "I've fixed the exhibit wall text. It now reads: \"Nothing is wasted here\"."],
  ] as const) assert.equal((await talk([before, [said, twice(answer)]])).last.status, "incomplete", said);
});

test("a lookup has to show the thing itself, not only what it is about", () => {
  for (const [question, claim, tool, text, want] of [
    ["did you cancel my dentist appointment?", "Yes, I cancelled it.", "calendar_list", "Dentist, Friday 3 PM", false], ["did you cancel my dentist appointment?", "Yes, I cancelled it.", "calendar_list", "Dentist, Friday 3 PM: cancelled", true], ["did you delete the old backups?", "Yes, I deleted the old backups.", "find_files", "old backups/2024.zip", false],
    ["did you pay the electric bill?", "Yes, I paid the electric bill.", "email_search", "Your electric bill of $80 is due Friday", false], ["did you pay the electric bill?", "Yes, I paid the electric bill.", "email_search", "Payment received: electric bill, $80", true], ["did you email dana?", "Yes, I emailed Dana.", "email_search", "From: dana@example.com: lunch?", false],
    ["did you email dana?", "Yes, I emailed Dana.", "email_search", "To: dana@example.com: lunch?", true], ["did you send the invoice to acme?", "Yes, I sent the invoice to Acme.", "email_search", "To: acme@example.com: invoice 7 (draft, not sent)", false], ["did you remove bob from the list?", "Yes, I removed Bob from the list.", "list_show", "1. dana\n2. bob", false],
    ["did you book the flight to rome?", "Yes, I booked the flight to Rome.", "email_search", "Flights to Rome from $99", false], ["did you book the flight to rome?", "Yes, I booked the flight to Rome.", "email_search", "Booking confirmed: flight to Rome", true],
  ] as Array<[string, string, string, string, boolean]>) assert.equal(lookupShows(claim, question, lookedUp([{ tool, about: "", text }])!), want, `${question} | ${text}`);
  assert.equal(lookupShows("Yes, I emailed Dana.", "did you email dana?", lookedUp([{ tool: "email_search", about: "", input: { q: "in:sent dana" }, text: "dana@example.com: lunch?" }])!), true, "his sent mail was searched");
  assert.equal(lookedUp([{ tool: "get_datetime", about: "", text: "5 PM" }]), undefined);
});
