const { toCents } = require("./money.js");
const { taxCents } = require("./tax.js");
const { applyDiscount } = require("./discounts.js");

/**
 * items: [{ description, unitPrice (dollars), qty }]
 * Returns { lines, subtotalCents, discountCode, discountCents, taxCents, totalCents }.
 */
function createInvoice(items, options = {}) {
  const { taxRate = 0, discountCode } = options;
  const lines = items.map((item) => {
    const unitCents = toCents(item.unitPrice);
    return { description: item.description, qty: item.qty, unitCents, lineCents: unitCents * item.qty };
  });
  const subtotalCents = lines.reduce((sum, l) => sum + l.lineCents, 0);
  const d = discountCode ? applyDiscount(subtotalCents, discountCode) : { code: null, discountCents: 0 };
  const taxable = subtotalCents - d.discountCents;
  const tax = taxCents(taxable, taxRate);
  return { lines, subtotalCents, discountCode: d.code, discountCents: d.discountCents, taxCents: tax, totalCents: taxable + tax };
}

module.exports = { createInvoice };
