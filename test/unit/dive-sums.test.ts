// A question that is nothing but a sum is calculated by IMPEX itself (E-3007). No model, no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { numberOf, sumIn, sumPick, sumWritten } from "../../src/dive/sums.ts";

test("a question that is a sum and nothing else is calculated exactly, and the one choice with that number is named (E-3007)", () => {
  // The two sums Google's live model had wrong in a real run (2027-01-01), as the page words them.
  assert.equal(sumPick("32. 10 x 20 =", ["a. 10", "b. 30", "c. 200", "d. 2,000"])?.says, "c. 200");
  assert.deepEqual(sumPick("36. 859 x 24 =", ["a. 20,016", "b. 20,616", "c. 26,016", "d. 26,610"]), { says: "b. 20,616", why: "calculated by IMPEX itself, exactly: 859 x 24 = 20616" });
  for (const [asked, choices, says] of [
    ["6. 67 + 54 + 72 + 95 =", ["a. 288", "b. 289", "c. 298", "d. 286"], "a. 288"],
    ["7. 354 - 78 + 3 - 27 =", ["a. 242", "b. 252", "c. 257", "d. 262"], "b. 252"],
    ["Multiplication 21. 6 x 5 =", ["a. 24", "b. 30", "c. 32", "d. 35"], "b. 30"],
    ["27. 11 x 2", ["a. 9", "b. 13", "c. 22", "d. 23"], "c. 22"], // no equals sign
    ["28. 3 x 0 =", ["a. 0", "b. 1", "c. 3", "d. -3"], "a. 0"],
    ["38. 99,000 x 1 =", ["a. 99,001", "b. 99,100", "c. 99,000", "d. 99,899"], "c. 99,000"],
    ["Division 43. 15 / 5 =", ["a. 20", "b. 10", "c. 5", "d. 3"], "d. 3"],
    ["2 + 3 × 4 = ?", ["14", "20", "24"], "14"], // times before plus
    ["(2 + 3) × 4 = ___", ["(A) 14", "(B) 20", "(C) 24"], "(B) 20"],
    ["Question 5: 12 ÷ 4", ["1) 2", "2) 3", "3) 4"], "2) 3"],
    ["3 − 5 =", ["2", "−2", "8"], "−2"],
    ["0.1 + 0.2 =", ["0.3", "0.12", "3"], "0.3"],
    ["1/2 + 1/4 =", ["a. 3/4", "b. 2/6", "c. 1/8"], "a. 3/4"],
    ["3 / 2 =", ["1 1/2", "2/3", "1"], "1 1/2"],
    ["1,200 + 1,300 =", ["2,500", "25,000", "2,600"], "2,500"],
  ] as const) assert.equal(sumPick(asked, choices)?.says, says, asked);
});

test("more or less than a sum is left to the models: no answer is calculated (E-3007)", () => {
  const four = ["a. 3", "b. 3.4", "c. 2", "d. 37"];
  for (const asked of [
    "What is the remainder of 17 / 5", "17 / 5", // "17 / 5" alone: 3.4 is there, but see the next lines for what has no such choice
    "Round to the nearest ten: 14 + 23 =", "Estimate 12. 14 + 23 =", "Round each answer 12. 14 + 23 =", "Remainder 4. 17 / 5 =",
    "Tom has 14 apples and gets 23. 14 + 23 =", "x + 5 = 12", "2x + 5 =", "5 + _ = 13", "5 + 3 = 8", "12 = 5 + ?", "21 6 x 5 =", "14 + 23 = 37 True or false?",
    "7 / 0 =", "12/25/2024", "3:30 + 0:45 =", "1,5 + 2 =", "3. 5 + 2. =", "17", "12.", "", "44. Which is largest?", "15% of 240 =", "2^3 =",
    "A long heading of many words here 3. 14 + 23 =",
  ]) {
    const got = sumPick(asked, four);
    if (asked === "17 / 5") assert.equal(got?.says, "b. 3.4"); else assert.equal(got, undefined, asked);
  }
  // The number is not among the choices, or stands there twice: nothing is named.
  assert.equal(sumPick("14 + 23 =", ["a. 40", "b. 30", "c. 36"]), undefined);
  assert.equal(sumPick("1 / 2 =", ["0.5", "1/2", "2"]), undefined);
  assert.equal(sumPick("14 + 23 =", ["37"]), undefined, "one choice is no choice");
  assert.equal(sumPick("17 / 5 =", ["3 R2", "3", "4"]), undefined, "a division with a remainder is not a number here");
  // A date, a phone number: whatever they come to is no choice.
  assert.equal(sumPick("555-1234", ["a. 555", "b. 1234"]), undefined);
});

test("a choice is a number only when it is nothing else, and a field gets whole numbers only (E-3007)", () => {
  assert.deepEqual(["a. 1,404", "d. -3", "(B) 12", "C: 0.5", "2) 7", "3/4", "- 1 1/2", "+5", ".5"].map(numberOf), [1404, -3, 12, 0.5, 7, 0.75, -1.5, 5, 0.5]);
  assert.deepEqual(["d. Cannot divide by zero", "3 R2", "12 apples", "1. 13", "1,40", "$5", "5%", "1/0", ""].map(numberOf), [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual(sumWritten("4. 19 - 8 - 3 ="), { says: "8", why: "calculated by IMPEX itself, exactly: 19 - 8 - 3 = 8" });
  assert.equal(sumWritten("99,000 x 12 =")?.says, "1188000");
  assert.equal(sumWritten("1/2 + 1/4 ="), undefined, "0.75 or 3/4: not known how the page wants it");
  assert.equal(sumWritten("What is 19 - 8?"), undefined);
  // A field has no choices that could contradict: only a label that ends like a sum waiting for its answer counts (review).
  for (const label of ["555-123-4567", "2026-01-01", "1-10", "19 - 8", "12/25/2024", "3 x 4"]) assert.equal(sumWritten(label), undefined, label);
  assert.deepEqual(["19 - 8 =", "3 x 4 = ?", "3 x 4 = ___", "12. 3 x 4 ="].map((x) => sumWritten(x)?.says), ["11", "12", "12", "12"]);
  assert.deepEqual(sumIn("Division 41. 2 / 1 ="), { reads: "2 / 1", sum: "2 / 1" });
});
