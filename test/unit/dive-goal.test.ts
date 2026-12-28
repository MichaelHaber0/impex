// Which words ask Dive to keep going by itself (ADR-0442).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createGoal, lasts, pursues } from "../../src/dive/goal.ts";
import { takesBack } from "../../src/dive/words.ts";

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
