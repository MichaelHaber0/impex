// Which words ask Dive to keep going by itself (ADR-0442).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createGoal, pursues } from "../../src/dive/goal.ts";
import { takesBack } from "../../src/dive/words.ts";

test("words that ask for more than one round of steps, and words that do not", () => {
  for (const w of ["play the whole game", "open Solitaire and play it until you win", "play chess against the computer", "keep going until the list is empty", "don't stop until it is done", "fill in the entire form", "beat this level", "do everything it takes to finish the course", "Goal: inbox zero"]) assert.equal(pursues(w), true, w);
  for (const w of ["play some music", "play the song Yesterday", "play a video about cats", "open Notepad", "send Sam a mail", "what is this", "keep it open", "keep in mind that I use Firefox", "open my playlist", "play the next episode"]) assert.equal(pursues(w), false, w);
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
