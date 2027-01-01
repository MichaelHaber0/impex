// Which words ask Dive to keep going by itself (ADR-0442).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createGoal, endOf, lasts, manyAnswers, pursues } from "../../src/dive/goal.ts";
import { keepsForThemselves, takesBack } from "../../src/dive/words.ts";

test("words that ask for more than one round of steps, and words that do not", () => {
  for (const w of ["play the whole game", "open Solitaire and play it until you win", "play chess against the computer", "keep going until the list is empty", "don't stop until it is done", "fill in the entire form", "beat this level", "do everything it takes to finish the course", "Goal: inbox zero", "work on this for a long time", "work for a long amount of time without stopping", "play chess for two hours", "clean up my photos all night", "keep at it for hours"]) assert.equal(pursues(w), true, w);
  for (const w of ["play some music", "play the song Yesterday", "play a video about cats", "open Notepad", "send Sam a mail", "what is this", "keep it open", "keep in mind that I use Firefox", "open my playlist", "play the next episode", "add an all day event", "wait for me"]) assert.equal(pursues(w), false, w);
});

test("words that take a goal back, and words that only steer it", () => {
  for (const w of ["never mind", "never mind, forget about the game", "forget it", "leave it", "that's enough now", "stop playing", "I don't want it any more", "you can stop the game now", "give up", "changed my mind", "that will do", "let's stop here", "I don't want to play anymore", "abandon the goal"]) assert.equal(takesBack(w), true, w);
  for (const w of ["I don't want to play as white", "that will do damage", "don't give up", "never give up", "forget about the tutorial", "leave it open", "go left", "no more than two moves", "don't stop", "never mind the noise", "I don't want you to die", "is that enough money", "keep going until you quit the menu"]) assert.equal(takesBack(w), false, w);
});

test("what the user says meanwhile goes along when the model is asked to go on", () => {
  let at = 0;
  const asked: string[] = [];
  const g = createGoal({ now: () => at, free: () => true, nudge: (t) => asked.push(t), ended() {} });
  g.set("play the whole game");
  g.heard("what is the weather in Austin");
  at += 5000;
  g.tick();
  assert.match(asked[0]!, /play the whole game.*Since then they said: "what is the weather in Austin".*dropped/s);
});

test("a time they gave is used up: reached counts only after it; a timer is no such time", () => {
  for (const [w, min] of [["play chess for two hours", 120], ["work on my essay for 45 minutes", 45], ["keep practicing for the next 3 hours", 180], ["play for an hour", 60], ["set a timer for 10 minutes", 0], ["book a room for 2 hours", 0], ["play the whole game", 0]] as const) assert.equal(lasts(w) / 60_000, min, w);
  let at = 0;
  const asked: string[] = [], over: string[] = [];
  const g = createGoal({ now: () => at, free: () => true, nudge: (t) => asked.push(t), ended: (how) => over.push(how) });
  g.set("play chess for two hours");
  g.did(1); g.claim("reached", "won"); assert.match(g.claim("reached", "won").say, /120 more minutes/);
  at = 60 * 60_000; g.tick();
  assert.match(asked.at(-1)!, /60 more minutes/);
  at = 121 * 60_000; g.tick();
  assert.match(asked.at(-1)!, /time they gave is over/);
  g.claim("reached", "won"); g.claim("reached", "won");
  assert.deepEqual(over, ["reached"]);
});

test("stuck five times in a row ends a goal, five times in a long day do not", () => {
  const over: string[] = [];
  const g = createGoal({ now: () => 0, free: () => true, nudge() {}, ended: (how) => over.push(how) });
  g.set("play the whole game");
  for (let i = 0; i < 20; i++) { g.claim("stuck", "a wall"); g.did(6); }
  assert.deepEqual(over, []);
  for (let i = 0; i < 5; i++) g.claim("stuck", "a wall");
  assert.deepEqual(over, ["stuck"]);
});

test("whole goals (ADR-0475): schoolwork, a game and a match are goals from the first moment, each with an end of its own", () => {
  for (const w of ["do this assignment", "do this assignment and turn it in", "finish my math homework", "can you complete the worksheet", "do my history quiz", "write my English essay and submit it", "play krillion", "play fortnite", "play a full game of chess"]) assert.equal(pursues(w), true, w);
  for (const w of ["open my homework folder", "what is the assignment about", "when is my essay due", "send Sam the quiz"]) assert.equal(pursues(w), false, w);
  assert.equal(endOf("play krillion").kind, "game");
  assert.match(endOf("play krillion").say, /final score.*one round is not the end.*never get around/s);
  assert.equal(endOf("do this assignment and turn it in").handIn, "asked");
  assert.equal(endOf("do this assignment", ["and turn it in"]).handIn, "asked");
  assert.equal(endOf("do this assignment").handIn, "if it can be");
  for (const w of ["do this assignment but don't submit it", "do my homework, I'll turn it in myself", "finish the worksheet and let me check it first"]) { assert.equal(endOf(w).handIn, "no", w); assert.match(endOf(w).say, /Do not hand it in/, w); }
  assert.equal(endOf("do this assignment", ["don't turn it in yet"]).handIn, "no");
  assert.equal(endOf("sort all my photos").say, "");
});

// From the review: what only sounds like schoolwork or a game must keep the rule that nothing is sent twice.
test("a message about homework is no homework, a client to be won is no game, and their last word on handing in counts", () => {
  for (const w of ["write mom an email about my homework and send it", "win the client over with a good email and send it", "answer Tom's question about the assignment on WhatsApp", "do not do my homework", "win the auction until it ends", "write a post about my quiz night", "finish the game report until noon", "play the video until the end"]) { assert.equal(endOf(w).kind, "other", w); assert.equal(manyAnswers(w), false, w); }
  assert.deepEqual(["play krillion", "do the quiz on canvas", "do my homework"].map(manyAnswers), [true, true, false]);
  for (const w of ["do my essay, the submitting is my job","finish the quiz but leave the submit button alone","do my homework, everything except the submission","do the assignment, I'd rather submit it on my own","do the worksheet, I would like to hand it in","complete my assignment but skip turning it in","do the homework and leave it unsubmitted","do my homework, handing it in is up to me","do the quiz, but I'm the one who submits it","finish the lab, I turn it in tomorrow","do my homework. Turning it in is on me","do this assignment, you shouldn't submit it","do the homework, save it only","do this assignment, only fill it in","do my essay, but wait with the turning in","do my homework and leave the turning in out","write my essay, no submission please","do my homework, but my mom wants to see it before it's turned in","do this assignment and stop there","do my homework, it must not be handed in yet","do the quiz and let me press submit","do my homework, submission later"]) { assert.equal(endOf(w).handIn, "no", w); assert.equal(keepsForThemselves(w, "send"), true, w); }
  for (const w of ["do my homework and turn it in before midnight","do this assignment, I want you to submit it","finish my quiz and don't forget to submit it","do my homework, I need you to hand it in today","do the assignment and submit it when it is done","do my homework, turn it in and tell me when it is in","do the quiz, I don't have time, submit it for me","I can't do this quiz, do this quiz and submit it","do this assignment and make sure it gets turned in"]) { assert.equal(endOf(w).handIn, "asked", w); assert.equal(keepsForThemselves(w, "send"), false, w); }
  const wait = "do my homework but don't turn it in yet";
  for (const go of ["ok turn it in now", "looks good, submit it", "ok, you can hand it in"]) { assert.equal(endOf(wait, [go]).handIn, "asked", go); assert.equal(keepsForThemselves(`${wait}.\n${go}`, "send"), false, go); }
  assert.equal(endOf(wait, ["ok turn it in now", "wait, don't"]).handIn, "no");
  for (const piece of ["then turn it in", "and submit it", "turn it in?", "so submit it"]) assert.equal(keepsForThemselves(`${wait}.\n${piece}`, "send"), true, `a piece of a sentence or a question is no yes: ${piece}`);
  for (const w of ["stop the music and submit my homework", "finish the essay before 8 and submit it", "do the quiz, wait until it loads and then submit it", "do my homework, I have to submit it by midnight", "do my homework, I forgot to submit it yesterday", "do the assignment that I have to hand in tomorrow", "do my homework and let me know when you submitted it", "do my homework, don't stop until it is submitted", "do the quiz and keep going until you have handed it in"]) { assert.equal(keepsForThemselves(w, "send"), false, w); if (endOf(w).kind === "work") assert.notEqual(endOf(w).handIn, "no", w); }
  for (const w of ["do the homework, I want to go over it", "do my homework, turning it in can wait", "write the essay, just leave it in the doc", "do my homework but stop before you submit it", "do my homework, don't submit it until I say so", "do my homework, keep working until I can submit it"]) assert.equal(endOf(w).handIn, "no", w);
  assert.equal(keepsForThemselves("write to Sam but don't send it.\nmake it shorter", "send"), true);
  for (const w of ["just answer the mail from Sam", "just fill in the form and send it", "reply to Mom that I submitted the form"]) assert.equal(keepsForThemselves(w, "send"), false, w);
});

test("handed in is what IMPEX's own record says, not the model's word", () => {
  const over: string[] = [];
  let sent = 0;
  const make = () => createGoal({ now: () => 0, free: () => true, nudge() {}, sent: () => sent, ended: (how) => over.push(how) });
  const g = make();
  g.set("do this assignment and turn it in");
  g.did(5);
  assert.match(g.claim("reached", "it says done").say, /no record of a step that handed it in/);
  g.did(1); sent = 1;
  assert.match(g.claim("reached", "Turned in").say, /every question/);
  assert.equal(g.claim("reached", "Turned in").ends, true);
  assert.deepEqual(over, ["reached"]);
  sent = 0;
  const never = make();
  never.set("do this assignment and turn it in");
  for (let i = 0; i < 3; i++) assert.equal(never.claim("reached", "done").ends, false);
  assert.match(never.claim("reached", "done").say, /no record of having handed it in/);
  assert.deepEqual(over, ["reached", "stuck"]);
});

test("while it waits for a match, something that moves on the screen brings the next look soon", () => {
  let at = 0;
  const asked: number[] = [];
  const g = createGoal({ now: () => at, free: () => true, nudge: () => asked.push(at), ended() {} });
  g.set("play fortnite");
  for (; asked.length < 6; at += 1000) g.tick(); // the pauses have grown to a minute
  const from = asked.at(-1)!;
  g.changed();
  for (; asked.length < 7; at += 1000) g.tick();
  assert.ok(asked.at(-1)! - from <= 16_000, String(asked.at(-1)! - from));
  for (; asked.length < 8; at += 1000) g.tick();
  assert.ok(asked.at(-1)! - asked.at(-2)! >= 59_000, "a still screen is not asked about that often");
});

test("a model that stops in the middle of its work is sent on at once, also when the minute's allowance is used up; after a first 'reached' it is asked to look and say so again (E-3004, E-3006)", () => {
  let at = 0, tight = true;
  const asked: Array<[number, string]> = [], over: string[] = [];
  const g = createGoal({ now: () => at, free: () => !tight, quiet: () => true, sent: () => 1, nudge: (t) => asked.push([at, t]), ended: (how) => over.push(how) });
  g.set("take this math test");
  g.did(80);
  assert.equal(g.claim("reached", "handed in").ends, false, "it has to look and say so again");
  for (; at < 1000; at += 250) g.tick();
  assert.equal(asked.length, 0, "a moment to say so by itself");
  for (; at < 12_000; at += 250) g.tick();
  assert.equal(asked.length, 1);
  assert.ok(asked[0]![0] <= 2000, String(asked[0]![0]));
  assert.match(asked[0]![1], /You said the goal is reached\. Look at the screen as it is now: if all of it is done, call goal with reached once more/);
  for (; at < 50_000; at += 500) g.tick();
  assert.equal(asked.length, 1, "asked once; without a step since, the allowance counts again");
  assert.equal(g.claim("reached", "the page shows the score").ends, true);
  assert.deepEqual(over, ["reached"]);
  // In the middle of a test, with nothing claimed: the same one word at once, then the allowance counts.
  at = 0; asked.length = 0;
  const h = createGoal({ now: () => at, free: () => !tight, quiet: () => true, nudge: (t) => asked.push([at, t]), ended() {} });
  h.set("take this math test");
  h.did(21);
  for (; at < 40_000; at += 250) h.tick();
  assert.equal(asked.length, 1);
  assert.ok(asked[0]![0] <= 2000, String(asked[0]![0]));
  assert.match(asked[0]![1], /Not finished yet\. What the user wants: "take this math test"/);
  h.did(2);
  for (; at < 44_000; at += 250) h.tick();
  assert.equal(asked.length, 2, "after further steps, once more");
  // A session that cannot be talked to (something runs, the user is busy) is left alone all the same.
  at = 0; asked.length = 0;
  const busy = createGoal({ now: () => at, free: () => false, quiet: () => false, nudge: (t) => asked.push([at, t]), ended() {} });
  busy.set("take this math test"); busy.did(3);
  for (; at < 30_000; at += 500) busy.tick();
  assert.equal(asked.length, 0);
  // Without the part nothing changes: the watcher waits for the allowance.
  const k = createGoal({ now: () => at, free: () => !tight, nudge: (t) => asked.push([at, t]), ended() {} });
  k.set("tidy my downloads"); k.did(3); k.claim("reached", "all sorted");
  for (at = 0; at < 30_000; at += 500) k.tick();
  assert.equal(asked.length, 0);
  tight = false;
});

test("a test or its questions in his everyday words are schoolwork to finish (owner, 2026-12-29)", () => {
  for (const w of ["take this math test", "yo do this math test", "hey can you do the math test thats open right now", "help me with this math test", "solve these math problems", "go through this quiz", "start the test and answer the questions"]) { assert.equal(pursues(w), true, w); assert.equal(endOf(w).kind, "work", w); }
  // Questions can stand in an application form: all are answered, nothing orders to send them (review of PR 426).
  for (const w of ["answer these questions", "do all the questions", "answer every question on this page", "answer the questions on the job application", "answer the questions in this survey"]) { assert.equal(pursues(w), true, w); assert.equal(endOf(w).kind, "other", w); assert.match(endOf(w).say, /is not sent by you/, w); }
  for (const w of ["answer my question", "answer the question Tom sent me by mail", "start the test server", "solve the problem with my printer", "solve this problem", "what is this test about", "work on the tests in my repo", "start the test on the staging server", "pass the test on to Ben", "solve the problems on my pc", "answer every question in the live chat"]) assert.equal(pursues(w), false, w);
});
