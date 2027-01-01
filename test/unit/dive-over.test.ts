import { test } from "node:test";
import assert from "node:assert/strict";
import { readOver } from "../../src/dive/over.ts";
import type { Listed } from "../../src/dive/hands.ts";

const text = (name: string): Listed => ({ name, type: "Text", x: 300, y: 100, on: true });
const button = (name: string, on = true): Listed => ({ name, type: "Button", x: 500, y: 300, on });
const link = (name: string): Listed => ({ name, type: "Hyperlink", x: 300, y: 300, on: true });
const page = (...items: Array<string | Listed>) => readOver(items.map((i) => (typeof i === "string" ? text(i) : i)));
const DONE = "Thank you for taking the test! Your Score is 2 out of 2 = 100%.";
const OVER = { over: true, proof: true, against: false, fields: false, asks: false, plainly: true };

test("what a page says after a hand-in: the real page with its score, word for word, is over, and its offer to take the test again is no question about the hand-in (E-3004)", () => {
  // tests.com after "Score My Practice Test" (read 2027-01-01): the score stands in two texts, and five seconds later the page asks
  // whether to retake. In a real run that question held IMPEX's own look back, and "done" came 133 s after the hand-in.
  const real = ["Thank you for taking the test! Your Score is", "80 out of 80 = 100%.", "Scroll to see correct answers,", link("Take the Test Again"), "and more.", "Addition and Subtraction: 20/20 = 100%", "Multiplication and Division: 20/20 = 100%", "Total Score: 80/80 100%", "Do you want to retake this Math Practice Test?"];
  assert.deepEqual(page(...real), OVER);
  // A score that is not perfect, and what such a page says besides.
  for (const says of ["You got 3 questions wrong.", "Correct answer: 8", "Score breakdown", "Your answer: b. 12", "See how you compare", "Share your result"]) assert.deepEqual(page("Thank you for taking the test! Your Score is", "77 out of 80 = 96%.", says), OVER, says);
});

test("what a page says after a hand-in: said plainly, said only in passing, or not said at all (E-3004)", () => {
  for (const says of [DONE, "Your score is 7 out of 10", "Final grade: 92%", "You scored 8 out of 10", "Thank you for completing the quiz", "Thanks for your submission", "Your response has been recorded.", "Your work has been turned in.", "Your answers were submitted", "Assignment successfully submitted",
    "Quiz submitted", "Test completed", "The quiz is now finished", "You have completed this assignment", "You've submitted your work"]) assert.deepEqual(page(says), OVER, says);
  // A side bar says "submitted", a page on its way to the next question says "recorded": enough together with the model's word, never for IMPEX alone.
  for (const says of ["Submitted", "Recently submitted assignments", "Answer recorded", "Thanks!", "Thank you", "Received", "Your score 8/10", "Score: 8", "Grade: B+", "Turned in"]) assert.deepEqual(page(says), { ...OVER, plainly: false }, says);
  // Nothing says that anything went in: what is missing proves nothing (review).
  for (const says of ["Math test", "Welcome back", "Practice tests for every grade", "", "Your results", "Your score", "Your score is a secret", "Your grade is below", "You got this!", "Score: see your teacher"]) assert.deepEqual(page(says), { over: false, proof: false, against: false, fields: false, asks: false, plainly: false }, says);
  assert.equal(readOver([]).over, false);
  // A score is proof only when it is given: a number right behind it, or a letter grade as it is written (review).
  for (const says of ["Your grade is B+", "Your grade: A", "Final mark: C-.", "Your result was F", "Your total score = 18/20", "Your test score is 8"]) assert.deepEqual(page(says), OVER, says);
  // The score can stand in pieces, as on the real page.
  assert.deepEqual(page("Your Score is", "8 out of 10"), OVER);
  // A button's or a link's name is no word of the page about the work.
  assert.equal(readOver([button("Thank you"), link("Your score")]).proof, false);
});

test("what a page says after a hand-in: it did not go in, it is still going, it is asked about first, or more of the work comes (E-3004)", () => {
  const not = (says: string | Listed) => { const p = page(DONE, says); assert.deepEqual([p.proof, p.against, p.over, p.plainly], [true, true, false, false], typeof says === "string" ? says : says.name); };
  // It did not go in, or not all of it.
  for (const says of ["Submission failed", "An error occurred", "Your answers could not be saved", "Not submitted", "Please answer all required questions", "Question 3 is required", "2 questions unanswered", "Your test is incomplete", "Please answer question 3", "Question 2 needs an answer", "You have 1 question left",
    "You must select an answer", "Answer all questions before submitting", "Not all questions were answered", "Your session has expired", "The request timed out", "You did not pass"]) not(says);
  // Nothing went in at all, or only a draft; the score waits for the hand-in; the page asks whether it was handed in (review).
  for (const says of ["No answers have been submitted.", "Nothing was submitted.", "None of your answers were recorded.", "Your answers were saved as a draft. Nothing has been turned in.", "Your assignment was received as a draft.", "Your score is hidden until you submit.",
    "Your score is available once you hand in the test.", "Sign in to submit your answers.", "Log in to see your result", "You never handed this in", "Not graded unless you submit", "Assignment submitted: 0 files", "Test submitted? Check your answers first.", "Turned in?"]) not(says);
  for (const says of ["No answers have been submitted.", "Nothing was submitted.", "Your score is hidden until you submit.", "Your score is available once you hand in the test.", "Your assignment was received as a draft.", "Test submitted? Check your answers first."]) assert.equal(page(says).over, false, says);
  // It is still going.
  for (const says of ["Submitting...", "Please wait", "One moment", "Saving your answers", "Loading", "Processing", "Uploading file"]) not(says);
  // It is asked about first.
  for (const says of ["Are you sure?", "Do you want to submit your answers now?", "Do you wish to finish the test?", "Would you like to continue to the next step?", "Would you like to submit?", "Once you submit, you cannot change your answers", "You will not be able to return"]) not(says);
  // More of the same work comes (review): a part or a section is named, there is a way on, something opens later, the page counts on.
  for (const says of ["Section 1 has been submitted.", "Take a break. Section 2 opens in 5 minutes.", "Part 2: Fractions", "Scroll down to continue with the word problems.", "Question 3 of 10", "Page 1/4", "The next question comes in 5 seconds", "Up next: Reading",
    "Section 2 starts in 2 minutes", "The writing part begins at 10:30", "3 more questions", "2 more to go", "Remaining: 4", "Unlocks after you finish this one", "Continue below",
    "Proceed to the essay.", "Stage 2: Word problems", "Module 2: Reading", "Exercise 2: Essay", "Level 3", "Unit 4: Decimals", "Lesson 5", "Now do the essay below.", "Keep going!", "The math test was submitted by 12 students. Your turn!",
    "The math test begins shortly", "The essay starts automatically", "The timer resumes soon", "The second half will begin after the bell", "Test 1 of 2", "Quiz 2/3", "Task 1 out of 4", "Module 1 of 6"]) not(says);
  for (const control of [link("Continue to Section 2: Reading comprehension and vocabulary practice"), button("Next", false), link("Part 2")]) not(control);
  // The offer to do it all once more tells of no more work, and neither does the count of the last one.
  for (const says of ["Do you want to retake this Math Practice Test?", "Do you want to see the answers?", "Would you like to review your answers?", "Question 10 of 10", "Take the Test Again", "Start over", "Retake this section", "and more.", "Test 2 of 2", "Scroll to see correct answers,",
    "All tests.com products are Risk Free. Start studying today.", "Your results will be available soon", "Module: Fractions", "Level: easy", "Math unit test", "Noted", "Nobody else sees this"]) assert.deepEqual(page(DONE, says), OVER, says);
  for (const control of [link("Take the Test Again"), button("Retake quiz"), link("Submit another response"), button("View score"), link("Home"), button("Print")]) assert.deepEqual(page(DONE, control), OVER, control.name);
});

test("what a page says after a hand-in: a field to answer in view, and a button that hands in, goes on, tries again or answers a box (E-3004)", () => {
  const radio: Listed = { name: "a. 4", type: "RadioButton", x: 100, y: 200, on: true, set: false }, edit: Listed = { name: "Your answer", type: "Edit", x: 300, y: 200, on: true, set: false };
  for (const field of [radio, edit]) { const p = page(DONE, field); assert.deepEqual([p.fields, p.over], [true, false], field.type); }
  for (const control of [button("Submit"), button("Submit", false), button("Finish"), button("Next"), button("Continue"), button("Try again"), button("Resubmit"), button("Yes"), button("OK"), button("Cancel"), link("Start new section"), link("Begin"), link("Go to question 5"), link("Quiz 2: questions 11 to 20")]) {
    const p = page(DONE, control);
    assert.deepEqual([p.proof, p.over], [true, false], control.name);
    assert.ok(p.asks || p.against, control.name);
  }
  // A button that answers a box counts only while it can be pressed; a search field and a switched-off checkbox are no fields of the work.
  assert.deepEqual(page(DONE, button("OK", false)), OVER);
  assert.deepEqual(page(DONE, { name: "Search", type: "Edit", x: 800, y: 20, on: true, set: false }, { name: "View Answers as You Go", type: "CheckBox", x: 100, y: 90, on: false, set: false }), OVER);
});
