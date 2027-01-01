// A question that is nothing but a sum is calculated by IMPEX itself (E-3007). No model, no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { exactPick, numberOf, sumIn, sumPick, sumWritten } from "../../src/dive/sums.ts";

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
    // Review of E-3010: headings in the plural turn a sum as well.
    "Opposites 5. 14 + 23 =", "Remainders 3. 17 / 5 =", "Roman Numerals 2. 14 + 23 =",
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

// ---------- questions in words that are exact all the same (E-3010) ----------
const abcd = (...c: string[]) => c.map((x, i) => `${"abcdefgh"[i]}. ${x}`);

test("the questions in words of a real practice test that need no model are calculated exactly (E-3010)", () => {
  // tests.com's math test as the page words it (2027-01-01). Question 77 went in wrong twice: Google's live model said 6.
  for (const [asked, choices, says] of [
    ["62. How many inches make 1 foot?", abcd("6", "8", "10", "12"), "d. 12"],
    ["63. How many feet in 1 mile?", abcd("4,280", "5,820", "5,280", "6,580"), "c. 5,280"],
    ["65. How many pints are in a quart?", abcd("1", "2", "3", "4"), "b. 2"],
    ["70. How many meters are there in 1 kilometer?", abcd("10", "100", "1,000", "10,000"), "c. 1,000"],
    ["71. What is the sum of 78 and 93?", abcd("171", "181", "161", "151"), "a. 171"],
    ["72. 21 days = 3 weeks", ["True", "False"], "True"],
    ["73. Reduce 12/15 to its lowest terms.", abcd("3/5", "4/5", "6/5", "8/5"), "b. 4/5"],
    ["74. 44.86 ______ 43.886.", abcd("<", ">"), "b. >"],
    ["75. .7 ________1.001.", abcd(">", "<"), "b. <"],
    ["76. Round off $12.982 to the nearest cent.", abcd("$12.98", "$12.99", "$13.00", "$12.97"), "a. $12.98"],
    ["77. How many hours are in 1/3 of a day?", abcd("2", "4", "6", "8"), "d. 8"],
    ["78. How many years are in a century?", abcd("10", "25", "50", "100"), "d. 100"],
    ["79. Round 578 to the nearest ten.", abcd("580", "579", "577", "570"), "a. 580"],
  ] as const) assert.equal(exactPick(asked, choices)?.says, says, asked);
  assert.deepEqual(exactPick("77. How many hours are in 1/3 of a day?", abcd("2", "4", "6", "8")), { says: "d. 8", why: "calculated by IMPEX itself, exactly: 1/3 of a day = 8 hours" });
  // The others of that test are a matter of reading, of a country's measures or of a story: the models go on as before.
  for (const [asked, choices] of [
    ["61. Which of the following is the correct number for 93 thousand, 16.", abcd("9,316", "93,016", "930,016", "9,003,016")],
    ["64. What digits represent the following number: sixty-eight million, five hundred two?", abcd("68,000,502", "68,500,002", "68,005,002", "68,000,052")],
    ["66. One billion is written 1,000,000,000,000.", ["True", "False"]],
    ["67. A liter of milk is less than a quart of milk.", ["True", "False"]],
    ["68. Identify which number represents the Arabic numeral XLVII.", abcd("62", "58", "47", "158")],
    ["69. How many teaspoons make up a tablespoon?", abcd("1", "2", "3", "4")],
    ["80. From Tom's house to Sally's house is 1.5 miles. On Monday, Tom rode his bike to and from Sally's house 5 times. How many miles did he ride his bike?", abcd("5", "7.5", "15", "20")],
  ] as const) assert.equal(exactPick(asked, choices), undefined, asked);
  // A plain sum is still a plain sum.
  assert.equal(exactPick("32. 10 x 20 =", abcd("10", "30", "200", "2,000"))?.says, "c. 200");
});

test("units are converted only where the measure is the same everywhere and the words are nothing else (E-3010)", () => {
  const pick = (asked: string, ...c: string[]) => exactPick(asked, c)?.says;
  assert.equal(pick("How many seconds are in 3 minutes?", "120", "180", "300"), "180");
  assert.equal(pick("How many minutes are there in half an hour?", "15", "30", "45"), "30");
  assert.equal(pick("How many minutes are in 2.5 hours?", "120", "150", "250"), "150");
  assert.equal(pick("How many hours are in 90 minutes?", "1", "1.5", "2"), "1.5");
  assert.equal(pick("How many days are in two weeks?", "7", "10", "14"), "14");
  assert.equal(pick("How many months are in 3 years?", "24", "36", "48"), "36");
  assert.equal(pick("How many inches are in 1 1/2 feet?", "12", "18", "24"), "18");
  assert.equal(pick("How many yards are in a mile?", "1,670", "1,760", "5,280"), "1,760");
  assert.equal(pick("How many ounces are in a pound?", "8", "12", "16"), "16");
  assert.equal(pick("How many grams equal 2 kilograms?", "200", "2,000", "20,000"), "2,000");
  assert.equal(pick("How many millilitres are in three quarters of a litre?", "250", "500", "750"), "750");
  assert.equal(pick("How many hours are in 1/3 of a day?", "6 hours", "8 hours", "12 hours"), "8 hours", "the unit asked for may stand behind the number");
  // A year has no fixed number of days or weeks, a month none of days; a pint has no fixed number of ounces, a cup and a spoon differ
  // by country; a ton too. Two kinds of measure have nothing to do with each other. None of these is answered here.
  for (const asked of ["How many days are in a year?", "How many weeks are in a year?", "How many days are in a month?", "How many ounces are in a pint?", "How many cups are in a quart?",
    "How many pounds are in a ton?", "How many meters are in a mile?", "How many feet are in a meter?", "How many teaspoons are in a tablespoon?", "How many days are in a leap year?",
    "How many hours are in a day and a half?", "How many hours are in 1/3 of a day on Mars?", "How many hours are in 1/0 of a day?", "How many quarters are in a dollar?", "How many hours are in a day",
    "Tom sleeps a third of each day. How many hours are in 1/3 of a day?", "How many hours are in a day? Not counting the night."]) {
    if (asked === "How many hours are in a day") assert.equal(pick(asked, "12", "24", "48"), "24", "the question mark may be missing");
    else assert.equal(pick(asked, "12", "24", "48", "8", "16", "365", "52", "30", "2", "3", "4", "100", "2000"), undefined, asked);
  }
  // The number is not among the choices, or twice: nothing is named.
  assert.equal(pick("How many hours are in 1/3 of a day?", "2", "4", "6"), undefined);
  assert.equal(pick("How many hours are in 1/3 of a day?", "8", "8.0", "6"), undefined);
});

test("a sum in words, a percentage and a part of a number are calculated; a story and an estimate are not (E-3010)", () => {
  const pick = (asked: string, ...c: string[]) => exactPick(asked, c)?.says;
  assert.equal(pick("What is the sum of 78 and 93?", "161", "171", "181"), "171");
  assert.equal(pick("Find the sum of 3, 4 and 5.", "11", "12", "60"), "12");
  assert.equal(pick("What is the product of 12 and 11?", "23", "121", "132"), "132");
  assert.equal(pick("What is the difference between 93 and 78?", "5", "15", "25"), "15");
  assert.equal(pick("What is the quotient of 84 and 7?", "11", "12", "77"), "12");
  assert.equal(pick("What is 1,200 plus 350?", "1,550", "1,650", "4,700"), "1,550");
  assert.equal(pick("What is 9 times 8?", "17", "72", "81"), "72");
  assert.equal(pick("What is 144 divided by 12?", "10", "12", "14"), "12");
  assert.equal(pick("What is 15% of 240?", "24", "36", "360"), "36");
  assert.equal(pick("What is 20 percent of 50?", "5", "10", "25"), "10");
  assert.equal(pick("What is 3/4 of 100?", "25", "34", "75"), "75");
  assert.equal(pick("What is half of 50?", "5", "25", "100"), "25");
  assert.equal(pick("What is the square root of 81?", "8", "9", "40.5"), "9");
  assert.equal(pick("What is 7 squared?", "14", "49", "77"), "49");
  for (const asked of ["What is the sum of 78 and 93, rounded to the nearest ten?", "Estimate the sum of 78 and 93.", "Estimation 4. What is the sum of 78 and 93?", "What is the difference between 78 and 93?",
    "Tom has 78 marbles. What is the sum of 78 and 93?", "What is the sum of my age and 93?", "What is the square root of 80?", "What is the quotient of 84 and 0?", "What is 15% of the class?",
    "What is the sum of 78 and 93 not?", "Which is the sum of 78 and 93 and 12 more?"]) assert.equal(pick(asked, "171", "170", "15", "9", "36", "12"), undefined, asked);
});

test("reducing a fraction, comparing two numbers, rounding and a statement with numbers are exact; a tie in rounding is left alone (E-3010)", () => {
  const pick = (asked: string, ...c: string[]) => exactPick(asked, c)?.says;
  assert.equal(pick("Reduce 12/15 to its lowest terms.", "3/5", "4/5", "8/10"), "4/5", "the same value not reduced is not it");
  assert.equal(pick("Simplify 18/6", "3", "6", "12"), "3");
  assert.equal(pick("Reduce 12/15 to its lowest terms.", "3/5", "8/10", "6/5"), undefined, "the reduced one is not offered");
  assert.equal(pick("Reduce 12/0 to its lowest terms.", "3/5", "4/5"), undefined);
  assert.equal(pick("0.5 ____ 1/2", "<", ">", "="), "=");
  assert.equal(pick("-3 ___ -5", "is less than", "is greater than"), "is greater than");
  assert.equal(pick("44.86 ______ 43.886.", "<", "maybe"), undefined, "a choice that is no comparison");
  assert.equal(pick("44.86 and 43.886.", "<", ">"), undefined);
  assert.equal(pick("Round 1,250.49 to the nearest hundred.", "1,200", "1,300", "1,250"), "1,300");
  assert.equal(pick("Round 3.14159 to the nearest hundredth", "3.1", "3.14", "3.142"), "3.14");
  assert.equal(pick("Round 7.5 to the nearest whole number.", "7", "8"), undefined, "exactly in the middle: the page's own rule decides");
  assert.equal(pick("Round 25 to the nearest ten.", "20", "30"), undefined);
  assert.equal(pick("Round 578 to the nearest ten and add 5.", "580", "585"), undefined);
  assert.equal(pick("Round each number to the nearest ten. 578", "580", "570"), undefined);
  assert.equal(pick("21 days = 4 weeks", "True", "False"), "False");
  assert.equal(pick("True or false: 3 feet = 1 yard", "a. True", "b. False"), "a. True");
  assert.equal(pick("7 + 5 = 12", "True", "False"), "True");
  assert.equal(pick("6 x 7 = 48", "True", "False"), "False");
  assert.equal(pick("21 days = 3 weeks", "Yes", "No"), undefined, "only True and False are read as what they say");
  assert.equal(pick("21 days = 3 weeks is false", "True", "False"), undefined);
  assert.equal(pick("7 days = 1 month", "True", "False"), undefined, "two kinds of measure");
  assert.equal(pick("x + 5 = 12", "True", "False"), undefined);
});

test("a heading over the question counts only where it changes what is asked, and 'minus' may go below zero (E-3010)", () => {
  const pick = (asked: string, ...c: string[]) => exactPick(asked, c)?.says;
  assert.equal(pick("True or False 72. 21 days = 3 weeks", "True", "False"), "True");
  assert.equal(pick("Rounding 79. Round 578 to the nearest ten.", "570", "580"), "580");
  assert.equal(pick("Measurement 77. How many hours are in 1/3 of a day?", "6", "8"), "8");
  // Review: a heading that turns a plain sum turns a question in words as well ("Rounding": the sum of 14 and 23 is asked as 40;
  // "Binary": 10 and 11 make 101). Under such a heading nothing is calculated, and the models go on as before.
  for (const [asked, ...c] of [
    ["Rounding 4. The sum of 14 and 23", "37", "40"], ["Rounding 4. 14 plus 23", "37", "40"], ["Nearest Ten 4. 14 plus 23", "37", "40"],
    ["Binary 3. The sum of 10 and 11", "21", "101"], ["Remainders 5. 17 divided by 5", "2", "3.4"], ["Opposites 5. The sum of 3 and 4", "7", "-7"],
    ["Roman Numerals 2. 5 plus 5", "X", "10"], ["Time 77. How many hours are in 1/3 of a day?", "6", "8"], ["Rounding 3. How many inches make 1 foot?", "10", "12"],
    ["Estimating 6. Reduce 12/15 to its lowest terms.", "4/5", "1"], ["Not true 72. 21 days = 3 weeks", "True", "False"],
  ] as const) assert.equal(exactPick(asked, c), undefined, asked);
  // Only the question that itself says "round ... to the nearest ..." stands under a heading about rounding, and under no other.
  assert.equal(pick("Nearest Ten 79. Round 578 to the nearest ten.", "570", "580"), "580");
  assert.equal(pick("Remainders 79. Round 578 to the nearest ten.", "570", "580"), undefined);
  assert.equal(pick("Which is not 72. 21 days = 3 weeks", "True", "False"), undefined);
  assert.equal(pick("Estimate 79. Round 578 to the nearest ten.", "570", "580"), undefined);
  assert.equal(pick("What is 78 minus 93?", "15", "-15"), "-15");
  assert.equal(pick("What is 10 divided by 4?", "2", "2.5", "3"), "2.5");
});
