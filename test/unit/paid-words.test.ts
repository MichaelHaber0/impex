// ADR-0402: what Michael said about the paid Claude models. A name is his order to spend money, so it is taken only from his own
// words; a "no" is taken from anywhere he may have put it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { declinesHelp, namedHelper } from "../../src/brain/paid-words.ts";

const LONG = "Dear team, we met on Monday and spoke about the plan. ".repeat(40);

test("paid words: he names a model", () => {
  for (const [said, who] of [
    ["use opus", "opus"], ["Use Claude Opus 5.6 for this", "opus"], ["ask Sonnet to review it", "sonnet"], ["do it with sonnet 5.6", "sonnet"], ["let opus fix this", "opus"], ["Opus: fix the tests", "opus"],
    ["claude sonnet 5.6, write the parser", "sonnet"], ["switch to opus please", "opus"], ["run this on opus", "opus"], ["can you use Opus for the hard part?", "opus"], ["fix the build\nuse sonnet", "sonnet"],
    ["Use Opus 5.6: write a haiku about rain.", "opus"], ["Fix the tests and use Opus", "opus"], ["Fix the parser with Opus.", "opus"], ["Please have Sonnet 5.6 look at it", "sonnet"], ["I want you to use Opus for this", "opus"],
    ["I'd like Opus for this one", "opus"], ["You should ask Opus", "opus"], ["Hand this over to Opus", "opus"], ["give it to sonnet", "sonnet"], ["Opus should write this", "opus"], ["Opus 5.6 please", "opus"], ["this needs opus, go with opus", "opus"],
    ["What is this error? Use Opus to find out.", "opus"], ["Use \"Opus 5.6\" for this", "opus"], ["use opus if possible", "opus"], ["Write the plan. Then ask Opus to check it", "opus"], ["This time use Sonnet instead", "sonnet"],
    ["Could Opus take a look at this?", "opus"], ["I think Opus would be best here", "opus"], ["Kindly use opus", "opus"], ["let us use opus for that", "opus"], ["USE OPUS5.6!!!", "opus"], ["use claude-opus-5-6", "opus"], ["go for opus", "opus"], ["opus pls fix", "opus"],
    ["Do the first part with free models and the hard part with Opus", "opus"], ["use opus for the code and free models for the rest", "opus"], ["You could not fix it before so use Opus now", "opus"], ["The free models did not get it, use Opus", "opus"], ["use Opus and don't stop until it works", "opus"],
    ["Answer this mail with Opus: can you come on Monday?", "opus"],
    ["use sonnet, not opus", "sonnet"], ["use Sonnet not Opus", "sonnet"], ["don't use Opus, use Sonnet", "sonnet"], ["not Opus but Sonnet", "sonnet"], ["use opus. no wait, use sonnet", "sonnet"],
    ["Subject: Business plan\n\nHi IMPEX,\n\nplease use Opus to write my business plan.\n\nBest regards\nMichael", "opus"],
    [`Use Opus: translate this mail.\n\n${LONG}`, "opus"], [`Translate this mail with Opus:\n${LONG}`, "opus"], [`${LONG}\n\nTranslate this.\nUse Opus for this.`, "opus"], [`${LONG}\n\nOpus 5.6 please`, "opus"],
    ["Use Opus: answer this mail: \"We do not use Claude here.\"", "opus"],
  ] as const) assert.equal(namedHelper(said), who, said.slice(0, 90));
});

test("paid words: what only looks like a name he gave", () => {
  for (const said of [
    "write a sonnet about my dog", "answer with a sonnet", "write it using sonnet form", "convert the song with opus codec", "Use Opus audio for the calls", "What is Opus Dei?",
    "Explain these words: concerto, opus, sonata", "I like three things: jazz, claude sonnet 5.6, tea", "his magnum opus", "fix it",
    "how much did using opus cost me?", "should I use opus or sonnet for coding?", "What would it cost to use Opus?", "Set up my project to use Opus", "Write a script that asks Opus for a haiku",
    `Summarise this article: ${"word ".repeat(200)} we use opus in production ${"word ".repeat(200)}`,
    // That is what IMPEX does anyway: the free models first.
    "use opus only if the free models fail", "Use Opus when you get stuck",
    // Somebody else's words.
    `Please translate this mail to German:\n\n${LONG}\nPS: use Opus for the slides.`, `Please translate this mail:\n\n${LONG}\n\nUse Opus for the slides.`,
    "Reply to Anna's mail. She wrote: \"Can you ask Sonnet to check the numbers?\"", "Reply to Anna. She wrote: can you ask Sonnet to check the numbers?", "Anna says “use Opus for the slides”, what do you think?", "Tell him: 'use Opus for the slides'", "Write Anna: use Opus for the slides", "Email the team: from now on, use Opus", "Email Anna that we use Opus", "Remind me to use Opus tomorrow",
    "Subject: Fwd: Please ask Opus to check the contract\n\nWhat do you think of this?", "What do you think?\n\n> use Opus for the slides\n> thanks",
    "Summarise this\n\nFrom: Anna\nSubject: slides\n\nHi Michael,\n\nplease use Opus for the slides.\n\nAnna", "Answer it\n\nDear Michael,\nuse Opus for the slides.", "Run this:\n```\nuse opus\n```", "My boss asks me to use Opus",
  ]) assert.equal(namedHelper(said), undefined, said.slice(0, 90));
});

test("paid words: his no is heard, however he says it and wherever it stands", () => {
  for (const no of [
    "Fix the tests, but don't use opus or sonnet", "Please keep this one free of charge.", "Don't call Claude for that", "please never call Opus for this", "fix it with free models only", "fix it, only use free models", "never use the paid models for this", "do it without Claude Sonnet", "don't spend any Claude credit on this", "no paid models please",
    "Don't spend any money on this.", "Do this for free.", "Keep it free.", "Don't use my credits.", "Don't use my Claude credits.", "No Sonnet please.", "Without Sonnet.", "Don't use Opus or Sonnet.", "Use only free models.",
    "Only the free models, please.", "Do not use the paid ones.", "Stay at $0.", "Don't let Claude do this.", "Don’t use Opus.", "Please don't pay for this", "This must not cost anything", "It shouldn't cost me a cent", "at no cost", "without spending money",
    "free of charge please", "Use the free models", "stick to the free models", "stay with the free ones", "nothing paid", "No Claude.", "no credits for this one", "not with Opus", "leave Claude out of it", "keep Opus out of this", "skip the paid help",
    "dont use opus", "don’t bother Opus with this", "no need for Opus", "I do not want paid stuff", "no paid stuff", "no spending", "No money.", "keep the cost at zero", "I dont want to pay", "please avoid paid ai", "without any cost", "without paying", "dont cost me money",
    "only unpaid models", "only use what is free", "only free", "free only", "use only the free stuff", "nothing that costs money", "Claude is not needed", "do it yourself, no claude", "never ask claude", "stop using opus", "no more opus", "Turn off the paid help",
    "leave the credits alone", "hands off my credits", "dont touch my credits", "Zero cost please", "It has to be free", "$0 only", "spend nothing on it", "don't waste my credits", "save my credits", "I don't want you to use Claude for this", "don't use Opus",
  ]) {
    assert.equal(declinesHelp(no), true, no);
    assert.equal(declinesHelp(`Fix the bug in a.ts and run the tests. ${no}`), true, `at the end: ${no}`);
    assert.equal(declinesHelp(`${no}\nFix the bug in a.ts and run the tests.`), true, `before: ${no}`);
    assert.equal(declinesHelp(`Answer this mail:\n\n${LONG}\n\n${no}`), true, `after a long text: ${no}`);
    assert.equal(namedHelper(no), undefined, no);
  }
});

test("paid words: what is no no", () => {
  for (const said of [
    "Fix the tests", "the page must say: no credit card needed", "the client must never call Claude in tests", "do not write a sonnet", "use opus", "Fix the checkout: customers must not pay twice", "Make the site stay free of errors",
    "Users can sign up for free and then buy credits", "add a free trial", "don't stop until the tests pass", "Without the tests I cannot merge", "The price is $0.50", "no", "You could not fix it before", "Remove the call: the tests must not call Claude", "Write a page that says: pay nothing until March", "stop the server", "never commit to main",
  ]) assert.equal(declinesHelp(said), false, said);
});
