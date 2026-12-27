// Which words ask Dive to keep going by itself (ADR-0442).
import assert from "node:assert/strict";
import { test } from "node:test";
import { pursues } from "../../src/dive/goal.ts";

test("words that ask for more than one round of steps, and words that do not", () => {
  for (const w of ["play the whole game", "open Solitaire and play it until you win", "play chess against the computer", "keep going until the list is empty", "don't stop until it is done", "fill in the entire form", "beat this level", "do everything it takes to finish the course", "Goal: inbox zero"]) assert.equal(pursues(w), true, w);
  for (const w of ["play some music", "play the song Yesterday", "play a video about cats", "open Notepad", "send Sam a mail", "what is this", "keep it open", "keep in mind that I use Firefox", "open my playlist", "play the next episode"]) assert.equal(pursues(w), false, w);
});
