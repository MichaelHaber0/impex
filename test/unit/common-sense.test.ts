// Common sense on both lines (ADR-0379, owner 2026-12-22: "Give IMPEX common sense so it could know what somone is talking about
// if they mess up when talking about it"). What code settles is tested here with scripted models; how real free models read a
// misquote is measured live (docs/evals/song-lookup-2026-12-22.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { asksMore, askedSomething, askedBefore, COMMON_SENSE, COMMON_SENSE_SHORT, LAST_ANSWER_WRONG, needsTalk, rejectsAnswer } from "../../src/shared/common-sense.ts";
import { isBanter } from "../../src/shared/small-talk.ts";
import { systemPromptFor } from "../../src/orchestrator.ts";
import { complexity } from "../../src/public/model-gate.ts";
import { LINES, publicLine } from "./both-lines.ts";

test("a message that turns the last answer down is recognised, with or without what was meant", () => {
  for (const t of ["no", "No.", "nope", "wrong", "no thats wrong", "that's not it", "thats not right", "no, not that one", "not what i asked", "try again", "that isn't right", "no it isnt",
    "no i meant the one by drake", "no the other one", "No, I said Boston", "wrong song", "thats the wrong song", "thats not the song", "i meant the book", "not that one, the second", "that isnt what i asked for", "no its by adele"]) {
    assert.ok(rejectsAnswer(t), t);
  }
  for (const t of ["", "no thanks", "no worries", "no problem", "no need", "no idea", "no more reminders please", "no rush", "no way!", "not now", "not yet", "not bad", "not sure", "i meant to ask you about the weather", "no milk today", "no don't send it",
    "nothing", "north korea", "know any good books", "the wrong number is on the invoice", "yes", "what is wrong with my car", "i said yes", "no parking signs, who makes them?", "no, cancel it", "notify me at 5",
    "no its fine", "no that's all thanks", "no it's ok", "no not today", "no, not yet", "nah that was it", "nope, that is everything", "wrong place wrong time lyrics"]) {
    assert.ok(!rejectsAnswer(t), t);
  }
});

test("a no to IMPEX's own question is an answer, not a complaint", () => {
  for (const t of ["Want me to remind you tomorrow?", "It's 5 pm. Should I set an alarm?", "Did you mean the **book**?\n", "Here it is. Let me know if you want the long version.", "Shall I send it? 🙂"]) assert.ok(askedSomething(t), t);
  for (const t of ["", "It is by Adele.", "What a day! Paris is the capital."]) assert.ok(!askedSomething(t), t);
});

test("what a bare no is about: the last message that says something itself", () => {
  assert.equal(askedBefore(["who wrote sapiens", "no", "wrong"]), "who wrote sapiens");
  assert.equal(askedBefore(["who wrote sapiens", "thanks", "no i meant homo deus"]), "no i meant homo deus");
  assert.equal(askedBefore(["no", "continue"]), "");
  assert.equal(askedBefore([]), "");
});

test("a message that says nothing without the talk before it", () => {
  for (const t of ["continue", "no", "go on", "the second one", "what about tomorrow", "make it shorter", "and the first?", "why", "yes please", "do that again", "in spanish", "another one"]) assert.ok(needsTalk(t), t);
  for (const t of ["", "who wrote sapiens", "who are you", "what's the capital of France", "write a poem about snow", "tell me a joke", "make a list of ten fruits", "translate good morning to french"]) assert.ok(!needsTalk(t), t);
});

test("only small talk counts as easy: every other short message is a question or a request", () => {
  for (const t of ["hello", "Hey impex!", "thanks a lot", "lol", "good morning", "nice one 👍"]) { assert.ok(isBanter(t), t); assert.equal(complexity(t), "simple", t); }
  for (const t of ["no", "continue", "who wrote sapiens", "what song is this", "finish teh lyrics", "whats 15% of 80", "drake album 2015", "ok", "the second one"]) { assert.ok(!isBanter(t), t); assert.equal(complexity(t), "normal", t); }
  assert.equal(complexity("Please analyze and compare these two strategies step by step"), "complex");
});

test("a further question is told apart from a change to the answer that is being written", () => {
  for (const t of ["and 3+3?", "what about tomorrow", "who sings it", "and tomorrow?", "can you tell me who wrote it?", "also what time is it in tokyo", "ok but how much is it", "why", "is it open on sunday?"]) assert.equal(asksMore(t), true, t);
  for (const t of ["can you make it shorter?", "in spanish?", "in spanish", "shorter please", "make it 6 pm", "no make it four lines", "could you add bob?", "and with cheese?", "continue", "no", "that's wrong", "add butter", "just the first one", "", "ok"]) assert.equal(asksMore(t), false, t);
});

test("both prompts say how to read a mistake, and what a guess may never decide", () => {
  for (const p of [COMMON_SENSE, COMMON_SENSE_SHORT]) {
    assert.match(p, /most likely mean/);
    assert.match(p, /Never guess who gets a message or money, or what is deleted/);
  }
  assert.ok(systemPromptFor(true).includes(COMMON_SENSE));
  assert.ok(systemPromptFor(false, true).includes(COMMON_SENSE_SHORT));
});

test("public line: a short question is read by the strong model, small talk and a live call by the quick one", async () => {
  await publicLine(["Harari.", "Then who?", "Hi.", "Harari."].map((text) => ({ text })), async (ask, calls) => {
    await ask("who wrote sapiens");
    await ask("no");
    await ask("hey, thanks");
    await ask("who wrote sapiens", { voice: true });
    assert.deepEqual(calls.map((c) => c.model), ["strong", "strong", "small", "small"]);
  });
});

for (const [line, run] of LINES) {
  test(`${line}: "no" sends the model back to what was asked, with that question's tools`, async () => {
    await run([{ text: "That is by Adele." }, { text: "Then it is Skyfall." }, { text: "Then it is Hello." }, { text: "All right." }], async (ask, calls) => {
      await ask("what is on my grocery list and remind me tomorrow at 5 pm");
      const asked = calls[0]!.tools;
      await ask("no");
      assert.ok(calls[1]!.system.includes(LAST_ANSWER_WRONG), "the model is told what the no is about");
      assert.deepEqual(calls[1]!.tools, asked, "and has the tools the question needed");
      await ask("wrong");
      assert.ok(calls[2]!.system.includes(LAST_ANSWER_WRONG));
      assert.deepEqual(calls[2]!.tools, asked, "also the second time");
      await ask("thank you");
      assert.ok(!calls[3]!.system.includes(LAST_ANSWER_WRONG));
    });
  });

  test(`${line}: "no" to a question of IMPEX's own is only an answer`, async () => {
    await run([{ text: "It opens at 9. Want me to remind you?" }, { text: "Fine." }], async (ask, calls) => {
      await ask("when does the bakery open");
      await ask("no");
      assert.ok(!calls[1]!.system.includes(LAST_ANSWER_WRONG));
    });
  });

  test(`${line}: the prompt carries the common sense lines`, async () => {
    await run([{ text: "Harari wrote Sapiens." }], async (ask, calls) => {
      await ask("who wrote sapeins by yuval noah hariri");
      assert.ok(calls[0]!.system.includes(COMMON_SENSE));
    });
  });
}
