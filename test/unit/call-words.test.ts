import assert from "node:assert/strict";
import { test } from "node:test";
import { amendsJob, asksForCall, onlyVoiceWish, splitCallReply, voiceWish } from "../../src/call/words.ts";

test("a message that is only a wish to talk live asks for a call; a name, a time or a longer request does not", () => {
  for (const yes of ["Can I call you?", "call me", "Call me so we can talk about it.", "call me please", "let’s talk on the phone", "give me a call", "I want to call you", "can we have a quick call?", "hey impex, can you call me?", "/call", "call me now", "Can I talk to you out loud?"]) assert.ok(asksForCall(yes), yes);
  for (const no of ["call me Mike", "call me at 5", "call mom", "call me an uber", "can you call the store", "what do you call this", "call me when the site is done", "remind me to call David", "can I call you Jarvis"]) assert.ok(!asksForCall(no), no);
});

test("wishes to be answered out loud: once, always, never", () => {
  for (const once of ["Say that out loud", "Explain it in a voice note", "Send me a quick audio summary", "send me a voice note of my day", "Summarize this as a voice message"]) assert.equal(voiceWish(once), "once", once);
  for (const always of ["From now on, answer with your voice.", "from now on reply to me in voice notes", "always answer me with voice notes"]) assert.equal(voiceWish(always), "always", always);
  for (const never of ["stop sending voice notes", "text me instead", "answer in text", "No more voice messages"]) assert.equal(voiceWish(never), "never", never);
  for (const none of ["Transcribe this recording", "what's in this voice note?", "send David a voice note", "record a voice memo for my mom", "the audio on my site is broken", "don't send me voice notes at work about audio gear", "how do I turn off voice messages on iPhone?"]) assert.notEqual(voiceWish(none), "always", none);
  assert.equal(voiceWish("what's in this voice note?"), undefined);
  assert.equal(voiceWish("send David a voice note"), undefined);
  assert.ok(onlyVoiceWish("From now on, answer with your voice."));
  assert.ok(!onlyVoiceWish("From now on answer with your voice, and check my calendar for tomorrow"));
});

test("a call reply splits at [text]; a change to the running job is told from a new request", () => {
  assert.deepEqual(splitCallReply("It's ready.\n[text]\nhttps://a.example/x"), { say: "It's ready.", text: "https://a.example/x" });
  assert.deepEqual(splitCallReply("All done."), { say: "All done." });
  assert.deepEqual(splitCallReply("**[text]** https://a.example"), { say: "", text: "https://a.example" });
  for (const y of ["Add a page for inventory", "actually make it blue", "also put my logo on it", "no, the other one"]) assert.ok(amendsJob(y), y);
  for (const n of ["what's the weather tomorrow", "how many emails do I have"]) assert.ok(!amendsJob(n), n);
});
