/** Tax on a subtotal in cents at a rate such as 0.0825, rounded to the nearest cent. */
function taxCents(subtotalCents, rate) {
  if (!(rate >= 0)) throw new RangeError("rate must be zero or more");
  return Math.round(subtotalCents * rate);
}

module.exports = { taxCents };
