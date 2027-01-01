// Which fields on a page still wait for an answer (ADR-0475).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSheet, inView, leaves } from "../../src/dive/answers.ts";
const radio = (x: number, y: number, set = false, name = "") => ({ name, type: "RadioButton", x, y, on: true, set });
/** As a browser lists them: `sizes` answers per question, 30 apart, the questions no further from each other than the answers. */
const told = (sizes: number[], set: Record<number, number> = {}, from = "") => sizes.flatMap((size, q) => Array.from({ length: size }, (_, a) => ({ q, a, size }))).map(({ q, a, size }, i) => ({ ...radio(50, 100 + i * 30, set[q] === a, "abcd"[a]), pos: a + 1, size, id: `${from}${q}.${a}` }));

test("answers under each other and beside each other are told apart into questions", () => {
  const under = [100, 130, 160, 190, 330, 360, 390, 420].map((y) => radio(50, y));
  assert.deepEqual(inView(under).maybe, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(inView(under).open, [], "distances alone are never a fact");
  assert.deepEqual(inView(under.map((r, i) => ({ ...r, set: i === 2 }))).maybe, [4, 5, 6, 7], "the first is answered");
  const beside = [100, 200].flatMap((y) => [50, 150, 250, 350].map((x) => radio(x, y, y === 100 && x === 150)));
  assert.deepEqual(inView(beside).maybe, [4, 5, 6, 7]);
});

test("what the computer says belongs together counts more than the distances", () => {
  const close = told([2, 2, 2], { 0: 0 });
  assert.deepEqual([inView(close).open, inView(close).questions.length], [[2, 3, 4, 5], 3], "true and false questions right under each other");
  // The second answer takes two lines: 30, 52, 30.
  const wraps = told([4], { 0: 0 }).map((r, i) => ({ ...r, y: [100, 130, 182, 212][i]! }));
  assert.deepEqual([inView(wraps).open, inView(wraps).maybe, inView(wraps).questions.length], [[], [], 1]);
  const { open, maybe, unsure } = inView(wraps.map(({ pos: _p, size: _s, ...r }) => r));
  assert.deepEqual([open, unsure], [[], true], `only a guess: ${maybe}`);
  assert.deepEqual(inView(told([4, 4]).slice(3)).questions, [[0], [1, 2, 3, 4]], "one cut by the edge");
  assert.deepEqual(inView(told([1, 1])).open, [], "1 of 1: the page does not say");
});

test("an answer or a question with the word message, note or search in it is one like any other", () => {
  const names = ["The message", "A whole note", "Binary search", "The Gettysburg Address"];
  for (let set = 0; set < 4; set++) assert.deepEqual(inView(told([4], { 0: set }).map((r, i) => ({ ...r, name: names[i]! }))).open, [], names[set]);
  const empty = (name: string) => inView([{ name, type: "Edit", x: 1, y: 1, on: true, set: false }]).open.length;
  for (const q of ["What is the message of the poem?", "Name the note on the second line", "Address used in the letter", "Binary search runs in O of", "Which e-mail is polite?"]) assert.equal(empty(q), 1, q);
  for (const l of ["Message", "Type a message...", "Comments (optional)", "Search", "Search Google or type a URL", "Email address", "Add a comment", "Leave feedback here", "Send a message to everyone", "Notes:"]) assert.equal(empty(l), 0, l);
});

test("answers without a group, told as one set over the whole page, are only a guess", () => {
  const page = told([8], { 0: 0 }).map((r, i) => ({ ...r, name: `answer ${i}`, y: 100 + i * 30 + (i > 3 ? 60 : 0) }));
  assert.deepEqual([inView(page).open, inView(page).maybe, inView(page).questions], [[], [4, 5, 6, 7], []]);
  assert.deepEqual(inView(told([4], { 0: 0 }).map((r, i) => ({ ...r, name: i % 2 ? "False" : "True" }))).questions, [], "true and false twice");
});

test("a page that is drawn anew after an answer does not count its questions twice, the next page does", () => {
  const s = createSheet();
  s.see(told([2, 2, 2]));
  s.see(told([2, 2, 2], { 0: 1 }, "x"));
  s.see(told([2, 2, 2], { 0: 1, 1: 0, 2: 0 }, "y"));
  assert.deepEqual([s.found, s.open()], [3, []]);
  s.scrolled();
  s.see(told([2, 2, 2], {}, "z"));
  assert.deepEqual([s.found, s.open()], [6, [4, 5, 6]]);
});

test("empty fields wait, the address bar and one lonely box do not", () => {
  const f = (type: string, name: string, set?: boolean) => ({ name, type, x: 1, y: 1, on: true, ...(set === undefined ? {} : { set }) });
  assert.deepEqual(inView([f("Edit", "Address and search bar", false), f("Edit", "Answer 1", false), f("Edit", "Answer 2", true), f("CheckBox", "Remember me", false), f("Button", "Submit")]), { fields: 2, open: [1], maybe: [], unsure: false, questions: [[1], [2]] });
  assert.deepEqual(inView([f("Button", "Next"), f("Edit", "unknown")]), { fields: 0, open: [], maybe: [], unsure: false, questions: [] }, "what cannot be told is not counted");
  assert.deepEqual(inView([f("Edit", "Comments (optional)", false), f("Edit", "Type a message", false), f("Edit", "", false)]).open, [], "what needs no answer, or has no name");
  for (const target of ["Continue", "Save and continue", "Check answer", "Check my answers"]) assert.equal(leaves({ do: "click", target } as never), true, target);
  assert.equal(leaves({ do: "scroll", amount: -4 } as never), false, "up is free");
  assert.equal(leaves({ do: "click", target: "Submit test" } as never), true);
  // The button of a real practice test (tests.com, 2026-12-31): pressing it is handing in, not an answer (E-3002).
  for (const target of ["Score My Practice Test", "Grade my quiz", "Score the test"]) assert.equal(leaves({ do: "click", target } as never), true, target);
  for (const target of ["Score", "My score is 7", "Mark as read", "Grade 5"]) assert.equal(leaves({ do: "click", target } as never), false, target);
});

test("the list of questions outlives scrolling: seen twice counts once, and an answer above the edge is still known", () => {
  const at = (ys: Array<[string, number, boolean?]>) => ys.map(([id, y, set]) => ({ ...radio(50, y, set ?? false), id, pos: Number(id[1]), size: 3 }));
  const s = createSheet();
  s.see(at([["a1", 100, true], ["a2", 130], ["a3", 160], ["b1", 400], ["b2", 430], ["b3", 460]]));
  assert.deepEqual([s.found, s.answered, s.open()], [2, 1, [2]]);
  // Scrolled: of the first only its last two are left, and its chosen one is out of sight.
  const v = s.see(at([["a2", 10], ["a3", 40], ["b1", 280], ["b2", 310], ["b3", 340], ["c1", 580], ["c2", 610]]));
  assert.deepEqual([v.open, s.found, s.answered], [[2, 3, 4, 5, 6], 3, 1]);
  s.see(at([["b1", 100], ["b2", 130, true], ["b3", 160], ["c1", 400, true], ["c2", 430]]));
  assert.deepEqual([s.found, s.answered, s.open()], [3, 3, []]);
  s.see(at([["b1", 100], ["b2", 130], ["b3", 160]]));
  assert.deepEqual(s.open(), [2], "an answer that was taken away again counts as none");
  const later = createSheet();
  later.start(JSON.parse(JSON.stringify(s.list)));
  later.see(at([["c2", 100], ["c3", 130]]));
  assert.deepEqual([later.found, later.open()], [3, [2]], "and it outlives a restart");
  const nameless = createSheet();
  assert.deepEqual([nameless.see([radio(50, 100), radio(50, 130)].map((r, i) => ({ ...r, pos: i + 1, size: 2 }))).open, nameless.found], [[0, 1], 0], "without names for the fields only what is in view is known");
});

test("each choice twice on the page, one copy out of sight: four in view of eight are one question (E-2689)", () => {
  const page = [0, 1, 2].flatMap((q) => [0, 1, 2, 3].map((a) => ({ ...radio(82, 500 + q * 210 + a * 25, false, `${"abcd"[a]}. ${q * 4 + a}`), pos: a + 1, size: 8, id: `q${q}${a}` })));
  const v = inView(page);
  assert.deepEqual([v.questions.length, v.open.length, v.maybe, v.unsure], [3, 12, [], false]);
  const edge = inView([{ ...radio(82, 13, false, "d. 205"), pos: 4, size: 8, id: "p3" }, ...page, { ...radio(82, 991, false, "a. 17"), pos: 1, size: 8, id: "n0" }]);
  assert.deepEqual([edge.questions.length, edge.maybe, edge.unsure], [3, [], false], "one left over at each edge says nothing and holds no scroll back");
});
