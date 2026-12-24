// The words that ask IMPEX to test its own AI models (ADR-0398, E-1840). A whole message that says only this is answered
// without asking a model, on the owner's line and on the public one, so it also works while every model is down.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aboutModelTest, asksForModelTest } from "../../src/shared/model-test-words.ts";

test("the owner's own words, and the ways people say the same thing", () => {
  for (const said of [
    "do a stress test on all its models",
    "Do a stress test on all your models",
    "stress test all your models",
    "Stress-test your models",
    "stresstest all ur models",
    "IMPEX, run a stress test on all of your AI models please",
    "hey impex can you stress test every model you have?",
    "Can you do a stress test on all your models",
    "could you please run a full stress test of all the models you use",
    "I want you to do a stress test on all your models",
    "i asked you to do a stress test on all your models",
    "yo run a stress test on all ur models rn",
    "do a stress test on all models",
    "stress test yourself",
    "run a stress test on yourself",
    "load test all your models",
    "benchmark all your models",
    "run a speed test on your ai models",
    "test all your models",
    "test every single one of your models",
    "test all 14 of your models",
    "check all your AI models",
    "please test each of your models one by one",
    "Do a health check on your models.",
    "stress test all your ais",
    "stress test your llms",
    "do a stress test on all your models and tell me which ones work",
    "stress test all your models and give me the results",
    "Stress test all your models, then tell me which is the fastest.",
    "run a stress test on all of your models and let me know how they do",
    "stress test all your models at the same time",
    "are all your models working?",
    "are your models working right now",
    "Do all your models work?",
    "which of your models are working?",
    "Which of your models is the fastest right now?",
    "how are your models doing?",
  ]) assert.ok(asksForModelTest(said), said);
});

test("a new run is asked for with the words for it, otherwise a recent result will do", () => {
  for (const said of ["stress test all your models again", "run another stress test on your models", "run a new stress test on all your models", "redo the stress test on your models"]) {
    assert.deepEqual(asksForModelTest(said), { again: true }, said);
  }
  assert.deepEqual(asksForModelTest("stress test all your models"), { again: false });
});

test("anything that asks for more, for something else, or not to do it goes to the model", () => {
  for (const said of [
    "",
    "how do I stress test a machine learning model?",
    "write me an article about stress testing AI models",
    "stress test my website",
    "do a stress test on my laptop",
    "test my model",
    "stress test my models", // his own, not IMPEX's
    "benchmark the new iPhone models",
    "check all models of the Toyota RAV4",
    "test all the models in my store",
    "check the models",
    "test all models", // of what? the talk decides
    "don't run a stress test on your models",
    "do not stress test your models",
    "what models do you use?",
    "are your models trained on my data?",
    "which of your models is the smartest?",
    "stress test all your models and write a blog post about it",
    "stress test all your models and email the results to Dana",
    "stress test all your models every day at 9",
    "every morning, stress test all your models",
    "stress test all your models and fix the broken ones",
    "remind me to stress test your models",
    "do a stress test on my heart",
    "what is a stress test?",
    "run a stress test", // of what? it may be the website he is building
    "rerun the stress test",
    "I had a stress test at the doctor's today",
    "stress test all your models on my website",
    "stress test all your models and give me a pdf", // the test answers in words, a file is one step more
    "stress test all your models and send me an excel file with the results",
    "stress test all your models and show me a chart of the speeds",
    "stress test all your models and send me a voice note with the results",
  ]) assert.equal(asksForModelTest(said), undefined, said);
});

test("a message about testing IMPEX's models, in any other words, is known for its topic", () => {
  for (const said of ["yo can u like stress test every single ai u got and tell me whats good", "stress test all your models and email the results to Dana", "which of ur models is fastest n which ones r broken", "do a benchmark of your models then write it up"]) {
    assert.ok(aboutModelTest(said), said);
  }
  for (const said of ["what's the weather", "remind me at 5", "stress is killing me", "test me on French verbs"]) assert.ok(!aboutModelTest(said), said);
});

test("a long text is read in no time", () => {
  const long = [`${"stress test all your ".repeat(1000)}`, `${"hey ".repeat(5000)}stress test your models`, `stress test all your models ${"and tell me ".repeat(2000)}`, "a".repeat(20_000)];
  const began = performance.now();
  for (const t of long) { asksForModelTest(t); aboutModelTest(t); }
  assert.ok(performance.now() - began < 100, `${Math.round(performance.now() - began)} ms`);
});
