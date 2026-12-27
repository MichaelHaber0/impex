// Dive says the main point and then works (ADR-0444): what goes through and what is kept back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createQuiet, wantsAll } from "../../src/dive/quiet.ts";

const start = () => {
  const out: string[] = [];
  const q = createQuiet({ text: (t) => out.push(t), voice: (b) => out.push(`voice ${b.toString()}`), done: () => out.push("|") });
  const says = (text: string) => { q.voice(Buffer.from(text)); q.said(text, false); q.said("", true); };
  return { out, q, says };
};

test("the main idea before the first step and the result after the last one, nothing in between", () => {
  const { out, q, says } = start();
  q.asked("clean up my desktop");
  says("I'll sort it into folders.");
  q.works(); says("Now I click on New."); q.works(); says("Now I type the name."); q.works();
  says("I moved the last file."); says("Your desktop is sorted.");
  assert.deepEqual(out, ["voice I'll sort it into folders.", "I'll sort it into folders.", "|"]);
  q.rests(false);
  assert.deepEqual(out.slice(3), ["voice Your desktop is sorted.", "Your desktop is sorted.", "|"]);
  q.rests(false);
  assert.equal(out.length, 6, "once");
});

test("a sentence that was cut by the first step is closed", () => {
  const { out, q } = start();
  q.said("I'll do", false); q.works(); q.said(" it now", false); q.said("", true);
  assert.deepEqual(out, ["I'll do", "|"]);
});

test("while a goal goes on nothing is said; the user's question is answered, and the end is told", () => {
  const { out, q, says } = start();
  q.asked("play it to the end"); q.works(); says("Level one."); q.rests(true); q.works(); says("Level two."); q.rests(true);
  assert.deepEqual(out, []);
  q.asked("how far are you?"); says("Level two of five.");
  assert.equal(out[1], "Level two of five.");
  q.works(); says("Jumping."); q.rests(true);
  q.open(); says("I won.");
  assert.deepEqual(out.filter((x) => !/^voice|\|/.test(x)), ["Level two of five.", "I won."]);
});

test("the end of the sentence whose job it does already changes nothing", () => {
  const { out, q, says } = start();
  q.asked("open"); q.works(); q.asked("open Paint please", true); says("Opening Paint.");
  assert.deepEqual(out, []);
});

test("who wants to hear every step hears it, until they no longer do", () => {
  const { out, q, says } = start();
  q.asked("rename the files and tell me every step"); q.works(); says("One."); q.asked("and the photos too"); q.works(); says("Two.");
  q.asked("ok, stop telling me each step"); q.works(); says("Three.");
  assert.deepEqual(out.filter((x) => !/^voice|\|/.test(x)), ["One.", "Two."]);
  for (const yes of ["talk me through it", "do it step by step", "explain what you're doing", "narrate it"]) assert.equal(wantsAll(yes), true, yes);
  for (const no of ["don't tell me every step", "open the mail and tell me what it says", "do it without telling me each step", "walk the dog"]) assert.equal(wantsAll(no), false, no);
});
