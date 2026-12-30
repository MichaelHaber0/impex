// Where a click goes (ADR-0484): the control that is named, by the window's own list or by the words on the screen.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { cutOff, found, inLine, inWindow, inWords, questionsOf, safePoint, sameName, sameOfMany, whereNow } from "../../src/dive/aim.ts";

const c = (name: string, x: number, y: number, o: object = {}) => ({ name, x, y, on: true, type: "RadioButton", ...o });

test("by its exact name: signs and capitals count, two as close decide nothing", () => {
  assert.equal(inWindow([c("2", 100, 100), c("-2", 100, 130)], "\u22122", { x: 100, y: 100 })?.y, 130);
  assert.equal(inWindow([c("mA", 100, 300), c("MA", 100, 330)], "MA", { x: 100, y: 313 })?.name, "MA");
  assert.equal(inWindow([c("True", 100, 100), c("True", 100, 140)], "True", { x: 100, y: 120 }), undefined);
  assert.equal(inWindow([c("A. 21", 100, 100)], "21", { x: 100, y: 120 })?.y, 100);
  assert.equal(inWindow([c("A. 5", 100, 100)], "B. 5", { x: 100, y: 120 }), undefined);
  assert.equal(inWindow([c("21", 100, 100, { on: false })], "21", { x: 100, y: 120 }), undefined);
  assert.ok(sameName("Submit test", "the \u201cSubmit test\u201d button") && !sameName("Save as", "Save"));
});

test("an answer that stands under many questions is never taken from the question beside it", () => {
  assert.equal(inWindow([c("True", 100, 300), c("False", 100, 340)], "True", { x: 100, y: 370 }), undefined);
  assert.equal(inWindow([c("Paris", 100, 300), c("Rome", 100, 340)], "Paris", { x: 100, y: 370 })?.y, 300, "there is only one Paris");
  assert.equal(inWindow([c("True", 100, 300, { w: 80, h: 24 }), c("True", 100, 340, { w: 80, h: 24 })], "True", { x: 130, y: 335 })?.y, 340, "it lies on this one");
});

test("the place is well inside: the middle, and of something large where it was meant", () => {
  assert.deepEqual(safePoint(c("a", 50, 50, { w: 40, h: 20 }), { x: 69, y: 59 }), { x: 50, y: 50 });
  assert.deepEqual(safePoint(c("a", 500, 500, { w: 800, h: 600 }), { x: 899, y: 300 }), { x: 888, y: 300 });
  assert.deepEqual(found(c("a", 50, 50, { w: 40, h: 20 }), { x: 0, y: 0 }).box, { x: 30, y: 40, w: 40, h: 20 });
});

test("a control of an older list is looked up anew: moved, or gone", () => {
  assert.equal((whereNow([c("Next", 5, 90, { id: "n" })], c("Next", 5, 10, { id: "n" })) as { y: number }).y, 90);
  assert.equal(whereNow([c("Back", 5, 10)], c("Next", 5, 10)), "gone");
  assert.equal(whereNow([c("Red", 5, 10, { id: "1" })], c("Rome", 5, 10, { id: "1" })), "gone", "the same field holds another answer now");
});

test("words that were read give the middle of their line", () => {
  assert.deepEqual(inWords([{ text: "Start lesson", x: 100, y: 200, w: 120, h: 20 }, { text: "Stop", x: 100, y: 230, w: 40, h: 20 }], "Start lesson", { x: 150, y: 235 })?.at, { x: 160, y: 210 });
  assert.equal(inWords([{ text: "Restart lesson", x: 100, y: 200, w: 120, h: 20 }], "Start lesson", { x: 150, y: 210 }), undefined);
});

test("the words over a group belong to it, and none of the group before", () => {
  const items = [c("1", 50, 100), c("2", 50, 130), c("1", 50, 300), c("2", 50, 330)], w = (name: string, x: number, y: number) => ({ name, type: "Text", x, y, on: true });
  assert.deepEqual(questionsOf(items, [[0, 1], [2, 3]], [w("What is 0 + 1?", 90, 60), w("2", 60, 130), w("What is", 60, 250), w("1 + 1?", 160, 250), w("Page 1 of 3", 90, 500)]), ["What is 0 + 1?", "What is 1 + 1?"]);
});

test("the preview says when what it shows is not the screen of now", () => {
  const { sightTrouble, sightOld } = createRequire(import.meta.url)("../../src/desktop/electron/dive/sight.js") as { sightTrouble(s: object): string; sightOld(a: number, b: number): boolean };
  assert.equal(sightTrouble({ eye: "live", ready: true }), "");
  for (const s of [{ eye: "off", ready: true }, { eye: "hidden", ready: true }, { eye: "lost", ready: true }, { eye: "live", ready: false }]) assert.ok(sightTrouble(s));
  assert.ok(sightOld(5, 9) && !sightOld(9, 5));
});

test("another control lies there: nothing far away with the short name is taken for it", () => {
  const b = (name: string, x: number, y: number) => c(name, x, y, { type: "Button", w: 100, h: 30 });
  assert.equal(inWindow([b("Delete draft", 800, 300), b("Delete", 800, 60)], "Delete", { x: 800, y: 300 }), undefined);
  assert.equal(inWindow([b("Delete", 800, 60)], "Delete", { x: 800, y: 320 }), undefined, "one that the window does not list");
  assert.equal(inWindow([b("Save", 300, 100), b("Save as", 405, 100)], "Save as", { x: 340, y: 100 })?.name, "Save as", "right beside it");
});

test("a question larger than the view is read down to its end, never up and down", () => {
  const screen = { x: 0, y: 0, w: 1920, h: 1000 }, hints: unknown[] = [];
  for (let top = 0, i = 0; i < 10; i++) {
    const items = Array.from({ length: 12 }, (_, k) => c(`c${k}`, 200, 200 + k * 130 - top, { pos: k + 1, size: 12 })).filter((x) => x.y > 0 && x.y < 1000);
    const a = cutOff(items, items.map((_x, k) => k), "Which?", true, screen, top >= 760);
    hints.push(a);
    if (a === undefined) break;
    top = Math.min(760, top + a * 100);
  }
  assert.deepEqual(hints, [4, 4, undefined]);
});

test("buttons with one name and no id: the same one only when all of them moved alike (E-2680)", () => {
  const rows = (ys: number[]) => ys.map((y) => c("Remove", 500, y));
  const first = rows([100, 130, 160, 190]);
  assert.equal(sameOfMany(first, rows([100, 130, 160]), first[2]!), "unsure", "a row went away: the nearest is another row");
  assert.equal((sameOfMany(first, rows([60, 90, 120, 150]), first[2]!) as { y: number }).y, 120, "all moved up alike");
  assert.equal(sameOfMany(first, rows([100, 130, 175, 190]), first[2]!), "unsure");
  assert.equal(sameOfMany([c("Next", 5, 10)], [c("Next", 5, 90)], c("Next", 5, 10)), undefined, "one alone is found by its name");
  assert.equal(sameOfMany(first, first, c("Remove", 500, 100, { id: "r" })), undefined, "an id says which");
});

test("a page that holds each choice twice, one copy out of sight: its questions are whole, and only the edge cuts one (E-2689)", () => {
  const screen = { x: 0, y: 0, w: 1920, h: 1000 }, four = (top: number) => ["a. 14", "b. 13", "c. 15", "d. 16"].map((n, k) => c(n, 82, top + k * 25, { pos: k + 1, size: 8 }));
  for (const top of [300, 620, 700]) assert.equal(cutOff(four(top), [0, 1, 2, 3], "1. 6 + 7 =", true, screen, false), undefined, `whole at ${top}`);
  assert.ok(cutOff(four(800), [0, 1, 2, 3], "1. 6 + 7 =", true, screen, false)! > 0, "at the lower edge the rest can still follow");
  assert.equal(cutOff(four(800), [0, 1, 2, 3], "1. 6 + 7 =", true, screen, true), undefined, "not at the end of the page");
});

test("a question's words are the lines right above its answers, not the page's introduction or the links beside it (E-2689)", () => {
  const w = (name: string, x: number, y: number, wide = 200) => ({ name, type: "Text", x, y, w: wide, h: 20, on: true });
  const items = ["a. 14", "b. 13"].map((n, k) => c(n, 82, 506 + k * 25));
  const page = [w("Whether you are studying for a school math exam, this test will help you.", 400, 250, 700), w("Related Links", 1300, 300), w("Basic Math Test Guide", 1300, 330), w("Addition and Subtraction", 180, 430), w("1. 6 + 7 =", 120, 470)];
  assert.deepEqual(questionsOf(items, [[0, 1]], page), ["Addition and Subtraction 1. 6 + 7 ="]);
  const long = [w("Read the text.", 150, 300), w("It was a dark night", 150, 330), w("and nobody came.", 150, 360), w("Who came?", 150, 400)];
  assert.deepEqual(questionsOf(["x", "y"].map((n, k) => c(n, 82, 440 + k * 25)), [[0, 1]], long), ["Read the text. It was a dark night and nobody came. Who came?"], "a text that belongs to it stays");
});

test("a word inside a line has its own place: the circle goes around it and not around its neighbour", () => {
  const word = (text: string, x: number) => ({ text, x, y: 200, w: text.length * 10, h: 20 });
  const line = { text: "The quick brown fox jumps", x: 100, y: 200, w: 250, h: 20, words: [word("The", 100), word("quick", 140), word("brown", 200), word("fox", 260), word("jumps", 300)] };
  assert.deepEqual(inLine([line], "brown", { x: 150, y: 210 })?.box, { x: 200, y: 200, w: 50, h: 20 }, "the model pointed at its neighbour");
  assert.deepEqual(inLine([line], "Brown fox.", { x: 0, y: 0 })?.box, { x: 200, y: 200, w: 90, h: 20 });
  // A reader that tells only lines: the place comes from the count of letters.
  const { words: _w, ...bare } = line, guess = inLine([bare], "brown", { x: 150, y: 210 })!;
  assert.ok(guess.at.x > 200 && guess.at.x < 250, String(guess.at.x));
  const twice = [line, { ...line, y: 400, words: line.words.map((w) => ({ ...w, y: 400 })) }];
  assert.equal(inLine(twice, "fox", { x: 270, y: 390 })?.at.y, 410, "of two the one that was pointed at");
  assert.equal(inLine([line], "cat", { x: 150, y: 210 }), undefined);
});
