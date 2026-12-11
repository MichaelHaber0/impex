const test = require("node:test");
const assert = require("node:assert/strict");
const { applyDiscount, DiscountError } = require("../src/discounts.js");

test("SAVE10", () => assert.deepEqual(applyDiscount(1999, "save10"), { code: "SAVE10", discountCents: 200 }));
test("FLAT5 minimum", () => assert.throws(() => applyDiscount(1999, "FLAT5"), DiscountError));
