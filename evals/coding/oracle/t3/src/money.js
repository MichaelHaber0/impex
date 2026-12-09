// Money is kept as integer cents everywhere in this project.

/** Dollars (a number such as 19.99) to whole cents. */
function toCents(amount) {
  return Math.round(amount * 100);
}

function fromCents(cents) {
  return cents / 100;
}

/** 1999 -> "$19.99", -250 -> "-$2.50" */
function formatCents(cents) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

module.exports = { toCents, fromCents, formatCents };
