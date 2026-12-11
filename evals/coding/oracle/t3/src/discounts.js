const { formatCents } = require("./money.js");

class DiscountError extends Error {
  constructor(message) {
    super(message);
    this.name = "DiscountError";
  }
}

const FLAT5_MIN = 2000;

/** Returns { code, discountCents } (code upper-cased) or throws DiscountError. */
function applyDiscount(subtotalCents, rawCode) {
  const code = String(rawCode).trim().toUpperCase();
  let discountCents;
  if (code === "SAVE10") discountCents = Math.round(subtotalCents * 0.1);
  else if (code === "FLAT5") {
    if (subtotalCents < FLAT5_MIN) throw new DiscountError(`FLAT5 needs a subtotal of at least ${formatCents(FLAT5_MIN)}`);
    discountCents = 500;
  } else throw new DiscountError(`Unknown discount code: ${rawCode}`);
  return { code, discountCents: Math.min(discountCents, subtotalCents) };
}

module.exports = { applyDiscount, DiscountError };
