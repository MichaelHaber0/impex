import { test } from "node:test";
import assert from "node:assert/strict";
import { doubtsOf, pickOf, sayDoubts, toAsk } from "../../src/dive/second.ts";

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
  assert.match(toAsk(asked[0]!), /^16\. 13 - 3 - 2 - 1 \+ 6 =\nChoices:\n\[1\] a\. 10\n\[2\] b\. 11\n\[3\] c\. 12\n\[4\] d\. 13\nAnswer with the number/);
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
  // A long reason from a page's words is cut.
  assert.ok(doubtsOf([asked[0]!], `1. [4] ${"x".repeat(900)}`)[0]!.why.length <= 200);
});
