#!/usr/bin/env node
// node bin/invoice.js order.json   (order.json: { "items": [...], "taxRate": 0.08, "discountCode": "SAVE10" })
const fs = require("node:fs");
const { createInvoice } = require("../src/invoice.js");
const { formatCents } = require("../src/money.js");
const { DiscountError } = require("../src/discounts.js");

const file = process.argv[2];
if (!file) {
  console.error("usage: invoice <order.json>");
  process.exit(2);
}
const order = JSON.parse(fs.readFileSync(file, "utf8"));
let inv;
try {
  inv = createInvoice(order.items, { taxRate: order.taxRate, discountCode: order.discountCode });
} catch (e) {
  if (e instanceof DiscountError) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
for (const l of inv.lines) console.log(`${l.qty} x ${l.description}  ${formatCents(l.lineCents)}`);
console.log(`Subtotal: ${formatCents(inv.subtotalCents)}`);
if (inv.discountCents > 0) console.log(`Discount (${inv.discountCode}): -${formatCents(inv.discountCents)}`);
console.log(`Tax: ${formatCents(inv.taxCents)}`);
console.log(`Total: ${formatCents(inv.totalCents)}`);
