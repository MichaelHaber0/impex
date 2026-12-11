#!/usr/bin/env node
// node bin/invoice.js order.json   (order.json: { "items": [...], "taxRate": 0.08 })
const fs = require("node:fs");
const { createInvoice } = require("../src/invoice.js");
const { formatCents } = require("../src/money.js");

const file = process.argv[2];
if (!file) {
  console.error("usage: invoice <order.json>");
  process.exit(2);
}
const order = JSON.parse(fs.readFileSync(file, "utf8"));
const inv = createInvoice(order.items, { taxRate: order.taxRate });
for (const l of inv.lines) console.log(`${l.qty} x ${l.description}  ${formatCents(l.lineCents)}`);
console.log(`Subtotal: ${formatCents(inv.subtotalCents)}`);
console.log(`Tax: ${formatCents(inv.taxCents)}`);
console.log(`Total: ${formatCents(inv.totalCents)}`);
