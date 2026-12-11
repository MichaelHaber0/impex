const test = require("node:test");
const assert = require("node:assert/strict");
const { toCents, fromCents, formatCents } = require("../src/money.js");

test("whole dollars", () => assert.equal(toCents(5), 500));
test("19.99 is 1999 cents", () => assert.equal(toCents(19.99), 1999));
test("fromCents", () => assert.equal(fromCents(1999), 19.99));
test("formatCents", () => {
  assert.equal(formatCents(1999), "$19.99");
  assert.equal(formatCents(-250), "-$2.50");
  assert.equal(formatCents(5), "$0.05");
});
