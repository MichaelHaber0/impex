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
import { asksAboutPast, withoutWordClaims, wordsWork } from "../../src/brain/own-words.ts";

const mail: Tool<{ to: string; text: string }> = { name: "email_send", description: "Send an email.", risk: "reversible", input: z.object({ to: z.string(), text: z.string() }).strict(), run: async (i) => `Sent to ${i.to}.` };
const mails: Tool<{ q: string }> = { name: "sent_search", description: "Search sent mail.", risk: "read_only", input: z.object({ q: z.string() }).strict(), run: async () => "Sent to dan@example.com at 5:02 PM: I am late" };
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

/** What he gets for each message of one talk; the model says its last line again when it is sent back. */
async function talk(turns: Array<[said: string, steps: FakeStep[]]>, times = 3) {
  const { app, gemini } = testApp({ gemini: turns.flatMap(([, steps]) => steps) }, {}, { extraTools: [mail, mails] as never });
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
    ["write a short note to dan and send it", "I've created the note and sent it to Dan: \"Running late, sorry!\""],
    ["update my website with a new slogan", "I've updated the slogan on your website: \"Fresh every day\""],
  ] as const) {
    const { last } = await talk([[said, twice(reply)]]);
    assert.notEqual(last.text, reply, said);
    assert.equal(last.status, "incomplete", said);
    assert.match(last.text, /^That is not done: nothing was sent, saved or changed for this\./, said);
    assert.doesNotMatch(last.text, /tool result|proposed answer|I've (?:added|changed|fixed|saved|created|updated)|I sent/i, said);
  }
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
