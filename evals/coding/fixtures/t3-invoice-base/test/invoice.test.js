const test = require("node:test");
const assert = require("node:assert/strict");
const { createInvoice } = require("../src/invoice.js");
const { taxCents } = require("../src/tax.js");

test("tax rounds to the nearest cent", () => {
  assert.equal(taxCents(1000, 0.0825), 83);
  assert.equal(taxCents(1000, 0), 0);
});

test("three items at 19.99", () => {
  const inv = createInvoice([{ description: "Widget", unitPrice: 19.99, qty: 3 }], { taxRate: 0.1 });
  assert.equal(inv.subtotalCents, 5997);
  assert.equal(inv.taxCents, 600);
  assert.equal(inv.totalCents, 6597);
});

test("no tax by default", () => {
  const inv = createInvoice([{ description: "Pen", unitPrice: 2, qty: 5 }]);
  assert.equal(inv.totalCents, 1000);
});
