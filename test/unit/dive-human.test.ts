// Dive's setting "Only humanized text" (ADR-0487, E-2661): what goes through the humanizer and what never does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dictated, holdsSecret, mayRewrite, rewrite, wantsHuman, type Humanizer, type Where } from "../../src/dive/human.ts";

const LONG = "Furthermore, our new schedule ensures that every member of the team can enjoy a balanced week with plenty of rest.";
const PAGE: Where = { front: { app: "winword", title: "Notes" }, control: { name: "Page 1 content", type: "Document" } };
const may = (text: string, words = "write a note about the schedule", answers = false, into = PAGE) => mayRewrite(text, into, { words, answers });
const go = (humanize: Humanizer, text = LONG, signal = new AbortController().signal) => rewrite(text, { keep: [], secret: false, signal, humanize });

test("Dive's own writing may be changed, code, searches, short texts and a one-line test answer not", () => {
  assert.deepEqual(may(LONG), { keep: [] });
  for (const t of ["Dana Levi", "=SUM(A1:A9) and so on with many more words in this cell to be long enough.", "const a = 1;\nfunction go() { return a; }\nand more words to make this one long enough here.",
    "# this function adds two numbers and returns the result to the caller of it.", "<p>This is a paragraph about the history of the town and its people</p>", "best quiet family restaurants near the old harbour in Lisbon open late on sunday evening"]) assert.equal(may(t), "no", t);
  assert.equal(may(LONG, "do the test", true), "no");
  assert.deepEqual(may(`${LONG}\n${LONG}`, "do the test", true), { keep: [] }, "an essay question");
});

test("no text goes out from a password field, a password manager, a terminal or a search box", () => {
  for (const into of [{ front: PAGE.front, control: { name: "Password", type: "Edit", password: true } }, { front: { app: "1password", title: "1Password" } }, { front: { app: "windowsterminal", title: "PowerShell" } }, { front: { app: "chrome", title: "Shop" }, control: { name: "Search", type: "Edit" } }]) assert.equal(may(LONG, "write", false, into), "no", JSON.stringify(into));
});

test("a text that seems to hold a secret goes to no model", () => {
  for (const t of ["abandon ability able about above absent absorb abstract absurd abuse access accident", "My wallet words are abandon ability able about above absent absorb abstract absurd abuse access accident.",
    "Keep this safe: 1. abandon 2. ability 3. able 4. about 5. above 6. absent 7. absorb 8. abstract 9. absurd 10. abuse 11. access 12. accident",
    "Hi Tom, the password for the shared drive is Sunflower42! so please log in with it today and tell me", "Your PIN: 4821. Please change it on the first day.", "The door code is four two one nine, come in when you are there.", "Our wifi password is correct horse battery staple, have fun.",
    "For the wifi use Blue-Tiger-77 when you arrive.", "You can log in as tom.b with Winter2026! until Friday.", "Her number is 078-05-1120, please put it on the form.", "Pay it with 4111 1111 1111 1111 this time.", "Log in with P@ssw0rd123 today.", "Use Summer@2027.x9 for it."]) assert.ok(holdsSecret(t), t);
  for (const t of [LONG, "A password is a string of characters, and most people pick a bad one. That is why strong passwords matter.", "The town grew quickly after the railway came, and many families moved there to find work in the mills.", "The key is to start early. A zip code tells the post office where a letter goes.",
    "A 30-minute walk through the 19th-century town costs $1,200/month in the mid-1990s, before COVID-19's end.", "Call 555-123-4567 on 30-Dec-2026, 9:30am-5:00pm, or see https://a.example/Blue-Tiger-77 and write to tom.b2026@mail.example."]) assert.ok(!holdsSecret(t), t);
  assert.equal(may("Hi Tom, the password for the shared drive is Sunflower42! so please log in with it today and tell me."), "secret");
});

test("what the user said stays word for word, also with a greeting in front", () => {
  const said = "I will be ten minutes late because the train is stuck in the tunnel, sorry";
  assert.equal(may(`${said}.`, `text Anna: ${said}`), "no");
  assert.equal(may(`Hi Anna,\n${said}.`, `text Anna that ${said}`), "no");
  assert.equal(may(LONG, "write this word for word into the note"), "no");
  assert.equal(may(LONG, "text Anna exactly this and nothing else"), "no");
  assert.deepEqual(may(LONG, "write exactly two sentences about the schedule"), { keep: [] });
  const letter = `Dear Anna,\n\n${LONG} It took us many weeks to get there, and everybody helped. I miss you more than ever and I hope to see you soon.\n\nSam`;
  assert.deepEqual(may(letter, "write her a letter about the new schedule and say I miss you more than ever"), { keep: ["I miss you more than ever"] });
  assert.deepEqual(dictated(LONG, 'use the words "balanced week"').parts, ["balanced week"]);
  assert.deepEqual(may(`${said}.`, `humanize this and put it into the mail: ${said}`), { keep: [] }, "theirs, and to be changed");
});

test("the text comes back with its ends kept, without line breaks it did not have, and not at all with a fact lost", async () => {
  assert.equal(await go(async () => ({ text: "A calmer week.", lost: [], added: [] }), `${LONG}\n\n`), "A calmer week.\n\n");
  assert.equal(await go(async () => ({ text: "Hey Tom,\n\nFriday it is.\nSee you.", lost: [], added: [] })), "Hey Tom, Friday it is. See you.", "Enter sends in a chat");
  for (const humanize of [async () => { throw new Error("no model"); }, async () => ({ text: "x", lost: ["25"], added: [] }), async () => ({ text: "x", lost: [], added: ["not possible"] })] as Humanizer[]) assert.equal(await go(humanize), undefined);
  const stop = new AbortController(), wait = go(() => new Promise(() => {}), LONG, stop.signal);
  stop.abort();
  assert.equal(await wait, undefined, "Stop ends the wait at once");
});

test("on by the setting, or by the user's words for one job, and off when they say so", () => {
  assert.equal(wantsHuman(true, "write a letter"), true);
  assert.equal(wantsHuman(true, "write a letter but don't humanize it"), false);
  assert.equal(wantsHuman(false, "write a letter"), false);
  assert.equal(wantsHuman(false, "write a letter and humanize it"), true);
  for (const t of ["look up natural gas prices and write a report", "rewrite this post about human rights", "it looks like a person is at the door, message Anna", "change the report about natural disasters to PDF", "search for AI detectors"]) assert.equal(wantsHuman(false, t), false, t);
});
