// Which fields on a page still wait for an answer (ADR-0475).
import assert from "node:assert/strict";
import { test } from "node:test";
import { inView, leaves } from "../../src/dive/answers.ts";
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
  assert.deepEqual(inView([f("Edit", "Address and search bar", false), f("Edit", "Answer 1", false), f("Edit", "Answer 2", true), f("CheckBox", "Remember me", false), f("Button", "Submit")]), { fields: 2, open: [1] });
  assert.deepEqual(inView([f("Button", "Next"), f("Edit", "unknown")]), { fields: 0, open: [] }, "what cannot be told is not counted");
  assert.equal(leaves({ do: "scroll", amount: -4 } as never), false, "up is free");
  assert.equal(leaves({ do: "click", target: "Submit test" } as never), true);
});
