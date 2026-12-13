import { test } from "node:test";
import assert from "node:assert/strict";
import { isSmallTalk } from "../../src/brain/agent.ts";

// E-408: social messages with a second word sent every tool spec (about 4,400 tokens) to a model for nothing.
test("everyday greetings and thanks, with or without a second word, are small talk", () => {
  for (const s of ["hi", "thanks", "Thanks a lot!", "hey there", "Thank you so much", "hi, how are you?", "Thanks, that is all", "good morning impex", "thx!", "Hello again."]) {
    assert.ok(isSmallTalk(s), s);
  }
});

test("anything that asks for something, or is a go-ahead, is not small talk", () => {
  for (const s of ["ok", "great", "cool", "yes", "do it", "thanks, now send the invoice to Dan", "hi, can you check my email?", "thank you for sending the report, file it under taxes", "hey, what is 2+2", "hello world program in python", "how are you going to fix this bug", "thanks 5", ""]) {
    assert.ok(!isSmallTalk(s), s);
  }
});
