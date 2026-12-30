// Which fields on a page still wait for an answer (ADR-0475).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSheet, inView, leaves } from "../../src/dive/answers.ts";
const radio = (x: number, y: number, set = false, name = "") => ({ name, type: "RadioButton", x, y, on: true, set });

test("answers under each other and beside each other are told apart into questions", () => {
  const under = [100, 130, 160, 190, 330, 360, 390, 420].map((y) => radio(50, y));
  assert.deepEqual(inView(under).open, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(inView(under.map((r, i) => ({ ...r, set: i === 2 }))).open, [4, 5, 6, 7], "the first is answered");
  const beside = [100, 200].flatMap((y) => [50, 150, 250, 350].map((x) => radio(x, y, y === 100 && x === 150)));
  assert.deepEqual(inView(beside).open, [4, 5, 6, 7]);
});

test("empty fields wait, the address bar and one lonely box do not", () => {
  const f = (type: string, name: string, set?: boolean) => ({ name, type, x: 1, y: 1, on: true, ...(set === undefined ? {} : { set }) });
  assert.deepEqual(inView([f("Edit", "Address and search bar", false), f("Edit", "Answer 1", false), f("Edit", "Answer 2", true), f("CheckBox", "Remember me", false), f("Button", "Submit")]), { fields: 2, open: [1], questions: [[1], [2]] });
  assert.deepEqual(inView([f("Button", "Next"), f("Edit", "unknown")]), { fields: 0, open: [], questions: [] }, "what cannot be told is not counted");
  assert.equal(leaves({ do: "scroll", amount: -4 } as never), false, "up is free");
  assert.equal(leaves({ do: "click", target: "Submit test" } as never), true);
});

test("the list of questions outlives scrolling: seen twice counts once, and an answer above the edge is still known", () => {
  const at = (ys: Array<[string, number, boolean?]>) => ys.map(([id, y, set]) => ({ ...radio(50, y, set ?? false), id }));
  const s = createSheet();
  s.see(at([["a1", 100, true], ["a2", 130], ["a3", 160], ["b1", 400], ["b2", 430], ["b3", 460]]));
  assert.deepEqual([s.found, s.answered, s.open()], [2, 1, [2]]);
  // Scrolled: of the first only its last two are left, and its chosen one is out of sight.
  const v = s.see(at([["a2", 10], ["a3", 40], ["b1", 280], ["b2", 310], ["b3", 340], ["c1", 580], ["c2", 610]]));
  assert.deepEqual([v.open, v.numbers, s.found, s.answered], [[2, 3, 4, 5, 6], [1, 2, 3], 3, 1]);
  s.see(at([["b1", 100], ["b2", 130, true], ["b3", 160], ["c1", 400, true], ["c2", 430]]));
  assert.deepEqual([s.found, s.answered, s.open()], [3, 3, []]);
  s.see(at([["b1", 100], ["b2", 130], ["b3", 160]]));
  assert.deepEqual(s.open(), [2], "an answer that was taken away again counts as none");
  const later = createSheet();
  later.start(JSON.parse(JSON.stringify(s.list)));
  later.see(at([["c2", 100], ["c3", 130]]));
  assert.deepEqual([later.found, later.open()], [3, [2]], "and it outlives a restart");
  const nameless = createSheet();
  assert.deepEqual([nameless.see([radio(50, 100), radio(50, 130)]).open, nameless.found], [[0, 1], 0], "without names for the fields only what is in view is known");
});
