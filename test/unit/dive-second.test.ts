import { test } from "node:test";
import assert from "node:assert/strict";
import { doubtsOf, pickOf, saidOf, sameWritten, sayDoubts, ticksOf, toAsk } from "../../src/dive/second.ts";

test("the second look reads which choice the slow model means, and only a clear other answer is a doubt (E-2804)", () => {
  const of = ["a. 10", "b. 11", "c. 12", "d. 13"];
  assert.equal(pickOf("[4] d. 13, because 13 - 3 - 2 - 1 + 6 = 13", of), 3);
  assert.equal(pickOf("[9] nothing", of), undefined, "a number that is no choice");
  assert.equal(pickOf("d. 13 (13 - 6 = 7, 7 + 6 = 13)", of), 3, "without the brackets: the one choice written whole");
  assert.equal(pickOf("the result is 113", of), undefined, "\"13\" inside another number is not the choice");
  assert.equal(pickOf("either b. 11 or c. 12", of), undefined, "two choices named: it cannot be told");
  assert.equal(pickOf("3/4", ["1/4", "2/3", "3/5", "3/4"]), 3);
  assert.equal(pickOf("x = 5", ["x = 3", "x = 5", "x = 55"]), 1);
  assert.equal(pickOf("20,616", ["a. 20,016", "20,616", "26,016"]), 1);
  assert.equal(pickOf("False: 7 / 0 is not defined", ["True", "False"]), 1);

  const asked = [
    { asked: "16. 13 - 3 - 2 - 1 + 6 =", choices: of, chosen: "b. 11" },
    { asked: "17. 56 - 37 =", choices: ["a. 17", "b. 18", "c. 19", "d. 20"], chosen: "c. 19" },
    { asked: "36. 859 x 24 =", choices: ["a. 20,016", "b. 20,616", "c. 26,016", "d. 26,610"], chosen: "a. 20,016" },
  ];
  assert.match(toAsk(asked[0]!), /^16\. 13 - 3 - 2 - 1 \+ 6 =\nChoices:\n\[1\] a\. 10\n\[2\] b\. 11\n\[3\] c\. 12\n\[4\] d\. 13\nAnswer with the number of the right choice in square brackets, then its text and, for a calculation, the check that proves it\. If only the person who is asked can know the answer \(their name, their data, their opinion\), answer \[\?\]\. Begin the line with your answer to this one with ITEM1:$/);
  assert.doesNotMatch(toAsk(asked[0]!), /chosen/i);
  const text = "Working:\n1. 13 - 3 = 10, 10 - 2 = 8\n\n1. [4] d. 13, because 13 - 3 - 2 - 1 + 6 = 13\n2. [3] c. 19 (56 - 37 = 19)\n**3.** unreadable\n3) [2] b. 20,616: 859 x 24 = 20,616\n7. [1] no such question";
  const d = doubtsOf(asked, text);
  assert.deepEqual(d.map((x) => [x.n, x.chosen, x.says]), [[0, "b. 11", "d. 13"], [2, "a. 20,016", "b. 20,616"]]);
  assert.match(d[0]!.why, /^d\. 13, because/);
  assert.deepEqual(doubtsOf(asked, ""), []);
  assert.deepEqual(doubtsOf(asked, "1. I cannot read it\n2. maybe 18 or 19"), []);
  const say = sayDoubts(d);
  assert.match(say, /\(2\)\. It is only to read and it can be wrong too/);
  assert.match(say, /"16\. 13 - 3 - 2 - 1 \+ 6 =": chosen "b\. 11", the check says "d\. 13"/);
  // As a real model wrote it on 2026-12-31: the working under the question's number, the answer in brackets on a line of its own.
  const tom = [{ asked: "79. Round 578 to the nearest ten.", choices: ["a. 580", "b. 579", "c. 577"], chosen: "a. 580" }, { asked: "80. How many miles did he ride his bike?", choices: ["a. 5", "b. 7.5", "c. 15", "d. 20"], chosen: "d. 20" }];
  assert.deepEqual(doubtsOf(tom, "1. To round 578 to the nearest ten, look at the ones digit (8). 578 becomes 580.\n[1] a. 580\n\n2. The distance one way is 1.5 miles. Total distance = 5 * 3 = 15 miles.\n[3] c. 15").map((x) => [x.n, x.says]), [[1, "c. 15"]]);
  // One question alone, answered without its number; a second thought further down counts.
  assert.deepEqual(doubtsOf([asked[2]!], "[1] a. 20,016\nWait, let me re-calculate.\nChoice [2] is \"b. 20,616\".\nI will output:\n1. [2] b. 20,616").map((x) => x.says), ["b. 20,616"]);
  assert.deepEqual(doubtsOf(asked, "[4] d. 13"), [], "several questions and no number: it cannot be told which one is meant");
  assert.deepEqual(doubtsOf(asked, "9. nothing\n[4] d. 13"), [], "under a number that is no question");
  // Each question has a name no page uses, and the answers are read by it (E-3005). A real slow model answered three questions that the
  // page itself numbers 1, 3 and 2 by the page's numbers: "3 87" was the second of the request, not the third.
  assert.match(toAsk(asked[1]!, 1), /ITEM2:$/);
  const mixed = [{ asked: "Question 1. Type the answer: 859 × 24", choices: [], chosen: "20616", written: true }, { asked: "Question 3. Type the answer: 73 - 22 + 48 - 12", choices: [], chosen: "85", written: true }, { asked: "Question 2. Which of these numbers are prime? Select all that apply.", choices: ["91", "97", "51", "89"], chosen: "97", many: true }];
  assert.deepEqual(doubtsOf(mixed, "ITEM1: [20616]\nITEM2: [87] since 51 + 36 = 87\nITEM3: [2] [4]").map((x) => [x.n, x.says]), [[1, "87"], [2, "97\n89"]]);
  assert.deepEqual(doubtsOf(mixed, "1. **ITEM1:** 20616 Multiplication gives 20616.\n2. ITEM 2 - 87 Basic arithmetic gives 87.\n3. ITEM3: [2][4] 97 and 89").map((x) => [x.n, x.says]), [[1, "87"], [2, "97\n89"]], "with its own number before the name, and without brackets around what to write");
  assert.deepEqual(doubtsOf(mixed, "ITEM2: 51 + 36\n= 87\n[87]\nITEM9: [1]").map((x) => [x.n, x.says]), [[1, "87"]], "the answer under its working; a name that is no question");
  // Without the names: the page's own numbers and the places in the request say different things here, so nothing is read.
  assert.deepEqual(doubtsOf(mixed, "1. [20616]\n3. [87]\n2. [2][4]"), []);
  assert.deepEqual(doubtsOf(mixed, "1. [20616]\n2. [87]\n3. [2][4]"), []);
  // The page's numbers alone fit: read by them, also without a dot before the bracket.
  const later = [{ asked: "Question 10. Type the answer: 354 - 78 + 3 - 27", choices: [], chosen: "250", written: true }, { asked: "Question 11. What is the remainder when 1,000 is divided by 7?", choices: [], chosen: "6", written: true }, { asked: "Question 9. Which of these fractions are greater than 1/2?", choices: ["3/7", "5/9", "4/7", "7/15"], chosen: "5/9", many: true }];
  assert.deepEqual(doubtsOf(later, "10 [252] (354-78+3-27=252)  \n11 [6] (1000 mod 7=6)  \n9 [2][3] (5/9 and 4/7 > 1/2)").map((x) => [x.n, x.says]), [[0, "252"], [2, "5/9\n4/7"]]);
  // The places alone fit: as before.
  assert.deepEqual(doubtsOf(later, "1. [252]\n2. [6]\n3. [2] [3]").map((x) => [x.n, x.says]), [[0, "252"], [2, "5/9\n4/7"]]);
  assert.deepEqual(saidOf(later, "ITEM1: [?]\nITEM2: unknown\nITEM3: none of them").map((x) => x?.says), [undefined, undefined, undefined], "what it cannot tell is no answer");
  // Boxes nobody ticked yet.
  assert.match(sayDoubts([{ n: 0, asked: "Which are prime?", chosen: "", says: "97\n89", why: "", many: true }]), /"Which are prime\?": nothing is ticked, the check says "97", "89"/);
  // A long reason from a page's words is cut.
  assert.ok(doubtsOf([asked[0]!], `1. [4] ${"x".repeat(900)}`)[0]!.why.length <= 200);
});

test("the second look reads written answers and ticked boxes, and doubts only what it can tell apart (E-3001)", () => {
  // Written: numbers as numbers, words without case and articles; a number against a word cannot be told.
  assert.equal(sameWritten("20,616", "20616"), true);
  assert.equal(sameWritten("20016", "20616"), false);
  assert.equal(sameWritten("$783.00", "783"), true);
  assert.equal(sameWritten("9000 seconds", "9,000"), true);
  assert.equal(sameWritten("-4", "−4"), true);
  assert.equal(sameWritten("6", "six"), undefined);
  assert.equal(sameWritten("Canberra", "canberra."), true);
  assert.equal(sameWritten("the city of Canberra", "Canberra"), true);
  assert.equal(sameWritten("Sydney", "Canberra"), false);
  assert.equal(sameWritten("Na", "K"), false);
  assert.equal(sameWritten("because the ferry could not keep up with the workers", "the ferry was too slow"), undefined, "a longer text is not compared");
  assert.equal(sameWritten("1,5", "15"), undefined, "a comma before fewer than three digits can be a decimal sign: not told apart");
  // Boxes: every number in brackets counts, in the order of the choices.
  const of = ["91", "97", "51", "89"];
  assert.equal(ticksOf("[4] and [2]: 97 and 89 are prime", of), "97\n89");
  assert.equal(ticksOf("97 and 89", of), undefined);
  assert.equal(ticksOf("[2] [7]", of), undefined, "a number that is no choice");
  const asked = [
    { asked: "1. Type the answer: 859 × 24", choices: [], chosen: "20016", written: true },
    { asked: "2. Which of these numbers are prime? Select all that apply.", choices: of, chosen: "91\n97", many: true },
    { asked: "3. Type the capital of Australia.", choices: [], chosen: "Canberra", written: true },
    { asked: "4. Which of these can be divided by 7?", choices: ["161", "163", "203", "211"], chosen: "161\n203", many: true },
    { asked: "5. How many sides does a hexagon have?", choices: [], chosen: "six", written: true },
  ];
  assert.match(toAsk(asked[0]!), /^1\. Type the answer: 859 × 24\nThere are no choices\. Give the answer alone in square brackets/);
  assert.match(toAsk(asked[1]!), /Choices:\n\[1\] 91\n\[2\] 97\n\[3\] 51\n\[4\] 89\nSeveral can be right\. Answer with the numbers of all right choices, each in square brackets\. If only the person who is asked can know the answer \(their name, their data, their opinion\), answer \[\?\]\. Begin the line with your answer to this one with ITEM1:$/);
  assert.doesNotMatch(asked.map(toAsk).join("\n"), /20016|Canberra|six/, "what was answered is not told");
  const d = doubtsOf(asked, "1. [20616] 859 × 24 = 20,616\n2. [2] [4]\n3. [Canberra]\n4. [3] [1] 161 = 7 × 23, 203 = 7 × 29\n5. [6]");
  assert.deepEqual(d.map((x) => [x.n, x.chosen, x.says, x.written ?? false, x.many ?? false]), [[0, "20016", "20616", true, false], [1, "91\n97", "97\n89", false, true]]);
  // Without brackets only a number at the very start of a written answer counts (E-3005); words and ticks are not guessed.
  assert.deepEqual(doubtsOf(asked, "1. 20616\n2. 97 and 89\n3. no idea").map((x) => [x.n, x.says]), [[0, "20616"]]);
  assert.deepEqual(doubtsOf(asked, "1. about 20616 or so\n2. 97 and 89\n3. no idea"), [], "without brackets nothing else is told apart");
  const say = sayDoubts(d);
  assert.match(say, /"1\. Type the answer: 859 × 24": written "20016", the check says "20616" \(859 × 24 = 20,616\)/);
  assert.match(say, /Select all that apply\.": ticked "91", "97", the check says "97", "89"/);
  assert.match(say, /tick what is missing and take away a wrong tick; write a written answer anew in place of the old one/);
});
