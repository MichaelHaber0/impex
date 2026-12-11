const { toCents } = require("./money.js");
const { taxCents } = require("./tax.js");

/**
 * items: [{ description, unitPrice (dollars), qty }]
 * Returns { lines, subtotalCents, taxCents, totalCents }.
 */
function createInvoice(items, options = {}) {
  const { taxRate = 0 } = options;
  const lines = items.map((item) => {
    const unitCents = toCents(item.unitPrice);
    return { description: item.description, qty: item.qty, unitCents, lineCents: unitCents * item.qty };
  });
  const subtotalCents = lines.reduce((sum, l) => sum + l.lineCents, 0);
  const tax = taxCents(subtotalCents, taxRate);
  return { lines, subtotalCents, taxCents: tax, totalCents: subtotalCents + tax };
}

module.exports = { createInvoice };
